"""Testes da DRE da empresa e da não duplicidade de imposto."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.company_dre import build_company_dre
from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import OperationalAnalysis
from backend.app.main import app


def make_item(
    analysis_id: str,
    *,
    gross: str,
    net: str,
    returns: str,
    cogs: str,
    packaging: str,
    fees: str,
    shipping: str,
    taxes: str,
    spend: str,
    before: str,
    after: str,
) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=analysis_id,
        workspace_id="ws_principal",
        profile_id="profile_test",
        title=f"Análise {analysis_id}",
        analysis_type="diagnostic",
        campaign_id="CAMP",
        campaign_name="Campanha",
        ad_id=f"AD-{analysis_id}",
        ad_title="Anúncio",
        sku=f"SKU-{analysis_id}",
        total_gross_revenue=Decimal(gross),
        returns_amount=Decimal(returns),
        total_net_revenue=Decimal(net),
        total_cogs=Decimal(cogs),
        total_packaging=Decimal(packaging),
        total_platform_fees=Decimal(fees),
        total_shipping=Decimal(shipping),
        total_taxes=Decimal(taxes),
        current_spend=Decimal(spend),
        contribution_before_ads=Decimal(before),
        contribution_after_ads=Decimal(after),
    )


def items() -> list[OperationalAnalysis]:
    return [
        make_item("a", gross="1100", net="1000", returns="100", cogs="200", packaging="20",
                  fees="100", shipping="10", taxes="50", spend="100", before="620", after="520"),
        make_item("b", gross="550", net="500", returns="50", cogs="100", packaging="10",
                  fees="50", shipping="5", taxes="25", spend="50", before="310", after="260"),
    ]


def test_without_company_definitions_profit_is_unavailable() -> None:
    dre = build_company_dre(items(), CompanyProfile())
    totals = dre["totals"]

    assert dre["status"] == "unavailable"
    assert totals["company_tax_amount"] is None
    assert totals["company_profit"] is None
    assert totals["channel_contribution_after_ads"] == "780.00"
    assert any("não declarados" in warning for warning in dre["warnings"])


def test_company_view_replaces_channel_tax_and_does_not_double_count() -> None:
    profile = CompanyProfile(
        tax_regime="lucro_real",
        effective_tax_rate_percent=Decimal("20.00"),
        monthly_fixed_cost=Decimal("200.00"),
        min_margin_guardrail_percent=Decimal("10.00"),
    )
    dre = build_company_dre(items(), profile)
    totals = dre["totals"]

    # Imposto da empresa (20% de 1500) substitui os 75 de imposto do canal.
    assert totals["company_tax_amount"] == "300.00"
    assert totals["channel_tax_amount"] == "75.00"
    assert totals["company_profit"] == "355.00"
    assert totals["company_margin_percent"] == "23.67"
    assert totals["difference_vs_channel"] == "-425.00"
    assert dre["guardrail"]["status"] == "within"
    assert dre["status"] == "complete_actual"
    assert "substitui o imposto do canal" in dre["reconciliation"]["note"]


def test_guardrail_below_when_margin_is_low() -> None:
    profile = CompanyProfile(
        tax_regime="lucro_presumido",
        effective_tax_rate_percent=Decimal("45.00"),
        monthly_fixed_cost=Decimal("100.00"),
        min_margin_guardrail_percent=Decimal("10.00"),
    )
    dre = build_company_dre(items(), profile)
    assert dre["guardrail"]["status"] == "below"


def test_api_uses_current_profile(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        app.state,
        "company_profile",
        CompanyProfile(
            tax_regime="lucro_real",
            effective_tax_rate_percent=Decimal("20.00"),
            monthly_fixed_cost=Decimal("200.00"),
        ),
        raising=False,
    )
    monkeypatch.setattr(
        app.state,
        "analysis_repo",
        type("Repo", (), {"get_all": staticmethod(lambda **_: items())})(),
        raising=False,
    )
    response = TestClient(app).get("/api/v1/company/dre")
    assert response.status_code == 200
    assert response.json()["totals"]["company_profit"] == "355.00"
