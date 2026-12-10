"""Planilha de preços dos anúncios do Mercado Livre (Anúncios › Modificar em massa › Preços).

É a planilha que o Mercado Livre gera para editar preços em massa: uma linha por anúncio ou variação, com preço, preço
em promoção, preço de atacado e a coluna "Preço competitivo para manter benefícios". Aqui ela é só lida, nunca
devolvida: o app não altera preço (AGENTS.md §5.3 e §10.8).

Reconhecida pela aba ``Anúncios`` e pelos códigos da primeira linha (``ITEM_ID``, ``PRICE``, ``CURRENCY_ID``,
``COMPETITIVE_PRICE``), que não mudam com o idioma. As linhas de dado começam onde ``ITEM_ID`` é um código de anúncio
(``MLB`` + dígitos); as cinco linhas de cabeçalho, obrigatoriedade e ajuda ficam de fora.

Cuidados que o leitor trata:
- "Preço competitivo para manter benefícios" não é o preço de concorrentes: segundo a própria planilha, o Mercado
  Livre compara o preço do anúncio com outros canais onde o vendedor também vende. Acima dele, o anúncio pode perder
  benefícios (exposição). A diferença é calculada contra o preço que o comprador paga (promoção, se houver).
- Traço ou célula vazia é ausente (None), nunca zero.
- A planilha não traz data. A data da captura vem do nome que o Mercado Livre dá ao arquivo
  (``Anuncios-2026_12_03-16_29``); sem ele, da última gravação do arquivo, com aviso (abrir e salvar muda essa data).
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
from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from openpyxl import load_workbook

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
    captured_source: str  # "file_name" | "file_modified"
    rows: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)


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


def _find(content: bytes) -> tuple[Any, Any, list[str]] | None:
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        if _key(sheet.title) != SHEET:
            continue
        first = next(sheet.iter_rows(max_row=1, values_only=True), None) or ()
        codes = [str(v).strip() if v is not None else "" for v in first]
        if REQUIRED_CODES <= set(codes):
            return workbook, sheet, codes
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


def _captured(file_name: str, workbook: Any) -> tuple[datetime, str] | None:
    stamp = FILE_NAME_STAMP.search(file_name or "")
    if stamp:
        try:
            return datetime(*(int(x) for x in stamp.groups())), "file_name"  # type: ignore[misc]
        except ValueError:
            pass
    modified = getattr(getattr(workbook, "properties", None), "modified", None)
    if isinstance(modified, datetime):
        return modified.replace(tzinfo=None, microsecond=0), "file_modified"
    return None


def _gap_pct(paid: Decimal | None, competitive: Decimal | None) -> Decimal | None:
    if paid is None or competitive is None or competitive <= 0:
        return None
    return ((paid - competitive) * HUNDRED / competitive).quantize(CENT)


def parse(content: bytes, file_name: str) -> ListingPricesReport:
    if len(content) > MAX_BYTES:
        raise MlListingPricesError("Arquivo grande demais para a planilha de preços dos anúncios.")
    found = _find(content)
    if found is None:
        raise MlListingPricesError("Não é a planilha de preços dos anúncios do Mercado Livre (aba Anúncios).")
    workbook, sheet, codes = found
    try:
        captured = _captured(file_name, workbook)
        if captured is None:
            raise MlListingPricesError(
                "A planilha de preços não traz data e o nome do arquivo também não: baixe de novo em Anúncios › "
                "Modificar em massa e publique sem renomear o arquivo."
            )
        captured_at, captured_source = captured
        report = ListingPricesReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(),
                                     sheet=sheet.title, captured_at=captured_at, captured_source=captured_source)
        if captured_source == "file_modified":
            report.warnings.append(
                f"A data da captura ({captured_at.strftime('%d/%m/%Y %H:%M')}) saiu da última gravação do arquivo, "
                "não do nome que o Mercado Livre dá a ele. Se o arquivo foi aberto e salvo depois, a data real é "
                "anterior."
            )
        index = {code: i for i, code in enumerate(codes) if code}
        tiers = [(index.get(f"TIERED_PRICING_QUANTITY_{n}"), index.get(f"TIERED_PRICING_PRICE_{n}"))
                 for n in range(1, TIERS + 1)]
        seen: dict[tuple[str, str], int] = {}
        read = 0
        for number, row in enumerate(sheet.iter_rows(min_row=2, values_only=True), start=2):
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
                        tier_list.append({"min_quantity": str(qty.normalize()), "unit_price": str(unit)})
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
