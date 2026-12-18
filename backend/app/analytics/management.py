"""Leitura de gestão: resumo do período e verba × gasto de Ads.

Tudo aqui é composição do motor de consultas (``query_engine``) com regras simples e declaradas,
para a tela de gestão responder cinco perguntas sem o gestor montar consulta:

1. ritmo: faturamento, pedidos e ticket contra o período anterior comparável;
2. Ads: gasto, TACOS e verba do mês — gasto só entra com o relatório cobrindo o período;
3. produtos e anúncios: quem mais subiu e mais caiu; anúncio com gasto e sem venda;
4. margem: o que sobra antes do custo do produto (repasse do ML − Ads), e o que falta para a margem;
5. pendências de dados: uma lista curta do que falta preencher e onde, em vez de células vazias.

Nada aqui é recomendação automática de gasto: as listas mostram fatos com o critério escrito.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics import query_engine as engine
from backend.app.analytics import sales_completeness
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
# Faixas da situação da verba (projeção ÷ verba). Ajustáveis aqui, documentadas na tela.
PACE_OVER = Decimal("1.05")
PACE_UNDER = Decimal("0.80")
ACCOUNT_BUDGET_KEY = "__conta__"
# Gasto sem venda só vira "pausar" quando os cliques fariam esperar esta quantidade de vendas (mesma regra do CPC).
EXPECTED_SALES_TO_JUDGE = Decimal(2)


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _s(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(CENT, rounding=ROUND_HALF_UP))


def _pct(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den * HUNDRED


def _br(day: date | str | None) -> str:
    if day is None:
        return "?"
    iso = day.isoformat() if isinstance(day, date) else day
    return f"{iso[8:10]}/{iso[5:7]}/{iso[0:4]}"


def _month_bounds(month: str) -> tuple[date, date]:
    year, mon = int(month[:4]), int(month[5:7])
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1])


def _run(store: LocalStore, period: Period | None, dataset: str, metrics: list[str], dims: list[str] | None = None,
         *, workspace_id: str, profile_id: str, filters: dict[str, Any] | None = None) -> dict[str, Any]:
    spec = engine.QuerySpec(
        dataset=dataset, dimensions=dims or [], metrics=metrics, filters=filters or {}, period=period,
        page=1, page_size=500, workspace_id=workspace_id, profile_id=profile_id,
    )
    return engine.run(store, spec, paginate=False)


# --------------------------------------------------------------------------------------------
# Períodos
# --------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Window:
    start: date
    end: date
    label: str

    @property
    def period(self) -> Period:
        return Period(self.start, self.end)

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    def as_dict(self) -> dict[str, Any]:
        return {"from": self.start.isoformat(), "to": self.end.isoformat(), "label": self.label, "days": self.days}


def resolve_windows(period: Period | None, sales_range: dict[str, str] | None) -> tuple[Window, Window] | None:
    """Período atual e o anterior comparável.

    - sem período escolhido: do dia 1º do mês da última venda até a última venda;
    - mês inteiro: compara com o mês anterior inteiro;
    - do dia 1º até um dia do mês: compara com os mesmos dias do mês anterior;
    - outro intervalo: compara com o intervalo de mesmo tamanho logo antes.
    """
    if period is None or (period.date_from is None and period.date_to is None):
        if not sales_range:
            return None
        last = date.fromisoformat(sales_range["to"])
        start, end = last.replace(day=1), last
    else:
        end = period.date_to or (date.fromisoformat(sales_range["to"]) if sales_range else datetime.now(UTC).date())
        start = period.date_from or (date.fromisoformat(sales_range["from"]) if sales_range else end)
    current = Window(start, end, f"{_br(start)} a {_br(end)}")
    month_end = date(end.year, end.month, calendar.monthrange(end.year, end.month)[1])
    if start.day == 1 and start.month == end.month and start.year == end.year:
        prev_end_month = start - timedelta(days=1)
        prev_start = prev_end_month.replace(day=1)
        if end == month_end:
            prev = Window(prev_start, prev_end_month, f"{_br(prev_start)} a {_br(prev_end_month)}")
        else:
            last_day = min(end.day, prev_end_month.day)
            prev_to = prev_start.replace(day=last_day)
            prev = Window(prev_start, prev_to, f"{_br(prev_start)} a {_br(prev_to)}")
    else:
        prev_to = start - timedelta(days=1)
        prev_from = prev_to - timedelta(days=current.days - 1)
        prev = Window(prev_from, prev_to, f"{_br(prev_from)} a {_br(prev_to)}")
    return current, prev


# --------------------------------------------------------------------------------------------
# Verba × gasto
# --------------------------------------------------------------------------------------------

def _union_days(periods: list[tuple[date, date]]) -> int:
    days: set[date] = set()
    for start, end in periods:
        cursor = start
        while cursor <= end:
            days.add(cursor)
            cursor += timedelta(days=1)
    return len(days)


def default_budget_month(store: LocalStore, workspace_id: str, profile_id: str) -> str:
    periods = store.list_ads_report_periods(workspace_id, profile_id)
    if periods:
        return str(max(p["period_end"] for p in periods))[:7]
    sales = store.get_order_lines_date_range(workspace_id, profile_id)
    if sales:
        return sales["to"][:7]
    return datetime.now(UTC).date().isoformat()[:7]


def _ads_by_campaign(store: LocalStore, workspace_id: str, profile_id: str, start: date, end: date) -> tuple[dict[str, dict[str, Decimal]], list[tuple[date, date]]]:
    facts = store.list_ads_metrics(
        workspace_id=workspace_id, profile_id=profile_id, grain="ad",
        start_date=start.isoformat(), end_date=end.isoformat(),
    )
    out: dict[str, dict[str, Decimal]] = {}
    spans: set[tuple[date, date]] = set()
    for fact in facts:
        name = str(fact.get("campaign_name") or fact.get("campaign_id") or "(sem campanha)")
        acc = out.setdefault(name, {"spend": ZERO, "revenue": ZERO, "clicks": ZERO, "orders": ZERO})
        acc["spend"] += _d(fact.get("spend")) or ZERO
        acc["revenue"] += _d(fact.get("total_attributed_revenue")) or ZERO
        acc["clicks"] += _d(fact.get("clicks")) or ZERO
        acc["orders"] += _d(fact.get("attributed_orders")) or ZERO
        span_start = fact.get("period_start") or fact.get("date")
        span_end = fact.get("period_end") or fact.get("date")
        if span_start and span_end:
            spans.add((date.fromisoformat(str(span_start)[:10]), date.fromisoformat(str(span_end)[:10])))
    return out, sorted(spans)


def _pace_status(budget: Decimal | None, spend: Decimal, projection: Decimal | None, month_done: bool) -> str:
    if budget is None:
        return "sem_verba"
    if spend > budget:
        return "estourou"
    if projection is None:
        return "sem_ritmo"
    if budget == 0:
        return "estourou" if spend > 0 else "no_ritmo"
    ratio = projection / budget
    if ratio > PACE_OVER:
        return "acima_do_ritmo" if not month_done else "estourou"
    if ratio < PACE_UNDER:
        return "abaixo_do_ritmo"
    return "no_ritmo"


def ads_budget(store: LocalStore, *, workspace_id: str, profile_id: str, month: str) -> dict[str, Any]:
    month_start, month_end = _month_bounds(month)
    days_in_month = month_end.day
    spend_now, spans = _ads_by_campaign(store, workspace_id, profile_id, month_start, month_end)
    prev_end = month_start - timedelta(days=1)
    prev_month = prev_end.isoformat()[:7]
    spend_prev, prev_spans = _ads_by_campaign(store, workspace_id, profile_id, prev_end.replace(day=1), prev_end)
    budgets = {row["campaign"]: row for row in store.list_ads_budget(workspace_id, profile_id, month)}
    account_budget = _d((budgets.pop(ACCOUNT_BUDGET_KEY, None) or {}).get("amount"))

    days_covered = _union_days(spans)
    coverage_to = max((e for _, e in spans), default=None)
    month_done = days_covered >= days_in_month
    factor = (Decimal(days_in_month) / Decimal(days_covered)) if days_covered else None

    names = sorted(set(spend_now) | set(spend_prev) | set(budgets))
    rows = []
    total_budget = ZERO
    budget_count = 0
    for name in names:
        now = spend_now.get(name, {"spend": ZERO, "revenue": ZERO, "clicks": ZERO, "orders": ZERO})
        budget = _d((budgets.get(name) or {}).get("amount"))
        if budget is not None:
            total_budget += budget
            budget_count += 1
        projection = (now["spend"] * factor) if factor is not None else None
        rows.append({
            "campaign": name,
            "budget": _s(budget),
            "spend": _s(now["spend"]) if days_covered else None,
            "pct_used": _s(_pct(now["spend"], budget)) if days_covered and budget else None,
            "projection": _s(projection),
            "projection_pct": _s(_pct(projection, budget)) if budget else None,
            "attributed_revenue": _s(now["revenue"]) if days_covered else None,
            "acos": _s(_pct(now["spend"], now["revenue"])),
            "previous_month_spend": _s(spend_prev[name]["spend"]) if name in spend_prev else ("0.00" if prev_spans else None),
            "status": _pace_status(budget, now["spend"], projection, month_done) if days_covered else ("sem_dados" if budget is not None else "sem_verba"),
            "budget_updated_at": (budgets.get(name) or {}).get("created_at"),
            "budget_author": (budgets.get(name) or {}).get("author"),
        })
    rows.sort(key=lambda r: (Decimal(r["spend"] or "0"), Decimal(r["budget"] or "0")), reverse=True)

    total_spend = sum((v["spend"] for v in spend_now.values()), ZERO)
    total_revenue = sum((v["revenue"] for v in spend_now.values()), ZERO)
    plan_total = account_budget if account_budget is not None else (total_budget if budget_count else None)
    total_projection = (total_spend * factor) if factor is not None else None

    # TACOS do período coberto pelos Ads: vendas nos mesmos dias.
    tacos = None
    sales_covered = None
    if spans:
        first = min(s for s, _ in spans)
        sales = _run(store, Period(first, coverage_to), "vendas", ["faturamento_bruto"], workspace_id=workspace_id, profile_id=profile_id)
        sales_covered = _d(sales["totals"].get("faturamento_bruto"))
        contiguous = coverage_to is not None and days_covered == (coverage_to - first).days + 1
        if contiguous:
            tacos = _pct(total_spend, sales_covered)

    warnings = []
    if not spans:
        warnings.append(
            f"Nenhum relatório de Ads publicado dentro de {_br(month_start)} a {_br(month_end)}. "
            "Exporte o Product Ads do mês (pode ser do dia 1º até ontem) e publique em Custos e dados › Importar."
        )
    elif not month_done:
        warnings.append(
            f"Gasto até {_br(coverage_to)} ({days_covered} de {days_in_month} dias). A projeção multiplica o gasto pelo "
            "ritmo médio diário até o fim do mês; é estimativa, não gasto."
        )
    if account_budget is not None and budget_count and account_budget != total_budget:
        warnings.append(
            f"A verba da conta ({_money(account_budget)}) difere da soma das campanhas ({_money(total_budget)}). "
            "A situação do total usa a verba da conta."
        )

    return {
        "month": month,
        "days_in_month": days_in_month,
        "ads_coverage": {
            "days": days_covered,
            "to": coverage_to.isoformat() if coverage_to else None,
            "complete": month_done,
        },
        "previous_month": prev_month,
        "rows": rows,
        "totals": {
            "budget": _s(plan_total),
            "campaign_budget_sum": _s(total_budget) if budget_count else None,
            "account_budget": _s(account_budget),
            "spend": _s(total_spend) if days_covered else None,
            "projection": _s(total_projection),
            "pct_used": _s(_pct(total_spend, plan_total)) if days_covered and plan_total else None,
            "projection_pct": _s(_pct(total_projection, plan_total)) if plan_total else None,
            "attributed_revenue": _s(total_revenue) if days_covered else None,
            "acos": _s(_pct(total_spend, total_revenue)),
            "sales_in_ads_days": _s(sales_covered),
            "tacos": _s(tacos),
            "previous_month_spend": _s(sum((v["spend"] for v in spend_prev.values()), ZERO)) if prev_spans else None,
            "status": _pace_status(plan_total, total_spend, total_projection, month_done) if days_covered else "sem_dados",
        },
        "rules": {
            "acima_do_ritmo": f"projeção acima de {int((PACE_OVER - 1) * 100)}% da verba",
            "abaixo_do_ritmo": f"projeção abaixo de {int(PACE_UNDER * 100)}% da verba",
            "estourou": "gasto já passou da verba",
        },
        "warnings": warnings,
    }


# --------------------------------------------------------------------------------------------
# Resumo de gestão
# --------------------------------------------------------------------------------------------

SALES_KPIS = ["faturamento_bruto", "pedidos", "unidades", "ticket_medio", "cancelamento_pct", "tarifa_pct",
              "frete_pct", "repasse_ml", "repasse_pct"]


def _delta(cur: str | None, prev: str | None, unit: str) -> dict[str, Any]:
    """Variação contra o período anterior. Percentuais variam em pontos percentuais, não em %."""
    c, p = _d(cur), _d(prev)
    base = {"current": cur, "previous": prev, "unit": unit, "change_pct": None, "change_abs": None, "change_pp": None}
    if c is None or p is None:
        return base
    if unit == "percent":
        return {**base, "change_pp": _s(c - p)}
    return {**base, "change_abs": _s(c - p), "change_pct": _s(_pct(c - p, p)) if p else None}


def _covered_days(window: Window, sales_range: dict[str, str] | None) -> int:
    if not sales_range:
        return 0
    start = max(window.start, date.fromisoformat(sales_range["from"]))
    end = min(window.end, date.fromisoformat(sales_range["to"]))
    return max((end - start).days + 1, 0)


def _comparison_basis(current: Window, previous: Window, sales_range: dict[str, str] | None) -> dict[str, Any]:
    cur_days, prev_days = _covered_days(current, sales_range), _covered_days(previous, sales_range)
    partial = (0 < prev_days < previous.days) or (0 < cur_days < current.days)
    return {
        "basis": "media_diaria" if partial else "soma",
        "current_days": current.days, "current_days_covered": cur_days,
        "previous_days": previous.days, "previous_days_covered": prev_days,
    }


def _delta_per_day(kpi: dict[str, Any], cur_days: int, prev_days: int) -> dict[str, Any]:
    """Variação pela média por dia coberto; os totais exibidos continuam os somados."""
    c, p = _d(kpi.get("current")), _d(kpi.get("previous"))
    if c is None or p is None or not cur_days or not prev_days:
        return {**kpi, "change_pct": None, "change_abs": None, "basis": "media_diaria"}
    c_day, p_day = c / cur_days, p / prev_days
    return {**kpi, "change_pct": _s(_pct(c_day - p_day, p_day)) if p_day else None, "change_abs": None,
            "basis": "media_diaria", "current_per_day": _s(c_day), "previous_per_day": _s(p_day)}


def _num(value: Decimal | str | None, places: int = 2) -> str:
    """Número no formato brasileiro para frases (1.234,56)."""
    if value is None:
        return "—"
    q = Decimal(str(value)).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    sign = "-" if q < 0 else ""
    whole, _, frac = f"{abs(q):f}".partition(".")
    grouped = f"{int(whole):,}".replace(",", ".")
    return f"{sign}{grouped},{frac}" if places else f"{sign}{grouped}"


def _br_int(value: Decimal | None) -> str:
    return "—" if value is None else f"{int(value):,}".replace(",", ".")


def _money(value: Decimal | str | None) -> str:
    if value is None:
        return "—"
    text = _num(value)
    return f"-R$ {text[1:]}" if text.startswith("-") else f"R$ {text}"


def _cost_coverage(store: LocalStore, window: Window, workspace_id: str, profile_id: str) -> dict[str, Any]:
    # Custos aprovados (campo sku_unit_cost): a leitura do banco já filtra campo e status.
    skus_with_cost = {
        str(entry.get("entity_id") or "").strip()
        for entry in store.list_manual_cost_entries(workspace_id, profile_id=profile_id)
        if str(entry.get("entity_id") or "").strip()
    }
    by_sku = _run(store, window.period, "vendas", ["faturamento_bruto"], ["sku"], workspace_id=workspace_id, profile_id=profile_id)
    total = covered = ZERO
    missing: list[tuple[Decimal, str]] = []
    for row in by_sku["rows"]:
        value = _d(row["values"].get("faturamento_bruto")) or ZERO
        sku = row["keys"].get("sku")
        total += value
        if sku and sku in skus_with_cost:
            covered += value
        else:
            missing.append((value, sku or "(sem SKU)"))
    missing.sort(reverse=True)
    # Quantos SKUs sem custo respondem por 80% do faturamento descoberto.
    uncovered = total - covered
    running = ZERO
    top_n = 0
    for value, _ in missing:
        if uncovered == 0 or running >= uncovered * Decimal("0.8"):
            break
        running += value
        top_n += 1
    return {
        "revenue_total": _s(total),
        "revenue_with_cost": _s(covered),
        "coverage_pct": _s(_pct(covered, total)),
        "skus_without_cost": len(missing),
        "skus_for_80pct_of_gap": top_n,
    }


def summary(store: LocalStore, *, period: Period | None, workspace_id: str, profile_id: str, company_profile: Any) -> dict[str, Any]:
    sales_range = store.get_order_lines_date_range(workspace_id, profile_id)
    windows = resolve_windows(period, sales_range)
    if windows is None:
        # Sem vendas o resumo de KPIs não existe, mas dizer "nenhuma venda publicada" quando os
        # relatórios de Ads já estão na base esconde o que o vendedor já importou.
        ads_periods = store.list_ads_report_periods(workspace_id, profile_id)
        ads_to = max((str(p["period_end"]) for p in ads_periods if p.get("period_end")), default=None)
        if ads_to:
            return {
                "status": "empty",
                "message": (
                    f"Os relatórios de Ads estão publicados até {_br(ads_to)}. Falta a planilha de vendas "
                    "para calcular faturamento, margem e TACOS; a história do período acima já usa o que "
                    "os Ads sustentam."
                ),
                "available": {"ads": {"period_to": ads_to, "periods": len(ads_periods)}},
            }
        return {"status": "empty", "message": "Nenhuma venda publicada. Comece em Custos e dados › Importar planilhas."}
    current, previous = windows

    def sales(window: Window) -> dict[str, Any]:
        return _run(store, window.period, "vendas", SALES_KPIS, workspace_id=workspace_id, profile_id=profile_id)

    cur, prev = sales(current), sales(previous)
    units = {m["id"]: m["unit"] for m in cur["metrics"]}
    kpis = {m: _delta(cur["totals"].get(m), prev["totals"].get(m), units[m]) for m in SALES_KPIS}
    # Janela que a base de vendas só cobre em parte (ex.: arquivo começa em 03/10 e o mês anterior é
    # outubro inteiro): soma contra soma compara dias diferentes. Nesses casos a variação dos totais
    # (faturamento, pedidos, unidades, repasse) é feita pela média por dia coberto, e a tela avisa.
    comparison = _comparison_basis(current, previous, sales_range)
    if comparison["basis"] == "media_diaria":
        for metric in ("faturamento_bruto", "pedidos", "unidades", "repasse_ml"):
            kpis[metric] = _delta_per_day(kpis[metric], comparison["current_days_covered"], comparison["previous_days_covered"])
    # A planilha de vendas cobre o período? (intervalo dos lotes + conferência com o relatório de desempenho do ML)
    evidence = sales_completeness.evidence(store, workspace_id, profile_id)
    scope_cur = evidence.period(current.start, current.end)
    scope_prev = evidence.period(previous.start, previous.end)
    # Planilha reprovada na conferência: os totais são um recorte de dias desconhecidos. Nem soma nem média por
    # dia compara dois recortes assim: a variação fica indisponível.
    comparison["available"] = not (scope_cur["reference_failed"] or scope_prev["reference_failed"])
    if not comparison["available"]:
        for metric in SALES_KPIS:
            kpis[metric] = {**kpis[metric], "change_pct": None, "change_abs": None, "change_pp": None}

    # Ads no período: o motor só usa relatórios que cabem inteiros no período.
    cross = _run(store, current.period, "vendas_x_ads", ["faturamento_bruto", "gasto_ads", "receita_ads", "acos", "tacos", "repasse_ml"],
                 workspace_id=workspace_id, profile_id=profile_id)
    alignment = cross.get("alignment") or {}
    ads_ok = bool(cross["lines_used"]["ads"])
    spend = _d(cross["totals"].get("gasto_ads")) if ads_ok else None
    tacos = cross["totals"].get("tacos") if ads_ok and alignment.get("aligned") else None
    repasse = _d(cur["totals"].get("repasse_ml"))
    gross = _d(cur["totals"].get("faturamento_bruto"))
    left_before_cost = (repasse - spend) if (repasse is not None and spend is not None and alignment.get("aligned")) else None
    ads_block = {
        "spend": _s(spend),
        "attributed_revenue": cross["totals"].get("receita_ads") if ads_ok else None,
        "acos": cross["totals"].get("acos") if ads_ok else None,
        "tacos": tacos,
        "aligned": bool(alignment.get("aligned")),
        "coverage": {"from": alignment.get("ads_from"), "to": alignment.get("ads_to")} if ads_ok else None,
        "excluded_periods": cross.get("ads_excluded_periods") or [],
    }
    margin = {
        "repasse_ml": _s(repasse),
        "repasse_pct": cur["totals"].get("repasse_pct"),
        "left_after_ads_before_cost": _s(left_before_cost),
        "left_after_ads_before_cost_pct": _s(_pct(left_before_cost, gross)),
        "note": "Repasse = o que o Mercado Livre informa que você recebe (após tarifa, frete, cancelamentos e bônus). "
                "Ainda falta descontar custo do produto e imposto.",
    }

    # Ritmo semanal: 8 semanas terminando no fim do período.
    weeks_from = current.end - timedelta(days=current.end.weekday()) - timedelta(weeks=7)
    weekly = _run(store, Period(weeks_from, current.end), "vendas", ["faturamento_bruto", "pedidos", "ticket_medio"], ["semana"],
                  workspace_id=workspace_id, profile_id=profile_id)
    data_from = date.fromisoformat(sales_range["from"]) if sales_range else None
    data_to = date.fromisoformat(sales_range["to"]) if sales_range else None
    weeks = []
    for row in sorted(weekly["rows"], key=lambda r: r["keys"]["semana"] or ""):
        start = date.fromisoformat(row["keys"]["semana"])
        end = start + timedelta(days=6)
        covered_end = min(end, current.end, data_to or end)
        covered_start = max(start, data_from or start)
        days = (covered_end - covered_start).days + 1
        weeks.append({"week_start": start.isoformat(), "days": days, "partial": days < 7, **row["values"]})

    # Produtos e anúncios: quem mais subiu e mais caiu (faturamento por anúncio, mesmo critério dos dois lados).
    by_listing_cur = _run(store, current.period, "vendas", ["faturamento_bruto", "unidades"], ["anuncio"], workspace_id=workspace_id, profile_id=profile_id)
    by_listing_prev = _run(store, previous.period, "vendas", ["faturamento_bruto", "unidades"], ["anuncio"], workspace_id=workspace_id, profile_id=profile_id)
    prev_map = {r["keys"]["anuncio"]: r for r in by_listing_prev["rows"]}
    labels = {r["keys"]["anuncio"]: r.get("label") for r in by_listing_prev["rows"]}
    labels.update({r["keys"]["anuncio"]: r.get("label") for r in by_listing_cur["rows"]})
    deltas = []
    seen = set()
    for r in by_listing_cur["rows"]:
        key = r["keys"]["anuncio"]
        if not key:
            continue
        seen.add(key)
        now_v = _d(r["values"]["faturamento_bruto"]) or ZERO
        before_v = _d((prev_map.get(key) or {"values": {}})["values"].get("faturamento_bruto")) or ZERO
        deltas.append((now_v - before_v, key, now_v, before_v))
    for key, r in prev_map.items():
        if key and key not in seen:
            before_v = _d(r["values"]["faturamento_bruto"]) or ZERO
            deltas.append((-before_v, key, ZERO, before_v))

    def mover(item: tuple[Decimal, str, Decimal, Decimal]) -> dict[str, Any]:
        change, key, now_v, before_v = item
        return {"listing_id": key, "title": labels.get(key), "current": _s(now_v), "previous": _s(before_v),
                "change_abs": _s(change), "change_pct": _s(_pct(change, before_v)) if before_v else None}

    deltas.sort(key=lambda x: x[0])
    drops = [mover(x) for x in deltas[:5] if x[0] < 0]
    gains = [mover(x) for x in reversed(deltas[-5:]) if x[0] > 0]
    if not comparison["available"]:
        drops, gains = [], []  # dois recortes de dias desconhecidos: "quem mais caiu" seria ruído do arquivo

    # Ads: anúncios com gasto, sem venda própria e sem receita atribuída no período (só com relatório
    # alinhado ao período). Anúncio sem venda própria mas com receita atribuída trouxe venda de outro
    # anúncio e fica fora desta lista.
    # Amostra: com a conversão dos cliques da conta, quantos cliques fazem esperar 2+ vendas. Abaixo disso, zero
    # venda é o resultado mais provável mesmo para um anúncio bom — não é motivo para pausar.
    spend_without_sales: list[dict[str, Any]] = []
    min_clicks: Decimal | None = None
    # Sem Ads no período, ou com Ads e vendas cobrindo dias diferentes, não se sabe se o anúncio vendeu: a lista
    # fica indisponível (total e contagens nulos, com o motivo), nunca "R$ 0,00 em 0 anúncios".
    without_sales_evaluated = ads_ok and bool(alignment.get("aligned"))
    if not ads_ok:
        without_sales_reason: str | None = (
            "Nenhum relatório de Ads cabe inteiro neste período: sem gasto por anúncio, não há como apontar gasto sem venda."
        )
    elif not without_sales_evaluated:
        without_sales_reason = (
            f"Os Ads cobrem {_br(alignment.get('ads_from'))} a {_br(alignment.get('ads_to'))} e as vendas publicadas "
            "não cobrem exatamente esses dias: sem as vendas do mesmo período, não dá para saber se o anúncio vendeu. "
            "Escolha o período dos Ads no seletor do topo."
        )
    else:
        without_sales_reason = None
    if without_sales_evaluated:
        by_ad = _run(store, current.period, "vendas_x_ads", ["gasto_ads", "faturamento_bruto", "receita_ads", "cliques", "pedidos_ads"],
                     ["anuncio"], workspace_id=workspace_id, profile_id=profile_id)
        clicks_total = sum((_d(r["values"].get("cliques")) or ZERO for r in by_ad["rows"]), ZERO)
        orders_total = sum((_d(r["values"].get("pedidos_ads")) or ZERO for r in by_ad["rows"]), ZERO)
        if clicks_total > 0 and orders_total > 0:
            min_clicks = (EXPECTED_SALES_TO_JUDGE * clicks_total / orders_total).to_integral_value(rounding=ROUND_CEILING)
        for r in by_ad["rows"]:
            spent = _d(r["values"].get("gasto_ads")) or ZERO
            sold = _d(r["values"].get("faturamento_bruto")) or ZERO
            attributed = _d(r["values"].get("receita_ads")) or ZERO
            clicks = _d(r["values"].get("cliques"))
            if spent > 0 and sold == 0 and attributed == 0:
                spend_without_sales.append({
                    "listing_id": r["keys"]["anuncio"], "title": r.get("label"), "spend": _s(spent),
                    "attributed_revenue": r["values"].get("receita_ads"), "clicks": None if clicks is None else str(int(clicks)),
                    "enough_clicks": bool(min_clicks is not None and clicks is not None and clicks >= min_clicks),
                })
        spend_without_sales.sort(key=lambda x: (not x["enough_clicks"], -Decimal(x["spend"])))
    wasted = sum((Decimal(x["spend"]) for x in spend_without_sales), ZERO)
    judged = [x for x in spend_without_sales if x["enough_clicks"]]
    wasted_judged = sum((Decimal(x["spend"]) for x in judged), ZERO)

    budget = ads_budget(store, workspace_id=workspace_id, profile_id=profile_id, month=current.end.isoformat()[:7])

    # Pendências de dados: uma linha por motivo, com o que fica de fora e onde resolver.
    gaps: list[dict[str, Any]] = []
    if scope_cur["reference_failed"] or scope_cur["head_missing"] or scope_cur["holes"]:
        gaps.append({
            "id": "vendas_incompletas",
            "title": "Vendas incompletas",
            "detail": " ".join(scope_cur["reasons"]),
            "blocks": "Faturamento do período, comparação, TACOS e o que sobra depois de Ads.",
            "view": "import",
            "action": "Importar as vendas do período inteiro",
        })
    cost = _cost_coverage(store, current, workspace_id, profile_id)
    coverage_pct = _d(cost["coverage_pct"])
    if coverage_pct is None or coverage_pct < 100:
        gaps.append({
            "id": "custo_produto",
            "title": "Custo do produto",
            "detail": (f"{_num(cost['coverage_pct'] or '0', 0)}% do faturamento tem custo. {cost['skus_without_cost']} SKUs sem custo; "
                       f"os {cost['skus_for_80pct_of_gap']} maiores somam 80% do faturamento sem custo."),
            "blocks": "Margem por produto, lucro do mês e ROAS de equilíbrio.",
            "view": "planning",
            "action": "Informar custos",
        })
    declared = getattr(company_profile, "tax_regime", "not_declared") != "not_declared" and getattr(company_profile, "effective_tax_rate_percent", None) is not None
    if not declared:
        gaps.append({
            "id": "imposto",
            "title": "Imposto da empresa",
            "detail": "Regime e alíquota efetiva não informados.",
            "blocks": "Resultado após imposto e lucro da empresa.",
            "view": "company",
            "action": "Informar imposto",
        })
    if not ads_ok:
        excluded = cross.get("ads_excluded_periods") or []
        gaps.append({
            "id": "ads_periodo",
            "title": "Ads no período",
            "detail": (f"O relatório de Ads publicado ({', '.join(_br(e['from']) + ' a ' + _br(e['to']) for e in excluded)}) não cabe inteiro neste período."
                       if excluded else "Nenhum relatório de Product Ads publicado para este período."),
            "blocks": "Gasto, TACOS e o que sobra depois de Ads.",
            "view": "import",
            "action": "Importar Ads" if not excluded else "Usar o período dos Ads",
            "suggested_period": excluded[0] if excluded else None,
        })
    if comparison["basis"] == "media_diaria" and comparison["previous_days_covered"] < comparison["previous_days"]:
        gaps.append({
            "id": "anterior_parcial",
            "title": "Período anterior incompleto",
            "detail": (f"A base de vendas cobre {comparison['previous_days_covered']} de {comparison['previous_days']} dias de "
                       f"{previous.label} (começa em {_br(date.fromisoformat(sales_range['from']))}). Faturamento, pedidos, "
                       "unidades e repasse são comparados pela média por dia; os totais do período anterior ficam menores."
                       if sales_range else ""),
            "blocks": "Comparação de totais com o período anterior.",
            "view": "import",
            "action": "Importar vendas do período anterior inteiro",
        })
    if data_to and current.end > data_to:
        gaps.append({
            "id": "vendas_atualizadas",
            "title": "Vendas atualizadas",
            "detail": f"As vendas publicadas vão até {_br(data_to)}; o período escolhido vai até {_br(current.end)}.",
            "blocks": "Comparação justa com o período anterior.",
            "view": "import",
            "action": "Importar vendas",
        })

    actions = []
    if judged:
        rest = wasted - wasted_judged
        actions.append({
            "id": "gasto_sem_venda",
            "area": "Ads",
            "title": f"{len(judged)} anúncios gastaram {_money(wasted_judged)} com cliques suficientes e nenhuma venda",
            "detail": (f"Tirar da campanha ou revisar preço e foto. Critério: {_br_int(min_clicks)}+ cliques (com a conversão "
                       "dos cliques da conta, 2 vendas esperadas), nenhuma venda do anúncio e nenhuma receita atribuída."
                       + (f" Outros {len(spend_without_sales) - len(judged)} anúncios somam {_money(rest)} sem venda, mas com "
                          "poucos cliques para concluir: não pause por isso." if rest > 0 else "")),
            "view": "ads-listings",
        })
    elif spend_without_sales:
        actions.append({
            "id": "gasto_sem_venda_amostra",
            "area": "Ads",
            "title": f"{len(spend_without_sales)} anúncios somam {_money(wasted)} sem venda, todos com poucos cliques",
            "detail": (f"Nenhum chegou a {_br_int(min_clicks)} cliques, o necessário para esperar 2 vendas com a conversão da conta. "
                       "Zero venda com poucos cliques é o resultado normal: acompanhe, não pause."
                       if min_clicks is not None else "Sem cliques e vendas por Ads suficientes para medir a conversão da conta."),
            "view": "ads-listings",
        })
    status = budget["totals"]["status"]
    if status in ("acima_do_ritmo", "estourou"):
        actions.append({
            "id": "verba",
            "area": "Ads",
            "title": "Gasto de Ads acima da verba do mês" if status == "estourou" else "Gasto de Ads no ritmo de passar da verba",
            "detail": f"Gasto {_money(budget['totals']['spend'])} · projeção {_money(budget['totals']['projection'])} · verba {_money(budget['totals']['budget'])}.",
            "view": "ads-budget",
        })
    elif status == "sem_dados" or budget["totals"]["budget"] is None:
        actions.append({
            "id": "verba_sem_plano",
            "area": "Ads",
            "title": "Sem verba de Ads definida para o mês",
            "detail": "Defina a verba por campanha para acompanhar o ritmo do gasto.",
            "view": "ads-budget",
        })
    # Regras de verba por marca do mês do fim do período (teto e piso).
    from backend.app.analytics import brand_budget as brands_module

    brand_rows = brands_module.brand_budget(store, workspace_id=workspace_id, profile_id=profile_id,
                                            month=current.end.isoformat()[:7])["rows"]
    labels_status = {"abaixo_do_piso": "abaixo do piso", "passou_do_teto": "passou do limite", "vai_passar_do_teto": "vai passar do limite"}
    off_rule = [r for r in brand_rows if r["status"] in labels_status]
    if off_rule:
        parts = []
        for r in off_rule[:4]:
            detail = labels_status[r["status"]]
            if r["status"] == "abaixo_do_piso" and r["to_floor"]:
                detail += f" (faltam {_money(r['to_floor'])})"
            elif r["room_to_cap"] and r["room_to_cap"].startswith("-"):
                detail += f" ({_money(r['room_to_cap'][1:])} acima)"
            parts.append(f"{r['brand']}: {detail}")
        actions.insert(0, {
            "id": "verba_marca",
            "area": "Ads",
            "title": f"{len(off_rule)} marca(s) fora da regra de verba",
            "detail": "; ".join(parts) + ".",
            "view": "ads-brand",
        })

    cancel = _d(kpis["cancelamento_pct"]["current"])
    cancel_prev = _d(kpis["cancelamento_pct"]["previous"])
    orders_now = _d(kpis["pedidos"]["current"]) or ZERO
    orders_before = _d(kpis["pedidos"]["previous"]) or ZERO
    # Só com amostra mínima dos dois lados (50 pedidos) e alta de mais de 2 pontos percentuais.
    if cancel is not None and cancel_prev is not None and cancel > cancel_prev + 2 and min(orders_now, orders_before) >= 50:
        actions.append({
            "id": "cancelamento",
            "area": "Vendas",
            "title": f"Cancelamento/devolução subiu para {_num(cancel, 1)}% (antes {_num(cancel_prev, 1)}%)",
            "detail": "Ver por status e por produto em Vendas › Cancelamentos.",
            "view": "sales-cancel",
        })
    if drops:
        top = drops[0]
        actions.append({
            "id": "queda_produto",
            "area": "Produtos",
            "title": f"Maior queda: {top['title'] or top['listing_id']} ({_money(top['change_abs'])})",
            "detail": "Comparado ao período anterior. Os cinco que mais caíram estão no fim desta página; todos em Vendas › Produtos e SKUs.",
            "view": "sales-products",
        })

    return {
        "status": "ok",
        "period": current.as_dict(),
        "previous_period": previous.as_dict(),
        "period_source": "escolhido" if period is not None and (period.date_from or period.date_to) else "mes_da_ultima_venda",
        "sales_range": sales_range,
        "kpis": kpis,
        "ads": ads_block,
        "margin": margin,
        "weeks": weeks,
        "products": {"gains": gains, "drops": drops},
        "spend_without_sales": spend_without_sales[:8],
        "spend_without_sales_status": "evaluated" if without_sales_evaluated else "unavailable",
        "spend_without_sales_reason": without_sales_reason,
        "spend_without_sales_total": _s(wasted) if without_sales_evaluated else None,
        "spend_without_sales_count": len(spend_without_sales) if without_sales_evaluated else None,
        "spend_without_sales_judged_total": _s(wasted_judged) if without_sales_evaluated else None,
        "spend_without_sales_judged_count": len(judged) if without_sales_evaluated else None,
        "spend_without_sales_min_clicks": None if min_clicks is None else str(int(min_clicks)),
        "budget": {"month": budget["month"], "totals": budget["totals"], "coverage": budget["ads_coverage"]},
        "actions": actions,
        "data_gaps": gaps,
        "comparison": comparison,
        "sales_scope": {"current": scope_cur, "previous": scope_prev},
        "cost_coverage": cost,
        "currency": "BRL",
    }
