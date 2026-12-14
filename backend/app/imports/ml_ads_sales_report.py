"""Relatório de vendas por publicidade do Mercado Ads (Mercado Ads › Relatórios › Vendas por publicidade).

Uma linha por **campanha × anúncio patrocinado × anúncio vendido**, para um ou mais períodos do arquivo (o export mensal
traz um bloco por mês, com os mesmos pares repetidos). Responde para onde vai a receita atribuída: quando o anúncio
vendido é o mesmo do patrocinado, é venda do próprio anúncio; quando é outro, o anúncio patrocinado trouxe o comprador
para outro produto da mesma loja. Nenhum outro relatório separa as duas coisas por anúncio.

Regras de leitura (AGENTS.md §5 e §8):

- Dinheiro e contagens em ``Decimal`` e inteiro; ausente é recusado, nunca zero.
- O período vem de ``Desde``/``Até`` em cada linha. Blocos distintos que não se sobrepõem entram todos; blocos que se
  sobrepõem são recusados por inteiro, porque a mesma receita seria contada duas vezes.
- A mesma combinação campanha × patrocinado × vendido repetida no mesmo período é somada (a receita não se perde) e
  contada no perfil como linha juntada.
- Linha sem código de um dos anúncios, ou com vendas e receita inválidas, vai para quarentena com o motivo.
- A receita é a atribuída pelo Mercado Ads (bruta; a janela de atribuição não vem no arquivo): não é lucro nem prova
  de que a venda só aconteceu por causa do anúncio.
- Linha de total (digitada ou da Tabela do Excel) é conferência, nunca dado.
"""

from __future__ import annotations

import hashlib
import io
import itertools
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.imports import base_profile, xlsx_tables
from backend.app.imports.ml_dates import parse_ml_date
from backend.app.imports.ml_numbers import parse_ml_decimal

SOURCE_VERSION = "ml_vendas_publicidade/v1"
GRAIN = "ads_sale_pair"
MAX_BYTES = 25 * 1024 * 1024
MAX_ROWS = 100_000
CENT = Decimal("0.01")
LISTING_CODE = re.compile(r"(\d{6,})")


class MlAdsSalesError(ValueError):
    """Arquivo que não é o relatório de vendas por publicidade do Mercado Ads."""


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text.lower()).strip()


# Cada campo casa pelo nome normalizado da coluna (sem acento, minúsculas, quebra de linha como espaço).
_COLUMNS: tuple[tuple[str, Callable[[str], bool]], ...] = (
    ("period_start", lambda k: k == "desde"),
    ("period_end", lambda k: k == "ate"),
    ("campaign_name", lambda k: k == "campanha"),
    ("sponsored_title", lambda k: k == "titulo do anuncio patrocinado"),
    ("sponsored_id", lambda k: k == "numero do anuncio patrocinado"),
    ("sponsored_status", lambda k: k == "status do anuncio patrocinado"),
    ("sold_title", lambda k: k == "titulo do anuncio vendido"),
    ("sold_id", lambda k: k == "numero do anuncio vendido"),
    ("orders", lambda k: k.startswith("vendas por publicidade")),
    ("revenue", lambda k: k == "receita" or k.startswith("receita (")),
)
_REQUIRED = ("period_start", "period_end", "campaign_name", "sponsored_id", "sold_id", "orders", "revenue")
_QUARANTINE_TEXT = {
    "periodo_ilegivel": "Datas Desde/Até ilegíveis ou fim antes do início.",
    "anuncio_ausente": "Sem o número do anúncio patrocinado ou do anúncio vendido.",
    "valor_invalido": "Vendas ou receita ausentes, negativas ou que não são número.",
}


@dataclass
class AdsSalesReport:
    file_name: str
    file_hash: str
    sheet: str
    #: Cobertura do arquivo: menor início e maior fim. ``periods`` guarda cada bloco distinto.
    period_start: date
    period_end: date
    periods: list[tuple[date, date]] = field(default_factory=list)
    rows: list[dict[str, Any]] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    #: Combinação já vista → quantas linhas do arquivo foram juntadas nela (a receita foi somada).
    merged_keys: dict[str, int] = field(default_factory=dict)
    rows_read: int = 0
    total_rows: int = 0
    notes: list[str] = field(default_factory=list)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)


def _is_header(keys: set[str]) -> bool:
    return {"campanha", "numero do anuncio patrocinado", "numero do anuncio vendido",
            "titulo do anuncio patrocinado", "titulo do anuncio vendido"} <= keys


def _open(content: bytes) -> Any:
    from openpyxl import load_workbook

    return load_workbook(io.BytesIO(content), read_only=True, data_only=True)


