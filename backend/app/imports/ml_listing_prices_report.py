"""Planilha de preços dos anúncios do Mercado Livre (Anúncios › Modificar em massa › Preços).

É a planilha que o Mercado Livre gera para editar preços em massa: uma linha por anúncio ou variação, com preço, preço
em promoção, preço de atacado e a coluna "Preço competitivo para manter benefícios". Aqui ela é só lida, nunca
devolvida: o app não altera preço (AGENTS.md §5.3 e §10.8).

Reconhecida pelos códigos da primeira linha (``ITEM_ID``, ``PRICE``, ``CURRENCY_ID``, ``COMPETITIVE_PRICE``), que não
mudam com o idioma, ou, na base tratada como Tabela, pelos rótulos em português ("Código do anúncio", "Preço", "Moeda",
"Preço competitivo para manter benefícios") numa das primeiras linhas. A aba ``Anúncios`` é lida primeiro. As linhas
de dado são as que têm um código de anúncio (``MLB`` + dígitos) abaixo do cabeçalho; obrigatoriedade e ajuda ficam de
fora, e a linha de totais da Tabela também. O atacado em português vem em pares "Quantidade mínima de compra" e
"Preço de cada unidade" (o Excel renomeia as repetições para "...2", "...3"), lidos na ordem.

Cuidados que o leitor trata:
- "Preço competitivo para manter benefícios" não é o preço de concorrentes: segundo a própria planilha, o Mercado
  Livre compara o preço do anúncio com outros canais onde o vendedor também vende. Acima dele, o anúncio pode perder
  benefícios (exposição). A diferença é calculada contra o preço que o comprador paga (promoção, se houver).
- Traço ou célula vazia é ausente (None), nunca zero.
- A planilha não traz data. A data da captura vem do nome que o Mercado Livre dá ao arquivo
  (``Anuncios-2026_12_03-16_29``); sem ele, o vendedor informa o dia (e o informado corrige um nome errado). A data da última gravação do arquivo não serve:
  abrir e salvar a muda (no arquivo real ela estava um dia e quatro horas depois da captura) e só aparece como pista.
- O download pode ser filtrado no Mercado Livre: a planilha pode ser só parte do catálogo. As contagens valem para os
  anúncios do arquivo, não para a loja.
- Preços vêm como texto com ponto decimal ("23.9"), o formato da planilha de edição. "Preço em promoção" igual ao
  preço não é promoção.
- Quando muitas linhas têm o mesmo preço competitivo ÷ preço (por exemplo 0,80 em 59% das linhas do arquivo real), o
  valor parece regra (uma tabela de outro canal com desconto fixo), não preço observado um a um: vira aviso.
- Moeda vem como símbolo ("R$", às vezes com espaços); só R$ é aceito como BRL.
"""

from __future__ import annotations

import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, time
from decimal import Decimal, InvalidOperation
from typing import Any

from openpyxl import load_workbook

from backend.app.imports import base_profile, xlsx_tables
from backend.app.imports.report_hints import InputNeeded, ReportHints

