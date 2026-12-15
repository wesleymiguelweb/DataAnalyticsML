"""História do mês: a análise do mês contada em capítulos, com números calculados aqui e texto gerado por regra.

Nada é escrito por modelo de linguagem: cada frase é um molde preenchido com valores dos relatórios publicados,
e só aparece quando o dado que ela afirma existe. Os gráficos recebem séries já agregadas (o frontend só desenha).

Capítulos:
1. Manchete — a variação do faturamento, o que a puxou e a maior tensão do mês (onde o dinheiro escapa).
2. O que aconteceu — faturamento por semana e os indicadores contra o período anterior.
3. Por que mudou — decomposição exata da variação em efeito volume (pedidos) e efeito ticket; o ticket separado em
   unidades por pedido e preço por unidade; visitas e conversão (relatório Desempenho dos produtos); os anúncios que
   mais subiram e caíram.
4. Para onde vai cada R$ 100 — de faturamento bruto até a sobra antes do custo do produto (cascata), com
   cancelamentos, bônus do Mercado Livre e ajustes sem coluna separados.
5. Ads — curva de concentração (gasto acumulado × receita atribuída acumulada, anúncios do menor ao maior ACOS).
6. Marcas — participação no faturamento contra participação no investimento.
7. O que fazer agora — ações ordenadas pelo valor em jogo.
8. Quanto confiar — cobertura, lacunas e premissas (imposto, margem, custo do produto).
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics import (
    account_trend,
    ad_profitability,
    business_intelligence,
    conversion_funnel,
    cpc_control,
    fact_loading,
    management,
    source_reconciliation,
)
from backend.app.analytics import brand_budget as brands_module
from backend.app.analytics import (
    forecast as forecast_module,
)
from backend.app.analytics import traffic as traffic_module
from backend.app.analytics.br_text import money, num, pct
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period
from backend.app.semantic import glossary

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


def _month_label(month: str) -> str:
    return f"{MONTHS[int(month[5:7]) - 1]} de {month[:4]}"


def _period_name(period: dict[str, Any]) -> str:
    """Nome do período: o mês por extenso quando é um mês inteiro; senão as datas."""
    start, end = date.fromisoformat(period["from"]), date.fromisoformat(period["to"])
    if start.day == 1 and end.day == calendar.monthrange(end.year, end.month)[1] and (start.year, start.month) == (end.year, end.month):
        return MONTHS[start.month - 1]
    return str(period.get("label") or f"{start:%d/%m} a {end:%d/%m}")


def _pareto(store: LocalStore, workspace_id: str, profile_id: str, start: date, end: date,
            sold_listings: set[str] | None = None) -> dict[str, Any] | None:
    """Curva gasto acumulado × receita atribuída acumulada, anúncios do menor para o maior ACOS (sem venda no fim)."""
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=start.isoformat(), end_date=end.isoformat())
    by_listing: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO, ZERO, ZERO])
    for fact in facts:
        key = str(fact.get("ad_id") or "")
        by_listing[key][0] += _d(fact.get("spend")) or ZERO
        by_listing[key][1] += _d(fact.get("total_attributed_revenue")) or ZERO
        by_listing[key][2] += _d(fact.get("clicks")) or ZERO
        by_listing[key][3] += _d(fact.get("attributed_orders")) or ZERO
    clicks_total = sum((v[2] for v in by_listing.values()), ZERO)
    orders_total = sum((v[3] for v in by_listing.values()), ZERO)
    # Mesma regra do CPC e do Resumo: só conta como "sem venda" de verdade com cliques que fariam esperar 2+ vendas.
    min_clicks = (management.EXPECTED_SALES_TO_JUDGE * clicks_total / orders_total).to_integral_value(rounding=ROUND_CEILING) \
        if clicks_total > 0 and orders_total > 0 else None
    judged_ids = [key for key, v in by_listing.items()
                  if v[0] > 0 and v[1] == 0 and min_clicks is not None and v[2] >= min_clicks]
    judged_zero = [by_listing[key][0] for key in judged_ids]
    organic = [key for key in judged_ids if sold_listings is not None and key in sold_listings]
    rows = [(v[0], v[1]) for v in by_listing.values() if v[0] > 0 or v[1] > 0]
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
        "no_sale_judged_listings": len(judged_zero),
        "no_sale_judged_spend": _s(sum(judged_zero, ZERO)),
        "no_sale_judged_organic_listings": len(organic) if sold_listings is not None else None,
        "min_clicks": None if min_clicks is None else _s(min_clicks, "1"),
        "ads_conversion_pct": _s(_div(orders_total * HUNDRED, clicks_total)),
    }


def month_story(store: LocalStore, *, workspace_id: str, profile_id: str, month: str | None,
                company_profile: Any) -> dict[str, Any]:
    if not store.get_order_lines_date_range(workspace_id, profile_id):
        has_account = bool(account_trend.account_months(store, workspace_id, profile_id))
        return {"status": "empty", "month": month, "alternative": "account-trend" if has_account else None,
                "message": ("Nenhuma venda publicada ainda. Importe o relatório de vendas em Custos e dados › Importar "
                            "planilhas." + (" Enquanto isso, a Evolução da conta mostra vendas brutas, visitas e "
                                            "conversão mês a mês pelo relatório de desempenho do Mercado Livre."
                                            if has_account else ""))}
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
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=start.isoformat(), date_to=end.isoformat())
    # A planilha de vendas cobre o mês? Mês em andamento pode terminar antes do fim; fora isso, falta de dias
    # ou reprovação na conferência com o relatório de desempenho do ML tira faturamento, TACOS e comparação.
    scope = summary["sales_scope"]["current"]
    in_progress = end >= date.today()
    sales_ok = not (scope["reference_failed"] or scope["head_missing"] or scope["holes"]
                    or (scope["tail_missing"] and not in_progress))
    account = None if sales_ok else _account_month(store, workspace_id, profile_id, chosen)
    sold = {str(x["listing_id"]) for x in lines if x.get("listing_id") and (_d(x.get("line_amount")) or ZERO) > 0}
    pareto = _pareto(store, workspace_id, profile_id, start, end, sold if sales_ok else None)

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
    if sales_ok and None not in (gross, gross_prev, orders, orders_prev) and orders and orders_prev:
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
        units, units_prev = _d(k["unidades"]["current"]), _d(k["unidades"]["previous"])
        ticket_parts = None
        if units and units_prev:
            upo1, upo0 = units / orders, units_prev / orders_prev
            ppu1, ppu0 = gross / units, gross_prev / units_prev
            ticket_parts = {
                "units_per_order": _s(upo1), "units_per_order_before": _s(upo0),
                "units_per_order_change_pct": _s(_div((upo1 - upo0) * HUNDRED, upo0), "0.1"),
                "price_per_unit": _s(ppu1), "price_per_unit_before": _s(ppu0),
                "price_per_unit_change_pct": _s(_div((ppu1 - ppu0) * HUNDRED, ppu0), "0.1"),
            }
        why = {
            "available": True, "unit": unit, "start": _s(f0), "volume_effect": _s(volume), "ticket_effect": _s(ticket),
            "end": _s(f1), "total_change": _s(total), "driver": driver,
            "orders_change_pct": _s(_div((p1 - p0) * HUNDRED, p0), "0.1"),
            "ticket_change_pct": _s(_div((t1 - t0) * HUNDRED, t0), "0.1"),
            "ticket_now": _s(t1), "ticket_before": _s(t0), "ticket_parts": ticket_parts,
        }

    prev_period = summary["previous_period"]
    traffic_now = traffic_module.period_traffic(store, workspace_id, profile_id, start, end)
    traffic_prev = traffic_module.period_traffic(store, workspace_id, profile_id, date.fromisoformat(prev_period["from"]),
                                                 date.fromisoformat(prev_period["to"]))
    traffic: dict[str, Any] = {"current": traffic_now, "previous": traffic_prev, "available": False}
    v1, v0 = _d(traffic_now.get("visits_per_day")), _d(traffic_prev.get("visits_per_day"))
    c1, c0 = _d(traffic_now.get("conversion_pct")), _d(traffic_prev.get("conversion_pct"))
    if None not in (v1, v0, c1, c0) and v0 and c0:
        assert v1 is not None and v0 is not None and c1 is not None and c0 is not None
        # Vendas por dia (contagem do Mercado Livre) = visitas por dia × conversão; ΔV = ΔVis·c0 + Vis1·Δc (exato).
        traffic_effect = (v1 - v0) * c0 / HUNDRED
        conversion_effect = v1 * (c1 - c0) / HUNDRED
        traffic.update({
            "available": True,
            "visits_change_pct": _s(_div((v1 - v0) * HUNDRED, v0), "0.1"),
            "conversion_change_pct": _s(_div((c1 - c0) * HUNDRED, c0), "0.1"),
            "traffic_effect_sales_per_day": _s(traffic_effect), "conversion_effect_sales_per_day": _s(conversion_effect),
            "driver": "visitas" if abs(traffic_effect) >= abs(conversion_effect) else "conversao",
        })

    # ---------------- 4. Para onde vai cada R$ 100 ----------------
    fee = _d(k["tarifa_pct"]["current"])
    freight = _d(k["frete_pct"]["current"])
    repasse = _d(k["repasse_pct"]["current"])
    tacos = _d(summary["ads"].get("tacos"))
    tax_rate = getattr(company_profile, "effective_tax_rate_percent", None)
    flow: list[dict[str, Any]] = []
    if sales_ok and None not in (fee, freight, repasse):
        assert fee is not None and freight is not None and repasse is not None
        other = HUNDRED - fee - freight - repasse
        line_gross = sum((_d(x.get("line_amount")) or ZERO for x in lines), ZERO)
        refund_pct = _div(sum((_d(x.get("refund_amount")) or ZERO for x in lines), ZERO) * HUNDRED, line_gross)
        bonus_pct = _div(sum((_d(x.get("bonus_amount")) or ZERO for x in lines), ZERO) * HUNDRED, line_gross)
        flow = [
            {"id": "faturamento", "label": glossary.measure("faturamento_bruto").nome, "value": "100.00", "kind": "total"},
            {"id": "tarifa", "label": "Tarifa do Mercado Livre", "value": _s(-fee), "kind": "out"},
            {"id": "frete", "label": "Frete pago por você", "value": _s(-freight), "kind": "out"},
        ]
        if refund_pct is not None and bonus_pct is not None:
            # Sobra = o que o total do Mercado Livre desconta sem coluna própria no relatório (ex.: cupom do vendedor).
            unexplained = other - refund_pct + bonus_pct
            flow.append({"id": "cancelamentos", "label": "Cancelamentos e devoluções", "value": _s(-refund_pct), "kind": "out"})
            flow.append({"id": "bonus", "label": "Bônus e descontos pagos pelo Mercado Livre", "value": _s(bonus_pct), "kind": "in"})
            if abs(unexplained) >= Decimal("0.05"):
                flow.append({"id": "ajustes", "label": "Descontos sem coluna no relatório", "value": _s(-unexplained), "kind": "out"})
        else:
            flow.append({"id": "outros", "label": "Cancelamentos, devoluções e ajustes", "value": _s(-other), "kind": "out"})
        flow.append({"id": "repasse", "label": "Chega na sua conta", "value": _s(repasse), "kind": "total"})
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
    if not sales_ok:
        for row in brand_chart:  # participação no faturamento de um recorte de vendas não é a da marca no mês
            row["revenue_share"] = row["revenue"] = row["tacos"] = None
    over = [] if not sales_ok else sorted(
        (b for b in brand_chart if b["brand"] != "Sem marca" and Decimal(b["spend_share"] or "0") >= 5),
        key=lambda b: Decimal(b["spend_share"] or "0") - Decimal(b["revenue_share"] or "0"), reverse=True,
    )

    # ---------------- 7. O que fazer agora (valor em jogo) ----------------
    actions: list[dict[str, Any]] = []
    wasted = _d(summary.get("spend_without_sales_total"))
    judged = _d(summary.get("spend_without_sales_judged_total"))
    if judged and judged > 0:
        rest = (wasted or ZERO) - judged
        actions.append({
            "id": "gasto_sem_venda", "impact": _s(judged), "impact_label": "no mês, sem venda",
            "title": f"Tirar dos Ads {summary.get('spend_without_sales_judged_count')} anúncios que gastaram {money(judged)} "
                     "com cliques suficientes e nenhuma venda",
            "detail": f"Cada um teve {summary.get('spend_without_sales_min_clicks')}+ cliques (2 vendas esperadas com a conversão "
                      "dos cliques da conta), nenhuma venda própria e nenhuma receita atribuída."
                      + (f" Outros {money(rest)} foram para anúncios sem venda com poucos cliques: zero venda ali é o resultado "
                         "normal, não pause por isso." if rest > 0 else ""),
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
        if sug.get("basis") == "eficiencia" and cpc.get("acos_max_source") == "sugerido":
            # Referência de eficiência = ACOS até onde vem 90% da receita atribuída do próprio mês. Sempre haverá
            # campanha acima dela; passar dela não prova prejuízo. Por isso o texto não diz "máximo".
            actions.append({
                "id": "acos_acima", "impact": _s(excess_total), "impact_label": "acima da referência de eficiência",
                "title": f"Revisar {len(over_max)} campanha(s) com ACOS acima da referência de eficiência",
                "detail": f"{names}. O valor é o gasto além do que a referência ({pct(cpc['account'].get('acos_max'), 2)}) permitiria. "
                          "Sem custo do produto não dá para dizer se dão prejuízo: cadastre o custo antes de cortar.",
                "view": "ads-cpc",
            })
        else:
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
            "title": ("Cadastrar o custo do SKU que soma 80% do faturamento sem custo" if cost.get("skus_for_80pct_of_gap") == 1
                      else f"Cadastrar o custo dos {cost.get('skus_for_80pct_of_gap') or '—'} SKUs que somam 80% do faturamento sem custo"),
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
    # Ordem: primeiro o que está comprovado nos dados, depois o que depende de premissa. Dentro de cada grupo, o valor.
    rank = {"gasto_sem_venda": 0, "custo": 2, "escalar": 4}
    for action in actions:
        if action["id"] == "acos_acima":
            action["rank"] = 1 if action["impact_label"] == "acima do ACOS máximo" else 3
        else:
            action["rank"] = rank.get(action["id"], 5)
    actions.sort(key=lambda a: (a["rank"], -(Decimal(a["impact"]) if a["impact"] else ZERO)))

    # ---------------- 1. Manchete ----------------
    attributed_share = _d(sug.get("attributed_share_pct"))
    reference = sug.get("reference") or {}
    tension = None
    if reference.get("above_spend_share_pct") and Decimal(reference["above_spend_share_pct"]) >= 30:
        tension = (f"mas {pct(reference['above_spend_share_pct'], 0)} do investimento em Ads foi para anúncios que "
                   f"trouxeram {pct(reference['above_revenue_share_pct'], 0)} da receita atribuída")
    elif judged and gross and judged > gross * Decimal("0.005"):
        tension = f"mas {money(judged)} em Ads foram para anúncios com cliques suficientes que não venderam nada"
    elif over_max and sug.get("basis") != "eficiencia":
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
    if not sales_ok:
        # Manchete honesta: o que se sabe (Ads, do relatório deles) e por que o resto não aparece.
        parts = [" ".join(scope["reasons"])]
        if summary["ads"].get("spend"):
            parts.append(f"Ads investiu {money(summary['ads']['spend'])} com ACOS {pct(summary['ads'].get('acos'), 2)}, "
                         "números do próprio relatório de Ads")
        parts.append("Faturamento, TACOS, comparação com o mês anterior e para onde vai cada R$ 100 aparecem "
                     "quando as vendas do mês inteiro forem importadas")
        headline = {"title": f"{month_name.capitalize()}: as vendas importadas não cobrem o mês",
                    "subtitle": " ".join(p if p.endswith(".") else p + "." for p in parts), "incomplete": True}
        if account and account.get("gross"):
            # O relatório da conta (agregado do ML) diz o tamanho do mês; a planilha de vendas continua necessária
            # para produto, DRE e TACOS sobre receita líquida. A fonte vai na própria manchete.
            headline = {
                "title": f"{month_name.capitalize()}: {account['headline']}",
                "subtitle": " ".join(p if p.endswith(".") else p + "." for p in [
                    ("Fonte: relatório de desempenho da conta do Mercado Livre (vendas brutas incluem canceladas e "
                     "devolvidas)"), *parts[:-1],
                    ("Produtos, DRE, TACOS sobre receita líquida e para onde vai cada R$ 100 dependem da planilha de "
                     "vendas do mês inteiro")]),
                "incomplete": True, "source": "account_report",
            }

    # ---------------- 2. O que aconteceu ----------------
    weeks = summary["weeks"]
    full_weeks = [w for w in weeks if not w.get("partial") and w.get("faturamento_bruto")]
    best = max(full_weeks, key=lambda w: Decimal(w["faturamento_bruto"])) if full_weeks else None
    happened_text = []
    if not sales_ok:
        happened_text.append("Os totais de vendas deste mês vêm de um recorte da planilha e não são exibidos como o "
                             f"faturamento do mês. {' '.join(scope['reasons'])}")
    if sales_ok and growth is not None:
        happened_text.append(
            f"O faturamento foi de {money(gross)}, {pct(abs(growth), 1)} {'acima' if growth >= 0 else 'abaixo'} de {prev_label}"
            + (f" na média por dia (a base de vendas de {prev_label} cobre {prev_days} dias)" if per_day else "") + "."
        )
    ticket_kpi = k["ticket_medio"]
    if sales_ok and ticket_kpi.get("current"):
        happened_text.append(
            f"Foram {num(orders)} pedidos e {num(k['unidades']['current'])} unidades, com ticket médio de {money(ticket_kpi['current'], compact=False)}."
        )
    if sales_ok and best:
        happened_text.append(f"A melhor semana completa começou em {date.fromisoformat(best['week_start']).strftime('%d/%m')}, "
                             f"com {money(best['faturamento_bruto'])}.")
    cancel = k["cancelamento_pct"]
    if sales_ok and cancel.get("current") is not None:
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
        parts = why.get("ticket_parts")
        if parts and why["driver"] == "ticket":
            upo, ppu = Decimal(parts["units_per_order_change_pct"] or "0"), Decimal(parts["price_per_unit_change_pct"] or "0")
            why_text.append(
                f"No ticket, o preço médio por unidade foi de {money(parts['price_per_unit_before'], compact=False)} para "
                f"{money(parts['price_per_unit'], compact=False)} ({'+' if ppu >= 0 else ''}{pct(ppu)}) e as unidades por pedido de "
                f"{num(parts['units_per_order_before'], 2)} para {num(parts['units_per_order'], 2)} ({'+' if upo >= 0 else ''}{pct(upo)}): "
                + ("o ticket subiu por vender itens mais caros, não por mais itens no pedido." if abs(ppu) > abs(upo) and ppu > 0 else
                   "o ticket caiu por vender itens mais baratos." if abs(ppu) > abs(upo) else
                   "a mudança veio da quantidade de itens por pedido.")
            )
    if traffic["available"]:
        tn, tp = traffic["current"], traffic["previous"]
        vc, cc = Decimal(traffic["visits_change_pct"]), Decimal(traffic["conversion_change_pct"])
        why_text.append(
            f"Visitas por dia: {num(tp['visits_per_day'])} → {num(tn['visits_per_day'])} ({'+' if vc >= 0 else ''}{pct(vc)}). "
            f"Conversão: {pct(tp['conversion_pct'], 2)} → {pct(tn['conversion_pct'], 2)} ({'+' if cc >= 0 else ''}{pct(cc)}), "
            "vendas ÷ visitas como o Mercado Livre calcula."
        )
        why_text.append("Nas vendas por dia, pesou mais " + ("o número de visitas" if traffic["driver"] == "visitas" else "a conversão")
                        + " do que " + ("a conversão." if traffic["driver"] == "visitas" else "o número de visitas."))
    elif traffic_now.get("status") == "unavailable":
        why_text.append("Sem visitas importadas: não dá para separar tráfego de conversão. Importe o relatório Desempenho dos produtos.")
    gains, drops = summary["products"]["gains"], summary["products"]["drops"]
    if not sales_ok:
        gains, drops = [], []
        why_text.insert(0, "Sem as vendas do mês inteiro não há como separar volume de ticket nem apontar quem subiu ou caiu.")
    if gains:
        why_text.append(f"Quem mais puxou: {gains[0]['title'] or gains[0]['listing_id']} (+{money(gains[0]['change_abs'])}).")
    if drops:
        why_text.append(f"Quem mais caiu: {drops[0]['title'] or drops[0]['listing_id']} ({money(drops[0]['change_abs'])} contra {prev_label}).")

    flow_text: list[str] = []
    if flow and fee is not None and freight is not None and repasse is not None:
        by_id = {step["id"]: step for step in flow}
        if "cancelamentos" in by_id:
            adj = by_id.get("ajustes")
            flow_text.append(
                f"De cada R$ 100 vendidos, R$ {num(repasse, 2)} chegam à sua conta: a tarifa leva R$ {num(fee, 2)}, o frete "
                f"R$ {num(freight, 2)} e cancelamentos e devoluções R$ {num(abs(Decimal(by_id['cancelamentos']['value'])), 2)}; "
                f"o Mercado Livre devolve R$ {num(by_id['bonus']['value'], 2)} em bônus e descontos que ele paga."
                + (f" Outros R$ {num(abs(Decimal(adj['value'])), 2)} saem do total sem coluna própria no relatório (o padrão de 10% "
                   "até R$ 10 por venda bate com cupom do vendedor — confira se havia cupom ativo)." if adj else "")
            )
        else:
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
        tacos_text = (f"TACOS {pct(summary['ads'].get('tacos'), 2)}" if summary["ads"].get("tacos") is not None
                      else "TACOS indisponível (vendas incompletas no período dos Ads)" if not sales_ok
                      else "TACOS indisponível")
        ads_text.append(f"Ads investiu {money(summary['ads']['spend'])} e o Mercado Ads atribuiu {money(summary['ads']['attributed_revenue'])} "
                        f"em vendas: ACOS {pct(summary['ads'].get('acos'), 2)}, {tacos_text}.")
    if pareto and pareto.get("marker_90"):
        m = pareto["marker_90"]
        ads_text.append(f"{pct(m['revenue_pct'], 0)} da receita atribuída veio de {m['listings']} anúncios que usaram {pct(m['spend_pct'], 0)} "
                        f"do investimento. Os outros {pct(Decimal(100) - Decimal(m['spend_pct']), 0)} trouxeram "
                        f"{pct(Decimal(100) - Decimal(m['revenue_pct']), 0)}.")
        if pareto["no_sale_listings"]:
            ads_text.append(f"{num(pareto['no_sale_listings'])} anúncios receberam {money(pareto['no_sale_spend'])} "
                            f"({pct(pareto['no_sale_spend_pct'], 0)} do investimento) e não tiveram nenhuma venda atribuída"
                            + (f"; só {num(pareto['no_sale_judged_listings'])} deles ({money(pareto['no_sale_judged_spend'])}) tiveram "
                               f"{pareto['min_clicks']}+ cliques, o bastante para esperar 2 vendas com a conversão dos cliques da conta "
                               f"({pct(pareto['ads_conversion_pct'], 2)}). Nos outros, zero venda ainda é acaso." if pareto.get("min_clicks") else "."))
            if pareto.get("no_sale_judged_organic_listings"):
                ads_text.append(f"Dos {num(pareto['no_sale_judged_listings'])} com cliques suficientes, {num(pareto['no_sale_judged_organic_listings'])} "
                                "venderam sem Ads no mês: o anúncio vende, o Ads é que não converteu. Os demais não venderam nada "
                                "e estão em O que fazer agora.")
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
    for suffix, which, block in (("atual", "deste mês", traffic_now), ("anterior", f"de {prev_label}", traffic_prev)):
        if block.get("note") and block.get("status") != "unavailable":
            trust.append({"id": f"trafego_{suffix}", "title": f"Visitas {which}", "detail": block["note"], "blocks": "Visitas e conversão.",
                          "view": "import", "action": "Importar desempenho"})
    if traffic_now.get("status") == "unavailable":
        trust.append({"id": "trafego", "title": "Visitas não importadas", "detail": traffic_now["note"],
                      "blocks": "Separar tráfego de conversão.", "view": "import", "action": "Importar desempenho"})
    sources = _sources(store, workspace_id, profile_id, summary, traffic_now)

    return {
        "status": "ok",
        "month": chosen,
        "data_as_of": sources["data_as_of"],
        "imported_at": sources["imported_at"],
        "calculated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "sources": sources["items"],
        "label": label,
        "previous_label": prev_label,
        "comparison": comparison,
        "headline": headline,
        "sales_complete": sales_ok,
        "sales_scope": scope,
        "account": account,
        "kpis": {
            "gross": ({"value": _s(gross), "change_pct": k["faturamento_bruto"].get("change_pct"), "basis": "media_diaria" if per_day else "total"}
                      if sales_ok else
                      {"value": account["gross"], "change_pct": account["change_pct"], "status": "account_report",
                       "bound": account["bound"], "partial": account["status"] == "partial"}
                      if account and account.get("gross") else {"value": None, "change_pct": None, "status": "incomplete"}),
            "orders": ({"value": k["pedidos"]["current"], "change_pct": k["pedidos"].get("change_pct"), "basis": "media_diaria" if per_day else "total"}
                       if sales_ok else {"value": None, "change_pct": None, "status": "incomplete"}),
            "ticket": ({"value": ticket_kpi.get("current"), "change_pct": ticket_kpi.get("change_pct")}
                       if sales_ok else {"value": None, "change_pct": None, "status": "incomplete"}),
            "repasse_pct": ({"value": k["repasse_pct"]["current"], "change_pp": k["repasse_pct"].get("change_pp")}
                            if sales_ok else {"value": None, "change_pp": None, "status": "incomplete"}),
            "tacos": {"value": summary["ads"].get("tacos"), "max": sug.get("tacos_max")},
            "acos": {"value": summary["ads"].get("acos"), "max": cpc["account"].get("acos_max"), "source": cpc.get("acos_max_source")},
        },
        "chapters": {
            "happened": {"text": happened_text, "weeks": weeks},
            "why": {"text": why_text, "decomposition": why, "traffic": traffic, "gains": gains[:5], "drops": drops[:5]},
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


def _account_month(store: LocalStore, workspace_id: str, profile_id: str, month: str) -> dict[str, Any] | None:
    """O mês pelo relatório de desempenho da conta, quando a planilha de vendas não cobre o mês."""
    trend = account_trend.build_account_trend(store, workspace_id=workspace_id, profile_id=profile_id, target=month)
    row = next((m for m in trend.get("months") or [] if m["month"] == month), None)
    if row is None:
        return None
    cmp = trend.get("comparison") or {}
    change = (cmp.get("changes") or {}).get("gross") or {}
    bound = change.get("bound")
    partial = row["status"] == "partial"
    gross = row.get("gross")
    base_name = MONTHS[int(cmp["base"][5:7]) - 1] if cmp.get("base") else cmp.get("base_label")
    headline = None
    if gross is not None:
        lead = "pelo menos " if partial else ""
        headline = f"{lead}{money(gross)} em vendas brutas"
        if change.get("pct") is not None:
            rate = Decimal(change["pct"])
            signed = f"{'+' if rate >= 0 else '−'}{pct(abs(rate))}"
            if bound == "lower" and rate < 0:
                headline += f" até a exportação ({signed} contra {base_name})"
            else:
                headline += f", {signed}{' ou mais' if bound == 'lower' else ''} sobre {base_name}"
    return {
        "month": month, "label": row["label"], "status": row["status"], "partial_reason": row["partial_reason"],
        "gross": gross, "sales_count": row["sales_count"], "visits_unique": row["visits_unique"],
        "conversion_pct": row["conversion_pct"], "ticket": row["ticket"],
        "change_pct": change.get("pct"), "bound": bound, "base_label": cmp.get("base_label"),
        "decomposition": (cmp.get("decomposition") or {}) if cmp.get("status") == "ok" else None,
        "ads": row.get("ads"), "headline": headline, "source": account_trend.SOURCE_LABEL,
    }


def _sources(store: LocalStore, workspace_id: str, profile_id: str, summary: dict[str, Any],
             traffic_now: dict[str, Any]) -> dict[str, Any]:
    """Até quando vai cada fonte e quando foi a última importação — o "dados até" do topo da história."""
    batches = [b for b in store.list_import_batches(workspace_id)
               if b.get("status") == "active" and b.get("profile_id") == profile_id]
    def last(types: tuple[str, ...]) -> str | None:
        found = [b["committed_at"] for b in batches if b.get("dataset_type") in types]
        return max(found)[:19] if found else None
    sales_range = summary.get("sales_range") or {}
    ads_cov = (summary.get("ads") or {}).get("coverage") or {}
    traffic_rows = store.list_traffic(workspace_id, profile_id, "day")
    traffic_to = max((r["period_date"] for r in traffic_rows if not r.get("partial")), default=None)
    items = [
        {"id": "vendas", "label": "Vendas", "to": str(sales_range.get("to") or "")[:10] or None,
         "imported_at": last(("order_items",))},
        {"id": "ads", "label": "Ads por anúncio", "to": ads_cov.get("to"), "imported_at": last(("ml_ads_period", "ads_metrics_daily"))},
        {"id": "campanhas", "label": "Campanhas", "to": None, "imported_at": last(("ml_campaign_placement", "ml_campaign_week"))},
        {"id": "trafego", "label": "Visitas", "to": traffic_to, "imported_at": last(("ml_traffic",)),
         "status": traffic_now.get("status")},
    ]
    dates = [i["to"] for i in items if i["to"]]
    imported = [i["imported_at"] for i in items if i["imported_at"]]
    return {"items": items, "data_as_of": max(dates) if dates else None, "imported_at": max(imported) if imported else None}


def _evidence(*pairs: tuple[str, str]) -> list[dict[str, str]]:
    return [{"label": label, "value": value} for label, value in pairs]


def _signed_pct(value: Decimal | None) -> str:
    if value is None:
        return "—"
    return f"{'+' if value >= 0 else '−'}{pct(abs(value), 1)}"


def _chapter_status(raw: Any) -> str:
    """Status de capítulo no vocabulário da tela: `ok`, `partial` ou `unavailable`.

    As fontes falam dialetos diferentes (`partial_actual`, `complete_actual`, `empty`, `insufficient_history`).
    A tela só dá selo a `partial` e `unavailable`; um `partial_actual` cru passaria como se fosse completo.
    """
    value = str(raw or "").strip()
    if value in ("ok", "complete_actual"):
        return "ok"
    if value in ("", "empty", "unavailable", "insufficient_history", "none"):
        return "unavailable"
    return "partial"


def _chapter_funnel(funnel: dict[str, Any]) -> dict[str, Any]:
    """Do anúncio visto à venda: impressão → clique → venda atribuída, com a incerteza da taxa.

    Só repete o que `conversion_funnel` já calculou — nenhuma razão é refeita aqui. O intervalo de
    Wilson acompanha as taxas porque uma taxa observada sobre poucos cliques não é uma taxa estável.
    """
    title = "Do anúncio visto à venda"
    paid = funnel.get("paid") or {}
    impressions, clicks = _d(paid.get("impressions")), _d(paid.get("clicks"))
    if not impressions or not clicks:
        missing = next((str(w) for w in (funnel.get("warnings") or [])), "")
        return {"id": "funil", "title": title, "status": "unavailable",
                "text": ("Sem relatório de Ads publicado: o caminho da impressão até a venda não existe nesta base. "
                         + missing).strip(),
                "evidence": []}
    orders, revenue = _d(paid.get("attributed_orders")), _d(paid.get("attributed_revenue"))
    intervals = funnel.get("rate_intervals") or {}
    ctr_band, cvr_band = intervals.get("ctr") or {}, intervals.get("conversion") or {}

    def band(raw: dict[str, Any]) -> str:
        low, high = _d(raw.get("low_percent")), _d(raw.get("high_percent"))
        return f" (entre {pct(low, 2)} e {pct(high, 2)} com 95% de confiança)" if low is not None and high is not None else ""

    text = (f"{num(impressions, 0)} impressões pagas viraram {num(clicks, 0)} cliques — CTR de "
            f"{pct(_d(paid.get('ctr_percent')), 2)}{band(ctr_band)}.")
    if orders is not None:
        text += (f" Desses cliques saíram {num(orders, 0)} vendas atribuídas, conversão de "
                 f"{pct(_d(paid.get('conversion_percent')), 2)}{band(cvr_band)}.")
    if revenue is not None:
        text += (f" Cada clique custou {money(_d(paid.get('cpc')))} e a receita atribuída foi de "
                 f"{money(revenue)} — ROAS de {num(_d(paid.get('roas_multiple')), 2)}× e ACOS de "
                 f"{pct(_d(paid.get('acos_percent')), 2)}.")
    blocked = [str(stage.get("label")) for stage in (funnel.get("stages") or []) if not stage.get("available")]
    if blocked:
        text += f" As etapas {', '.join(blocked)} não existem nesta base, então o funil para na venda atribuída."
    return {"id": "funil", "title": title,
            "status": _chapter_status(funnel.get("status")),
            "text": text,
            "evidence": _evidence(
                ("Impressões pagas", num(impressions, 0)),
                ("Cliques pagos", num(clicks, 0)),
                (glossary.measure("ctr").nome, pct(_d(paid.get("ctr_percent")), 2)),
                ("Vendas atribuídas", num(orders, 0) if orders is not None else "—"),
                ("Conversão dos cliques", pct(_d(paid.get("conversion_percent")), 2)),
                (glossary.measure("cpc").nome, money(_d(paid.get("cpc")))),
                (glossary.measure("roas").nome, f"{num(_d(paid.get('roas_multiple')), 2)}×"),
                (glossary.measure("acos").nome, pct(_d(paid.get("acos_percent")), 2)),
            )}


def _chapter_attribution(funnel: dict[str, Any]) -> dict[str, Any]:
    """Quanto da receita o próprio anúncio vendeu: o rateio direta/indireta que o relatório traz."""
    title = "Quanto da receita o próprio anúncio vendeu"
    paid = funnel.get("paid") or {}
    total = _d(paid.get("attributed_revenue"))
    direct, indirect = _d(paid.get("direct_attributed_revenue")), _d(paid.get("indirect_attributed_revenue"))
    unallocated = _d(paid.get("unallocated_attributed_revenue"))
    if (
        total is not None and total != ZERO and (direct is None or indirect is None)
        and unallocated is not None and unallocated > ZERO
    ):
        return {"id": "atribuicao", "title": title, "status": "partial",
                "text": (f"O relatório não separou {money(unallocated, compact=False)} dos {money(total)} de receita "
                         "atribuída entre venda direta e indireta. O total está preservado; o rateio fica indisponível "
                         "só nessa parte, e as duas leituras continuam sendo atribuição da plataforma — "
                         "nenhuma delas prova que a venda só aconteceu por causa do anúncio."),
                "evidence": _evidence(
                    (glossary.measure("receita_ads").nome, money(total)),
                    ("Receita sem rateio direta/indireta", money(unallocated, compact=False)),
                )}
    if total is None or direct is None or indirect is None or total == ZERO:
        return {"id": "atribuicao", "title": title, "status": "unavailable",
                "text": ("O relatório não separou receita direta de indireta neste período — quando a diferença "
                         "de arredondamento passa de R$ 1,00, o total é preservado e o rateio fica indisponível."),
                "evidence": []}
    direct_share, indirect_share = _div(direct * HUNDRED, total), _div(indirect * HUNDRED, total)
    return {"id": "atribuicao", "title": title, "status": "ok",
            "text": (f"Dos {money(total)} de receita atribuída, {money(direct)} ({pct(direct_share, 1)}) estão "
                     f"marcados como venda direta e {money(indirect)} ({pct(indirect_share, 1)}) como indireta. "
                     "O relatório não publica o critério que separa as duas, e as duas continuam sendo atribuição "
                     "da plataforma — nenhuma delas prova que a venda só aconteceu por causa do anúncio."),
            "evidence": _evidence(
                (glossary.measure("receita_ads").nome, money(total)),
                (glossary.measure("receita_direta_ads").nome, f"{money(direct)} ({pct(direct_share, 1)})"),
                (glossary.measure("receita_indireta_ads").nome, f"{money(indirect)} ({pct(indirect_share, 1)})"),
            )}


def _chapter_profitability(profit: dict[str, Any]) -> dict[str, Any]:
    """Dá para dizer se cada anúncio dá lucro? Conta quantos a base permite julgar, e o que falta nos outros."""
    title = "Dá para dizer se cada anúncio dá lucro?"
    counts = profit.get("status_counts") or {}
    total = _d(profit.get("ad_count"))
    if not total:
        return {"id": "rentabilidade", "title": title, "status": "unavailable",
                "text": "Nenhum anúncio publicado para julgar rentabilidade.", "evidence": []}
    profitable = _d(counts.get("profitable")) or ZERO
    loss = _d(counts.get("loss")) or ZERO
    indeterminate = _d(counts.get("indeterminate")) or ZERO
    judged = profitable + loss
    spend, revenue = _d(profit.get("total_spend")), _d(profit.get("total_attributed_revenue"))
    if judged == ZERO:
        missing = [str(c) for c in (profit.get("unavailable_components") or [])]
        text = (f"Nenhum dos {num(total, 0)} anúncios pode ser julgado: a base tem gasto "
                f"({money(spend)}) e receita atribuída ({money(revenue)}), mas não tem custo do produto, tarifa, "
                "frete e imposto por anúncio. Sem esses componentes, lucro por anúncio fica indeterminado — "
                "não zero, nem prejuízo presumido.")
        if missing:
            text += f" Componentes ausentes: {', '.join(missing)}."
        return {"id": "rentabilidade", "title": title, "status": "unavailable", "text": text,
                "evidence": _evidence(
                    ("Anúncios no período", num(total, 0)),
                    ("Com lucro apurável", num(judged, 0)),
                    ("Indeterminados", num(indeterminate, 0)),
                )}
    return {"id": "rentabilidade", "title": title,
            "status": "ok" if indeterminate == ZERO else "partial",
            "text": (f"De {num(total, 0)} anúncios, {num(judged, 0)} têm custo completo para apurar o resultado: "
                     f"{num(profitable, 0)} com lucro e {num(loss, 0)} no prejuízo. "
                     f"{num(indeterminate, 0)} seguem indeterminados por falta de custo."),
            "evidence": _evidence(
                ("Anúncios no período", num(total, 0)),
                ("Com lucro", num(profitable, 0)),
                ("No prejuízo", num(loss, 0)),
                ("Indeterminados", num(indeterminate, 0)),
            )}


def _chapter_forecast(forecast: dict[str, Any]) -> dict[str, Any]:
    """O que dá para prever: a previsão só aparece quando passa na validação temporal do próprio módulo."""
    title = "O que dá para prever"
    status = str(forecast.get("status") or "")
    if status != "ok":
        reason = str(forecast.get("reason") or forecast.get("message") or "")
        detail = reason or "Histórico insuficiente para projetar com validação temporal."
        return {"id": "previsao", "title": title, "status": "unavailable",
                "text": (f"{detail} Projeção sobre um período só não é previsão: seria repetir o passado "
                         "com outro nome."),
                "evidence": []}
    points = forecast.get("forecast") or []
    # `backtest` é uma LISTA de dobras (modelo, label, mae, rmse, mape_percent, skill, n_test).
    folds = [fold for fold in (forecast.get("backtest") or []) if isinstance(fold, dict)]
    chosen = next((fold for fold in folds if fold.get("model") == forecast.get("model")), None) or (
        folds[0] if folds else {})
    mape = _d(chosen.get("mape_percent"))
    beats_naive = bool(forecast.get("beats_naive"))
    text = (f"Projeção de {num(Decimal(len(points)), 0)} período(s) à frente, validada para trás "
            "(walk-forward) antes de aparecer aqui.")
    if mape is not None:
        text += f" Erro médio no backtest: {pct(mape, 1)}."
    text += (" O modelo superou o método ingênuo no backtest." if beats_naive else
             " O modelo não superou o método ingênuo de forma relevante: trate como cenário base, "
             "não como previsão.")
    evidence = [("Períodos projetados", num(Decimal(len(points)), 0))]
    if mape is not None:
        evidence.append(("Erro médio no backtest (MAPE)", pct(mape, 1)))
    evidence.append(("Superou o método ingênuo", "sim" if beats_naive else "não"))
    return {"id": "previsao", "title": title,
            "status": "ok" if beats_naive else "partial",
            "text": text, "evidence": _evidence(*evidence)}


def _chapter_reconciliation(recon: dict[str, Any]) -> dict[str, Any]:
    """As fontes batem entre si? Veredito da conferência, que hoje só virava um próximo passo."""
    title = "As fontes batem entre si?"
    verdicts = recon.get("verdicts") or []
    status = str(recon.get("status") or "")
    if status != "ok" and not verdicts:
        return {"id": "conferencia", "title": title, "status": "unavailable",
                "text": str(recon.get("reason") or "Sem duas fontes publicadas para cruzar."),
                "evidence": []}
    raw_blocks = ((name, recon.get(name)) for name in ("ads", "revenue", "internal"))
    blocks = [(name, block if isinstance(block, dict) else {}) for name, block in raw_blocks]
    checked = [name for name, block in blocks if block.get("status") == "ok"]
    pending = [name for name, block in blocks if block.get("status") not in ("ok", None)]
    text = (f"{len(checked)} de {len(blocks)} cruzamentos puderam ser feitos."
            if checked else "Nenhum cruzamento pôde ser fechado com as fontes publicadas.")
    if verdicts:
        text += " " + " ".join(str(v.get("text") or "") for v in verdicts[:2])
    if pending:
        text += f" Falta fonte para: {', '.join(pending)}."
    return {"id": "conferencia", "title": title, "status": "ok" if checked and not pending else "partial",
            "text": text,
            "evidence": _evidence(("Cruzamentos fechados", num(Decimal(len(checked)), 0)),
                                  ("Cruzamentos sem fonte", num(Decimal(len(pending)), 0)))}


def _story_without_sales(base: dict[str, Any], *, trend: dict[str, Any], intel: dict[str, Any],
                         recon: dict[str, Any], funnel: dict[str, Any], profit: dict[str, Any],
                         forecast: dict[str, Any]) -> dict[str, Any]:
    """A história quando a série mensal de vendas não existe.

    Antes, um único portão (`account_trend`) devolvia "ainda não há período para contar" e a tela
    ficava vazia mesmo com o relatório de Ads publicado — o que, nesta base, significa perder funil,
    rateio de atribuição e rentabilidade por anúncio. Agora cada capítulo responde pela própria fonte:
    os de venda saem como ``unavailable`` com o motivo, e os de Ads contam o que medem.
    """
    reason = str(trend.get("reason") or intel.get("message") or
                 "Nenhum relatório da conta publicado. Importe em Dados › Importar planilhas.")
    chapters: list[dict[str, Any]] = [
        {"id": "aconteceu", "title": "O que aconteceu", "status": "unavailable",
         "text": (f"{reason} Sem essa série, vendas brutas, visitas e conversão da conta não entram "
                  "na história — e nada aqui as estima."),
         "evidence": []},
        _chapter_funnel(funnel),
        _chapter_attribution(funnel),
        _chapter_profitability(profit),
        {"id": "composicao", "title": "O que compôs a mudança", "status": "unavailable",
         "text": ("A decomposição compara dois meses fechados de vendas; com a série de vendas ausente, "
                  "não há variação para separar em visitas, conversão, unidades e preço."),
         "evidence": []},
        _chapter_forecast(forecast),
        _chapter_reconciliation(recon),
    ]
    told = [c for c in chapters if c["status"] != "unavailable"]
    missing = [c["title"] for c in chapters if c["status"] == "unavailable"]
    chapters.append({
        "id": "faltas", "title": "O que falta para contar o resto",
        "status": "partial" if told else "unavailable",
        "text": (f"{len(told)} de {len(told) + len(missing)} capítulos de análise têm fonte nesta base. "
                 + (f"Sem fonte: {', '.join(missing)}. " if missing else "")
                 + "Importar o Relatório de Vendas do Mercado Livre libera o resto da história."),
        "evidence": _evidence(("Capítulos com fonte", num(Decimal(len(told)), 0)),
                              ("Capítulos sem fonte", num(Decimal(len(missing)), 0))),
    })

    paid = funnel.get("paid") or {}
    spend, revenue = _d(paid.get("spend")), _d(paid.get("attributed_revenue"))
    if spend is not None and revenue is not None:
        title = (f"Ads: {money(spend)} investidos e {money(revenue)} de receita atribuída "
                 f"({num(_d(paid.get('roas_multiple')), 2)}× de retorno)")
        subtitle = next((c["text"] for c in told if c["id"] == "funil"), reason)
        status = "partial"
    else:
        title = "Ainda não há período para contar"
        subtitle = "Importe os relatórios do Mercado Livre e a história aparece aqui."
        status = "unavailable"
    next_steps = [{"id": "importar", "title": "Importar o Relatório de Vendas",
                   "detail": ("Com vendas publicadas entram DRE, margem real, TACOS líquido e a decomposição "
                              "entre meses. Em Dados › Importar planilhas."),
                   "view": "import"}]
    if any(c["id"] == "rentabilidade" and c["status"] == "unavailable" for c in chapters):
        next_steps.append({"id": "custos", "title": "Cadastrar o custo dos produtos",
                           "detail": "Sem CMV, tarifa, frete e imposto por anúncio, lucro por anúncio fica indeterminado.",
                           "view": "planning"})
    return {**base, "status": status, "reason": reason if status == "unavailable" else None,
            "headline": {"title": title, "subtitle": subtitle},
            "coverage": {"from": None, "to": None, "months": 0, "complete": [], "partial": [],
                         "sources": sorted({str(funnel.get("ads_source") or "")} - {""})},
            "chapters": chapters, "next_steps": next_steps[:4]}


def period_story(store: LocalStore, *, workspace_id: str, profile_id: str) -> dict[str, Any]:
    """História do período contada sobre o processamento que já existe.

    Compõe, por regra e sem modelo de linguagem, os capítulos que as telas já calculam:
    a série mensal da conta (com a decomposição contábil da variação entre meses
    fechados), a inteligência comercial (resultado possível, concentração e
    vazamentos) e a conferência de fontes. Nenhum número novo é inventado: somas são
    de meses fechados, razão é sobre somas, mês incompleto fica fora da comparação e
    capítulo sem fonte vira ``unavailable`` com o motivo — a narrativa também serve
    quando a planilha de vendas não foi importada, porque nenhum capítulo depende dela.
    """
    trend = account_trend.build_account_trend(store, workspace_id=workspace_id, profile_id=profile_id)
    intel = business_intelligence.build_business_intelligence(store, workspace_id=workspace_id,
                                                              profile_id=profile_id)
    recon = source_reconciliation.build_source_reconciliation(store, workspace_id=workspace_id,
                                                              profile_id=profile_id)
    calculated_at = trend.get("calculated_at") or intel.get("calculated_at")
    base = {"currency": "BRL", "calculated_at": calculated_at, "data_as_of": trend.get("data_as_of"),
            "rules": {
                "method": ("Narrativa montada por regra sobre agregações já calculadas (evolução da conta, "
                           "inteligência comercial e conferência de fontes); a tela só apresenta."),
                "decomposition": ("A variação entre meses fechados é decomposta por contabilidade (LMDI-I): "
                                  "separa quanto veio de visitas, conversão, unidades por venda e preço. "
                                  "Separar as contas não é afirmar a causa."),
                "attribution": "Receita de Ads é atribuída pela plataforma depois do clique; não é venda incremental comprovada.",
                "partial": "Mês incompleto fica fora de soma, comparação, TACOS e decomposição.",
            }}
    # Fontes que não dependem da planilha de vendas: com só o relatório de Ads publicado, estes três
    # blocos já entregam análise de verdade e cada um declara a própria cobertura.
    ad_facts, ads_source = fact_loading.load_ads_facts(store, workspace_id=workspace_id, profile_id=profile_id)
    order_facts = store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id)
    funnel = conversion_funnel.build_conversion_funnel(
        ad_facts, order_facts, workspace_id=workspace_id, profile_id=profile_id, ads_source=ads_source)
    profit = ad_profitability.build_ad_profitability(
        ad_facts, order_facts, workspace_id=workspace_id, profile_id=profile_id)
    try:
        forecast = forecast_module.build_forecast(store, workspace_id=workspace_id, profile_id=profile_id)
    except forecast_module.ForecastError as exc:
        # Histórico curto, esparso ou sem fatos: vira capítulo com o motivo, não erro na tela.
        forecast = {"status": "insufficient_history", "reason": str(exc)}

    months = trend.get("months") or []
    if trend.get("status") != "ok" or not months:
        # Sem a série mensal, os capítulos de venda ficam indisponíveis — mas os de Ads são contados.
        return _story_without_sales(base, trend=trend, intel=intel, recon=recon,
                                    funnel=funnel, profit=profit, forecast=forecast)

    complete = [m for m in months if m.get("status") == "complete"]
    partial_labels = [m["label"] for m in months if m.get("status") != "complete"]
    coverage = {"from": months[0]["month"], "to": months[-1]["month"], "months": len(months),
                "complete": [m["month"] for m in complete],
                "partial": [m["month"] for m in months if m.get("status") != "complete"],
                "sources": sorted({str(m.get("source")) for m in months if m.get("source")})}
    chapters: list[dict[str, Any]] = []
    next_steps: list[dict[str, Any]] = []

    # 1. O que aconteceu — somas só dos meses fechados, razão sobre as somas.
    if complete:
        gross_c = sum((_d(m.get("gross")) or ZERO for m in complete), ZERO)
        sales_c = sum((_d(m.get("sales_count")) or ZERO for m in complete), ZERO)
        visits_c = sum((_d(m.get("visits_unique")) or ZERO for m in complete), ZERO)
        conversion_c = _div(sales_c * HUNDRED, visits_c)
        tail = f" ({', '.join(partial_labels)} incompleto e fora desta soma)" if partial_labels else ""
        chapters.append({
            "id": "aconteceu", "title": "O que aconteceu", "status": "ok",
            "text": (f"{len(complete)} mês(es) fechado(s), de {complete[0]['label']} a {complete[-1]['label']}: "
                     f"{money(gross_c)} em vendas brutas, {num(sales_c, 0)} vendas e {num(visits_c, 0)} visitas "
                     f"únicas — conversão de {pct(conversion_c, 2)} nos meses fechados{tail}."),
            "evidence": _evidence(
                ("Vendas brutas (meses fechados)", money(gross_c)),
                ("Vendas (meses fechados)", num(sales_c, 0)),
                ("Visitas (meses fechados)", num(visits_c, 0)),
                ("Conversão dos meses fechados", pct(conversion_c, 2)),
            ),
        })
    else:
        chapters.append({
            "id": "aconteceu", "title": "O que aconteceu", "status": "unavailable",
            "text": ("Ainda não há mês fechado: " + ", ".join(partial_labels) +
                     (" está incompleto e fica fora da comparação." if len(partial_labels) == 1 else
                      " estão incompletos e ficam fora da comparação.")),
            "evidence": [],
        })
        next_steps.append({"id": "importar", "title": "Fechar o mês incompleto",
                           "detail": ("Exporte o relatório de desempenho dos produtos com data final de hoje "
                                      "para o mês fechar e entrar na comparação."),
                           "view": "import"})

    # 2. O que compôs a mudança — a decomposição que a evolução da conta já calculou.
    cmp = trend.get("comparison") or {}
    dec = cmp.get("decomposition") or {}
    if cmp.get("status") == "ok" and dec.get("status") == "ok":
        change = Decimal(dec["change"])
        factors = sorted(dec.get("factors") or [], key=lambda f: abs(Decimal(f["effect"])), reverse=True)
        effects = account_trend._effects_text(dec, falling=change < 0)  # regra única, mesma do gráfico
        chapters.append({
            "id": "composicao", "title": "O que compôs a mudança", "status": "ok",
            "text": (f"Entre {cmp['base_label']} e {cmp['target_label']}, as vendas brutas variaram "
                     f"{money(abs(change))} ({_signed_pct(_d((cmp.get('changes') or {}).get('gross', {}).get('pct')))}). "
                     f"A decomposição contábil mostra: {effects}. Isso separa as contas; não diz a causa."),
            "evidence": _evidence(*[(str(f["label"]), money(Decimal(f["effect"]))) for f in factors]),
        })
    elif cmp:
        reasons = " ".join(cmp.get("reasons") or []) or str(dec.get("reason") or "Sem dois meses fechados para comparar.")
        chapters.append({
            "id": "composicao", "title": "O que compôs a mudança", "status": "partial",
            "text": reasons, "evidence": [],
        })
    else:
        chapters.append({
            "id": "composicao", "title": "O que compôs a mudança", "status": "unavailable",
            "text": "Com um só mês na base não há variação para decompor.",
            "evidence": [],
        })

    # 3. Como o Ads participou — resultado possível e vazamentos já medidos pela inteligência comercial.
    result = intel.get("result") or {}
    ads_texts: list[str] = []
    ads_evidence: list[dict[str, str]] = []
    if intel.get("status") == "ok" and result.get("gross") is not None and result.get("ads_spend") is not None:
        ads_texts.append(
            f"Nos meses fechados com Ads do mês inteiro ({', '.join(result.get('months') or [])}), Ads gastou "
            f"{money(_d(result['ads_spend']))} sobre {money(_d(result['gross']))} em vendas brutas: TACOS bruto de "
            f"{pct(_d(result.get('ads_share_pct')), 2)}. A sobra de {money(_d(result.get('media_margin')))} é margem "
            f"de mídia, não lucro — faltam {', '.join(c['short'] for c in result.get('unavailable_components') or [])}.")
        ads_evidence.extend(_evidence(
            ("Gasto em Ads (meses fechados)", money(_d(result["ads_spend"]))),
            ("TACOS bruto", pct(_d(result.get("ads_share_pct")), 2)),
            ("Sobra antes dos custos (margem de mídia)", money(_d(result.get("media_margin")))),
        ))
    # Só vazamentos de Ads entram neste capítulo; os demais (conversão, cancelados) são da história geral.
    leaks = [leak for leak in (intel.get("leaks") or [])
             if leak.get("id") in ("campaign-below-target", "ads-without-sales")]
    for leak in leaks[:2]:
        ads_texts.append(str(leak.get("text") or ""))
    if ads_texts and not (result.get("gross") is not None and result.get("ads_spend") is not None):
        ads_texts.insert(0, "Nenhum mês fechado tem relatório de Ads do mês inteiro: o gasto total não é "
                            "somado, mas os vazamentos abaixo foram medidos nas campanhas/anúncios publicados.")
    if ads_texts:
        chapters.append({"id": "ads", "title": "Como o Ads participou",
                         "status": "partial" if result.get("gross") is None else str(result.get("status") or "partial"),
                         "text": " ".join(ads_texts),
                         "evidence": ads_evidence})
        if any(leak.get("id") == "ads-without-sales" for leak in leaks):
            next_steps.append({"id": "sem-venda", "title": "Ver os anúncios que gastaram sem venda",
                               "detail": "A lista e o gasto de cada um estão no Funil de Ads e no Diagnóstico.",
                               "view": "cockpit"})
        if any(leak.get("id") == "campaign-below-target" for leak in leaks):
            next_steps.append({"id": "abaixo-objetivo", "title": "Conferir campanhas abaixo do ROAS objetivo",
                               "detail": "O Diagnóstico mostra retorno contra o objetivo e a ação sugerida por campanha.",
                               "view": "ads-diagnosis"})
    else:
        sem_ads = result.get("months_without_ads") or []
        chapters.append({
            "id": "ads", "title": "Como o Ads participou", "status": "unavailable",
            "text": ("Nenhum mês fechado tem relatório de Ads do mês inteiro"
                     + (f" ({', '.join(sem_ads)} sem essa cobertura)" if sem_ads else "")
                     + ": sem isso, gasto e TACOS bruto não são somados."),
            "evidence": [],
        })

    # 3b. O caminho até a venda, o rateio da atribuição e o que dá para julgar por anúncio — fontes de
    # Ads, independentes da planilha de vendas. Entram aqui para a história ser a mesma nos dois casos.
    chapters.append(_chapter_funnel(funnel))
    chapters.append(_chapter_attribution(funnel))
    chapters.append(_chapter_profitability(profit))

    # 4. Onde o dinheiro se concentrou — blocos da inteligência comercial, sem somar bloco com bloco.
    where = intel.get("where_money_is") or {}
    products = intel.get("products") or {}
    texts4: list[str] = []
    evidence4: list[dict[str, str]] = []
    focus_band = next((f for f in (intel.get("focus") or []) if f.get("id") == "band-concentration"), None)
    if focus_band:
        texts4.append(str(focus_band["text"]))
    elif where.get("status") == "ok":
        bands = [b for b in (where.get("bands") or []) if b.get("gross") is not None]
        if bands:
            top = max(bands, key=lambda b: Decimal(str(b["gross"])))
            texts4.append(f"A faixa {top['label']} responde por {pct(_d(top.get('share_pct')), 1)} das vendas "
                          "brutas do bloco de evolução do negócio.")
    totals_p = products.get("totals") or {}
    if products.get("rows") and totals_p.get("products_to_80_pct") is not None:
        texts4.append(f"Na receita atribuída a Ads, {num(_d(totals_p['products_to_80_pct']), 0)} produto(s) somam "
                      f"80% de {money(_d(totals_p.get('revenue')))} em {num(_d(totals_p.get('products')), 0)} "
                      "produtos com venda atribuída.")
        evidence4.extend(_evidence(
            ("Produtos com venda atribuída a Ads", num(_d(totals_p.get("products")), 0)),
            ("Produtos que somam 80% dessa receita", num(_d(totals_p.get("products_to_80_pct")), 0)),
            ("10 maiores: parte da receita de Ads", pct(_d(totals_p.get("top10_pct")), 1)),
        ))
    if texts4:
        chapters.append({"id": "concentracao", "title": "Onde o dinheiro se concentrou", "status": "ok",
                         "text": " ".join(texts4), "evidence": evidence4})
    else:
        reasons = [block.get("reason") for block in (where, products) if block.get("reason")]
        chapters.append({"id": "concentracao", "title": "Onde o dinheiro se concentrou", "status": "unavailable",
                         "text": " ".join(reasons) or "Sem os relatórios deste capítulo publicados.",
                         "evidence": []})

    # 4b. O que dá para prever e se as fontes batem — cada um responde pela própria validação.
    chapters.append(_chapter_forecast(forecast))
    chapters.append(_chapter_reconciliation(recon))

    # 5. O que falta — meses parciais, componentes ausentes e o que a conferência de fontes já apurou.
    gaps: list[str] = []
    if partial_labels:
        gaps.append(f"{', '.join(partial_labels)}: mês incompleto, fora da comparação e das somas de meses fechados.")
    components = [c.get("short") for c in (result.get("unavailable_components") or []) if c.get("short")]
    if components:
        gaps.append("Para fechar a margem de mídia em resultado: faltam " + ", ".join(components) + ".")
    verdicts = recon.get("verdicts") or []
    for verdict in verdicts[:3]:
        gaps.append(str(verdict.get("text") or ""))
    if verdicts:
        next_steps.append({"id": "conferencia", "title": "Conferir as fontes que se cruzam",
                           "detail": "A Conferência de fontes mostra, valor a valor, onde cada número saiu e quanto diverge.",
                           "view": "source-check"})
    chapters.append({
        "id": "faltas", "title": "O que falta para contar o resto",
        "status": "partial" if gaps else "ok",
        "text": " ".join(gaps) if gaps else "Nenhuma lacuna declarada pelas fontes neste período.",
        "evidence": _evidence(("Meses fechados", num(Decimal(len(complete)), 0)),
                              ("Meses incompletos", ", ".join(partial_labels) or "nenhum")),
    })

    if partial_labels and not any(step.get("id") == "importar" for step in next_steps):
        next_steps.append({"id": "importar", "title": "Fechar o mês incompleto",
                           "detail": ("Exporte o relatório de desempenho dos produtos com data final de hoje "
                                      "para o mês fechar e entrar na comparação."),
                           "view": "import"})

    insights = trend.get("insights") or []
    if complete:
        gross_c = sum((_d(m.get("gross")) or ZERO for m in complete), ZERO)
        title = f"{complete[0]['label']} a {complete[-1]['label']}: {money(gross_c)} em vendas brutas"
        if cmp.get("status") == "ok" and (cmp.get("changes") or {}).get("gross", {}).get("pct") is not None:
            title += (f", {_signed_pct(_d(cmp['changes']['gross']['pct']))} no último mês fechado "
                      f"contra {cmp['base_label']}")
        subtitle = str(insights[0]["text"]) if insights else chapters[0]["text"]
        status = "ok"
    else:
        title = "Ainda não há mês fechado para contar"
        subtitle = chapters[0]["text"]
        status = "partial"
    return {**base, "status": status,
            "headline": {"title": title, "subtitle": subtitle},
            "coverage": coverage, "chapters": chapters, "next_steps": next_steps[:4]}
