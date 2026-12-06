from pathlib import Path

import yaml

from scripts.validate_analysis_catalog import validate_analysis, validate_manual

ROOT = Path(__file__).resolve().parents[1]


def test_analysis_catalog_has_four_types_and_is_valid() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "analysis_catalog.yml").read_text(encoding="utf-8"))
    assert set(payload["analysis_types"]) == {"descriptive", "exploratory", "diagnostic", "predictive"}
    metric_catalog = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    assert validate_analysis(payload, set(metric_catalog["metrics"])) == []


def test_predictive_analysis_requires_temporal_backtesting() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "analysis_catalog.yml").read_text(encoding="utf-8"))
    payload["analysis_types"]["predictive"]["safeguards"] = ["Show model version and horizon."]
    metric_catalog = yaml.safe_load((ROOT / "metrics" / "metric_catalog.yml").read_text(encoding="utf-8"))
    assert any("walk-forward" in error for error in validate_analysis(payload, set(metric_catalog["metrics"])))


def test_manual_catalog_is_valid_and_supplement_only_by_default() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "manual_input_catalog.yml").read_text(encoding="utf-8"))
    assert validate_manual(payload) == []


def test_ad_cost_allocation_must_remain_estimated() -> None:
    payload = yaml.safe_load((ROOT / "metrics" / "manual_input_catalog.yml").read_text(encoding="utf-8"))
    payload["fields"]["ad_cost_allocation"]["result_status"] = "complete_actual"
    assert any("estimated" in error for error in validate_manual(payload))


def test_manual_completion_template_has_consistent_columns_and_allowed_fields() -> None:
    import csv

    with (ROOT / "fixtures" / "manual_templates" / "manual_data_completion_template.csv").open(
        newline="", encoding="utf-8"
    ) as file:
        rows = list(csv.DictReader(file))
    manual_catalog = yaml.safe_load(
        (ROOT / "metrics" / "manual_input_catalog.yml").read_text(encoding="utf-8")
    )
    assert rows
    assert all(set(row) == set(rows[0]) for row in rows)
    assert all(row["field_code"] in manual_catalog["fields"] for row in rows)
