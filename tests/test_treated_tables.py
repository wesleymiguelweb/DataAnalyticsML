"""Bases tratadas como Tabela do Excel: o mesmo resultado que o arquivo como o Mercado Livre exportou.

O vendedor formata o relatório como Tabela (Ctrl+T), apaga as linhas de título, liga a linha de totais, converte
percentual em número e às vezes deixa um filtro. Cada leitor tem de devolver as mesmas linhas e os mesmos totais do
arquivo original, nunca contar a linha de totais como dado e pedir o período quando ele sumiu com o título.
Planilhas sintéticas, montadas pelos mesmos construtores dos testes de cada leitor.
"""

from __future__ import annotations

import io
import json
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

import openpyxl
import pytest
from fastapi.testclient import TestClient
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.filters import AutoFilter, FilterColumn, Filters
from openpyxl.worksheet.table import Table, TableStyleInfo

from backend.app.core.local_db import LocalStore
from backend.app.imports import inbox, xlsx_tables
from backend.app.imports import ml_listing_performance_report as listing
from backend.app.imports import ml_listing_prices_report as prices
from backend.app.imports import ml_reports_service as service
from backend.app.imports import ml_sales_report as sales
from backend.app.imports import ml_traffic_report as traffic
from backend.app.imports.ml_ads_report import parse_ml_ads_workbook
from backend.app.imports.report_hints import (
    HintError,
    InputNeeded,
    ReportHints,
    period_from_file_name,
)
from backend.app.main import app
from tests.test_listing_performance import SAMPLE
from tests.test_listing_performance import xlsx as listing_xlsx
from tests.test_listing_prices import CODES, line
from tests.test_listing_prices import sheet as prices_sheet
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_ads_report import _workbook as ads_workbook
from tests.test_ml_sales_report import default_rows
from tests.test_ml_sales_report import workbook as sales_workbook
from tests.test_ml_traffic_report import daily_xlsx, monthly_full_xlsx

LISTING_NAME = "Relatorio_desempenho_publicacoes_2026_10_31-2026_11_30.xlsx"


def _last_row(ws: Any) -> int:
    last = 0
    for number, row in enumerate(ws.iter_rows(values_only=True), start=1):
        if any(v not in (None, "") and str(v).strip() for v in row):
            last = number
    return last


def _to_fraction(value: Any) -> float | None:
    text = value.strip().removesuffix("%").replace(".", "").replace(",", ".") if isinstance(value, str) else ""
    try:
        return float(Decimal(text) / 100)
    except ArithmeticError:
        return None


def treat(content: bytes, sheet: str, header_row: int, *, drop_title: bool = True, totals: bool = True,
          percent: bool = False, filtered: bool = False, typed_total: bool = False, table: bool = True,
          percent_format: str | None = "0.00%", percent_points: bool = False) -> bytes:
    """O que o vendedor faz no Excel: tira o título, faz da área de dados uma Tabela com totais, converte "4,16%"
    em 0,0416 com formato de percentual, filtra. Nomes repetidos viram "Nome2", como o Excel faz.
    ``percent_format=None`` deixa o número sem formato (Geral); ``percent_points`` grava 4,16 em vez de 0,0416.
    ``typed_total`` sem Tabela: "Total" digitado à mão logo abaixo dos dados."""
    book = openpyxl.load_workbook(io.BytesIO(content))
    ws = book[sheet]
    for merged in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(merged))
    last = _last_row(ws)
    if drop_title and header_row > 1:
        ws.delete_rows(1, header_row - 1)
        last -= header_row - 1
        header_row = 1
    width = max(len([c for c in ws[header_row] if c.value not in (None, "")]), 1)
    seen: dict[str, int] = {}
    for cell in ws[header_row][:width]:
        name = str(cell.value).strip() if cell.value not in (None, "") else f"Coluna{cell.column}"
        seen[name] = seen.get(name, 0) + 1
        cell.value = name if seen[name] == 1 else f"{name}{seen[name]}"
    if percent:
        for row in ws.iter_rows(min_row=header_row + 1, max_row=last, max_col=width):
            for cell in row:
                if isinstance(cell.value, str) and cell.value.strip().endswith("%"):
                    fraction = _to_fraction(cell.value)
                    if fraction is not None:
                        cell.value = round(fraction * 100, 6) if percent_points else fraction
                        cell.number_format = percent_format or "General"
    end = last
    if totals or typed_total:
        end = last + 1
        ws.cell(end, 1).value = "Total"
        ws.cell(end, width).value = 999_999  # soma de conferência: nunca pode virar dado
    if table:
        ref_end = end if totals else last
        excel = Table(displayName="Base", ref=f"A{header_row}:{get_column_letter(width)}{ref_end}",
                      totalsRowCount=1 if totals else None)
        excel.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
        if filtered:
            excel.autoFilter = AutoFilter(ref=f"A{header_row}:{get_column_letter(width)}{last}",
                                          filterColumn=[FilterColumn(colId=0, filters=Filters(filter=["x"]))])
        ws.add_table(excel)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


