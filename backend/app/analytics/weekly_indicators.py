"""Indicadores por semana a partir do relatório semanal de campanha do Mercado Ads e do faturamento da loja.

Regras (AGENTS §6, §8):

* só semanas completas (segunda a domingo); período curto é listado à parte e fica fora das contas;
* grandezas aditivas (gasto, receita atribuída, impressões, cliques, pedidos) são somadas entre as campanhas da semana;
* razões (CTR, CPC, CVR, ACOS, ROAS, gasto ÷ faturamento) saem da razão das somas, nunca da média de razões;
* denominador zero, ou valor ausente em qualquer campanha da semana, deixa o indicador **indisponível** (``None``);
  soma zero de valores presentes é zero de verdade;
* variação contra a semana anterior: percentual para valores e multiplicadores, pontos percentuais para percentuais;
  sem semana anterior ou com base zero não há variação;
* o faturamento da loja só entra nas semanas que o chamador marca como completas em ``sales_gross``;
* a razão gasto ÷ faturamento bruto aproxima o TACOS do catálogo (que usa receita líquida): mesma semana, mesma moeda,
  mas bruta; a tela diz isso.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

DEFAULT_WEEKS = 8
MAX_WEEKS = 26

_HUNDRED = Decimal(100)
_CENT = Decimal("0.01")

# id, rótulo, unidade, melhor direção (None = sem juízo de valor)
INDICATORS: tuple[tuple[str, str, str, str | None], ...] = (
    ("gross_sales", "Faturamento bruto da loja", "currency", "up"),
    ("spend", "Gasto em Ads", "currency", None),
    ("attributed_revenue", "Receita atribuída a Ads", "currency", "up"),
    ("tacos", "Gasto ÷ faturamento bruto (TACOS)", "percent", "down"),
    ("roas", "ROAS", "multiple", "up"),
    ("acos", "ACOS", "percent", "down"),
    ("orders", "Pedidos atribuídos", "count", "up"),
    ("impressions", "Impressões", "count", None),
    ("clicks", "Cliques", "count", None),
    ("ctr", "CTR", "percent", "up"),
    ("cpc", "CPC", "currency", "down"),
    ("cvr", "Conversão de Ads (pedidos ÷ cliques)", "percent", "up"),
)


def _dec(raw: Any) -> Decimal | None:
    return None if raw is None or raw == "" else Decimal(str(raw))


def _sum(rows: list[dict[str, Any]], field: str) -> Decimal | None:
    """Soma dos valores da semana; qualquer valor ausente torna a soma indisponível."""
    total = Decimal(0)
    for r in rows:
        value = _dec(r.get(field))
        if value is None:
            return None
        total += value
    return total


def _ratio(numerator: Decimal | None, denominator: Decimal | None, *, scale: int = 1) -> Decimal | None:
    if numerator is None or denominator is None or denominator <= 0:
        return None
    return numerator * scale / denominator


def _text(value: Decimal | None, unit: str) -> str | None:
    if value is None:
        return None
    if unit == "count":
        return str(int(value))
    return str(value.quantize(_CENT, rounding=ROUND_HALF_UP))


def _change(current: str | None, previous: str | None, unit: str) -> str | None:
    if current is None or previous is None:
        return None
    now, before = Decimal(current), Decimal(previous)
    if unit == "percent":
        return str((now - before).quantize(_CENT, rounding=ROUND_HALF_UP))
    if before == 0:
        return None
    return str(((now - before) / before * _HUNDRED).quantize(_CENT, rounding=ROUND_HALF_UP))


def _week_values(rows: list[dict[str, Any]], gross: Decimal | None) -> dict[str, Decimal | None]:
    spend = _sum(rows, "spend")
    revenue = _sum(rows, "revenue")
    impressions = _sum(rows, "impressions")
    clicks = _sum(rows, "clicks")
    orders = _sum(rows, "orders")
    return {
        "gross_sales": gross,
        "spend": spend,
        "attributed_revenue": revenue,
        "tacos": _ratio(spend, gross, scale=100),
        "roas": _ratio(revenue, spend),
        "acos": _ratio(spend, revenue, scale=100),
        "orders": orders,
        "impressions": impressions,
        "clicks": clicks,
        "ctr": _ratio(clicks, impressions, scale=100),
        "cpc": _ratio(spend, clicks),
        "cvr": _ratio(orders, clicks, scale=100),
    }


def weekly_indicators(
    rows: Iterable[Mapping[str, Any]], *, weeks: int = DEFAULT_WEEKS, sales_gross: Mapping[str, Decimal] | None = None,
) -> dict[str, Any]:
    """Série semanal das últimas ``weeks`` semanas completas. Função pura: sem relógio, sem banco."""
    all_rows = [dict(r) for r in rows]
    partial = sorted({(r["week_from"], r["week_to"], r["period_days"]) for r in all_rows if r["partial_week"]})
    complete = [r for r in all_rows if not r["partial_week"]]
    periods = sorted({(r["week_from"], r["week_to"]) for r in complete})[-weeks:]
    if not periods:
        return {"status": "sem_dados", "weeks": [], "excluded_partial": [{"from": a, "to": b, "days": d} for a, b, d in partial],
                "indicators": []}

    sales = sales_gross or {}
    by_week: dict[str, list[dict[str, Any]]] = {}
    for r in complete:
        by_week.setdefault(r["week_from"], []).append(r)
    computed = [_week_values(by_week[start], sales.get(start)) for start, _ in periods]

    indicators = []
    for ident, label, unit, better in INDICATORS:
        shown = [_text(values[ident], unit) for values in computed]
        indicators.append({
            "id": ident, "label": label, "unit": unit, "better": better, "values": shown,
            "changes": [None] + [_change(shown[i], shown[i - 1], unit) for i in range(1, len(shown))],
        })

    first = periods[0][0]
    return {
        "status": "ok",
        "weeks": [{"from": a, "to": b, "campaigns": len({r["campaign_name"] for r in by_week[a]})} for a, b in periods],
        "excluded_partial": [{"from": a, "to": b, "days": d} for a, b, d in partial if b >= first],
        "indicators": indicators,
    }
