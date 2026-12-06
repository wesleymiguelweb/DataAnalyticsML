"""Motor unificado das quatro modalidades de análise.

Toda execução é determinística para os mesmos fatos, filtros, grão, moeda e
versões de catálogo. Nenhum cálculo financeiro é feito no React. Ausência de
insumo permanece ausente: estados `unavailable`/`insufficient_history` são
preferidos a zero inventado.
"""

from __future__ import annotations

import hashlib
import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable, Literal

import yaml

from backend.app.analytics.planning_context import (
    PlanningContext,
    apply_manual_entries,
    evaluate_guardrails,
    evaluate_targets,
)
from backend.app.analytics.sku_portfolio import MixedCurrencyError, metric_catalog_version
from backend.app.analytics.visuals import (
    METRIC_LABELS,
    build_profile,
    build_ranking_visual,
    build_visuals,
)
from backend.app.domain.analysis import OperationalAnalysis

ZERO = Decimal("0")
MONEY_QUANT = Decimal("0.01")
PERCENT_QUANT = Decimal("0.01")
RATIO_QUANT = Decimal("0.01")
CATALOG_PATH = Path(__file__).resolve().parents[3] / "metrics" / "analysis_catalog.yml"

AnalysisType = Literal["descriptive", "exploratory", "diagnostic", "predictive"]
Grain = Literal["account", "sku", "campaign", "ad"]


class UnknownTemplateError(ValueError):
    def __init__(self, template_id: str, allowed: list[str]) -> None:
        self.template_id = template_id
        self.allowed = allowed
        super().__init__(f"Template desconhecido: {template_id}")


class UnknownDimensionError(ValueError):
    def __init__(self, dimension: str, allowed: list[str]) -> None:
        self.dimension = dimension
        self.allowed = allowed
        super().__init__(f"Dimensão desconhecida: {dimension}")


class UnknownMetricError(ValueError):
    def __init__(self, metric_id: str, allowed: list[str]) -> None:
        self.metric_id = metric_id
        self.allowed = allowed
        super().__init__(f"Métrica desconhecida: {metric_id}")


@lru_cache(maxsize=1)
def analysis_catalog() -> dict[str, Any]:
    try:
        payload = yaml.safe_load(CATALOG_PATH.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return {}
    return payload if isinstance(payload, dict) else {}


@lru_cache(maxsize=1)
def template_registry() -> dict[str, dict[str, Any]]:
    templates = analysis_catalog().get("templates", {})
    return templates if isinstance(templates, dict) else {}


def available_templates() -> list[dict[str, str]]:
    return [
        {
            "template_id": key,
            "analysis_type": str(value.get("analysis_type", "")),
            "label_pt": str(value.get("label_pt", key)),
        }
        for key, value in sorted(template_registry().items())
    ]


def _distinct(values: Iterable[str | None]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        text = (value or "").strip()
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


def _source_id(item: OperationalAnalysis) -> str:
    return getattr(item, "data_source_id", None) or item.data_origin


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP))


def _ratio(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(RATIO_QUANT, rounding=ROUND_HALF_UP))


def _sum(items: list[OperationalAnalysis], field: str) -> Decimal:
    return sum((getattr(item, field) for item in items), ZERO)


def _ratio_of_sums(numerator: Decimal, denominator: Decimal, multiplier: Decimal = ZERO) -> Decimal | None:
    if denominator == ZERO:
        return None
    return (numerator / denominator) * multiplier if multiplier else numerator / denominator


def _compute(items: list[OperationalAnalysis]) -> dict[str, Decimal | None]:
    net = _sum(items, "total_net_revenue")
    gross = _sum(items, "total_gross_revenue")
    spend = _sum(items, "current_spend")
    ads_revenue = _sum(items, "current_revenue")
    before = _sum(items, "contribution_before_ads")
    after = _sum(items, "contribution_after_ads")
    return {
        "net_sales": net,
        "units_sold": Decimal(_sum(items, "total_units_sold")),
        "ads_spend": spend,
        "ads_attributed_revenue": ads_revenue,
        "attributed_ads_revenue": ads_revenue,
        "contribution_before_ads": before,
        "contribution_after_ads": after,
        "contribution_margin_after_ads": _ratio_of_sums(after, net, Decimal("100")),
        "acos": _ratio_of_sums(spend, ads_revenue, Decimal("100")),
        "tacos": _ratio_of_sums(spend, net, Decimal("100")),
        "roas": _ratio_of_sums(ads_revenue, spend),
        "ads_revenue_share_percent": _ratio_of_sums(ads_revenue, gross, Decimal("100")),
    }