# --- leitura da Tabela ------------------------------------------------------------------------------------------


def test_regions_find_totals_and_filter_through_the_sheet_relations() -> None:
    raw = listing_xlsx(SAMPLE)
    assert xlsx_tables.regions(raw) == []
    treated = treat(raw, "Relatório", 6, filtered=True)
    (region,) = xlsx_tables.regions(treated)
    assert (region.sheet, region.name, region.header_row) == ("Relatório", "Base", 1)
    assert region.totals_rows == 1 and region.filtered
    assert region.last_row == 1 + len(SAMPLE)  # a linha de totais fica fora
    assert xlsx_tables.regions(b"nao e zip") == []


@pytest.mark.parametrize(("fmt", "expected"), [
    ("0.00%", True), ("0%", True), ('0.00"%"', False), ("0.00\\%", False), ("General", False), (None, False),
])
def test_percent_format_ignores_literal_percent(fmt: str | None, expected: bool) -> None:
    assert xlsx_tables.is_percent_format(fmt) is expected


@pytest.mark.parametrize(("label", "expected"), [
    ("Total", True), ("TOTAL GERAL", True), ("Totais", True), ("Soma", True), ("Subtotal: novembro", True),
    ("Totalmente novo", False), ("MLB123", False), ("1001", False), (None, False), (12, False),
])
def test_total_label_only_matches_whole_words(label: Any, expected: bool) -> None:
    assert xlsx_tables.is_total_label(label) is expected


# --- paridade por relatório ---------------------------------------------------------------------------------


def _listing_view(report: listing.ListingPerformanceReport) -> list[tuple[Any, ...]]:
    return sorted((r["listing_id"], r["visits_unique"], r["sales_count"], r["gross"],
                   None if r["share_pct"] is None else Decimal(r["share_pct"])) for r in report.rows)


@pytest.mark.parametrize("variant", [
    {"drop_title": False}, {}, {"percent": True}, {"percent": True, "filtered": True},
    {"totals": False, "typed_total": True},  # "Total" fora da Tabela: a Tabela já termina antes dele
    {"totals": False, "typed_total": True, "table": False},  # sem Tabela: o rótulo "Total" é reconhecido
])
def test_listing_performance_treated_reads_the_same_rows(variant: dict[str, bool]) -> None:
    raw = listing_xlsx(SAMPLE)
    original = listing.parse(raw, LISTING_NAME)
    treated = listing.parse(treat(raw, "Relatório", 6, **variant), LISTING_NAME)
    assert _listing_view(treated) == _listing_view(original)
    assert (treated.period_start, treated.period_end) == (date(2026, 10, 31), date(2026, 11, 30))
    assert not any(r["listing_id"] == "Total" for r in treated.rows)
    if variant.get("drop_title", True):
        assert treated.period_source == "file_name"
    if variant.get("filtered"):
        assert any("filtro" in w for w in treated.warnings)
    if variant.get("typed_total") and variant.get("table") is False:
        assert any("linha(s) de total" in w for w in treated.warnings)


def test_percent_as_number_is_read_in_points_never_as_thousands() -> None:
    rows = [r[:] for r in SAMPLE]
    rows[0][12] = "1,646%"  # vira 0,01646 → 1.646 pontos: não pode virar mil seiscentos e quarenta e seis
    raw = listing_xlsx(rows)
    treated = listing.parse(treat(raw, "Relatório", 6, percent=True), LISTING_NAME)
    first = next(r for r in treated.rows if r["listing_id"] == "1001")
    assert first["share_pct"] == "1.646"
    assert any("células de percentual" in w for w in treated.warnings)


def _with_conversion(share: str = "0%") -> list[list[str]]:
    """Amostra com a conversão do arquivo coerente com vendas ÷ visitas (5%, 1%, 0%, 1%)."""
    rows = [r[:] for r in SAMPLE]
    conversions = {"1001": "5,00%", "1002": "1,00%", "1003": "0,00%", "1004": "0,00%", "1007": "1,00%"}
    for r in rows:
        r[12] = share
        r[13] = conversions.get(r[0], "")
    return rows


