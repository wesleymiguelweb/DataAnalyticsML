"""DRE consolidada da empresa — visão distinta da visão do canal.

O canal já declara suas tarifas, frete, imposto e contribuição. A empresa tem
regime tributário próprio e custos fixos que o canal não conhece. Para não
contar imposto duas vezes, a visão Empresa **substitui** o imposto do canal
pelo imposto efetivo da empresa sobre a mesma receita líquida declarada.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Iterable

from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import OperationalAnalysis

ZERO = Decimal("0")
QUANT = Decimal("0.01")
HUNDRED = Decimal("100")


def _money(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _sum(items: Iterable[OperationalAnalysis], field: str) -> Decimal:
    return sum((getattr(item, field) for item in items), ZERO)


def _line(
    key: str,
    label: str,
    amount: Decimal | None,
    formula: str,
    source: str,
    status: str | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "amount": _money(amount),
        "formula": formula,
        "source": source,
        "status": status or ("unavailable" if amount is None else "complete_actual"),
    }


def build_company_dre(
    items: Iterable[OperationalAnalysis], profile: CompanyProfile
) -> dict[str, Any]:
    records = list(items)
    gross = _sum(records, "total_gross_revenue")
    returns = _sum(records, "returns_amount")
    net = _sum(records, "total_net_revenue")
    cogs = _sum(records, "total_cogs")
    packaging = _sum(records, "total_packaging")
    fees = _sum(records, "total_platform_fees")
    shipping = _sum(records, "total_shipping")
    channel_taxes = _sum(records, "total_taxes")
    ads = _sum(records, "current_spend")
    channel_before = _sum(records, "contribution_before_ads")
    channel_after = _sum(records, "contribution_after_ads")

    tax_rate = profile.effective_tax_rate_percent
    company_tax = net * tax_rate / HUNDRED if tax_rate is not None else None
    fixed_cost = profile.monthly_fixed_cost

    # A visão Empresa substitui o imposto do canal; por isso channel_taxes não é deduzido aqui.
    company_before = (
        net - cogs - packaging - fees - shipping - company_tax
        if company_tax is not None
        else None
    )
    company_profit = (
        company_before - ads - fixed_cost
        if company_before is not None and fixed_cost is not None
        else None
    )
    company_margin = (
        company_profit / net * HUNDRED
        if company_profit is not None and net > ZERO
        else None
    )

    lines = [
        _line("gross_revenue", "Receita bruta declarada", gross, "SUM(total_gross_revenue)", "canal"),
        _line("returns", "Devoluções", -returns, "SUM(returns_amount)", "canal"),
        _line("net_revenue", "Receita líquida", net, "bruta - devoluções", "canal"),
        _line("cogs", "CMV", -cogs, "SUM(total_cogs)", "erp/canal"),
        _line("packaging", "Embalagem", -packaging, "SUM(total_packaging)", "erp/canal"),
        _line("platform_fees", "Tarifas do marketplace", -fees, "SUM(total_platform_fees)", "canal"),
        _line("shipping", "Frete do vendedor", -shipping, "SUM(total_shipping)", "canal"),
        _line("company_tax", "Imposto efetivo da empresa", -company_tax if company_tax is not None else None,
              "receita líquida × alíquota efetiva do regime", "empresa",
              None if profile.tax_regime != "not_declared" and tax_rate is not None else "unavailable"),
        _line("company_before_ads", "Contribuição pré-Ads da empresa", company_before,
              "líquida - custos - imposto da empresa", "empresa"),
        _line("ads_spend", "Gasto efetivo em Ads", -ads, "SUM(current_spend)", "canal"),
        _line("fixed_cost", "Custo fixo mensal", -fixed_cost if fixed_cost is not None else None,
              "definição da empresa", "empresa"),
        _line("company_profit", "Resultado da empresa", company_profit,
              "contribuição pré-Ads - Ads - custo fixo", "empresa"),
    ]

    warnings: list[str] = []
    if profile.tax_regime == "not_declared" or tax_rate is None:
        warnings.append("Regime tributário ou alíquota efetiva não declarados: imposto e resultado da empresa indisponíveis.")
    if fixed_cost is None:
        warnings.append("Custo fixo mensal não declarado: resultado da empresa indisponível.")
    if any(not item.period_start for item in records):
        warnings.append("Período não declarado nas análises; custo fixo mensal não pode ser rateado por dia.")

    guardrail = profile.min_margin_guardrail_percent
    guardrail_status = "unavailable"
    if company_margin is not None and guardrail is not None:
        guardrail_status = "within" if company_margin >= guardrail else "below"

    # Diferença entre as duas visões: imposto da empresa substitui o do canal e entra o custo fixo.
    difference = (
        (channel_taxes - company_tax) - fixed_cost
        if company_tax is not None and fixed_cost is not None
        else None
    )

    return {
        "context": {
            "tax_regime": profile.tax_regime,
            "effective_tax_rate_percent": _percent(tax_rate),
            "currency_code": profile.currency_code,
            "timezone": profile.timezone,
            "records_analyzed": len(records),
        },
        "lines": lines,
        "totals": {
            "channel_contribution_after_ads": _money(channel_after),
            "company_profit": _money(company_profit),
            "company_margin_percent": _percent(company_margin),
            "channel_tax_amount": _money(channel_taxes),
            "company_tax_amount": _money(company_tax),
            "difference_vs_channel": _money(difference),
        },
        "guardrail": {
            "min_margin_percent": _percent(guardrail),
            "company_margin_percent": _percent(company_margin),
            "status": guardrail_status,
        },
        "reconciliation": {
            "formula": "(imposto do canal - imposto da empresa) - custo fixo",
            "note": "Nenhum imposto é contado duas vezes: a visão Empresa substitui o imposto do canal.",
        },
        "warnings": warnings,
        "status": "complete_actual" if company_profit is not None else "unavailable",
    }
