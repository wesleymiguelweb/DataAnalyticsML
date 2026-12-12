"""Bloco de contexto comum (B4): toda leitura GET de gestão/analytics carimba calculated_at e
declara data_as_of — derivado da cobertura do payload ou null explícito, nunca inventado."""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.context import stamp_context
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_brand_plan_api import summary_row, summary_workbook
from tests.test_ml_ads_report import _row as ads_row
from tests.test_query_engine import ads_workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "context.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    test_client = TestClient(app)
    weeks = [("2026-12-01", "2026-12-07"), ("2026-12-08", "2026-12-14"), ("2026-12-15", "2026-12-21")]
    rows = [
        summary_row("Toyng [A]", start, end, spend="50.00", revenue="400.00", clicks=100,
                    direct=3, indirect=1, drev="300.00", irev="100.00")
        for start, end in weeks
    ]
    published = test_client.post(
        "/api/v1/ml-reports/commit",
        files={"file": ("campanha.xlsx", summary_workbook(rows))},
        data={"confirm": "true"},
    )
    assert published.status_code == 201, published.text
    ads = test_client.post(
        "/api/v1/ml-reports/commit",
        files={"file": ("ads.xlsx", ads_workbook([
            ads_row("Toyng [A]", "MLB-E2E-A", start=date(2026, 12, 1),
                    end=date(2026, 12, 21), impressions=10_000, clicks=300,
                    spend="150.00", revenue="1600.00", direct_orders=4, indirect_orders=0, total_orders=4,
                    direct_revenue="1200.00", indirect_revenue="400.00"),
        ]))},
        data={"confirm": "true"},
    )
    assert ads.status_code == 201, ads.text
    return test_client


def test_stamp_keeps_service_values_and_derives_the_rest() -> None:
    stamped = stamp_context({"calculated_at": "2026-01-01T00:00:00+00:00", "ads_coverage": {"to": "2026-12-21"}})
    assert stamped["calculated_at"] == "2026-01-01T00:00:00+00:00"
    assert stamped["data_as_of"] == "2026-12-21"
    assert stamped["currency_code"] is None

    from_period = stamp_context({"period": {"to": "2026-11-30"}, "currency": "BRL"})
    assert from_period["data_as_of"] == "2026-11-30"
    assert from_period["currency_code"] == "BRL"
    datetime.fromisoformat(from_period["calculated_at"])  # carimbo novo é válido

    unknown = stamp_context({})
    assert unknown["data_as_of"] is None and unknown["currency_code"] is None
    datetime.fromisoformat(unknown["calculated_at"])


def test_management_and_analytics_reads_carry_the_context_block(client: TestClient) -> None:
    budget = client.get("/api/v1/management/brand-budget?month=2026-12").json()
    assert budget["calculated_at"]
    datetime.fromisoformat(budget["calculated_at"])
    assert budget["data_as_of"] == budget["ads_coverage"]["to"] == "2026-12-21"
    assert "currency_code" in budget

    plan = client.get(
        "/api/v1/management/brand-plan?month=2026-12&brand=Toyng&mode=retorno&target_acos=25&budget=1000"
    ).json()
    assert plan["data_as_of"] == plan["days"]["data_to"] == "2026-12-21"
    assert plan["calculated_at"]

    ads_budget = client.get("/api/v1/management/ads-budget?month=2026-12").json()
    assert ads_budget["data_as_of"] == "2026-12-21"

    deviations = client.get("/api/v1/analytics/deviations?dimension=sku").json()
    assert deviations["calculated_at"] and "data_as_of" in deviations and "currency_code" in deviations

    cockpit = client.get("/api/v1/analytics/cockpit").json()
    assert cockpit["calculated_at"] and "data_as_of" in cockpit


def test_reads_outside_the_analytics_prefixes_are_not_stamped(client: TestClient) -> None:
    inbox = client.get("/api/v1/ml-reports/inbox").json()
    assert "calculated_at" not in inbox
