"""Análise de desvios e concentração sobre os fatos já declarados.

Aplica o mesmo modelo de Pareto/cobertura/estado usado na prévia de arquivos,
mas sem inventar dados logísticos. Foco: impacto do frete na venda,
devoluções, eficiência de mídia e concentração de margem.
"""

from __future__ import annotations

from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from backend.app.analytics.planning_context import (
    PlanningContext,
    apply_manual_entries,
    evaluate_guardrails,
    evaluate_targets,
)
from backend.app.company.profile import CompanyProfile
from backend.app.domain.analysis import OperationalAnalysis

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")

Dimension = Literal["sku", "campaign", "listing_type"]
DIMENSION_FIELD = {
    "sku": "sku",
    "campaign": "campaign_id",
    "listing_type": "listing_type",
}


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _ratio(numerator: Decimal, denominator: Decimal) -> Decimal | None:
    return (numerator / denominator * HUNDRED) if denominator > ZERO else None


def _key(item: OperationalAnalysis, dimension: Dimension) -> str:
    value = getattr(item, DIMENSION_FIELD[dimension], None)
    if dimension == "listing_type":
        value = value.value if hasattr(value, "value") else value
    return str(value).strip() if value else "unassigned"


def _totals(items: list[OperationalAnalysis]) -> dict[str, Decimal]:
    def total(field: str) -> Decimal:
        return sum((getattr(item, field) for item in items), ZERO)

    return {
        "gross": total("total_gross_revenue"),
        "net": total("total_net_revenue"),
        "shipping": total("total_shipping"),
        "returns": total("returns_amount"),
        "ads_spend": total("current_spend"),
        "ads_revenue": total("current_revenue"),
        "before_ads": total("contribution_before_ads"),
        "after_ads": total("contribution_after_ads"),
    }


