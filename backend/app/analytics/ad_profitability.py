"""Rentabilidade por anuncio e recomendacao de alocacao de orcamento (Ads).

Combina fatos nativos de Ads (spend, receita atribuida) com os componentes
financeiros dos pedidos publicados (CMV, tarifa, frete, imposto) quando o
listing_id (MLB) do anuncio pode ser amarrado aos itens de pedido.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


def _as_decimal(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    if isinstance(value, int):
        return Decimal(value)
    text = str(value).strip()
    if not text:
        return None
    return Decimal(text)


def _money_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _sum(values: Iterable[Decimal | None]) -> Decimal | None:
    items = list(values)
    if any(value is None for value in items):
        return None
    total = ZERO
    for value in items:
        total += value or ZERO
    return total


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        parsed = json.loads(value)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(value, dict):
        return value
    return {}


def build_ad_profitability(
    ad_facts: list[dict[str, Any]],
    order_facts: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
    date_from: str | None = None,
    date_to: str | None = None,
) -> dict[str, Any]:
    # Agrega spend/receita nativos por entidade da origem. A entidade pode ser
    # campanha + anúncio, preservando o grão quando o mesmo MLB aparece em mais
    # de uma campanha. `ad_id` continua sendo o código do anúncio.
    ads: dict[str, dict[str, Any]] = {}
    # Dias de fato observados nos Ads que entraram (para declarar o período e até quando os dados vão).
    observed_days: list[str] = []
    for fact in ad_facts:
        payload = _payload(fact) if isinstance(fact, dict) and "payload" in fact else fact
        ad_id = str(payload.get("ad_id") or payload.get("entity_id") or "").strip()
        if not ad_id:
            continue
        observed_start = str(
            payload.get("period_start") or payload.get("date") or ""
        )[:10]
        observed_end = str(payload.get("period_end") or payload.get("date") or "")[:10]
        if date_from and observed_end and observed_end < date_from:
            continue
        if date_to and observed_start and observed_start > date_to:
            continue
        observed_days.extend(day for day in (observed_start, observed_end) if len(day) == 10)
        entity_id = str(payload.get("entity_id") or "").strip() or ad_id
        spend = _as_decimal(payload.get("spend"))
        revenue = _as_decimal(payload.get("total_attributed_revenue") or payload.get("attributed_revenue"))
        orders = payload.get("attributed_orders")
        impressions = payload.get("impressions")
        clicks = payload.get("clicks")
        currency = str(payload.get("currency") or payload.get("currency_code") or "").strip() or None
        if entity_id not in ads:
            ads[entity_id] = {
                "entity_id": entity_id,
                "ad_id": ad_id,
                "campaign_id": payload.get("campaign_id"),
                "campaign_name": payload.get("campaign_name"),
                "listing_title": payload.get("listing_title"),
                "ad_group_id": payload.get("ad_group_id"),
                "currency": currency,
                "spend": ZERO,
                "attributed_revenue": ZERO,
                "attributed_orders": 0,
                "has_attributed_orders": False,
                "impressions": 0,
                "clicks": 0,
                "has_spend": False,
                "has_revenue": False,
            }
        if spend is not None:
            ads[entity_id]["spend"] += spend
            ads[entity_id]["has_spend"] = True
        if revenue is not None:
            ads[entity_id]["attributed_revenue"] += revenue
            ads[entity_id]["has_revenue"] = True
        if isinstance(orders, int) and not isinstance(orders, bool):
            ads[entity_id]["attributed_orders"] += orders
            ads[entity_id]["has_attributed_orders"] = True
        if isinstance(impressions, int):
            ads[entity_id]["impressions"] += impressions
        if isinstance(clicks, int):
            ads[entity_id]["clicks"] += clicks
        if currency and not ads[entity_id]["currency"]:
            ads[entity_id]["currency"] = currency

    # Agrega componentes financeiros dos pedidos por listing_id (MLB).
    orders_by_listing: dict[str, dict[str, Any]] = {}
    for fact in order_facts:
        payload = _payload(fact) if isinstance(fact, dict) and "payload" in fact else fact
        listing_id = str(payload.get("listing_id") or "").strip()
        if not listing_id:
            continue
        quantity = _as_decimal(payload.get("quantity")) or ZERO
        line_amount = _as_decimal(payload.get("line_amount")) or ZERO
        sale_fee = _as_decimal(payload.get("sale_fee"))
        shipping = _as_decimal(payload.get("shipping_cost"))
        tax = _as_decimal(payload.get("tax_amount"))
        discount = _as_decimal(payload.get("discount_amount"))
        cogs_unit = _as_decimal(payload.get("cogs"))
        mapped = set(str(f) for f in (payload.get("mapped_fields") or []))
        if listing_id not in orders_by_listing:
            orders_by_listing[listing_id] = {
                "listing_id": listing_id,
                "gross_revenue": ZERO,
                "net_revenue": ZERO,
                "sale_fee": ZERO,
                "shipping_cost": ZERO,
                "tax_amount": ZERO,
                "cogs": ZERO,
                "net_known": True,
                "cost_known": True,
                "has_lines": False,
            }
        agg = orders_by_listing[listing_id]
        agg["has_lines"] = True
        agg["gross_revenue"] += line_amount
        if "discount_amount" in mapped and discount is not None:
            agg["net_revenue"] += line_amount - discount
        elif "discount_amount" not in mapped:
            agg["net_revenue"] += line_amount
        else:
            agg["net_known"] = False
        if sale_fee is not None:
            agg["sale_fee"] += sale_fee
        else:
            agg["cost_known"] = False
        if shipping is not None:
            agg["shipping_cost"] += shipping
        else:
            agg["cost_known"] = False
        if tax is not None:
            agg["tax_amount"] += tax
        else:
            agg["cost_known"] = False
        if cogs_unit is not None:
            agg["cogs"] += cogs_unit * quantity
        else:
            agg["cost_known"] = False

    # Monta a visao por entidade de anúncio da origem.
    items: list[dict[str, Any]] = []
    for entity_id, ad in ads.items():
        order = orders_by_listing.get(ad["ad_id"])
        contribution_before_ads: Decimal | None = None
        contribution_after_ads: Decimal | None = None
        break_even_acos: Decimal | None = None
        if order is not None and order["has_lines"] and order["net_known"]:
            cb = order["net_revenue"] - order["sale_fee"] - order["shipping_cost"] - order["tax_amount"] - order["cogs"]
            if order["cost_known"]:
                contribution_before_ads = cb
        if contribution_before_ads is not None and ad["has_spend"]:
            contribution_after_ads = contribution_before_ads - ad["spend"]
        if contribution_before_ads is not None and ad["has_revenue"] and ad["attributed_revenue"] > ZERO:
            break_even_acos = contribution_before_ads / ad["attributed_revenue"] * HUNDRED

        acos: Decimal | None = None
        if ad["has_spend"] and ad["has_revenue"] and ad["attributed_revenue"] > ZERO:
            acos = ad["spend"] / ad["attributed_revenue"] * HUNDRED
        roas: Decimal | None = None
        if ad["has_spend"] and ad["has_revenue"] and ad["spend"] > ZERO:
            roas = ad["attributed_revenue"] / ad["spend"]

        if contribution_after_ads is None:
            status = "indeterminate"
        elif contribution_after_ads > ZERO:
            status = "profitable"
        else:
            status = "loss"

        items.append(
            {
                "entity_id": entity_id,
                "ad_id": ad["ad_id"],
                "campaign_id": ad["campaign_id"],
                "campaign_name": ad["campaign_name"],
                "listing_title": ad["listing_title"],
                "ad_group_id": ad["ad_group_id"],
                "currency": ad["currency"],
                "impressions": ad["impressions"],
                "clicks": ad["clicks"],
                "spend": _money_str(ad["spend"]) if ad["has_spend"] else None,
                "attributed_revenue": _money_str(ad["attributed_revenue"]) if ad["has_revenue"] else None,
                "attributed_orders": ad["attributed_orders"] if ad["has_attributed_orders"] else None,
                "acos_percent": _percent_str(acos),
                "roas": _percent_str(roas) if roas is None else str(roas.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "break_even_acos_percent": _percent_str(break_even_acos),
                "order_recognized_revenue": _money_str(order["net_revenue"]) if (order and order["net_known"]) else None,
                "order_contribution_before_ads": _money_str(contribution_before_ads),
                "order_contribution_after_ads": _money_str(contribution_after_ads),
                "status": status,
                "has_order_costs": bool(order and order["cost_known"]),
                "has_listing_match": bool(order and order["has_lines"]),
            }
        )

    # Recomendacao de alocacao: mover orcamento de anuncios em prejuizo para os rentaveis.
    recommendations: list[dict[str, Any]] = []
    losers = [item for item in items if item["status"] == "loss"]
    winners = [item for item in items if item["status"] == "profitable"]
    for loser in losers:
        loser_spend = _as_decimal(loser["spend"]) or ZERO
        shift = (loser_spend * Decimal("0.5")).quantize(QUANT, rounding=ROUND_HALF_UP)
        recommendations.append(
            {
                "entity_id": loser["entity_id"],
                "ad_id": loser["ad_id"],
                "action": "decrease",
                "reason": "Contribuicao apos Ads negativa ou ACOS acima do equilibrio.",
                "suggested_shift": _money_str(shift),
            }
        )
    for winner in winners:
        if winners and losers:
            recommendations.append(
                {
                    "entity_id": winner["entity_id"],
                    "ad_id": winner["ad_id"],
                    "action": "increase",
                    "reason": "Contribuicao apos Ads positiva e ACOS abaixo do equilibrio.",
                    "suggested_shift": None,
                }
            )

    status_counts = {"profitable": 0, "loss": 0, "indeterminate": 0}
    for item in items:
        status_counts[item["status"]] = status_counts.get(item["status"], 0) + 1
    determinate = status_counts["profitable"] + status_counts["loss"]
    has_listing_match = any(item["has_listing_match"] for item in items)

    warnings = [
        "Atribuicao Ads x pedido depende de listing_id (MLB) presente em ambos os fatos.",
        "Contribuicao apos Ads usa a receita reconhecida por listing, nao a receita atribuida pelo canal.",
    ]
    unavailable = ["attributed_ads_spend_per_sku", "causal_incrementality"]
    if items and not determinate:
        warnings.append(
            "Nenhum anuncio tem pedido publicado com custo completo (CMV, tarifa, frete e imposto); "
            "a contribuicao pos-Ads permanece indeterminada."
        )
    if items and not has_listing_match:
        unavailable.extend(["order_revenue_per_listing", "order_costs_per_listing"])

    currencies = {str(item["currency"]).upper() for item in items if item.get("currency")}
    return {
        # Ha gasto/receita observados, mas a margem por anuncio nao esta completa:
        # nao rotular como resultado completo.
        "status": "partial_actual" if items else "unavailable",
        "coverage_status": "partial_actual" if items else "unavailable",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period": {
            "from": min(observed_days) if observed_days else None,
            "to": max(observed_days) if observed_days else None,
        },
        "data_as_of": max(observed_days) if observed_days else None,
        "currency_code": next(iter(currencies)) if len(currencies) == 1 else None,
        "mixed_currency": len(currencies) > 1,
        "ad_count": len(items),
        "status_counts": status_counts,
        # Sem nenhum anúncio no recorte, a soma não é R$ 0,00: é ausência de dado.
        "total_spend": (
            _money_str(sum((_as_decimal(item["spend"]) or ZERO for item in items), ZERO)) if items else None
        ),
        "total_attributed_revenue": (
            _money_str(sum((_as_decimal(item["attributed_revenue"]) or ZERO for item in items), ZERO))
            if items else None
        ),
        "items": items,
        "allocation_recommendations": recommendations,
        "warnings": warnings,
        "unavailable_components": unavailable,
    }