METRIC_UNITS: dict[str, str] = {
    "net_sales": "currency",
    "units_sold": "count",
    "ads_spend": "currency",
    "ads_attributed_revenue": "currency",
    "attributed_ads_revenue": "currency",
    "contribution_before_ads": "currency",
    "contribution_after_ads": "currency",
    "contribution_margin_after_ads": "percent",
    "acos": "percent",
    "tacos": "percent",
    "roas": "multiple",
    "ads_revenue_share_percent": "percent",
    "inventory_coverage_days": "days",
}


def _serialize_metric(metric_id: str, value: Decimal | None) -> str | None:
    if value is None:
        return None
    unit = METRIC_UNITS.get(metric_id, "ratio")
    if unit == "currency":
        return _money(value)
    if unit == "percent":
        return _percent(value)
    if unit == "multiple":
        return _ratio(value)
    return str(value)


def _metric_value(
    metric_id: str,
    value: Decimal | None,
    *,
    grain: str,
    origins: list[str],
    data_as_of: str | None,
    calculated_at: str,
    warnings: list[str],
) -> dict[str, Any]:
    status = "partial_actual" if value is not None else "unavailable"
    return {
        "metric_id": metric_id,
        "value": _serialize_metric(metric_id, value),
        "unit": METRIC_UNITS.get(metric_id, "ratio"),
        "status": status,
        "formula_version": metric_catalog_version(),
        "grain": grain,
        "value_origins": origins,
        "freshness_status": "fresh" if data_as_of else "unknown",
        "data_as_of": data_as_of,
        "calculated_at": calculated_at,
        "coverage": {
            "is_complete": value is not None,
            "missing_components": [] if value is not None else [metric_id],
            "notes": warnings,
        },
        "lineage": {
            "source_fact_ids": [],
            "transform_ids": ["analysis_engine"],
            "source_ids": [],
            "import_batch_ids": [],
            "manual_entry_ids": [],
            "allocation_method": None,
            "is_estimated": False,
        },
        "warnings": warnings,
    }


def _group_rows(items: list[OperationalAnalysis], grain: str) -> list[dict[str, Any]]:
    groups: dict[str, list[OperationalAnalysis]] = {}
    for item in items:
        if grain == "sku":
            key = (item.sku or "").strip() or "unassigned"
        elif grain == "campaign":
            key = (item.campaign_id or "").strip() or "unassigned"
        elif grain == "ad":
            key = (item.ad_id or "").strip() or "unassigned"
        else:
            key = "account"
        groups.setdefault(key, []).append(item)

    rows: list[dict[str, Any]] = []
    for key, group in sorted(groups.items()):
        values = _compute(group)
        rows.append({"entity_id": key, **{k: _serialize_metric(k, v) for k, v in values.items()}})
    return rows