@pytest.mark.parametrize(("points", "expected"), [(False, "5"), (True, "5")])
def test_percent_as_plain_number_takes_the_scale_the_row_proves(points: bool, expected: str) -> None:
    """Base tratada com percentual em número sem formato %: 0,05 e 5 viram 5 pontos, provados por vendas ÷ visitas."""
    raw = listing_xlsx(_with_conversion())
    treated = listing.parse(treat(raw, "Relatório", 6, percent=True, percent_format=None, percent_points=points),
                            LISTING_NAME)
    first = next(r for r in treated.rows if r["listing_id"] == "1001")
    assert first["conversion_sales_pct"] == expected
    assert next(r for r in treated.rows if r["listing_id"] == "1002")["conversion_sales_pct"] == "1"
    assert any("comprovada" in w for w in treated.warnings) is (not points)
    # participação 0 não tem escala a provar: fica 0, sem aviso de descarte
    assert {r["share_pct"] for r in treated.rows if r["share_pct"] is not None} == {"0"}
    assert not any("descartado" in w for w in treated.warnings)
    # nenhum indicador depende do percentual do arquivo: a conversão é recalculada das contagens
    assert listing.summary(treated)["conversion_pct"] == listing.summary(listing.parse(raw, LISTING_NAME))["conversion_pct"]


def test_percent_as_plain_number_without_proof_is_dropped_not_guessed() -> None:
    """Participação 1,646% não bate com a fatia das vendas brutas em escala nenhuma: o valor sai vazio, com aviso."""
    raw = listing_xlsx(_with_conversion(share="1,646%"))
    treated = listing.parse(treat(raw, "Relatório", 6, percent=True, percent_format=None), LISTING_NAME)
    assert all(r["share_pct"] is None for r in treated.rows)
    assert any("descartado em vez de adivinhado" in w for w in treated.warnings)
    # a conversão, que tem prova, continua lida
    assert next(r for r in treated.rows if r["listing_id"] == "1001")["conversion_sales_pct"] == "5"


def test_listing_period_is_asked_when_title_and_file_name_are_gone() -> None:
    treated = treat(listing_xlsx(SAMPLE), "Relatório", 6)
    with pytest.raises(InputNeeded) as asked:
        listing.parse(treated, "minha_base.xlsx")
    assert asked.value.need == "period"
    hints = ReportHints(period_start=date(2026, 10, 31), period_end=date(2026, 11, 30))
    informed = listing.parse(treated, "minha_base.xlsx", hints)
    assert informed.period_source == "informed" and informed.period_end == date(2026, 11, 30)
    # Escrito no arquivo vence o informado, com aviso.
    kept = listing.parse(listing_xlsx(SAMPLE), "x.xlsx", ReportHints(period_start=date(2026, 1, 1),
                                                                       period_end=date(2026, 1, 31)))
    assert kept.period_source == "file" and any("foi ignorado" in w for w in kept.warnings)


def _traffic_view(report: traffic.TrafficReport) -> list[tuple[Any, ...]]:
    return [(r["period_date"], r["visits_unique"], r["sales_count"], r["gross"], r["partial"]) for r in report.rows]


def test_daily_traffic_treated_matches_and_period_comes_from_the_rows() -> None:
    raw = daily_xlsx(date(2026, 11, 1), date(2026, 11, 7))
    original = traffic.parse(raw, "Relatorio_desempenho_do_produt.xlsx")
    treated_bytes = treat(raw, "Produto", 6, percent=True)
    treated = traffic.parse(treated_bytes, "minha_base.xlsx")
    assert _traffic_view(treated) == _traffic_view(original)
    assert treated.period_source == "data" and treated.totals_checked  # "Valores totais" continua sendo o controle
    assert treated.totals_mismatch == original.totals_mismatch  # a linha "Total" da Tabela não entrou na conferência
    assert any("datas das linhas" in w for w in treated.warnings)


