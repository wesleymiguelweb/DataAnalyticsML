"""Precificação por markup, inspirada no material "Markup na prática".

Custo de caixa unitário + percentuais de despesa fixa, variável e lucro alvo
geram o multiplicador de markup. A DRE recalculada usa a mesma base para
evitar dupla contagem: imposto/tarifa incidem sobre o preço, nunca sobre o
custo, e o custo fixo entra uma única vez.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from backend.app.company.profile import CompanyProfile

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


class InvalidMarkupInput(ValueError):
    pass


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _ratio(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def calculate_markup_price(
    *,
    unit_cash_cost: Decimal,
    platform_fee_percent: Decimal,
    tax_rate_percent: Decimal,
    monthly_fixed_cost: Decimal,
    declared_monthly_revenue: Decimal,
    target_margin_percent: Decimal,
    units: int,
) -> dict[str, Any]:
    if unit_cash_cost < ZERO or units <= 0 or declared_monthly_revenue <= ZERO:
        raise InvalidMarkupInput("Custo, unidades e receita declarada devem ser positivos.")
    for field, value in (
        ("platform_fee_percent", platform_fee_percent),
        ("tax_rate_percent", tax_rate_percent),
        ("target_margin_percent", target_margin_percent),
    ):
        if value < ZERO:
            raise InvalidMarkupInput(f"{field} não pode ser negativo.")

    fixed_percent = monthly_fixed_cost / declared_monthly_revenue * HUNDRED
    variable_percent = platform_fee_percent + tax_rate_percent
    denominator = HUNDRED - fixed_percent - variable_percent - target_margin_percent

    markup: Decimal | None = None
    price: Decimal | None = None
    dre: dict[str, Any] | None = None
    warnings: list[str] = []
    if denominator <= ZERO:
        warnings.append(
            "Margem alvo inviável: despesas fixas + variáveis + lucro alvo somam 100% ou mais da receita."
        )
    else:
        markup = HUNDRED / denominator
        price = unit_cash_cost * markup
        revenue = price * Decimal(units)
        variable_cost = unit_cash_cost * Decimal(units) + revenue * variable_percent / HUNDRED
        profit = revenue - variable_cost - monthly_fixed_cost
        margin = profit / revenue * HUNDRED if revenue > ZERO else None
        dre = {
            "volume": units,
            "revenue": _money(revenue),
            "variable_cost": _money(variable_cost),
            "contribution_margin": _money(revenue - variable_cost),
            "fixed_cost": _money(monthly_fixed_cost),
            "operating_profit": _money(profit),
            "operating_margin_percent": _percent(margin),
            "target_achieved": margin >= target_margin_percent if margin is not None else None,
        }

    return {
        "status": "complete_actual" if dre else "unavailable",
        "inputs": {
            "unit_cash_cost": _money(unit_cash_cost),
            "platform_fee_percent": _percent(platform_fee_percent),
            "tax_rate_percent": _percent(tax_rate_percent),
            "monthly_fixed_cost": _money(monthly_fixed_cost),
            "declared_monthly_revenue": _money(declared_monthly_revenue),
            "target_margin_percent": _percent(target_margin_percent),
            "units": units,
        },
        "rates": {
            "fixed_cost_percent": _percent(fixed_percent),
            "variable_cost_percent": _percent(variable_percent),
            "target_margin_percent": _percent(target_margin_percent),
        },
        "markup_multiplier": _ratio(markup),
        "recommended_unit_price": _money(price),
        "dre": dre,
        "warnings": warnings,
        "formula": "markup = 1 / (1 - despesa_fixa% - despesa_variável% - lucro_alvo%)",
    }


def price_from_profile(
    *,
    profile: CompanyProfile,
    items: list[Any],
    unit_cash_cost: Decimal,
    platform_fee_percent: Decimal,
    units: int,
    target_margin_percent: Decimal | None = None,
) -> dict[str, Any]:
    declared_revenue = sum((item.total_net_revenue for item in items), ZERO)
    fixed_cost = profile.monthly_fixed_cost
    tax_rate = profile.effective_tax_rate_percent
    target = target_margin_percent or profile.min_margin_guardrail_percent
    warnings: list[str] = []

    if fixed_cost is None or tax_rate is None:
        return {
            "status": "unavailable",
            "inputs": {"unit_cash_cost": _money(unit_cash_cost), "units": units},
            "rates": {},
            "markup_multiplier": None,
            "recommended_unit_price": None,
            "dre": None,
            "warnings": ["Defina regime, alíquota efetiva e custo fixo na tela Empresa antes de precificar."],
            "formula": "markup = 1 / (1 - despesa_fixa% - despesa_variável% - lucro_alvo%)",
        }
    if target is None:
        warnings.append("Meta de lucro não declarada: informe um alvo para calcular o markup.")
        return {
            "status": "unavailable",
            "inputs": {"unit_cash_cost": _money(unit_cash_cost), "units": units},
            "rates": {},
            "markup_multiplier": None,
            "recommended_unit_price": None,
            "dre": None,
            "warnings": warnings,
            "formula": "markup = 1 / (1 - despesa_fixa% - despesa_variável% - lucro_alvo%)",
        }
    if declared_revenue <= ZERO:
        warnings.append("Sem receita declarada para servir de base do percentual de custo fixo.")
        return {
            "status": "unavailable",
            "inputs": {"unit_cash_cost": _money(unit_cash_cost), "units": units},
            "rates": {},
            "markup_multiplier": None,
            "recommended_unit_price": None,
            "dre": None,
            "warnings": warnings,
            "formula": "markup = 1 / (1 - despesa_fixa% - despesa_variável% - lucro_alvo%)",
        }
    result = calculate_markup_price(
        unit_cash_cost=unit_cash_cost,
        platform_fee_percent=platform_fee_percent,
        tax_rate_percent=tax_rate,
        monthly_fixed_cost=fixed_cost,
        declared_monthly_revenue=declared_revenue,
        target_margin_percent=target,
        units=units,
    )
    result["warnings"] = warnings + result["warnings"]
    return result

def calculate_profit_check(
    *,
    unit_cash_cost: Decimal,
    platform_fee_percent: Decimal,
    tax_rate_percent: Decimal,
    monthly_fixed_cost: Decimal,
    declared_monthly_revenue: Decimal,
    units: int,
    target_sale_price: Decimal,
) -> dict[str, Any]:
    """Verifica se um preco alvo entrega lucro, sem alterar anuncios."""
    if unit_cash_cost < ZERO or units <= 0 or declared_monthly_revenue <= ZERO or target_sale_price <= ZERO:
        raise InvalidMarkupInput("Custo, unidades, receita declarada e preco alvo devem ser positivos.")
    for field, value in (
        ("platform_fee_percent", platform_fee_percent),
        ("tax_rate_percent", tax_rate_percent),
    ):
        if value < ZERO:
            raise InvalidMarkupInput(f"{field} nao pode ser negativo.")

    variable_percent = platform_fee_percent + tax_rate_percent
    revenue = target_sale_price * Decimal(units)
    variable_cost = unit_cash_cost * Decimal(units) + revenue * variable_percent / HUNDRED
    fixed_cost = (monthly_fixed_cost * revenue / declared_monthly_revenue) if declared_monthly_revenue > ZERO else ZERO
    profit = revenue - variable_cost - fixed_cost
    margin = profit / revenue * HUNDRED if revenue > ZERO else None

    warnings: list[str] = []
    if monthly_fixed_cost <= ZERO:
        warnings.append("Custo fixo mensal nao declarado; alocacao de fixo pode estar subestimada.")
    if profit <= ZERO:
        warnings.append("No preco alvo informado, a operacao nao entrega lucro.")

    return {
        "status": "complete_actual",
        "will_profit": profit > ZERO,
        "inputs": {
            "unit_cash_cost": _money(unit_cash_cost),
            "platform_fee_percent": _percent(platform_fee_percent),
            "tax_rate_percent": _percent(tax_rate_percent),
            "monthly_fixed_cost": _money(monthly_fixed_cost),
            "declared_monthly_revenue": _money(declared_monthly_revenue),
            "units": units,
            "target_sale_price": _money(target_sale_price),
        },
        "results": {
            "revenue": _money(revenue),
            "variable_cost": _money(variable_cost),
            "fixed_cost": _money(fixed_cost),
            "profit": _money(profit),
            "margin_percent": _percent(margin),
        },
        "warnings": warnings,
        "formula": "lucro = receita - custo_variavel - custo_fixo_alocado",
    }
