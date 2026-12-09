"""Cascata de resultado por anúncio: do faturamento bruto à contribuição antes e após Ads.

Reaproveita as mesmas definições do resto do app (consulta livre e "para onde vai cada R$ 100"): faturamento bruto
é todas as vendas do Mercado Livre, o repasse é o Total do relatório de Vendas, e o gasto de Ads vem do relatório de
anúncios patrocinados. O custo do produto é **opcional**: sem ele a cascata vai até "após Ads, antes do custo do
produto", e a contribuição com custo fica vazia (nunca zero). Imposto e embalagem entram só se foram declarados em
Custos e dados › Configurações; sem eles a conta fica antes deles e isso é dito.

Tudo aqui é cálculo puro sobre linhas já lidas: nenhuma função toca o banco, exceto ``ads_context``.
"""

from __future__ import annotations

import re
from collections import defaultdict
from decimal import Decimal
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
CENTS = Decimal("0.01")
NOT_RECOGNIZED = ("cancelada", "devolvida")
#: Abaixo disto o relatório de Ads não cobre o período e o gasto por anúncio fica indisponível (nunca zero).
MIN_ADS_COVERAGE_PCT = Decimal("95")


def listing_key(value: Any) -> str:
    """Só os dígitos do ID do anúncio: o relatório de desempenho traz sem o prefixo MLB, o de vendas pode trazer."""
    return re.sub(r"\D", "", str(value or ""))


