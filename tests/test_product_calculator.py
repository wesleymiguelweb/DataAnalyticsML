"""Cenário Cargoos: exemplo da tela de referência + lacunas explícitas.

Valores da tela: preço 21,00; custo 3,00; Clássico 12%; imposto 13%;
frete ML 12,95; armazenagem 0,23; coleta Full 1,40; ROAS alvo 17;
vendas de Ads 50%. Esperado: total pré-Ads 22,83; lucro −1,83 (−8,71%);
TACOS 2,94%; lucro pós-Ads −2,45 (recalculado em Decimal, −11,66%);
preço mínimo pré-Ads 23,44; ROAS mínimo sem espaço.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from backend.app.analytics.product_calculator import (
    InvalidCalculatorInput,
    calculate_product_scenario,
)


def screenshot(**overrides: object) -> dict:
    values: dict[str, object] = {
        "sale_price": Decimal("21.00"),
        "product_cost": Decimal("3.00"),
        "platform_fee_percent": Decimal("12"),
        "tax_rate_percent": Decimal("13"),
        "marketplace_shipping_cost": Decimal("12.95"),
        "storage_cost": Decimal("0.23"),
        "collection_cost": Decimal("1.40"),
        "packaging_cost": Decimal("0.00"),
        "roas_target": Decimal("17"),
        "ads_sales_share_percent": Decimal("50"),
    }
    values.update(overrides)
    return calculate_product_scenario(**values)  # type: ignore[arg-type]


def test_screenshot_scenario_reconciles() -> None:
    result = screenshot()

    assert result["status"] == "estimated"
    assert result["value_origin"] == "scenario_user_declared"
    by_id = {line["id"]: line for line in result["breakdown"]}
    assert by_id["commission"]["amount"] == "2.52"
    assert by_id["marketplace_shipping"]["amount"] == "12.95"
    assert by_id["storage"]["amount"] == "0.23"
    assert by_id["collection"]["amount"] == "1.40"
    assert by_id["collection"]["label"] == "Coleta do Full"
    assert by_id["tax"]["amount"] == "2.73"
    assert by_id["product_cost"]["amount"] == "3.00"
    assert by_id["advertising"]["amount"] == "0.62"

    assert result["totals"]["total_costs_pre_ads"] == "22.83"
    assert result["results"]["profit_before_ads"] == "-1.83"
    assert result["results"]["margin_before_ads_percent"] == "-8.71"
    assert result["results"]["roi_on_product_cost_percent"] == "-61.00"
    assert result["results"]["minimum_price_before_ads"] == "23.44"
    assert result["results"]["acos_target_percent"] == "5.88"
    assert result["results"]["tacos_percent"] == "2.94"
    assert result["results"]["profit_after_ads"] == "-2.45"
    assert result["results"]["margin_after_ads_percent"] == "-11.66"
    assert result["results"]["minimum_roas"] is None
    assert result["results"]["minimum_roas_status"] == "no_space"
    assert result["verdict"] == "loss_after_ads"


def test_missing_component_never_becomes_zero() -> None:
    result = screenshot(storage_cost=None, marketplace_shipping_cost=None)

    assert result["status"] == "partial"
    assert result["results"]["profit_before_ads"] is None
    assert result["results"]["profit_after_ads"] is None
    assert result["totals"]["total_costs_pre_ads"] is None
    assert "storage_cost" in result["unavailable_components"]
    assert "marketplace_shipping_cost" in result["unavailable_components"]
    assert "Armazenagem (30d)" in result["missing_labels"]


def test_profitable_scenario_has_minimum_roas() -> None:
    result = screenshot(
        sale_price=Decimal("100.00"),
        product_cost=Decimal("40.00"),
        marketplace_shipping_cost=Decimal("10.00"),
        storage_cost=Decimal("0.00"),
        collection_cost=Decimal("0.00"),
        roas_target=Decimal("10"),
        ads_sales_share_percent=Decimal("100"),
    )

    assert result["results"]["profit_before_ads"] == "25.00"
    assert result["results"]["minimum_roas"] == "4.00"
    assert result["results"]["minimum_roas_status"] == "ok"
    assert result["results"]["minimum_price_before_ads"] == "66.67"
    assert result["results"]["profit_after_ads"] == "15.00"


def test_flex_free_fast_zeroes_bonus_and_uses_band_fixed_fee() -> None:
    # Como na referência: Flex marcado -> Bônus 0,00 - fixo 6,65 (faixa 19-48,99).
    result = screenshot(
        shipping_mode="flex",
        free_fast_shipping=True,
        marketplace_shipping_cost=None,
        storage_cost=None,
        collection_cost=None,
    )

    by_id = {line["id"]: line for line in result["breakdown"]}
    assert by_id["flex_bonus"]["amount"] == "0.00"
    assert by_id["flex_bonus"]["direction"] == "credit"
    assert by_id["fixed_fee"]["amount"] == "6.65"
    assert result["totals"]["shipping_effect"] == "6.65"
    assert result["results"]["profit_before_ads"] == "6.10"


def test_flex_unchecked_requires_bonus() -> None:
    missing_bonus = screenshot(
        shipping_mode="flex",
        marketplace_shipping_cost=None,
        storage_cost=None,
        collection_cost=None,
    )
    assert missing_bonus["results"]["profit_before_ads"] is None
    assert "flex_bonus_amount" in missing_bonus["unavailable_components"]

    with_bonus = screenshot(
        shipping_mode="flex",
        marketplace_shipping_cost=None,
        storage_cost=None,
        collection_cost=None,
        flex_bonus_amount=Decimal("8.90"),
    )
    assert with_bonus["totals"]["shipping_effect"] == "-2.25"
    assert with_bonus["results"]["profit_before_ads"] == "15.00"


def test_coleta_subsidy_only_when_free_fast_unchecked() -> None:
    checked = screenshot(
        shipping_mode="coleta",
        free_fast_shipping=True,
        storage_cost=None,
        collection_cost=Decimal("1.40"),
    )
    # Full screenshot numbers without storage: 21 - (2.52+12.95+1.40+2.73+3.00)
    assert checked["results"]["profit_before_ads"] == "-1.60"

    unchecked = screenshot(
        shipping_mode="coleta",
        storage_cost=None,
        collection_cost=Decimal("1.40"),
        shipping_subsidy_amount=Decimal("6.10"),
    )
    assert unchecked["results"]["profit_before_ads"] == "4.50"

    missing_subsidy = screenshot(
        shipping_mode="coleta",
        storage_cost=None,
        collection_cost=Decimal("1.40"),
    )
    assert missing_subsidy["results"]["profit_before_ads"] is None
    assert "shipping_subsidy_amount" in missing_subsidy["unavailable_components"]


def test_ads_off_is_explicit_zero_spend() -> None:
    result = screenshot(roas_target=Decimal("0"), ads_sales_share_percent=None)

    assert result["totals"]["advertising_cost_per_unit"] == "0.00"
    assert result["results"]["profit_after_ads"] == "-1.83"
    assert result["results"]["tacos_percent"] is None
    assert "roas_target" not in result["unavailable_components"]


def test_visits_estimate_is_marked_scenario() -> None:
    result = screenshot(monthly_visits=Decimal("1000"), visit_to_sale_percent=Decimal("2"))

    assert result["results"]["estimated_units_from_visits"] == "20.00"
    assert result["results"]["estimated_profit_after_ads"] == "-48.95"


def test_negative_and_over_100_percent_inputs_are_rejected() -> None:
    with pytest.raises(InvalidCalculatorInput):
        screenshot(product_cost=Decimal("-1"))
    with pytest.raises(InvalidCalculatorInput):
        screenshot(platform_fee_percent=Decimal("101"))
    with pytest.raises(InvalidCalculatorInput):
        screenshot(listing_type="gold")
