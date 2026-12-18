"""Saude da conta (inspirado no Metrify): indicadores de cancelamento/devolucao
a partir dos pedidos publicados. Mediacao, atrasos e reclamacoes nao estao
disponiveis em planilhas e permanecem indisponiveis.

O status de cada item segue a DRE por pedido (`order_dre._classify_status`) e o pedido recebe um unico
status, com prioridade fixa (cancelado > devolvido > reconhecido): cancelados + devolvidos + reconhecidos =
pedidos, sem contar duas vezes o pedido que tem um item cancelado e outro devolvido.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.order_dre import _as_decimal, _classify_status

ZERO = Decimal("0")
QUANT = Decimal("0.01")


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        parsed = json.loads(value)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(value, dict):
        return value
    return {}


def _order_day(fact: dict[str, Any], payload: dict[str, Any]) -> str | None:
    text = str(payload.get("order_date") or fact.get("fact_date") or "")[:10]
    return text if len(text) == 10 else None


def monthly_status_counts(lines: Iterable[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Pedidos cancelados e devolvidos por mês da venda, na planilha de vendas, com a regra desta tela.

    Aceita itens de pedido achatados (``LocalStore.list_order_lines``) ou fatos com ``payload``. O pedido entra no
    mês da primeira data de venda dele e recebe um status só (cancelado > devolvido > reconhecido). Os valores são
    a soma dos itens cancelados/devolvidos — o que a DRE por pedido deixa fora da receita reconhecida.
    """
    orders: dict[str, dict[str, Any]] = {}
    for line in lines:
        payload = _payload(line) if "payload" in line else line
        order_id = str(payload.get("order_id") or "").strip()
        day = _order_day(line, payload)
        if not order_id or day is None:
            continue
        entry = orders.setdefault(
            order_id, {"month": day[:7], "kinds": set(), "cancelled_value": ZERO, "returned_value": ZERO},
        )
        entry["month"] = min(entry["month"], day[:7])
        kind = _classify_status(payload.get("order_status"))
        entry["kinds"].add(kind)
        amount = _as_decimal(payload.get("line_amount"))
        if amount is not None and kind in ("cancelled", "returned"):
            entry[f"{kind}_value"] += amount
    months: dict[str, dict[str, Any]] = {}
    for entry in orders.values():
        row = months.setdefault(entry["month"], {
            "orders": 0, "cancelled_orders": 0, "returned_orders": 0,
            "cancelled_value": ZERO, "returned_value": ZERO,
        })
        row["orders"] += 1
        if "cancelled" in entry["kinds"]:
            row["cancelled_orders"] += 1
        elif "returned" in entry["kinds"]:
            row["returned_orders"] += 1
        row["cancelled_value"] += entry["cancelled_value"]
        row["returned_value"] += entry["returned_value"]
    return months


def _unavailable(workspace_id: str, profile_id: str, warning: str) -> dict[str, Any]:
    """Sem pedido identificável não há denominador: contagens e taxas ficam ausentes, nunca 0."""
    return {
        "status": "unavailable",
        "coverage_status": "unavailable",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period": {"from": None, "to": None},
        "data_as_of": None,
        "score": None,
        "label": "Indisponível",
        "total_orders": None,
        "cancelled_orders": None,
        "returned_orders": None,
        "recognized_orders": None,
        "cancellation_rate_percent": None,
        "return_rate_percent": None,
        "unavailable_components": ["mediation", "shipping_delay", "complaints", "reputation", "sales"],
        "warnings": [warning],
    }


def build_account_health(fact_rows: list[dict[str, Any]], *, workspace_id: str, profile_id: str) -> dict[str, Any]:
    if not fact_rows:
        return _unavailable(workspace_id, profile_id, "Nenhum pedido publicado para calcular a saúde da conta.")

    statuses: dict[str, set[str]] = {}
    days: list[str] = []
    for fact in fact_rows:
        payload = _payload(fact)
        order_id = str(payload.get("order_id") or "").strip()
        if not order_id:
            continue
        statuses.setdefault(order_id, set()).add(_classify_status(payload.get("order_status")))
        day = _order_day(fact, payload)
        if day:
            days.append(day)

    total = len(statuses)
    if total == 0:
        # Linhas sem número de pedido não provam nada sobre a conta: antes viravam score 100.
        return _unavailable(workspace_id, profile_id, "As linhas publicadas não trazem número de pedido.")
    cancelled_count = sum(1 for kinds in statuses.values() if "cancelled" in kinds)
    returned_count = sum(1 for kinds in statuses.values() if "cancelled" not in kinds and "returned" in kinds)
    recognized_count = total - cancelled_count - returned_count
    cancel_rate = Decimal(cancelled_count) / Decimal(total) * Decimal("100")
    return_rate = Decimal(returned_count) / Decimal(total) * Decimal("100")
    score = max(Decimal("0"), min(Decimal("100"), Decimal("100") - cancel_rate * Decimal("1.5") - return_rate * Decimal("2")))
    score_int = int(score.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    if score_int >= 80:
        label = "Saudável"
    elif score_int >= 50:
        label = "Atenção"
    else:
        label = "Crítico"

    period = {"from": min(days), "to": max(days)} if days else {"from": None, "to": None}
    return {
        "status": "complete_actual",
        "coverage_status": "partial_actual",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        # Pedidos lidos (já no recorte do seletor de período) e o último dia com pedido: a tela diz de quando é
        # o score em vez de parecer um retrato do histórico inteiro.
        "period": period,
        "data_as_of": period["to"],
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
