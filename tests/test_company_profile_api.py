"""Testes das definições financeiras da empresa e do ACOS global."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import OperationalAnalysis
from backend.app.main import app, repo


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


def _ads_analysis(item_id: str, spend: str, revenue: str) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=item_id, workspace_id="ws_principal", profile_id="loja_oficial", title=f"ACOS {item_id}",
        analysis_type="diagnostic", campaign_id=None, campaign_name=None, ad_id=None, ad_title=None, sku=None,
        sale_price=Decimal(100), cogs=Decimal(40), organic_units=5, organic_revenue=Decimal(500),
        ads_units=10, current_spend=Decimal(spend), current_revenue=Decimal(revenue),
    )


_RATIO_FIELDS = (
    "global_acos_percent", "global_tacos_percent", "break_even_acos_percent",
    "average_acos", "average_tacos", "average_roas", "average_margin",
)


def test_summary_ratios_are_absent_without_any_analysis(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    # Sem análise nenhuma, ACOS/TACOS/ROAS/margem não existem. Antes saíam "0.00" e o Painel mostrava "TACOS global
    # 0,0%" a poucos centímetros do aviso "TACOS fica indisponível neste recorte".
    monkeypatch.setattr(repo, "get_all", lambda **_: [])

    summary = client.get("/api/v1/diagnostics/summary").json()

    assert summary["total_analyses"] == 0
    for field in _RATIO_FIELDS:
        assert summary[field] is None, field


def test_summary_spend_without_revenue_keeps_real_zero_roas_but_undefined_ratios(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Gastou R$ 50 e nada vendeu: ROAS 0 é um zero verdadeiro (receita 0 ÷ gasto 50). ACOS, TACOS e margem dividem por
    # receita zero: são indefinidos, não "0%".
    spend_only = OperationalAnalysis(
        id="spend-only", workspace_id="ws_principal", profile_id="loja_oficial", title="Só gasto",
        analysis_type="diagnostic", campaign_id=None, campaign_name=None, ad_id=None, ad_title=None, sku=None,
        sale_price=Decimal(100), cogs=Decimal(40), organic_units=0, organic_revenue=Decimal(0),
        ads_units=0, current_spend=Decimal("50.00"), current_revenue=Decimal(0),
    )
    monkeypatch.setattr(repo, "get_all", lambda **_: [spend_only])

    summary = client.get("/api/v1/diagnostics/summary").json()

    assert summary["total_analyses"] == 1
    assert Decimal(summary["total_spend"]) == Decimal("50.00")
    assert Decimal(summary["average_roas"]) == Decimal("0")
    for field in ("global_acos_percent", "global_tacos_percent", "average_acos", "average_tacos", "average_margin"):
        assert summary[field] is None, field


def test_summary_exposes_global_acos_as_decimal_string(client: TestClient) -> None:
    # O teste cria os próprios dados (o banco da suíte nasce vazio) e os apaga ao final.
    # Gasto 100 e 200 contra receita de Ads 500 e 1.500: ACOS global = 300 / 2.000 × 100 = 15,00%.
    # A média simples dos ACOS por anúncio (20% e 13,33%) daria 16,67%: a conta precisa ser sobre somas.
    created = [repo.create(_ads_analysis("acos-a", "100.00", "500.00")), repo.create(_ads_analysis("acos-b", "200.00", "1500.00"))]
    try:
        summary = client.get("/api/v1/diagnostics/summary").json()
        assert isinstance(summary["global_acos_percent"], str)
        assert isinstance(summary["global_tacos_percent"], str)
        assert isinstance(summary["break_even_acos_percent"], (str, type(None)))
        assert Decimal(summary["total_spend"]) == Decimal("300.00")
        assert Decimal(summary["total_ads_revenue"]) == Decimal("2000.00")
        assert Decimal(summary["global_acos_percent"]) == Decimal("15.00")
    finally:
        for item in created:
            repo.delete(item.id)
