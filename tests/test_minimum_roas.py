"""ROAS mínimo por venda atribuída (card de Publicidade): cenário digitado.

Exemplo do usuário: preço 100; custo 40 + comissão 12% (12,00) + frete 13 +
imposto 10% (10,00) + outros 0 = 75 antes dos Ads; sobram 25 (25%), logo
ROAS mínimo = 100 / 25 = 4,00× e ACOS máximo = 25%. Abaixo de 4×, prejuízo
na venda atribuída. Componente vazio é indisponível, nunca zero.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.product_calculator import (
    InvalidCalculatorInput,
    calculate_ad_minimum_roas,
)
from backend.app.core.local_db import LocalStore
from backend.app.main import app


def scenario(**overrides: object) -> dict:
    values: dict[str, object] = {
        "sale_price": Decimal("100.00"),
        "product_cost": Decimal("40.00"),
        "platform_fee_percent": Decimal(12),
        "freight_cost": Decimal("13.00"),
        "tax_rate_percent": Decimal(10),
        "other_costs": Decimal("0.00"),
    }
    values.update(overrides)
    return calculate_ad_minimum_roas(**values)  # type: ignore[arg-type]


def test_user_example_gives_minimum_roas_4() -> None:
    result = scenario(actual_roas=Decimal("3.50"))

    assert result["status"] == "ok"
    assert result["minimum_roas_status"] == "ok"
    assert result["value_origin"] == "scenario_user_declared"
    assert result["results"]["total_costs_before_ads"] == "75.00"
    assert result["results"]["contribution_before_ads"] == "25.00"
    assert result["results"]["margin_before_ads_percent"] == "25.00"
    assert result["results"]["minimum_roas"] == "4.00"
    assert result["results"]["break_even_acos_percent"] == "25.00"
    assert result["results"]["max_spend_per_sale"] == "25.00"
    assert result["verdict_vs_actual"] == "below_minimum"
    by_id = {line["id"]: line for line in result["breakdown"]}
    assert by_id["commission"]["amount"] == "12.00"
    assert by_id["tax"]["amount"] == "10.00"


@pytest.mark.parametrize(
    ("actual", "verdict"),
    [("5.00", "above_minimum"), ("4.00", "at_minimum"), ("3.99", "below_minimum")],
)
def test_verdict_against_actual_roas(actual: str, verdict: str) -> None:
    result = scenario(actual_roas=Decimal(actual))

    assert result["verdict_vs_actual"] == verdict


def test_without_actual_roas_verdict_is_unavailable() -> None:
    result = scenario()

    assert result["verdict_vs_actual"] == "unavailable"
    assert result["results"]["actual_roas"] is None


@pytest.mark.parametrize("product_cost", ["65.00", "80.00"])
def test_no_positive_contribution_has_no_space(product_cost: str) -> None:
    """Contribuição zero ou negativa: sem espaço para Ads, ROAS mínimo indisponível."""
    result = scenario(product_cost=Decimal(product_cost))

    assert result["status"] == "no_space"
    assert result["minimum_roas_status"] == "no_space"
    assert result["results"]["minimum_roas"] is None
    assert result["results"]["max_spend_per_sale"] is None
    assert result["verdict_vs_actual"] == "unavailable"


def test_missing_component_never_becomes_zero() -> None:
    result = scenario(freight_cost=None)

    assert result["status"] == "partial"
    assert result["results"]["contribution_before_ads"] is None
    assert result["results"]["minimum_roas"] is None
    assert "freight_cost" in result["unavailable_components"]
    assert "Frete/envio por venda" in result["missing_labels"]
    freight_line = next(line for line in result["breakdown"] if line["id"] == "freight")
    assert freight_line["amount"] is None
    assert freight_line["status"] == "unavailable"


def test_missing_price_is_unavailable() -> None:
    result = scenario(sale_price=None)

    assert result["status"] == "unavailable"
    assert result["results"]["contribution_before_ads"] is None
    assert "sale_price" in result["unavailable_components"]


def test_invalid_inputs_raise() -> None:
    with pytest.raises(InvalidCalculatorInput):
        scenario(platform_fee_percent=Decimal(101))
    with pytest.raises(InvalidCalculatorInput):
        scenario(product_cost=Decimal("-1.00"))
    with pytest.raises(InvalidCalculatorInput):
        scenario(actual_roas=Decimal("-0.50"))


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "minimum_roas.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_endpoint_calculates_and_validates(client: TestClient) -> None:
    response = client.post(
        "/api/v1/management/ads-minimum-roas",
        json={
            "sale_price": "100.00",
            "product_cost": "40.00",
            "commission_percent": "12.00",
            "freight_cost": "13.00",
            "tax_percent": "10.00",
            "other_costs": "0.00",
            "actual_roas": "3.50",
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["results"]["minimum_roas"] == "4.00"
    assert payload["results"]["margin_before_ads_percent"] == "25.00"
    assert payload["verdict_vs_actual"] == "below_minimum"

    invalid = client.post(
        "/api/v1/management/ads-minimum-roas",
        json={"sale_price": "100.00", "commission_percent": "101.00"},
    )
    assert invalid.status_code == 422

    garbled = client.post(
        "/api/v1/management/ads-minimum-roas",
        json={"sale_price": "abc"},
    )
    assert garbled.status_code == 422
