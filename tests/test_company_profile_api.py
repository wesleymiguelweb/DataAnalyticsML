"""Testes das definições financeiras da empresa e do ACOS global."""

import pytest
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.company.profile import CompanyProfile
from backend.app.main import app


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(app.state, "company_profile", CompanyProfile(), raising=False)
    monkeypatch.setattr(app.state, "local_store", None, raising=False)
    return TestClient(app)


def test_default_profile_is_not_declared(client: TestClient) -> None:
    profile = client.get("/api/v1/company/profile").json()
    assert profile["tax_regime"] == "not_declared"
    assert profile["effective_tax_rate_percent"] is None
    assert profile["monthly_fixed_cost"] is None

    readiness = client.get("/api/v1/company/readiness").json()["items"]
    assert readiness["company_net_profit"]["enabled"] is False
    assert "não declarados" in readiness["company_net_profit"]["reason"]


def test_profile_update_changes_readiness(client: TestClient) -> None:
    response = client.put(
        "/api/v1/company/profile",
        json={
            "tax_regime": "lucro_real",
            "effective_tax_rate_percent": "25.00",
            "monthly_fixed_cost": "12000.00",
            "min_margin_guardrail_percent": "8.00",
        },
    )
    assert response.status_code == 200
    profile = response.json()
    assert profile["tax_regime"] == "lucro_real"
    assert profile["effective_tax_rate_percent"] == "25.00"
    assert profile["monthly_fixed_cost"] == "12000.00"

    readiness = client.get("/api/v1/company/readiness").json()["items"]
    assert readiness["company_net_profit"]["enabled"] is True
    assert readiness["fixed_cost_allocation"]["enabled"] is True
    assert readiness["margin_guardrail"]["enabled"] is True


def test_invalid_profile_values_are_rejected(client: TestClient) -> None:
    bad_regime = client.put("/api/v1/company/profile", json={"tax_regime": "inexistente"})
    assert bad_regime.status_code == 422

    negative = client.put("/api/v1/company/profile", json={"effective_tax_rate_percent": "-1"})
    assert negative.status_code == 422


def test_summary_exposes_global_acos_as_decimal_string(client: TestClient) -> None:
    summary = client.get("/api/v1/diagnostics/summary").json()
    assert isinstance(summary["global_acos_percent"], str)
    assert isinstance(summary["global_tacos_percent"], str)
    assert isinstance(summary["break_even_acos_percent"], (str, type(None)))
    # ACOS global = soma gasto / soma receita Ads, não média de percentuais.
    expected = (Decimal(summary["total_spend"]) / Decimal(summary["total_ads_revenue"]) * Decimal("100")).quantize(Decimal("0.01"))
    assert Decimal(summary["global_acos_percent"]) == expected
