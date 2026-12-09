"""Rota de projeção: fechamento do mês, meta digitada e cenário de Ads a partir das vendas e campanhas publicadas."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.api.v1 import management
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_campaign_summary_report import _row
from tests.test_ml_campaign_summary_report import _workbook as campaign_workbook
from tests.test_ml_sales_report import sale, workbook

URL = "/api/v1/management/projection"
GOAL_URL = "/api/v1/management/revenue-goal"
MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro"]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "projection.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(management, "_today", lambda: date(2026, 12, 9))
    return TestClient(app)


def revenue_of(day: date) -> float:
    return 200.0 if day.weekday() == 0 else 100.0


def seed_sales(client: TestClient, start: str = "2026-08-01", end: str = "2026-12-08") -> None:
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    rows = []
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        value = revenue_of(day)
        rows.append(sale(str(1000 + offset), f"{day.day} de {MONTHS[day.month - 1]} de {day.year} 10:00 hs.",
                         "Entregue", 1, value, -10.0, "", value - 10.0, price=value))
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("vendas.xlsx", workbook(rows))}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def test_without_sales_the_screen_gets_an_empty_state(client: TestClient) -> None:
    body = client.get(URL).json()
    assert body["status"] == "empty" and "Importe" in body["message"]


def test_projection_reads_published_sales_and_projects_the_month(client: TestClient) -> None:
    seed_sales(client)
    body = client.get(URL).json()
    assert body["status"] == "ok" and body["month"] == "2026-12" and body["as_of"] == "2026-12-08"
    assert body["projection"]["method"] == "dia_da_semana"
    expected = sum(revenue_of(date(2026, 12, d)) for d in range(1, 32))
    assert float(body["projection"]["central"]) == expected
    assert body["backtest"]["tests"] == 9


def test_the_current_day_is_left_out_because_the_export_is_incomplete(client: TestClient) -> None:
    seed_sales(client, end="2026-12-09")          # a planilha já traz o dia 9, que ainda está aberto
    body = client.get(URL).json()
    assert body["as_of"] == "2026-12-08" and body["days_elapsed"] == 8
    assert body["actual_to_date"] == "900.00"       # 1 segunda (dia 7: 200) + 7 dias de 100, sem o dia 9


def test_old_data_is_flagged_with_the_days_since_the_last_import(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    seed_sales(client)
    monkeypatch.setattr(management, "_today", lambda: date(2026, 12, 12))
    body = client.get(URL).json()
    assert body["as_of"] == "2026-12-08" and body["stale_days"] == 3
    assert any("dias sem importação" in note.lower() or "sem importar" in note.lower() for note in body["data_notes"])


def test_response_carries_provenance(client: TestClient) -> None:
    seed_sales(client)
    body = client.get(URL).json()
    assert body["data_as_of"] == "2026-12-08" and body["calculated_at"] and "vendas" in body["source"].lower()


def test_goal_defaults_to_none_and_the_margin_to_3_percent_unavailable_without_costs(client: TestClient) -> None:
    seed_sales(client)
    goal = client.get(URL).json()["goal"]
    assert goal["status"] == "sem_meta" and goal["target"] is None
    assert goal["min_contribution_margin_pct"] == "3" and goal["contribution"]["status"] == "unavailable"


def test_saving_a_goal_returns_weekly_required_revenue(client: TestClient) -> None:
    seed_sales(client)
    assert client.put(GOAL_URL, json={"month": "2026-12", "target": "5000.00"}).status_code == 200
    goal = client.get(URL).json()["goal"]
    assert goal["status"] == "ok" and goal["target"] == "5000.00"
    assert round(sum(float(w["required"]) for w in goal["weeks"]), 2) == 5000.0 - 900.0


def test_clearing_the_goal_goes_back_to_no_goal(client: TestClient) -> None:
    seed_sales(client)
    client.put(GOAL_URL, json={"month": "2026-12", "target": "5000.00"})
    assert client.put(GOAL_URL, json={"month": "2026-12", "target": None}).status_code == 200
    assert client.get(URL).json()["goal"]["status"] == "sem_meta"


def test_goal_is_per_month(client: TestClient) -> None:
    seed_sales(client)
    client.put(GOAL_URL, json={"month": "2026-11", "target": "9999.00"})
    assert client.get(URL).json()["goal"]["status"] == "sem_meta"


def test_margin_can_be_changed_without_touching_the_goal(client: TestClient) -> None:
    seed_sales(client)
    client.put(GOAL_URL, json={"month": "2026-12", "target": "5000.00"})
    assert client.put(GOAL_URL, json={"month": "2026-12", "min_contribution_margin_pct": "5"}).status_code == 200
    goal = client.get(URL).json()["goal"]
    assert goal["min_contribution_margin_pct"] == "5" and goal["target"] == "5000.00"


@pytest.mark.parametrize("body", [
    {"month": "12/2026", "target": "100.00"},
    {"month": "2026-13", "target": "100.00"},
    {"month": "2026-12", "target": "-5"},
    {"month": "2026-12", "target": "abc"},
    {"month": "2026-12", "target": "10.123"},
    {"month": "2026-12", "min_contribution_margin_pct": "120"},
    {"month": "2026-12", "target": "1", "extra_field": "x"},
    {"month": "2026-12"},
])
def test_goal_validation_rejects_bad_input(client: TestClient, body: dict) -> None:
    assert client.put(GOAL_URL, json=body).status_code == 422


def test_ads_scenario_comes_from_the_published_campaign_report(client: TestClient) -> None:
    seed_sales(client)
    rows = []
    for start, end in [("2026-11-02", "2026-11-08"), ("2026-11-09", "2026-11-15")]:
        rows.append(_row("Boa", start, end, spend="100.00", revenue="1600.00", drev="1200.00", irev="400.00",
                         won=40, lost_budget=30, lost_rank=30, roas_target="8.00"))
    assert client.post("/api/v1/ml-reports/commit", files={"file": ("campanha.xlsx", campaign_workbook(rows))},
                       data={"confirm": "true"}).status_code == 201
    scenario = client.get(URL).json()["ads_scenario"]
    assert scenario["kind"] == "teto_otimista" and scenario["status"] == "ok"
    assert scenario["totals"]["extra_spend"] == "150.00" and scenario["totals"]["extra_revenue"] == "2400.00"


def test_ads_scenario_is_empty_without_a_campaign_report(client: TestClient) -> None:
    seed_sales(client)
    assert client.get(URL).json()["ads_scenario"]["status"] == "empty"


def test_projection_without_enough_history_says_so_and_still_gives_the_unvalidated_run_rate(client: TestClient) -> None:
    seed_sales(client, start="2026-11-10")
    body = client.get(URL).json()
    assert body["status"] == "insufficient_history" and body["projection"] is None
    assert body["run_rate"]["validated"] is False
    assert body["goal"]["status"] == "sem_projecao"