SOURCE_VERSION = "ml_precos_anuncios/v1"
MAX_BYTES = 20 * 1024 * 1024
MAX_ROWS = 100_000
SHEET = "anuncios"
REQUIRED_CODES = {"ITEM_ID", "PRICE", "CURRENCY_ID", "COMPETITIVE_PRICE"}
ITEM_ID = re.compile(r"^[A-Z]{3}\d{6,}$")
FILE_NAME_STAMP = re.compile(r"anuncios-(\d{4})_(\d{2})_(\d{2})-(\d{2})_(\d{2})", re.IGNORECASE)
CURRENCIES = {"R$": "BRL"}
TIERS = 5
TEXT_CODES = {
    "FAMILY_ID": "family_id",
    "ITEM_ID": "listing_id",
    "PRODUCT_NUMBER": "product_number",
    "VARIATION_ID": "variation_id",
    "TITLE": "title",
    "VARIATIONS": "variation",
    "TIERED_PRICING_TAX_INCLUSION_TYPE": "tax_inclusion",
}
MONEY_CODES = {"PRICE": "price", "SALE_PRICE": "sale_price", "COMPETITIVE_PRICE": "competitive_price"}
# Rótulos em português da linha de cabeçalho da planilha → código (para a base tratada sem a linha de códigos).
LABEL_CODES = {
    "agrupador de variacoes": "FAMILY_ID",
    "codigo do anuncio": "ITEM_ID",
    "numero do produto": "PRODUCT_NUMBER",
    "numero da variacao": "VARIATION_ID",
    "titulo": "TITLE",
    "variacoes": "VARIATIONS",
    "revenda": "RESALE",
    "preco": "PRICE",
    "preco em promocao": "SALE_PRICE",
    "moeda": "CURRENCY_ID",
    "impostos incluidos": "TIERED_PRICING_TAX_INCLUSION_TYPE",
}
# A linha 3 diz "Preço competitivo para manter benefícios"; a linha 4, "... benefícios no Mercado Livre".
COMPETITIVE_LABEL = "preco competitivo"
TIER_QUANTITY = re.compile(r"quantidade minima de compra\d*")
TIER_PRICE = re.compile(r"preco de cada unidade\d*")
TIER_GROUP = re.compile(r"preco de atacado (\d+) \[ml\]\d*")
HEADER_SEARCH_ROWS = 10
HUNDRED = Decimal(100)
CENT = Decimal("0.01")


class MlListingPricesError(ValueError):
    """Arquivo não é a planilha de preços dos anúncios ou está ilegível."""


@dataclass
class ListingPricesReport:
    file_name: str
    file_hash: str
    sheet: str
    captured_at: datetime
    captured_source: str  # "file_name" | "informed"
    rows: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)


def _key(value: Any) -> str:
    return unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower().strip()


