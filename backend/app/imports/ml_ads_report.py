"""Leitura do relatório real de Product Ads por anúncio do Mercado Livre.

O export do Seller Center é um XLSX com uma linha por campanha + anúncio e o
período em cada linha (Desde/Até). O export mensal traz um bloco por mês, com os
mesmos anúncios repetidos: os períodos não se sobrepõem e são todos aceitos.
Este módulo preserva esse grão:

- cada linha vira uma observação do seu período (``observation_grain='period'``),
  nunca uma série diária inventada;
- ``entity_id`` é ``campanha::anúncio`` porque o mesmo MLB pode aparecer em
  mais de uma campanha;
- a janela e a regra de atribuição não são declaradas no arquivo e permanecem
  ``None``;
- a moeda não é declarada no arquivo; o chamador precisa informar a moeda do
  perfil e isso fica registrado no manifesto.

O parser valida o período de cada linha e reconcilia vendas/receitas diretas +
indiretas com o total reportado. Nenhum valor ausente é convertido em zero.
"""

from __future__ import annotations

import dataclasses
import hashlib
import io
import itertools
import re
import unicodedata
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

from backend.app.analytics.ads_metrics_service import AdsMetricDuplicateError, AdsMetricsService
from backend.app.core.local_db import LocalStore
from backend.app.imports import base_profile, xlsx_tables
from backend.app.imports.ml_dates import parse_ml_date
from backend.app.imports.ml_numbers import parse_ml_decimal

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_ROWS = 50_000
PREFERRED_SHEETS = (
    "Relatório Anúncios patrocinados",
    "Relatorio Anuncios patrocinados",
)
TOLERANCE = Decimal("0.01")
#: O relatório mensal do ML às vezes arredonda a receita direta/indireta e o total de forma independente (até R$ 1,00).
#: O total reportado é preservado; a diferença fica registrada numa nota, não derruba o arquivo.
SPLIT_TOLERANCE = Decimal("1.00")

REQUIRED_FIELDS = (
    "from",
    "to",
    "campaign",
    "ad_id",
    "impressions",
    "clicks",
    "spend",
    "revenue",
    "total_orders",
)
OPTIONAL_FIELDS = (
    "title",
    "status",
    "direct_orders",
    "indirect_orders",
    "direct_revenue",
    "indirect_revenue",
    "cpc",
    "ctr",
    "cvr",
    "acos",
    "roas",
)
ALIASES: dict[str, tuple[str, ...]] = {
    "from": ("desde",),
    "to": ("ate",),
    "campaign": ("campanha",),
    "title": ("titulo do anuncio patrocinado", "titulo do anuncio"),
    "ad_id": ("codigo do anuncio", "id do anuncio"),
    "status": ("status",),
    "impressions": ("impressoes",),
    "clicks": ("cliques",),
    "spend": ("investimento (moeda local)", "investimento"),
    "revenue": ("receita (moeda local)", "receita"),
    "direct_orders": ("vendas diretas",),
    "indirect_orders": ("vendas indiretas",),
    "total_orders": (
        "vendas por publicidade (diretas + indiretas)",
        "vendas por publicidade",
    ),
    "direct_revenue": (
        "receita por vendas diretas (moeda local)",
        "receita por vendas diretas",
    ),
    "indirect_revenue": ("receita por vendas indiretas",),
}
PREFIX_FIELDS = {
    "cpc": "cpc",
    "ctr": "ctr",
    "cvr": "cvr",
    "acos": "acos",
    "roas": "roas",
}


class MlAdsReportError(ValueError):
    """Relatório fora do contrato esperado ou com reconciliação inválida."""


@dataclass(frozen=True, slots=True)
class MlAdsReportRow:
    period_start: date
    period_end: date
    campaign: str
    ad_id: str
    listing_title: str | None
    status: str | None
    impressions: int
    clicks: int
    spend: Decimal
    attributed_revenue: Decimal
    total_orders: int
    direct_orders: int | None = None
    indirect_orders: int | None = None
    direct_revenue: Decimal | None = None
    indirect_revenue: Decimal | None = None
    cpc: Decimal | None = None
    ctr_percent: Decimal | None = None
    cvr_percent: Decimal | None = None
    acos_percent: Decimal | None = None
    roas: Decimal | None = None
    #: Diferença entre receita direta + indireta e o total reportado, quando dentro da tolerância de arredondamento.
    revenue_split_gap: Decimal | None = None

    @property
    def entity_id(self) -> str:
        return f"{self.campaign}::{self.ad_id}"

    @property
    def has_activity(self) -> bool:
        values: tuple[Any, ...] = (
            self.impressions,
            self.clicks,
            self.spend,
            self.attributed_revenue,
            self.total_orders,
        )
        return any(value not in (None, 0, Decimal("0")) for value in values)


