"""Leitura de indicadores do Product Ads no formato da série do vídeo de referência.

Reúne: histórico semanal com variações, metas e referências declaradas, visão
Ads × loja inteira e destaques por anúncio. Nenhuma média de mercado é afirmada
sem fonte declarada; nenhum componente ausente vira zero.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")

TRACKED = (
    ("impressions", "Impressões", "count", "volume", False),
    ("clicks", "Cliques", "count", "volume", False),
    ("ctr_percent", "CTR", "percent", "growth", True),
    ("cvr_percent", "CVR", "percent", "growth", True),
    ("attributed_orders", "Vendas atribuídas", "count", "growth", False),
    ("attributed_revenue", "Receita Ads", "currency", "growth", False),
    ("spend", "Investimento", "currency", "cost", False),
    ("acos_percent", "ACOS", "percent", "cost", True),
    ("roas", "ROAS", "multiple", "growth", False),
    ("tacos_percent", "TACOS", "percent", "cost", True),
)

GOAL_METRICS = {"acos_percent": "acos", "tacos_percent": "tacos", "ctr_percent": "ctr", "cvr_percent": "cvr"}
METRIC_LABELS = {"acos": "ACOS", "tacos": "TACOS", "ctr": "CTR", "cvr": "CVR", "roas": "ROAS"}


def _dec(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    try:
        text = str(value).strip()
        return Decimal(text) if text else None
    except (InvalidOperation, ValueError):
        return None


def _pct(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _change(current: Any, previous: Any, *, points: bool) -> str | None:
    now, before = _dec(current), _dec(previous)
    if now is None or before is None:
        return None
    if points:
        return _pct(now - before)
    if before == ZERO:
        return None
    return _pct((now - before) / before * HUNDRED)


def _weekly_history(series: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    weeks = series[-limit:] if limit > 0 else series
    result: list[dict[str, Any]] = []
    for index, row in enumerate(weeks):
        previous = weeks[index - 1] if index else None
        values: dict[str, Any] = {}
        for field, label, unit, direction, points in TRACKED:
            values[field] = {
                "label": label,
                "unit": unit,
                "direction": direction,
                "value": row.get(field),
                "change": _change(row.get(field), previous.get(field) if previous else None, points=points),
                "change_unit": "points" if points else "percent",
                "status": "available" if row.get(field) is not None else "unavailable",
            }
        result.append({
            "key": row["key"],
            "label": row["label"],
            "period_start": row["period_start"],
            "period_end": row["period_end"],
            "values": values,
            "note": "Variação contra a semana anterior; razões em pontos percentuais.",
        })
    return result


def _declared(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    goals: list[dict[str, Any]] = []
    references: list[dict[str, Any]] = []
    for row in rows:
        payload = row.get("payload")
        if isinstance(payload, str):
            import json
            payload = json.loads(payload)
        payload = payload or {}
        metric = str(row.get("metric_id") or "")
        value = payload.get("target_value") or row.get("min_value") or payload.get("min_value")
        source = payload.get("reference_source")
        item = {
            "metric_id": metric,
            "label": METRIC_LABELS.get(metric, metric),
            "grain": row.get("grain"),
            "entity_id": row.get("entity_id"),
            "period_start": row.get("period_start") or payload.get("period_start"),
            "period_end": row.get("period_end") or payload.get("period_end"),
            "value": _pct(_dec(value)),
            "source": source or "declarado pelo usuário",
            "status": "declared" if value is not None else "unavailable",
        }
        (references if source else goals).append(item)
    return goals, references


def _goal_for(goals: list[dict[str, Any]], metric: str, grain: str, entity_id: str | None) -> dict[str, Any] | None:
    candidates = [
        goal for goal in goals
        if goal["metric_id"] == metric
        and goal.get("grain") == grain
        and str(goal.get("entity_id") or "") == str(entity_id or "")
    ]
    return candidates[-1] if candidates else None


def _compare(metric: str, actual: Decimal | None, target: Decimal | None) -> str:
    if actual is None or target is None:
        return "unavailable"
    if metric == "acos":
        return "dentro_do_limite" if actual <= target else "acima_do_limite"
    return "na_meta" if actual >= target else "abaixo_da_meta"


def _entity_goals(
    values: dict[str, Any],
    goals: list[dict[str, Any]],
    grain: str,
    entity_id: str | None,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for canonical in ("acos", "ctr", "cvr", "roas"):
        declared = _goal_for(goals, canonical, grain, entity_id)
        actual = _dec(values.get(canonical))
        target = _dec(declared["value"]) if declared else None
        verdict = _compare(canonical, actual, target)
        rows.append({
            "metric_id": canonical,
            "label": METRIC_LABELS.get(canonical, canonical),
            "unit": "multiple" if canonical == "roas" else "percent",
            "actual": _pct(actual),
            "target": _pct(target),
            "source": declared["source"] if declared else None,
            "verdict": verdict,
            "status": "available" if verdict != "unavailable" else "unavailable",
        })
    return rows


def _fact_payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return value if isinstance(value, dict) else row


def _week_key(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        moment = date.fromisoformat(str(raw)[:10])
    except ValueError:
        return None
    year, week, _ = moment.isocalendar()
    return f"{year}-W{week:02d}"


def _weekly_by_campaign(ad_facts: list[dict[str, Any]]) -> dict[tuple[str | None, str], dict[str, Any]]:
    buckets: dict[tuple[str | None, str], dict[str, Any]] = {}
    for fact in ad_facts:
        payload = _fact_payload(fact)
        key = _week_key(str(payload.get("date") or fact.get("fact_date") or ""))
        if not key:
            continue
        campaign = payload.get("campaign_id") or fact.get("entity_id") or None
        bucket = buckets.setdefault((campaign, key), {
            "spend": ZERO, "revenue": ZERO, "orders": ZERO,
            "impressions": ZERO, "clicks": ZERO,
        })
        bucket["spend"] += _dec(payload.get("spend") or payload.get("total_spend")) or ZERO
        bucket["revenue"] += _dec(
            payload.get("total_attributed_revenue")
            if payload.get("total_attributed_revenue") is not None
            else payload.get("attributed_revenue")
        ) or ZERO
        bucket["orders"] += _dec(
            payload.get("total_attributed_units")
            if payload.get("total_attributed_units") is not None
            else payload.get("attributed_orders")
        ) or ZERO
        bucket["impressions"] += _dec(payload.get("impressions")) or ZERO
        bucket["clicks"] += _dec(payload.get("clicks")) or ZERO
    return buckets


def _share(value: Decimal | None, base: Decimal | None) -> str | None:
    if value is None or base in (None, ZERO):
        return None
    return _pct(value / base * HUNDRED)


def _campaign_analysis(
    cockpit: dict[str, Any],
    ad_facts: list[dict[str, Any]],
    ad_details_global: list[dict[str, Any]],
) -> dict[str, Any]:
    tree = cockpit.get("campaign_tree") or {}
    weekly_facts = _weekly_by_campaign(ad_facts)
    campaigns: list[dict[str, Any]] = []
    insights: list[dict[str, Any]] = []

    for campaign in tree.get("campaigns", []):
        campaign_id = campaign.get("campaign_id")
        rows = [
            ad
            for group in campaign.get("ad_groups", [])
            for ad in group.get("ads", [])
        ]
        spend = sum((_dec(ad.get("spend")) or ZERO for ad in rows), ZERO)
        revenue = sum((_dec(ad.get("attributed_revenue")) or ZERO for ad in rows), ZERO)
        orders = sum((_dec(ad.get("attributed_orders")) or ZERO for ad in rows), ZERO)
        contributions = [_dec(ad.get("contribution_after_ads")) for ad in rows]
        contribution = sum((value for value in contributions if value is not None), ZERO) if all(value is not None for value in contributions) and rows else None

        ad_rows: list[dict[str, Any]] = []
        for ad in rows:
            ad_spend = _dec(ad.get("spend"))
            ad_revenue = _dec(ad.get("attributed_revenue"))
            ad_contribution = _dec(ad.get("contribution_after_ads"))
            ad_rows.append({
                "ad_id": ad.get("ad_id"),
                "listing_title": ad.get("listing_title"),
                "spend": None if ad_spend is None else str(ad_spend.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "attributed_revenue": None if ad_revenue is None else str(ad_revenue.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "attributed_orders": ad.get("attributed_orders"),
                "acos_percent": ad.get("acos_percent"),
                "roas": ad.get("roas"),
                "cvr_percent": ad.get("conversion_percent"),
                "contribution_after_ads": None if ad_contribution is None else str(ad_contribution.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "spend_share_percent": _share(ad_spend, spend),
                "revenue_share_percent": _share(ad_revenue, revenue),
                "contribution_share_percent": _share(ad_contribution, contribution),
            })

        keys = sorted(key for (cid, key) in weekly_facts if cid == campaign_id)
        weekly = []
        for key in keys[-8:]:
            bucket = weekly_facts[(campaign_id, key)]
            weekly.append({
                "key": key,
                "spend": _pct(bucket["spend"]),
                "attributed_revenue": _pct(bucket["revenue"]),
                "attributed_orders": _pct(bucket["orders"]),
                "acos_percent": _pct(_dec(bucket["spend"]) / bucket["revenue"] * HUNDRED) if bucket["revenue"] else None,
            })

        revenue_shares = [_dec(ad["revenue_share_percent"]) for ad in ad_rows if ad["revenue_share_percent"] is not None]
        top_share = max(revenue_shares) if revenue_shares else None
        hhi = sum((value / HUNDRED) ** 2 for value in revenue_shares) if revenue_shares else None

        campaigns.append({
            "campaign_id": campaign_id,
            "campaign_name": campaign.get("campaign_name"),
            "ad_count": len(rows),
            "totals": {
                "spend": None if not rows else str(spend.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "attributed_revenue": None if not rows else str(revenue.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "attributed_orders": None if not rows else _pct(orders),
                "acos_percent": None if not revenue else _pct(spend / revenue * HUNDRED),
                "roas": None if not spend else _pct(revenue / spend),
                "contribution_after_ads": None if contribution is None else str(contribution.quantize(QUANT, rounding=ROUND_HALF_UP)),
                "coverage_status": "complete_actual" if contribution is not None else "partial_actual",
                "unavailable_components": [] if contribution is not None else ["contribution_after_ads"],
            },
            "ads": ad_rows,
            "weekly": weekly,
            "concentration": {
                "top_ad_revenue_share_percent": _pct(top_share),
                "hhi": _pct(hhi) if hhi is not None else None,
                "status": "available" if len(revenue_shares) >= 2 else "unavailable",
            },
        })

        if len(ad_rows) >= 2 and top_share is not None and top_share >= Decimal("60"):
            insights.append({
                "id": f"concentration-{campaign_id}",
                "type": "concentration",
                "scope": "campaign",
                "entity_id": campaign_id,
                "title": "Receita concentrada em poucos anúncios",
                "evidence": f"O maior anúncio responde por {_pct(top_share)} da receita atribuída da campanha.",
                "suggestion": "Verificar dependência e testar distribuição de verba nos demais anúncios antes de escalar.",
                "confidence": "medium",
                "status": "available",
            })
        if len(weekly) >= 2:
            current, previous = weekly[-1], weekly[-2]
            current_revenue, previous_revenue = _dec(current["attributed_revenue"]), _dec(previous["attributed_revenue"])
            current_spend, previous_spend = _dec(current["spend"]), _dec(previous["spend"])
            if None not in (current_revenue, previous_revenue, current_spend, previous_spend) and previous_revenue:
                revenue_change = (current_revenue - previous_revenue) / previous_revenue * HUNDRED
                spend_change = (current_spend - previous_spend) / previous_spend * HUNDRED if previous_spend else None
                if revenue_change >= Decimal("10") and spend_change is not None and spend_change <= ZERO:
                    insights.append({
                        "id": f"trend-{campaign_id}",
                        "type": "trend",
                        "scope": "campaign",
                        "entity_id": campaign_id,
                        "title": "Receita crescendo com gasto estável ou menor",
                        "evidence": f"Última semana: receita {_pct(revenue_change)}, investimento {_pct(spend_change)}.",
                        "suggestion": "Analisar se o padrão se repete antes de aumentar verba; sem causalidade afirmada.",
                        "confidence": "medium",
                        "status": "available",
                    })

    for ad in ad_details_global:
        acos = _dec(ad["metrics"].get("acos_percent"))
        break_even = _dec(ad["metrics"].get("break_even_acos_percent"))
        contribution = _dec(ad["metrics"].get("contribution_after_ads"))
        if None in (acos, break_even, contribution) or acos <= break_even:
            continue
        insights.append({
            "id": f"acos-{ad['ad_id']}",
            "type": "risk",
            "scope": "ad",
            "entity_id": ad["ad_id"],
            "title": "ACOS acima do equilíbrio",
            "evidence": f"ACOS {_pct(acos)} contra equilíbrio {_pct(break_even)}; contribuição pós-Ads {_pct(contribution)}.",
            "suggestion": "Revisar lance e público deste anúncio; a recomendação não altera a conta.",
            "confidence": "high" if contribution < ZERO else "medium",
            "status": "available",
        })

    return {
        "status": "partial_actual" if campaigns else "unavailable",
        "campaigns": campaigns,
        "insights": insights,
        "note": "Agregação por campanha e por anúncio no mesmo grão. Contribuição somada só quando todos os anúncios a declaram; padrões são heurísticas, não causalidade.",
    }


def _financial_distribution(
    cockpit: dict[str, Any],
    order_dre: dict[str, Any] | None,
    campaign_data: dict[str, Any],
) -> dict[str, Any]:
    kpis = cockpit.get("kpis") or {}
    dre_metrics = (order_dre or {}).get("metrics") or {}
    net = _dec(dre_metrics.get("net_revenue"))
    ads_spend = _dec(kpis.get("spend"))
    components = [
        {"id": "cogs", "label": "CMV", "value": _dec(dre_metrics.get("cogs"))},
        {"id": "sale_fee", "label": "Tarifa", "value": _dec(dre_metrics.get("sale_fee"))},
        {"id": "shipping_cost", "label": "Frete", "value": _dec(dre_metrics.get("shipping_cost"))},
        {"id": "tax_amount", "label": "Imposto do canal", "value": _dec(dre_metrics.get("tax_amount"))},
        {"id": "ads_spend", "label": "Ads efetivo", "value": ads_spend},
    ]
    rows = [
        {
            "id": item["id"],
            "label": item["label"],
            "value": None if item["value"] is None else str(item["value"].quantize(QUANT, rounding=ROUND_HALF_UP)),
            "share_of_revenue_percent": _share(item["value"], net),
            "status": "available" if item["value"] is not None else "unavailable",
        }
        for item in components
    ]
    total = sum((item["value"] for item in components if item["value"] is not None), ZERO)
    missing = [item["id"] for item in components if item["value"] is None]
    by_campaign = [
        {
            "campaign_id": campaign["campaign_id"],
            "label": campaign["campaign_name"] or campaign["campaign_id"],
            "spend": campaign["totals"]["spend"],
            "attributed_revenue": campaign["totals"]["attributed_revenue"],
            "share_of_ads_spend_percent": _share(_dec(campaign["totals"]["spend"]), ads_spend),
            "share_of_ads_revenue_percent": _share(_dec(campaign["totals"]["attributed_revenue"]), _dec(kpis.get("attributed_revenue"))),
        }
        for campaign in campaign_data.get("campaigns", [])
    ]
    return {
        "status": "unavailable" if net is None or not rows else ("partial_actual" if missing else "complete_actual"),
        "revenue_base": None if net is None else str(net.quantize(QUANT, rounding=ROUND_HALF_UP)),
        "cost_total": None if missing else str(total.quantize(QUANT, rounding=ROUND_HALF_UP)),
        "components": rows,
        "by_campaign": by_campaign,
        "unavailable_components": missing,
        "note": "Participação de cada componente sobre a receita líquida reconhecida. Campanha e anúncio são somados apenas dentro do mesmo grão.",
    }


def _build_indicator_review(
    cockpit: dict[str, Any],
    period_report: dict[str, Any],
    targets: list[dict[str, Any]],
    guardrails: list[dict[str, Any]],
    *,
    weeks: int = 4,
    ad_facts: list[dict[str, Any]] | None = None,
    order_dre: dict[str, Any] | None = None,
) -> dict[str, Any]:
    series = [row for row in cockpit.get("series", [])]
    weekly = _weekly_history(series, weeks)
    goals, references = _declared(list(targets) + list(guardrails))
    account_goals = [goal for goal in goals if goal.get("grain") in (None, "", "account")]

    kpis = cockpit.get("kpis") or {}
    goal_rows: list[dict[str, Any]] = []
    for field, canonical in GOAL_METRICS.items():
        declared = next((item for item in account_goals if item["metric_id"] == canonical), None)
        actual = _dec(kpis.get(field))
        target = _dec(declared["value"]) if declared else None
        verdict = "unavailable"
        if actual is not None and target is not None:
            if field in {"acos_percent", "tacos_percent"}:
                verdict = "dentro_do_limite" if actual <= target else "acima_do_limite"
            else:
                verdict = "na_meta" if actual >= target else "abaixo_da_meta"
        goal_rows.append({
            "metric_id": canonical,
            "label": next(label for name, label, *_ in TRACKED if name == field),
            "actual": _pct(actual),
            "target": _pct(target),
            "source": declared["source"] if declared else None,
            "verdict": verdict,
            "status": "available" if verdict != "unavailable" else "unavailable",
        })

    reference_rows = [
        {
            **item,
            "status": "unavailable",
            "note": "Referência declarada; não é média de mercado verificada.",
        }
        for item in references
    ]
    if not reference_rows:
        reference_rows.append({
            "metric_id": "tacos",
            "label": "TACOS de referência",
            "value": None,
            "source": None,
            "status": "unavailable",
            "note": "Sem fonte licenciada ou coorte própria aprovada. O sistema não afirma benchmark universal de mercado.",
        })

    dre_kpis = period_report.get("kpis") or {}
    ads_cost = _dec(kpis.get("spend"))
    ads_revenue = _dec(kpis.get("attributed_revenue"))
    ads_contribution = ads_revenue - ads_cost if None not in (ads_revenue, ads_cost) else None
    ads_margin = (
        ads_contribution / ads_revenue * HUNDRED
        if ads_contribution is not None and ads_revenue not in (None, ZERO) else None
    )
    store_view = {
        "ads": {
            "attributed_revenue": kpis.get("attributed_revenue"),
            "spend": kpis.get("spend"),
            "contribution": _pct(ads_contribution),
            "contribution_margin_percent": _pct(ads_margin),
            "status": "partial_actual" if ads_margin is not None else "unavailable",
            "note": "Contribuição bruta de mídia: receita atribuída − gasto. Não inclui CMV, tarifa, frete ou imposto.",
        },
        "store": {
            "revenue": dre_kpis.get("faturamento_acumulado"),
            "contribution_margin_before_ads_percent": dre_kpis.get("margem_contribuicao_percent"),
            "fixed_cost": dre_kpis.get("custo_fixo_acumulado"),
            "operational_result": dre_kpis.get("lucro_liquido"),
            "operational_margin_percent": dre_kpis.get("lucro_liquido_percent"),
            "status": period_report.get("status", "unavailable"),
            "note": "Loja inteira usa as vendas publicadas do período, incluindo orgânicas. Se o arquivo contiver só vendas via Ads, a visão fica incompleta.",
        },
        "organic_revenue": kpis.get("organic_revenue"),
        "organic_share_percent": kpis.get("organic_share_percent"),
        "account_revenue_source": cockpit.get("account_revenue_source"),
    }

    tree_campaigns = cockpit.get("campaign_tree", {}).get("campaigns", [])
    ads = [
        ad
        for campaign in tree_campaigns
        for group in campaign.get("ad_groups", [])
        for ad in group.get("ads", [])
    ]

    # Definida fora do laço e recebendo os anúncios: dentro dele, a função capturaria
    # a última campanha se algum dia fosse chamada depois da iteração.
    def _total(ads: list[dict[str, Any]], field: str) -> Decimal | None:
        values = [_dec(ad.get(field)) for ad in ads]
        return sum((value for value in values if value is not None), ZERO) if values and all(value is not None for value in values) else None

    campaign_goal_rows: list[dict[str, Any]] = []
    for campaign in tree_campaigns:
        campaign_ads = [
            ad
            for group in campaign.get("ad_groups", [])
            for ad in group.get("ads", [])
        ]
        impressions = _total(campaign_ads, "impressions")
        clicks = _total(campaign_ads, "clicks")
        orders = _total(campaign_ads, "attributed_orders")
        totals = campaign.get("totals") or {}
        values = {
            "acos": totals.get("acos_percent"),
            "roas": totals.get("roas"),
            "ctr": _pct(clicks / impressions * HUNDRED) if impressions not in (None, ZERO) and clicks is not None else None,
            "cvr": _pct(orders / clicks * HUNDRED) if clicks not in (None, ZERO) and orders is not None else None,
        }
        campaign_goal_rows.append({
            "entity_id": campaign.get("campaign_id"),
            "label": campaign.get("campaign_name") or campaign.get("campaign_id"),
            "goals": _entity_goals(values, goals, "campaign", campaign.get("campaign_id")),
        })

    ad_details: list[dict[str, Any]] = []
    for campaign in tree_campaigns:
        for group in campaign.get("ad_groups", []):
            for ad in group.get("ads", []):
                impressions = _dec(ad.get("impressions"))
                clicks = _dec(ad.get("clicks"))
                values = {
                    "acos": ad.get("acos_percent"),
                    "cvr": ad.get("conversion_percent"),
                    "roas": ad.get("roas"),
                    "ctr": _pct(clicks / impressions * HUNDRED) if impressions not in (None, ZERO) and clicks is not None else None,
                }
                ad_details.append({
                    "ad_id": ad.get("ad_id"),
                    "listing_title": ad.get("listing_title"),
                    "campaign_id": campaign.get("campaign_id"),
                    "campaign_name": campaign.get("campaign_name"),
                    "ad_group_id": group.get("ad_group_id"),
                    "ad_group_name": group.get("ad_group_name"),
                    "metrics": {
                        "impressions": ad.get("impressions"),
                        "clicks": ad.get("clicks"),
                        "spend": ad.get("spend"),
                        "attributed_revenue": ad.get("attributed_revenue"),
                        "attributed_orders": ad.get("attributed_orders"),
                        "acos_percent": ad.get("acos_percent"),
                        "roas": ad.get("roas"),
                        "ctr_percent": values["ctr"],
                        "cvr_percent": ad.get("conversion_percent"),
                        "break_even_acos_percent": ad.get("break_even_acos_percent"),
                        "contribution_after_ads": ad.get("contribution_after_ads"),
                        "recognized_revenue": ad.get("recognized_revenue"),
                        "ads_dependency_percent": ad.get("ads_dependency_percent"),
                    },
                    "status": ad.get("status"),
                    "has_listing_match": ad.get("has_listing_match"),
                    "decision": ad.get("decision"),
                    "goals": _entity_goals(values, goals, "ad", ad.get("ad_id")),
                })

    campaign_data = _campaign_analysis(cockpit, ad_facts or [], ad_details)
    financial_distribution = _financial_distribution(cockpit, order_dre, campaign_data)

    with_contribution = [ad for ad in ads if _dec(ad.get("contribution_after_ads")) is not None]
    ranked = sorted(
        with_contribution,
        key=lambda ad: _dec(ad.get("contribution_after_ads")) or ZERO,
        reverse=True,
    )
    no_direct = [
        ad for ad in ads
        if ad.get("attributed_revenue") in (None, "0", "0.00", 0)
    ]
    ad_highlights = {
        "best": [
            {
                "ad_id": ad.get("ad_id"),
                "listing_title": ad.get("listing_title"),
                "contribution_after_ads": ad.get("contribution_after_ads"),
                "acos_percent": ad.get("acos_percent"),
                "cvr_percent": ad.get("conversion_percent"),
                "decision": "intensificar",
            }
            for ad in ranked[:3]
        ],
        "no_direct_return": [
            {
                "ad_id": ad.get("ad_id"),
                "listing_title": ad.get("listing_title"),
                "campaign_id": ad.get("campaign_id"),
                "status": "sem retorno direto declarado",
            }
            for ad in no_direct[:5]
        ],
        "note": "Ordenação por contribuição pós-Ads apurada. Sem listing_id, a contribuição fica indeterminada e o anúncio não entra na lista de intensificação.",
    }

    return {
        "status": "partial_actual" if weekly else "unavailable",
        "workspace_id": cockpit.get("workspace_id"),
        "profile_id": cockpit.get("profile_id"),
        "currency_code": cockpit.get("currency_code"),
        "data_as_of": cockpit.get("data_as_of"),
        "calculated_at": datetime.now(UTC).isoformat(),
        "period": cockpit.get("period"),
        "weeks": weeks,
        "weekly_history": weekly,
        "goals": goal_rows,
        "campaign_goals": campaign_goal_rows,
        "ad_details": ad_details,
        "campaign_analysis": campaign_data,
        "financial_distribution": financial_distribution,
        "references": reference_rows,
        "store_view": store_view,
        "ad_highlights": ad_highlights,
        "warnings": [
            "Médias de mercado só aparecem quando declaradas com fonte; histórico próprio é o norte.",
            "Comparações semanais não afirmam causalidade ou incremento.",
            "Nenhuma recomendação altera campanhas, lances ou orçamentos externos.",
        ],
    }


def build_indicator_review(
    cockpit: dict[str, Any],
    period_report: dict[str, Any],
    targets: list[dict[str, Any]],
    guardrails: list[dict[str, Any]],
    *,
    weeks: int = 4,
    ad_facts: list[dict[str, Any]] | None = None,
    order_dre: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return _build_indicator_review(
        cockpit, period_report, targets, guardrails,
        weeks=weeks, ad_facts=ad_facts, order_dre=order_dre,
    )
