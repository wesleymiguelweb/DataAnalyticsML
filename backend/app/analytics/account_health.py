"""Saude da conta (inspirado no Metrify): indicadores de cancelamento/devolucao
a partir dos pedidos publicados. Mediacao, atrasos e reclamacoes nao estao
disponiveis em planilhas e permanecem indisponiveis.
"""

from __future__ import annotations

import json
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

ZERO = Decimal("0")
QUANT = Decimal("0.01")

CANCELLED_STATUSES = frozenset({"cancelled", "canceled", "cancelado", "cancelada"})
RETURNED_STATUSES = frozenset({"returned", "refunded", "devolvido", "devolvida", "reembolsado", "reembolsada"})


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        parsed = json.loads(value)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(value, dict):
        return value
    return {}


def build_account_health(fact_rows: list[dict[str, Any]], *, workspace_id: str, profile_id: str) -> dict[str, Any]:
    if not fact_rows:
        return {
            "status": "unavailable",
            "coverage_status": "unavailable",
            "workspace_id": workspace_id,
            "profile_id": profile_id,
            "score": None,
            "label": "Indisponivel",
            "total_orders": 0,
            "cancelled_orders": 0,
            "returned_orders": 0,
            "recognized_orders": 0,
            "cancellation_rate_percent": None,
            "return_rate_percent": None,
            "unavailable_components": ["mediation", "shipping_delay", "complaints", "reputation", "sales"],
            "warnings": ["Nenhum pedido publicado para calcular a saude da conta."],
        }

    all_orders: set[str] = set()
    cancelled: set[str] = set()
    returned: set[str] = set()
    for fact in fact_rows:
        payload = _payload(fact)
        order_id = str(payload.get("order_id") or "").strip()
        if not order_id:
            continue
        all_orders.add(order_id)
        status = str(payload.get("order_status") or "").strip().lower()
        if status in CANCELLED_STATUSES:
            cancelled.add(order_id)
        elif status in RETURNED_STATUSES:
            returned.add(order_id)

    total = len(all_orders)
    cancelled_count = len(cancelled)
    returned_count = len(returned)
    recognized_count = total - cancelled_count - returned_count
    cancel_rate = (Decimal(cancelled_count) / Decimal(total) * Decimal("100")) if total else Decimal("0")
    return_rate = (Decimal(returned_count) / Decimal(total) * Decimal("100")) if total else Decimal("0")
    score = max(Decimal("0"), min(Decimal("100"), Decimal("100") - cancel_rate * Decimal("1.5") - return_rate * Decimal("2")))
    score_int = int(score.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    if score_int >= 80:
        label = "Saudavel"
    elif score_int >= 50:
        label = "Atencao"
    else:
        label = "Critico"

    return {
        "status": "complete_actual",
        "coverage_status": "partial_actual",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "score": str(score_int),
        "label": label,
        "total_orders": total,
        "cancelled_orders": cancelled_count,
        "returned_orders": returned_count,
        "recognized_orders": recognized_count,
        "cancellation_rate_percent": str(cancel_rate.quantize(QUANT, rounding=ROUND_HALF_UP)),
        "return_rate_percent": str(return_rate.quantize(QUANT, rounding=ROUND_HALF_UP)),
        "unavailable_components": ["mediation", "shipping_delay", "complaints", "reputation"],
        "warnings": [
            "Score baseado somente em cancelamentos e devolucoes publicados; mediacao, atrasos e reclamacoes nao estao disponiveis em planilhas.",
        ],
    }
