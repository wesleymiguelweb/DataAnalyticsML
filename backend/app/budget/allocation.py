"""Recomendação de alocação de verba de Ads a partir dos dados disponíveis.

Envelope informado (ex.: R$ 3.000) é distribuído proporcionalmente à
contribuição positiva de cada campanha, com reserva de teste separada.
Nenhuma sugestão altera campanha externa: é leitura para decisão interna.

Base do escore (em ordem):
1. ``contribution_after_ads`` — lucro após Ads no mesmo escopo;
2. ``contribution_before_ads - spend`` — estimativa quando só há o pré-Ads;
3. receita atribuída − gasto — **ROI bruto de mídia, não lucro**.

Campanha sem dados ou com escore ≤ 0 recebe R$ 0,00 de sugestão (a reserva
de teste cobre hipóteses novas) e veredito explícito.
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _pct(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def recommend_allocation(
    *,
    envelope_amount: Decimal,
    campaigns: list[dict[str, Any]],
    currency_code: str = "BRL",
    test_reserve_percent: Decimal = Decimal("10"),
) -> dict[str, Any]:
    if envelope_amount <= ZERO:
        raise ValueError("O valor disponível para Ads deve ser maior que zero.")
    if test_reserve_percent < ZERO or test_reserve_percent > HUNDRED:
        raise ValueError("A reserva de teste deve estar entre 0% e 100%.")

    reserve_amount = (envelope_amount * test_reserve_percent / HUNDRED).quantize(QUANT, rounding=ROUND_HALF_UP)
    distributable = envelope_amount - reserve_amount

    rows: list[dict[str, Any]] = []
    for campaign in campaigns:
        spend = campaign.get("spend")
        revenue = campaign.get("attributed_revenue")
        before = campaign.get("contribution_before_ads")
        after = campaign.get("contribution_after_ads")
        if after is not None:
            score, basis = after, "contribution_after_ads"
        elif before is not None and spend is not None:
            score, basis = before - spend, "contribution_before_ads_minus_spend"
        elif revenue is not None and spend is not None:
            score, basis = revenue - spend, "media_gross_not_profit"
        else:
            score, basis = None, "insufficient_data"

        rows.append(
            {
                "campaign_id": campaign.get("campaign_id"),
                "campaign_name": campaign.get("campaign_name"),
                "origin": campaign.get("origin"),
                "spend": spend,
                "attributed_revenue": revenue,
                "orders_attributed": campaign.get("orders_attributed"),
                "contribution_before_ads": before,
                "contribution_after_ads": after,
                "current_allocated": campaign.get("current_allocated"),
                "effective_spend_recorded": campaign.get("effective_spend_recorded"),
                "acos_percent": (spend / revenue * HUNDRED) if spend is not None and revenue not in (None, ZERO) else None,
                "roas": (revenue / spend) if revenue is not None and spend not in (None, ZERO) else None,
                "score": score,
                "score_basis": basis,
                "suggested_amount": ZERO,
            }
        )

    eligible = [row for row in rows if row["score"] is not None and row["score"] > ZERO]
    total_score = sum((row["score"] for row in eligible), ZERO)
    if eligible and total_score > ZERO:
        for row in eligible:
            row["suggested_amount"] = (distributable * row["score"] / total_score).quantize(QUANT, rounding=ROUND_HALF_UP)
        # Ajuste de centavos para a soma fechar exatamente no distribuível.
        allocated = sum((row["suggested_amount"] for row in eligible), ZERO)
        residual = distributable - allocated
        if residual != ZERO:
            largest = max(eligible, key=lambda row: row["suggested_amount"])
            largest["suggested_amount"] += residual

    items: list[dict[str, Any]] = []
    for row in sorted(rows, key=lambda item: item["suggested_amount"], reverse=True):
        suggested = row["suggested_amount"]
        current_allocated = row["current_allocated"]
        spend = row["spend"]
        if row["score"] is None:
            verdict = "insufficient_data"
            action = "Sem dados suficientes de gasto/receita; não alocar além da reserva de teste."
        elif row["score"] <= ZERO:
            verdict = "reduce_or_pause"
            action = "Contribuição não positiva com os dados atuais: reduzir ou pausar antes de escalar."
        elif current_allocated is not None and suggested > current_allocated * Decimal("1.2"):
            verdict = "scale"
            action = "Contribuição positiva: pode escalar dentro do envelope sugerido."
        elif spend is not None and spend > ZERO and suggested > spend * Decimal("1.2"):
            verdict = "scale"
            action = "Contribuição positiva acima do gasto atual: pode escalar gradualmente."
        else:
            verdict = "maintain"
            action = "Manter a verba próxima da sugerida e reavaliar com novos dados."
        items.append(
            {
                "campaign_id": row["campaign_id"],
                "campaign_name": row["campaign_name"],
                "origin": row["origin"],
                "current_spend": _money(spend),
                "attributed_revenue": _money(row["attributed_revenue"]),
                "orders_attributed": row["orders_attributed"],
                "acos_percent": _pct(row["acos_percent"]),
                "roas": _pct(row["roas"]),
                "contribution_before_ads": _money(row["contribution_before_ads"]),
                "contribution_after_ads": _money(row["contribution_after_ads"]),
                "score": _money(row["score"]),
                "score_basis": row["score_basis"],
                "current_allocated": _money(current_allocated),
                "effective_spend_recorded": _money(row["effective_spend_recorded"]),
                "suggested_amount": _money(suggested),
                "suggested_delta_vs_allocated": _money(suggested - current_allocated) if current_allocated is not None else None,
                "verdict": verdict,
                "action": action,
            }
        )

    return {
        "status": "estimated" if eligible else "unavailable",
        "coverage_status": "estimated" if eligible else "unavailable",
        "value_origin": "internal_budget_scenario",
        "currency_code": currency_code.upper(),
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "envelope_amount": _money(envelope_amount),
        "test_reserve_percent": _pct(test_reserve_percent),
        "test_reserve_amount": _money(reserve_amount),
        "distributable_amount": _money(distributable),
        "suggested_total": _money(sum((row["suggested_amount"] for row in rows), ZERO)),
        "campaigns_considered": len(rows),
        "campaigns_eligible": len(eligible),
        "items": items,
        "warnings": [
            "Sugestão interna de alocação: nenhuma campanha, preço ou orçamento externo é alterado.",
            "Quando a base é receita atribuída − gasto, o indicador é ROI bruto de mídia — não lucro.",
            "Atribuição segue a janela/regra da origem dos fatos; campanhas com origem demonstrativa não são gasto confirmado pela API.",
        ],
        "formula": {
            "suggested_amount": "distribuível × contribuição positiva da campanha / soma das contribuições positivas",
            "distributable_amount": "envelope − reserva de teste",
        },
    }
