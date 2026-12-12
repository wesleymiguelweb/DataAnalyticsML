"""Rota dos indicadores semanais: relatório de campanha publicado + faturamento da loja nas semanas completas."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.api.v1 import management
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_campaign_summary_report import _row, _workbook
from tests.test_projection_api import seed_sales

URL = "/api/v1/management/weekly-indicators"
WEEKS = [("2026-11-02", "2026-11-08"), ("2026-11-09", "2026-11-15"), ("2026-11-16", "2026-11-22")]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "weekly.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(management, "_today", lambda: date(2026, 12, 9))
    return TestClient(app)


def seed_campaigns(client: TestClient) -> None:
    rows = []
    for index, (start, end) in enumerate(WEEKS):
        spend = 100 + 50 * index
        rows.append(_row("Boa", start, end, spend=f"{spend}.00", revenue="1600.00", drev="1200.00", irev="400.00",
                         won=60, lost_budget=30, lost_rank=10, roas_target="8.00"))
        rows.append(_row("Ruim", start, end, spend="200.00", revenue="400.00", drev="300.00", irev="100.00",
                         won=5, lost_budget=0, lost_rank=95, roas_target="8.00"))
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("campanha.xlsx", _workbook(rows))}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def indicator(body: dict, ident: str) -> dict:
    return next(i for i in body["indicators"] if i["id"] == ident)


def test_without_a_campaign_report_there_is_nothing_to_show(client: TestClient) -> None:
    body = client.get(URL).json()
    assert body["status"] == "sem_dados" and body["weeks"] == []


def test_series_comes_from_the_published_weekly_campaign_report(client: TestClient) -> None:
    seed_campaigns(client)
    body = client.get(URL).json()
    assert body["status"] == "ok" and [w["from"] for w in body["weeks"]] == [w[0] for w in WEEKS]
    assert indicator(body, "spend")["values"] == ["300.00", "350.00", "400.00"]
    assert indicator(body, "attributed_revenue")["values"] == ["2000.00"] * 3
    assert indicator(body, "spend")["changes"][1] == "16.67"        # 300 -> 350


def test_weeks_parameter_limits_the_window(client: TestClient) -> None:
    seed_campaigns(client)
    body = client.get(URL, params={"weeks": 2}).json()
    assert [w["from"] for w in body["weeks"]] == ["2026-11-09", "2026-11-16"]
    assert client.get(URL, params={"weeks": 0}).status_code == 422
    assert client.get(URL, params={"weeks": 99}).status_code == 422


def test_store_sales_and_the_spend_ratio_appear_for_complete_sales_weeks(client: TestClient) -> None:
    seed_sales(client)                      # 2026-08-01 a 2026-12-08, segunda 200 e demais dias 100: semana cheia = 800
    seed_campaigns(client)
    body = client.get(URL).json()
    assert indicator(body, "gross_sales")["values"] == ["800.00"] * 3
    assert indicator(body, "tacos")["values"] == ["37.50", "43.75", "50.00"]     # gasto ÷ 800


def test_without_sales_the_store_indicators_are_unavailable_not_zero(client: TestClient) -> None:
    seed_campaigns(client)
    body = client.get(URL).json()
    assert indicator(body, "gross_sales")["values"] == [None] * 3 and indicator(body, "tacos")["values"] == [None] * 3


def test_sales_in_a_week_not_fully_covered_are_not_used(client: TestClient) -> None:
    seed_sales(client, start="2026-11-04")              # a semana de 02/11 fica com 5 de 7 dias de vendas
    seed_campaigns(client)
    body = client.get(URL).json()
    assert indicator(body, "gross_sales")["values"] == [None, "800.00", "800.00"]


def test_response_carries_provenance_and_the_reading_rules(client: TestClient) -> None:
    seed_campaigns(client)
    body = client.get(URL).json()
    assert body["data_as_of"] == "2026-11-22" and body["calculated_at"]
    assert "campanha" in body["source"].lower() and body["how_to_read"]


def test_sales_that_fail_the_ml_check_do_not_enter_the_weekly_ratio(client: TestClient) -> None:
    from tests.test_listing_performance import row as perf_row
    from tests.test_listing_performance import xlsx as perf_xlsx

    seed_sales(client)
    seed_campaigns(client)
    # O relatório de desempenho do ML registra muito mais vendas no período do que a planilha importada: ela é um
    # recorte. Gasto ÷ faturamento de um recorte não é TACOS; a semana fica indisponível. A projeção também.
    report = perf_xlsx([perf_row("1001", "Tapete", "100000", "4000", "R$ 900.000")],
                       start="1 de novembro de 2026", end="30 de novembro de 2026")
    assert client.post("/api/v1/ml-reports/commit", files={"file": ("desempenho.xlsx", report)}, data={"confirm": "true"}).status_code == 201
    body = client.get(URL).json()
    assert indicator(body, "gross_sales")["values"] == [None] * 3 and indicator(body, "tacos")["values"] == [None] * 3
    assert indicator(body, "spend")["values"] == ["300.00", "350.00", "400.00"]  # o lado dos Ads continua
    projection = client.get("/api/v1/management/projection").json()
    assert projection["status"] == "insufficient_history" and "Vendas incompletas" in projection["reason"]
    assert projection["run_rate"] is None
