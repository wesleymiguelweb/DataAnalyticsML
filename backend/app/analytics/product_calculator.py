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
- Envio por modalidade (como na tela de referência):
  - **Full**: custo dos Envios informado é deduzido integralmente, além de
    armazenagem (30d) e coleta do Full.
  - **Flex**: efeito de envio = **bônus − custo fixo**. Com “Frete rápido
    grátis” marcado, o bônus é zerado (linha “Bônus − fixo” da referência).
    Sem custo fixo informado, usa-se a premissa de referência 2026 por faixa
    de preço (≤19: 6,25; 19–48,99: 6,65; 49–78,99: 7,75; ≥79: 0), editável.
  - **Coleta**: custo dos Envios informado deduzido; desmarcando “Frete
    rápido grátis”, deduz-se o subsídio/bônus informado do frete.
"""

from __future__ import annotations

from datetime import UTC, datetime, timezone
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
    "flex_bonus_amount": "Bônus do Flex",
    "shipping_subsidy_amount": "Subsídio/bônus do frete",
    "fixed_fee_amount": "Custo fixo do Flex",
    "freight_cost": "Frete/envio por venda",
    "other_costs": "Outros custos por venda",
}

# Premissa de referência 2026 para o custo fixo do Flex por unidade
# (tabela secundária citada em ml-category-fees.md; a tela de referência
# confirma R$ 6,65 na faixa de R$ 19 a R$ 48,99). Editável pelo usuário.
FLEX_FIXED_FEE_BY_BAND: tuple[tuple[Decimal | None, Decimal], ...] = (
    (Decimal("19"), Decimal("6.25")),
    (Decimal("49"), Decimal("6.65")),
    (Decimal("79"), Decimal("7.75")),
    (None, ZERO),
)


def flex_fixed_fee_premise(sale_price: Decimal | None) -> Decimal | None:
    if sale_price is None:
        return None
    for ceiling, fee in FLEX_FIXED_FEE_BY_BAND:
        if ceiling is None or sale_price < ceiling:
            return fee
    return ZERO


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
    free_fast_shipping: bool = False,
    flex_bonus_amount: Decimal | None = None,
    shipping_subsidy_amount: Decimal | None = None,
    fixed_fee_amount: Decimal | None = None,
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
        ("flex_bonus_amount", flex_bonus_amount),
        ("shipping_subsidy_amount", shipping_subsidy_amount),
        ("fixed_fee_amount", fixed_fee_amount),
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
    if packaging_cost is None:
        missing.append("packaging_cost")

    # Efeito do envio no resultado (positivo = custo deduzido; negativo = crédito).
    shipping_effect: Decimal | None = None
    effective_fixed_fee: Decimal | None = None
    effective_flex_bonus: Decimal | None = None
    effective_subsidy: Decimal | None = None
    fixed_fee_source: str | None = None
    if shipping_mode == "full":
        if marketplace_shipping_cost is None:
            missing.append("marketplace_shipping_cost")
        if storage_cost is None:
            missing.append("storage_cost")
        if collection_cost is None:
            missing.append("collection_cost")
        if None not in (marketplace_shipping_cost, storage_cost, collection_cost):
            shipping_effect = (marketplace_shipping_cost or ZERO) + (storage_cost or ZERO) + (collection_cost or ZERO)
    elif shipping_mode == "flex":
        effective_fixed_fee = fixed_fee_amount if fixed_fee_amount is not None else flex_fixed_fee_premise(sale_price)
        fixed_fee_source = "informado pelo usuário" if fixed_fee_amount is not None else "premissa de referência 2026 por faixa de preço (editável)"
        if effective_fixed_fee is None:
            missing.append("fixed_fee_amount")
        if free_fast_shipping:
            effective_flex_bonus = ZERO
        elif flex_bonus_amount is None:
            missing.append("flex_bonus_amount")
        else:
            effective_flex_bonus = flex_bonus_amount
        if effective_fixed_fee is not None and effective_flex_bonus is not None:
            shipping_effect = effective_fixed_fee - effective_flex_bonus
    else:  # coleta
        if marketplace_shipping_cost is None:
            missing.append("marketplace_shipping_cost")
        if collection_cost is None:
            missing.append("collection_cost")
        if free_fast_shipping:
            effective_subsidy = ZERO
        elif shipping_subsidy_amount is None:
            missing.append("shipping_subsidy_amount")
        else:
            effective_subsidy = shipping_subsidy_amount
        if marketplace_shipping_cost is not None and collection_cost is not None and effective_subsidy is not None:
            shipping_effect = marketplace_shipping_cost + collection_cost - effective_subsidy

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

    fixed_components = [product_cost, packaging_cost]
    fixed_complete = all(value is not None for value in fixed_components) and shipping_effect is not None
    fixed_total = (
        sum((value for value in fixed_components if value is not None), ZERO) + shipping_effect
        if fixed_complete
        else None
    )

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

    def _line(line_id: str, label: str, amount: Decimal | None, direction: str = "debit") -> dict[str, Any]:
        return {
            "id": line_id,
            "label": label,
            "amount": _money(amount),
            "direction": direction,
            "status": "available" if amount is not None else "unavailable",
        }

    lines = [
        _line("commission", f"Comissão Meli ({_pct(platform_fee_percent) or '—'}%)", commission),
    ]
    if shipping_mode == "full":
        lines += [
            _line("marketplace_shipping", "Frete Mercado Livre (custo dos Envios)", marketplace_shipping_cost),
            _line("storage", "Armazenagem (30d)", storage_cost),
            _line("collection", collection_label, collection_cost),
        ]
    elif shipping_mode == "flex":
        lines += [
            _line("flex_bonus", "Bônus Flex" + (" (zerado pelo frete rápido grátis)" if free_fast_shipping else ""), effective_flex_bonus, "credit"),
            _line("fixed_fee", f"Custo fixo Flex ({fixed_fee_source or 'não informado'})", effective_fixed_fee),
        ]
    else:  # coleta
        lines += [
            _line("marketplace_shipping", "Custo de envio (Coleta)", marketplace_shipping_cost),
            _line("collection", collection_label, collection_cost),
            _line("shipping_subsidy", "Subsídio/bônus do frete" + (" (frete rápido grátis marcado)" if free_fast_shipping else ""), effective_subsidy, "credit"),
        ]
    lines += [
        _line("tax", f"Impostos ({_pct(tax_rate_percent) or '—'}%)", tax_amount),
        _line("product_cost", "Custo do produto", product_cost),
        _line("packaging", "Embalagem", packaging_cost),
    ]
    if shipping_effect is not None:
        lines.append(
            _line(
                "shipping_effect",
                "Efeito do envio (bônus − fixo)"
                if shipping_mode == "flex"
                else "Efeito do envio (líquido)",
                shipping_effect if shipping_effect >= ZERO else -shipping_effect,
                "debit" if shipping_effect >= ZERO else "credit",
            )
        )
    if ads_cost_per_unit is not None and not ads_off:
        lines.append(
            {
                "id": "advertising",
                "label": f"Publicidade (TACOS {_pct(tacos_percent) or '—'}%)",
                "amount": _money(ads_cost_per_unit),
                "direction": "debit",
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
            "free_fast_shipping": free_fast_shipping,
            "flex_bonus_amount": _money(effective_flex_bonus),
            "shipping_subsidy_amount": _money(effective_subsidy),
            "fixed_fee_amount": _money(effective_fixed_fee),
            "fixed_fee_source": fixed_fee_source,
        },
        "breakdown": lines,
        "totals": {
            "shipping_effect": _money(shipping_effect),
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
            "profit_before_ads": "preço − comissão − imposto − custo − embalagem − efeito do envio (Full/Coleta: custo dos Envios; Flex: custo fixo − bônus)",
            "tacos_percent": "(100 / ROAS alvo) × participação de Ads / 100",
            "profit_after_ads": "lucro pré-Ads − preço × TACOS% / 100",
            "minimum_price_before_ads": "custos fixos informados / (1 − comissão% − imposto%)",
            "minimum_roas": "preço × participação/100 / lucro pré-Ads (somente com lucro pré-Ads positivo)",
        },
    }


def calculate_ad_minimum_roas(
    *,
    sale_price: Decimal | None,
    product_cost: Decimal | None,
    platform_fee_percent: Decimal | None,
    freight_cost: Decimal | None,
    tax_rate_percent: Decimal | None,
    other_costs: Decimal | None,
    actual_roas: Decimal | None = None,
    currency_code: str = "BRL",
) -> dict[str, Any]:
    """ROAS mínimo por venda atribuída a Ads, a partir dos custos digitados.

    Leitura direta do cenário, sem participação de Ads: numa venda atribuída,
    a receita é o preço e o gasto máximo tolerável é a contribuição pré-Ads
    por unidade. Logo ``ROAS mínimo = preço / contribuição pré-Ads`` e o ACOS
    máximo é a própria margem pré-Ads. Exemplo: preço 100, custos antes dos
    Ads 75, contribuição 25 → margem 25% e ROAS mínimo 4,00×; abaixo disso a
    venda atribuída não cobre os custos declarados.

    Difere de ``minimum_roas`` de :func:`calculate_product_scenario`, que é o
    ROAS do cenário com participação de Ads (preço × participação / lucro).
    Aqui o grão é a venda atribuída, o mesmo do ROAS apurado no relatório.
    Componente não informado fica ``unavailable`` (nunca zero); ``0,00``
    digitado é premissa explícita do usuário.
    """
    for name, value in (
        ("sale_price", sale_price),
        ("product_cost", product_cost),
        ("freight_cost", freight_cost),
        ("other_costs", other_costs),
        ("actual_roas", actual_roas),
    ):
        _check_non_negative(name, value)
    for name, value in (
        ("platform_fee_percent", platform_fee_percent),
        ("tax_rate_percent", tax_rate_percent),
    ):
        _check_percent(name, value)
    if len(currency_code) != 3:
        raise InvalidCalculatorInput("Moeda deve ter 3 letras (ex.: BRL).")

    missing: list[str] = []
    if sale_price is None or sale_price <= ZERO:
        missing.append("sale_price")
    if product_cost is None:
        missing.append("product_cost")
    if platform_fee_percent is None:
        missing.append("platform_fee_percent")
    if freight_cost is None:
        missing.append("freight_cost")
    if tax_rate_percent is None:
        missing.append("tax_rate_percent")
    if other_costs is None:
        missing.append("other_costs")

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
    components = [product_cost, commission, freight_cost, tax_amount, other_costs]
    total_before_ads = (
        sum((value for value in components if value is not None), ZERO)
        if all(value is not None for value in components)
        else None
    )
    contribution = (
        sale_price - total_before_ads
        if sale_price is not None and total_before_ads is not None
        else None
    )
    margin_percent = (
        contribution / sale_price * HUNDRED
        if contribution is not None and sale_price not in (None, ZERO)
        else None
    )

    minimum_roas: Decimal | None = None
    minimum_roas_status = "unavailable"
    if contribution is not None and sale_price is not None:
        if contribution <= ZERO:
            minimum_roas_status = "no_space"
        else:
            minimum_roas = sale_price / contribution
            minimum_roas_status = "ok"

    verdict_vs_actual = "unavailable"
    if minimum_roas is not None and actual_roas is not None:
        if actual_roas > minimum_roas:
            verdict_vs_actual = "above_minimum"
        elif actual_roas == minimum_roas:
            verdict_vs_actual = "at_minimum"
        else:
            verdict_vs_actual = "below_minimum"

    if "sale_price" in missing:
        status = "unavailable"
    elif missing:
        status = "partial"
    elif minimum_roas_status == "no_space":
        status = "no_space"
    else:
        status = "ok"

    def _line(line_id: str, label: str, amount: Decimal | None) -> dict[str, Any]:
        return {
            "id": line_id,
            "label": label,
            "amount": _money(amount),
            "direction": "debit",
            "status": "available" if amount is not None else "unavailable",
        }

    return {
        "status": status,
        "minimum_roas_status": minimum_roas_status,
        "verdict_vs_actual": verdict_vs_actual,
        "value_origin": "scenario_user_declared",
        "currency_code": currency_code.upper(),
        "calculated_at": datetime.now(UTC).isoformat(),
        "inputs": {
            "sale_price": _money(sale_price),
            "product_cost": _money(product_cost),
            "platform_fee_percent": _pct(platform_fee_percent),
            "freight_cost": _money(freight_cost),
            "tax_rate_percent": _pct(tax_rate_percent),
            "other_costs": _money(other_costs),
            "actual_roas": _pct(actual_roas),
        },
        "breakdown": [
            _line("product_cost", "Custo do produto", product_cost),
            _line(
                "commission",
                f"Comissão ({_pct(platform_fee_percent) or '—'}%)",
                commission,
            ),
            _line("freight", "Frete/envio por venda", freight_cost),
            _line("tax", f"Imposto ({_pct(tax_rate_percent) or '—'}%)", tax_amount),
            _line("other_costs", "Outros custos por venda", other_costs),
        ],
        "results": {
            "total_costs_before_ads": _money(total_before_ads),
            "contribution_before_ads": _money(contribution),
            "margin_before_ads_percent": _pct(margin_percent),
            "minimum_roas": _pct(minimum_roas),
            "break_even_acos_percent": _pct(margin_percent),
            "max_spend_per_sale": _money(contribution) if minimum_roas_status == "ok" else None,
            "actual_roas": _pct(actual_roas),
        },
        "unavailable_components": sorted(set(missing)),
        "missing_labels": [MISSING_LABELS[name] for name in sorted(set(missing))],
        "warnings": [
            "Cenário por venda atribuída com valores digitados: nenhum custo é confirmado pelo Mercado Livre nesta tela.",
            "O ROAS mínimo compara com o ROAS apurado do relatório importado; associação não é prova de causa nem de lucro incremental.",
        ]
        + (
            ["Sem contribuição positiva antes dos Ads não há espaço para investir: ROAS mínimo indisponível."]
            if minimum_roas_status == "no_space"
            else []
        ),
        "formula": {
            "contribution_before_ads": "preço − custo do produto − comissão − frete/envio − imposto − outros custos",
            "minimum_roas": "preço / contribuição pré-Ads (somente com contribuição positiva)",
            "break_even_acos_percent": "contribuição pré-Ads / preço × 100",
            "max_spend_per_sale": "contribuição pré-Ads (gasto máximo tolerável na venda atribuída)",
        },
    }