def _to_decimal(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def _period_bounds(items: list[OperationalAnalysis]) -> tuple[date | None, date | None]:
    starts = [item.period_start for item in items if item.period_start]
    ends = [item.period_end for item in items if item.period_end]
    return (min(starts) if starts else None, max(ends) if ends else None)


def _previous_period(start: date, end: date) -> tuple[date, date]:
    """Período anterior comparável, preservando meses fechados.

    Se o recorte é um ou mais meses inteiros, compara com o mesmo número de
    meses imediatamente anteriores. Caso contrário, usa a mesma quantidade de
    dias. Nunca inventa dias dentro de um total mensal.
    """
    if start.day == 1 and (end + timedelta(days=1)).day == 1:
        months = (end.year - start.year) * 12 + (end.month - start.month) + 1
        previous_end = start - timedelta(days=1)
        month_index = previous_end.year * 12 + (previous_end.month - 1) - (months - 1)
        previous_start = date(month_index // 12, month_index % 12 + 1, 1)
        return previous_start, previous_end
    span_days = (end - start).days + 1
    previous_end = start - timedelta(days=1)
    return previous_end - timedelta(days=span_days - 1), previous_end


def _select_period(
    items: list[OperationalAnalysis],
    start: date | None,
    end: date | None,
) -> tuple[list[OperationalAnalysis], int]:
    """Mantém apenas fatos cujo período está inteiro dentro do recorte.

    Um total de período não é rateado nem cortado: se o fato cobre um intervalo
    maior que o solicitado, ele fica fora e a cobertura é sinalizada.
    """
    if start is None and end is None:
        return list(items), 0
    kept: list[OperationalAnalysis] = []
    skipped = 0
    for item in items:
        if item.period_start is None or item.period_end is None:
            skipped += 1
            continue
        # Fora do recorte por completo: excluído normalmente, sem penalizar a
        # cobertura do período solicitado.
        if start is not None and item.period_end < start:
            continue
        if end is not None and item.period_start > end:
            continue
        # Sobreposto, mas não contido: não pode ser rateado nem cortado.
        if (start is not None and item.period_start < start) or (
            end is not None and item.period_end > end
        ):
            skipped += 1
            continue
        kept.append(item)
    return kept, skipped


def _attribute_filter(
    items: list[OperationalAnalysis],
    filters: dict[str, Any],
) -> tuple[list[OperationalAnalysis], dict[str, Any], list[str]]:
    selected = list(items)
    applied: dict[str, Any] = {}
    for key in ("sku", "campaign_id", "ad_id", "profile_id"):
        value = filters.get(key)
        if value:
            selected = [item for item in selected if getattr(item, key, None) == value]
            applied[key] = value
    ignored = sorted(set(filters) - set(applied))
    return selected, applied, ignored


ADDITIVE_METRICS: frozenset[str] = frozenset({
    "net_sales",
    "units_sold",
    "ads_spend",
    "ads_attributed_revenue",
    "attributed_ads_revenue",
    "contribution_before_ads",
    "contribution_after_ads",
})
QUICK_METRICS: tuple[str, ...] = tuple(
    metric_id for metric_id in _compute([]).keys() if metric_id != "ads_attributed_revenue"
)
QUICK_DIMENSIONS: tuple[str, ...] = ("account", "sku", "campaign", "ad")
QUICK_CHART_LIMIT = 12


def run_quick_analysis(
    items: Iterable[OperationalAnalysis],
    *,
    dimension: str,
    metric_id: str,
    currency: str | None = None,
    filters: dict[str, Any] | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    top_n: int = 10,
    timezone_name: str = "America/Sao_Paulo",
) -> dict[str, Any]:
    """Ranking 80/20 por dimensão e métrica allowlisted.

    Não aceita SQL, nome de tabela nem expressão. A dimensão e a métrica vêm de
    listas fechadas; o recorte é aplicado a fatos já normalizados. Métricas de
    razão não recebem participação nem concentração: o total do recorte é a razão
    entre somas, não a média das razões.
    """
    if dimension not in QUICK_DIMENSIONS:
        raise UnknownDimensionError(dimension, list(QUICK_DIMENSIONS))
    if metric_id not in QUICK_METRICS:
        raise UnknownMetricError(metric_id, list(QUICK_METRICS))

    top_n = max(1, min(int(top_n), 50))
    filters = filters or {}
    selected = list(items)
    registered_records = len(selected)
    currencies = _distinct(item.currency_code for item in selected)
    if currency is not None:
        selected = [item for item in selected if item.currency_code == currency]
    elif len(currencies) > 1:
        raise MixedCurrencyError(currencies)

    selected, applied, ignored = _attribute_filter(selected, filters)
    warnings: list[str] = []
    if ignored:
        warnings.append("Filtros não allowlisted ignorados: " + ", ".join(ignored))

    current_start, current_end = _period_bounds(selected)
    if date_from is not None:
        current_start = date_from
    if date_to is not None:
        current_end = date_to
    scoped, skipped = _select_period(selected, current_start, current_end)
    if skipped:
        warnings.append(
            f"{skipped} registro(s) sem período declarado ou com período maior que o recorte "
            "foram excluídos; um total de período não é rateado."
        )

    metric_kind = "additive" if metric_id in ADDITIVE_METRICS else "ratio"
    unit = METRIC_UNITS.get(metric_id, "ratio")
    metric_label = METRIC_LABELS.get(metric_id, metric_id)
    totals = _compute(scoped) if scoped else {}
    total_value = totals.get(metric_id)
    rows = _group_rows(scoped, dimension)

    pairs: list[tuple[str, Decimal]] = []
    for row in rows:
        value = _to_decimal(row.get(metric_id))
        if value is not None:
            pairs.append((str(row.get("entity_id") or "sem identificação"), value))
    pairs.sort(key=lambda item: item[1], reverse=True)

    positive_total = (
        sum((value for _, value in pairs if value > ZERO), ZERO)
        if metric_kind == "additive"
        else None
    )
    positive_entities = sum(1 for _, value in pairs if value > ZERO) if metric_kind == "additive" else 0
    cumulative = ZERO
    entities_for_80: int | None = None
    ranked: list[dict[str, Any]] = []
    for index, (entity_id, value) in enumerate(pairs, start=1):
        share: Decimal | None = None
        cumulative_share: Decimal | None = None
        if metric_kind == "additive" and positive_total and positive_total > ZERO and value > ZERO:
            share = value / positive_total * Decimal("100")
            cumulative += share
            cumulative_share = cumulative
            if entities_for_80 is None and cumulative >= Decimal("80"):
                entities_for_80 = index
        ranked.append(
            {
                "rank": index,
                "entity_id": entity_id,
                "value": _serialize_metric(metric_id, value),
                "share_percent": _percent(share),
                "cumulative_percent": _percent(cumulative_share),
            }
        )

    top_rows = ranked[:top_n]
    other_rows = ranked[top_n:]
    other_value = (
        sum((value for _, value in pairs[top_n:]), ZERO)
        if metric_kind == "additive"
        else None
    )
    top_n_share = (
        sum((value for _, value in pairs[:top_n] if value > ZERO), ZERO)
        / positive_total
        * Decimal("100")
        if positive_total and positive_total > ZERO
        else None
    )
    concentration_share = (
        Decimal(entities_for_80 or positive_entities)
        / Decimal(positive_entities)
        * Decimal("100")
        if positive_entities
        else None
    )

    previous: dict[str, Any] = {
        "status": "unavailable",
        "reason": "Período atual sem datas declaradas para comparar.",
        "period": {"from": None, "to": None},
        "value": None,
        "delta": None,
        "delta_percent": None,
    }
    if current_start is not None and current_end is not None:
        previous_start, previous_end = _previous_period(current_start, current_end)
        previous_scope, _ = _select_period(selected, previous_start, previous_end)
        previous_value = _compute(previous_scope).get(metric_id) if previous_scope else None
        if previous_scope and previous_value is not None:
            delta = total_value - previous_value if total_value is not None else None
            delta_percent = (
                delta / abs(previous_value) * Decimal("100")
                if delta is not None and previous_value != ZERO
                else None
            )
            previous = {
                "status": "ok",
                "reason": None,
                "period": {"from": previous_start.isoformat(), "to": previous_end.isoformat()},
                "value": _serialize_metric(metric_id, previous_value),
                "delta": _serialize_metric(metric_id, delta),
                "delta_percent": _percent(delta_percent),
            }
        else:
            previous = {
                "status": "unavailable",
                "reason": "Sem fatos no período anterior comparável.",
                "period": {"from": previous_start.isoformat(), "to": previous_end.isoformat()},
                "value": None,
                "delta": None,
                "delta_percent": None,
            }

    year_to_date: dict[str, Any] = {
        "status": "unavailable",
        "reason": "Período final não declarado.",
        "year": current_end.year if current_end else None,
        "period": {"from": None, "to": None},
        "value": None,
        "periods_covered": 0,
    }
    if current_end is not None:
        year_start = date(current_end.year, 1, 1)
        ytd_scope, _ = _select_period(selected, year_start, current_end)
        ytd_value = _compute(ytd_scope).get(metric_id) if ytd_scope else None
        periods = {
            (item.period_start.year, item.period_start.month)
            for item in ytd_scope
            if item.period_start is not None
        }
        year_to_date = {
            "status": (
                "ok"
                if ytd_value is not None and len(periods) >= 2
                else "partial_year"
                if ytd_value is not None
                else "unavailable"
            ),
            "reason": (
                None
                if ytd_value is not None and len(periods) >= 2
                else "Acumulado do ano com menos de dois períodos declarados; leitura parcial."
                if ytd_value is not None
                else "Sem valor para a métrica no acumulado do ano."
            ),
            "year": current_end.year,
            "period": {"from": year_start.isoformat(), "to": current_end.isoformat()},
            "value": _serialize_metric(metric_id, ytd_value),
            "periods_covered": len(periods),
        }

    updated = [item.updated_at for item in scoped]
    data_as_of = max(updated).astimezone(timezone.utc).isoformat() if updated else None
    calculated_at = datetime.now(timezone.utc).isoformat()
    origins = _distinct(item.data_origin for item in scoped)
    value_origins = [
        {"demo_seed": "estimated", "manual_entry": "manual", "imported": "imported", "marketplace_api": "api"}.get(
            origin, "derived"
        )
        for origin in origins
    ] or ["derived"]

    if not pairs:
        warnings.append("Nenhuma entidade tem valor para a métrica no recorte.")
    if metric_kind == "ratio":
        warnings.append(
            "Métrica de razão: participação e concentração não se aplicam; "
            "o total do recorte é a razão entre somas."
        )
    if metric_kind == "additive" and any(value < ZERO for _, value in pairs):
        warnings.append(
            "Entidades com valor negativo não entram na participação; "
            "o total do recorte inclui o efeito delas."
        )
    period_declared = any(item.period_start and item.period_end for item in scoped)
    if not period_declared:
        warnings.append("Período não declarado; valores não representam um mês conciliado.")
    if any(item.data_origin == "demo_seed" for item in scoped):
        warnings.append("Registros demonstrativos em memória; não são dados confirmados pela API.")

    fingerprint_input = {
        "recipe": "quick_dimension_ranking",
        "dimension": dimension,
        "metric_id": metric_id,
        "currency": currency or (currencies[0] if len(currencies) == 1 else None),
        "filters": applied,
        "period": {
            "from": current_start.isoformat() if current_start else None,
            "to": current_end.isoformat() if current_end else None,
        },
        "timezone": timezone_name,
        "records": sorted(
            f"{item.id}:{_source_id(item)}:{item.updated_at.isoformat()}" for item in scoped
        ),
        "metric_catalog_version": metric_catalog_version(),
        "analysis_catalog_version": str(analysis_catalog().get("catalog_version", "unknown")),
    }
    fingerprint = hashlib.sha256(
        json.dumps(fingerprint_input, sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()
    run_id = f"quick-{fingerprint[:16]}"

    visual = build_ranking_visual(rows, metric_id, limit=min(top_n, QUICK_CHART_LIMIT))
    status = (
        "unavailable"
        if not pairs
        else "partial"
        if (skipped or ignored or (scoped and not period_declared))
        else "ok"
    )

    metrics = [
        _metric_value(
            metric_id,
            total_value,
            grain=dimension,
            origins=value_origins,
            data_as_of=data_as_of,
            calculated_at=calculated_at,
            warnings=warnings,
        )
    ]

    return {
        "analysis_id": run_id,
        "analysis_type": "descriptive",
        "template_id": "quick_dimension_ranking",
        "label_pt": f"{metric_label.capitalize()} por {dimension}",
        "query_fingerprint": fingerprint,
        "metric_catalog_version": metric_catalog_version(),
        "analysis_catalog_version": str(analysis_catalog().get("catalog_version", "unknown")),
        "workspace_ids": _distinct(item.workspace_id for item in scoped),
        "profile_ids": _distinct(item.profile_id for item in scoped),
        "source_ids": _distinct(_source_id(item) for item in scoped),
        "period": {
            "from": current_start.isoformat() if current_start else None,
            "to": current_end.isoformat() if current_end else None,
        },
        "timezone": timezone_name,
        "currency_code": currency or (currencies[0] if len(currencies) == 1 else None),
        "grain": dimension,
        "filters_applied": applied,
        "data_as_of": data_as_of,
        "calculated_at": calculated_at,
        "status": status,
        "coverage": {
            "records_analyzed": len(scoped),
            "records_available": registered_records,
            "records_in_scope": len(scoped) + skipped,
            "records_excluded_by_period": skipped,
            "is_complete": skipped == 0 and bool(scoped),
        },
        "quality": {
            "origin": origins,
            "missing_period": all(not item.period_start for item in scoped),
        },
        "lineage": {
            "transform_ids": ["analysis_engine", "quick_dimension_ranking"],
            "source_ids": _distinct(_source_id(item) for item in scoped),
        },
        "methodology": {
            "dimension": dimension,
            "metric_id": metric_id,
            "metric_kind": metric_kind,
            "period_containment": "facts must be fully inside the requested range",
            "ratio_rule": "ratio of sums, never average of ratios",
            "share_denominator": "sum of positive values" if metric_kind == "additive" else "not applicable",
            "top_n": top_n,
        },
        "metrics": metrics,
        "rows": top_rows,
        "summary": {
            "dimension": dimension,
            "metric_id": metric_id,
            "metric_label": metric_label,
            "metric_kind": metric_kind,
            "unit": unit,
            "entity_count": len(pairs),
            "rows_shown": len(top_rows),
            "total": _serialize_metric(metric_id, total_value),
            "positive_total": _serialize_metric(metric_id, positive_total),
            "top_n_share_percent": _percent(top_n_share),
            "entities_for_80_percent": entities_for_80,
            "concentration_share_percent": _percent(concentration_share),
            "other_count": len(other_rows),
            "other_value": _serialize_metric(metric_id, other_value),
        },
        "comparison": previous,
        "year_to_date": year_to_date,
        "visual": visual,
        "warnings": warnings,
    }


def _descriptive(rows: list[dict[str, Any]]) -> dict[str, Any]:
    return {"kpis": rows[0] if len(rows) == 1 else None, "rankings": rows, "time_series": None}


def _exploratory(rows: list[dict[str, Any]]) -> dict[str, Any]:
    points = []
    for row in rows:
        margin = row.get("contribution_margin_after_ads")
        share = row.get("ads_revenue_share_percent")
        if margin is not None and share is not None:
            points.append({"entity_id": row["entity_id"], "x_ads_share": share, "y_margin": margin})
    return {
        "scatter": points,
        "distribution": sorted(
            [{"entity_id": r["entity_id"], "value": r["contribution_after_ads"]} for r in rows],
            key=lambda item: Decimal(item["value"] or "0"),
        ),
        "interpretation": "Associação observacional; não implica causalidade.",
    }


def _diagnostic(rows: list[dict[str, Any]], totals: dict[str, Decimal | None]) -> dict[str, Any]:
    baseline = totals.get("contribution_after_ads")
    contributions = []
    for row in rows:
        current = Decimal(row["contribution_after_ads"] or "0")
        delta = current - (baseline or ZERO)
        contributions.append(
            {
                "entity_id": row["entity_id"],
                "contribution_delta": _money(delta),
                "components": {
                    "ads_spend": row["ads_spend"],
                    "contribution_before_ads": row["contribution_before_ads"],
                    "contribution_after_ads": row["contribution_after_ads"],
                },
            }
        )
    return {
        "bridge": contributions,
        "interpretation": "Diferenças observacionais contra o total do recorte; não é prova de causalidade.",
    }


def _predictive(forecast_result: dict[str, Any] | None) -> dict[str, Any]:
    if forecast_result is None:
        return {
            "status": "insufficient_history",
            "forecast": None,
            "reason": (
                "Necessária série temporal diária com validação walk-forward antes "
                "de prever. Use a tela Previsão para gerar a série."
            ),
            "history": [],
            "backtest": [],
            "model": None,
        }
    return {
        "status": str(forecast_result.get("status") or "insufficient_history"),
        "reason": forecast_result.get("reason"),
        "metric_id": forecast_result.get("metric_id"),
        "unit": forecast_result.get("unit"),
        "currency_code": forecast_result.get("currency_code"),
        "period": forecast_result.get("period"),
        "coverage": forecast_result.get("coverage"),
        "forecast": forecast_result.get("forecast") or [],
        "history": forecast_result.get("history") or [],
        "backtest": forecast_result.get("backtest") or [],
        "model": forecast_result.get("model"),
        "skill": forecast_result.get("skill"),
        "beats_naive": forecast_result.get("beats_naive", False),
        "interval_level": forecast_result.get("interval_level"),
        "assumptions": forecast_result.get("assumptions") or [],
        "fingerprint": forecast_result.get("fingerprint"),
    }


def run_analysis(
    items: Iterable[OperationalAnalysis],
    *,
    template_id: str,
    grain: Grain = "sku",
    currency: str | None = None,
    filters: dict[str, Any] | None = None,
    timezone_name: str = "America/Sao_Paulo",
    planning: PlanningContext | None = None,
    forecast_result: dict[str, Any] | None = None,
) -> dict[str, Any]:
    templates = template_registry()
    if template_id not in templates:
        raise UnknownTemplateError(template_id, sorted(templates))

    selected = list(items)
    filters = filters or {}
    currencies = _distinct(item.currency_code for item in selected)
    if currency is not None:
        selected = [item for item in selected if item.currency_code == currency]
    elif len(currencies) > 1:
        raise MixedCurrencyError(currencies)

    applied: dict[str, Any] = {}
    for key in ("sku", "campaign_id", "ad_id", "profile_id"):
        value = filters.get(key)
        if value:
            selected = [item for item in selected if getattr(item, key, None) == value]
            applied[key] = value
    warnings: list[str] = []
    ignored = sorted(set(filters) - set(applied))
    if ignored:
        warnings.append("Filtros não allowlisted ignorados: " + ", ".join(ignored))

    planning = planning or PlanningContext()
    as_of = min((item.period_start for item in selected if item.period_start), default=None)
    selected, manual_applied = apply_manual_entries(
        selected, planning.manual_entries, as_of=as_of
    )

    template = templates[template_id]
    analysis_type = str(template.get("analysis_type", "descriptive"))
    if analysis_type not in {"descriptive", "exploratory", "diagnostic", "predictive"}:
        raise UnknownTemplateError(template_id, sorted(templates))

    updated = [item.updated_at for item in selected]
    data_as_of = max(updated).astimezone(timezone.utc).isoformat() if updated else None
    calculated_at = datetime.now(timezone.utc).isoformat()
    origins = _distinct(item.data_origin for item in selected)
    value_origins = [
        {"demo_seed": "estimated", "manual_entry": "manual", "imported": "imported", "marketplace_api": "api"}.get(
            origin, "derived"
        )
        for origin in origins
    ] or ["derived"]

    totals = _compute(selected)
    rows = _group_rows(selected, grain)
    metric_ids = template.get("metric_ids", []) or []
    metrics = [
        _metric_value(
            str(metric_id),
            totals.get(str(metric_id)),
            grain=grain,
            origins=value_origins,
            data_as_of=data_as_of,
            calculated_at=calculated_at,
            warnings=warnings,
        )
        for metric_id in metric_ids
    ]

    if analysis_type == "descriptive":
        result = _descriptive(rows)
    elif analysis_type == "exploratory":
        result = _exploratory(rows)
        warnings.append("Exploratória: associação não é causalidade.")
    elif analysis_type == "diagnostic":
        result = _diagnostic(rows, totals)
        warnings.append("Diagnóstico: sem desenho causal, fatores são contribuições observacionais.")
    else:
        result = _predictive(forecast_result)
        if result["status"] != "ok":
            warnings.append(
                "insufficient_history: "
                + str(result.get("reason") or "sem série temporal validada.")
            )
        else:
            warnings.append(
                "Previsão: cenário estatístico com validação walk-forward; "
                "não é garantia de resultado futuro."
            )

    if not any(item.period_start and item.period_end for item in selected):
        warnings.append("Período não declarado; valores não representam um mês conciliado.")
    if any(item.data_origin == "demo_seed" for item in selected):
        warnings.append("Registros demonstrativos em memória; não são dados confirmados pela API.")
    if manual_applied:
        warnings.append("Entradas manuais aprovadas aplicadas aos fatos: " + ", ".join(manual_applied))

    fingerprint_input = {
        "template_id": template_id,
        "analysis_type": analysis_type,
        "grain": grain,
        "currency": currency or (currencies[0] if len(currencies) == 1 else None),
        "filters": applied,
        "timezone": timezone_name,
        "records": sorted(
            f"{item.id}:{_source_id(item)}:{item.updated_at.isoformat()}" for item in selected
        ),
        "metric_catalog_version": metric_catalog_version(),
        "analysis_catalog_version": str(analysis_catalog().get("catalog_version", "unknown")),
        "planning_ids": planning.fingerprint_part(),
    }
    fingerprint = hashlib.sha256(
        json.dumps(fingerprint_input, sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()

    run_id = f"run-{fingerprint[:16]}"
    available = [m for m in metrics if m["value"] is not None]
    status = "ok" if metrics and len(available) == len(metrics) else ("partial" if available else "unavailable")
    visuals, visual_warnings = build_visuals(
        selected,
        rows,
        template_id=template_id,
        analysis_type=analysis_type,
        grain=grain,
    )
    warnings.extend(visual_warnings)
    profile = build_profile(rows, grain=grain) if rows else {
        "entity_grain": grain,
        "entity_count": 0,
        "metrics": [],
    }

    return {
        "analysis_id": run_id,
        "analysis_type": analysis_type,
        "template_id": template_id,
        "label_pt": template.get("label_pt", template_id),
        "query_fingerprint": fingerprint,
        "metric_catalog_version": metric_catalog_version(),
        "analysis_catalog_version": str(analysis_catalog().get("catalog_version", "unknown")),
        "workspace_ids": _distinct(item.workspace_id for item in selected),
        "profile_ids": _distinct(item.profile_id for item in selected),
        "source_ids": _distinct(_source_id(item) for item in selected),
        "period": {
            "from": (min(item.period_start for item in selected if item.period_start)).isoformat()
            if any(item.period_start for item in selected)
            else None,
            "to": (max(item.period_end for item in selected if item.period_end)).isoformat()
            if any(item.period_end for item in selected)
            else None,
        },
        "timezone": timezone_name,
        "currency_code": currency or (currencies[0] if len(currencies) == 1 else None),
        "grain": grain,
        "filters_applied": applied,
        "data_as_of": data_as_of,
        "calculated_at": calculated_at,
        "status": status,
        "coverage": {
            "records_analyzed": len(selected),
            "records_available": len(items),
            "is_complete": len(selected) == len(items),
        },
        "quality": {"origin": origins, "missing_period": all(not item.period_start for item in selected)},
        "lineage": {"transform_ids": ["analysis_engine"], "source_ids": _distinct(_source_id(item) for item in selected)},
        "methodology": {"template_id": template_id, "metric_ids": [str(m) for m in metric_ids]},
        "planning": {
            "targets": evaluate_targets(totals, planning.targets),
            "guardrails": evaluate_guardrails(totals, planning.guardrails),
            "manual_entries_applied": manual_applied,
        },
        "metrics": metrics,
        "rows": rows,
        "profile": profile,
        "visuals": visuals,
        "result": result,
        "warnings": warnings,
    }
