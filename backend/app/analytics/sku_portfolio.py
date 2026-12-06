"""Visão gerencial por SKU sobre as análises operacionais cadastradas.

Esta camada agrega somente campos já calculados pelo ``DiagnosticService`` e
preserva a origem de cada registro. Ela não substitui o pipeline Gold, não
concilia pedidos/tarifas e não transforma ausência de período em um período
presumido.

Regras aplicadas:

- dinheiro permanece ``Decimal`` e é serializado como string decimal;
- razões são calculadas entre somas (nunca média de percentuais);
- SKU é comparado exatamente, aparando apenas espaços externos;
- anúncios mantêm seus próprios fatos; nenhum total de campanha é copiado;
- registros sem SKU ficam fora do portfólio, mas aparecem na qualidade;
- ``break_even_spend`` é a contribuição pré-Ads disponível para mídia; não é
  uma previsão de elasticidade nem uma recomendação de gasto.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable, Literal

import yaml

from backend.app.domain.analysis import OperationalAnalysis

MONEY_QUANT = Decimal("0.01")
PERCENT_QUANT = Decimal("0.01")
RATIO_QUANT = Decimal("0.0001")
ZERO = Decimal("0")

SkuSignal = Literal[
    "profitable",
    "post_ads_deficit",
    "pre_ads_deficit",
    "break_even",
    "no_media",
]
SortOption = Literal[
    "attention",
    "contribution",
    "revenue",
    "margin",
    "ads_dependence",
    "sku",
]
OrderOption = Literal["asc", "desc"]
ClusterOption = Literal[
    "champion",
    "drain",
    "opportunity_budget",
    "opportunity_rank",
]

_SIGNAL_PRIORITY = {
    "pre_ads_deficit": 0,
    "post_ads_deficit": 1,
    "break_even": 2,
    "no_media": 3,
    "profitable": 4,
}

CATALOG_PATH = Path(__file__).resolve().parents[3] / "metrics" / "metric_catalog.yml"


class MixedCurrencyError(ValueError):
    """Há mais de uma moeda no recorte; somar seria comparar valores incompatíveis."""

    def __init__(self, currencies: list[str]) -> None:
        self.currencies = sorted(currencies)
        super().__init__(
            "O recorte contém mais de uma moeda ("
            + ", ".join(self.currencies)
            + "). Informe uma moeda para não somar valores incompatíveis."
        )


@lru_cache(maxsize=1)
def metric_catalog_version() -> str:
    """Lê a versão declarada do catálogo sem acoplar a rota ao arquivo YAML."""
    try:
        payload = yaml.safe_load(CATALOG_PATH.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return "unknown"
    if not isinstance(payload, dict):
        return "unknown"
    return str(payload.get("catalog_version", "unknown"))


def _money(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return str(value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return str(value.quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP))


def _multiple(value: Decimal | None) -> str | None:
    if value is None:
        return None
    return str(value.quantize(RATIO_QUANT, rounding=ROUND_HALF_UP))


def _ratio(numerator: Decimal, denominator: Decimal, multiplier: Decimal = Decimal("1")) -> Decimal | None:
    if denominator == ZERO:
        return None
    return (numerator / denominator) * multiplier


def _sum(items: Iterable[OperationalAnalysis], field: str) -> Decimal:
    return sum((getattr(item, field) for item in items), ZERO)


def _distinct(values: Iterable[str | None]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if not value:
            continue
        normalized = value.strip()
        if normalized and normalized not in seen:
            seen.add(normalized)
            result.append(normalized)
    return result


def _period_context(items: list[OperationalAnalysis]) -> dict[str, Any]:
    periods = {(item.period_start, item.period_end) for item in items}
    if not periods:
        return {"from": None, "to": None, "status": "not_declared", "label": "Sem análises"}
    if periods == {(None, None)}:
        return {
            "from": None,
            "to": None,
            "status": "not_declared",
            "label": "Período não declarado",
        }
    if any(start is None or end is None for start, end in periods):
        return {
            "from": None,
            "to": None,
            "status": "partial",
            "label": "Período declarado apenas em parte das análises",
        }
    if len(periods) == 1:
        start, end = next(iter(periods))
        if start is None or end is None:  # proteção de tipo; já tratado acima
            return {
                "from": None,
                "to": None,
                "status": "not_declared",
                "label": "Período não declarado",
            }
        return {
            "from": start.isoformat(),
            "to": end.isoformat(),
            "status": "declared",
            "label": f"{start.strftime('%d/%m/%Y')} a {end.strftime('%d/%m/%Y')}",
        }
    return {
        "from": None,
        "to": None,
        "status": "mixed",
        "label": "Períodos diferentes entre análises",
    }


def _context(items: list[OperationalAnalysis]) -> dict[str, Any]:
    currencies = _distinct(item.currency_code for item in items)
    workspaces = _distinct(item.workspace_id for item in items)
    profiles = _distinct(item.profile_id for item in items)
    origins = _distinct(item.data_origin for item in items)
    last_updated = max((item.updated_at for item in items), default=None)
    data_as_of = last_updated.astimezone(timezone.utc).isoformat() if last_updated else None
    return {
        "workspace_ids": workspaces,
        "profile_ids": profiles,
        "currency_code": currencies[0] if len(currencies) == 1 else None,
        "currency_codes": currencies,
        "period": _period_context(items),
        "data_as_of": data_as_of,
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "source": "operational_analyses",
        "persistence": "in_memory",
        "data_origin": origins[0] if len(origins) == 1 else ("mixed" if origins else "none"),
        "data_origins": origins,
        "coverage_status": "partial_actual",
        "metric_catalog_version": metric_catalog_version(),
        "grain": "sku_snapshot",
        "formula_note": (
            "Somas dos campos declarados em cada análise; razões calculadas entre "
            "somas e não pela média dos percentuais das análises."
        ),
    }


def _signal(contribution_before_ads: Decimal, contribution_after_ads: Decimal, spend: Decimal) -> SkuSignal:
    if contribution_before_ads < ZERO:
        return "pre_ads_deficit"
    if contribution_after_ads < ZERO:
        return "post_ads_deficit"
    if spend == ZERO:
        return "no_media"
    if contribution_after_ads == ZERO:
        return "break_even"
    return "profitable"


def _aggregate(sku: str, items: list[OperationalAnalysis]) -> dict[str, Any]:
    gross_revenue = _sum(items, "total_gross_revenue")
    net_revenue = _sum(items, "total_net_revenue")
    ads_revenue = _sum(items, "current_revenue")
    ads_spend = _sum(items, "current_spend")
    contribution_before_ads = _sum(items, "contribution_before_ads")
    contribution_after_ads = _sum(items, "contribution_after_ads")
    break_even_spend = max(contribution_before_ads, ZERO)
    spend_above_break_even = max(ads_spend - break_even_spend, ZERO)
    health_counts = Counter(item.health_cluster.value for item in items)
    ad_ids = [item.ad_id for item in items if item.ad_id]
    duplicate_ad_ids = sorted(
        ad_id for ad_id, count in Counter(ad_ids).items() if count > 1
    )
    campaigns = _distinct(item.campaign_name or item.campaign_id for item in items)
    titles = _distinct(item.title for item in items)
    ad_titles = _distinct(item.ad_title for item in items)
    last_updated = max((item.updated_at for item in items), default=None)
    origins = _distinct(item.data_origin for item in items)

    return {
        "sku": sku,
        "display_name": ad_titles[0] if ad_titles else (titles[0] if titles else sku),
        "titles": titles,
        "ad_titles": ad_titles,
        "record_count": len(items),
        "ad_count": sum(1 for item in items if item.ad_id),
        "campaign_count": len(campaigns),
        "campaigns": campaigns,
        "ad_ids": _distinct(ad_ids),
        "units_sold": sum(item.total_units_sold for item in items),
        "net_units": sum(item.total_net_units for item in items),
        "gross_revenue": _money(gross_revenue),
        "returns_amount": _money(_sum(items, "returns_amount")),
        "net_revenue": _money(net_revenue),
        "organic_revenue": _money(_sum(items, "organic_revenue")),
        "ads_revenue": _money(ads_revenue),
        "ads_spend": _money(ads_spend),
        "total_cogs": _money(_sum(items, "total_cogs")),
        "total_packaging": _money(_sum(items, "total_packaging")),
        "total_platform_fees": _money(_sum(items, "total_platform_fees")),
        "total_shipping": _money(_sum(items, "total_shipping")),
        "total_taxes": _money(_sum(items, "total_taxes")),
        "total_variable_costs": _money(_sum(items, "total_variable_costs")),
        "contribution_before_ads": _money(contribution_before_ads),
        "contribution_after_ads": _money(contribution_after_ads),
        "contribution_margin_percent": _percent(
            _ratio(contribution_after_ads, net_revenue, Decimal("100"))
        ),
        "acos_percent": _percent(_ratio(ads_spend, ads_revenue, Decimal("100"))),
        "roas": _multiple(_ratio(ads_revenue, ads_spend)),
        "tacos_percent": _percent(_ratio(ads_spend, net_revenue, Decimal("100"))),
        "ads_revenue_share_percent": _percent(
            _ratio(ads_revenue, gross_revenue, Decimal("100"))
        ),
        "break_even_spend": _money(break_even_spend),
        "spend_above_break_even": _money(spend_above_break_even),
        "pre_ads_deficit": _money(max(-contribution_before_ads, ZERO)),
        "post_ads_gap_to_zero": _money(max(-contribution_after_ads, ZERO)),
        "signal": _signal(contribution_before_ads, contribution_after_ads, ads_spend),
        "health_counts": dict(sorted(health_counts.items())),
        "actions": _distinct(item.recommended_action.value for item in items),
        "data_origins": origins,
        "last_updated_at": last_updated.astimezone(timezone.utc).isoformat() if last_updated else None,
        "duplicate_ad_ids": duplicate_ad_ids,
        "records_without_ad_id": sum(1 for item in items if not item.ad_id),
        "records_without_sku": 0,
        "abc_revenue_class": None,
        "abc_revenue_share_percent": None,
        "abc_revenue_cumulative_percent": None,
        "abc_units_class": None,
        "abc_units_share_percent": None,
        "abc_units_cumulative_percent": None,
    }


def _matches_search(item: dict[str, Any], term: str) -> bool:
    haystack = " ".join(
        [
            str(item["sku"]),
            *item["titles"],
            *item["ad_titles"],
            *item["campaigns"],
        ]
    ).casefold()
    return term.casefold() in haystack


def _sort_groups(
    groups: list[dict[str, Any]],
    sort: SortOption,
    order: OrderOption,
) -> list[dict[str, Any]]:
    if sort == "attention":
        return sorted(
            groups,
            key=lambda item: (
                _SIGNAL_PRIORITY[item["signal"]],
                Decimal(item["contribution_after_ads"] or "0"),
                -Decimal(item["spend_above_break_even"] or "0"),
                str(item["sku"]).casefold(),
            ),
        )
    if sort == "sku":
        return sorted(groups, key=lambda item: str(item["sku"]).casefold(), reverse=order == "desc")

    field = {
        "contribution": "contribution_after_ads",
        "revenue": "net_revenue",
        "margin": "contribution_margin_percent",
        "ads_dependence": "ads_revenue_share_percent",
    }[sort]
    available = [item for item in groups if item[field] is not None]
    missing = [item for item in groups if item[field] is None]
    available.sort(key=lambda item: Decimal(item[field]), reverse=order == "desc")
    missing.sort(key=lambda item: str(item["sku"]).casefold())
    return [*available, *missing]


def _totals(groups: list[dict[str, Any]]) -> dict[str, Any]:
    net_revenue = sum((Decimal(item["net_revenue"] or "0") for item in groups), ZERO)
    gross_revenue = sum((Decimal(item["gross_revenue"] or "0") for item in groups), ZERO)
    ads_revenue = sum((Decimal(item["ads_revenue"] or "0") for item in groups), ZERO)
    ads_spend = sum((Decimal(item["ads_spend"] or "0") for item in groups), ZERO)
    before = sum((Decimal(item["contribution_before_ads"] or "0") for item in groups), ZERO)
    after = sum((Decimal(item["contribution_after_ads"] or "0") for item in groups), ZERO)
    ads_share = _ratio(ads_revenue, gross_revenue, Decimal("100"))
    signals = Counter(item["signal"] for item in groups)
    return {
        "sku_count": len(groups),
        "record_count": sum(item["record_count"] for item in groups),
        "ad_count": sum(item["ad_count"] for item in groups),
        "campaign_count": len({campaign for item in groups for campaign in item["campaigns"]}),
        "net_revenue": _money(net_revenue),
        "gross_revenue": _money(gross_revenue),
        "ads_revenue": _money(ads_revenue),
        "ads_spend": _money(ads_spend),
        "contribution_before_ads": _money(before),
        "contribution_after_ads": _money(after),
        "contribution_margin_percent": _percent(_ratio(after, net_revenue, Decimal("100"))),
        "acos_percent": _percent(_ratio(ads_spend, ads_revenue, Decimal("100"))),
        "tacos_percent": _percent(_ratio(ads_spend, net_revenue, Decimal("100"))),
        "ads_revenue_share_percent": _percent(ads_share),
        "break_even_spend": _money(sum((Decimal(item["break_even_spend"] or "0") for item in groups), ZERO)),
        "spend_above_break_even": _money(
            sum((Decimal(item["spend_above_break_even"] or "0") for item in groups), ZERO)
        ),
        "skus_above_capacity": sum(
            1
            for item in groups
            if (Decimal(item["spend_above_break_even"] or "0")) > ZERO
        ),
        "pre_ads_deficit": _money(
            sum((Decimal(item["pre_ads_deficit"] or "0") for item in groups), ZERO)
        ),
        "signals": dict(signals),
    }


ABC_A_LIMIT = Decimal("80")
ABC_B_LIMIT = Decimal("95")


def _abc_classes(values: list[tuple[str, Decimal]]) -> dict[str, dict[str, str]]:
    """Classifica itens pela participação acumulada *antes* de cada um.

    A até 80%, B até 95%, C o restante. Só valores positivos entram na curva;
    zero/negativo fica fora e não é redistribuído para as classes.
    """
    positive = [(key, value) for key, value in values if value > ZERO]
    total = sum((value for _, value in positive), ZERO)
    if total <= ZERO:
        return {}
    result: dict[str, dict[str, str]] = {}
    cumulative = ZERO
    for key, value in sorted(positive, key=lambda pair: (-pair[1], pair[0])):
        before = (cumulative / total) * Decimal("100")
        if before < ABC_A_LIMIT:
            abc_class = "A"
        elif before < ABC_B_LIMIT:
            abc_class = "B"
        else:
            abc_class = "C"
        cumulative += value
        result[key] = {
            "class": abc_class,
            "share_percent": _percent((value / total) * Decimal("100")) or "0.00",
            "cumulative_percent": _percent((cumulative / total) * Decimal("100")) or "0.00",
        }
    return result


def _apply_abc(groups: list[dict[str, Any]]) -> None:
    revenue = _abc_classes(
        [(str(group["sku"]), Decimal(group["net_revenue"] or "0")) for group in groups]
    )
    units = _abc_classes(
        [(str(group["sku"]), Decimal(int(group["units_sold"]))) for group in groups]
    )
    for group in groups:
        sku = str(group["sku"])
        revenue_class = revenue.get(sku)
        units_class = units.get(sku)
        group["abc_revenue_class"] = revenue_class["class"] if revenue_class else None
        group["abc_revenue_share_percent"] = (
            revenue_class["share_percent"] if revenue_class else None
        )
        group["abc_revenue_cumulative_percent"] = (
            revenue_class["cumulative_percent"] if revenue_class else None
        )
        group["abc_units_class"] = units_class["class"] if units_class else None
        group["abc_units_share_percent"] = (
            units_class["share_percent"] if units_class else None
        )
        group["abc_units_cumulative_percent"] = (
            units_class["cumulative_percent"] if units_class else None
        )


def _abc_summary(groups: list[dict[str, Any]]) -> dict[str, Any]:
    def revenue_bucket(abc_class: str | None) -> dict[str, Any]:
        members = [group for group in groups if group["abc_revenue_class"] == abc_class]
        return {
            "sku_count": len(members),
            "revenue": _money(
                sum((Decimal(group["net_revenue"] or "0") for group in members), ZERO)
            ),
            "share_percent": _percent(
                _ratio(
                    sum((Decimal(group["net_revenue"] or "0") for group in members), ZERO),
                    sum(
                        (
                            Decimal(group["net_revenue"] or "0")
                            for group in groups
                            if (Decimal(group["net_revenue"] or "0")) > ZERO
                        ),
                        ZERO,
                    ),
                    Decimal("100"),
                )
            ),
        }

    def units_bucket(abc_class: str | None) -> dict[str, Any]:
        members = [group for group in groups if group["abc_units_class"] == abc_class]
        return {
            "sku_count": len(members),
            "units": sum(int(group["units_sold"]) for group in members),
            "share_percent": _percent(
                _ratio(
                    Decimal(sum(int(group["units_sold"]) for group in members)),
                    Decimal(
                        sum(
                            int(group["units_sold"])
                            for group in groups
                            if int(group["units_sold"]) > 0
                        )
                    ),
                    Decimal("100"),
                )
            ),
        }

    return {
        "revenue": {
            "A": revenue_bucket("A"),
            "B": revenue_bucket("B"),
            "C": revenue_bucket("C"),
            "outside": revenue_bucket(None),
        },
        "units": {
            "A": units_bucket("A"),
            "B": units_bucket("B"),
            "C": units_bucket("C"),
            "outside": units_bucket(None),
        },
        "method": (
            "Classes pela participação acumulada antes de cada SKU: A até 80%, "
            "B até 95%, C o restante. A base é a receita líquida positiva."
        ),
        "note": (
            "SKU com receita ou unidades zero/negativas fica fora das classes e "
            "continua visível nos totais. A curva não classifica lucro porque o "
            "custo não está completo em todos os SKUs."
        ),
    }


def _unassigned_summary(items: list[OperationalAnalysis]) -> dict[str, Any]:
    return {
        "record_count": len(items),
        "ad_count": sum(1 for item in items if item.ad_id),
        "net_revenue": _money(_sum(items, "total_net_revenue")),
        "ads_revenue": _money(_sum(items, "current_revenue")),
        "ads_spend": _money(_sum(items, "current_spend")),
        "note": (
            "Registros sem SKU não entram no portfólio por SKU. Eles permanecem "
            "listados aqui para que a lacuna não desapareça dos totais."
        ),
    }


def _quality(
    groups: list[dict[str, Any]],
    unassigned: list[OperationalAnalysis],
    context: dict[str, Any],
    items: list[OperationalAnalysis],
) -> dict[str, Any]:
    duplicate_ad_ids = sorted({ad_id for group in groups for ad_id in group["duplicate_ad_ids"]})
    missing_ad_id = sum(group["records_without_ad_id"] for group in groups)
    notes: list[str] = [
        "A visão não concilia pedidos, tarifas, frete ou fatos de Ads com uma fonte externa.",
        "Contribuição pós-Ads é resultado gerencial declarado; não é lucro líquido contábil.",
    ]
    if context["period"]["status"] != "declared":
        notes.append(
            "O período não está declarado em todas as análises; os valores não devem "
            "ser tratados como receita de um mês nem comparados a outra fonte."
        )
    if context["data_origin"] == "demo_seed":
        notes.append(
            "Os registros atuais são demonstrativos e vivem apenas na memória do processo."
        )
    if len(context["currency_codes"]) > 1:
        notes.append("Há mais de uma moeda no portfólio; não some valores entre moedas.")
    if unassigned:
        notes.append(
            f"{len(unassigned)} análise(s) sem SKU ficaram fora do portfólio por SKU."
        )
    if duplicate_ad_ids:
        notes.append(
            "Há o mesmo ad_id repetido em mais de uma análise. Os valores não foram "
            "deduplicados silenciosamente; confira se são snapshots distintos."
        )
    if missing_ad_id:
        notes.append(f"{missing_ad_id} análise(s) não declaram ad_id.")
    return {
        "status": "partial_actual",
        "period_status": context["period"]["status"],
        "records_without_sku": len(unassigned),
        "records_without_ad_id": missing_ad_id,
        "duplicate_ad_ids": duplicate_ad_ids,
        "mixed_currency": len(context["currency_codes"]) > 1,
        "data_origins": context["data_origins"],
        "notes": notes,
        "analysis_record_ids": [item.id for item in items],
        "source_fields": [
            "total_net_revenue",
            "total_gross_revenue",
            "current_revenue",
            "current_spend",
            "contribution_before_ads",
            "contribution_after_ads",
            "total_cogs",
            "total_packaging",
            "total_platform_fees",
            "total_shipping",
            "total_taxes",
        ],
    }


def build_portfolio(
    items: Iterable[OperationalAnalysis],
    *,
    search: str | None = None,
    signal: SkuSignal | Literal["all"] = "all",
    cluster: ClusterOption | None = None,
    sort: SortOption = "attention",
    order: OrderOption = "desc",
    page: int = 1,
    page_size: int = 50,
    currency: str | None = None,
) -> dict[str, Any]:
    all_items = list(items)
    currencies = _distinct(item.currency_code for item in all_items)
    if currency is not None:
        all_items = [item for item in all_items if item.currency_code == currency]
    elif len(currencies) > 1:
        raise MixedCurrencyError(currencies)
    unassigned = [item for item in all_items if not (item.sku or "").strip()]
    grouped: dict[str, list[OperationalAnalysis]] = {}
    for item in all_items:
        sku = (item.sku or "").strip()
        if sku:
            grouped.setdefault(sku, []).append(item)

    groups = [_aggregate(sku, group_items) for sku, group_items in grouped.items()]
    _apply_abc(groups)
    all_context = _context(all_items)
    all_totals = _totals(groups)

    filtered = groups
    if search and search.strip():
        filtered = [item for item in filtered if _matches_search(item, search.strip())]
    if signal != "all":
        filtered = [item for item in filtered if item["signal"] == signal]
    if cluster:
        filtered = [item for item in filtered if item["health_counts"].get(cluster, 0) > 0]
    filtered = _sort_groups(filtered, sort, order)

    total_filtered = len(filtered)
    safe_page_size = max(1, min(page_size, 200))
    safe_page = max(1, page)
    start = (safe_page - 1) * safe_page_size
    page_items = filtered[start : start + safe_page_size]

    signal_facets = Counter(item["signal"] for item in groups)
    cluster_facets: Counter[str] = Counter()
    for item in groups:
        for cluster_name in item["health_counts"]:
            cluster_facets[cluster_name] += 1

    return {
        "query": {
            "search": search or "",
            "signal": signal,
            "cluster": cluster,
            "sort": sort,
            "order": order,
            "page": safe_page,
            "page_size": safe_page_size,
        },
        "context": all_context,
        "totals": all_totals,
        "filtered_totals": _totals(filtered),
        "abc": _abc_summary(groups),
        "unassigned": _unassigned_summary(unassigned),
        "items": page_items,
        "count": total_filtered,
        "page": safe_page,
        "page_size": safe_page_size,
        "total_pages": max(1, (total_filtered + safe_page_size - 1) // safe_page_size),
        "facets": {
            "signals": dict(signal_facets),
            "clusters": dict(cluster_facets),
            "campaigns": _distinct(
                campaign for item in groups for campaign in item["campaigns"]
            )[:50],
        },
        "quality": _quality(groups, unassigned, all_context, all_items),
    }


def _brl(value: Decimal) -> str:
    negative = value < ZERO
    text = f"{abs(value):,.2f}"
    formatted = text.replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{'-' if negative else ''}R$ {formatted}"


def _pct(value: Decimal) -> str:
    text = f"{value:,.2f}"
    return text.replace(",", "X").replace(".", ",").replace("X", ".") + "%"


def _flow_row(
    *,
    key: str,
    label: str,
    kind: str,
    start: Decimal,
    end: Decimal,
    amount: Decimal,
    formula: str,
    note: str,
    net_revenue: Decimal,
) -> dict[str, Any]:
    share = _ratio(amount, net_revenue, Decimal("100")) if net_revenue != ZERO else None
    return {
        "key": key,
        "label": label,
        "kind": kind,
        "start": _money(start),
        "end": _money(end),
        "amount": _money(amount),
        "share_of_net_revenue_percent": _percent(share),
        "formula": formula,
        "note": note,
    }


def _cost_bridge(items: list[OperationalAnalysis]) -> dict[str, Any]:
    net_revenue = _sum(items, "total_net_revenue")
    rows: list[dict[str, Any]] = []
    running = ZERO

    rows.append(
        _flow_row(
            key="net_revenue",
            label="Receita líquida",
            kind="total",
            start=ZERO,
            end=net_revenue,
            amount=net_revenue,
            formula="SUM(total_net_revenue)",
            note="Receita bruta declarada menos devoluções declaradas.",
            net_revenue=net_revenue,
        )
    )
    running = net_revenue

    for key, label, note in (
        ("total_cogs", "COGS", "Custo da mercadoria multiplicado pelas unidades declaradas."),
        ("total_packaging", "Embalagem", "Embalagem por unidade multiplicada pelas unidades."),
        ("total_platform_fees", "Tarifas do marketplace", "Tarifa percentual e taxa fixa por unidade."),
        ("total_shipping", "Frete do vendedor", "Frete suportado pelo vendedor por unidade."),
        ("total_taxes", "Impostos", "Alíquota efetiva declarada sobre a receita líquida."),
    ):
        cost = _sum(items, key)
        start = running
        running -= cost
        rows.append(
            _flow_row(
                key=key,
                label=label,
                kind="cost",
                start=start,
                end=running,
                amount=-cost,
                formula=f"SUM({key})",
                note=note,
                net_revenue=net_revenue,
            )
        )

    before = _sum(items, "contribution_before_ads")
    rows.append(
        _flow_row(
            key="contribution_before_ads",
            label="Contribuição antes de Ads",
            kind="subtotal",
            start=ZERO,
            end=before,
            amount=before,
            formula="net_revenue - total_cogs - total_packaging - total_platform_fees - total_shipping - total_taxes",
            note="Capacidade de contribuição antes do gasto em mídia.",
            net_revenue=net_revenue,
        )
    )

    spend = _sum(items, "current_spend")
    rows.append(
        _flow_row(
            key="ads_spend",
            label="Gasto em Ads",
            kind="cost",
            start=before,
            end=before - spend,
            amount=-spend,
            formula="SUM(current_spend)",
            note="Gasto efetivo declarado por anúncio; não inclui verba alocada não gasta.",
            net_revenue=net_revenue,
        )
    )

    after = _sum(items, "contribution_after_ads")
    rows.append(
        _flow_row(
            key="contribution_after_ads",
            label="Contribuição depois de Ads",
            kind="total",
            start=ZERO,
            end=after,
            amount=after,
            formula="contribution_before_ads - ads_spend",
            note="Resultado gerencial; não é lucro líquido contábil.",
            net_revenue=net_revenue,
        )
    )

    cost_difference = running - before
    bridge_difference = (before - spend) - after
    total_difference = cost_difference + bridge_difference
    return {
        "rows": rows,
        "reconciles": abs(total_difference) <= MONEY_QUANT,
        "difference": _money(total_difference),
        "rounding_note": (
            "As linhas são exibidas com duas casas; uma diferença de R$ 0,01 pode "
            "aparecer ao somar apenas os valores arredondados."
        ),
        "definition": (
            "Ponte de custos declarada: receita líquida menos custos variáveis, "
            "menos gasto em Ads. Mantidas as demais premissas, é aritmética, não previsão."
        ),
    }


def _ads_breakdown(items: list[OperationalAnalysis]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for item in sorted(items, key=lambda entry: entry.contribution_after_ads):
        spend = item.current_spend
        revenue = item.current_revenue
        acos_above = (
            item.current_acos_percent > item.break_even_acos_percent
            if revenue > ZERO
            else None
        )
        rows.append(
            {
                "analysis_id": item.id,
                "ad_id": item.ad_id,
                "ad_title": item.ad_title or item.title,
                "campaign_id": item.campaign_id,
                "campaign_name": item.campaign_name,
                "listing_type": item.listing_type.value,
                "sale_price": _money(item.sale_price),
                "units": item.total_units_sold,
                "net_units": item.total_net_units,
                "net_revenue": _money(item.total_net_revenue),
                "ads_revenue": _money(revenue),
                "ads_spend": _money(spend),
                "contribution_before_ads": _money(item.contribution_before_ads),
                "contribution_after_ads": _money(item.contribution_after_ads),
                "acos_percent": _percent(item.current_acos_percent if revenue > ZERO else None),
                "break_even_acos_percent": _percent(
                    item.break_even_acos_percent if revenue > ZERO else None
                ),
                "acos_above_break_even": acos_above,
                "tacos_percent": _percent(item.tacos_percent if item.total_net_revenue > ZERO else None),
                "roas": _multiple(item.current_roas_multiple if spend > ZERO else None),
                "ads_revenue_share_percent": _percent(
                    item.ads_revenue_share_percent if item.total_gross_revenue > ZERO else None
                ),
                "lost_impression_share_budget": _percent(item.lost_impression_share_budget),
                "lost_impression_share_rank": _percent(item.lost_impression_share_rank),
                "health_cluster": item.health_cluster.value,
                "recommended_action": item.recommended_action.value,
                "data_origin": item.data_origin,
                "updated_at": item.updated_at.astimezone(timezone.utc).isoformat(),
            }
        )
    return rows


def _decision_highlights(group: dict[str, Any], context: dict[str, Any]) -> list[dict[str, str]]:
    highlights: list[dict[str, str]] = []
    before = Decimal(group["contribution_before_ads"] or "0")
    after = Decimal(group["contribution_after_ads"] or "0")
    spend = Decimal(group["ads_spend"] or "0")
    above = Decimal(group["spend_above_break_even"] or "0")
    share = group["ads_revenue_share_percent"]

    if before < ZERO:
        highlights.append(
            {
                "code": "pre_ads_deficit",
                "severity": "critical",
                "title": "O SKU já perde contribuição antes da mídia",
                "observation": (
                    f"A contribuição antes de Ads é {_brl(before)}. O gasto em Ads "
                    f"declarado é {_brl(spend)}."
                ),
                "decision_support": (
                    "Pausar ou reduzir Ads não corrige sozinho o déficit. Revise preço, "
                    "COGS, tarifas, frete e impostos antes de atribuir o problema à mídia."
                ),
            }
        )
    elif after < ZERO:
        highlights.append(
            {
                "code": "spend_above_capacity",
                "severity": "critical",
                "title": "O gasto em mídia supera a capacidade do SKU",
                "observation": (
                    f"A contribuição antes de Ads é {_brl(before)} e o gasto é {_brl(spend)}; "
                    f"a contribuição depois de Ads fica em {_brl(after)}."
                ),
                "decision_support": (
                    f"Reduzir o gasto em {_brl(above)} levaria a contribuição pós-Ads a "
                    "zero, mantidas receita e demais premissas. Isso é aritmética de "
                    "equilíbrio, não previsão de elasticidade."
                ),
            }
        )
    elif spend > ZERO:
        highlights.append(
            {
                "code": "media_within_capacity",
                "severity": "positive",
                "title": "A mídia cabe na contribuição do SKU",
                "observation": (
                    f"A contribuição antes de Ads é {_brl(before)} e o gasto é {_brl(spend)}; "
                    f"restam {_brl(after)} depois de Ads."
                ),
                "decision_support": (
                    "A folga até a contribuição zero é aritmética. Antes de aumentar o "
                    "gasto, valide se a receita atribuída se sustenta na janela de atribuição."
                ),
            }
        )

    if share is not None:
        highlights.append(
            {
                "code": "ads_dependence",
                "severity": "info",
                "title": "Parcela da receita que passa por Ads",
                "observation": (
                    f"{_pct(Decimal(share))} da receita bruta declarada é atribuída a Ads."
                ),
                "decision_support": (
                    "Essa parcela não é receita incremental. Uma redução de mídia pode "
                    "reduzir também a receita observada; compare com o orgânico antes de decidir."
                ),
            }
        )

    drains = group["health_counts"].get("drain", 0)
    if drains:
        highlights.append(
            {
                "code": "drain_ads",
                "severity": "attention",
                "title": f"{drains} de {group['ad_count']} anúncio(s) em dreno",
                "observation": (
                    "O diagnóstico por anúncio indica ACOS acima do break-even unitário."
                ),
                "decision_support": (
                    "Abra a aba Mídia para comparar ACOS e break-even de cada anúncio. "
                    "O break-even unitário não é uma média do SKU."
                ),
            }
        )

    if context["period"]["status"] != "declared":
        highlights.append(
            {
                "code": "period_not_declared",
                "severity": "limitation",
                "title": "Período não declarado",
                "observation": (
                    "As análises não informam uma janela comum de vendas e custos."
                ),
                "decision_support": (
                    "Use os valores para comparar a estrutura econômica dos SKUs, não "
                    "como receita do mês nem como série temporal."
                ),
            }
        )

    return highlights


def _formulas() -> list[dict[str, str]]:
    return [
        {
            "metric": "net_revenue",
            "label": "Receita líquida",
            "formula": "SUM(total_net_revenue)",
            "source_fields": "total_net_revenue = total_gross_revenue - returns_amount",
        },
        {
            "metric": "contribution_before_ads",
            "label": "Contribuição antes de Ads",
            "formula": "SUM(contribution_before_ads)",
            "source_fields": "net_revenue - COGS - embalagem - tarifas - frete - impostos",
        },
        {
            "metric": "contribution_after_ads",
            "label": "Contribuição depois de Ads",
            "formula": "SUM(contribution_after_ads)",
            "source_fields": "contribution_before_ads - current_spend",
        },
        {
            "metric": "contribution_margin_percent",
            "label": "Margem de contribuição pós-Ads",
            "formula": "SUM(contribution_after_ads) / SUM(total_net_revenue) * 100",
            "source_fields": "razão entre somas; não é média das margens",
        },
        {
            "metric": "acos_percent",
            "label": "ACOS",
            "formula": "SUM(current_spend) / SUM(current_revenue) * 100",
            "source_fields": "current_spend, current_revenue",
        },
        {
            "metric": "tacos_percent",
            "label": "TACOS do SKU",
            "formula": "SUM(current_spend) / SUM(total_net_revenue) * 100",
            "source_fields": "current_spend, total_net_revenue",
        },
        {
            "metric": "ads_revenue_share_percent",
            "label": "Dependência de Ads",
            "formula": "SUM(current_revenue) / SUM(total_gross_revenue) * 100",
            "source_fields": "current_revenue, total_gross_revenue",
        },
        {
            "metric": "break_even_spend",
            "label": "Capacidade de gasto em mídia",
            "formula": "max(SUM(contribution_before_ads), 0)",
            "source_fields": "contribuição pré-Ads declarada",
        },
        {
            "metric": "spend_above_break_even",
            "label": "Gasto acima da capacidade",
            "formula": "max(SUM(current_spend) - break_even_spend, 0)",
            "source_fields": "current_spend, contribution_before_ads",
        },
    ]


def build_sku_detail(
    items: Iterable[OperationalAnalysis], sku: str, *, currency: str | None = None
) -> dict[str, Any] | None:
    all_items = list(items)
    normalized = sku.strip()
    selected = [item for item in all_items if (item.sku or "").strip() == normalized]
    if not selected:
        return None
    currencies = _distinct(item.currency_code for item in selected)
    if currency is not None:
        selected = [item for item in selected if item.currency_code == currency]
        if not selected:
            return None
    elif len(currencies) > 1:
        raise MixedCurrencyError(currencies)

    group = _aggregate(normalized, selected)
    context = _context(selected)
    bridge = _cost_bridge(selected)
    ads = _ads_breakdown(selected)
    return {
        "context": context,
        "sku": group["sku"],
        "identity": {
            "sku": group["sku"],
            "display_name": group["display_name"],
            "titles": group["titles"],
            "ad_titles": group["ad_titles"],
            "campaigns": group["campaigns"],
            "ad_ids": group["ad_ids"],
            "record_count": group["record_count"],
            "ad_count": group["ad_count"],
            "last_updated_at": group["last_updated_at"],
        },
        "metrics": group,
        "cost_bridge": bridge,
        "ads": ads,
        "decision": {
            "signal": group["signal"],
            "break_even_spend": group["break_even_spend"],
            "spend_above_break_even": group["spend_above_break_even"],
            "pre_ads_deficit": group["pre_ads_deficit"],
            "post_ads_gap_to_zero": group["post_ads_gap_to_zero"],
            "ads_revenue_share_percent": group["ads_revenue_share_percent"],
            "highlights": _decision_highlights(group, context),
        },
        "formulas": _formulas(),
        "quality": _quality([group], [], context, selected),
        "records": [
            {
                "analysis_id": item.id,
                "title": item.title,
                "ad_id": item.ad_id,
                "campaign_id": item.campaign_id,
                "campaign_name": item.campaign_name,
                "updated_at": item.updated_at.astimezone(timezone.utc).isoformat(),
                "data_origin": item.data_origin,
                "status": item.status.value,
            }
            for item in selected
        ],
    }
