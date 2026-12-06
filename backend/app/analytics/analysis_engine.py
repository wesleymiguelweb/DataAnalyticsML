"""Motor unificado das quatro modalidades de análise.

Toda execução é determinística para os mesmos fatos, filtros, grão, moeda e
versões de catálogo. Nenhum cálculo financeiro é feito no React. Ausência de
insumo permanece ausente: estados `unavailable`/`insufficient_history` são
preferidos a zero inventado.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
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
        "result": result,
        "warnings": warnings,
    }