@dataclass(frozen=True, slots=True)
class MlAdsReport:
    file_name: str
    file_sha256: str
    sheet_name: str
    #: Cobertura do arquivo: menor início e maior fim. ``periods`` guarda cada bloco distinto.
    period_start: date
    period_end: date
    periods: tuple[tuple[date, date], ...]
    rows: tuple[MlAdsReportRow, ...]
    total_rows: int
    zero_activity_rows: int
    notes: tuple[str, ...] = ()
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = dataclasses.field(default_factory=dict)
    file_columns: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class MlAdsImportResult:
    inserted: int
    duplicates: int
    skipped_zero_activity: int
    rows_total: int
    period_start: date
    period_end: date
    file_sha256: str
    sheet_name: str
    warnings: tuple[str, ...] = ()


def _normalize(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(char for char in text if not unicodedata.combining(char))
    text = text.replace("\n", " ").replace("\r", " ").strip().lower()
    return re.sub(r"\s+", " ", text)


def _canonical_columns(header: tuple[Any, ...]) -> dict[str, int]:
    normalized = [_normalize(cell) for cell in header]
    columns: dict[str, int] = {}
    for field, aliases in ALIASES.items():
        for index, cell in enumerate(normalized):
            if cell in aliases:
                columns.setdefault(field, index)
                break
    for field, prefix in PREFIX_FIELDS.items():
        for index, cell in enumerate(normalized):
            if cell.startswith(prefix):
                columns.setdefault(field, index)
                break
    return columns


def _find_header(
    rows: list[tuple[Any, ...]], *, limit: int = 40
) -> tuple[int, dict[str, int]] | None:
    for index, row in enumerate(rows[:limit]):
        columns = _canonical_columns(row)
        if all(field in columns for field in REQUIRED_FIELDS):
            return index, columns
    return None


def _parse_date(value: Any) -> date | None:
    return parse_ml_date(value)


def _parse_decimal(value: Any) -> Decimal | None:
    return parse_ml_decimal(value)


def _parse_int(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, str) and re.fullmatch(r"\d{1,3}(\.\d{3})+", value.strip()):
        return int(value.strip().replace(".", ""))
    number = _parse_decimal(value)
    if number is None:
        return None
    try:
        return int(number)
    except (ValueError, ArithmeticError):
        return None


def _text(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def _row_from_values(
    row: tuple[Any, ...],
    columns: dict[str, int],
    *,
    row_number: int,
) -> MlAdsReportRow:
    def value(field: str) -> Any:
        index = columns.get(field)
        return row[index] if index is not None and index < len(row) else None

    row_start = _parse_date(value("from"))
    row_end = _parse_date(value("to"))
    if row_start is None or row_end is None:
        raise MlAdsReportError(
            f"Linha {row_number}: período (Desde/Até) inválido."
        )
    if row_start > row_end:
        raise MlAdsReportError(
            f"Linha {row_number}: Desde não pode ser posterior a Até."
        )

    campaign = _text(value("campaign"))
    ad_id = _text(value("ad_id"))
    if not campaign or not ad_id:
        raise MlAdsReportError(
            f"Linha {row_number}: campanha e código do anúncio são obrigatórios."
        )

    impressions = _parse_int(value("impressions"))
    clicks = _parse_int(value("clicks"))
    spend = _parse_decimal(value("spend"))
    revenue = _parse_decimal(value("revenue"))
    total_orders = _parse_int(value("total_orders"))
    if impressions is None or clicks is None:
        raise MlAdsReportError(
            f"Linha {row_number}: impressões e cliques precisam ser numéricos."
        )
    if spend is None or revenue is None or total_orders is None:
        raise MlAdsReportError(
            f"Linha {row_number}: investimento, receita e vendas por publicidade "
            "são obrigatórios."
        )

    direct_orders = _parse_int(value("direct_orders"))
    indirect_orders = _parse_int(value("indirect_orders"))
    direct_revenue = _parse_decimal(value("direct_revenue"))
    indirect_revenue = _parse_decimal(value("indirect_revenue"))

    if (direct_orders is not None and indirect_orders is not None
            and direct_orders + indirect_orders != total_orders):
        raise MlAdsReportError(
            f"Linha {row_number}: vendas diretas + indiretas "
            f"({direct_orders + indirect_orders}) diferem do total ({total_orders})."
        )
    if direct_revenue is not None and indirect_revenue is not None:
        combined = direct_revenue + indirect_revenue
        split_gap = combined - revenue
        if abs(split_gap) > SPLIT_TOLERANCE:
            raise MlAdsReportError(
                f"Linha {row_number}: receita direta + indireta ({combined}) "
                f"difere do total ({revenue})."
            )
    else:
        split_gap = None

    return MlAdsReportRow(
        period_start=row_start,
        period_end=row_end,
        campaign=campaign,
        ad_id=ad_id,
        listing_title=_text(value("title")),
        status=_text(value("status")),
        impressions=impressions,
        clicks=clicks,
        spend=spend,
        attributed_revenue=revenue,
        total_orders=total_orders,
        direct_orders=direct_orders,
        indirect_orders=indirect_orders,
        direct_revenue=direct_revenue,
        indirect_revenue=indirect_revenue,
        cpc=_parse_decimal(value("cpc")),
        ctr_percent=_parse_decimal(value("ctr")),
        cvr_percent=_parse_decimal(value("cvr")),
        acos_percent=_parse_decimal(value("acos")),
        roas=_parse_decimal(value("roas")),
        revenue_split_gap=split_gap if split_gap else None,
    )


def _read_sheet_rows(reader: xlsx_tables.SheetReader) -> list[tuple[Any, ...]]:
    """Todas as linhas da aba, com percentual convertido em número já em pontos percentuais."""
    rows: list[tuple[Any, ...]] = []
    for index, row in enumerate(reader.rows(1), start=1):
        if index > MAX_ROWS + 50:
            raise MlAdsReportError(f"A planilha excede o limite de {MAX_ROWS:,} linhas.")
        rows.append(row)
    return rows


def _is_total_row(row: tuple[Any, ...], columns: dict[str, int]) -> bool:
    """Linha de total digitada abaixo dos dados: sem código do anúncio e com um rótulo de total em alguma célula."""
    ad_index = columns["ad_id"]
    if ad_index < len(row) and _text(row[ad_index]):
        return False
    return any(xlsx_tables.is_total_label(cell) for cell in row)


def parse_ml_ads_workbook(content: bytes, *, file_name: str = "") -> MlAdsReport:
    if len(content) > MAX_FILE_BYTES:
        raise MlAdsReportError("O arquivo excede o limite de 25 MB.")
    try:
        import openpyxl
    except ImportError as exc:  # pragma: no cover - dependência declarada no projeto
        raise MlAdsReportError("openpyxl é necessário para ler o relatório XLSX.") from exc

    try:
        workbook = openpyxl.load_workbook(
            io.BytesIO(content), read_only=True, data_only=True
        )
    except Exception as exc:
        raise MlAdsReportError(f"Não foi possível abrir o XLSX: {exc}") from exc

    try:
        sheet_names = list(workbook.sheetnames)
        ordered = [name for name in PREFERRED_SHEETS if name in sheet_names]
        ordered.extend(name for name in sheet_names if name not in ordered)
        selected: tuple[str, list[tuple[Any, ...]], int, dict[str, int], xlsx_tables.SheetReader] | None = None
        tables = xlsx_tables.regions(content)
        for sheet_name in ordered:
            reader = xlsx_tables.SheetReader(sheet=workbook[sheet_name])
            rows = _read_sheet_rows(reader)
            header = _find_header(rows)
            if header is not None:
                header_index, columns = header
                # Base tratada como Tabela: os dados terminam onde a Tabela termina (a linha de totais fica fora).
                reader.region = xlsx_tables.find(tables, sheet_name, header_index + 1)
                if reader.region is not None:
                    rows = rows[: reader.region.last_row]
                selected = (sheet_name, rows, header_index, columns, reader)
                break
        if selected is None:
            raise MlAdsReportError(
                "Cabeçalho do relatório de anúncios patrocinados não encontrado."
            )

        sheet_name, rows, header_index, columns, reader = selected
        parsed: list[MlAdsReportRow] = []
        periods: dict[tuple[date, date], None] = {}
        total_rows = 0
        for offset, raw_row in enumerate(rows[header_index + 1 :], start=header_index + 2):
            if not any(cell is not None and str(cell).strip() for cell in raw_row):
                continue
            if _is_total_row(raw_row, columns):
                total_rows += 1
                continue
            item = _row_from_values(raw_row, columns, row_number=offset)
            periods[(item.period_start, item.period_end)] = None
            parsed.append(item)
    finally:
        workbook.close()

    if not parsed:
        raise MlAdsReportError("O relatório não contém linhas de dados.")
    # O export mensal repete os anúncios mês a mês. Períodos distintos que se sobrepõem contariam o mesmo gasto
    # duas vezes, então o arquivo é recusado por inteiro (nada é publicado pela metade).
    ordered = sorted(periods)
    for (previous_start, previous_end), (start, end) in itertools.pairwise(ordered):
        if start <= previous_end:
            raise MlAdsReportError(
                f"O arquivo mistura períodos que se sobrepõem ({previous_start}–{previous_end} e {start}–{end}); "
                "o mesmo gasto seria contado duas vezes. Exporte um período por vez ou blocos que não se sobreponham."
            )
    period_start = ordered[0][0]
    period_end = max(end for _, end in ordered)
    zero_activity = sum(1 for row in parsed if not row.has_activity)
    split_gaps = sum(1 for row in parsed if row.revenue_split_gap is not None)
    notes = [
        "A janela de atribuição não é declarada no arquivo; o fato fica sem janela explícita.",
        "A moeda não é declarada no arquivo; o importador exige a moeda do perfil.",
        *reader.notes(),
    ]
    if len(ordered) > 1:
        notes.insert(0, (
            f"O arquivo traz {len(ordered)} períodos que não se sobrepõem; cada anúncio é gravado uma vez por período."
        ))
    if total_rows:
        notes.append(xlsx_tables.total_rows_note(total_rows))
    if split_gaps:
        notes.append(
            f"{split_gaps} linha(s) com receita de vendas diretas + indiretas diferente do total em até R$ 1,00: "
            "o total reportado foi preservado e o rateio entre direta e indireta fica indisponível nessas linhas."
        )
    if zero_activity:
        notes.append(
            f"{zero_activity} linha(s) sem atividade foram lidas e podem ser ignoradas "
            "na importação."
        )
    renamed = {"from": "period_start", "to": "period_end", "title": "listing_title", "revenue": "attributed_revenue",
               "ctr": "ctr_percent", "cvr": "cvr_percent", "acos": "acos_percent"}
    columns_read, file_columns = base_profile.file_columns(
        rows[header_index], {renamed.get(name, name): index for name, index in columns.items()})
    return MlAdsReport(
        file_name=file_name,
        file_sha256=hashlib.sha256(content).hexdigest(),
        sheet_name=sheet_name,
        period_start=period_start,
        period_end=period_end,
        periods=tuple(ordered),
        rows=tuple(parsed),
        total_rows=len(parsed),
        zero_activity_rows=zero_activity,
        notes=tuple(notes),
        columns_read=columns_read,
        file_columns=tuple(file_columns),
    )


def parse_ml_ads_report(path: Path) -> MlAdsReport:
    content = path.read_bytes()
    return parse_ml_ads_workbook(content, file_name=path.name)


def import_ml_ads_report(
    store: LocalStore,
    report: MlAdsReport,
    *,
    workspace_id: str,
    profile_id: str,
    data_source_id: str,
    currency: str = "BRL",
    import_batch_id: str | None = None,
    include_zero_activity: bool = False,
) -> MlAdsImportResult:
    """Persiste o relatório como fatos de período, de forma idempotente."""

    service = AdsMetricsService(store=store)
    inserted = 0
    duplicates = 0
    skipped = 0
    for row in report.rows:
        if not row.has_activity and not include_zero_activity:
            skipped += 1
            continue
        try:
            service.build_daily(
                workspace_id=workspace_id,
                profile_id=profile_id,
                data_source_id=data_source_id,
                metric_grain="ad",
                entity_id=row.entity_id,
                fact_date=row.period_end,
                impressions=row.impressions,
                clicks=row.clicks,
                spend=row.spend,
                total_attributed_revenue=row.attributed_revenue,
                currency=currency,
                direct_attributed_units=None,
                direct_attributed_revenue=row.direct_revenue if row.revenue_split_gap is None else None,
                indirect_attributed_units=None,
                indirect_attributed_revenue=row.indirect_revenue if row.revenue_split_gap is None else None,
                total_attributed_units=None,
                attribution_window_days=None,
                attribution_rule=None,
                campaign_id=row.campaign,
                ad_id=row.ad_id,
                import_batch_id=import_batch_id,
                source_metric_version="ml_ads_por_anuncio/v1",
                attributed_orders=row.total_orders,
                direct_attributed_orders=row.direct_orders,
                indirect_attributed_orders=row.indirect_orders,
                period_start=row.period_start,
                period_end=row.period_end,
                observation_grain="period",
                campaign_name=row.campaign,
                listing_title=row.listing_title,
                ad_status=row.status,
            )
        except AdsMetricDuplicateError:
            duplicates += 1
            continue
        inserted += 1

    warnings = list(report.notes)
    if skipped:
        warnings.append(
            f"{skipped} linha(s) sem atividade não foram persistidas; os totais não "
            "mudam e o manifesto registra a contagem."
        )
    if duplicates:
        warnings.append(
            f"{duplicates} fato(s) já existiam para a mesma origem/período e foram "
            "preservados sem sobrescrita. Para uma revisão da fonte, use outra "
            "data_source_id ou versão."
        )
    return MlAdsImportResult(
        inserted=inserted,
        duplicates=duplicates,
        skipped_zero_activity=skipped,
        rows_total=report.total_rows,
        period_start=report.period_start,
        period_end=report.period_end,
        file_sha256=report.file_sha256,
        sheet_name=report.sheet_name,
        warnings=tuple(warnings),
    )
