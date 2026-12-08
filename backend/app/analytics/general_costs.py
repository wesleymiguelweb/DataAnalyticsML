"""Custos gerais com vigência (padrão "Novo custo" da Cargoos).

Cada custo tem tipo, categoria, nome e trechos de vigência:

- **fixo**: o mesmo valor todo mês, de "a partir de" até "até" (ou sem fim);
- **variável**: muda de mês a mês; o valor informado vale até você informar outro a partir de um mês;
- **pontual**: só no mês de "a partir de".

Para um mês, vale o trecho mais recente que o cobre. "Novo valor a partir de" cria um trecho sem
mexer nos meses anteriores; "desativar a partir de" cria um trecho inativo. Nada é apagado.
"""

from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from typing import Any

KINDS = {"fixo": "Fixo", "variavel": "Variável", "pontual": "Pontual"}
# Mesmas categorias da tela "Novo custo".
CATEGORIES = ("Assinaturas", "Aluguel e Infraestrutura", "Funcionários", "Contador / Fiscal", "Embalagens",
              "Frete / Logística", "CMV / Produto", "Outros")


def _covers(segment: dict[str, Any], month: str) -> bool:
    start = segment["valid_from"]
    end = start if segment["kind"] == "pontual" else segment.get("valid_to")
    return start <= month and (end is None or end >= month)


def month_costs(segments: list[dict[str, Any]], month: str) -> list[dict[str, Any]]:
    """Custos que valem no mês (o trecho mais recente que cobre o mês, só os ativos)."""
    by_cost: dict[str, dict[str, Any]] = {}
    for segment in segments:  # em ordem de gravação: o último que cobre o mês vence
        if _covers(segment, month):
            by_cost[segment["cost_id"]] = segment
    return [s for s in by_cost.values() if s["active"] and s.get("amount") is not None]


def month_total(segments: list[dict[str, Any]], month: str) -> Decimal | None:
    """Soma dos custos do mês; None quando não há custo cadastrado em mês nenhum (indisponível, não zero)."""
    if not segments:
        return None
    return sum((Decimal(str(s["amount"])) for s in month_costs(segments, month)), Decimal(0))


def overview(segments: list[dict[str, Any]], month: str) -> dict[str, Any]:
    """Lista de custos com o estado no mês, histórico de trechos e total por categoria."""
    history: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for segment in segments:
        history[segment["cost_id"]].append(segment)
    current = {s["cost_id"]: s for s in month_costs(segments, month)}
    rows = []
    for cost_id, parts in history.items():
        latest = parts[-1]
        in_month = current.get(cost_id)
        rows.append({
            "cost_id": cost_id,
            "name": latest["name"],
            "kind": latest["kind"],
            "kind_label": KINDS[latest["kind"]],
            "category": latest["category"],
            "amount_in_month": in_month["amount"] if in_month else None,
            "active_in_month": in_month is not None,
            "valid_from": in_month["valid_from"] if in_month else latest["valid_from"],
            "valid_to": (in_month or latest)["valid_from"] if (in_month or latest)["kind"] == "pontual" else (in_month or latest).get("valid_to"),
            "segments": [{k: p.get(k) for k in ("amount", "valid_from", "valid_to", "active", "author", "created_at")}
                         for p in reversed(parts)],
        })
    rows.sort(key=lambda r: (not r["active_in_month"], -(Decimal(r["amount_in_month"] or "0")), r["name"].lower()))
    by_category: dict[str, Decimal] = defaultdict(Decimal)
    for r in rows:
        if r["active_in_month"]:
            by_category[r["category"]] += Decimal(r["amount_in_month"])
    total = month_total(segments, month)
    return {
        "month": month,
        "total": None if total is None else str(total.quantize(Decimal("0.01"))),
        "by_category": [{"category": k, "amount": str(v.quantize(Decimal("0.01")))}
                        for k, v in sorted(by_category.items(), key=lambda kv: kv[1], reverse=True)],
        "rows": rows,
        "kinds": KINDS,
        "categories": list(CATEGORIES),
        "rule": ("Fixo: mesmo valor todo mês da vigência. Variável: o valor vale até você informar outro a partir de um mês. "
                 "Pontual: só no mês de início. Mudar o valor ou desativar vale a partir do mês escolhido; meses anteriores não mudam."),
    }