def test_monthly_traffic_without_title_needs_the_period_for_the_year() -> None:
    rows = [(10, 1000, 40, 30, 28, 33, "3000.50"), (11, 1200, 50, 36, 30, 40, "3600.25")]
    raw = monthly_full_xlsx(2026, rows, date(2026, 11, 30), totals=[2200, 2400])
    original = traffic.parse(raw, "r.xlsx")
    treated = treat(raw, "Produto", 6, percent=True)
    assert service.detect(treated, "base.xlsx") == "ml_traffic"
    with pytest.raises(InputNeeded):
        traffic.parse(treated, "base.xlsx")
    hints = ReportHints(period_start=date(2026, 10, 1), period_end=date(2026, 11, 30))
    informed = traffic.parse(treated, "base.xlsx", hints)
    assert _traffic_view(informed) == _traffic_view(original) and informed.period_source == "informed"
    by_name = traffic.parse(treated, "Relatorio_desempenho_do_produt_2026_10_01-2026_11_30_1.xlsx")
    assert by_name.period_source == "file_name" and _traffic_view(by_name) == _traffic_view(original)


@pytest.mark.parametrize("variant", [{}, {"drop_title": False}, {"totals": False, "typed_total": True, "table": False}])
def test_ads_totals_row_no_longer_kills_the_file(variant: dict[str, bool]) -> None:
    raw = ads_workbook([ads_row("Campanha A", "MLB1"), ads_row("Campanha A", "MLB2", spend="7.50"),
                        ads_row("Total Ofertas", "MLB3")])  # nome de campanha com "Total" continua sendo dado
    original = parse_ml_ads_workbook(raw, file_name="pads.xlsx")
    treated = parse_ml_ads_workbook(treat(raw, "Relatório Anúncios patrocinados", 2, **variant), file_name="p.xlsx")
    assert [(r.ad_id, r.spend) for r in treated.rows] == [(r.ad_id, r.spend) for r in original.rows]
    assert (treated.period_start, treated.period_end) == (original.period_start, original.period_end)


def test_sales_treated_keeps_records_and_drops_the_totals_row() -> None:
    raw = sales_workbook(default_rows())
    original = sales.parse(raw, "vendas.xlsx")
    for variant in ({}, {"totals": False, "typed_total": True, "table": False}):
        treated = sales.parse(treat(raw, "Vendas BR", 6, **variant), "vendas.xlsx")
        assert [(r["order_id"], r["line_amount"], r["quantity"]) for r in treated.records] == \
               [(r["order_id"], r["line_amount"], r["quantity"]) for r in original.records]
        assert len(treated.quarantine) == len(original.quarantine)  # "Total" não vira venda ilegível


def _prices_view(report: prices.ListingPricesReport) -> list[tuple[Any, ...]]:
    return [(r["listing_id"], r["price"], r["competitive_price"], r["tiers"]) for r in report.rows]


def test_prices_read_the_same_with_portuguese_header_and_excel_suffixes() -> None:
    rows = [line("MLB6000001", "10", "8", tiers=("3", "9", "10", "8.5")), line("MLB6000002", "20", "25")]
    raw = prices_sheet(rows)
    name = "Anuncios-2026_12_03-16_29_1.xlsx"
    original = prices.parse(raw, name)
    book = openpyxl.load_workbook(io.BytesIO(raw))
    ws = book["Anúncios"]
    labels = ["Agrupador de variações", "Código do anúncio", "Número do produto", "Número da variação", "Título",
              "Variações", "Revenda", "Preço", "Preço em promoção", "Moeda",
              "Preço competitivo para manter benefícios no Mercado Livre", "Impostos incluídos",
              "Quantidade mínima de compra", "Preço de cada unidade", "Quantidade mínima de compra2",
              "Preço de cada unidade2"]
    assert len(labels) == len(CODES)
    ws.delete_rows(1, 6)  # códigos, títulos, obrigatoriedade e ajuda apagados; só o cabeçalho em português
    ws.insert_rows(1)
    for column, label in enumerate(labels, start=1):
        ws.cell(1, column).value = label
    out = io.BytesIO()
    book.save(out)
    portuguese = treat(out.getvalue(), "Anúncios", 1)
    treated = prices.parse(portuguese, name)
    assert _prices_view(treated) == _prices_view(original)
    # 10 unidades fica "10", não "1E+1" (Decimal.normalize() usa notação científica)
    assert treated.rows[0]["tiers"] == [{"min_quantity": "3", "unit_price": "9"}, {"min_quantity": "10", "unit_price": "8.5"}]
    codes_only = prices.parse(treat(raw, "Anúncios", 1, drop_title=False), name)
    assert _prices_view(codes_only) == _prices_view(original)


# --- período informado: regras e fluxo da prévia -------------------------------------------------------------


