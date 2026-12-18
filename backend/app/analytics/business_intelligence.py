"""Inteligência comercial: faturamento, onde está o dinheiro, onde ele vaza e onde focar.

Pergunta: olhando o negócio (não a campanha), o que mudou e onde agir?

Monta a leitura de decisão a partir dos relatórios que o vendedor exporta do Mercado Livre, sem a planilha de
vendas por pedido. O que cada bloco pode e não pode responder:

- **Faturamento por mês**: vem da mesma série mensal da Evolução da conta (`account_trend.account_months`), para
  o sistema não ter duas verdades sobre o mesmo mês. São vendas brutas do Mercado Livre: incluem canceladas e
  devolvidas e não passam pela planilha de vendas.
- **Lucro e perda**: só é possível até onde a origem vai. Faturamento menos gasto em Ads é *margem de mídia* —
  não é lucro: falta CMV, tarifa de venda, frete e imposto, e cada um fica listado como componente ausente com
  o que importar para fechá-lo. Chamar isso de lucro seria inventar.
- **Onde está o dinheiro**: faixas de preço e tipos de comprador do relatório de evolução do negócio. É o único
  corte de receita por característica do pedido que existe sem a planilha de vendas.
- **Produtos**: o relatório de vendas por publicidade dá receita e vendas por anúncio vendido. É receita
  *atribuída à publicidade*, não a receita total do produto, e identifica o anúncio (MLB), não o SKU: sem o
  vínculo anúncio → SKU → custo, a margem por produto fica indisponível, nunca estimada em silêncio.
- **Vazamentos**: só achados com evidência na base — campanha que ficou abaixo do ROAS objetivo dela, gasto em
  anúncio sem venda atribuída, queda de conversão entre meses fechados (rotulada como estimativa) e cancelados
  e devolvidos como o relatório declara. Quando ele declara zero e a planilha de vendas, se publicada, tem
  pedidos cancelados ou devolvidos no mesmo mês, o cartão avisa que o zero não representa a conta, cita os
  pedidos da planilha e deixa de destacar o zero como valor.
- **Tendência e comparação com o ano anterior**: tendência exige três meses fechados; com menos, responde
  `insufficient_history` dizendo quantos faltam — média de dois meses não é tendência. A comparação com o ano
  anterior (bloco ``seasonality``) põe cada mês fechado ao lado do mesmo mês do ano anterior e só existe com os dois
  na base: doze meses de um ano só não formam nenhum par (ADR 0030).
- **Participação de mercado**: nenhum relatório exportável do Mercado Livre traz venda de concorrente ou total
  da categoria. Fica `unavailable` por falta de fonte, com o que seria necessário.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from itertools import pairwise
from typing import Any

from backend.app.analytics import account_trend
from backend.app.analytics.account_health import monthly_status_counts
from backend.app.analytics.br_text import money, num, pct
from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)
HUNDRED = Decimal(100)
MONTH_ABBR = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")
PRODUCT_ROWS = 50          # linhas enviadas à tela; o total e a concentração vêm calculados
TREND_MIN_MONTHS = 3       # tendência: menos que isso é comparação de dois pontos
# Comparação com o ano anterior: um mês e o mesmo mês do ano anterior, no mínimo 13 meses de distância de ponta a ponta.
YEAR_OVER_YEAR_MIN_SPAN = 13
LEAK_MIN_SPEND = Decimal("1.00")  # gasto sem venda abaixo disso é ruído de arredondamento

RESULT_COMPONENTS = (
    {"id": "cogs", "label": "Custo da mercadoria (CMV)", "short": "CMV",
     "why": "Nenhum relatório do Mercado Livre traz o seu custo de compra.",
     "how_to_fix": "Cadastre o custo por SKU em Dados › Custos e despesas."},
    {"id": "sale_fee", "label": "Tarifa de venda", "short": "tarifa de venda",
     "why": "A tarifa por pedido está na planilha de vendas, que não foi importada.",
     "how_to_fix": "Exporte Vendas › Relatório de vendas (Excel) e importe em Dados › Importar planilhas."},
    {"id": "shipping", "label": "Frete", "short": "frete",
     "why": "O frete efetivamente cobrado vem por pedido, na planilha de vendas.",
     "how_to_fix": "Exporte Vendas › Relatório de vendas (Excel) e importe em Dados › Importar planilhas."},
    {"id": "tax", "label": "Imposto", "short": "imposto",
     "why": "Depende do seu regime tributário, que o Mercado Livre não exporta.",
     "how_to_fix": "Informe a regra de imposto em Dados › Configurações › margem."},
)


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _q(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _div(numerator: Decimal | None, denominator: Decimal | None) -> Decimal | None:
    if numerator is None or denominator is None or denominator == ZERO:
        return None
    return numerator / denominator


def _label(month: str) -> str:
    return f"{MONTH_ABBR[int(month[5:7]) - 1]}/{month[2:4]}"


# --------------------------------------------------------------------------------------------
# Série mensal com cancelados, devolvidos e Ads
# --------------------------------------------------------------------------------------------

def _months(store: LocalStore, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
    rows = account_trend.account_months(store, workspace_id, profile_id)
    if not rows:
        return []
    business = {str(r["period_date"])[:7]: r for r in store.list_business(workspace_id, profile_id, "month")
                if r.get("period_date")}
    ads = account_trend.ads_months(store, workspace_id, profile_id, [r["month"] for r in rows])
    out: list[dict[str, Any]] = []
    previous: dict[str, Any] | None = None   # último mês fechado: só mês fechado compara com mês fechado
    for row in rows:
        month = row["month"]
        b = business.get(month) or {}
        ads_row = ads.get(month) or {}
        spend = _d(ads_row.get("spend")) if ads_row.get("status") in ("complete", "incomplete") else None
        revenue = _d(ads_row.get("attributed_revenue")) if ads_row.get("status") in ("complete", "incomplete") else None
        gross = row.get("gross")
        sales = row.get("sales_count")
        # Mês do negócio fechado com Ads do mês inteiro: só aí sobra depois dos Ads e TACOS fazem sentido.
        closed = bool(row["complete"]) and ads_row.get("status") == "complete" and gross is not None and spend is not None
        comparable = bool(row["complete"]) and gross is not None and previous is not None
        change = _div((gross - previous["_gross"]) * HUNDRED, previous["_gross"]) if comparable else None
        out.append({
            "month": month,
            "label": row["label"],
            "source": row.get("source"),
            "complete": row["complete"],
            "partial_reason": row.get("partial_reason"),
            "days_covered": row.get("days_covered"),
            "days_in_month": row.get("days_in_month"),
            "gross": _q(gross),
            "sales_count": _q(sales, "1"),
            "units": _q(row.get("units"), "1"),
            "ticket": _q(_div(gross, sales)),
            "visits": _q(row.get("visits_unique"), "1"),
            "conversion_pct": _q(row.get("conversion_pct")),
            "canceled_value": _q(_d(b.get("canceled_value"))),
            "canceled_count": _q(_d(b.get("canceled_count")), "1"),
            "returned_value": _q(_d(b.get("returned_value"))),
            "returned_count": _q(_d(b.get("returned_count")), "1"),
            "new_buyers": _q(_d(b.get("new_buyers")), "1"),
            "existing_buyers": _q(_d(b.get("existing_buyers")), "1"),
            "ads_status": ads_row.get("status"),
            "ads_spend": _q(spend),
            "ads_revenue": _q(revenue),
            "ads_note": ads_row.get("note"),
            "media_margin": _q(gross - spend) if closed else None,
            "tacos_gross": _q(_div(spend * HUNDRED, gross)) if (closed and gross) else None,
            "closed_with_ads": closed,
            "change_pct": _q(change, "0.1"),
            "change_from": previous["label"] if comparable else None,
            "comparable": comparable,
            "_gross": gross,
            "_spend": spend,
            "_sales": sales,
            "_visits": row.get("visits_unique"),
            "_conversion": row.get("conversion_pct"),
        })
        if row["complete"] and gross is not None:
            previous = out[-1]
    return out


# --------------------------------------------------------------------------------------------
# Lucro e perda: até onde a origem vai
# --------------------------------------------------------------------------------------------

def _result(months: list[dict[str, Any]], has_costs: bool) -> dict[str, Any]:
    # Só mês fechado com relatório de Ads do mês inteiro: somar um mês com Ads parcial inflaria a sobra.
    closed = [m for m in months if m["closed_with_ads"]]
    complete = [m for m in months if m["complete"] and m["_gross"] is not None]
    gross = sum((m["_gross"] for m in closed), ZERO) if closed else None
    spend = sum((m["_spend"] for m in closed), ZERO) if closed else None
    missing = [c for c in RESULT_COMPONENTS if c["id"] != "cogs" or not has_costs]
    return {
        "status": "partial" if gross is not None else "unavailable",
        "basis": "meses fechados com Ads do mês inteiro",
        "months": [m["label"] for m in closed],
        "months_without_ads": [m["label"] for m in complete if not m["closed_with_ads"]],
        "gross": _q(gross),
        "ads_spend": _q(spend),
        "media_margin": _q(gross - spend) if (gross is not None and spend is not None) else None,
        "media_margin_pct": _q(_div((gross - spend) * HUNDRED, gross)) if (gross is not None and spend) else None,
        "ads_share_pct": _q(_div(spend * HUNDRED, gross)) if (gross and spend is not None) else None,
        "ads_months": len(closed),
        "unavailable_components": missing,
        "note": ("Faturamento menos gasto em Ads é margem de mídia, não lucro: faltam "
                 + ", ".join(c["short"] for c in missing)
                 + ". Cada componente ausente diz o que importar para fechá-lo."),
    }


# --------------------------------------------------------------------------------------------
# Onde está o dinheiro: faixa de preço e tipo de comprador
# --------------------------------------------------------------------------------------------

def _share_rows(items: list[dict[str, Any]], key: str, label_of) -> list[dict[str, Any]]:
    total = sum((_d(r.get("gross")) or ZERO for r in items), ZERO)
    buyers_total = sum((_d(r.get("buyers")) or ZERO for r in items), ZERO)
    rows: list[dict[str, Any]] = []
    for item in items:
        gross = _d(item.get("gross"))
        buyers = _d(item.get("buyers"))
        rows.append({
            "key": str(item.get(key) or ""),
            "label": label_of(item),
            "gross": _q(gross),
            "share_pct": _q(_div((gross or ZERO) * HUNDRED, total), "0.1"),
            "buyers": _q(buyers, "1"),
            "buyers_pct": _q(_div((buyers or ZERO) * HUNDRED, buyers_total), "0.1"),
            "conversion_pct": _q(_d(item.get("conversion_pct"))),
            "gross_per_buyer": _q(_div(gross, buyers)),
            "sales_share_pct": _q(_d(item.get("sales_share_pct")), "0.1"),
        })
    return rows


def _br_day(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}"


def latest_period_blocks(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    """Faixas de preço e tipos de comprador de um período só: o mais recente (no empate, o mais longo).

    Cada exportação da Evolução do negócio traz esses blocos para o período inteiro dela, com chave por período. Dois
    arquivos de períodos diferentes (ex.: um trimestre e o ano até hoje) ficam lado a lado na base e nunca se somam:
    somariam as mesmas vendas e os mesmos compradores duas vezes (ADR 0030).
    """
    bands = store.list_business(workspace_id, profile_id, "price_band")
    buyer_types = store.list_business(workspace_id, profile_id, "buyer_type")
    periods = sorted({(str(r["period_start"]), str(r["period_end"])) for r in bands + buyer_types
                      if r.get("period_start") and r.get("period_end")})
    if not periods:
        return {"period": None, "bands": bands, "buyer_types": buyer_types, "other_periods": []}
    # Ordenados pelo início: no empate do fim, o primeiro encontrado é o que começa antes (o mais longo).
    chosen = max(periods, key=lambda p: p[1])

    def in_chosen(row: dict[str, Any]) -> bool:
        return (str(row.get("period_start")), str(row.get("period_end"))) == chosen

    return {
        "period": {"from": chosen[0], "to": chosen[1]},
        "bands": [r for r in bands if in_chosen(r)],
        "buyer_types": [r for r in buyer_types if in_chosen(r)],
        "other_periods": [{"from": start, "to": end} for start, end in periods if (start, end) != chosen],
    }


def _where_money_is(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    blocks = latest_period_blocks(store, workspace_id, profile_id)
    bands, buyer_types = blocks["bands"], blocks["buyer_types"]
    if not bands and not buyer_types:
        return {"status": "unavailable",
                "reason": ("Relatório de evolução do negócio não publicado: sem ele não há corte de receita por "
                           "faixa de preço nem por tipo de comprador."),
                "bands": [], "buyer_types": []}
    period = blocks["period"] or {"from": None, "to": None}
    note = ("Blocos do relatório de evolução do negócio, do período inteiro exportado — não do período do "
            "topo da tela. Cada bloco arredonda por conta própria: não somar um com o outro.")
    others = blocks["other_periods"]
    if others:
        listed = ", ".join(f"{_br_day(p['from'])} a {_br_day(p['to'])}" for p in others)
        note += (f" Outro(s) período(s) publicado(s): {listed}. Vale o mais recente; períodos diferentes nunca se "
                 "somam (contariam as mesmas vendas duas vezes).")
    return {
        "status": "ok",
        "period": period,
        "bands": _share_rows(bands, "band", lambda r: _band_label(str(r.get("band") or ""))),
        "buyer_types": _share_rows(buyer_types, "buyer_type", lambda r: str(r.get("buyer_type") or "")),
        "note": note,
    }


def _band_label(band: str) -> str:
    """Rótulo da faixa como o relatório traz, em reais e legível ('0-29' -> 'Até R$ 29')."""
    raw = band.strip()
    if not raw:
        return "Sem faixa"
    if raw.lower().startswith("maior"):
        value = raw.split()[-1]
        return f"Acima de R$ {value}"
    if "-" in raw:
        low, high = raw.split("-", 1)
        return f"Até R$ {high}" if low.strip() in ("0", "") else f"R$ {low} a R$ {high}"
    return raw


# --------------------------------------------------------------------------------------------
# Produtos: receita de Ads (atribuída) por anúncio vendido
# --------------------------------------------------------------------------------------------

def _products(store: LocalStore, workspace_id: str, profile_id: str, has_costs: bool) -> dict[str, Any]:
    facts = store.list_ads_sales(workspace_id, profile_id)
    if not facts:
        return {"status": "unavailable",
                "reason": ("Relatório de vendas por publicidade não publicado: sem ele não há receita por "
                           "produto nesta base."),
                "rows": [], "totals": None}
    grouped: dict[str, dict[str, Any]] = {}
    for fact in facts:
        key = str(fact.get("sold_id") or "")
        if not key:
            continue
        item = grouped.setdefault(key, {"sold_id": key, "title": fact.get("sold_title"), "revenue": ZERO,
                                        "orders": ZERO, "months": set(), "same_listing": False})
        item["revenue"] += _d(fact.get("revenue")) or ZERO
        item["orders"] += _d(fact.get("orders")) or ZERO
        if fact.get("period_start"):
            item["months"].add(str(fact["period_start"])[:7])
        if fact.get("same_listing"):
            item["same_listing"] = True
        if not item["title"] and fact.get("sold_title"):
            item["title"] = fact.get("sold_title")
    ordered = sorted(grouped.values(), key=lambda item: item["revenue"], reverse=True)
    total_revenue = sum((item["revenue"] for item in ordered), ZERO)
    total_orders = sum((item["orders"] for item in ordered), ZERO)

    def public(item: dict[str, Any], position: int, cumulative_pct: Decimal | None = None) -> dict[str, Any]:
        return {
            "position": position,
            "sold_id": item["sold_id"],
            "title": item["title"],
            "revenue": _q(item["revenue"]),
            "orders": _q(item["orders"], "1"),
            "ticket": _q(_div(item["revenue"], item["orders"])),
            "share_pct": _q(_div(item["revenue"] * HUNDRED, total_revenue), "0.1"),
            "orders_share_pct": _q(_div(item["orders"] * HUNDRED, total_orders), "0.1"),
            "cumulative_pct": _q(cumulative_pct, "0.1"),
            "months": sorted(item["months"]),
            "margin": None,
            "margin_status": "unavailable",
        }

    rows: list[dict[str, Any]] = []
    cumulative = ZERO
    products_to_80: int | None = None
    for position, item in enumerate(ordered, start=1):
        cumulative += item["revenue"]
        share_cum = _div(cumulative * HUNDRED, total_revenue)
        if products_to_80 is None and share_cum is not None and share_cum >= Decimal(80):
            products_to_80 = position
        if position <= PRODUCT_ROWS:
            rows.append(public(item, position, share_cum))

    # "Mais vendido" é outra pergunta: ordena por número de vendas, não por receita. Os dois rankings
    # raramente têm o mesmo primeiro lugar, e é essa diferença que decide onde mexer.
    by_orders = sorted(ordered, key=lambda item: (item["orders"], item["revenue"]), reverse=True)
    rows_by_orders = [public(item, position) for position, item in enumerate(by_orders[:PRODUCT_ROWS], start=1)]
    top_revenue, top_orders = (ordered[0] if ordered else None), (by_orders[0] if by_orders else None)
    return {
        "status": "partial_actual",
        "basis": "ads_attributed",
        "rows": rows,
        "rows_by_orders": rows_by_orders,
        "best_sellers": {
            "same_product": bool(top_revenue and top_orders and top_revenue["sold_id"] == top_orders["sold_id"]),
            "by_revenue": public(top_revenue, 1) if top_revenue else None,
            "by_orders": public(top_orders, 1) if top_orders else None,
        } if ordered else None,
        "totals": {
            "products": len(ordered),
            "revenue": _q(total_revenue),
            "orders": _q(total_orders, "1"),
            "shown": len(rows),
            "top10_pct": _q(_div(sum((i["revenue"] for i in ordered[:10]), ZERO) * HUNDRED, total_revenue), "0.1"),
            "products_to_80_pct": products_to_80,
        },
        "margin": {
            "status": "unavailable",
            "reason": ("O relatório identifica o anúncio (MLB), não o SKU, e não traz custo, tarifa nem frete. "
                       "Sem o vínculo anúncio → SKU → custo a margem por produto não existe."
                       if has_costs else
                       "Faltam o custo por SKU e o vínculo anúncio → SKU: sem eles não há margem por produto."),
            "how_to_fix": ("Importe a planilha de vendas (traz pedido, anúncio e SKU juntos) e cadastre o custo "
                           "por SKU em Dados › Custos e despesas."),
        },
        "note": ("Receita de Ads por produto: a venda aconteceu depois de um clique no anúncio e pode ser de "
                 "outro produto seu. É atribuição do Mercado Ads — não é a receita total do produto nem venda "
                 "a mais por causa dos Ads."),
    }


# --------------------------------------------------------------------------------------------
# Vazamentos: só com evidência na base
# --------------------------------------------------------------------------------------------

def _campaign_leaks(store: LocalStore, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
    """Campanha que ficou abaixo do ROAS objetivo configurado nela: o excesso de gasto é medido, não estimado."""
    by_campaign: dict[str, dict[str, Any]] = {}
    for row in store.list_campaign_summary_weeks(workspace_id, profile_id):
        name = str(row.get("campaign_name") or "")
        if not name:
            continue
        item = by_campaign.setdefault(name, {"spend": ZERO, "revenue": ZERO, "target": None, "periods": 0})
        item["spend"] += _d(row.get("spend")) or ZERO
        item["revenue"] += _d(row.get("revenue")) or ZERO
        item["periods"] += 1
        target = _d(row.get("roas_target"))
        if target is not None and target > ZERO:
            item["target"] = target
    out: list[dict[str, Any]] = []
    for name, item in by_campaign.items():
        target, spend, revenue = item["target"], item["spend"], item["revenue"]
        if target is None or spend <= LEAK_MIN_SPEND:
            continue
        roas = _div(revenue, spend)
        if roas is None or roas >= target:
            continue
        needed = revenue / target  # gasto que o ROAS objetivo permitiria para a receita obtida
        out.append({
            "campaign": name,
            "spend": _q(spend),
            "revenue": _q(revenue),
            "roas": _q(roas),
            "roas_target": _q(target),
            "excess_spend": _q(spend - needed),
        })
    return sorted(out, key=lambda item: Decimal(item["excess_spend"]), reverse=True)


def _ads_without_sales(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date="0001-01-01", end_date="9999-12-31")
    spend = ZERO
    ads = 0
    total_spend = ZERO
    for fact in facts:
        fact_spend = _d(fact.get("spend")) or ZERO
        total_spend += fact_spend
        orders = _d(fact.get("attributed_orders"))
        revenue = _d(fact.get("total_attributed_revenue"))
        if fact_spend > LEAK_MIN_SPEND and (orders or ZERO) == ZERO and (revenue or ZERO) == ZERO:
            spend += fact_spend
            ads += 1
    return {"spend": spend, "ads": ads, "total_spend": total_spend, "facts": len(facts)}


def _leaks(store: LocalStore, workspace_id: str, profile_id: str, months: list[dict[str, Any]],
           bands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []

    campaigns = _campaign_leaks(store, workspace_id, profile_id)
    if campaigns:
        total_excess = sum((Decimal(c["excess_spend"]) for c in campaigns), ZERO)
        out.append({
            "id": "campaign-below-target",
            "severity": "high" if len(campaigns) > 2 else "medium",
            "title": "Campanha abaixo do ROAS objetivo",
            "text": (f"{len(campaigns)} campanha(s) ficaram abaixo do ROAS objetivo configurado nelas. "
                     f"Pelo objetivo declarado, {money(total_excess)} de gasto não se pagou no período."),
            "value": _q(total_excess),
            "unit": "money",
            "basis": "observado",
            "source": "Relatório de campanhas",
            "evidence": campaigns[:8],
        })

    zero = _ads_without_sales(store, workspace_id, profile_id)
    if zero["ads"]:
        share = _div(zero["spend"] * HUNDRED, zero["total_spend"])
        out.append({
            "id": "ads-without-sales",
            "severity": "high" if (share or ZERO) >= Decimal(10) else "medium",
            "title": "Anúncio que gastou sem venda atribuída",
            "text": (f"{num(Decimal(zero['ads']), 0)} anúncio(s) consumiram {money(zero['spend'])} sem nenhuma "
                     f"venda atribuída no período do relatório — {pct(share, 1)} de todo o investimento."),
            "value": _q(zero["spend"]),
            "unit": "money",
            "basis": "observado",
            "source": "Relatório de anúncios (Product Ads)",
            "evidence": [{"ads": zero["ads"], "spend": _q(zero["spend"]), "total_spend": _q(zero["total_spend"]),
                          "share_pct": _q(share, "0.1")}],
        })

    complete = [m for m in months if m["complete"] and m["_conversion"] is not None]
    if len(complete) >= 2:
        best = max(complete, key=lambda m: m["_conversion"])
        last = complete[-1]
        if best is not last and last["_conversion"] < best["_conversion"] and last["_visits"]:
            lost_sales = last["_visits"] * (best["_conversion"] - last["_conversion"]) / HUNDRED
            ticket = _div(last["_gross"], last["_sales"])
            lost = (lost_sales * ticket) if ticket is not None else None
            out.append({
                "id": "conversion-drop",
                "severity": "medium",
                "title": "Conversão caiu entre meses fechados",
                "text": (f"A conversão caiu de {pct(best['_conversion'], 2)} em {best['label']} para "
                         f"{pct(last['_conversion'], 2)} em {last['label']}. Nas visitas de {last['label']}, "
                         f"a taxa antiga daria cerca de {num(lost_sales, 0)} vendas a mais"
                         + (f" ({money(lost)} pelo ticket do mês)." if lost is not None else ".")),
                "value": _q(lost) if lost is not None else None,
                "unit": "money",
                "basis": "estimado",
                "source": account_trend.SOURCE_LABEL,
                "evidence": [{"month": m["month"], "conversion_pct": m["conversion_pct"], "visits": m["visits"]}
                             for m in complete],
            })

    canceled = [m for m in months if m["canceled_value"] is not None]
    if canceled:
        total = sum((Decimal(m["canceled_value"]) for m in canceled), ZERO)
        returned = sum((Decimal(m["returned_value"]) for m in canceled if m["returned_value"] is not None), ZERO)
        gross_rows = [m for m in canceled if m["_gross"] is not None]
        gross = sum((m["_gross"] for m in gross_rows), ZERO)
        share = _div((total + returned) * HUNDRED, gross)
        declared_zero = total == ZERO and returned == ZERO
        # O zero do relatório só é afirmado como valor quando nada o contradiz: com a planilha de vendas publicada
        # e pedidos cancelados/devolvidos no mesmo mês, o zero não representa a conta (Conferência de fontes).
        sheet = monthly_status_counts(
            store.list_order_lines(workspace_id, profile_id=profile_id, date_from="0001-01-01", date_to="9999-12-31")
        ) if declared_zero else {}
        contradicted = [m for m in canceled
                        if (sheet.get(m["month"]) or {}).get("cancelled_orders")
                        or (sheet.get(m["month"]) or {}).get("returned_orders")]
        if contradicted:
            zero_text = (
                f" Mas a planilha de vendas tem {sum(sheet[m['month']]['cancelled_orders'] for m in contradicted)} "
                f"pedido(s) cancelado(s) e {sum(sheet[m['month']]['returned_orders'] for m in contradicted)} "
                f"devolvido(s) em {', '.join(m['label'] for m in contradicted)}: o zero deste relatório não "
                "representa a conta. Para cancelamentos e devoluções, use a planilha de vendas (veja a Conferência "
                "de fontes)."
            )
        elif declared_zero:
            zero_text = " Zero declarado pela origem não é ausência de dado: é o valor que o relatório traz."
        else:
            zero_text = ""
        out.append({
            "id": "canceled-returned",
            "severity": "medium" if contradicted or (share or ZERO) >= Decimal(3) else "low",
            "title": "Cancelados e devolvidos",
            "text": (f"O relatório declara {money(total)} cancelados e {money(returned)} devolvidos nos meses "
                     f"cobertos" + (f" — {pct(share, 2)} das vendas brutas." if share is not None else ".")
                     + zero_text),
            # Zero contradito pela planilha não vira o número de destaque do cartão.
            "value": None if contradicted else _q(total + returned),
            "unit": "money",
            "basis": "observado",
            "source": "Relatório de evolução do negócio",
            "evidence": [{"month": m["month"], "canceled_value": m["canceled_value"],
                          "returned_value": m["returned_value"]} for m in canceled]
                        + [{"month": m["month"], "source": "planilha de vendas",
                            "cancelled_orders": sheet[m["month"]]["cancelled_orders"],
                            "returned_orders": sheet[m["month"]]["returned_orders"]} for m in contradicted],
        })

    with_conversion = [b for b in bands if b["conversion_pct"] is not None and b["gross"] is not None]
    if len(with_conversion) >= 2:
        worst = min(with_conversion, key=lambda b: Decimal(b["conversion_pct"]))
        best = max(with_conversion, key=lambda b: Decimal(b["conversion_pct"]))
        if Decimal(worst["conversion_pct"]) < Decimal(best["conversion_pct"]):
            out.append({
                "id": "band-conversion",
                "severity": "low",
                "title": "Faixa de preço que converte menos",
                "text": (f"A faixa {worst['label']} converte {pct(Decimal(worst['conversion_pct']), 2)}, contra "
                         f"{pct(Decimal(best['conversion_pct']), 2)} da faixa {best['label']}. A conversão por "
                         "faixa é do relatório e não separa preço de mix de produtos."),
                "value": worst["conversion_pct"],
                "unit": "percent",
                "basis": "observado",
                "source": "Relatório de evolução do negócio",
                "evidence": [{"band": b["label"], "conversion_pct": b["conversion_pct"], "gross": b["gross"]}
                             for b in with_conversion],
            })
    return out


# --------------------------------------------------------------------------------------------
# Onde focar
# --------------------------------------------------------------------------------------------

def _focus(months: list[dict[str, Any]], where: dict[str, Any], products: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    bands = [b for b in (where.get("bands") or [])
             if b["gross"] is not None and b["share_pct"] is not None and b["buyers_pct"] is not None]
    if bands:
        top = max(bands, key=lambda b: Decimal(b["gross"]))
        out.append({
            "id": "band-concentration",
            "title": "O faturamento está concentrado em uma faixa",
            "text": (f"A faixa {top['label']} responde por {pct(Decimal(top['share_pct']), 1)} do faturamento do "
                     f"período com {pct(Decimal(top['buyers_pct']), 1)} dos compradores"
                     + (f" ({money(Decimal(top['gross_per_buyer']))} por comprador)." if top["gross_per_buyer"] else ".")),
            "source": "Relatório de evolução do negócio",
        })
    types = [t for t in (where.get("buyer_types") or [])
             if t["buyers"] is not None and t["buyers_pct"] is not None and t["share_pct"] is not None]
    if types:
        new = max(types, key=lambda t: Decimal(t["buyers"]))
        others = [t for t in types if t is not new]
        if others:
            out.append({
                "id": "buyer-mix",
                "title": "Quem compra: novo ou recorrente",
                "text": (f"{new['label']} são {pct(Decimal(new['buyers_pct']), 1)} dos compradores e "
                         f"{pct(Decimal(new['share_pct']), 1)} do faturamento. O resto do faturamento vem de "
                         + ", ".join(f"{t['label'].lower()} ({pct(Decimal(t['share_pct']), 1)})" for t in others)
                         + "."),
                "source": "Relatório de evolução do negócio",
            })
    best = products.get("best_sellers")
    if best and best.get("by_revenue") and best.get("by_orders"):
        revenue_top, orders_top = best["by_revenue"], best["by_orders"]
        if best["same_product"]:
            out.append({
                "id": "best-seller",
                "title": "O mais vendido também é o que mais fatura",
                "text": (f"{(revenue_top['title'] or revenue_top['sold_id'])[:70]}: "
                         f"{money(Decimal(revenue_top['revenue']))} em {revenue_top['orders']} vendas "
                         f"({pct(Decimal(revenue_top['share_pct']), 1)} da receita de Ads)."),
                "source": "Relatório de vendas por publicidade",
            })
        else:
            out.append({
                "id": "best-seller",
                "title": "O mais vendido não é o que mais fatura",
                "text": (f"Em vendas, o primeiro é {(orders_top['title'] or orders_top['sold_id'])[:60]} "
                         f"({orders_top['orders']} vendas, ticket {money(Decimal(orders_top['ticket']))}). Em receita, é "
                         f"{(revenue_top['title'] or revenue_top['sold_id'])[:60]} "
                         f"({money(Decimal(revenue_top['revenue']))} em {revenue_top['orders']} vendas, ticket "
                         f"{money(Decimal(revenue_top['ticket']))}). Girar volume e girar dinheiro são decisões "
                         "diferentes; qual vale mais só a margem diz, e ela depende do custo por SKU."),
                "source": "Relatório de vendas por publicidade",
            })
    totals = products.get("totals")
    if totals and totals.get("products_to_80_pct"):
        out.append({
            "id": "product-concentration",
            "title": "Onde a receita de publicidade se concentra",
            "text": (f"{totals['products_to_80_pct']} de {totals['products']} produtos fazem 80% da receita "
                     f"atribuída à publicidade; os 10 primeiros fazem {pct(Decimal(totals['top10_pct']), 1)}. "
                     "Mexer no topo move o resultado; na cauda, quase nada."),
            "source": "Relatório de vendas por publicidade",
        })
    complete = [m for m in months if m["complete"] and m["_gross"] is not None]
    if len(complete) >= 2:
        last, previous = complete[-1], complete[-2]
        direction = "cresceu" if last["_gross"] > previous["_gross"] else "caiu"
        change = _div((last["_gross"] - previous["_gross"]) * HUNDRED, previous["_gross"])
        out.append({
            "id": "last-closed-month",
            "title": "Último mês fechado",
            "text": (f"{last['label']} {direction} {pct(abs(change) if change is not None else None, 1)} "
                     f"sobre {previous['label']} ({money(last['_gross'])} contra {money(previous['_gross'])})."),
            "source": account_trend.SOURCE_LABEL,
        })
    return out


# --------------------------------------------------------------------------------------------
# Tendência, sazonalidade e participação de mercado
# --------------------------------------------------------------------------------------------

def _year_over_year(complete: list[dict[str, Any]]) -> dict[str, Any]:
    """Cada mês fechado contra o mesmo mês do ano anterior, quando os dois estão na base e fechados.

    Comparar dezembro com dezembro tira a época do ano da comparação, o que mês contra mês não faz. Precisa do mesmo
    mês do ano anterior: meses de um ano só, mesmo que sejam os doze, não formam nenhum par (a mensagem antiga dava a
    entender o contrário, ADR 0030). Mês incompleto não entra.
    """
    by_month = {m["month"]: m for m in complete}
    pairs: list[dict[str, Any]] = []
    for m in complete:
        previous = by_month.get(f"{int(m['month'][:4]) - 1}{m['month'][4:]}")
        if previous is None:
            continue
        change = _div((m["_gross"] - previous["_gross"]) * HUNDRED, previous["_gross"])
        pairs.append({
            "month": m["month"], "label": m["label"],
            "previous_month": previous["month"], "previous_label": previous["label"],
            "gross": m["gross"], "previous_gross": previous["gross"], "change_pct": _q(change, "0.1"),
            "sales_count": m["sales_count"], "previous_sales_count": previous["sales_count"],
        })
    year = int(complete[-1]["month"][:4]) if complete else datetime.now(UTC).year
    how_to_fix = (f"Exporte Métricas › Desempenho dos produtos por mês e o Evolução do negócio de 01/01/{year - 1} a "
                  f"31/12/{year - 1} e importe em Dados › Importar planilhas: os meses de {year - 1} entram na mesma "
                  f"série, sem substituir os de {year}. Na Evolução da conta, escolha o mesmo mês dos dois anos.")
    if pairs:
        return {
            "status": "ok",
            "months_complete": len(complete),
            "months_needed": YEAR_OVER_YEAR_MIN_SPAN,
            "reason": (f"{len(pairs)} mês(es) fechado(s) com o mesmo mês do ano anterior na base. Faturamento é o do "
                       "relatório da conta (inclui canceladas e devolvidas)."),
            "how_to_fix": how_to_fix,
            "pairs": pairs,
        }
    if complete:
        one_year = len({m["month"][:4] for m in complete}) == 1
        reason = (f"Comparar com o ano anterior exige o mesmo mês do ano anterior, fechado, na base. Os meses fechados "
                  f"vão de {complete[0]['label']} a {complete[-1]['label']} ({len(complete)}), e nenhum tem o mesmo mês "
                  "do ano anterior" + (": meses de um ano só, mesmo que sejam os doze, não formam nenhum par."
                                       if one_year else "."))
    else:
        reason = "Comparar com o ano anterior exige o mesmo mês dos dois anos, fechado, na base; não há mês fechado."
    return {
        "status": "insufficient_history",
        "months_complete": len(complete),
        "months_needed": YEAR_OVER_YEAR_MIN_SPAN,
        "reason": reason,
        "how_to_fix": how_to_fix,
        "pairs": [],
    }


def _trend(months: list[dict[str, Any]]) -> dict[str, Any]:
    complete = [m for m in months if m["complete"] and m["_gross"] is not None]
    seasonality = _year_over_year(complete)
    if len(complete) < TREND_MIN_MONTHS:
        return {
            "status": "insufficient_history",
            "months_complete": len(complete),
            "months_needed": TREND_MIN_MONTHS,
            "reason": (f"Tendência exige {TREND_MIN_MONTHS} meses fechados; a base tem {len(complete)}. "
                       "Com dois pontos não há tendência, só a variação de um mês para o outro."),
            "how_to_fix": ("Exporte Métricas › Desempenho dos produtos por mês desde janeiro (e o Evolução do "
                           "negócio do mesmo intervalo) e importe em Dados › Importar planilhas."),
            "points": [{"month": m["month"], "label": m["label"], "gross": m["gross"]} for m in complete],
            "seasonality": seasonality,
        }
    values = [m["_gross"] for m in complete]
    first, last = values[0], values[-1]
    steps = len(values) - 1
    # Por mês de calendário, não por ponto: com um buraco na série (ex.: jan–mar de um ano e jan–mar do seguinte), dividir
    # pelo número de pontos daria a variação de 14 meses como se fossem 5.
    elapsed = ((int(complete[-1]["month"][:4]) - int(complete[0]["month"][:4])) * 12
               + int(complete[-1]["month"][5:7]) - int(complete[0]["month"][5:7]))
    cagr = _div((last - first) * HUNDRED, first * elapsed) if first and elapsed else None
    ups = sum(1 for a, b in pairwise(values) if b > a)
    return {
        "status": "ok",
        "months_complete": len(complete),
        "direction": "alta" if last > first else "baixa" if last < first else "estável",
        "avg_change_pct": _q(cagr, "0.1"),
        "months_up": ups,
        "months_down": steps - ups,
        "points": [{"month": m["month"], "label": m["label"], "gross": m["gross"]} for m in complete],
        "note": ("Variação média por mês entre o primeiro e o último mês fechado. Não separa preço de volume "
                 "nem prevê o mês seguinte."),
        "seasonality": seasonality,
    }


def _market_share() -> dict[str, Any]:
    return {
        "status": "unavailable",
        "reason": ("Participação de mercado precisa da venda total da categoria ou da venda dos concorrentes, e "
                   "nenhum relatório que o Mercado Livre deixa exportar traz isso: as planilhas só têm a sua "
                   "própria conta."),
        "what_would_be_needed": [
            "Venda total da categoria por período (não exportável no Seller Center).",
            "Fonte externa licenciada de mercado, com categoria e período compatíveis.",
        ],
        "do_not_confuse": ("Participação dos Ads nas suas vendas e participação de mercado são coisas "
                           "diferentes: a primeira é atribuição dentro da sua conta."),
    }


# --------------------------------------------------------------------------------------------
# Heatmap campanha × mês (gasto de Ads, só meses fechados)
# --------------------------------------------------------------------------------------------

HEATMAP_CAMPAIGN_ROWS = 12        # teto de linhas: a matriz é leitura, não dump do relatório


def _campaign_heatmap(store: LocalStore, workspace_id: str, profile_id: str,
                      months: list[dict[str, Any]]) -> dict[str, Any]:
    """Gasto por campanha em cada mês fechado, para o heatmap campanha × mês.

    Célula sem linha no relatório é `null` (ausência registrada), nunca zero calculado; mês parcial fica
    fora das colunas — comparar gasto de mês parcial com fechado seria inventar ritmo. A participação da
    célula no total da campanha já vem calculada, para a tela não operar dinheiro.
    """
    complete = [(m["month"], m["label"]) for m in months if m["complete"]]
    month_field = [{"month": month, "label": label} for month, label in complete]
    if not complete:
        return {"status": "unavailable", "reason": "Nenhum mês fechado para montar o mapa campanha × mês.",
                "months": month_field, "rows": []}
    allowed = {month for month, _ in complete}
    spend_by: dict[str, dict[str, Decimal]] = defaultdict(dict)
    for row in store.list_campaign_summary_weeks(workspace_id, profile_id):
        month = str(row.get("week_from") or "")[:7]
        name = str(row.get("campaign_name") or "")
        if month in allowed and name:
            spend_by[name][month] = spend_by[name].get(month, ZERO) + (_d(row.get("spend")) or ZERO)
    if not spend_by:
        return {"status": "unavailable",
                "reason": "Nenhum relatório de campanhas publicado cobre os meses fechados.",
                "months": month_field, "rows": []}
    totals = {name: sum(cells.values(), ZERO) for name, cells in spend_by.items()}
    top = sorted(totals, key=lambda name: totals[name], reverse=True)[:HEATMAP_CAMPAIGN_ROWS]
    rows: list[dict[str, Any]] = []
    for name in top:
        total = totals[name]
        cells = []
        for month, _label in complete:
            if month in spend_by[name]:
                spend = spend_by[name][month]
                cells.append({"month": month, "spend": _q(spend),
                              "share_pct": _q(_div(spend * HUNDRED, total), "0.1")})
            else:
                cells.append({"month": month, "spend": None, "share_pct": None})
        rows.append({"campaign": name, "total": _q(total), "cells": cells})
    return {
        "status": "ok",
        "basis": "gasto do relatório de campanhas",
        "months": month_field,
        "rows": rows,
        "shown": len(rows),
        "campaigns_total": len(spend_by),
        "note": (f"Top {len(rows)} campanhas por gasto nos meses fechados (de {len(spend_by)} com gasto "
                 "registrado). Célula vazia = sem linha daquela campanha no mês — ausência, não zero."),
    }


# --------------------------------------------------------------------------------------------
# Montagem
# --------------------------------------------------------------------------------------------

def build_business_intelligence(store: LocalStore, *, workspace_id: str, profile_id: str) -> dict[str, Any]:
    """Leitura comercial do perfil: faturamento, resultado possível, concentração, vazamentos e foco."""
    calculated_at = datetime.now(UTC).isoformat(timespec="seconds")
    months = _months(store, workspace_id, profile_id)
    if not months:
        return {
            "status": "empty",
            "calculated_at": calculated_at,
            "message": ("Nenhum relatório da conta publicado. Exporte Métricas › Desempenho dos produtos e "
                        "Evolução do negócio e importe em Dados › Importar planilhas."),
            "months": [], "result": None, "where_money_is": None, "products": None,
            "campaign_heatmap": {"status": "unavailable",
                                  "reason": "Nenhum relatório da conta publicado.",
                                  "months": [], "rows": []},
            "leaks": [], "focus": [], "trend": None, "market_share": _market_share(),
        }
    has_costs = bool(store.list_manual_cost_entries(workspace_id, profile_id=profile_id))
    where = _where_money_is(store, workspace_id, profile_id)
    products = _products(store, workspace_id, profile_id, has_costs)
    leaks = _leaks(store, workspace_id, profile_id, months, where.get("bands") or [])
    complete = [m for m in months if m["complete"]]
    last = months[-1]
    data_as_of = date.fromisoformat(f"{last['month']}-01")
    public_months = [{k: v for k, v in m.items() if not k.startswith("_")} for m in months]
    return {
        "status": "ok",
        "currency": "BRL",
        "calculated_at": calculated_at,
        "data_as_of": data_as_of.replace(day=max(1, int(last["days_covered"] or 1))).isoformat(),
        "coverage": {
            "from": months[0]["month"], "to": last["month"], "months": len(months),
            "complete": len(complete), "partial": [m["month"] for m in months if not m["complete"]],
            "sources": sorted({m["source"] for m in months if m.get("source")}),
        },
        "months": public_months,
        "result": _result(months, has_costs),
        "where_money_is": where,
        "products": products,
        "campaign_heatmap": _campaign_heatmap(store, workspace_id, profile_id, months),
        "leaks": leaks,
        "focus": _focus(months, where, products),
        "trend": _trend(months),
        "market_share": _market_share(),
        "rules": {
            "gross": ("Vendas brutas do Mercado Livre: incluem canceladas e devolvidas e não passam pela "
                      "planilha de vendas."),
            "media_margin": "Faturamento menos gasto em Ads. Não é lucro: falta CMV, tarifa, frete e imposto.",
            "attribution": ("Receita por produto é atribuída à publicidade (venda depois do clique, podendo ser "
                            "de outro produto seu), não a receita total do produto."),
            "partial": "Mês sem todos os dias fica marcado e fora dos totais de meses fechados.",
        },
    }
