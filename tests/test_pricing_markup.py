"""Testes do cálculo de markup e DRE recalculada."""

from datetime import UTC, datetime
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.pricing import (
    InvalidMarkupInput,
    calculate_markup_price,
    price_from_profile,
)
from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import OperationalAnalysis
from backend.app.main import app


def profile() -> CompanyProfile:
    return CompanyProfile(
        tax_regime="lucro_real",
        effective_tax_rate_percent=Decimal("15.00"),
        monthly_fixed_cost=Decimal("1500.00"),
        min_margin_guardrail_percent=Decimal("20.00"),
        updated_at=datetime.now(UTC),
    )


def test_markup_formula_and_recalculated_dre() -> None:
    result = calculate_markup_price(
        unit_cash_cost=Decimal("4.00"),
        platform_fee_percent=Decimal("15.00"),
        tax_rate_percent=Decimal("15.00"),
        monthly_fixed_cost=Decimal("1500.00"),
        declared_monthly_revenue=Decimal("10000.00"),
        target_margin_percent=Decimal("20.00"),
        units=1000,
    )

    # 1 / (1 - 15% - 30% - 20%) = 2,857...; preço = 4 × markup.
    assert result["markup_multiplier"] == "2.86"
    assert result["recommended_unit_price"] == "11.43"
    assert result["rates"]["fixed_cost_percent"] == "15.00"
    assert result["rates"]["variable_cost_percent"] == "30.00"
    assert result["dre"]["operating_profit"] == "2500.00"
    assert result["dre"]["target_achieved"] is True
    assert result["status"] == "complete_actual"


def test_infeasible_target_is_unavailable_not_zero() -> None:
    result = calculate_markup_price(
        unit_cash_cost=Decimal("4.00"),
        platform_fee_percent=Decimal("70.00"),
        tax_rate_percent=Decimal("20.00"),
        monthly_fixed_cost=Decimal("1500.00"),
        declared_monthly_revenue=Decimal("10000.00"),
        target_margin_percent=Decimal("20.00"),
        units=1000,
    )
    assert result["status"] == "unavailable"
    assert result["markup_multiplier"] is None
    assert result["recommended_unit_price"] is None
    assert any("inviável" in warning for warning in result["warnings"])


def test_negative_cost_is_rejected() -> None:
    with pytest.raises(InvalidMarkupInput):
        calculate_markup_price(
            unit_cash_cost=Decimal("-1"),
            platform_fee_percent=Decimal("15"),
            tax_rate_percent=Decimal("15"),
            monthly_fixed_cost=Decimal("1500"),
            declared_monthly_revenue=Decimal("10000"),
            target_margin_percent=Decimal("20"),
            units=10,
        )


def test_profile_without_definitions_blocks_pricing() -> None:
    result = price_from_profile(
        profile=CompanyProfile(),
        items=[],
        unit_cash_cost=Decimal("4.00"),
        platform_fee_percent=Decimal("15.00"),
        units=1000,
    )
    assert result["status"] == "unavailable"
    assert "Defina regime" in result["warnings"][0]


def test_api_markup(monkeypatch: pytest.MonkeyPatch) -> None:
    item = OperationalAnalysis(
        id="an-1", workspace_id="ws_principal", profile_id="p", title="Análise",
        analysis_type="diagnostic", campaign_id="c", campaign_name="C",
        ad_id="a", ad_title="A", sku="S", total_net_revenue=Decimal("10000.00"),
    )
    monkeypatch.setattr(app.state, "company_profile", profile(), raising=False)
    monkeypatch.setattr(
        app.state, "analysis_repo", type("Repo", (), {"get_all": staticmethod(lambda **_: [item])})(),
        raising=False,
    )
    client = TestClient(app)

    response = client.post(
        "/api/v1/company/pricing/markup",
        json={"unit_cash_cost": "4.00", "platform_fee_percent": "15.00", "units": 1000},
    )
    assert response.status_code == 200
    assert response.json()["recommended_unit_price"] == "11.43"

    bad = client.post(
        "/api/v1/company/pricing/markup",
        json={"unit_cash_cost": "-4", "platform_fee_percent": "15", "units": 1000},
    )
    assert bad.status_code == 422
