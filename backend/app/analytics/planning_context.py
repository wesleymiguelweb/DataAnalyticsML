"""Ponte entre planejamento persistido e os motores analíticos.

Somente entradas aprovadas alteram fatos. Regimes, metas e guardrails são
avaliados no mesmo grão/moeda/período dos fatos, com status explícito.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Iterable

from backend.app.analytics.diagnostic_service import DiagnosticService
from backend.app.core.local_db import LocalStore
from backend.app.domain.analysis import OperationalAnalysis

METRIC_TO_COMPUTE = {
    "net_sales": "net_sales",
    "units_sold": "units_sold",
    "ads_spend": "ads_spend",
    "attributed_ads_revenue": "ads_attributed_revenue",
    "ads_attributed_revenue": "ads_attributed_revenue",
    "contribution_before_ads": "contribution_before_ads",
    "contribution_after_ads": "contribution_after_ads",
    "contribution_margin_after_ads": "contribution_margin_after_ads",
    "break_even_acos": "break_even_acos_percent",
    "acos": "acos",
    "tacos": "tacos",
    "roas": "roas",
    "ads_revenue_share_percent": "ads_revenue_share_percent",
}

MANUAL_FIELD_TO_ATTRIBUTE = {
    "sku_unit_cost": "cogs",
    "tax_rate": "tax_rate_percent",
    "seller_shipping_cost": "seller_shipping",
}


def _parse(row: dict[str, Any]) -> dict[str, Any]:
    import json
    value = row.get("payload")
    if isinstance(value, str):
        return json.loads(value)
    return dict(value or {})


@dataclass(frozen=True, slots=True)
class PlanningContext:
    targets: tuple[dict[str, Any], ...] = ()
    guardrails: tuple[dict[str, Any], ...] = ()
    manual_entries: tuple[dict[str, Any], ...] = ()

    def fingerprint_part(self) -> list[str]:
        return sorted(
            [str(item.get("target_id")) for item in self.targets]
            + [str(item.get("guardrail_id")) for item in self.guardrails]
            + [str(item.get("entry_id")) for item in self.manual_entries]
        )


def load_planning(
    store: LocalStore | None,
    *,
    workspace_id: str | None = None,
    profile_id: str | None = None,
) -> PlanningContext:
    if store is None:
        return PlanningContext()

    def fetch(table: str, columns: list[str], params: tuple) -> list[dict[str, Any]]:
        clause = " AND ".join(columns) if columns else ""
        return [_parse(row) for row in store.list_records(table, clause, params)]

    filters = []
    params: list[str] = []
    if workspace_id:
        filters.append("workspace_id = ?")
        params.append(workspace_id)
    if profile_id:
        filters.append("profile_id = ?")
        params.append(profile_id)
    targets = tuple(
        item for item in fetch("targets", filters, tuple(params))
        if item.get("status") == "active"
    )

    guardrails = tuple(
        item for item in fetch("guardrails", filters, tuple(params))
        if item.get("status") == "active"
    )

    entries = tuple(
        item for item in fetch("manual_entries", filters, tuple(params))
        if item.get("status") == "approved"
    )
    return PlanningContext(targets, guardrails, entries)


def apply_manual_entries(
    items: Iterable[OperationalAnalysis],
    entries: Iterable[dict[str, Any]],
    *,
    as_of: date | None,
) -> tuple[list[OperationalAnalysis], list[str]]:
    """Aplica apenas entradas aprovadas, vigentes e mapeadas a campo conhecido."""
    result: list[OperationalAnalysis] = []
    applied: list[str] = []
    for item in items:
        changes: dict[str, Any] = {}
        for entry in entries:
            field = str(entry.get("field_code", ""))
            attribute = MANUAL_FIELD_TO_ATTRIBUTE.get(field)
            if attribute is None:
                continue
            if str(entry.get("entity_type", "")).lower() != "sku":
                continue
            if str(entry.get("entity_id", "")).strip() != str(item.sku or "").strip():
                continue
            valid_from: date | None = None
            if isinstance(entry.get("valid_from"), str):
                valid_from = date.fromisoformat(entry["valid_from"])
            if as_of is not None and valid_from is not None and valid_from > as_of:
                continue
            value = entry.get("value")
            if value is None:
                continue
            changes[attribute] = Decimal(str(value))
        if changes:
            adjusted = DiagnosticService.calculate_analysis_metrics(
                __import__("dataclasses").replace(item, **changes)
            )
            result.append(adjusted)
            applied.append(f"{item.sku}:{','.join(sorted(changes))}")
        else:
            result.append(item)
    return result, applied


def evaluate_targets(
    totals: dict[str, Decimal | None],
    targets: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for target in targets:
        metric_id = str(target.get("metric_id", ""))
        key = METRIC_TO_COMPUTE.get(metric_id)
        actual = totals.get(key) if key else None
        raw = target.get("target_value")
        target_value = Decimal(str(raw)) if raw is not None else None
        attainment = None
        if actual is not None and target_value not in (None, ZERO):
            attainment = (actual / target_value * Decimal("100")).quantize(Decimal("0.01"))
        if actual is None or target_value is None:
            status = "unavailable"
        elif attainment is None:
            status = "unavailable"
        elif attainment >= Decimal("100"):
            status = "achieved"
        elif attainment >= Decimal("80"):
            status = "on_track"
        else:
            status = "below"
        results.append({
            "target_id": target.get("target_id"),
            "metric_id": metric_id,
            "grain": target.get("grain"),
            "target_value": str(target_value) if target_value is not None else None,
            "actual_value": str(actual) if actual is not None else None,
            "attainment_percent": str(attainment) if attainment is not None else None,
            "status": status,
        })
    return results


ZERO = Decimal("0")


def evaluate_guardrails(
    totals: dict[str, Decimal | None],
    guardrails: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for rule in guardrails:
        metric_id = str(rule.get("metric_id", ""))
        key = METRIC_TO_COMPUTE.get(metric_id)
        actual = totals.get(key) if key else None
        minimum = Decimal(str(rule["min_value"])) if rule.get("min_value") is not None else None
        maximum = Decimal(str(rule["max_value"])) if rule.get("max_value") is not None else None
        if actual is None or (minimum is None and maximum is None):
            status = "unavailable"
        elif (minimum is not None and actual < minimum) or (maximum is not None and actual > maximum):
            status = "violated"
        else:
            status = "within"
        results.append({
            "guardrail_id": rule.get("guardrail_id"),
            "metric_id": metric_id,
            "observed_value": str(actual) if actual is not None else None,
            "min_value": str(minimum) if minimum is not None else None,
            "max_value": str(maximum) if maximum is not None else None,
            "status": status,
        })
    return results
