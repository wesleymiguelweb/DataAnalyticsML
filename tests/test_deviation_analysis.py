"""Testes de desvios financeiros e concentração (frete, devoluções, mídia)."""

from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.deviation_analysis import build_deviation_report
from backend.app.analytics.planning_context import PlanningContext
from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import ListingType, OperationalAnalysis
from backend.app.main import app


def make_item(
    analysis_id: str,
    *,
    sku: str,
    gross: str,
    net: str,
    shipping: str,
    returns: str,
    spend: str,
    ads_revenue: str,
    after: str,
    acos: str,
    break_even: str,
) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=analysis_id,
        workspace_id="ws",
        profile_id="p",
        title=f"Produto {sku}",
        analysis_type="diagnostic",
        campaign_id="CAMP",
        campaign_name="Campanha",
        ad_id=f"AD-{analysis_id}",
        ad_title="Anúncio",
        sku=sku,
        data_origin="manual_entry",
        listing_type=ListingType.PREMIUM,
        total_gross_revenue=Decimal(gross),
        total_net_revenue=Decimal(net),
        total_shipping=Decimal(shipping),
        returns_amount=Decimal(returns),
        current_spend=Decimal(spend),
        current_revenue=Decimal(ads_revenue),
        contribution_after_ads=Decimal(after),
        current_acos_percent=Decimal(acos),
        break_even_acos_percent=Decimal(break_even),
        period_start=date(2026, 11, 1),
        period_end=date(2026, 11, 30),
    )


def items() -> list[OperationalAnalysis]:
    return [
        make_item("a", sku="SKU-A", gross="1000", net="900", shipping="200", returns="100",
                  spend="100", ads_revenue="500", after="40", acos="20", break_even="10"),
        make_item("b", sku="SKU-B", gross="2000", net="1900", shipping="50", returns="0",
                  spend="50", ads_revenue="400", after="120", acos="12.5", break_even="15"),
    ]


def test_freight_and_deviations_use_ratio_of_sums() -> None:
    report = build_deviation_report(items(), dimension="sku")
    metrics = report["metrics"]

    assert metrics["freight_share_percent"]["value"] == "8.93"  # 250 / 2800
    assert metrics["returns_share_percent"]["value"] == "3.33"  # 100 / 3000
    assert metrics["tacos_percent"]["value"] == "5.36"  # 150 / 2800
    assert report["freight_pareto"][0]["entity_id"] == "SKU-A"
    assert report["freight_pareto"][0]["cumulative_shipping_percent"] == "80.00"
    codes = {item["code"] for item in report["deviations"]}
    assert "ads_above_break_even" in codes
    assert "freight_impact" not in codes
    assert not any("período" in warning.lower() for warning in report["warnings"])


def test_report_without_records_has_no_invented_zero() -> None:
    # Soma sobre nenhum registro não é "contribuição de R$ 0,00 completa": é ausência. A tela do Painel mostrava
    # "Contribuição pós-Ads R$ 0,00" ao lado de três métricas corretamente indisponíveis.
    report = build_deviation_report([], dimension="sku")

    assert report["status"] == "unavailable"
    for metric_id, metric in report["metrics"].items():
        assert metric["value"] is None, metric_id
        assert metric["status"] == "unavailable", metric_id


def test_targets_and_guardrails_without_records_are_unavailable_not_failed() -> None:
    # Meta/guardrail cadastrados e nenhuma análise: o realizado é desconhecido, não zero ("abaixo da meta").
    planning = PlanningContext(
        targets=({"target_id": "t1", "metric_id": "contribution_after_ads", "target_value": "1000"},),
        guardrails=({"guardrail_id": "g1", "metric_id": "contribution_after_ads", "min_value": "0"},),
    )

    report = build_deviation_report([], dimension="sku", planning=planning)

    assert report["targets"][0]["status"] == "unavailable"
    assert report["targets"][0]["actual_value"] is None
    assert report["guardrails"][0]["status"] == "unavailable"
    assert report["guardrails"][0]["observed_value"] is None


def test_guardrail_and_high_freight_are_flagged() -> None:
    high_freight = [
        make_item("c", sku="SKU-C", gross="1000", net="800", shipping="200", returns="80",
                  spend="10", ads_revenue="100", after="-30", acos="10", break_even="12")
    ]
    profile = CompanyProfile(min_margin_guardrail_percent=Decimal("10.00"))
    report = build_deviation_report(high_freight, profile=profile)
    codes = {item["code"] for item in report["deviations"]}

    assert "freight_impact" in codes
    assert "negative_contribution" in codes
    assert "company_guardrail" in codes
    assert report["metrics"]["returns_share_percent"]["value"] == "8.00"


def test_api_returns_report(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        app.state, "analysis_repo",
        type("Repo", (), {"get_all": staticmethod(lambda **_: items())})(),
        raising=False,
    )
    monkeypatch.setattr(app.state, "company_profile", CompanyProfile(), raising=False)
    response = TestClient(app).get("/api/v1/analytics/deviations", params={"dimension": "sku"})
    assert response.status_code == 200
    assert response.json()["metrics"]["freight_share_percent"]["value"] == "8.93"
