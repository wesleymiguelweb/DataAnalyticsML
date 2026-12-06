from decimal import Decimal

import pytest

from backend.app.analytics.metric_math import (
    calculate_ads_metrics,
    calculate_break_even_acos,
    calculate_contribution_after_ads,
    calculate_contribution_before_ads,
    calculate_contribution_margin_percent,
    calculate_inventory_coverage_days,
    calculate_margin_percent,
    calculate_markup_percent,
    ratio_of_totals,
)


def test_ratio_of_totals_uses_exact_decimal() -> None:
    result = ratio_of_totals(Decimal("67.25"), Decimal("934.01"), multiplier=Decimal("100"))
    assert result is not None
    assert result.quantize(Decimal("0.0001")) == Decimal("7.2001")


def test_ratio_of_totals_returns_none_for_missing_or_zero_denominator() -> None:
    assert ratio_of_totals(Decimal("10"), None) is None
    assert ratio_of_totals(Decimal("10"), Decimal("0")) is None


def test_float_is_rejected_for_financial_calculation() -> None:
    with pytest.raises(TypeError):
        ratio_of_totals(1.1, Decimal("3"))  # type: ignore[arg-type]


def test_ads_metrics_from_reference_fixture_totals() -> None:
    metrics = calculate_ads_metrics(
        spend_amount=Decimal("67.25"),
        attributed_revenue_amount=Decimal("934.01"),
        total_net_sales_amount=None,
        clicks=380,
        impressions=216271,
        attributed_orders=32,
    )
    assert metrics.acos_percent is not None
    assert metrics.acos_percent.quantize(Decimal("0.0001")) == Decimal("7.2001")
    assert metrics.roas_multiple is not None
    assert metrics.roas_multiple.quantize(Decimal("0.0001")) == Decimal("13.8886")
    assert metrics.tacos_percent is None
    assert metrics.ctr_percent is not None
    assert metrics.ctr_percent.quantize(Decimal("0.0001")) == Decimal("0.1757")


def test_contribution_before_ads_requires_all_components() -> None:
    result = calculate_contribution_before_ads(
        net_sales_amount=Decimal("1000"),
        cogs_amount=Decimal("400"),
        platform_fees_amount=Decimal("100"),
        seller_shipping_amount=Decimal("50"),
        taxes_amount=Decimal("80"),
        other_variable_costs_amount=Decimal("20"),
    )
    assert result == Decimal("350")

    missing = calculate_contribution_before_ads(
        net_sales_amount=Decimal("1000"),
        cogs_amount=Decimal("400"),
        platform_fees_amount=Decimal("100"),
        seller_shipping_amount=None,
        taxes_amount=Decimal("80"),
        other_variable_costs_amount=Decimal("20"),
    )
    assert missing is None


def test_contribution_after_ads_requires_verified_mapping() -> None:
    assert calculate_contribution_after_ads(Decimal("350"), Decimal("40")) == Decimal("310")
    assert calculate_contribution_after_ads(Decimal("350"), None) is None


def test_contribution_margin_and_break_even_acos_are_percentage_points() -> None:
    assert calculate_contribution_margin_percent(Decimal("310"), Decimal("1000")) == Decimal("31.00")
    assert calculate_break_even_acos(Decimal("250"), Decimal("800")) == Decimal("31.25")


def test_margin_and_markup_are_not_the_same_metric() -> None:
    margin = calculate_margin_percent(Decimal("150"), Decimal("100"))
    markup = calculate_markup_percent(Decimal("150"), Decimal("100"))
    assert margin == Decimal("33.33333333333333333333333333")
    assert markup == Decimal("50.0")


def test_inventory_coverage_requires_stock_and_positive_sales_window() -> None:
    coverage = calculate_inventory_coverage_days(
        sellable_stock=120,
        units_sold_in_window=60,
        lookback_days=30,
    )
    assert coverage == Decimal("60")
    assert calculate_inventory_coverage_days(
        sellable_stock=120,
        units_sold_in_window=0,
        lookback_days=30,
    ) is None
