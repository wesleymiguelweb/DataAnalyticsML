"""A suíte de fidelidade origem → fatos → números exibidos é executável como teste."""

from scripts.verify_source_fidelity import verify


def test_csv_xlsx_to_displayed_numbers(tmp_path):
    report = verify(tmp_path)

    failures = [item for item in report["checks"] if not item["passed"]]
    assert not failures, failures
    assert report["passed"] == report["total"] >= 25
    assert report["expected"]["gross"] == "1500.00"
    assert report["expected"]["ads_spend"] == "250.00"
    assert report["expected"]["cost_ratio"] == "79.67"
