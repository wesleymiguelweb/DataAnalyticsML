"""Visitas e conversão da conta num período, a partir do relatório Desempenho dos produtos.

Escolha da fonte, nesta ordem:
1. dias: todos os dias do período publicados e completos (o dia da exportação não conta);
2. meses: o período é exatamente um ou mais meses inteiros publicados no relatório por mês;
3. dias parciais: média por dia dos dias completos que existem, com a cobertura declarada.

Conversão = vendas ÷ visitas únicas, como o Mercado Livre calcula (ele conta cada produto de um pacote como uma
venda). Visitas únicas são aditivas entre dias no relatório (a linha de totais é a soma dos dias), por isso o
relatório diário e o mensal podem ser comparados por média diária. Razão sempre sobre somas.
"""

from __future__ import annotations

import calendar
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _s(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _months(start: date, end: date) -> list[date] | None:
    """Primeiro dia de cada mês, se o período for exatamente meses inteiros; senão None."""
    if start.day != 1 or end.day != calendar.monthrange(end.year, end.month)[1]:
        return None
    months, cursor = [], start
    while cursor <= end:
        months.append(cursor)
        cursor = date(cursor.year + (cursor.month == 12), cursor.month % 12 + 1, 1)
    return months


def _totals(rows: list[dict[str, Any]], days: int, source: str, days_total: int, note: str | None) -> dict[str, Any]:
    visits = sum((_d(r.get("visits_unique")) or ZERO for r in rows), ZERO)
    sales = sum((_d(r.get("sales_count")) or ZERO for r in rows), ZERO)
    complete = [r for r in rows if not r.get("partial")]
    c_visits = sum((_d(r.get("visits_unique")) or ZERO for r in complete), ZERO)
    c_sales = sum((_d(r.get("sales_count")) or ZERO for r in complete), ZERO)
    c_days = sum((int(r.get("days_covered") or 1) for r in complete), 0)
    return {
        "status": "ok" if days == days_total and not note else "partial",
        "source": source,
        "days_total": days_total,
        "days_covered": days,
        "visits_unique": _s(visits, "1"),
        "sales_count": _s(sales, "1"),
        "visits_per_day": _s(c_visits / c_days if c_days else None, "0.1"),
        "sales_per_day": _s(c_sales / c_days if c_days else None, "0.01"),
        "conversion_pct": _s(c_sales * 100 / c_visits if c_visits else None),
        "note": note,
    }


def period_traffic(store: LocalStore, workspace_id: str, profile_id: str, start: date, end: date) -> dict[str, Any]:
    days_total = (end - start).days + 1
    daily = store.list_traffic(workspace_id, profile_id, "day", start.isoformat(), end.isoformat())
    complete_days = [r for r in daily if not r.get("partial")]
    if len(complete_days) == days_total:
        return _totals(complete_days, days_total, "dia", days_total, None)
    months = _months(start, end)
    if months:
        monthly = store.list_traffic(workspace_id, profile_id, "month", start.isoformat(), end.isoformat())
        by_month = {r["period_date"]: r for r in monthly}
        if all(m.isoformat() in by_month for m in months):
            rows = [by_month[m.isoformat()] for m in months]
            covered = sum(int(r.get("days_covered") or 0) for r in rows)
            note = None
            if any(r.get("partial") for r in rows):
                note = ("O mês foi exportado no último dia: as visitas e vendas desse dia estão incompletas. "
                        "A conversão usa o mês assim mesmo; exporte de novo para completar.")
                return {**_totals([{**r, "partial": False} for r in rows], covered, "mes", days_total, note),
                        "status": "partial"}
            return _totals(rows, covered, "mes", days_total, None)
    if complete_days:
        first, last = complete_days[0]["period_date"], complete_days[-1]["period_date"]
        note = (f"Visitas de {len(complete_days)} dos {days_total} dias ({_br(first)} a {_br(last)}). "
                "Visitas e conversão são a média por dia desses dias.")
        return _totals(complete_days, len(complete_days), "dia", days_total, note)
    return {"status": "unavailable", "source": None, "days_total": days_total, "days_covered": 0,
            "note": "Importe o relatório Desempenho dos produtos (Métricas › Exportar) para ver visitas e conversão."}


def _br(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}"


def daily_series(store: LocalStore, workspace_id: str, profile_id: str, start: date, end: date) -> list[dict[str, Any]]:
    """Visitas, vendas e conversão por dia (dias publicados), para gráfico."""
    rows = store.list_traffic(workspace_id, profile_id, "day", start.isoformat(), (end + timedelta(days=0)).isoformat())
    out = []
    for r in rows:
        visits, sales = _d(r.get("visits_unique")), _d(r.get("sales_count"))
        out.append({"date": r["period_date"], "visits_unique": r.get("visits_unique"), "sales_count": r.get("sales_count"),
                    "conversion_pct": _s(sales * 100 / visits if visits and sales is not None else None),
                    "partial": bool(r.get("partial"))})
    return out
