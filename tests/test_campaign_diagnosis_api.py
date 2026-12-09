"""Rota do diagnóstico de campanhas: lê o relatório de campanha publicado e junta o teto mensal digitado."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_campaign_summary_report import _row, _workbook

URL = "/api/v1/management/campaign-diagnosis"
WEEKS = [("2026-11-02", "2026-11-08"), ("2026-11-09", "2026-11-15"), ("2026-11-16", "2026-11-22")]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "diagnosis.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, rows: list[tuple[object, ...]], name: str = "campanha.xlsx"):
    return client.post("/api/v1/ml-reports/commit", files={"file": (name, _workbook(rows))}, data={"confirm": "true"})


def seed(client: TestClient) -> None:
    rows = []
    for start, end in WEEKS:
        # "Boa": perde por orçamento e retorna 16x contra objetivo 8x. "Ruim": perde por classificação e retorna 2x.
        rows.append(_row("Boa", start, end, spend="100.00", revenue="1600.00", drev="1200.00", irev="400.00",
                         won=60, lost_budget=30, lost_rank=10, roas_target="8.00"))
        rows.append(_row("Ruim", start, end, spend="200.00", revenue="400.00", drev="300.00", irev="100.00",
                         won=5, lost_budget=0, lost_rank=95, roas_target="8.00"))
    assert publish(client, rows).status_code == 201


def test_diagnosis_reads_the_published_weekly_report(client: TestClient) -> None:
    seed(client)
    body = client.get(URL).json()
    assert body["status"] == "ok" and body["weeks_used"] == 3
    assert body["period"] == {"from": "2026-11-02", "to": "2026-11-22"}
    assert [c["campaign"] for c in body["campaigns"]] == ["Ruim", "Boa"]  # por gasto
    by = {c["campaign"]: c for c in body["campaigns"]}
    assert by["Boa"]["verdict"] == "candidata_a_verba" and by["Ruim"]["verdict"] == "abaixo_do_objetivo"
    assert by["Boa"]["roas"] == "16.00" and by["Ruim"]["roas"] == "2.00"


def test_response_carries_data_as_of_calculation_time_and_source(client: TestClient) -> None:
    seed(client)
    body = client.get(URL).json()
    assert body["data_as_of"] == "2026-11-22" and body["calculated_at"]
    assert "Relatório de campanha" in body["source"]


def test_weeks_parameter_limits_the_window(client: TestClient) -> None:
    seed(client)
    body = client.get(URL + "?weeks=2").json()
    assert body["weeks_used"] == 2 and body["period"]["from"] == "2026-11-09"
    assert client.get(URL + "?weeks=0").status_code == 422
    assert client.get(URL + "?weeks=27").status_code == 422


def test_monthly_cap_typed_in_verba_por_campanha_shows_up_for_the_month_of_the_data(client: TestClient) -> None:
    seed(client)
    saved = client.put("/api/v1/management/ads-budget", json={"month": "2026-11", "items": [{"campaign": "Boa", "amount": "900"}]})
    assert saved.status_code == 200
    body = client.get(URL).json()
    by = {c["campaign"]: c for c in body["campaigns"]}
    assert body["cap_month"] == "2026-11"
    assert by["Boa"]["monthly_cap"] is not None and float(by["Boa"]["monthly_cap"]) == 900
    assert by["Ruim"]["monthly_cap"] is None


def test_account_level_budget_is_not_mistaken_for_a_campaign_cap(client: TestClient) -> None:
    seed(client)
    client.put("/api/v1/management/ads-budget", json={"month": "2026-11", "items": [{"campaign": "__conta__", "amount": "5000"}]})
    campaigns = client.get(URL).json()["campaigns"]
    assert all(c["monthly_cap"] is None for c in campaigns)
    assert "__conta__" not in {c["campaign"] for c in campaigns}


def test_without_a_published_report_it_says_so_instead_of_failing(client: TestClient) -> None:
    body = client.get(URL)
    assert body.status_code == 200 and body.json()["status"] == "sem_dados" and body.json()["campaigns"] == []


def test_other_profile_does_not_see_the_data(client: TestClient) -> None:
    seed(client)
    other = client.get(URL + "?profile_id=outra_loja").json()
    assert other["status"] == "sem_dados"
