"""Testes da semântica de atribuição de Ads (Mercado Ads Knowledge Hub)."""

from datetime import date
from decimal import Decimal

import pytest

from backend.app.analytics.ads_metrics_service import (
    AdsMetricDuplicateError,
    AdsMetricsService,
)
from backend.app.analytics.attribution import (
    AttributionConsistencyError,
    attributed_revenue_breakdown,
    policies_as_dicts,
    validate_metric_attribution,
)
from backend.app.analytics.engine import AnalyticsQueryEngine, AttributionScopeError
from backend.app.domain.models import AdMetricsDaily, AttributionRule


def make_fact(**overrides: object) -> AdMetricsDaily:
    base: dict[str, object] = {
        "id": "fact-1",
        "workspace_id": "ws",
        "profile_id": "prof",
        "data_source_id": "ds",
        "metric_grain": "campaign",
        "entity_id": "CAMP_A",
        "date": date(2026, 11, 15),
        "impressions": 1000,
        "clicks": 10,
        "spend": Decimal("100.00"),
        "total_attributed_revenue": Decimal("100.00"),
        "currency": "BRL",
        "campaign_id": "CAMP_A",
    }
    base.update(overrides)
    return AdMetricsDaily(**base)  # type: ignore[arg-type]


def test_direct_plus_indirect_must_equal_total() -> None:
    fact = make_fact(
        direct_attributed_revenue=Decimal("60.00"),
        indirect_attributed_revenue=Decimal("30.00"),
    )
    with pytest.raises(AttributionConsistencyError, match="difere do total"):
        validate_metric_attribution(fact)


def test_halo_is_never_part_of_attributed_total() -> None:
    fact = make_fact(
        direct_attributed_revenue=Decimal("60.00"),
        indirect_attributed_revenue=Decimal("40.00"),
        halo_attributed_revenue=Decimal("25.00"),
    )
    validate_metric_attribution(fact)

    breakdown = attributed_revenue_breakdown(fact)
    assert breakdown.total_revenue == Decimal("100.00")
    assert breakdown.halo_revenue == Decimal("25.00")
    assert breakdown.halo_included_in_total is False
    assert breakdown.halo_status == "reported"


def test_missing_direct_indirect_split_is_unavailable_not_zero() -> None:
    breakdown = attributed_revenue_breakdown(make_fact())
    assert breakdown.direct_revenue is None
    assert breakdown.indirect_revenue is None
    assert breakdown.direct_indirect_status == "unavailable_source_did_not_split_direct_and_indirect"


@pytest.mark.parametrize("window", [0, 91, -1])
def test_attribution_window_must_be_plausible(window: int) -> None:
    with pytest.raises(AttributionConsistencyError, match="attribution_window_days"):
        validate_metric_attribution(make_fact(attribution_window_days=window))


def test_impression_shares_must_sum_to_one_hundred() -> None:
    invalid = make_fact(
        impressions_earned_share_percent=Decimal("80.00"),
        impressions_lost_to_budget_share_percent=Decimal("10.00"),
        impressions_lost_to_rank_share_percent=Decimal("5.00"),
    )
    with pytest.raises(AttributionConsistencyError, match="somam"):
        validate_metric_attribution(invalid)

    valid = make_fact(
        impressions_earned_share_percent=Decimal("80.00"),
        impressions_lost_to_budget_share_percent=Decimal("15.00"),
        impressions_lost_to_rank_share_percent=Decimal("5.00"),
    )
    validate_metric_attribution(valid)


def test_engine_rejects_mixed_attribution_windows() -> None:
    first = make_fact(attribution_window_days=14)
    second = make_fact(id="fact-2", date=date(2026, 11, 16), attribution_window_days=7)

    engine = AnalyticsQueryEngine(daily_facts=[first, second])
    with pytest.raises(AttributionScopeError, match="janelas"):
        engine.query_ads_performance(profile_id="prof", grain_filter="campaign")


def test_engine_rejects_mixed_attribution_rules() -> None:
    first = make_fact(attribution_window_days=14, attribution_rule=AttributionRule.LAST_CLICK)
    second = make_fact(
        id="fact-2",
        date=date(2026, 11, 16),
        attribution_window_days=14,
        attribution_rule=AttributionRule.LAST_CLICK_OR_VIEW,
    )

    engine = AnalyticsQueryEngine(daily_facts=[first, second])
    with pytest.raises(AttributionScopeError, match="regras"):
        engine.query_ads_performance(profile_id="prof", grain_filter="campaign")