def build_deviation_report(
    items: Iterable[OperationalAnalysis],
    *,
    dimension: Dimension = "sku",
    profile: CompanyProfile | None = None,
    planning: PlanningContext | None = None,
) -> dict[str, Any]:
    planning = planning or PlanningContext()
    as_of = min((item.period_start for item in items if item.period_start), default=None)
    records, manual_applied = apply_manual_entries(items, planning.manual_entries, as_of=as_of)
    groups: dict[str, list[OperationalAnalysis]] = {}
    for item in records:
        groups.setdefault(_key(item, dimension), []).append(item)

    totals = _totals(records)
    freight_share = _ratio(totals["shipping"], totals["net"])
    returns_share = _ratio(totals["returns"], totals["gross"])
    tacos = _ratio(totals["ads_spend"], totals["net"])

    rows: list[dict[str, Any]] = []
    for key, group in groups.items():
        t = _totals(group)
        row_shipping_share = _ratio(t["shipping"], t["net"])
        rows.append({
            "entity_id": key,
            "net_revenue": _money(t["net"]),
            "shipping_amount": _money(t["shipping"]),
            "shipping_share_percent": _percent(row_shipping_share),
            "returns_amount": _money(t["returns"]),
            "contribution_after_ads": _money(t["after_ads"]),
            "revenue_share_percent": _percent(_ratio(t["net"], totals["net"])),
            "profit_share_percent": _percent(_ratio(t["after_ads"], totals["after_ads"])),
        })

    freight_pareto = sorted(
        [row for row in rows if row["shipping_amount"] is not None],
        key=lambda row: Decimal(row["shipping_amount"] or "0"),
        reverse=True,
    )
    accumulated = ZERO
    for row in freight_pareto:
        accumulated += Decimal(row["shipping_amount"] or "0")
        row["cumulative_shipping_percent"] = _percent(_ratio(accumulated, totals["shipping"]))

    false_champions = sorted(
        rows,
        key=lambda row: Decimal(row["revenue_share_percent"] or "0")
        - Decimal(row["profit_share_percent"] or "0"),
        reverse=True,
    )[:5]

    buckets = {"<5%": 0, "5–10%": 0, "10–20%": 0, ">20%": 0}
    for row in rows:
        share = row["shipping_share_percent"]
        if share is None:
            continue
        value = Decimal(share)
        if value < 5:
            buckets["<5%"] += 1
        elif value < 10:
            buckets["5–10%"] += 1
        elif value < 20:
            buckets["10–20%"] += 1
        else:
            buckets[">20%"] += 1

    deviations: list[dict[str, str]] = []
    if freight_share is not None and freight_share > Decimal("15"):
        deviations.append({
            "code": "freight_impact",
            "severity": "attention",
            "title": "Frete consome mais de 15% da receita",
            "observation": f"Frete do vendedor é {_percent(freight_share)} da receita líquida declarada.",
            "decision_support": "Revise peso/cubagem, modalidade e preço antes de aumentar verba de Ads.",
        })
    if returns_share is not None and returns_share > Decimal("5"):
        deviations.append({
            "code": "returns_impact",
            "severity": "attention",
            "title": "Devoluções acima de 5% da receita bruta",
            "observation": f"Devoluções declaradas: {_percent(returns_share)} do bruto.",
            "decision_support": "Separe causa de dados de causa operacional; devolução refluxa na margem real.",
        })
    bleeding = [item for item in records if item.contribution_after_ads < ZERO]
    if bleeding:
        deviations.append({
            "code": "negative_contribution",
            "severity": "critical",
            "title": f"{len(bleeding)} registro(s) com contribuição negativa após Ads",
            "observation": "A contribuição declarada ficou negativa depois do gasto efetivo.",
            "decision_support": "Corrija margem antes de escalar mídia; veja o detalhe por SKU/anúncio.",
        })
    over_break_even = [
        item for item in records
        if item.current_revenue > ZERO and item.current_acos_percent > item.break_even_acos_percent
    ]
    if over_break_even:
        deviations.append({
            "code": "ads_above_break_even",
            "severity": "negative",
            "title": f"{len(over_break_even)} anúncio(s) com ACOS acima do break-even",
            "observation": "Gasto por receita atribuída supera a margem pré-Ads declarada.",
            "decision_support": "Reduzir lance/pausar ou revisar preço; não é recomendação automática.",
        })
    if profile and profile.min_margin_guardrail_percent is not None and totals["net"] > ZERO:
        margin = _ratio(totals["after_ads"], totals["net"])
        if margin is not None and margin < profile.min_margin_guardrail_percent:
            deviations.append({
                "code": "company_guardrail",
                "severity": "critical",
                "title": "Margem abaixo do guardrail da empresa",
                "observation": f"Margem declarada {_percent(margin)}; mínimo {_percent(profile.min_margin_guardrail_percent)}.",
                "decision_support": "Use a DRE da empresa para separar imposto, custo fixo e margem do canal.",
            })

    # Realizado para metas e guardrails. Sem registros não há realizado: o avaliador devolve "unavailable" para
    # chave ausente, em vez de comparar a meta com uma soma vazia (que fazia "abaixo da meta" sem dado algum).
    realized: dict[str, Decimal | None] = {}
    if records:
        realized = {
            "net_sales": totals["net"],
            "ads_spend": totals["ads_spend"],
            "ads_attributed_revenue": totals["ads_revenue"],
            "contribution_before_ads": totals["before_ads"],
            "contribution_after_ads": totals["after_ads"],
            "contribution_margin_after_ads": _ratio(totals["after_ads"], totals["net"]),
            "acos": _ratio(totals["ads_spend"], totals["ads_revenue"]),
            "tacos": tacos,
        }

    warnings: list[str] = []
    if not any(item.period_start and item.period_end for item in records):
        warnings.append("Período não declarado; percentuais não representam um mês conciliado.")
    if any(item.data_origin == "demo_seed" for item in records):
        warnings.append("Registros demonstrativos em memória; não são dados confirmados pela API.")

    return {
        "status": "partial_actual" if records else "unavailable",
        "dimension": dimension,
        "coverage": {
            "records": len(records),
            "groups": len(groups),
            "with_net_revenue": sum(1 for item in records if item.total_net_revenue > ZERO),
        },
        "metrics": {
            "freight_share_percent": {
                "value": _percent(freight_share),
                "unit": "percent",
                "status": "complete_actual" if freight_share is not None else "unavailable",
                "formula": "SUM(total_shipping) / SUM(total_net_revenue) * 100",
            },
            "returns_share_percent": {
                "value": _percent(returns_share),
                "unit": "percent",
                "status": "complete_actual" if returns_share is not None else "unavailable",
                "formula": "SUM(returns_amount) / SUM(total_gross_revenue) * 100",
            },
            "tacos_percent": {
                "value": _percent(tacos),
                "unit": "percent",
                "status": "complete_actual" if tacos is not None else "unavailable",
                "formula": "SUM(current_spend) / SUM(total_net_revenue) * 100",
            },
            "contribution_after_ads": {
                # Soma de nenhum registro não é contribuição zero: sem registros a métrica é indisponível.
                "value": _money(totals["after_ads"]) if records else None,
                "unit": "currency",
                "status": "complete_actual" if records else "unavailable",
                "formula": "SUM(contribution_after_ads)",
            },
        },
        "freight_histogram": [{"bucket": key, "groups": value} for key, value in buckets.items()],
        "freight_pareto": freight_pareto,
        "false_champions": false_champions,
        "deviations": deviations,
        "targets": evaluate_targets(realized, planning.targets),
        "guardrails": evaluate_guardrails(
            {key: realized.get(key) for key in ("contribution_after_ads", "contribution_margin_after_ads")},
            planning.guardrails,
        ),
        "manual_entries_applied": manual_applied,
        "interpretation": (
            "Pareto e desvios são descritivos: mostram concentração e fatores contribuintes, "
            "não causalidade. Frete é avaliado pelo custo efetivo declarado, não por cotação."
        ),
        "warnings": warnings,
    }
