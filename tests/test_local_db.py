"""Testes da persistência local (ADR 0002)."""

from datetime import datetime, timezone
from decimal import Decimal

from backend.app.analytics.ads_metrics_service import (
    AdsMetricDuplicateError,
    AdsMetricsService,
)
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import SCHEMA_VERSION, LocalStore
from backend.app.domain.models import AttributionRule


def test_profile_survives_new_store_instance(tmp_path) -> None:
    first = LocalStore(tmp_path / "app.db")
    first.initialize()
    profile = CompanyProfile(
        tax_regime="lucro_real",
        effective_tax_rate_percent=Decimal("25.00"),
        monthly_fixed_cost=Decimal("12000.00"),
        min_margin_guardrail_percent=Decimal("8.00"),
        updated_at=datetime.now(timezone.utc),
    )
    first.save_company_profile(profile)

    second = LocalStore(tmp_path / "app.db")
    second.initialize()
    loaded = second.load_company_profile()

    assert loaded is not None
    assert loaded.tax_regime == "lucro_real"
    assert loaded.effective_tax_rate_percent == Decimal("25.00")
    assert loaded.monthly_fixed_cost == Decimal("12000.00")
    assert loaded.updated_at is not None


def test_analysis_runs_are_append_only(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    payload = {
        "analysis_id": "run-abc",
        "query_fingerprint": "abc123",
        "analysis_type": "descriptive",
        "template_id": "seller_economics_overview",
        "calculated_at": "2026-11-24T12:00:00+00:00",
        "totals": {"net_sales": "100.00"},
    }
    store.save_analysis_run("run-abc", payload)
    store.save_analysis_run("run-abc", {**payload, "totals": {"net_sales": "999.00"}})

    other = LocalStore(tmp_path / "app.db")
    assert other.get_analysis_run("run-abc")["totals"]["net_sales"] == "100.00"
    assert [item["analysis_id"] for item in other.list_analysis_runs()] == ["run-abc"]


def test_schema_version_is_recorded(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    with store._connect() as connection:
        row = connection.execute("SELECT version FROM local_schema_meta").fetchone()
    assert row["version"] == SCHEMA_VERSION


def test_ads_metrics_survive_new_service_and_store_instance(tmp_path) -> None:
    db_path = tmp_path / "app.db"
    first_store = LocalStore(db_path)
    first_store.initialize()
    first_service = AdsMetricsService(store=first_store)
    first_service.build_daily(
        workspace_id="ws_a",
        profile_id="profile_a",
        data_source_id="ads_export_nov",
        metric_grain="campaign",
        entity_id="campaign_1",
        fact_date=datetime(2026, 11, 23).date(),
        impressions=1250,
        clicks=42,
        spend=Decimal("84.35"),
        total_attributed_revenue=Decimal("901.20"),
        total_attributed_units=9,
        currency="BRL",
        campaign_id="campaign_1",
        attribution_window_days=14,
        attribution_rule=AttributionRule.LAST_CLICK,
    )

    second_store = LocalStore(db_path)
    second_store.initialize()
    second_service = AdsMetricsService(store=second_store)
    facts = second_service.list_daily(
        workspace_id="ws_a", profile_id="profile_a", campaign_id="campaign_1"
    )

    assert len(facts) == 1
    assert facts[0].spend == Decimal("84.35")
    assert facts[0].total_attributed_revenue == Decimal("901.20")
    assert facts[0].attribution_rule is AttributionRule.LAST_CLICK
    assert facts[0].date.isoformat() == "2026-11-23"


def test_ads_metrics_natural_key_is_atomic_and_workspace_scoped(tmp_path) -> None:
    db_path = tmp_path / "app.db"
    store_a = LocalStore(db_path)
    store_a.initialize()
    store_b = LocalStore(db_path)
    store_b.initialize()
    first = AdsMetricsService(store=store_a)
    second = AdsMetricsService(store=store_b)

    def record(workspace_id: str, source_id: str = "source") -> None:
        first_or_second = first if source_id == "source" else second
        first_or_second.build_daily(
            workspace_id=workspace_id,
            profile_id="profile",
            data_source_id=source_id,
            metric_grain="campaign",
            entity_id="campaign_1",
            fact_date=datetime(2026, 11, 23).date(),
            impressions=100,
            clicks=5,
            spend=Decimal("10.00"),
            total_attributed_revenue=Decimal("50.00"),
            campaign_id="campaign_1",
            attribution_window_days=14,
            attribution_rule=AttributionRule.LAST_CLICK,
        )

    record("ws_a")
    record("ws_b")
    try:
        record("ws_a")
    except AdsMetricDuplicateError:
        pass
    else:
        raise AssertionError("A chave natural duplicada deveria ser rejeitada.")

    assert len(second.list_daily(workspace_id="ws_a", profile_id="profile")) == 1
    assert len(second.list_daily(workspace_id="ws_b", profile_id="profile")) == 1
