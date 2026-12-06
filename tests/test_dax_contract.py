from pathlib import Path

from scripts.validate_dax_contract import DAX_PATH, REQUIRED


def test_dax_contract_contains_required_measures_and_guards() -> None:
    dax = DAX_PATH.read_text(encoding="utf-8")
    assert all(name in dax for name in REQUIRED)
    assert "[TACOS] =" not in dax
    assert "ISFILTERED ( DimCampaign[CampaignId] )" in dax
    assert "FactSkuAdsAllocationDaily[IsEstimated] = TRUE ()" in dax
    assert '0.00"%"' in dax
    assert "[Break-Even ACOS - SKU]" in dax
