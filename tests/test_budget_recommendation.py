"""Alocação recomendada de Ads (envelope R$ 3.000) a partir dos dados."""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend.app.budget.allocation import recommend_allocation
from backend.app.main import app


def test_allocation_proportional_to_positive_contribution() -> None:
    result = recommend_allocation(
        envelope_amount=Decimal("3000.00"),
        campaigns=[
            {"campaign_id": "A", "campaign_name": "A", "spend": Decimal("900"), "attributed_revenue": Decimal("5990"), "contribution_after_ads": Decimal("965.22")},
            {"campaign_id": "B", "campaign_name": "B", "spend": Decimal("850"), "attributed_revenue": Decimal("1900"), "contribution_after_ads": Decimal("-907.88")},
            {"campaign_id": "C", "campaign_name": "C", "spend": None, "attributed_revenue": None},
        ],
    )

    # Reserva de teste de 10% = 300; distribuível 2700 só para A.
    assert result["test_reserve_amount"] == "300.00"
    assert result["distributable_amount"] == "2700.00"
    by_id = {item["campaign_id"]: item for item in result["items"]}
    assert by_id["A"]["suggested_amount"] == "2700.00"
    assert by_id["A"]["verdict"] == "scale"
    assert by_id["B"]["suggested_amount"] == "0.00"
    assert by_id["B"]["verdict"] == "reduce_or_pause"
    assert by_id["C"]["verdict"] == "insufficient_data"
    total = sum(Decimal(item["suggested_amount"]) for item in result["items"])
    assert total + Decimal(result["test_reserve_amount"]) == Decimal("3000.00")


def test_media_gross_basis_is_labeled_not_profit() -> None:
    result = recommend_allocation(
        envelope_amount=Decimal("1000.00"),
        campaigns=[
            {"campaign_id": "M", "spend": Decimal("100"), "attributed_revenue": Decimal("500")},
        ],
        test_reserve_percent=Decimal("0"),
    )

    item = result["items"][0]
    assert item["score_basis"] == "media_gross_not_profit"
    assert item["suggested_amount"] == "1000.00"
    assert any("não é lucro" in warning or "não lucro" in warning for warning in result["warnings"])


def test_recommendation_api_uses_operational_analyses(monkeypatch: pytest.MonkeyPatch) -> None:
    def analysis(campaign_id: str, spend: str, revenue: str, after: str) -> SimpleNamespace:
        return SimpleNamespace(
            campaign_id=campaign_id,
            campaign_name=campaign_id,
            currency_code="BRL",
            data_origin="demo_seed",
            current_spend=Decimal(spend),
            current_revenue=Decimal(revenue),
            contribution_before_ads=Decimal(after) + Decimal(spend),
            contribution_after_ads=Decimal(after),
        )

    monkeypatch.setattr(
        app.state,
        "analysis_repo",
        SimpleNamespace(
            get_all=lambda **_: [
                analysis("CAMP_OK", "900.00", "5990.00", "965.22"),
                analysis("CAMP_BAD", "850.00", "1900.00", "-907.88"),
            ]
        ),
        raising=False,
    )
    monkeypatch.setattr(
        app.state,
        "local_store",
        SimpleNamespace(
            list_workspaces=lambda: [{"workspace_id": "ws_principal"}],
            get_ads_metric_date_range=lambda *a, **k: None,
            list_silver_facts=lambda *a, **k: [],
            list_ads_metrics=lambda **k: [],
        ),
        raising=False,
    )

    client = TestClient(app)
    response = client.get("/api/v1/advertising/budgets/recommendation?workspace_id=ws_principal&envelope_amount=3000.00")
    assert response.status_code == 200
    body = response.json()
    by_id = {item["campaign_id"]: item for item in body["items"]}
    assert by_id["CAMP_OK"]["suggested_amount"] == "2700.00"
    assert by_id["CAMP_BAD"]["suggested_amount"] == "0.00"
    assert body["envelope_amount"] == "3000.00"
