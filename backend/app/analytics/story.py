"""História do mês: a análise do mês contada em capítulos, com números calculados aqui e texto gerado por regra.

Nada é escrito por modelo de linguagem: cada frase é um molde preenchido com valores dos relatórios publicados,
e só aparece quando o dado que ela afirma existe. Os gráficos recebem séries já agregadas (o frontend só desenha).

Capítulos:
1. Manchete — a variação do faturamento, o que a puxou e a maior tensão do mês (onde o dinheiro escapa).
2. O que aconteceu — faturamento por semana e os indicadores contra o período anterior.
3. Por que mudou — decomposição exata da variação em efeito volume (pedidos) e efeito ticket, e os anúncios que
   mais subiram e caíram.
4. Para onde vai cada R$ 100 — de faturamento bruto até a sobra antes do custo do produto (cascata).
5. Ads — curva de concentração (gasto acumulado × receita atribuída acumulada, anúncios do menor ao maior ACOS).
6. Marcas — participação no faturamento contra participação no investimento.
7. O que fazer agora — ações ordenadas pelo valor em jogo.
8. Quanto confiar — cobertura, lacunas e premissas (imposto, margem, custo do produto).
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics import brand_budget as brands_module
from backend.app.analytics import cpc_control, management
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period

ZERO = Decimal(0)
HUNDRED = Decimal(100)
MONTHS = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")


def _d(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    return Decimal(str(value))


def _s(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _div(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den


def num(value: Decimal | str | None, places: int = 0) -> str:
    """Número em formato brasileiro (1.234,5)."""
    if value is None:
        return "—"
    q = Decimal(str(value)).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    text = f"{abs(q):,.{places}f}".replace(",", "§").replace(".", ",").replace("§", ".")
    return f"-{text}" if q < 0 else text


def money(value: Decimal | str | None, compact: bool = True) -> str:
    """R$ em texto corrido: acima de R$ 10 mil vira "R$ 250,2 mil"; negativo vira "−R$ 159,87"."""
    if value is None:
        return "—"
    v = Decimal(str(value))
    sign = "−" if v < 0 else ""
    v = abs(v)
    if compact and v >= 10_000:
        return f"{sign}R$ {num(v / 1000, 1)} mil"
    return f"{sign}R$ {num(v, 2)}"


def pct(value: Decimal | str | None, places: int = 1) -> str:
    return "—" if value is None else f"{num(value, places)}%"


def _month_label(month: str) -> str:
    return f"{MONTHS[int(month[5:7]) - 1]} de {month[:4]}"


def _period_name(period: dict[str, Any]) -> str:
    """Nome do período: o mês por extenso quando é um mês inteiro; senão as datas."""
    start, end = date.fromisoformat(period["from"]), date.fromisoformat(period["to"])
    if start.day == 1 and end.day == calendar.monthrange(end.year, end.month)[1] and (start.year, start.month) == (end.year, end.month):
        return MONTHS[start.month - 1]
    return str(period.get("label") or f"{start:%d/%m} a {end:%d/%m}")


def _pareto(store: LocalStore, workspace_id: str, profile_id: str, start: date, end: date) -> dict[str, Any] | None:
    """Curva gasto acumulado × receita atribuída acumulada, anúncios do menor para o maior ACOS (sem venda no fim)."""
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=start.isoformat(), end_date=end.isoformat())
    by_listing: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
    for fact in facts:
        key = str(fact.get("ad_id") or "")
        by_listing[key][0] += _d(fact.get("spend")) or ZERO
        by_listing[key][1] += _d(fact.get("total_attributed_revenue")) or ZERO
    rows = [(s, r) for s, r in by_listing.values() if s > 0 or r > 0]
    total_spend = sum((s for s, _ in rows), ZERO)
    total_revenue = sum((r for _, r in rows), ZERO)
    if not rows or total_spend <= 0 or total_revenue <= 0:
        return None
    ordered = sorted(rows, key=lambda x: (x[1] == 0, x[0] / x[1] if x[1] else ZERO))
    points: list[dict[str, str | None]] = [{"spend_pct": "0", "revenue_pct": "0"}]
    cum_s = cum_r = ZERO
    marker = None
    step = max(1, len(ordered) // 80)
    for index, (spend, revenue) in enumerate(ordered, start=1):
        cum_s += spend
        cum_r += revenue
        if marker is None and cum_r >= total_revenue * Decimal("0.9"):
            marker = {"spend_pct": _s(cum_s * HUNDRED / total_spend, "0.1"), "revenue_pct": _s(cum_r * HUNDRED / total_revenue, "0.1"),
                      "listings": index}
        if index % step == 0 or index == len(ordered):
            points.append({"spend_pct": _s(cum_s * HUNDRED / total_spend, "0.1"),
                           "revenue_pct": _s(cum_r * HUNDRED / total_revenue, "0.1")})
    zero_sale = [s for s, r in rows if r == 0]
    return {
        "points": points,
        "marker_90": marker,
        "listings": len(rows),
        "no_sale_listings": len(zero_sale),
        "no_sale_spend": _s(sum(zero_sale, ZERO)),
        "no_sale_spend_pct": _s(_div(sum(zero_sale, ZERO) * HUNDRED, total_spend), "0.1"),
    }


def month_story(store: LocalStore, *, workspace_id: str, profile_id: str, month: str | None,
                company_profile: Any) -> dict[str, Any]:
    if not store.get_order_lines_date_range(workspace_id, profile_id):
        return {"status": "empty", "month": month,
                "message": "Nenhuma venda publicada ainda. Importe o relatório de vendas em Custos e dados › Importar planilhas."}
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    year, mon = int(chosen[:4]), int(chosen[5:7])
    start = date(year, mon, 1)
    end = date(year, mon, calendar.monthrange(year, mon)[1])
    summary = management.summary(store, period=Period(start, end), workspace_id=workspace_id, profile_id=profile_id,
                                 company_profile=company_profile)
    if summary.get("status") != "ok":
        return {"status": "empty", "month": chosen, "message": summary.get("message")}
    cpc = cpc_control.cpc_control(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)
    sug = cpc["suggestion"]
    brands = brands_module.brand_budget(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)
    pareto = _pareto(store, workspace_id, profile_id, start, end)

    k = summary["kpis"]
    comparison = summary["comparison"]
    per_day = comparison.get("basis") == "media_diaria"
    cur_days = comparison.get("current_days_covered") or 0
    prev_days = comparison.get("previous_days_covered") or 0
    label = _month_label(chosen)
    prev_label = _period_name(summary["previous_period"])

    gross = _d(k["faturamento_bruto"]["current"])
    gross_prev = _d(k["faturamento_bruto"]["previous"])
    orders = _d(k["pedidos"]["current"])
    orders_prev = _d(k["pedidos"]["previous"])
    growth = _d(k["faturamento_bruto"].get("change_pct"))

    # ---------------- 3. Por que mudou: volume × ticket (exato: ΔF = ΔP·T0 + ΔT·P1) ----------------
    why: dict[str, Any] = {"available": False}
    if None not in (gross, gross_prev, orders, orders_prev) and orders and orders_prev:
        assert gross is not None and gross_prev is not None and orders is not None and orders_prev is not None
        if per_day and cur_days and prev_days:
            f1, f0, p1, p0 = gross / cur_days, gross_prev / prev_days, orders / cur_days, orders_prev / prev_days
            unit = "por dia"
        else:
            f1, f0, p1, p0 = gross, gross_prev, orders, orders_prev
            unit = "no mês"
        t1, t0 = f1 / p1, f0 / p0
        volume = (p1 - p0) * t0
        ticket = (t1 - t0) * p1
        total = f1 - f0
        driver = "volume" if abs(volume) >= abs(ticket) else "ticket"
        why = {
            "available": True, "unit": unit, "start": _s(f0), "volume_effect": _s(volume), "ticket_effect": _s(ticket),
            "end": _s(f1), "total_change": _s(total), "driver": driver,
            "orders_change_pct": _s(_div((p1 - p0) * HUNDRED, p0), "0.1"),
            "ticket_change_pct": _s(_div((t1 - t0) * HUNDRED, t0), "0.1"),
            "ticket_now": _s(t1), "ticket_before": _s(t0),
        }

    # ---------------- 4. Para onde vai cada R$ 100 ----------------
    fee = _d(k["tarifa_pct"]["current"])
    freight = _d(k["frete_pct"]["current"])
    repasse = _d(k["repasse_pct"]["current"])
    tacos = _d(summary["ads"].get("tacos"))
    tax_rate = getattr(company_profile, "effective_tax_rate_percent", None)
    flow: list[dict[str, Any]] = []
    if None not in (fee, freight, repasse):
        assert fee is not None and freight is not None and repasse is not None
        other = HUNDRED - fee - freight - repasse
        flow = [
            {"id": "faturamento", "label": "Faturamento bruto", "value": "100.00", "kind": "total"},
            {"id": "tarifa", "label": "Tarifa do Mercado Livre", "value": _s(-fee), "kind": "out"},
            {"id": "frete", "label": "Frete pago por você", "value": _s(-freight), "kind": "out"},
            {"id": "outros", "label": "Cancelamentos, devoluções e ajustes", "value": _s(-other), "kind": "out"},
            {"id": "repasse", "label": "Chega na sua conta", "value": _s(repasse), "kind": "total"},
        ]
        left = repasse
        if tacos is not None:
            flow.append({"id": "ads", "label": "Ads", "value": _s(-tacos), "kind": "out"})
            left -= tacos
        recognized_share = _div(_d(sug.get("recognized_revenue")), _d(sug.get("gross_revenue")))
        if tax_rate is not None and recognized_share is not None:
            # Imposto sobre a venda reconhecida (sem canceladas e devolvidas), levado à base de R$ 100 brutos.
            tax_on_gross = tax_rate * recognized_share
            flow.append({"id": "imposto", "label": "Imposto", "value": _s(-tax_on_gross), "kind": "out"})
            left -= tax_on_gross
        else:
            flow.append({"id": "imposto", "label": "Imposto (não informado)", "value": None, "kind": "unknown"})
        coverage = _d(summary["cost_coverage"].get("coverage_pct"))
        flow.append({"id": "cmv", "label": "Custo do produto" + (" (não cadastrado)" if not coverage else f" ({num(coverage, 0)}% cadastrado)"),
                     "value": None, "kind": "unknown"})
        flow.append({"id": "sobra", "label": "Sobra antes do custo do produto", "value": _s(left), "kind": "total"})

    # ---------------- 6. Marcas: % do faturamento × % do investimento ----------------
    brand_rows = [r for r in brands["rows"] if r.get("brand")]
    revenue_total = sum((_d(r.get("revenue_month")) or ZERO for r in brand_rows), ZERO)
    spend_total = sum((_d(r.get("spend")) or ZERO for r in brand_rows), ZERO)
    brand_chart = []
    for r in brand_rows:
        rev = _d(r.get("revenue_month")) or ZERO
        sp = _d(r.get("spend")) or ZERO
        if rev <= 0 and sp <= 0:
            continue
        brand_chart.append({
            "brand": r["brand"], "revenue_share": _s(_div(rev * HUNDRED, revenue_total), "0.1"),
            "spend_share": _s(_div(sp * HUNDRED, spend_total), "0.1"), "revenue": _s(rev), "spend": _s(sp),
            "tacos": r.get("tacos"),
        })
    brand_chart.sort(key=lambda x: Decimal(x["revenue_share"] or "0"), reverse=True)
    brand_chart = brand_chart[:10]
    over = sorted(
        (b for b in brand_chart if b["brand"] != "Sem marca" and Decimal(b["spend_share"] or "0") >= 5),
        key=lambda b: Decimal(b["spend_share"] or "0") - Decimal(b["revenue_share"] or "0"), reverse=True,
    )

    # ---------------- 7. O que fazer agora (valor em jogo) ----------------
    actions: list[dict[str, Any]] = []
    wasted = _d(summary.get("spend_without_sales_total"))
    if wasted and wasted > 0:
        actions.append({
            "id": "gasto_sem_venda", "impact": _s(wasted), "impact_label": "por mês",
            "title": f"Pausar ou revisar os anúncios que gastaram {money(wasted)} sem vender",
            "detail": f"{summary.get('spend_without_sales_count') or len(summary.get('spend_without_sales') or [])} anúncios com gasto, "
                      "nenhuma venda própria e nenhuma receita atribuída no mês.",
            "view": "ads-listings",
        })
    over_max = []
    for row in cpc["campaigns"]:
        acos_max = _d(row.get("acos_max"))
        spend = _d(row.get("spend")) or ZERO
        revenue = _d(row.get("attributed_revenue")) or ZERO
        if row["recommendation"]["action"] == "subir_roas_objetivo" and acos_max is not None:
            excess = spend - revenue * acos_max / HUNDRED
            if excess > 0:
                over_max.append((excess, row))
    if over_max:
        excess_total = sum((e for e, _ in over_max), ZERO)
        names = ", ".join((r.get("display_name") or r["campaign"]) for _, r in sorted(over_max, key=lambda x: x[0], reverse=True)[:3])
        actions.append({
            "id": "acos_acima", "impact": _s(excess_total), "impact_label": "acima do ACOS máximo",
            "title": f"Subir o ROAS objetivo de {len(over_max)} campanha(s) com ACOS acima do máximo",
            "detail": f"{names}. O valor é o gasto além do que o ACOS máximo ({cpc['acos_max_source'] or 'sem fonte'}) permitiria.",
            "view": "ads-cpc",
        })
    scale = [r for r in cpc["campaigns"] if r["recommendation"]["action"] in ("aumentar_orcamento", "baixar_roas_objetivo")]
    if scale:
        spend_scale = sum((_d(r.get("spend")) or ZERO for r in scale), ZERO)
        actions.append({
            "id": "escalar", "impact": None, "impact_label": None,
            "title": f"Dar mais alcance a {len(scale)} campanha(s) com ACOS folgado",
            "detail": "Baixar o ROAS objetivo (até 25% por vez) ou aumentar o orçamento onde ele acaba antes do dia: "
                      + ", ".join((r.get("display_name") or r["campaign"]) for r in scale[:4])
                      + f". Hoje elas investem {money(spend_scale)} no mês.",
            "view": "ads-cpc",
        })
    cost = summary["cost_coverage"]
    if (_d(cost.get("coverage_pct")) or ZERO) < 95:
        actions.append({
            "id": "custo", "impact": None, "impact_label": None,
            "title": f"Cadastrar o custo dos {cost.get('skus_for_80pct_of_gap') or '—'} SKUs que somam 80% do faturamento sem custo",
            "detail": "Sem custo do produto não há lucro por produto nem por campanha, e o ACOS sugerido é só referência de eficiência.",
            "view": "planning",
        })
    for item in summary.get("actions") or []:
        if item["id"] in ("verba_marca", "cancelamento", "queda_produto"):
            detail = item["detail"]
            if item["id"] == "queda_produto":
                detail = f"Contra {_period_name(summary['previous_period'])}. Os que mais caíram estão no capítulo 2; todos em Vendas › Produtos e SKUs."
            actions.append({"id": item["id"], "impact": None, "impact_label": None, "title": item["title"],
                            "detail": detail, "view": item["view"]})
    actions.sort(key=lambda a: Decimal(a["impact"]) if a["impact"] else ZERO, reverse=True)

    # ---------------- 1. Manchete ----------------
    attributed_share = _d(sug.get("attributed_share_pct"))
    reference = sug.get("reference") or {}
    tension = None
    if reference.get("above_spend_share_pct") and Decimal(reference["above_spend_share_pct"]) >= 30:
        tension = (f"mas {pct(reference['above_spend_share_pct'], 0)} do investimento em Ads foi para anúncios que "
                   f"trouxeram {pct(reference['above_revenue_share_pct'], 0)} da receita atribuída")
    elif wasted and gross and wasted > gross * Decimal("0.005"):
        tension = f"mas {money(wasted)} em Ads foram para anúncios que não venderam nada"
    elif over_max:
        tension = f"mas {len(over_max)} campanha(s) gastaram acima do ACOS máximo"
    direction = None
    if growth is not None:
        direction = "cresceu" if growth > 0 else "caiu" if growth < 0 else "ficou estável"
    driver_text = None
    if why.get("available"):
        if why["driver"] == "volume":
            driver_text = "com mais pedidos" if Decimal(why["volume_effect"]) > 0 else "com menos pedidos"
        else:
            driver_text = "com ticket maior" if Decimal(why["ticket_effect"]) > 0 else "com ticket menor"
    month_name = MONTHS[mon - 1]
    if direction and growth is not None:
        title = f"O faturamento de {month_name} {direction} {pct(abs(growth), 0)}{' por dia' if per_day else ''}"
        if driver_text and direction != "ficou estável":
            title += f" {driver_text}"
    else:
        title = f"{month_name.capitalize()}: {money(gross)} em vendas"
    if tension:
        title += f" — {tension}"
    subtitle_parts = [f"Faturamento de {money(gross)} em {num(orders)} pedidos"]
    if summary["ads"].get("spend"):
        subtitle_parts.append(
            f"Ads investiu {money(summary['ads']['spend'])} (TACOS {pct(summary['ads'].get('tacos'), 2)}) e trouxe "
            f"{pct(attributed_share, 0)} do faturamento em vendas atribuídas"
        )
    if actions:
        subtitle_parts.append(f"Primeiro passo: {actions[0]['title'][0].lower()}{actions[0]['title'][1:]}")
    headline = {"title": title, "subtitle": ". ".join(subtitle_parts) + "."}

    # ---------------- 2. O que aconteceu ----------------
    weeks = summary["weeks"]
    full_weeks = [w for w in weeks if not w.get("partial") and w.get("faturamento_bruto")]
    best = max(full_weeks, key=lambda w: Decimal(w["faturamento_bruto"])) if full_weeks else None
    happened_text = []
    if growth is not None:
        happened_text.append(
            f"O faturamento foi de {money(gross)}, {pct(abs(growth), 1)} {'acima' if growth >= 0 else 'abaixo'} de {prev_label}"
            + (f" na média por dia (a base de vendas de {prev_label} cobre {prev_days} dias)" if per_day else "") + "."
        )
    ticket_kpi = k["ticket_medio"]
    if ticket_kpi.get("current"):
        happened_text.append(
            f"Foram {num(orders)} pedidos e {num(k['unidades']['current'])} unidades, com ticket médio de {money(ticket_kpi['current'], compact=False)}."
        )
    if best:
        happened_text.append(f"A melhor semana completa começou em {date.fromisoformat(best['week_start']).strftime('%d/%m')}, "
                             f"com {money(best['faturamento_bruto'])}.")
    cancel = k["cancelamento_pct"]
    if cancel.get("current") is not None:
        change = _d(cancel.get("change_pp"))
        happened_text.append(f"Cancelamentos e devoluções ficaram em {pct(cancel['current'], 1)} dos pedidos"
                             + (f" ({'+' if change > 0 else ''}{num(change, 1)} p.p.)" if change is not None else "") + ".")

    # ---------------- texto dos demais capítulos ----------------
    why_text: list[str] = []
    if why.get("available"):
        unit = why["unit"]
        why_text.append(
            f"{'Por dia, o' if unit == 'por dia' else 'O'} faturamento {'subiu' if Decimal(why['total_change']) >= 0 else 'caiu'} "
            f"{money(abs(Decimal(why['total_change'])))}: "
            f"{money(why['volume_effect'])} vieram de {'mais' if Decimal(why['volume_effect']) >= 0 else 'menos'} pedidos "
            f"({'+' if Decimal(why['orders_change_pct'] or '0') >= 0 else ''}{pct(why['orders_change_pct'])}{' por dia' if unit == 'por dia' else ''}) e "
            f"{money(why['ticket_effect'])} do ticket médio ({money(why['ticket_before'], compact=False)} → {money(why['ticket_now'], compact=False)})."
        )
        why_text.append("O crescimento veio de vender mais vezes, não de vender mais caro." if why["driver"] == "volume" and Decimal(why["total_change"]) > 0
                        else "A queda veio de menos pedidos." if why["driver"] == "volume"
                        else "O ticket explica a maior parte da variação.")
    gains, drops = summary["products"]["gains"], summary["products"]["drops"]
    if gains:
        why_text.append(f"Quem mais puxou: {gains[0]['title'] or gains[0]['listing_id']} (+{money(gains[0]['change_abs'])}).")
    if drops:
        why_text.append(f"Quem mais caiu: {drops[0]['title'] or drops[0]['listing_id']} ({money(drops[0]['change_abs'])} contra {prev_label}).")

    flow_text: list[str] = []
    if flow and fee is not None and freight is not None and repasse is not None:
        flow_text.append(f"De cada R$ 100 vendidos, R$ {num(repasse, 2)} chegam à sua conta: a tarifa leva R$ {num(fee, 2)}, "
                         f"o frete R$ {num(freight, 2)} e cancelamentos, devoluções e ajustes R$ {num(HUNDRED - fee - freight - repasse, 2)}.")
        if tacos is not None:
            flow_text.append(f"Ads consome mais R$ {num(tacos, 2)}.")
        tax_step = next((step for step in flow if step["id"] == "imposto" and step["value"] is not None), None)
        if tax_step:
            flow_text.append(f"O imposto ({num(tax_rate, 1)}% sobre a venda reconhecida) leva R$ {num(abs(Decimal(tax_step['value'])), 2)}. "
                             f"Sobram R$ {num(left, 2)} para pagar o produto e o resto da operação.")
            flow_text.append("O custo do produto ainda falta para chegar ao lucro.")
        else:
            flow_text.append("Imposto e custo do produto ainda não entram: sem eles, a sobra não é lucro.")

    ads_text: list[str] = []
    if summary["ads"].get("spend"):
        ads_text.append(f"Ads investiu {money(summary['ads']['spend'])} e o Mercado Ads atribuiu {money(summary['ads']['attributed_revenue'])} "
                        f"em vendas: ACOS {pct(summary['ads'].get('acos'), 2)}, TACOS {pct(summary['ads'].get('tacos'), 2)}.")
    if pareto and pareto.get("marker_90"):
        m = pareto["marker_90"]
        ads_text.append(f"{pct(m['revenue_pct'], 0)} da receita atribuída veio de {m['listings']} anúncios que usaram {pct(m['spend_pct'], 0)} "
                        f"do investimento. Os outros {pct(Decimal(100) - Decimal(m['spend_pct']), 0)} trouxeram "
                        f"{pct(Decimal(100) - Decimal(m['revenue_pct']), 0)}.")
        if pareto["no_sale_listings"]:
            ads_text.append(f"{num(pareto['no_sale_listings'])} anúncios receberam {money(pareto['no_sale_spend'])} "
                            f"({pct(pareto['no_sale_spend_pct'], 0)} do investimento) e não tiveram nenhuma venda atribuída.")
    ads_text.append(f"ACOS máximo em uso: {pct(cpc['account'].get('acos_max'), 2)} ({cpc.get('acos_max_source') or 'sem fonte'}). "
                    + ("Ele vem da margem das vendas." if sug.get("basis") == "margem" else
                       "Sem custo do produto, é referência de eficiência e não limite de lucro." if sug.get("basis") == "eficiencia" else ""))

    brand_text: list[str] = []
    if over:
        top = over[0]
        brand_text.append(f"{top['brand']} recebe {pct(top['spend_share'], 0)} do investimento e responde por {pct(top['revenue_share'], 0)} do faturamento.")
        under = sorted((b for b in brand_chart if b["brand"] != "Sem marca"),
                       key=lambda b: Decimal(b["revenue_share"] or "0") - Decimal(b["spend_share"] or "0"), reverse=True)
        if under and under[0]["brand"] != top["brand"]:
            brand_text.append(f"No outro extremo, {under[0]['brand']} faz {pct(under[0]['revenue_share'], 0)} do faturamento com "
                              f"{pct(under[0]['spend_share'], 0)} do investimento.")
        brand_text.append("Mais investimento que faturamento não é erro por si: pode ser marca em lançamento. "
                          "Sem ser intencional, é onde a verba rende menos.")

    trust: list[dict[str, Any]] = [
        {"id": g["id"], "title": g["title"], "detail": g["detail"], "blocks": g.get("blocks"), "view": g.get("view"),
         "action": g.get("action")}
        for g in summary.get("data_gaps") or []
    ]

    return {
        "status": "ok",
        "month": chosen,
        "label": label,
        "previous_label": prev_label,
        "comparison": comparison,
        "headline": headline,
        "kpis": {
            "gross": {"value": _s(gross), "change_pct": k["faturamento_bruto"].get("change_pct"), "basis": "media_diaria" if per_day else "total"},
            "orders": {"value": k["pedidos"]["current"], "change_pct": k["pedidos"].get("change_pct"), "basis": "media_diaria" if per_day else "total"},
            "ticket": {"value": ticket_kpi.get("current"), "change_pct": ticket_kpi.get("change_pct")},
            "repasse_pct": {"value": k["repasse_pct"]["current"], "change_pp": k["repasse_pct"].get("change_pp")},
            "tacos": {"value": summary["ads"].get("tacos"), "max": sug.get("tacos_max")},
            "acos": {"value": summary["ads"].get("acos"), "max": cpc["account"].get("acos_max"), "source": cpc.get("acos_max_source")},
        },
        "chapters": {
            "happened": {"text": happened_text, "weeks": weeks},
            "why": {"text": why_text, "decomposition": why, "gains": gains[:5], "drops": drops[:5]},
            "flow": {"text": flow_text, "steps": flow},
            "ads": {"text": ads_text, "pareto": pareto, "suggestion_basis": sug.get("basis"),
                    "campaigns": [
                        {"campaign": r.get("display_name") or r["campaign"], "spend": r["spend"], "acos": r["acos"], "acos_max": r["acos_max"],
                         "action": r["recommendation"]["action"]}
                        for r in cpc["campaigns"][:8]
                    ]},
            "brands": {"text": brand_text, "rows": brand_chart},
            "actions": {"items": actions[:6]},
            "trust": {"items": trust, "assumptions": {
                "tax_regime": getattr(company_profile, "tax_regime", None),
                "tax_rate": _s(tax_rate) if tax_rate is not None else None,
                "min_margin": _s(getattr(company_profile, "min_margin_guardrail_percent", None)),
                "packaging": _s(getattr(company_profile, "packaging_cost", None)),
                "cost_coverage_pct": cost.get("coverage_pct"),
            }},
        },
        "currency": "BRL",
    }
