"""Calculadora de rentabilidade unitária estilo Cargoos (cenário declarado).

Tudo é premissa informada pelo usuário: preço, custo, comissão %, imposto %,
frete/armazenagem/coleta informados, ROAS alvo e participação de Ads.
Nenhum valor é confirmado pelo Mercado Livre aqui; componente ausente fica
``unavailable`` (nunca zero) e o resultado só fecha quando todos os
componentes do cenário estão declarados.

Definições (percentuais em pontos percentuais; dinheiro ``Decimal``):

- ``total_costs_pre_ads`` = comissão + frete ML + armazenagem + coleta +
  imposto + custo do produto + embalagem declarada.
- ``profit_pre_ads`` = preço − total pré-Ads; ``margin_pre_ads`` sobre o preço.
- ``tacos_percent`` (cenário) = (100/ROAS alvo) × participação/100 — é a
  taxa de gasto sobre a receita total suposta, não o TACOS de perfil apurado.
- ``ads_cost_per_unit`` = preço × TACOS%/100 (custo médio por unidade vendida).
- ``profit_post_ads`` = ``profit_pre_ads`` − custo médio de Ads.
- ``roi_on_product_cost_percent`` = lucro pré-Ads / custo do produto × 100
  (mesma leitura da tela de referência: −1,83 / 3,00 = −61%).
- ``minimum_price_pre_ads`` mantém os custos fixos informados constantes:
  fixos / (1 − comissão% − imposto%).
- ``minimum_roas`` = preço × participação/100 / lucro pré-Ads, somente com
  lucro pré-Ads positivo; sem lucro pré-Ads não há espaço para Ads.
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")

MISSING_LABELS = {
    "sale_price": "Preço de venda",
    "product_cost": "Custo do produto",
    "platform_fee_percent": "Comissão do anúncio",
    "tax_rate_percent": "Alíquota de imposto",
    "marketplace_shipping_cost": "Frete Mercado Livre",
    "storage_cost": "Armazenagem (30d)",
    "collection_cost": "Coleta/entrega",
    "packaging_cost": "Embalagem",
    "roas_target": "ROAS alvo",
    "ads_sales_share_percent": "Vendas vindas de Ads",
}


class InvalidCalculatorInput(ValueError):
    pass


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _pct(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _check_non_negative(name: str, value: Decimal | None) -> None:
    if value is not None and value < ZERO:
        raise InvalidCalculatorInput(f"{MISSING_LABELS.get(name, name)} não pode ser negativo.")


def _check_percent(name: str, value: Decimal | None) -> None:
    _check_non_negative(name, value)
    if value is not None and value > HUNDRED:
        raise InvalidCalculatorInput(f"{MISSING_LABELS.get(name, name)} não pode passar de 100%.")


def calculate_product_scenario(
    *,
    sale_price: Decimal | None,
    product_cost: Decimal | None,
    platform_fee_percent: Decimal | None,
    tax_rate_percent: Decimal | None,
    marketplace_shipping_cost: Decimal | None,
    storage_cost: Decimal | None,
    collection_cost: Decimal | None,
    packaging_cost: Decimal | None = None,
    roas_target: Decimal | None = None,
    ads_sales_share_percent: Decimal | None = None,
    monthly_visits: Decimal | None = None,
    visit_to_sale_percent: Decimal | None = None,
    listing_type: str = "classic",
    shipping_mode: str = "full",
    currency_code: str = "BRL",
) -> dict[str, Any]:
    """Calcula o cenário unitário; ausentes viram ``unavailable``."""
    for name, value in (
        ("sale_price", sale_price),
        ("product_cost", product_cost),
        ("marketplace_shipping_cost", marketplace_shipping_cost),
        ("storage_cost", storage_cost),
        ("collection_cost", collection_cost),
        ("packaging_cost", packaging_cost),
        ("roas_target", roas_target),
        ("monthly_visits", monthly_visits),
    ):
        _check_non_negative(name, value)
    for name, value in (
        ("platform_fee_percent", platform_fee_percent),
        ("tax_rate_percent", tax_rate_percent),
        ("ads_sales_share_percent", ads_sales_share_percent),
        ("visit_to_sale_percent", visit_to_sale_percent),
    ):
        _check_percent(name, value)
    if listing_type not in ("classic", "premium"):
        raise InvalidCalculatorInput("Tipo de anúncio deve ser 'classic' ou 'premium'.")
    if shipping_mode not in ("full", "flex", "coleta"):
        raise InvalidCalculatorInput("Envio deve ser 'full', 'flex' ou 'coleta'.")
    if len(currency_code) != 3:
        raise InvalidCalculatorInput("Moeda deve ter 3 letras (ex.: BRL).")

    missing: list[str] = []
    if sale_price is None or sale_price <= ZERO:
        missing.append("sale_price")
    if product_cost is None:
        missing.append("product_cost")
    if platform_fee_percent is None:
        missing.append("platform_fee_percent")
    if tax_rate_percent is None:
        missing.append("tax_rate_percent")
    if marketplace_shipping_cost is None:
        missing.append("marketplace_shipping_cost")
    if storage_cost is None:
        missing.append("storage_cost")
    if collection_cost is None:
        missing.append("collection_cost")
    if packaging_cost is None:
        missing.append("packaging_cost")

    commission = (
        sale_price * platform_fee_percent / HUNDRED
        if sale_price is not None and platform_fee_percent is not None
        else None
    )
    tax_amount = (
        sale_price * tax_rate_percent / HUNDRED
        if sale_price is not None and tax_rate_percent is not None
        else None
    )

    collection_label = {
        "full": "Coleta do Full",
        "flex": "Entrega Flex",
        "coleta": "Coleta",
    }[shipping_mode]

    fixed_components = [
        product_cost,
        packaging_cost,
        marketplace_shipping_cost,
        storage_cost,
        collection_cost,
    ]
    fixed_complete = all(value is not None for value in fixed_components)
    fixed_total = sum((value for value in fixed_components if value is not None), ZERO) if fixed_complete else None

    total_pre_ads: Decimal | None = None
    if fixed_total is not None and commission is not None and tax_amount is not None:
        total_pre_ads = fixed_total + commission + tax_amount

    profit_pre_ads = sale_price - total_pre_ads if sale_price is not None and total_pre_ads is not None else None
    margin_pre_ads = (
        profit_pre_ads / sale_price * HUNDRED
        if profit_pre_ads is not None and sale_price not in (None, ZERO)
        else None
    )
    roi_pre_ads = (
        profit_pre_ads / product_cost * HUNDRED
        if profit_pre_ads is not None and product_cost not in (None, ZERO)
        else None
    )

    # Publicidade do cenário.
    ads_missing: list[str] = []
    ads_off = roas_target == ZERO
    tacos_percent: Decimal | None = None
    acos_target_percent: Decimal | None = None
    ads_cost_per_unit: Decimal | None = None
    if ads_off:
        ads_cost_per_unit = ZERO
    elif roas_target is None:
        ads_missing.append("roas_target")
    elif ads_sales_share_percent is None:
        ads_missing.append("ads_sales_share_percent")
    elif sale_price is not None:
        acos_target_percent = HUNDRED / roas_target
        tacos_percent = acos_target_percent * ads_sales_share_percent / HUNDRED
        ads_cost_per_unit = sale_price * tacos_percent / HUNDRED

    profit_post_ads = (
        profit_pre_ads - ads_cost_per_unit
        if profit_pre_ads is not None and ads_cost_per_unit is not None
        else None
    )
    margin_post_ads = (
        profit_post_ads / sale_price * HUNDRED
        if profit_post_ads is not None and sale_price not in (None, ZERO)
        else None
    )
    roi_post_ads = (
        profit_post_ads / product_cost * HUNDRED
        if profit_post_ads is not None and product_cost not in (None, ZERO)
        else None
    )

    minimum_price_pre_ads: Decimal | None = None
    if fixed_total is not None and platform_fee_percent is not None and tax_rate_percent is not None:
        denominator = Decimal("1") - platform_fee_percent / HUNDRED - tax_rate_percent / HUNDRED
        if denominator > ZERO:
            minimum_price_pre_ads = fixed_total / denominator

    minimum_price_post_ads: Decimal | None = None
    if (
        minimum_price_pre_ads is not None
        and fixed_total is not None
        and tacos_percent is not None
        and platform_fee_percent is not None
        and tax_rate_percent is not None
    ):
        denominator = (
            Decimal("1")
            - platform_fee_percent / HUNDRED
            - tax_rate_percent / HUNDRED
            - tacos_percent / HUNDRED
        )
        if denominator > ZERO:
            minimum_price_post_ads = fixed_total / denominator

    minimum_roas: Decimal | None = None
    minimum_roas_status = "unavailable"
    if profit_pre_ads is not None and sale_price is not None and ads_sales_share_percent is not None:
        if profit_pre_ads <= ZERO:
            minimum_roas_status = "no_space"
        elif ads_sales_share_percent <= ZERO:
            minimum_roas_status = "unavailable"
        else:
            minimum_roas = sale_price * (ads_sales_share_percent / HUNDRED) / profit_pre_ads
            minimum_roas_status = "ok"

    break_even_tacos_percent = margin_pre_ads if (margin_pre_ads is not None and margin_pre_ads > ZERO) else None

    estimated_units: Decimal | None = None
    if monthly_visits is not None and visit_to_sale_percent is not None:
        estimated_units = monthly_visits * visit_to_sale_percent / HUNDRED
    estimated_profit_post_ads = (
        profit_post_ads * estimated_units
        if profit_post_ads is not None and estimated_units is not None
        else None
    )

    all_missing = missing + ads_missing
    if "sale_price" in missing or "product_cost" in missing:
        status = "unavailable"
    elif all_missing:
        status = "partial"
    else:
        status = "estimated"

    verdict = "unavailable"
    if profit_post_ads is not None:
        verdict = "profit_after_ads" if profit_post_ads >= ZERO else "loss_after_ads"
    elif profit_pre_ads is not None:
        verdict = "profit_before_ads" if profit_pre_ads >= ZERO else "loss_before_ads"

    lines = [
        {"id": "commission", "label": f"Comissão Meli ({_pct(platform_fee_percent) or '—'}%)", "amount": _money(commission), "status": "available" if commission is not None else "unavailable"},
        {"id": "marketplace_shipping", "label": "Frete Mercado Livre", "amount": _money(marketplace_shipping_cost), "status": "available" if marketplace_shipping_cost is not None else "unavailable"},
        {"id": "storage", "label": "Armazenagem (30d)", "amount": _money(storage_cost), "status": "available" if storage_cost is not None else "unavailable"},
        {"id": "collection", "label": collection_label, "amount": _money(collection_cost), "status": "available" if collection_cost is not None else "unavailable"},
        {"id": "tax", "label": f"Impostos ({_pct(tax_rate_percent) or '—'}%)", "amount": _money(tax_amount), "status": "available" if tax_amount is not None else "unavailable"},
        {"id": "product_cost", "label": "Custo do produto", "amount": _money(product_cost), "status": "available" if product_cost is not None else "unavailable"},
        {"id": "packaging", "label": "Embalagem", "amount": _money(packaging_cost), "status": "available" if packaging_cost is not None else "unavailable"},
    ]
    if ads_cost_per_unit is not None and not ads_off:
        lines.append(
            {
                "id": "advertising",
                "label": f"Publicidade (TACOS {_pct(tacos_percent) or '—'}%)",
                "amount": _money(ads_cost_per_unit),
                "status": "available",
            }
        )

    return {
        "status": status,
        "coverage_status": "unavailable" if status == "unavailable" else "partial_actual" if status == "partial" else "estimated",
        "value_origin": "scenario_user_declared",
        "currency_code": currency_code.upper(),
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "inputs": {
            "sale_price": _money(sale_price),
            "product_cost": _money(product_cost),
            "platform_fee_percent": _pct(platform_fee_percent),
            "tax_rate_percent": _pct(tax_rate_percent),
            "marketplace_shipping_cost": _money(marketplace_shipping_cost),
            "storage_cost": _money(storage_cost),
            "collection_cost": _money(collection_cost),
            "packaging_cost": _money(packaging_cost),
            "roas_target": _pct(roas_target),
            "ads_sales_share_percent": _pct(ads_sales_share_percent),
            "monthly_visits": _pct(monthly_visits),
            "visit_to_sale_percent": _pct(visit_to_sale_percent),
            "listing_type": listing_type,
            "shipping_mode": shipping_mode,
        },
        "breakdown": lines,
        "totals": {
            "total_costs_pre_ads": _money(total_pre_ads),
            "advertising_cost_per_unit": _money(ads_cost_per_unit),
            "total_costs_post_ads": _money(total_pre_ads + ads_cost_per_unit) if total_pre_ads is not None and ads_cost_per_unit is not None else None,
        },
        "results": {
            "profit_before_ads": _money(profit_pre_ads),
            "margin_before_ads_percent": _pct(margin_pre_ads),
            "profit_after_ads": _money(profit_post_ads),
            "margin_after_ads_percent": _pct(margin_post_ads),
            "roi_on_product_cost_percent": _pct(roi_pre_ads),
            "roi_after_ads_on_product_cost_percent": _pct(roi_post_ads),
            "minimum_price_before_ads": _money(minimum_price_pre_ads),
            "minimum_price_after_ads": _money(minimum_price_post_ads),
            "acos_target_percent": _pct(acos_target_percent),
            "tacos_percent": _pct(tacos_percent),
            "break_even_tacos_percent": _pct(break_even_tacos_percent),
            "minimum_roas": _pct(minimum_roas),
            "minimum_roas_status": minimum_roas_status,
            "estimated_units_from_visits": _pct(estimated_units),
            "estimated_profit_after_ads": _money(estimated_profit_post_ads),
        },
        "verdict": verdict,
        "unavailable_components": sorted(set(all_missing)),
        "missing_labels": [MISSING_LABELS[name] for name in sorted(set(all_missing))],
        "warnings": [
            "Cenário com valores declarados pelo usuário; comissão, imposto, frete, armazenagem e coleta não são confirmados pelo Mercado Livre nesta tela.",
            "O preço mínimo mantém constantes os custos fixos informados para o preço atual; ao mudar o preço, o frete pode mudar.",
            "ROAS alvo e participação de Ads são estimativas do cenário, não o resultado apurado da conta.",
        ]
        + (
            ["Sem lucro antes do Ads não há espaço para investir: ROAS mínimo indisponível."]
            if minimum_roas_status == "no_space"
            else []
        ),
        "formula": {
            "profit_before_ads": "preço − (comissão + frete ML + armazenagem + coleta + imposto + custo + embalagem)",
            "tacos_percent": "(100 / ROAS alvo) × participação de Ads / 100",
            "profit_after_ads": "lucro pré-Ads − preço × TACOS% / 100",
            "minimum_price_before_ads": "custos fixos informados / (1 − comissão% − imposto%)",
            "minimum_roas": "preço × participação/100 / lucro pré-Ads (somente com lucro pré-Ads positivo)",
        },
    }
