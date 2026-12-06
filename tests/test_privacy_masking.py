"""Testes de mascaramento sensível aplicado no servidor."""

from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import OperationalAnalysis
from backend.app.main import app

MASKED = "••••••"


@pytest.fixture(autouse=True)
def seeded_state(monkeypatch: pytest.MonkeyPatch) -> None:
    item = OperationalAnalysis(
        id="an-privacy",
        workspace_id="ws_principal",
        profile_id="p",
        title="Anúncio",
        analysis_type="diagnostic",
        campaign_id="CAMP",
        campaign_name="Campanha",
        ad_id="AD",
        ad_title="Anúncio",
        sku="SKU-1",
        total_gross_revenue=Decimal("2000.00"),
        total_net_revenue=Decimal("1800.00"),
        total_cogs=Decimal("400.00"),
        total_shipping=Decimal("100.00"),
        current_spend=Decimal("100.00"),
        current_revenue=Decimal("500.00"),
        contribution_before_ads=Decimal("800.00"),
        contribution_after_ads=Decimal("700.00"),
    )
    monkeypatch.setattr(
        app.state, "analysis_repo", SimpleNamespace(get_all=lambda **_: [item]), raising=False
    )
    monkeypatch.setattr(
        app.state,
        "company_profile",
        CompanyProfile(
            tax_regime="lucro_real",
            effective_tax_rate_percent=Decimal("20.00"),
            monthly_fixed_cost=Decimal("100.00"),
        ),
        raising=False,
    )


def test_portfolio_masks_costs_only_when_requested() -> None:
    client = TestClient(app)
    plain = client.get("/api/v1/skus/portfolio").json()
    assert plain["items"][0]["net_revenue"] != MASKED
    assert plain["items"][0]["contribution_after_ads"] != MASKED

    masked = client.get(
        "/api/v1/skus/portfolio", headers={"X-Mask-Sensitive": "true"}
    ).json()
    assert masked["items"][0]["net_revenue"] == plain["items"][0]["net_revenue"]
    assert masked["items"][0]["contribution_after_ads"] == MASKED
    assert masked["items"][0]["total_cogs"] == MASKED


def test_client_role_header_cannot_disable_or_force_masking() -> None:
    """O papel vem do Principal, não de cabeçalho enviado pelo cliente (ADR 0006)."""
    response = TestClient(app).get(
        "/api/v1/skus/portfolio", headers={"X-Local-Role": "analyst"}
    )
    item = response.json()["items"][0]
    assert item["contribution_after_ads"] != MASKED

    masked = TestClient(app).get(
        "/api/v1/skus/portfolio", headers={"X-Mask-Sensitive": "true"}
    ).json()["items"][0]
    assert masked["contribution_after_ads"] == MASKED
    assert masked["net_revenue"] != MASKED


def test_diagnostics_and_company_dre_respect_privacy_mode() -> None:
    client = TestClient(app)
    summary = client.get(
        "/api/v1/diagnostics/summary", headers={"X-Mask-Sensitive": "true"}
    ).json()
    assert summary["total_net_revenue"] != MASKED
    assert summary["total_contribution_after_ads"] == MASKED

    dre = client.get(
        "/api/v1/company/dre", headers={"X-Mask-Sensitive": "true"}
    ).json()
    assert dre["totals"]["company_profit"] == MASKED
    assert dre["totals"]["channel_contribution_after_ads"] == MASKED
    assert dre["lines"][0]["amount"] != MASKED  # receita bruta continua visível
