"""Serviço de importação de dados de Ads via CSV/XLSX.

Recebe um arquivo tabular (CSV ou XLSX) contendo métricas de Product Ads
do Mercado Livre (campanha → grupo → anúncio) e normaliza em fatos
`AdMetricsDaily` para gravação no store local.

Regras aplicadas:
- Fatos só são aceitos com data, gasto e pelo menos um campo de impressões.
- Nenhum valor ausente é preenchido com zero — campos faltantes ficam `null`.
- Janela de atribuição e regra devem ser explícitas; sem eles o campo fica
  `null` e o fato fica com `coverage_status = partial_actual`.
- Importação é idempotente: (data_source_id, grain, entity_id, date) é chave.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from importlib.util import find_spec
from pathlib import Path
from typing import Any

from backend.app.pipeline.mapping import ValueNormalizer

_HAS_OPENPYXL = find_spec("openpyxl") is not None

REQUIRED_ADS_COLUMNS = ("data", "gasto_brl")
OPTIONAL_ADS_COLUMNS = (
    "campanha_id", "campanha_nome", "grupo_id", "grupo_nome",
    "anuncio_id", "listing_id", "titulo_anuncio", "sku", "tipo_anuncio",
    "impressoes", "cliques", "pedidos_atribuidos", "unidades_atribuidas",
    "receita_atribuida_brl", "janela_atribuicao_dias", "regra_atribuicao", "moeda",
)

REQUIRED_ORGANIC_COLUMNS = ("data", "listing_id")
OPTIONAL_ORGANIC_COLUMNS = (
    "titulo_anuncio", "sku", "tipo_anuncio",
    "impressoes_organicas", "cliques_organicos",
    "pedidos_organicos", "unidades_organicas", "receita_organica_brl",
    "tarifa_venda_brl", "frete_vendedor_brl", "embalagem_brl",
    "cogs_brl", "imposto_brl", "cancelamentos_brl", "devolucoes_brl", "moeda",
)

MAX_ROWS = 50_000
MAX_FILE_BYTES = 10 * 1024 * 1024


class AdsImportError(ValueError):
    """Erro de arquivo ou mapeamento corrigível pelo usuário."""


@dataclass
class AdsImportRow:
    """Linha normalizada de fato de Ads (nível anúncio, grupo ou campanha)."""
    fact_date: date
    campaign_id: str | None
    campaign_name: str | None
    ad_group_id: str | None
    ad_group_name: str | None
    ad_id: str | None
    listing_id: str | None
    listing_title: str | None
    sku: str | None
    listing_type: str | None
    impressions: int | None
    clicks: int | None
    attributed_orders: int | None
    attributed_units: int | None
    attributed_revenue: Decimal | None
    spend: Decimal
    attribution_window_days: int | None
    attribution_rule: str | None
    currency: str


@dataclass
class OrganicImportRow:
    """Linha normalizada de vendas orgânicas por anúncio."""
    fact_date: date
    listing_id: str
    listing_title: str | None
    sku: str | None
    listing_type: str | None
    organic_impressions: int | None
    organic_clicks: int | None
    organic_orders: int | None
    organic_units: int | None
    organic_revenue: Decimal | None
    sale_fee: Decimal | None
    seller_shipping: Decimal | None
    packaging: Decimal | None
    cogs: Decimal | None
    taxes: Decimal | None
    cancellations: Decimal | None
    returns: Decimal | None
    currency: str


def _parse_date(value: Any) -> date | None:
    if value is None or str(value).strip() == "":
        return None
    text = str(value).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _parse_decimal(value: Any, number_format: str = "auto") -> Decimal | None:
    """Converte número preservando a localidade declarada.

    O parser anterior removia todo ponto e transformava ``180.00`` em
    ``18000``. A normalização agora é delegada ao mesmo componente usado pelo
    pipeline de importação, com ``auto`` como padrão seguro e opção explícita
    ``pt-BR``/``en-US`` quando o lote declara o formato.
    """
    return ValueNormalizer.parse_decimal(value, number_format)


def _parse_int(value: Any, number_format: str = "auto") -> int | None:
    d = _parse_decimal(value, number_format)
    if d is None:
        return None
    try:
        return int(d)
    except (ValueError, ArithmeticError):
        return None


def _str_or_none(value: Any) -> str | None:
    text = str(value or "").strip()
    return text if text else None


def _load_csv_rows(content: bytes) -> list[dict[str, str]]:
    text: str | None = None
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = content.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise AdsImportError("Não foi possível decodificar o arquivo CSV.")
    sample = text[:8192]
    try:
        delimiter = csv.Sniffer().sniff(sample, delimiters=";,\t|").delimiter
    except csv.Error:
        delimiter = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.DictReader(io.StringIO(text, newline=""), delimiter=delimiter)
    rows = []
    for i, row in enumerate(reader, start=2):
        if i > MAX_ROWS + 1:
            raise AdsImportError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.")
        rows.append({k.strip(): v.strip() if v else "" for k, v in row.items()})
    return rows


def _load_xlsx_rows(content: bytes, sheet_name: str | None = None) -> list[dict[str, str]]:
    if not _HAS_OPENPYXL:
        raise AdsImportError("openpyxl não está instalado. Use CSV ou instale openpyxl.")
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    ws = wb[sheet_name] if sheet_name and sheet_name in wb.sheetnames else wb.active
    rows_iter = iter(ws.iter_rows(values_only=True))
    try:
        headers = [str(h or "").strip() for h in next(rows_iter)]
    except StopIteration:
        raise AdsImportError("A planilha está vazia.") from None
    rows = []
    for i, row in enumerate(rows_iter, start=2):
        if i > MAX_ROWS + 1:
            raise AdsImportError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.")
        rows.append({headers[j]: str(v or "").strip() for j, v in enumerate(row) if j < len(headers)})
    return rows


def parse_ads_rows(
    content: bytes,
    file_name: str,
    sheet_name: str | None = None,
    number_format: str = "auto",
) -> list[AdsImportRow]:
    """Carrega e normaliza um arquivo de métricas de Ads (CSV ou XLSX)."""
    if number_format not in ("auto", "pt-BR", "en-US"):
        raise AdsImportError("number_format deve ser 'auto', 'pt-BR' ou 'en-US'.")
    if len(content) > MAX_FILE_BYTES:
        raise AdsImportError("O arquivo excede o limite de 10 MB.")
    ext = Path(file_name).suffix.lower()
    if ext in (".xlsx", ".xls"):
        raw_rows = _load_xlsx_rows(content, sheet_name)
    else:
        raw_rows = _load_csv_rows(content)
    if not raw_rows:
        raise AdsImportError("O arquivo não contém dados.")
    # Validate required columns
    headers = set(raw_rows[0].keys())
    missing = [c for c in REQUIRED_ADS_COLUMNS if c not in headers]
    if missing:
        raise AdsImportError(f"Colunas obrigatórias ausentes: {', '.join(missing)}")
    result: list[AdsImportRow] = []
    errors: list[str] = []
    for i, row in enumerate(raw_rows, start=2):
        d = _parse_date(row.get("data"))
        if d is None:
            errors.append(f"Linha {i}: campo 'data' inválido.")
            continue
        spend_raw = _parse_decimal(row.get("gasto_brl"), number_format)
        if spend_raw is None:
            errors.append(f"Linha {i}: campo 'gasto_brl' inválido.")
            continue
        result.append(AdsImportRow(
            fact_date=d,
            campaign_id=_str_or_none(row.get("campanha_id")),
            campaign_name=_str_or_none(row.get("campanha_nome")),
            ad_group_id=_str_or_none(row.get("grupo_id")),
            ad_group_name=_str_or_none(row.get("grupo_nome")),
            ad_id=_str_or_none(row.get("anuncio_id")),
            listing_id=_str_or_none(row.get("listing_id")),
            listing_title=_str_or_none(row.get("titulo_anuncio")),
            sku=_str_or_none(row.get("sku")),
            listing_type=_str_or_none(row.get("tipo_anuncio")),
            impressions=_parse_int(row.get("impressoes"), number_format),
            clicks=_parse_int(row.get("cliques"), number_format),
            attributed_orders=_parse_int(row.get("pedidos_atribuidos"), number_format),
            attributed_units=_parse_int(row.get("unidades_atribuidas"), number_format),
            attributed_revenue=_parse_decimal(row.get("receita_atribuida_brl"), number_format),
            spend=spend_raw,
            attribution_window_days=_parse_int(row.get("janela_atribuicao_dias"), number_format),
            attribution_rule=_str_or_none(row.get("regra_atribuicao")),
            currency=_str_or_none(row.get("moeda")) or "BRL",
        ))
    if errors and not result:
        raise AdsImportError("Nenhuma linha válida encontrada. Erros: " + "; ".join(errors[:5]))
    return result


def parse_organic_rows(
    content: bytes,
    file_name: str,
    sheet_name: str | None = None,
    number_format: str = "auto",
) -> list[OrganicImportRow]:
    """Carrega e normaliza um arquivo de vendas orgânicas por anúncio."""
    if number_format not in ("auto", "pt-BR", "en-US"):
        raise AdsImportError("number_format deve ser 'auto', 'pt-BR' ou 'en-US'.")
    if len(content) > MAX_FILE_BYTES:
        raise AdsImportError("O arquivo excede o limite de 10 MB.")
    ext = Path(file_name).suffix.lower()
    if ext in (".xlsx", ".xls"):
        raw_rows = _load_xlsx_rows(content, sheet_name)
    else:
        raw_rows = _load_csv_rows(content)
    if not raw_rows:
        raise AdsImportError("O arquivo não contém dados.")
    headers = set(raw_rows[0].keys())
    missing = [c for c in REQUIRED_ORGANIC_COLUMNS if c not in headers]
    if missing:
        raise AdsImportError(f"Colunas obrigatórias ausentes: {', '.join(missing)}")
    result: list[OrganicImportRow] = []
    errors: list[str] = []
    for i, row in enumerate(raw_rows, start=2):
        d = _parse_date(row.get("data"))
        lid = _str_or_none(row.get("listing_id"))
        if d is None or not lid:
            errors.append(f"Linha {i}: 'data' ou 'listing_id' inválido.")
            continue
        result.append(OrganicImportRow(
            fact_date=d,
            listing_id=lid,
            listing_title=_str_or_none(row.get("titulo_anuncio")),
            sku=_str_or_none(row.get("sku")),
            listing_type=_str_or_none(row.get("tipo_anuncio")),
            organic_impressions=_parse_int(row.get("impressoes_organicas"), number_format),
            organic_clicks=_parse_int(row.get("cliques_organicos"), number_format),
            organic_orders=_parse_int(row.get("pedidos_organicos"), number_format),
            organic_units=_parse_int(row.get("unidades_organicas"), number_format),
            organic_revenue=_parse_decimal(row.get("receita_organica_brl"), number_format),
            sale_fee=_parse_decimal(row.get("tarifa_venda_brl"), number_format),
            seller_shipping=_parse_decimal(row.get("frete_vendedor_brl"), number_format),
            packaging=_parse_decimal(row.get("embalagem_brl"), number_format),
            cogs=_parse_decimal(row.get("cogs_brl"), number_format),
            taxes=_parse_decimal(row.get("imposto_brl"), number_format),
            cancellations=_parse_decimal(row.get("cancelamentos_brl"), number_format),
            returns=_parse_decimal(row.get("devolucoes_brl"), number_format),
            currency=_str_or_none(row.get("moeda")) or "BRL",
        ))
    if errors and not result:
        raise AdsImportError("Nenhuma linha válida. Erros: " + "; ".join(errors[:5]))
    return result