def test_hints_are_validated_not_guessed() -> None:
    assert ReportHints.parse("", "", "").empty
    with pytest.raises(HintError, match="início e o fim"):
        ReportHints.parse("2026-11-01", "")
    with pytest.raises(HintError, match="antes do início"):
        ReportHints.parse("2026-11-30", "2026-11-01")
    with pytest.raises(HintError, match="futuro"):
        ReportHints.parse(captured_on="2026-12-11", today=date(2026, 12, 10))
    with pytest.raises(HintError, match="AAAA-MM-DD"):
        ReportHints.parse("01/11/2026", "30/11/2026")
    assert period_from_file_name("x_2026_11_27-2026_12_04_1.xlsx") == (date(2026, 11, 27), date(2026, 12, 4))
    assert period_from_file_name("x_2026_12_04-2026_11_27.xlsx") is None


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    s = LocalStore(tmp_path / "tratadas.db")
    s.initialize()
    monkeypatch.setattr(app.state, "local_store", s, raising=False)
    return s


def test_preview_asks_then_commit_records_the_informed_period(store: LocalStore) -> None:
    treated = treat(listing_xlsx(SAMPLE), "Relatório", 6, percent=True)
    asked = service.preview(treated, "base.xlsx", store, "ws_principal", "loja_oficial")
    assert asked["detected"] == "ml_listing_performance" and asked["needs"] == ["period"]
    assert "Informe o início e o fim" in asked["message"]
    hints = ReportHints(period_start=date(2026, 10, 31), period_end=date(2026, 11, 30))
    ready = service.preview(treated, "base.xlsx", store, "ws_principal", "loja_oficial", hints)
    assert "needs" not in ready and ready["period_source"] == "informed"
    first = service.commit(store, treated, "base.xlsx", workspace_id="ws_principal", profile_id="loja_oficial",
                           principal_id="teste", hints=hints)
    batch = store.get_import_batch(first["batch_id"], "ws_principal") or {}
    manifest = batch["manifest"] if isinstance(batch["manifest"], dict) else json.loads(batch["manifest"])
    assert manifest["period_source"] == "informed"
    # Corrigir o período e publicar de novo não é "já publicado": o valor informado faz parte do lote.
    fixed = ReportHints(period_start=date(2026, 11, 1), period_end=date(2026, 11, 30))
    second = service.commit(store, treated, "base.xlsx", workspace_id="ws_principal", profile_id="loja_oficial",
                            principal_id="teste", hints=fixed)
    assert second["batch_id"] != first["batch_id"] and not second["idempotent"]
    with pytest.raises(InputNeeded):
        service.commit(store, treated, "base.xlsx", workspace_id="ws_principal", profile_id="loja_oficial",
                       principal_id="teste")


def test_api_takes_the_informed_period_and_refuses_bad_dates(store: LocalStore) -> None:
    client = TestClient(app)
    treated = treat(listing_xlsx(SAMPLE), "Relatório", 6)
    files = {"file": ("base.xlsx", treated, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    asked = client.post("/api/v1/ml-reports/preview", files=files)
    assert asked.status_code == 200 and asked.json()["needs"] == ["period"]
    ready = client.post("/api/v1/ml-reports/preview", files=files,
                        data={"period_start": "2026-10-31", "period_end": "2026-11-30"})
    assert ready.status_code == 200 and ready.json()["period"] == {"from": "2026-10-31", "to": "2026-11-30"}
    bad = client.post("/api/v1/ml-reports/preview", files=files, data={"period_start": "2026-11-30",
                                                                       "period_end": "2026-11-01"})
    assert bad.status_code == 422 and "antes do início" in bad.json()["detail"]
    missing = client.post("/api/v1/ml-reports/commit", files=files, data={"confirm": "true"})
    assert missing.status_code == 422 and "Informe o início" in missing.json()["detail"]
    done = client.post("/api/v1/ml-reports/commit", files=files,
                       data={"confirm": "true", "period_start": "2026-10-31", "period_end": "2026-11-30"})
    assert done.status_code == 201 and done.json()["rows_valid"] == len(SAMPLE)


def test_inbox_cannot_ask_so_it_says_to_use_the_import_screen(store: LocalStore, tmp_path: Path) -> None:
    folder = tmp_path / "entrada"
    folder.mkdir()
    path = folder / "base.xlsx"
    path.write_bytes(treat(listing_xlsx(SAMPLE), "Relatório", 6))
    result = inbox.process_file(store, path, folder, workspace_id="ws_principal", profile_id="loja_oficial",
                                principal_id="teste")
    assert result["status"] == "erro" and "tela Importar relatórios" in result["message"]
