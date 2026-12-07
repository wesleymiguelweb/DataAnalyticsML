"""Configurações importantes do perfil (Custos gerais / Full / Flex)."""

from __future__ import annotations

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.company.profile import CompanyProfile, InvalidCompanyProfile, apply_update
from backend.app.core.local_db import LocalStore
from backend.app.main import app


def test_apply_update_persists_general_full_flex_settings() -> None:
    updated = apply_update(
        CompanyProfile(),
        {
            "tax_regime": "mei",
            "dre_competence": "invoice_issuance",
            "packaging_cost": "1.40",
            "distribute_ads_cost_to_orders": True,
            "separate_advertising_from_profit": True,
            "deduct_ads_from_dashboard_profit": True,
            "full_outsourced_distribution": False,
            "full_collection_cost_per_m3": "70.00",
            "full_items_per_m3": "50",
            "full_pay_collection_to_warehouse": True,
            "flex_outsourced_distribution": False,
            "flex_carrier_cost": "12.99",
        },
    )

    payload = updated.to_dict()
    assert payload["tax_regime"] == "mei"
    assert payload["dre_competence_label"] == "Emissão da nota fiscal"
    assert payload["packaging_cost"] == "1.40"
    assert payload["distribute_ads_cost_to_orders"] is True
    assert payload["separate_advertising_from_profit"] is True
    assert payload["deduct_ads_from_dashboard_profit"] is True
    assert payload["full_collection_cost_per_unit"] == "1.40"
    assert payload["flex_carrier_cost"] == "12.99"


def test_invalid_competence_and_toggle_are_rejected() -> None:
    with pytest.raises(InvalidCompanyProfile):
        apply_update(CompanyProfile(), {"dre_competence": "cash"})
    with pytest.raises(InvalidCompanyProfile):
        apply_update(CompanyProfile(), {"full_pay_collection_to_warehouse": "yes"})


def test_profile_roundtrip_through_store(tmp_path) -> None:  # noqa: ANN001
    store = LocalStore(tmp_path / "profile-settings.db")
    store.initialize()
    profile = apply_update(
        CompanyProfile(),
        {
            "dre_competence": "order_approval",
            "packaging_cost": "2.50",
            "full_collection_cost_per_m3": "70.00",
            "full_items_per_m3": "50",
            "flex_carrier_cost": "12.99",
        },
    )
    store.save_company_profile(profile)

    loaded = store.load_company_profile()
    assert loaded is not None
    assert loaded.dre_competence == "order_approval"
    assert loaded.packaging_cost == Decimal("2.50")
    assert loaded.flex_carrier_cost == Decimal("12.99")
    assert loaded.to_dict()["full_collection_cost_per_unit"] == "1.40"


def test_profile_api_accepts_new_settings(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:  # noqa: ANN001
    store = LocalStore(tmp_path / "profile-api.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "company_profile", CompanyProfile(), raising=False)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)

    client = TestClient(app)
    response = client.put(
        "/api/v1/company/profile",
        json={
            "tax_regime": "mei",
            "dre_competence": "invoice_issuance",
            "packaging_cost": "1.40",
            "full_collection_cost_per_m3": "70.00",
            "full_items_per_m3": "50",
            "flex_carrier_cost": "12.99",
            "deduct_ads_from_dashboard_profit": True,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["dre_competence"] == "invoice_issuance"
    assert body["full_collection_cost_per_unit"] == "1.40"
    assert body["flex_carrier_cost"] == "12.99"
