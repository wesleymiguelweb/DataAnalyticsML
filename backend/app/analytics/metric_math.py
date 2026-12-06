"""Primitivas financeiras exatas usadas pelas implementações de métricas.

Valores monetários devem chegar como Decimal (ou inteiros exatos). O módulo
não arredonda: arredondamento pertence exclusivamente à apresentação/export.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import cast

ZERO = Decimal("0")
ONE_HUNDRED = Decimal("100")


def _require_decimal(value: Decimal | int | None, field_name: str) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, bool) or isinstance(value, float):
        raise TypeError(f"{field_name} deve ser Decimal, int exato ou None; float não é permitido.")
    if isinstance(value, int):
        return Decimal(value)
    if not isinstance(value, Decimal):
        raise TypeError(f"{field_name} deve ser Decimal, int exato ou None.")
    return value


def ratio_of_totals(
    numerator_total: Decimal | int | None,
    denominator_total: Decimal | int | None,
    *,
    multiplier: Decimal = Decimal("1"),
) -> Decimal | None:
    """Calcula Σ(numerador) / Σ(denominador), recebendo totais já reconciliados.

    Retorna None quando um componente está ausente ou o denominador é zero.
    O chamador é responsável por assegurar mesmo período, moeda, grão e cobertura.
    """
    numerator = _require_decimal(numerator_total, "numerator_total")
    denominator = _require_decimal(denominator_total, "denominator_total")
    multiplier_value = _require_decimal(multiplier, "multiplier")
    if numerator is None or denominator is None or multiplier_value is None:
        return None
    if denominator == ZERO:
        return None
    return (numerator / denominator) * multiplier_value


@dataclass(frozen=True, slots=True)
class AdsMetrics:
    acos_percent: Decimal | None
    roas_multiple: Decimal | None
    tacos_percent: Decimal | None
    ctr_percent: Decimal | None
    cpc_amount: Decimal | None
    conversion_rate_percent: Decimal | None
    cost_per_attributed_order: Decimal | None
    gross_media_roi_percent: Decimal | None


def calculate_ads_metrics(
    *,
    spend_amount: Decimal | int | None,
    attributed_revenue_amount: Decimal | int | None,
    total_net_sales_amount: Decimal | int | None,
    clicks: Decimal | int | None,
    impressions: Decimal | int | None,
    attributed_orders: Decimal | int | None,
) -> AdsMetrics:
    """Calcula KPIs de mídia sobre totais compatíveis; não calcula lucro.

    `attributed_orders` é número de pedidos atribuídos, não unidades vendidas.
    TACOS exige receita total líquida no mesmo período/perfil/moeda.
    """
    spend = _require_decimal(spend_amount, "spend_amount")
    revenue = _require_decimal(attributed_revenue_amount, "attributed_revenue_amount")
    net_sales = _require_decimal(total_net_sales_amount, "total_net_sales_amount")
    click_total = _require_decimal(clicks, "clicks")
    impression_total = _require_decimal(impressions, "impressions")
    order_total = _require_decimal(attributed_orders, "attributed_orders")

    acos = ratio_of_totals(spend, revenue, multiplier=ONE_HUNDRED)
    roas = ratio_of_totals(revenue, spend)
    tacos = ratio_of_totals(spend, net_sales, multiplier=ONE_HUNDRED)
    ctr = ratio_of_totals(click_total, impression_total, multiplier=ONE_HUNDRED)
    cpc = ratio_of_totals(spend, click_total)
    conversion_rate = ratio_of_totals(order_total, click_total, multiplier=ONE_HUNDRED)
    cpa = ratio_of_totals(spend, order_total)

    gross_roi: Decimal | None = None
    if spend is not None and revenue is not None and spend != ZERO:
        gross_roi = ((revenue - spend) / spend) * ONE_HUNDRED

    return AdsMetrics(
        acos_percent=acos,
        roas_multiple=roas,
        tacos_percent=tacos,
        ctr_percent=ctr,
        cpc_amount=cpc,
        conversion_rate_percent=conversion_rate,
        cost_per_attributed_order=cpa,
        gross_media_roi_percent=gross_roi,
    )


def calculate_contribution_before_ads(
    *,
    net_sales_amount: Decimal | int | None,
    cogs_amount: Decimal | int | None,
    platform_fees_amount: Decimal | int | None,
    seller_shipping_amount: Decimal | int | None,
    taxes_amount: Decimal | int | None,
    other_variable_costs_amount: Decimal | int | None,
) -> Decimal | None:
    """Calcula contribuição pré-Ads quando todos os componentes são conhecidos.

    `net_sales_amount` deve estar líquido dos descontos/devoluções reconhecidos
    na política contábil/gerencial escolhida. Não enviar reembolsos novamente
    como custo se já estiverem abatidos da receita líquida. Custos não aplicáveis
    devem ser enviados explicitamente como Decimal("0"); None significa ausente.
    """
    fields = {
        "net_sales_amount": net_sales_amount,
        "cogs_amount": cogs_amount,
        "platform_fees_amount": platform_fees_amount,
        "seller_shipping_amount": seller_shipping_amount,
        "taxes_amount": taxes_amount,
        "other_variable_costs_amount": other_variable_costs_amount,
    }
    parsed = {name: _require_decimal(value, name) for name, value in fields.items()}
    if any(value is None for value in parsed.values()):
        return None

    revenue = cast(Decimal, parsed["net_sales_amount"])
    cogs = cast(Decimal, parsed["cogs_amount"])
    platform_fees = cast(Decimal, parsed["platform_fees_amount"])
    seller_shipping = cast(Decimal, parsed["seller_shipping_amount"])
    taxes = cast(Decimal, parsed["taxes_amount"])
    other_variable_costs = cast(Decimal, parsed["other_variable_costs_amount"])
    costs = cogs + platform_fees + seller_shipping + taxes + other_variable_costs
    return revenue - costs


def calculate_contribution_after_ads(
    contribution_before_ads_amount: Decimal | int | None,
    verified_ads_spend_mapped_amount: Decimal | int | None,
) -> Decimal | None:
    """Subtrai somente gasto Ads mapeado ao mesmo grão e com estado verificado."""
    contribution = _require_decimal(
        contribution_before_ads_amount, "contribution_before_ads_amount"
    )
    ads_spend = _require_decimal(
        verified_ads_spend_mapped_amount, "verified_ads_spend_mapped_amount"
    )
    if contribution is None or ads_spend is None:
        return None
    return contribution - ads_spend


def calculate_contribution_margin_percent(
    contribution_amount: Decimal | int | None,
    net_sales_amount: Decimal | int | None,
) -> Decimal | None:
    """Retorna margem em pontos percentuais (7.2 representa 7,2%)."""
    return ratio_of_totals(
        contribution_amount, net_sales_amount, multiplier=ONE_HUNDRED
    )


def calculate_margin_percent(
    sale_price: Decimal | int | None,
    total_unit_cost: Decimal | int | None,
) -> Decimal | None:
    """Margem percentual sobre o preço de venda, em pontos percentuais."""
    price = _require_decimal(sale_price, "sale_price")
    cost = _require_decimal(total_unit_cost, "total_unit_cost")
    if price is None or cost is None:
        return None
    return ratio_of_totals(price - cost, price, multiplier=ONE_HUNDRED)


def calculate_markup_percent(
    sale_price: Decimal | int | None,
    total_unit_cost: Decimal | int | None,
) -> Decimal | None:
    """Markup percentual sobre o custo, em pontos percentuais."""
    price = _require_decimal(sale_price, "sale_price")
    cost = _require_decimal(total_unit_cost, "total_unit_cost")
    if price is None or cost is None:
        return None
    return ratio_of_totals(price - cost, cost, multiplier=ONE_HUNDRED)


def calculate_break_even_acos(
    attributed_contribution_before_ads_amount: Decimal | int | None,
    attributed_ads_revenue_amount: Decimal | int | None,
) -> Decimal | None:
    """ACOS máximo de equilíbrio em pontos percentuais, para a mesma coorte."""
    return ratio_of_totals(
        attributed_contribution_before_ads_amount,
        attributed_ads_revenue_amount,
        multiplier=ONE_HUNDRED,
    )


def calculate_inventory_coverage_days(
    *,
    sellable_stock: Decimal | int | None,
    units_sold_in_window: Decimal | int | None,
    lookback_days: int | None,
) -> Decimal | None:
    """Calcula cobertura usando estoque vendável e janela explícita de vendas."""
    stock = _require_decimal(sellable_stock, "sellable_stock")
    units = _require_decimal(units_sold_in_window, "units_sold_in_window")
    if lookback_days is None or lookback_days <= 0:
        return None
    if stock is None or units is None or units <= ZERO:
        return None
    average_daily_units = units / Decimal(lookback_days)
    if average_daily_units <= ZERO:
        return None
    return stock / average_daily_units
