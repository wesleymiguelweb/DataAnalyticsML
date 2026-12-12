"""Bloco de contexto comum das leituras analíticas (item B4 do checklist).

Toda resposta GET de gestão/analytics declara **quando foi calculada** e **até quando os dados vão**,
mesmo quando o serviço não carimba nada. O carimbo é aditivo (`setdefault`): quem já declara mantém
o próprio valor; o resto é derivado dos campos de cobertura que o payload já traz — nunca inventado.
Sem fonte de derivação, `data_as_of`/`currency_code` ficam `null` explícitos (desconhecido ≠ zero).
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

_UNSET = object()


def _iso(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value


def _derive_data_as_of(payload: dict[str, Any]) -> Any:
    period = payload.get("period")
    if isinstance(period, dict):
        for key in ("to", "end", "period_end"):
            if period.get(key):
                return _iso(period[key])
    ads_coverage = payload.get("ads_coverage")
    if isinstance(ads_coverage, dict) and ads_coverage.get("to"):
        return _iso(ads_coverage["to"])
    coverage = payload.get("coverage")
    if isinstance(coverage, dict):
        for key in ("data_as_of", "to", "end"):
            if coverage.get(key):
                return _iso(coverage[key])
    days = payload.get("days")
    if isinstance(days, dict) and days.get("data_to"):
        return _iso(days["data_to"])
    if payload.get("as_of"):
        return _iso(payload["as_of"])
    weeks = payload.get("weeks")
    if isinstance(weeks, list) and weeks and isinstance(weeks[-1], dict):
        for key in ("to", "week_to", "end"):
            if weeks[-1].get(key):
                return _iso(weeks[-1][key])
    return None


def stamp_context(
    payload: dict[str, Any],
    *,
    data_as_of: Any = _UNSET,
    currency_code: Any = _UNSET,
) -> dict[str, Any]:
    """Completa o bloco de contexto (`calculated_at`, `data_as_of`, `currency_code`) sem sobrescrever o serviço."""
    if not isinstance(payload, dict):
        return payload
    payload.setdefault("calculated_at", datetime.now(UTC).isoformat())
    if data_as_of is _UNSET:
        if not payload.get("data_as_of"):
            payload["data_as_of"] = _derive_data_as_of(payload)
    else:
        payload["data_as_of"] = _iso(data_as_of)
    if currency_code is _UNSET:
        if not payload.get("currency_code"):
            payload["currency_code"] = payload.get("currency")
    else:
        payload["currency_code"] = currency_code
    return payload
