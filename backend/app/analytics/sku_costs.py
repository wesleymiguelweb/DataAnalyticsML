"""Custo do produto por planilha (SKU/EAN + custo unitário) e lista dos SKUs vendidos sem custo.

O custo entra como entrada manual do campo ``sku_unit_cost`` (catálogo de complementação manual), com vigência,
autor, justificativa e aprovação de quem importou (admin ou gestor). Nada é sobrescrito:

- SKU sem custo aprovado → entrada nova (``supplement``);
- mesmo SKU, mesma vigência e mesmo valor → nada muda (reimportar é seguro);
- mesmo SKU, mesma vigência e valor diferente → correção que substitui a anterior (``correction`` + ``supersedes``);
- mesmo SKU com vigência diferente → nova vigência (o custo antigo continua valendo para vendas anteriores).
"""

from __future__ import annotations

import csv
import io
import re
import unicodedata
from collections import defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

SKU_COLUMNS = (
    "sku", "ean", "gtin", "codigo", "cod", "codigo do produto", "codigo sku", "sku do produto", "referencia", "ref",
    "codigo de barras", "codigo ean",
)
COST_COLUMNS = (
    "custo", "custo unitario", "custo do produto", "custo unit", "cmv", "preco de custo", "custo r$", "custo (r$)",
    "custo medio", "valor de custo", "custo de compra", "preco custo",
)
MAX_ROWS = 100_000