def _text(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


class _Unreadable(ValueError):
    pass


def _money(value: Any) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = Decimal(str(value))
    else:
        text = str(value).strip().replace("R$", "").replace(" ", "").replace("\xa0", "")
        if not text or text in ("-", "—"):
            return None
        if "," in text:
            text = text.replace(".", "").replace(",", ".")
        try:
            number = Decimal(text)
        except InvalidOperation as error:
            raise _Unreadable(str(value)[:30]) from error
    if not number.is_finite() or number < 0:
        raise _Unreadable(str(value)[:30])
    return number


def _codes_from_labels(row: tuple[Any, ...]) -> list[str]:
    """Cabeçalho em português → códigos na mesma posição. Atacado: pares na ordem em que aparecem."""
    codes = [""] * len(row)
    quantities = prices = 0
    for index, value in enumerate(row):
        key = _key(value)
        code = "COMPETITIVE_PRICE" if key.startswith(COMPETITIVE_LABEL) else LABEL_CODES.get(key)
        if code and code not in codes:
            codes[index] = code
        elif TIER_QUANTITY.fullmatch(key):
            quantities += 1
            codes[index] = f"TIERED_PRICING_QUANTITY_{quantities}"
        elif TIER_PRICE.fullmatch(key):
            prices += 1
            codes[index] = f"TIERED_PRICING_PRICE_{prices}"
        elif (group := TIER_GROUP.fullmatch(key)) is not None:
            codes[index] = f"TIERED_PRICING_QUANTITY_{group.group(1)}"
            if index + 1 < len(row) and not codes[index + 1]:
                codes[index + 1] = f"TIERED_PRICING_PRICE_{group.group(1)}"  # o rótulo mesclado cobre as duas colunas
    return codes


def _find(content: bytes) -> tuple[Any, Any, int, list[str]] | None:
    """Pasta, aba, linha do cabeçalho (1-based) e códigos por coluna. A aba "Anúncios" é procurada primeiro."""
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    sheets = sorted(workbook.worksheets, key=lambda ws: _key(ws.title) != SHEET)
    for sheet in sheets:
        for number, row in enumerate(sheet.iter_rows(max_row=HEADER_SEARCH_ROWS, values_only=True), start=1):
            row = row or ()
            codes = [str(v).strip() if v is not None else "" for v in row]
            if REQUIRED_CODES <= set(codes):
                return workbook, sheet, number, codes
            labeled = _codes_from_labels(row)
            if REQUIRED_CODES <= set(labeled):
                return workbook, sheet, number, labeled
    workbook.close()
    return None


def detect(content: bytes, file_name: str) -> bool:
    if not file_name.lower().endswith((".xlsx", ".xlsm")):
        return False
    try:
        found = _find(content)
    except Exception:  # noqa: BLE001 - arquivo de outro tipo não é esta planilha
        return False
    if found is None:
        return False
    found[0].close()
    return True


def _captured(file_name: str, hints: ReportHints | None) -> tuple[datetime, str] | None:
    """Dia da captura: o informado pelo vendedor (correção consciente) e depois o nome gerado pelo Mercado Livre."""
    if hints is not None and hints.captured_on is not None:
        return datetime.combine(hints.captured_on, time(0, 0)), "informed"
    stamp = FILE_NAME_STAMP.search(file_name or "")
    if stamp:
        try:
            return datetime(*(int(x) for x in stamp.groups())), "file_name"  # type: ignore[misc]
        except ValueError:
            pass
    return None


def _saved_at(workbook: Any) -> datetime | None:
    modified = getattr(getattr(workbook, "properties", None), "modified", None)
    return modified.replace(tzinfo=None, microsecond=0) if isinstance(modified, datetime) else None


def _gap_pct(paid: Decimal | None, competitive: Decimal | None) -> Decimal | None:
    if paid is None or competitive is None or competitive <= 0:
        return None
    return ((paid - competitive) * HUNDRED / competitive).quantize(CENT)


def parse(content: bytes, file_name: str, hints: ReportHints | None = None) -> ListingPricesReport:
    if len(content) > MAX_BYTES:
        raise MlListingPricesError("Arquivo grande demais para a planilha de preços dos anúncios.")
    found = _find(content)
    if found is None:
        raise MlListingPricesError("Não é a planilha de preços dos anúncios do Mercado Livre (aba Anúncios).")
    workbook, sheet, header_row, codes = found
    try:
        captured = _captured(file_name, hints)
        if captured is None:
            saved = _saved_at(workbook)
            clue = (f" O arquivo foi salvo pela última vez em {saved.strftime('%d/%m/%Y %H:%M')}: a captura é desse "
                    "dia ou de antes." if saved else "")
            raise InputNeeded(
                "captured_on",
                "Planilha de preços: ela não traz data e o nome do arquivo também não (o Mercado Livre gera "
                "Anuncios-AAAA_MM_DD-HH_MM). Informe o dia em que você baixou a planilha." + clue,
            )
        captured_at, captured_source = captured
        report = ListingPricesReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(),
                                     sheet=sheet.title, captured_at=captured_at, captured_source=captured_source)
        if captured_source == "informed":
            stamp = FILE_NAME_STAMP.search(file_name or "")
            named = f" O nome do arquivo indicava {stamp.group(3)}/{stamp.group(2)}/{stamp.group(1)}." if stamp else ""
            report.warnings.append(
                f"Dia da captura informado por você: {captured_at.strftime('%d/%m/%Y')} (a planilha não traz data)."
                + named
            )
        table = xlsx_tables.reader(content, sheet, header_row)
        index = {code: i for i, code in enumerate(codes) if code}
        tiers = [(index.get(f"TIERED_PRICING_QUANTITY_{n}"), index.get(f"TIERED_PRICING_PRICE_{n}"))
                 for n in range(1, TIERS + 1)]
        raw_header = next(sheet.iter_rows(min_row=header_row, max_row=header_row, values_only=True), ())
        read_at = {name: index[code] for code, name in {**TEXT_CODES, **MONEY_CODES}.items() if code in index}
        if "CURRENCY_ID" in index:
            read_at["currency"] = index["CURRENCY_ID"]
        for tier, (qty_at, price_at) in enumerate(tiers, start=1):  # o atacado vira a lista "tiers" de cada linha
            for kind, at in (("quantidade", qty_at), ("preco", price_at)):
                if at is not None:
                    read_at[f"atacado_{tier}_{kind}"] = at
        report.columns_read, report.file_columns = base_profile.file_columns(raw_header, read_at)
        seen: dict[tuple[str, str], int] = {}
        read = 0
        for number, row in enumerate(table.rows(header_row + 1), start=header_row + 1):
            if not row:
                continue

            def cell(code: str, values: tuple[Any, ...] = row) -> Any:
                position = index.get(code)
                return values[position] if position is not None and position < len(values) else None

            listing_id = _text(cell("ITEM_ID"))
            if listing_id is None or not ITEM_ID.fullmatch(listing_id):
                continue  # cabeçalho, obrigatoriedade, ajuda ou linha vazia
            read += 1
            if read > MAX_ROWS:
                raise MlListingPricesError("Linhas demais para a planilha de preços dos anúncios.")
            record: dict[str, Any] = {name: _text(cell(code)) for code, name in TEXT_CODES.items()}
            symbol = (_text(cell("CURRENCY_ID")) or "").replace(" ", "")
            currency = CURRENCIES.get(symbol)
            if currency is None:
                report.quarantine.append({"source_row": number, "reason_code": "moeda_nao_suportada",
                                          "message": f"Moeda {symbol or 'vazia'} não suportada (só R$)."})
                continue
            try:
                money = {name: _money(cell(code)) for code, name in MONEY_CODES.items()}
                tier_list = []
                for qty_at, price_at in tiers:
                    qty = _money(row[qty_at]) if qty_at is not None and qty_at < len(row) else None
                    unit = _money(row[price_at]) if price_at is not None and price_at < len(row) else None
                    if qty is not None and unit is not None and qty > 0 and unit > 0:  # 0/0 é célula sem atacado
                        tier_list.append({"min_quantity": f"{qty.normalize():f}", "unit_price": str(unit)})
            except _Unreadable:
                report.quarantine.append({"source_row": number, "reason_code": "valor_ilegivel",
                                          "message": "Preço ilegível na linha."})
                continue
            if money["price"] is None:
                report.quarantine.append({"source_row": number, "reason_code": "sem_preco",
                                          "message": "Linha sem preço."})
                continue
            on_sale = money["sale_price"] is not None and money["sale_price"] < money["price"]
            paid = money["sale_price"] if on_sale else money["price"]
            gap = _gap_pct(paid, money["competitive_price"])
            variation_key = record.get("variation_id") or ""
            key = (listing_id, variation_key)
            if key in seen:
                report.quarantine.append({"source_row": number, "reason_code": "linha_repetida",
                                          "message": f"Anúncio e variação repetidos (linha {seen[key]})."})
                continue
            seen[key] = number
            captured_day = captured_at.date().isoformat()
            record.update({
                "listing_key": re.sub(r"\D", "", listing_id),
                "currency": currency,
                **{name: None if value is None else str(value) for name, value in money.items()},
                "paid_price": str(paid),
                "on_sale": on_sale,
                "channel_gap_pct": None if gap is None else str(gap),
                "above_channel": None if gap is None else gap > 0,
                "tiers": tier_list,
                "captured_at": captured_at.isoformat(),
                "captured_source": captured_source,
                "source_row": number,
                "natural_key": f"precos|{captured_day}|{listing_id}|{variation_key}",
            })
            report.rows.append(record)
        if not report.rows:
            raise MlListingPricesError("Nenhuma linha de anúncio legível na planilha de preços.")
        report.warnings.extend(table.notes())
        listings = len({r["listing_id"] for r in report.rows})
        report.warnings.append(
            f"A planilha traz {listings} anúncio(s) ({len(report.rows)} linha(s) com variações). O download pode ser "
            "filtrado no Mercado Livre: as contagens valem para estes anúncios, não para a loja inteira."
        )
        pattern = dominant_ratio(report.rows)
        if pattern is not None:
            cut = ((Decimal(1) - Decimal(str(pattern["ratio"]))) * HUNDRED).normalize()
            report.warnings.append(
                f"Em {pattern['rows']} de {pattern['of']} linhas ({str(pattern['share_pct']).replace('.', ',')}%) o preço "
                f"competitivo é {str(pattern['ratio']).replace('.', ',')} × o preço pago ({cut:f}% abaixo). Isso "
                "parece uma regra (por exemplo, outro canal seu com desconto fixo), não um preço observado item a item."
            )
        report.warnings.append(
            "\"Preço competitivo para manter benefícios\" é o preço que o Mercado Livre encontrou em outros canais "
            "onde você vende, não o preço de concorrentes. Acima dele, o anúncio pode perder benefícios de exposição."
        )
        return report
    finally:
        workbook.close()


