"""Rotina por janela (diário, semanal, 30/60/90 dias): janelas, cobertura por fonte, leituras comparáveis, faixa do
dia e o que exportar. Planilhas sintéticas no formato do Mercado Livre."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import routine
from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_reports_service as service
from backend.app.main import app
from tests.test_listing_prices import line, sheet
from tests.test_ml_campaign_summary_report import _row as campaign_row
from tests.test_ml_campaign_summary_report import _workbook as campaign_workbook
from tests.test_ml_traffic_report import daily_xlsx

TODAY = date(2026, 12, 10)  # quinta-feira


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    s = LocalStore(tmp_path / "rotina.db")
    s.initialize()
    monkeypatch.setattr(app.state, "local_store", s, raising=False)
    return s


def commit(store: LocalStore, content: bytes, name: str) -> dict:
    return service.commit(store, content, name, workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")


def seed(store: LocalStore) -> None:
    # visitas e vendas por dia de 01/10 a 10/12 (10/12 é o dia da exportação: incompleto, fica de fora)
    commit(store, daily_xlsx(date(2026, 10, 1), TODAY, visits=1000, sales=25), "Relatorio_desempenho_do_produt.xlsx")
    rows, monday = [], date(2026, 10, 12)
    while monday <= date(2026, 11, 30):  # 8 semanas de Ads, segunda a domingo
        rows.append(campaign_row("Camp A", monday.isoformat(), (monday + timedelta(days=6)).isoformat(),
                                 spend="50.00", revenue="400.00", drev="300.00", irev="100.00"))
        monday += timedelta(days=7)
    commit(store, campaign_workbook(rows), "campanha.xlsx")


def build(store: LocalStore, **kwargs) -> dict:
    return routine.build_routine(store, workspace_id="ws_principal", profile_id="loja_oficial", today=TODAY, **kwargs)


def reading(result: dict, ident: str) -> dict:
    return next(r for r in result["readings"] if r["id"] == ident)


def lane(result: dict, ident: str) -> dict:
    return next(item for item in result["lanes"] if item["id"] == ident)


def test_windows_close_on_weeks_and_keep_the_weekday_mix() -> None:
    anchor = date(2026, 12, 9)  # quarta
    target, base, _ = routine.windows("week", anchor)
    assert (target.start, target.end) == (date(2026, 11, 30), date(2026, 12, 6))  # segunda a domingo
    assert (base[0].start, base[0].end) == (date(2026, 11, 23), date(2026, 11, 29))
    target, base, note = routine.windows("30", anchor)
    assert (target.start, target.end, target.days) == (date(2026, 11, 9), date(2026, 12, 6), 28)
    assert (base[0].start, base[0].end) == (date(2026, 10, 12), date(2026, 11, 8)) and "4 semanas" in note
    assert routine.windows("60", anchor)[0].days == 63 and routine.windows("90", anchor)[0].days == 91
    target, base, _ = routine.windows("30", anchor, "days")
    assert (target.start, target.end) == (date(2026, 11, 10), anchor) and base[0].end == date(2026, 11, 9)
    target, base, _ = routine.windows("day", anchor)
    assert target.days == 1 and [b.start for b in base] == [anchor - timedelta(days=7 * k) for k in range(1, 5)]
    assert routine.last_sunday(date(2026, 12, 6)) == date(2026, 12, 6)


def test_week_reads_traffic_ads_and_gross_tacos(store: LocalStore) -> None:
    seed(store)
    result = build(store, cadence="week")
    assert result["window"] == {"from": "2026-11-30", "to": "2026-12-06", "days": 7}
    assert lane(result, "trafego")["status"] == "complete" and lane(result, "ads_semana")["status"] == "complete"
    gross = reading(result, "gross")
    assert gross["value"] == "17587.50" and gross["baseline"] == "17587.50" and gross["change"] == {"kind": "pct", "value": "0.00"}
    assert reading(result, "conversion")["value"] == "2.50" and reading(result, "acos")["value"] == "12.50"
    assert reading(result, "tacos_gross")["value"] == "0.28"  # 50 ÷ 17.587,50: soma sobre soma
    assert reading(result, "sales_gross")["value"] is None  # sem planilha de vendas: indisponível, não zero
    assert {c["lane"] for c in result["checklist"]} >= {"vendas", "desempenho_anuncio", "precos"}
    assert "ads_anuncio" not in {c["lane"] for c in result["checklist"]}  # regra do mês em andamento, não da janela


def test_thirty_days_as_closed_weeks_against_the_four_before(store: LocalStore) -> None:
    seed(store)
    result = build(store, cadence="30")
    assert result["window"]["days"] == 28 and result["baseline"][0] == {"from": "2026-10-12", "to": "2026-11-08", "days": 28}
    spend = reading(result, "ads_spend")
    assert spend["value"] == "200.00" and spend["baseline"] == "200.00"
    ninety = build(store, cadence="90")
    assert reading(ninety, "gross")["value"] is None  # 07/09 a 06/12: o relatório por dia começa em 01/10
    assert lane(ninety, "trafego")["export"] == {"menu": routine.LANES["trafego"][2], "from": "2026-06-08",
                                                  "to": "2026-12-06"}
    assert lane(ninety, "trafego")["target"]["missing"] == [{"from": "2026-09-07", "to": "2026-09-30"}]


def test_running_days_leave_weekly_ads_partial(store: LocalStore) -> None:
    seed(store)
    result = build(store, cadence="30", align="days")
    assert result["window"] == {"from": "2026-11-10", "to": "2026-12-09", "days": 30}
    assert lane(result, "ads_semana")["status"] == "partial"
    # as pontas (10 a 15/11, 07 a 09/12) nunca fecham semana: pedir para exportar seria ruído
    assert lane(result, "ads_semana")["export"] is None and "use semanas fechadas" in lane(result, "ads_semana")["note"]
    assert reading(result, "ads_spend")["value"] is None and reading(result, "tacos_gross")["value"] is None
    assert reading(result, "visits")["value"] == "30000"  # o relatório por dia recorta qualquer janela


def test_day_uses_a_band_of_the_same_weekday(store: LocalStore) -> None:
    seed(store)
    normal = build(store, cadence="day")
    gross = reading(normal, "gross")
    assert normal["window"]["from"] == "2026-12-09" and gross["status"] == "ok"
    assert gross["band"] == {"min": "2512.50", "max": "2512.50", "mean": "2512.50", "n": 4}
    assert lane(normal, "ads_semana")["status"] == "not_applicable" and reading(normal, "acos")["value"] is None
    # rotina diária = um relatório: publicações e vendas entram na semanal, não no checklist do dia
    assert lane(normal, "desempenho_anuncio")["status"] == "not_applicable"
    assert [c["lane"] for c in normal["checklist"]] == []
    # o último dia de cada exportação é o da exportação (incompleto): 03/12 fica de fora, 02/12 entra
    commit(store, daily_xlsx(date(2026, 12, 2), date(2026, 12, 3), visits=1000, sales=30), "Relatorio_desempenho_do_produt_1.xlsx")
    commit(store, daily_xlsx(date(2026, 12, 9), TODAY, visits=1000, sales=60), "Relatorio_desempenho_do_produt_2.xlsx")
    spike = build(store, cadence="day")
    assert reading(spike, "gross")["value"] == "6030.00" and reading(spike, "gross")["status"] == "outside_band"
    sales = reading(spike, "sales")  # 30, 25, 25, 25: a média de contagens guarda os centavos
    assert sales["band"] == {"min": "25", "max": "30", "mean": "26.25", "n": 4} and sales["baseline"] == "26.25"
    assert sales["change"] == {"kind": "pct", "value": "128.57"}
    missing = build(store, cadence="day", anchor=date(2026, 9, 30))
    assert [c["lane"] for c in missing["checklist"]] == ["trafego"]


def test_anchor_never_reaches_today_and_route_validates(store: LocalStore) -> None:
    seed(store)
    assert build(store, cadence="day", anchor=TODAY)["anchor"] == "2026-12-09"
    client = TestClient(app)
    assert client.get("/api/v1/management/routine?cadence=45").status_code == 422
    assert client.get("/api/v1/management/routine?cadence=30&align=meses").status_code == 422
    body = client.get("/api/v1/management/routine?cadence=week&anchor=2026-12-09").json()
    assert body["cadence"] == "week" and body["window"]["to"] == "2026-12-06" and body["plan"][0]["cadence"] == "day"


def test_empty_store_says_what_to_export(store: LocalStore) -> None:
    result = build(store, cadence="week")
    assert result["status"] == "unavailable" and all(r["value"] is None for r in result["readings"])
    assert {c["lane"] for c in result["checklist"]} >= {"trafego", "ads_semana", "vendas"}
    assert lane(result, "precos")["note"].startswith("Nenhuma planilha de preços")


def test_price_snapshot_counts_by_age_at_the_window_end(store: LocalStore) -> None:
    commit(store, sheet([line("MLB1000001", "24.9", "19.92"), line("MLB1000002", "10", "11")]),
           "Anuncios-2026_11_20-10_00.xlsx")
    stale = build(store, cadence="week")  # janela até 06/12: retrato de 16 dias
    assert lane(stale, "precos")["status"] == "stale" and stale["prices"]["age_days"] == 16
    assert stale["prices"]["above_channel"] == 1 and stale["prices"]["with_channel_price"] == 2
    commit(store, sheet([line("MLB1000001", "21.9", "19.92")]), "Anuncios-2026_12_05-09_00.xlsx")
    fresh = build(store, cadence="week")
    assert lane(fresh, "precos")["status"] == "complete" and fresh["prices"]["captured_on"] == "2026-12-05"
    assert build(store, cadence="week", anchor=date(2026, 11, 22))["prices"]["captured_on"] == "2026-11-20"  # nunca o futuro
