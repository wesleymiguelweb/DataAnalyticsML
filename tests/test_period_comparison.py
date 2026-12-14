"""Testes do comparativo de indicadores entre períodos (week over week)."""

from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.analytics.cockpit import build_cockpit
from backend.app.core.local_db import LocalStore
from backend.app.main import app

client = TestClient(app)


def _seed(store: LocalStore, weeks: int = 2) -> None:
    service = AdsMetricsService(store=store)
    days = [
        (date(2026, 11, 2), 10_000, 200, "100.00", "400.00", 1, "1000.00"),
        (date(2026, 11, 9), 12_000, 300, "150.00", "600.00", 2, "1200.00"),
    ]
    for day, impressions, clicks, spend, revenue, units, _account in days[:weeks]:
        service.build_daily(
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            data_source_id="src-ads",
            metric_grain="ad",
            entity_id=f"MLB-{day.isoformat()}",
            fact_date=day,
            impressions=impressions,
            clicks=clicks,
            spend=Decimal(spend),
            total_attributed_revenue=Decimal(revenue),
            total_attributed_units=units,
            currency="BRL",
            ad_id=f"MLB-{day.isoformat()}",
            campaign_id="C1",
        )
    for day, _, _, _, _, _, account in days[:weeks]:
        store.insert_record(
            "manual_entries",
            {
                "entry_id": f"entry-{day.isoformat()}",
                "workspace_id": "ws_principal",
                "profile_id": "loja_oficial",
                "entity_type": "profile",
                "entity_id": "loja_oficial",
                "field_code": "total_profile_sales",
                "status": "approved",
                "valid_from": day.isoformat(),
                "created_at": "2026-11-20T00:00:00+00:00",
            },
            {
                "field_code": "total_profile_sales",
                "status": "approved",
                "entity_type": "profile",
                "entity_id": "loja_oficial",
                "period_start": day.isoformat(),
                "value": account,
            },
        )


def _report(store: LocalStore, granularity: str = "week") -> dict:
    return build_cockpit(
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        [],
        store.list_records("manual_entries", "workspace_id = ?", ("ws_principal",)),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        granularity=granularity,
        ads_source="ads_daily",
    )


def _row(report: dict, metric_id: str) -> dict:
    return next(row for row in report["period_comparison"]["rows"] if row["metric_id"] == metric_id)


def test_week_over_week_compares_current_and_previous(tmp_path):
    store = LocalStore(tmp_path / "wow.db")
    store.initialize()
    _seed(store)

    report = _report(store)
    comparison = report["period_comparison"]

    assert comparison["basis"] == "week"
    assert comparison["status"] == "complete_actual"
    assert comparison["currency_code"] == "BRL"
    assert comparison["current"]["period_start"] == "2026-11-09"
    assert comparison["previous"]["period_start"] == "2026-11-02"
    assert [row["metric_id"] for row in comparison["rows"]] == [
        "spend", "attributed_revenue", "attributed_orders", "clicks", "ctr_percent",
        "cvr_percent", "cpc", "acos_percent", "roas", "tacos_percent",
    ]

    spend = _row(report, "spend")
    assert spend["previous"] == "100.00"
    assert spend["current"] == "150.00"
    assert spend["delta"] == "50.00"
    assert spend["delta_unit"] == "percent"

    revenue = _row(report, "attributed_revenue")
    assert revenue["delta"] == "50.00"

    acos = _row(report, "acos_percent")
    assert acos["previous"] == "25.00"
    assert acos["current"] == "25.00"
    assert acos["delta"] == "0.00"
    assert acos["delta_unit"] == "points"

    cvr = _row(report, "cvr_percent")
    assert cvr["delta_unit"] == "points"
    assert cvr["delta"] == "0.17"  # 2/300 - 1/200, em pontos percentuais

    tacos = _row(report, "tacos_percent")
    assert tacos["status"] == "available"
    assert tacos["current"] == "12.50"


def test_single_period_marks_comparison_unavailable(tmp_path):
    store = LocalStore(tmp_path / "wow-single.db")
    store.initialize()
    _seed(store, weeks=1)

    comparison = _report(store)["period_comparison"]

    assert comparison["status"] == "unavailable"
    assert comparison["rows"] == []
    assert comparison["unavailable_components"] == ["historico_comparavel"]
    assert "dois períodos" in comparison["note"]


def test_cockpit_route_exposes_comparison(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "wow-route.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    response = client.get("/api/v1/analytics/cockpit?granularity=week")
    assert response.status_code == 200
    comparison = response.json()["period_comparison"]
    assert comparison["basis"] == "week"
    assert len(comparison["rows"]) == 10