DOMINANT_SHARE = Decimal(30)  # % das linhas com a mesma razão para chamar de padrão


def dominant_ratio(rows: list[dict[str, Any]]) -> dict[str, str | int] | None:
    """Razão preço competitivo ÷ preço pago mais comum, quando cobre ao menos 30% das linhas com os dois preços."""
    counts: dict[Decimal, int] = {}
    for row in rows:
        if row.get("competitive_price") is None or not row.get("paid_price") or Decimal(row["paid_price"]) <= 0:
            continue
        ratio = (Decimal(row["competitive_price"]) / Decimal(row["paid_price"])).quantize(CENT)
        counts[ratio] = counts.get(ratio, 0) + 1
    total = sum(counts.values())
    if not total:
        return None
    ratio, hits = max(counts.items(), key=lambda kv: (kv[1], -kv[0]))
    share = (Decimal(hits) * HUNDRED / total).quantize(Decimal("0.1"))
    if share < DOMINANT_SHARE:
        return None
    return {"ratio": str(ratio), "rows": hits, "of": total, "share_pct": str(share)}


def summary(report: ListingPricesReport) -> dict[str, Any]:
    rows = report.rows
    gaps = sorted(Decimal(r["channel_gap_pct"]) for r in rows if r.get("channel_gap_pct") is not None)
    above = [r for r in rows if r.get("above_channel")]
    reasons: dict[str, int] = {}
    for item in report.quarantine:
        reasons[item["message"]] = reasons.get(item["message"], 0) + 1
    median = None
    if gaps:
        middle = len(gaps) // 2
        median = gaps[middle] if len(gaps) % 2 else ((gaps[middle - 1] + gaps[middle]) / 2).quantize(CENT)
    return {
        "detected": "ml_listing_prices",
        "label": "Preços dos anúncios — preço, promoção e preço em outros canais",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "currency_code": "BRL",
        "captured_at": report.captured_at.isoformat(),
        "captured_source": report.captured_source,
        "period": {"from": report.captured_at.date().isoformat(), "to": report.captured_at.date().isoformat()},
        "rows_read": len(rows) + len(report.quarantine),
        "rows_valid": len(rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": [{"message": m, "rows": n} for m, n in reasons.items()],
        "listings": len({r["listing_id"] for r in rows}),
        "with_channel_price": len(gaps),
        "above_channel": len(above),
        "on_sale": sum(1 for r in rows if r.get("on_sale")),
        "dominant_ratio": dominant_ratio(rows),
        "with_tiers": sum(1 for r in rows if r.get("tiers")),
        "median_gap_pct": None if median is None else str(median),
        "warnings": list(report.warnings),
    }
