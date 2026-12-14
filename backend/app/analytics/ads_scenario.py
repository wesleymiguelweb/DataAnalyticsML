"""Cenário de Ads: melhor cenário estimado do que mais verba poderia render nas campanhas que esgotam o orçamento.

Não é previsão. Para cada campanha-semana que perdeu impressões por orçamento (mesmo limite de ``campaign_share``),
estima as impressões extras como ``impressões ganhas x perda por orçamento ÷ participação ganha`` e assume a mesma
eficiência da própria semana. Gasto e receita extras seguem essa mesma escala.

É um limite superior otimista: a impressão marginal costuma converter pior que a média, a classificação pode mudar e o relatório não prova
que a verba extra produz a receita extra. Só entram períodos completos dos últimos ``weeks``; linha sem participação
calculada, ou com participação ganha zero, fica fora e é contada, nunca vira zero. O período pode ser uma semana ou um
bloco de mês: ``days_used`` diz quantos dias a janela cobre e o "por semana" divide pelas semanas que esses dias formam.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.campaign_diagnosis import DEFAULT_WEEKS
from backend.app.analytics.campaign_share import BUDGET_LOSS_LIMIT

_CENT = Decimal("0.01")
_TENTH = Decimal("0.1")
WEEK_DAYS = 7

ASSUMPTIONS = [
    "Melhor cenário estimado, não é previsão: supõe a mesma eficiência (receita por real gasto) que a campanha teve na semana.",
    "Na prática, a impressão extra costuma converter pior que a média, e a classificação pode mudar com mais verba.",
    "A receita é a atribuída a Ads (bruta): não é lucro, porque não desconta custo do produto, tarifa, frete nem imposto.",
    "O relatório mostra associação, não prova que a verba extra gera essa receita.",
]


def _money(value: Decimal) -> str:
    return str(value.quantize(_CENT, rounding=ROUND_HALF_UP))


def _dec(raw: Any) -> Decimal | None:
    return None if raw is None or raw == "" else Decimal(str(raw))


def _totals_empty() -> dict[str, Any]:
    return {
        "rows_with_share": 0, "rows_without_share": 0, "budget_limited_rows": 0, "skipped_no_base": 0,
        "extra_spend": "0.00", "extra_revenue": "0.00",
        "extra_spend_above_target": "0.00", "extra_revenue_above_target": "0.00",
        "budget_limited_spend_pct": None,
    }


def ads_scenario(rows: Iterable[Mapping[str, Any]], *, weeks: int = DEFAULT_WEEKS) -> dict[str, Any]:
    complete = [dict(r) for r in rows if not r["partial_week"]]
    periods = sorted({(r["week_from"], r["week_to"]) for r in complete})[-weeks:]
    base = {"kind": "teto_otimista", "assumptions": ASSUMPTIONS, "weeks_requested": weeks}
    if not periods:
        return {**base, "status": "empty", "weeks_used": 0, "days_used": 0, "period": None, "campaigns": [],
                "totals": _totals_empty(), "per_week": {"extra_spend": "0.00", "extra_revenue": "0.00"}}
    chosen = set(periods)
    window = [r for r in complete if (r["week_from"], r["week_to"]) in chosen]
    # O relatório pode vir em blocos de mês (19, 31, 30 e 11 dias), não em semanas: "por semana" divide pelas semanas
    # que os dias da janela formam, e não pelo número de períodos (4 blocos de mês seriam 4 "semanas").
    days_of: dict[tuple[str, str], int] = {}
    for r in window:
        days_of.setdefault((r["week_from"], r["week_to"]), int(r.get("period_days") or WEEK_DAYS))
    days_used = sum(days_of.values())
    weeks_in_window = Decimal(days_used) / WEEK_DAYS

    by_campaign: dict[str, list[dict[str, Any]]] = {}
    for r in window:
        by_campaign.setdefault(r["campaign_name"], []).append(r)

    with_share = without = limited_rows = skipped = 0
    share_spend = limited_spend = Decimal(0)
    campaigns: list[dict[str, Any]] = []
    for name, group in by_campaign.items():
        spend_all = sum((Decimal(r["spend"]) for r in group), Decimal(0))
        revenue_all = sum((Decimal(r["revenue"]) for r in group), Decimal(0))
        roas = revenue_all / spend_all if spend_all > 0 else None
        target = _dec(max(group, key=lambda r: r["week_from"]).get("roas_target"))
        extra_spend = extra_revenue = Decimal(0)
        weeks_limited = 0
        for r in group:
            lost, won = _dec(r.get("share_lost_budget")), _dec(r.get("share_won"))
            if not r.get("shares_available") or lost is None or won is None:
                without += 1
                continue
            with_share += 1
            share_spend += Decimal(r["spend"])
            if lost < BUDGET_LOSS_LIMIT:
                continue
            limited_rows += 1
            limited_spend += Decimal(r["spend"])
            if won <= 0:
                skipped += 1
                continue
            weeks_limited += 1
            extra_spend += Decimal(r["spend"]) * lost / won
            extra_revenue += Decimal(r["revenue"]) * lost / won
        if weeks_limited:
            above = None if target is None or roas is None else roas >= target
            campaigns.append({
                "campaign": name, "weeks_limited": weeks_limited, "weeks": len(group),
                "extra_spend": _money(extra_spend), "extra_revenue": _money(extra_revenue),
                "roas": None if roas is None else _money(roas), "roas_target": None if target is None else str(target),
                "above_target": above,
                "_spend": extra_spend, "_revenue": extra_revenue,
            })
    campaigns.sort(key=lambda c: (-c["_revenue"], c["campaign"]))

    total_spend = sum((c["_spend"] for c in campaigns), Decimal(0))
    total_revenue = sum((c["_revenue"] for c in campaigns), Decimal(0))
    above_spend = sum((c["_spend"] for c in campaigns if c["above_target"]), Decimal(0))
    above_revenue = sum((c["_revenue"] for c in campaigns if c["above_target"]), Decimal(0))
    for c in campaigns:
        del c["_spend"], c["_revenue"]

    totals = {
        "rows_with_share": with_share, "rows_without_share": without, "budget_limited_rows": limited_rows,
        "skipped_no_base": skipped,
        "extra_spend": _money(total_spend), "extra_revenue": _money(total_revenue),
        "extra_spend_above_target": _money(above_spend), "extra_revenue_above_target": _money(above_revenue),
        "budget_limited_spend_pct": (
            str((limited_spend * 100 / share_spend).quantize(_TENTH, rounding=ROUND_HALF_UP)) if share_spend > 0 else None
        ),
    }
    return {
        **base,
        "status": "ok" if campaigns else "sem_limite_por_orcamento",
        "weeks_used": len(periods), "days_used": days_used, "period": {"from": periods[0][0], "to": periods[-1][1]},
        "campaigns": campaigns, "totals": totals,
        "per_week": {"extra_spend": _money(total_spend / weeks_in_window), "extra_revenue": _money(total_revenue / weeks_in_window)},
    }
