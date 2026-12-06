"""Mascara campos financeiros sensíveis no payload, nunca no componente React."""

from __future__ import annotations

from typing import Any

MASKED = "••••••"

SENSITIVE_EXACT = {
    "cogs",
    "total_cogs",
    "cmv_unit",
    "cmv",
    "contribution_before_ads",
    "contribution_after_ads",
    "company_profit",
    "company_tax_amount",
    "operating_profit",
    "net_profit_with_ads",
    "profit_without_ads",
    "fixed_cost",
    "monthly_fixed_cost",
}
SENSITIVE_PARTS = ("cogs", "cmv", "cost_amount", "profit", "lucro", "contribution_after_ads", "contribution_before_ads")


def _is_sensitive_key(key: str) -> bool:
    lowered = key.lower()
    if lowered in SENSITIVE_EXACT:
        return True
    return any(part in lowered for part in SENSITIVE_PARTS)


def mask_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, str):
        return MASKED
    if isinstance(value, (int, float)):
        return MASKED
    return MASKED


def mask_payload(payload: Any) -> Any:
    if isinstance(payload, dict):
        return {
            key: (mask_value(value) if _is_sensitive_key(str(key)) else mask_payload(value))
            for key, value in payload.items()
        }
    if isinstance(payload, list):
        return [mask_payload(item) for item in payload]
    return payload