def _norm(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"[^a-z0-9$()]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def parse_cost(value: Any) -> Decimal | None:
    """Custo em reais: aceita 12,5 / 1.234,56 / 1234.56 / célula numérica. Vazio ou texto → None."""
    if value is None:
        return None
    if isinstance(value, (int, Decimal)):
        return Decimal(value)
    if isinstance(value, float):
        return Decimal(str(value))
    text = str(value).strip().replace("R$", "").replace(" ", "")
    if not text:
        return None
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def _clean_sku(value: Any) -> str:
    text = str(value or "").strip()
    return text[:-2] if text.endswith(".0") and text[:-2].isdigit() else text


def _rows(content: bytes, file_name: str) -> Any:
    if file_name.lower().endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook

        book = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        try:
            yield from book.worksheets[0].iter_rows(values_only=True)
        finally:
            book.close()
        return
    text = content.decode("utf-8-sig", errors="replace")
    dialect = csv.Sniffer().sniff(text[:2000], delimiters=";,\t") if text.strip() else csv.excel
    yield from csv.reader(io.StringIO(text), dialect)


def parse_cost_file(content: bytes, file_name: str) -> dict[str, Any]:
    """Lê só as colunas de código (SKU/EAN) e de custo. Código repetido com custos diferentes fica de fora."""
    sku_col = cost_col = None
    chosen: dict[str, Decimal] = {}
    conflicts: set[str] = set()
    invalid = 0
    read = 0
    header: list[str] = []
    for number, raw in enumerate(_rows(content, file_name)):
        row = list(raw)
        if sku_col is None:
            if number >= 10:
                break
            keys = [_norm(v) for v in row]
            found_sku = next((i for i, k in enumerate(keys) if k in SKU_COLUMNS), None)
            found_cost = next((i for i, k in enumerate(keys) if k in COST_COLUMNS), None)
            if found_sku is not None and found_cost is not None:
                sku_col, cost_col = found_sku, found_cost
                header = [str(row[found_sku]), str(row[found_cost])]
            continue
        read += 1
        if read > MAX_ROWS:
            break
        sku = _clean_sku(row[sku_col] if sku_col < len(row) else None)
        if not sku:
            continue
        cost = parse_cost(row[cost_col] if cost_col is not None and cost_col < len(row) else None)
        if cost is None or cost < 0:
            invalid += 1
            continue
        cost = cost.quantize(Decimal("0.01"))
        if sku in conflicts:
            continue
        if sku in chosen and chosen[sku] != cost:
            conflicts.add(sku)
            del chosen[sku]
            continue
        chosen[sku] = cost
    if sku_col is None:
        raise ValueError(
            "Não achei as colunas. A planilha precisa de uma coluna de código (SKU, EAN ou Código) e uma de custo "
            "(Custo, Custo unitário, CMV ou Preço de custo) nas 10 primeiras linhas."
        )
    return {
        "items": [{"sku": sku, "cost": cost} for sku, cost in sorted(chosen.items())],
        "rows_read": read,
        "invalid": invalid,
        "conflicts": len(conflicts),
        "columns": header,
    }


def approved_costs(manual_entries: list[dict[str, Any]], workspace_id: str, profile_id: str) -> dict[tuple[str, str], dict[str, Any]]:
    """Custo aprovado vigente por (SKU, vigência), sem os que foram substituídos por correção."""
    from backend.app.analytics.order_dre import _payload

    payloads = []
    for entry in manual_entries:
        payload = _payload(entry)
        if (
            str(entry.get("status") or "") == "approved"
            and payload.get("field_code") == "sku_unit_cost"
            and str(entry.get("workspace_id") or "") == workspace_id
            and str(entry.get("profile_id") or "") == profile_id
        ):
            payloads.append(payload)
    superseded = {str(p["supersedes"]) for p in payloads if p.get("supersedes")}
    out: dict[tuple[str, str], dict[str, Any]] = {}
    for payload in sorted(payloads, key=lambda p: str(p.get("created_at") or "")):
        if str(payload.get("entry_id")) in superseded:
            continue
        key = (str(payload.get("entity_id") or ""), str(payload.get("valid_from") or "")[:10])
        out[key] = payload
    return out


def plan_import(items: list[dict[str, Any]], existing: dict[tuple[str, str], dict[str, Any]], valid_from: date,
                sold_skus: set[str]) -> dict[str, Any]:
    """Classifica cada linha: nova, igual (nada a fazer) ou correção."""
    new, same, corrections = [], [], []
    for item in items:
        prior = existing.get((item["sku"], valid_from.isoformat()))
        if prior is None:
            new.append(item)
        elif Decimal(str(prior.get("value"))) == item["cost"]:
            same.append(item)
        else:
            corrections.append({**item, "supersedes": prior.get("entry_id"), "previous": str(prior.get("value"))})
    imported = {item["sku"] for item in items}
    return {
        "new": new,
        "same": same,
        "corrections": corrections,
        "matched_sold": len(imported & sold_skus),
        "not_sold": len(imported - sold_skus),
    }


def missing_cost_skus(sales_lines: list[dict[str, Any]], costs_by_sku: dict[str, list[tuple[date, Decimal]]]) -> list[dict[str, Any]]:
    """SKUs vendidos (vendas reconhecidas) sem custo vigente na data da venda, do maior faturamento para o menor."""
    revenue: dict[str, Decimal] = defaultdict(lambda: Decimal(0))
    units: dict[str, Decimal] = defaultdict(lambda: Decimal(0))
    names: dict[str, str] = {}
    for line in sales_lines:
        sku = str(line.get("sku") or "").strip()
        if not sku or str(line.get("status_group") or "") in ("cancelada", "devolvida"):
            continue
        try:
            sold_on = date.fromisoformat(str(line.get("order_date") or "")[:10])
        except ValueError:
            continue
        if any(start <= sold_on for start, _ in costs_by_sku.get(sku, [])):
            continue
        revenue[sku] += Decimal(str(line.get("line_amount") or 0))
        units[sku] += Decimal(str(line.get("quantity") or 0))
        names.setdefault(sku, str(line.get("product_name") or ""))
    ordered = sorted(revenue.items(), key=lambda item: item[1], reverse=True)
    return [
        {"sku": sku, "product_name": names.get(sku) or None, "revenue": str(value.quantize(Decimal("0.01"))),
         "units": str(units[sku].normalize())}
        for sku, value in ordered
    ]