def _dec(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except Exception:  # noqa: BLE001 - texto que não é número é dado ausente, não erro
        return None


def _s(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(CENTS))


def _pct(part: Decimal | None, whole: Decimal | None) -> str | None:
    if part is None or whole is None or whole == 0:
        return None
    return str((part / whole * HUNDRED).quantize(CENTS))


# ---------------------------------------------------------------------------------------------------------------
# Vendas
# ---------------------------------------------------------------------------------------------------------------

_MONEY = ("sale_fee", "shipping_cost", "refund_amount", "bonus_amount", "ml_total")


def aggregate_sales(lines: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Soma as linhas de venda por anúncio. Componente ausente em alguma linha deixa o total dele indisponível."""
    out: dict[str, dict[str, Any]] = {}
    for line in lines:
        key = listing_key(line.get("listing_id"))
        amount = _dec(line.get("line_amount"))
        if not key or amount is None:
            continue  # sem valor da venda não há o que somar
        agg = out.setdefault(key, {
            "lines": 0, "allocated": 0, "gross": ZERO, "gross_ads": ZERO, "gross_cancelled": ZERO, "units": ZERO,
            "units_known": True, **{name: ZERO for name in _MONEY}, **{f"{name}_known": True for name in _MONEY},
        })
        agg["lines"] += 1
        agg["allocated"] += 1 if line.get("allocated_from_pack") else 0
        agg["gross"] += amount
        if line.get("ad_sale"):
            agg["gross_ads"] += amount
        cancelled = str(line.get("status_group") or "") in NOT_RECOGNIZED
        if cancelled:
            agg["gross_cancelled"] += amount
        else:
            quantity = _dec(line.get("quantity"))
            if quantity is None:
                agg["units_known"] = False
            else:
                agg["units"] += quantity
        for name in _MONEY:
            value = _dec(line.get(name))
            if value is None:
                agg[f"{name}_known"] = False
            else:
                agg[name] += value
    return out


# ---------------------------------------------------------------------------------------------------------------
# Ads
# ---------------------------------------------------------------------------------------------------------------

def _days(start: str, end: str) -> set[str]:
    from datetime import date, timedelta
    try:
        first, last = date.fromisoformat(start[:10]), date.fromisoformat(end[:10])
    except ValueError:
        return set()
    return {(first + timedelta(days=i)).isoformat() for i in range((last - first).days + 1)}


def ads_context(facts: list[dict[str, Any]], period_start: str, period_end: str,
                excluded: list[dict[str, str]] | None = None) -> dict[str, Any]:
    """Gasto de Ads por anúncio e quanto do período o relatório cobre.

    ``facts`` são os fatos por anúncio que cabem inteiros no período. Com cobertura abaixo de
    ``MIN_ADS_COVERAGE_PCT`` o gasto fica indisponível para todos: anúncio ausente de um relatório que cobre só
    parte do período não significa gasto zero.
    """
    wanted = _days(period_start, period_end)
    covered: set[str] = set()
    by_listing: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"spend": ZERO, "revenue": ZERO})
    for fact in facts:
        start = str(fact.get("period_start") or fact.get("date") or "")
        end = str(fact.get("period_end") or fact.get("date") or "")
        covered |= _days(start, end) & wanted
        key = listing_key(fact.get("ad_id"))
        if not key:
            continue
        spend, revenue = _dec(fact.get("spend")), _dec(fact.get("total_attributed_revenue"))
        if spend is not None:
            by_listing[key]["spend"] += spend
        if revenue is not None:
            by_listing[key]["revenue"] += revenue
    coverage = (Decimal(len(covered)) / Decimal(len(wanted)) * HUNDRED) if wanted else ZERO
    return {
        "known": coverage >= MIN_ADS_COVERAGE_PCT, "coverage_pct": str(coverage.quantize(CENTS)),
        "covered_days": len(covered), "period_days": len(wanted), "excluded": excluded or [],
        "by_listing": dict(by_listing),
    }


# ---------------------------------------------------------------------------------------------------------------
# Cascata de um anúncio
# ---------------------------------------------------------------------------------------------------------------

def _cascade(agg: dict[str, Any], *, unit_cost: Decimal | None, tax_rate: Decimal | None,
             packaging: Decimal | None, ads: dict[str, Any] | None, key: str) -> dict[str, Any]:
    """Valores em Decimal (ou None quando o dado não existe). Quem chama formata."""
    gross = agg["gross"]
    parts = {name: (agg[name] if agg[f"{name}_known"] else None) for name in _MONEY}
    fee, shipping, refund, bonus, repasse = (parts[n] for n in ("sale_fee", "shipping_cost", "refund_amount", "bonus_amount", "ml_total"))
    components_known = None not in (fee, shipping, refund, bonus)
    net_components = gross - refund - fee - shipping + bonus if components_known else None  # type: ignore[operator]
    other = repasse - net_components if (repasse is not None and net_components is not None) else None
    base = repasse if repasse is not None else net_components
    recognized = gross - agg["gross_cancelled"]
    units = agg["units"] if agg["units_known"] else None

    tax = recognized * tax_rate / HUNDRED if tax_rate is not None else None
    pack = packaging * units if (packaging is not None and units is not None) else None
    before_cost = None if base is None else base - (tax or ZERO) - (pack or ZERO)
    product_cost = unit_cost * units if (unit_cost is not None and units is not None) else None
    contribution_before = None if (before_cost is None or product_cost is None) else before_cost - product_cost

    spend = revenue = None
    if ads is not None and ads["known"]:
        entry = ads["by_listing"].get(key)
        spend, revenue = (entry["spend"], entry["revenue"]) if entry else (ZERO, ZERO)
    after_ads_before_cost = None if (before_cost is None or spend is None) else before_cost - spend
    contribution_after = None if (contribution_before is None or spend is None) else contribution_before - spend

    return {
        "gross": gross, "gross_ads": agg["gross_ads"], "gross_organic": gross - agg["gross_ads"],
        "cancelled": agg["gross_cancelled"], "refunds": refund, "fee": fee, "shipping": shipping, "bonus": bonus,
        "other_deductions": other, "repasse": repasse, "tax": tax, "packaging": pack,
        "before_cost_before_ads": before_cost, "product_cost": product_cost, "unit_cost": unit_cost,
        "contribution_before_ads": contribution_before, "spend": spend, "ads_revenue": revenue,
        "after_ads_before_cost": after_ads_before_cost, "contribution_after_ads": contribution_after,
        "units": units, "recognized": recognized, "base": base,
    }


def _format(c: dict[str, Any], agg: dict[str, Any], *, tax_rate: Decimal | None, packaging: Decimal | None,
            ads: dict[str, Any] | None) -> dict[str, Any]:
    gross = c["gross"]
    missing: list[str] = []
    if c["base"] is None:
        missing.append("platform_costs")
    if c["unit_cost"] is None:
        missing.append("unit_cost")
    if c["spend"] is None:
        missing.append("ads_spend")
    if tax_rate is None:
        missing.append("tax_rate")
    if packaging is None:
        missing.append("packaging")
    money = {name: _s(c[name]) for name in (
        "gross", "gross_ads", "gross_organic", "cancelled", "refunds", "fee", "shipping", "bonus", "other_deductions",
        "repasse", "tax", "packaging", "before_cost_before_ads", "product_cost", "contribution_before_ads", "spend",
        "ads_revenue", "after_ads_before_cost", "contribution_after_ads")}
    percent = {name: _pct(c[name], gross) for name in (
        "gross_ads", "gross_organic", "refunds", "fee", "shipping", "bonus", "other_deductions", "repasse", "tax",
        "before_cost_before_ads", "product_cost", "contribution_before_ads", "spend", "after_ads_before_cost",
        "contribution_after_ads")}
    return {
        "source": "vendas", "lines": agg["lines"], "allocated_lines": agg["allocated"], "units": _s(c["units"]),
        **money, "pct_of_gross": percent,
        "acos": _pct(c["spend"], c["ads_revenue"]), "tacos": _pct(c["spend"], gross),
        "unit_cost": _s(c["unit_cost"]), "tax_rate": None if tax_rate is None else str(tax_rate),
        "tax_included": c["tax"] is not None, "packaging_included": c["packaging"] is not None,
        "ads_known": c["spend"] is not None, "missing": missing,
    }


def for_item(item: dict[str, Any], inputs: dict[str, dict[str, Any]], ctx: dict[str, Any]) -> dict[str, Any] | None:
    """Cascata do anúncio, ou None se o relatório de Vendas não traz vendas dele no período."""
    key = listing_key(item.get("listing_id"))
    agg = ctx["sales"].get(key)
    if agg is None:
        return None
    unit_cost = _dec(inputs["unit_cost"].get("value"))
    c = _cascade(agg, unit_cost=unit_cost, tax_rate=ctx["tax_rate"], packaging=ctx["packaging"], ads=ctx["ads"], key=key)
    return _format(c, agg, tax_rate=ctx["tax_rate"], packaging=ctx["packaging"], ads=ctx["ads"])


def sort_value(economics: dict[str, Any] | None) -> Decimal | None:
    """Ordem pela sobra: após Ads quando o gasto é conhecido, senão antes do Ads. Sempre antes do custo do produto."""
    if economics is None:
        return None
    value = economics["after_ads_before_cost"] if economics["ads_known"] else economics["before_cost_before_ads"]
    return _dec(value)


# ---------------------------------------------------------------------------------------------------------------
# Resumo do período (todos os anúncios com venda no relatório de Vendas)
# ---------------------------------------------------------------------------------------------------------------

def _with_cost_block(sums: dict[str, Decimal], total_gross: Decimal, ctx: dict[str, Any]) -> dict[str, Any]:
    """Parte da cascata que depende do custo do produto: soma só os anúncios que têm custo e diz quanto da venda cobre."""
    ads_known = bool(ctx["ads"] and ctx["ads"]["known"])
    own = sums["gross"]
    values = {
        "before_cost_before_ads": sums["before_cost_before_ads"], "product_cost": sums["product_cost"],
        "contribution_before_ads": sums["contribution_before_ads"],
        "spend": sums["spend"] if ads_known else None,
        "contribution_after_ads": sums["contribution_after_ads"] if ads_known else None,
    }
    return {
        "listings": int(sums["listings"]), "gross": _s(own), "share_of_gross_pct": _pct(own, total_gross),
        **{name: _s(value) for name, value in values.items()},
        "pct_of_gross": {name: _pct(value, own) for name, value in values.items()},
    }


#: Quanto o bruto do relatório de Vendas pode diferir do bruto do relatório de desempenho sem virar aviso. Os dois
#: batem ao centavo dia a dia nas exportações testadas; a folga cobre o arredondamento em reais inteiros por anúncio.
SALES_MATCH_TOLERANCE_PCT = Decimal("2")


def _sales_vs_report(all_items: list[dict[str, Any]], sales_gross: Decimal) -> dict[str, Any]:
    """Confere se o relatório de Vendas cobre o mesmo período do de desempenho.

    Sem isto, um Vendas que cobre só parte do período produziria uma cascata menor sem nenhum aviso.
    """
    report_gross = sum((_dec(item.get("gross")) or ZERO for item in all_items), ZERO)
    ratio = None if report_gross <= ZERO else sales_gross / report_gross * HUNDRED
    matches = ratio is not None and abs(ratio - HUNDRED) <= SALES_MATCH_TOLERANCE_PCT
    # "below": o Vendas soma menos (cobre só parte do período); "above": soma mais (período ou conta diferentes).
    direction = None if ratio is None else "ok" if matches else "below" if ratio < HUNDRED else "above"
    return {
        "report_gross": _s(report_gross), "sales_gross": _s(sales_gross),
        "ratio_pct": None if ratio is None else str(ratio.quantize(CENTS)),
        "matches": matches, "direction": direction,
    }


def summarize(all_items: list[dict[str, Any]], ctx: dict[str, Any]) -> dict[str, Any]:
    """Cascata somada do período, com a parte do custo do produto só dos anúncios que têm custo."""
    totals: dict[str, Decimal] = defaultdict(lambda: ZERO)
    unknown: dict[str, int] = defaultdict(int)
    with_cost: dict[str, Decimal] = defaultdict(lambda: ZERO)
    listings = 0
    sheet_keys = set(ctx["sales"])
    report_keys: set[str] = set()
    for item in all_items:
        key = listing_key(item.get("listing_id"))
        report_keys.add(key)
        economics = item.get("economics")
        if economics is None:
            continue
        listings += 1
        agg = ctx["sales"][key]
        c = _cascade(agg, unit_cost=_dec(economics["unit_cost"]), tax_rate=ctx["tax_rate"],
                     packaging=ctx["packaging"], ads=ctx["ads"], key=key)
        for name in ("gross", "gross_ads", "gross_organic", "cancelled"):
            totals[name] += c[name]
        for name in ("refunds", "fee", "shipping", "bonus", "other_deductions", "repasse", "tax", "packaging",
                     "before_cost_before_ads", "spend", "after_ads_before_cost"):
            if c[name] is None:
                unknown[name] += 1
            else:
                totals[name] += c[name]
        if c["contribution_before_ads"] is not None:
            with_cost["listings"] += 1
            for name in ("gross", "before_cost_before_ads", "product_cost", "contribution_before_ads"):
                with_cost[name] += c[name]
            if c["spend"] is not None:
                with_cost["spend"] += c["spend"]
                with_cost["contribution_after_ads"] += c["contribution_after_ads"]
    gross = totals["gross"]
    complete = {name: (None if unknown[name] else totals[name]) for name in (
        "refunds", "fee", "shipping", "bonus", "repasse", "before_cost_before_ads", "spend", "after_ads_before_cost")}
    unmatched = sum((ctx["sales"][k]["gross"] for k in sheet_keys - report_keys), ZERO)
    return {
        "listings": listings,
        "unmatched_gross": _s(unmatched),
        "sales_vs_report": _sales_vs_report(all_items, gross),
        "gross": _s(gross), "gross_ads": _s(totals["gross_ads"]), "gross_organic": _s(totals["gross_organic"]),
        "ads_share_pct": _pct(totals["gross_ads"], gross),
        "cancelled": _s(totals["cancelled"]),
        "refunds": _s(complete["refunds"]), "fee": _s(complete["fee"]), "shipping": _s(complete["shipping"]),
        "bonus": _s(complete["bonus"]), "other_deductions": _s(None if unknown["other_deductions"] else totals["other_deductions"]),
        "repasse": _s(complete["repasse"]),
        "tax": _s(None if (unknown["tax"] or ctx["tax_rate"] is None) else totals["tax"]),
        "packaging": _s(None if (unknown["packaging"] or ctx["packaging"] is None) else totals["packaging"]),
        "before_cost_before_ads": _s(complete["before_cost_before_ads"]),
        "spend": _s(complete["spend"]), "after_ads_before_cost": _s(complete["after_ads_before_cost"]),
        "pct_of_gross": {name: _pct(complete.get(name), gross) for name in (
            "refunds", "fee", "shipping", "bonus", "repasse", "before_cost_before_ads", "spend", "after_ads_before_cost")}
        | {"gross_ads": _pct(totals["gross_ads"], gross), "gross_organic": _pct(totals["gross_organic"], gross)},
        "with_cost": _with_cost_block(with_cost, gross, ctx),
        "tax_rate": None if ctx["tax_rate"] is None else str(ctx["tax_rate"]),
        "tax_included": ctx["tax_rate"] is not None, "packaging_included": ctx["packaging"] is not None,
        "ads": None if ctx["ads"] is None else {k: ctx["ads"][k] for k in ("known", "coverage_pct", "covered_days", "period_days", "excluded")},
    }