def _scan(workbook: Any) -> tuple[Any, int, list[Any]] | None:
    """Primeira aba cujo cabeçalho (nas primeiras linhas) é o do relatório: (aba, linha 1-based, cabeçalho)."""
    for sheet in workbook.worksheets:
        for number, row in enumerate(sheet.iter_rows(min_row=1, max_row=6, values_only=True), start=1):
            if _is_header({_key(v) for v in row if v is not None}):
                return sheet, number, list(row)
    return None


def detect(content: bytes, file_name: str) -> bool:
    if not file_name.lower().endswith((".xlsx", ".xlsm")):
        return False
    try:
        workbook = _open(content)
    except Exception:  # noqa: BLE001 - arquivo de outro tipo não é este relatório
        return False
    try:
        return _scan(workbook) is not None
    except Exception:  # noqa: BLE001
        return False
    finally:
        workbook.close()


def listing_number(code: Any) -> str | None:
    """Número do anúncio sem o prefixo MLB (a chave que une os relatórios); ``None`` se não parece código de anúncio."""
    found = LISTING_CODE.search(str(code or ""))
    return found.group(1) if found else None


def _same_listing(sponsored: str, sold: str) -> bool:
    first, second = listing_number(sponsored), listing_number(sold)
    return first == second if first and second else sponsored.strip().upper() == sold.strip().upper()