def test_engine_halo_is_unavailable_when_any_row_omits_it() -> None:
    reported = make_fact(
        attribution_window_days=14,
        halo_attributed_revenue=Decimal("10.00"),
    )
    missing = make_fact(
        id="fact-2",
        date=date(2026, 11, 16),
        attribution_window_days=14,
        halo_attributed_revenue=None,
    )

    engine = AnalyticsQueryEngine(daily_facts=[reported, missing])
    aggregate = engine.query_ads_performance(profile_id="prof", grain_filter="campaign")[0]
    assert aggregate.halo_attributed_revenue is None


def test_engine_sums_halo_only_when_all_rows_report_it() -> None:
    first = make_fact(attribution_window_days=14, halo_attributed_revenue=Decimal("10.00"))
    second = make_fact(
        id="fact-2",
        date=date(2026, 11, 16),
        attribution_window_days=14,
        halo_attributed_revenue=Decimal("5.50"),
    )

    engine = AnalyticsQueryEngine(daily_facts=[first, second])
    aggregate = engine.query_ads_performance(profile_id="prof", grain_filter="campaign")[0]
    assert aggregate.halo_attributed_revenue == Decimal("15.50")
    assert aggregate.total_attributed_revenue == Decimal("200.00")


def test_impression_shares_are_not_summed_across_days() -> None:
    first = make_fact(
        attribution_window_days=14,
        impressions_earned_share_percent=Decimal("80"),
        impressions_lost_to_budget_share_percent=Decimal("15"),
        impressions_lost_to_rank_share_percent=Decimal("5"),
    )
    second = make_fact(
        id="fact-2",
        date=date(2026, 11, 16),
        attribution_window_days=14,
        impressions_earned_share_percent=Decimal("70"),
        impressions_lost_to_budget_share_percent=Decimal("20"),
        impressions_lost_to_rank_share_percent=Decimal("10"),
    )

    engine = AnalyticsQueryEngine(daily_facts=[first, second])
    aggregate = engine.query_ads_performance(profile_id="prof", grain_filter="campaign")[0]
    assert aggregate.impressions_earned_share_percent is None
    assert aggregate.impressions_lost_to_budget_share_percent is None


def test_official_policies_are_declared_explicitly() -> None:
    policies = {policy["product"]: policy for policy in policies_as_dicts()}
    assert policies["product_ads"]["attribution_window_days"] == 14
    assert policies["display_ads"]["attribution_window_days"] == 14
    assert policies["display_ads"]["interaction_priority"] == "click_over_view"
    assert policies["brand_ads"]["attribution_rule"] == "last_click"
    assert policies["brand_ads"]["attribution_window_days"] is None


def test_ads_metrics_service_rejects_duplicate_natural_key() -> None:
    service = AdsMetricsService()
    fact = make_fact(attribution_window_days=14)
    service.record_daily(fact)

    with pytest.raises(AdsMetricDuplicateError):
        service.record_daily(make_fact(id="fact-2", attribution_window_days=14))


def test_revenue_summary_never_mixes_grains() -> None:
    service = AdsMetricsService(
        daily_facts=[
            make_fact(
                metric_grain="campaign",
                entity_id="CAMP_A",
                total_attributed_revenue=Decimal("1000.00"),
                attribution_window_days=14,
            ),
            make_fact(
                id="fact-ad",
                metric_grain="ad",
                entity_id="MLB1",
                ad_id="MLB1",
                total_attributed_revenue=Decimal("600.00"),
                attribution_window_days=14,
            ),
            make_fact(
                id="fact-ad-2",
                metric_grain="ad",
                entity_id="MLB2",
                ad_id="MLB2",
                total_attributed_revenue=Decimal("300.00"),
                attribution_window_days=14,
            ),
        ]
    )

    ads = service.revenue_summary(
        profile_id="prof", campaign_id="CAMP_A", grain="ad"
    )
    campaign = service.revenue_summary(
        profile_id="prof", campaign_id="CAMP_A", grain="campaign"
    )

    assert ads.attributed_revenue == Decimal("900.00")
    assert campaign.attributed_revenue == Decimal("1000.00")
