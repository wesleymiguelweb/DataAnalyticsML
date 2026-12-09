"""Relatório Evolução do negócio (mês a mês): leitura, meses fora do período, total ignorado, taxa de recompra recalculada,
versão mais recente e publicação. Planilhas sintéticas no formato exportado pelo Mercado Livre (sem dado real)."""

from __future__ import annotations

import io
from decimal import Decimal
from pathlib import Path

import pytest
from openpyxl import Workbook

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_business_report, report_catalog
from backend.app.imports import ml_reports_service as service

HEADER = [
    "Mês", "Visitas", "Compradores únicos", "Média de vendas por comprador", "Novos compradores", "Compradores existentes",
    "Taxa de recompra", "Quantidade de vendas", "Unidades vendidas", "Vendas brutas", "Conversão", "Valor médio por venda",
    "Preço médio por unidade", "Quantidade de vendas canceladas", "Valor de vendas canceladas",
    "Quantidade de vendas devolvidas", "Valor de vendas devolvidas",
]
# mês, visitas, únicos, novos, existentes, vendas, unidades, bruto
MONTHS = [
    ("Janeiro", 10000, 400, 380, 20, 450, 600, 45000),
    ("Fevereiro", 12000, 500, 490, 10, 540, 700, 54000),
    ("Março", 8000, 300, 296, 4, 320, 420, 32000),
]


def _month_row(spec: tuple, *, reported_avg: float | None = None) -> list:
    name, visits, unique, new, existing, sales, units, gross = spec
    ticket = round(gross / sales, 2)
    return [name, visits, unique, ticket if reported_avg is None else reported_avg, new, existing,
            round(existing / unique, 2), sales, units, gross, f"{sales / visits * 100:.2f}".replace(".", ",") + "%",
            ticket, round(gross / units, 2), 0, 0, 0, 0]


