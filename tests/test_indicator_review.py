"""Testes da leitura de indicadores (semanas, metas, referências e loja inteira)."""

from fastapi.testclient import TestClient

from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.indicator_review import build_indicator_review
from backend.app.analytics.order_dre import build_order_dre
from backend.app.analytics.period_dre import build_period_dre
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_period_comparison import _seed

client = TestClient(app)


def _report(store: LocalStore) -> dict:
    ads = store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial")
    orders = store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial")
    manual = store.list_records("manual_entries", "workspace_id = ?", ("ws_principal",))
    period = build_period_dre(
        orders, [], ads, CompanyProfile(),
        workspace_id="ws_principal", profile_id="loja_oficial", granularity="month",
    )
    cockpit = build_cockpit(
        ads, orders, manual,
        workspace_id="ws_principal", profile_id="loja_oficial",
        granularity="week", ads_source="ads_daily", profit_report=period,
    )
    order_dre = build_order_dre(
        orders, [], workspace_id="ws_principal", profile_id="loja_oficial"
    )
    return build_indicator_review(
        cockpit,
        period,
        store.list_records("targets", "workspace_id = ?", ("ws_principal",)),
        store.list_records("guardrails", "workspace_id = ?", ("ws_principal",)),
        ad_facts=ads,
        order_dre=order_dre,
    )


def test_weekly_history_goals_and_benchmark_availability(tmp_path):
    store = LocalStore(tmp_path / "indicators.db")
    store.initialize()
    _seed(store)
    store.insert_record(
        "guardrails",
        {
            "guardrail_id": "guardrail-acos",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "metric_id": "acos",
            "grain": "account",
            "entity_id": "",
            "effective_from": "2026-11-01",
            "created_at": "2026-11-20T00:00:00+00:00",
        },
        {"min_value": "20.00"},
    )
    store.insert_record(
        "targets",
        {
            "target_id": "target-campaign-acos",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "metric_id": "acos",
            "grain": "campaign",
            "entity_id": "C1",
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "created_at": "2026-11-20T00:00:00+00:00",
        },
        {"target_value": "15.00"},
    )
    store.insert_record(
        "targets",
        {
            "target_id": "target-ad-acos",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "metric_id": "acos",
            "grain": "ad",
            "entity_id": "MLB-2026-11-09",
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "created_at": "2026-11-20T00:00:00+00:00",
        },
        {"target_value": "30.00"},
    )

    report = _report(store)

    assert report["weeks"] == 4
    assert len(report["weekly_history"]) == 2
    first, last = report["weekly_history"]
    assert first["values"]["spend"]["change"] is None
    assert last["values"]["spend"]["value"] == "150.00"
    assert last["values"]["spend"]["change"] == "50.00"
    assert last["values"]["acos_percent"]["change_unit"] == "points"
    assert last["values"]["acos_percent"]["change"] == "0.00"

    acos = next(goal for goal in report["goals"] if goal["metric_id"] == "acos")
    assert acos["actual"] == "25.00"
    assert acos["target"] == "20.00"
    assert acos["verdict"] == "acima_do_limite"
    assert acos["target"] == "20.00"  # meta de campanha não polui a meta da conta

    campaign = next(item for item in report["campaign_goals"] if item["entity_id"] == "C1")
    campaign_acos = next(goal for goal in campaign["goals"] if goal["metric_id"] == "acos")
    assert campaign_acos["target"] == "15.00"
    assert campaign_acos["verdict"] == "acima_do_limite"

    ad = next(item for item in report["ad_details"] if item["ad_id"] == "MLB-2026-11-09")
    ad_acos = next(goal for goal in ad["goals"] if goal["metric_id"] == "acos")
    assert ad_acos["target"] == "30.00"
    assert ad_acos["verdict"] == "dentro_do_limite"
    assert ad["metrics"]["impressions"] == 12000

    assert report["references"][0]["status"] == "unavailable"
    assert "não afirma benchmark" in report["references"][0]["note"]

    ads = report["store_view"]["ads"]
    assert ads["contribution"] == "750.00"
    assert ads["contribution_margin_percent"] == "75.00"
    assert "não inclui cmv" in ads["note"].lower()
    assert report["store_view"]["store"]["revenue"] is None

    assert report["ad_highlights"]["note"]

    campaign = report["campaign_analysis"]["campaigns"][0]
    assert campaign["campaign_id"] == "C1"
    assert campaign["ad_count"] == 2
    assert len(campaign["ads"]) == 2
    assert [week["key"] for week in campaign["weekly"]] == ["2026-W45", "2026-W46"]
    assert campaign["concentration"]["status"] == "available"
    assert campaign["totals"]["spend"] == "250.00"
    assert campaign["totals"]["attributed_revenue"] == "1000.00"

    distribution = report["financial_distribution"]
    assert [item["id"] for item in distribution["components"]] == ["cogs", "sale_fee", "shipping_cost", "tax_amount", "ads_spend"]
    ads_component = next(item for item in distribution["components"] if item["id"] == "ads_spend")
    assert ads_component["value"] == "250.00"
    assert "cogs" in distribution["unavailable_components"]
    assert distribution["by_campaign"][0]["share_of_ads_spend_percent"] == "100.00"


def test_indicator_review_route(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "indicators-route.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    response = client.get("/api/v1/analytics/indicator-review?weeks=4")
    assert response.status_code == 200
    body = response.json()
    assert body["weeks"] == 4
    assert len(body["weekly_history"]) == 2
    assert body["currency_code"] == "BRL"