def _text(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def _count(value: Any) -> int | None:
    number = parse_ml_decimal(value)
    if number is None or number < 0 or number != number.to_integral_value():
        return None
    return int(number)


def _money(value: Any) -> Decimal | None:
    number = parse_ml_decimal(value)
    if number is None or number < 0:
        return None
    return number.quantize(CENT, rounding=ROUND_HALF_UP)


def parse(content: bytes, file_name: str) -> AdsSalesReport:
    if len(content) > MAX_BYTES:
        raise MlAdsSalesError("O arquivo excede o limite de 25 MB.")
    try:
        workbook = _open(content)
    except Exception as error:
        raise MlAdsSalesError("Não consegui abrir o arquivo como planilha .xlsx.") from error
    try:
        found = _scan(workbook)
        if found is None:
            raise MlAdsSalesError("Não é o relatório de vendas por publicidade do Mercado Ads (Relatórios › Vendas por publicidade).")
        sheet, header_row, header = found
        columns: dict[str, int] = {}
        for index, title in enumerate(header):
            for name, matches in _COLUMNS:
                if name not in columns and matches(_key(title)):
                    columns[name] = index
                    break
        missing = [name for name in _REQUIRED if name not in columns]
        if missing:
            raise MlAdsSalesError("Colunas ausentes no relatório de vendas por publicidade: " + ", ".join(missing) + ".")

        table = xlsx_tables.reader(content, sheet, header_row)
        periods: dict[tuple[date, date], None] = {}
        rows: dict[str, dict[str, Any]] = {}
        merged_keys: dict[str, int] = {}
        quarantine: list[dict[str, Any]] = []
        totals = rows_read = 0
        for number, row in enumerate(table.rows(header_row + 1), start=header_row + 1):
            if number - header_row > MAX_ROWS:
                raise MlAdsSalesError(f"A planilha excede o limite de {MAX_ROWS:,} linhas.")

            def raw(name: str, values: tuple[Any, ...] = row) -> Any:
                index = columns.get(name)
                return values[index] if index is not None and index < len(values) else None

            if not any(cell is not None and str(cell).strip() for cell in row):
                continue
            if not _text(raw("sponsored_id")) and not _text(raw("sold_id")) and any(xlsx_tables.is_total_label(c) for c in row):
                totals += 1  # linha de total digitada: conferência, não dado
                continue
            rows_read += 1

            def reject(reason: str, line: int = number) -> None:
                quarantine.append({"source_row": line, "reason_code": reason, "message": _QUARANTINE_TEXT[reason]})

            start, end = parse_ml_date(raw("period_start")), parse_ml_date(raw("period_end"))
            if start is None or end is None or end < start:
                reject("periodo_ilegivel")
                continue
            periods[(start, end)] = None
            campaign, sponsored, sold = _text(raw("campaign_name")), _text(raw("sponsored_id")), _text(raw("sold_id"))
            if not campaign or not sponsored or not sold:
                reject("anuncio_ausente")
                continue
            orders, revenue = _count(raw("orders")), _money(raw("revenue"))
            if orders is None or revenue is None:
                reject("valor_invalido")
                continue
            natural_key = f"{campaign}|{sponsored}|{sold}|{start.isoformat()}|{end.isoformat()}"
            if natural_key in rows:
                previous = rows[natural_key]
                previous["orders"] = str(int(previous["orders"]) + orders)
                previous["revenue"] = str(Decimal(previous["revenue"]) + revenue)
                previous["duplicate_rows"] = int(previous["duplicate_rows"]) + 1
                merged_keys[natural_key] = merged_keys.get(natural_key, 1) + 1
                continue
            rows[natural_key] = {
                "source_row": number, "campaign_name": campaign,
                "period_start": start.isoformat(), "period_end": end.isoformat(),
                "sponsored_id": sponsored, "sponsored_title": _text(raw("sponsored_title")),
                "sponsored_status": _text(raw("sponsored_status")),
                "sold_id": sold, "sold_title": _text(raw("sold_title")),
                "orders": str(orders), "revenue": str(revenue),
                "same_listing": _same_listing(sponsored, sold),
                "duplicate_rows": 0, "natural_key": natural_key, "source_version": SOURCE_VERSION,
            }
        if not periods:
            raise MlAdsSalesError("O relatório não declara um período válido (Desde/Até) em nenhuma linha.")
        ordered = sorted(periods)
        for (previous_start, previous_end), (start, end) in itertools.pairwise(ordered):
            if start <= previous_end:
                raise MlAdsSalesError(
                    f"O arquivo mistura períodos que se sobrepõem ({previous_start}–{previous_end} e {start}–{end}); "
                    "a mesma receita seria contada duas vezes. Exporte um período por vez ou blocos que não se sobreponham."
                )
        report = AdsSalesReport(
            file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
            period_start=ordered[0][0], period_end=max(end for _, end in ordered), periods=ordered,
            rows=list(rows.values()), quarantine=quarantine,
            merged_keys=merged_keys, rows_read=rows_read, total_rows=totals,
        )
        report.columns_read, report.file_columns = base_profile.file_columns(header, columns)
        report.notes = table.notes()
        if totals:
            report.notes.append(xlsx_tables.total_rows_note(totals))
        return report
    finally:
        workbook.close()


def summary(report: AdsSalesReport) -> dict[str, Any]:
    rows = report.rows
    revenue = sum((Decimal(r["revenue"]) for r in rows), Decimal(0))
    same = sum((Decimal(r["revenue"]) for r in rows if r["same_listing"]), Decimal(0))
    other = revenue - same
    reasons: dict[str, int] = {}
    for item in report.quarantine:
        reasons[item["reason_code"]] = reasons.get(item["reason_code"], 0) + 1
    warnings = [
        ("Receita e vendas são as atribuídas pelo Mercado Ads (bruta; a janela de atribuição não vem no arquivo): "
         "não é lucro nem prova de que a venda só aconteceu por causa do anúncio."),
        "A moeda não é declarada no arquivo; foi lida como R$ (a moeda do perfil).",
        *report.notes,
    ]
    if report.merged_keys:
        extra = sum(report.merged_keys.values()) - len(report.merged_keys)
        warnings.append(f"{len(report.merged_keys)} combinação(ões) campanha × anúncio patrocinado × anúncio vendido apareceram em "
                        f"mais de uma linha ({extra} linha(s) a mais). Foram somadas: nada da receita se perde.")
    if reasons:
        detail = "; ".join(f"{n} × {_QUARANTINE_TEXT[code].rstrip('.').lower()}" for code, n in sorted(reasons.items()))
        warnings.append(f"{len(report.quarantine)} linha(s) em quarentena e fora dos totais: {detail}.")
    return {
        "detected": "ml_ads_sales",
        "label": "Vendas por publicidade (Mercado Ads)",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "currency_code": "BRL",
        "period": {"from": report.period_start.isoformat(), "to": report.period_end.isoformat()},
        "periods": [{"from": start.isoformat(), "to": end.isoformat()} for start, end in report.periods],
        "rows_read": report.rows_read,
        "rows_valid": len(rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": [{"message": _QUARANTINE_TEXT[code], "rows": n}
                               for code, n in sorted(reasons.items(), key=lambda item: -item[1])],
        "campaigns": len({r["campaign_name"] for r in rows}),
        "sponsored_ads": len({r["sponsored_id"] for r in rows}),
        "sold_ads": len({r["sold_id"] for r in rows}),
        "orders": sum(int(r["orders"]) for r in rows),
        "attributed_revenue": str(revenue),
        "same_listing_revenue": str(same),
        "other_listing_revenue": str(other),
        "same_listing_share_pct": str((same * 100 / revenue).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)) if revenue else None,
        "warnings": warnings,
    }
