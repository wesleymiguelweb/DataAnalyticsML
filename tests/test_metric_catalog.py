from pathlib import Path

import yaml

from scripts.validate_metric_catalog import validate_catalog


ROOT = Path(__file__).resolve().parents[1]


def test_metric_catalog_is_structurally_valid() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    assert validate_catalog(payload) == []


def test_ratio_metric_must_declare_numerator_and_denominator() -> None:
    payload = {
        "metrics": {
            "bad_ratio": {
                "name_pt": "Razão inválida",
                "description": "Teste",
                "unit": "percent",
                "aggregation": "ratio_of_sums",
                "source_facts": ["fact_test"],
                "valid_grains": ["day"],
                "calculation": {"method": "ratio_of_sums", "zero_denominator": "unavailable"},
                "null_policy": "unavailable",
                "coverage_policy": "same_scope",
                "display": {"suffix": "%"},
            }
        }
    }
    errors = validate_catalog(payload)
    assert any("numerador/denominador explícitos" in error for error in errors)


def test_tacos_is_profile_level_only() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    tacos = payload["metrics"]["tacos"]
    assert tacos["valid_grains"] == ["profile_period"]
    assert tacos["scope_constraints"]["allowed_grains"] == ["profile_period"]
    assert {"campaign", "ad_group", "ad", "listing", "sku", "category"}.issubset(
        set(tacos["scope_constraints"]["forbidden_dimensions"])
    )


def test_percentages_are_declared_as_percentage_points() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    assert payload["policy"]["percentage_representation"] == "percentage_points"


def test_sales_measures_distinguish_item_amount_orders_and_unit_price() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    metrics = payload["metrics"]

    assert metrics["gross_item_sales"]["calculation"]["field"] == "gross_amount"
    assert metrics["order_count"]["calculation"]["method"] == "count_distinct"
    assert metrics["average_item_price"]["calculation"] == {
        "method": "ratio_of_sums",
        "numerator": "gross_item_sales",
        "denominator": "units_sold",
        "zero_denominator": "unavailable",
    }
    assert "não garante equivalência" in metrics["average_item_price"]["description"]


def test_sku_ads_metrics_separate_verified_and_estimated_allocation() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    metrics = payload["metrics"]
    required = {
        "allocated_ads_spend",
        "estimated_ads_allocation",
        "ads_spend_mapping_including_estimates",
        "tacos_sku_verified",
        "tacos_sku_including_estimates",
        "contribution_after_ads_including_estimates",
        "contribution_margin_after_ads_including_estimates",
    }
    assert required.issubset(metrics)
    assert metrics["allocated_ads_spend"]["calculation"]["filter"]["is_estimated"] is False
    assert metrics["estimated_ads_allocation"]["calculation"]["filter"]["is_estimated"] is True