def business_xlsx(
    months: list[tuple] | None = None, *, end_text: str = "31 de março de 2026", with_december: bool = True,
    avg_differs: bool = False, with_sheets: bool = True, broken_split: bool = False,
) -> bytes:
    months = MONTHS if months is None else months
    wb = Workbook()
    ws = wb.active
    ws.title = "Negócio"
    ws.append(["Métricas de negócio"])
    ws.append([])
    ws.append([f"Este relatório contém as métricas gerais sobre o seu negócio mês a mês, de 1 de janeiro de 2026 até {end_text}."])
    ws.append([" "])
    ws.append([" ", "Atividade dos compradores", "", "", "", "", "", "Desempenho de vendas"])
    ws.append(HEADER)
    for spec in months:
        row = _month_row(spec, reported_avg=77.7 if avg_differs else None)
        if broken_split and spec[0] == "Fevereiro":
            row[5] = 99  # novos + existentes não fecham com os compradores únicos
        ws.append(row)
    if with_december:
        ws.append(["Dezembro", 0, 0, 0, 0, 0, 0, 0, 0, 0, "0,00%", 0, 0, 0, 0, 0, 0])
    ws.append(["", sum(m[1] for m in months), sum(m[2] for m in months), 0, 0, 0, 0.17, 0, 0, sum(m[7] for m in months)])
    if with_sheets:
        bands = wb.create_sheet("Vendas por faixa de preço")
        bands.append(["Métricas de composição de vendas por faixas de preços"])
        bands.append([])
        bands.append([f"Este relatório contém as métricas de composição das suas vendas de 1 de janeiro de 2026 a {end_text}."])
        bands.append([" "])
        bands.append(["Faixa de preços", "Compradores", "% de compradores", "Vendas brutas", "Conversão"])
        bands.append(["0-29", 500, "40,00%", 20000, "0,89%"])
        bands.append(["29-79", 300, "24,00%", 40000, "0,60%"])
        bands.append(["79-130", 350, "28,00%", 60000, "0,92%"])
        bands.append(["Maior que 129", 100, "8,00%", 80000, "0,34%"])
        bands.append(["0", 1250, "0", 200000, "0"])
        kinds = wb.create_sheet("Vendas por tipo de comprador")
        kinds.append(["Métricas de composição de vendas por tipo de comprador"])
        kinds.append([])
        kinds.append([f"Este relatório contém as métricas de composição de vendas por tipo de comprador, de 1 de janeiro de 2026 até {end_text}. "])
        kinds.append([" "])
        kinds.append(["Tipo de compradores", "Quantidade de compradores", "% de compradores", "Vendas brutas",
                      "% de participação nas vendas", "Conversão"])
        kinds.append(["Novos", 1166, "97,17%", 125000, "97,66%", "2,66%"])
        kinds.append(["Frequentes", 34, "2,83%", 3000, "2,34%", "0,04%"])
        kinds.append(["", 1200, "0", 128000, "0", "0"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    local = LocalStore(tmp_path / "t.db")
    local.initialize()
    return local


def test_detects_by_header_not_by_file_name() -> None:
    assert ml_business_report.detect(business_xlsx(), "qualquer.xlsx")
    assert not ml_business_report.detect(business_xlsx(), "relatorio.csv")
    other = Workbook()
    other.active.append(["Métricas de negócio"])
    other.active.append(["a", "b"])
    out = io.BytesIO()
    other.save(out)
    assert not ml_business_report.detect(out.getvalue(), "x.xlsx")
    assert service.detect(business_xlsx(), "e.xlsx") == "ml_business_evolution"


def test_parses_months_with_year_from_the_period_and_ignores_total_and_future_month() -> None:
    report = ml_business_report.parse(business_xlsx(), "e.xlsx")
    months = [r for r in report.rows if r["grain"] == "month"]
    assert [r["period_date"] for r in months] == ["2026-01-01", "2026-02-01", "2026-03-01"]
    assert report.period_start.isoformat() == "2026-01-01" and report.period_end.isoformat() == "2026-03-31"
    jan = months[0]
    assert jan["visits"] == "10000" and jan["unique_buyers"] == "400" and jan["new_buyers"] == "380"
    assert jan["existing_buyers"] == "20" and jan["gross"] == "45000" and jan["conversion_pct"] == "4.50"
    assert not jan["partial"]
    assert any("dezembro" in w.lower() for w in report.warnings)  # mês depois do fim vem zerado: ignorado, não gravado
    assert not report.quarantine
    assert sum(1 for r in report.rows if r["grain"] == "month") == 3  # nenhuma linha do total


def test_repurchase_rate_is_recomputed_from_counts_because_the_export_rounds_it() -> None:
    report = ml_business_report.parse(business_xlsx(), "e.xlsx")
    march = next(r for r in report.rows if r["grain"] == "month" and r["period_date"] == "2026-03-01")
    assert march["repurchase_rate_reported"] == "0.01"
    assert Decimal(march["repurchase_pct"]) == Decimal("1.3333")  # 4 ÷ 300, não o 0,01 arredondado do arquivo


def test_month_that_contains_the_end_is_partial_only_when_the_period_stops_before_month_end() -> None:
    full = ml_business_report.parse(business_xlsx(), "e.xlsx")
    assert not any(r["partial"] for r in full.rows if r["grain"] == "month")
    midway = ml_business_report.parse(business_xlsx(end_text="15 de março de 2026"), "e.xlsx")
    marches = [r for r in midway.rows if r["grain"] == "month"]
    assert [r["partial"] for r in marches] == [False, False, True]
    assert any("incompleto" in w for w in midway.warnings)


def test_blank_cell_is_unavailable_not_zero() -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Negócio"
    ws.append(["Métricas de negócio"])
    ws.append([])
    ws.append(["Este relatório contém as métricas gerais sobre o seu negócio mês a mês, de 1 de janeiro de 2026 até 31 de janeiro de 2026."])
    ws.append([])
    ws.append([])
    ws.append(HEADER)
    row = _month_row(MONTHS[0])
    row[2] = None  # compradores únicos em branco
    ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    month = ml_business_report.parse(out.getvalue(), "e.xlsx").rows[0]
    assert month["unique_buyers"] is None and month["repurchase_pct"] is None
    assert month["visits"] == "10000"


def test_price_band_and_buyer_type_rows_are_read_and_totals_skipped() -> None:
    report = ml_business_report.parse(business_xlsx(), "e.xlsx")
    bands = [r for r in report.rows if r["grain"] == "price_band"]
    assert [b["band"] for b in bands] == ["0-29", "29-79", "79-130", "Maior que 129"]
    assert bands[0]["buyers"] == "500" and bands[0]["conversion_pct"] == "0.89" and bands[0]["gross"] == "20000"
    types = [r for r in report.rows if r["grain"] == "buyer_type"]
    assert [t["buyer_type"] for t in types] == ["Novos", "Frequentes"]
    assert types[1]["buyers"] == "34" and types[1]["sales_share_pct"] == "2.34"
    assert all(r["period_start"] == "2026-01-01" and r["period_end"] == "2026-03-31" for r in bands + types)
    # compradores por faixa somam mais que os únicos: o mesmo comprador aparece em mais de uma faixa
    assert any("mais de uma faixa" in w for w in report.warnings)


def test_workbook_without_the_composition_sheets_still_reads_the_months() -> None:
    report = ml_business_report.parse(business_xlsx(with_sheets=False), "e.xlsx")
    assert {r["grain"] for r in report.rows} == {"month"}


def test_warns_when_the_buyers_split_does_not_add_up() -> None:
    report = ml_business_report.parse(business_xlsx(broken_split=True), "e.xlsx")
    assert any("fevereiro" in w.lower() and "novos" in w.lower() for w in report.warnings)


def test_average_per_buyer_column_that_repeats_the_ticket_is_dropped_with_a_warning() -> None:
    same = ml_business_report.parse(business_xlsx(), "e.xlsx")
    assert all("avg_sales_per_buyer" not in r for r in same.rows if r["grain"] == "month")
    assert any("Média de vendas por comprador" in w for w in same.warnings)
    different = ml_business_report.parse(business_xlsx(avg_differs=True), "e.xlsx")
    assert all(r["avg_sales_per_buyer"] == "77.7" for r in different.rows if r["grain"] == "month")
    assert not any("Média de vendas por comprador" in w for w in different.warnings)


def test_period_text_is_required() -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Negócio"
    ws.append(["Métricas de negócio"])
    ws.append([])
    ws.append(["sem período aqui"])
    ws.append([])
    ws.append([])
    ws.append(HEADER)
    ws.append(_month_row(MONTHS[0]))
    out = io.BytesIO()
    wb.save(out)
    with pytest.raises(ml_business_report.MlBusinessReportError, match="período"):
        ml_business_report.parse(out.getvalue(), "e.xlsx")


def test_preview_and_commit_publish_months_and_compositions(store: LocalStore) -> None:
    content = business_xlsx()
    preview = service.preview(content, "e.xlsx", store, "ws_principal", "loja_oficial")
    assert preview["detected"] == "ml_business_evolution"
    assert preview["period"] == {"from": "2026-01-01", "to": "2026-03-31"}
    assert preview["months"] == 3 and preview["price_bands"] == 4 and preview["buyer_types"] == 2
    assert preview["rows_valid"] == 9 and preview["rows_quarantined"] == 0
    assert preview["unique_buyers_last_month"] == "300" and preview["repurchase_pct_last_month"] == "1.33"

    committed = service.commit(store, content, "e.xlsx", workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    assert committed["kind"] == "ml_business_evolution" and committed["rows_valid"] == 9 and not committed["idempotent"]
    months = store.list_business("ws_principal", "loja_oficial", "month")
    assert [m["period_date"] for m in months] == ["2026-01-01", "2026-02-01", "2026-03-01"]
    assert len(store.list_business("ws_principal", "loja_oficial", "price_band")) == 4
    assert len(store.list_business("ws_principal", "loja_oficial", "buyer_type")) == 2

    again = service.commit(store, content, "e.xlsx", workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    assert again["idempotent"] is True
    assert len(store.list_business("ws_principal", "loja_oficial", "month")) == 3


def test_newer_export_replaces_the_same_month_and_keeps_the_others(store: LocalStore) -> None:
    service.commit(store, business_xlsx(), "a.xlsx", workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    revised = [("Janeiro", 10000, 400, 380, 20, 450, 600, 45000), ("Fevereiro", 12000, 500, 490, 10, 540, 700, 60000),
               ("Março", 8000, 300, 296, 4, 320, 420, 32000)]
    service.commit(store, business_xlsx(revised), "b.xlsx", workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    months = {m["period_date"]: m for m in store.list_business("ws_principal", "loja_oficial", "month")}
    assert len(months) == 3 and months["2026-02-01"]["gross"] == "60000" and months["2026-01-01"]["gross"] == "45000"


def test_catalog_lists_the_report_as_supported_and_no_longer_as_not_needed() -> None:
    assert any(item["kind"] == "ml_business_evolution" for item in report_catalog.SUPPORTED)
    assert all(item["id"] != "ml_business_evolution" for item in report_catalog.KNOWN)


def test_partial_month_does_not_replace_a_complete_published_one(store: LocalStore) -> None:
    service.commit(store, business_xlsx(), "a.xlsx", workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    cut = [("Janeiro", 10000, 400, 380, 20, 450, 600, 45000), ("Fevereiro", 12000, 500, 490, 10, 540, 700, 54000),
           ("Março", 4000, 150, 148, 2, 160, 210, 16000)]
    result = service.commit(store, business_xlsx(cut, end_text="15 de março de 2026"), "b.xlsx",
                            workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    assert any("2026-03-01" in w for w in result["warnings"])
    march = next(m for m in store.list_business("ws_principal", "loja_oficial", "month") if m["period_date"] == "2026-03-01")
    assert march["gross"] == "32000" and not march["partial"]
