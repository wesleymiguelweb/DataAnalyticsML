"""Controle de CPC e ROAS objetivo das campanhas de Product Ads.

No Product Ads o vendedor não define lance nem CPC: define, por campanha, o orçamento diário e o
ROAS objetivo, e escolhe quais anúncios ficam na campanha. O Mercado Livre ajusta o CPC no leilão
para buscar o ROAS objetivo. Por isso o controle aqui traduz o CPC em decisões sobre essas três
alavancas.

Contas (todas por razão das somas):

- CPC = investimento ÷ cliques; receita por clique (RPC) = receita atribuída ÷ cliques;
- ACOS real = investimento ÷ receita atribuída; ROAS real = receita ÷ investimento;
- CPC máximo = RPC × ACOS máximo aceito (o CPC acima do qual o ACOS passa do máximo);
- aproveitamento do objetivo = ROAS real ÷ ROAS objetivo (quanto do objetivo vira realidade);
- ROAS objetivo sugerido = (1 ÷ ACOS máximo) ÷ aproveitamento — o objetivo a configurar para o
  ROAS real chegar ao mínimo aceito, dado o quanto a campanha costuma entregar do objetivo;
- uso do orçamento = gasto por dia ÷ orçamento diário.

Regras de recomendação (com amostra mínima de 100 cliques e 5 vendas na campanha):

- ACOS real acima do máximo → subir o ROAS objetivo para o sugerido (CPC e volume caem);
- ACOS real até 60% do máximo e orçamento usado em 90% ou mais → aumentar orçamento em 20%;
- ACOS real até 60% do máximo e orçamento sobrando → baixar o ROAS objetivo (ganhar volume);
- senão → manter. Abaixo da amostra mínima → pouco dado, não mexer.

Anúncios: cliques sem venda (vendas esperadas pela conversão da campanha ≥ 2 e nenhuma venda),
ACOS acima do máximo com 50+ cliques, CPC acima do dobro da média da campanha. Receita atribuída
inclui vendas indiretas (outro anúncio comprado depois do clique) e não prova venda incremental.
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics import sales_completeness
from backend.app.analytics.ads_suggestion import suggest_ads_targets
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
MIN_CLICKS = Decimal(100)
MIN_ORDERS = Decimal(5)
SCALE_ACOS_SHARE = Decimal("0.6")
BUDGET_LIMITED = Decimal("0.9")
BUDGET_STEP = Decimal("1.2")
ACCOUNT = "__conta__"
ADS_EXPECTED_ORDERS = Decimal(2)


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "", "-") else Decimal(str(value))


def _s(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _div(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den


def _br(value: Decimal | None, places: int = 2) -> str:
    if value is None:
        return "—"
    q = value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    whole, _, frac = f"{abs(q):f}".partition(".")
    text = f"{int(whole):,}".replace(",", ".") + (f",{frac}" if places else "")
    return ("-" if q < 0 else "") + text


class Acc:
    __slots__ = ("clicks", "impressions", "orders", "revenue", "spend")

    def __init__(self) -> None:
        self.spend = ZERO
        self.revenue = ZERO
        self.clicks = ZERO
        self.impressions = ZERO
        self.orders = ZERO

    def add(self, fact: dict[str, Any]) -> None:
        self.spend += _d(fact.get("spend")) or ZERO
        self.revenue += _d(fact.get("total_attributed_revenue") if "total_attributed_revenue" in fact else fact.get("revenue")) or ZERO
        self.clicks += _d(fact.get("clicks")) or ZERO
        self.impressions += _d(fact.get("impressions")) or ZERO
        self.orders += _d(fact.get("attributed_orders") if "attributed_orders" in fact else fact.get("orders")) or ZERO

    def metrics(self, acos_max: Decimal | None) -> dict[str, Any]:
        cpc = _div(self.spend, self.clicks)
        rpc = _div(self.revenue, self.clicks)
        acos = _div(self.spend * HUNDRED, self.revenue)
        cpc_max = rpc * acos_max / HUNDRED if (rpc is not None and acos_max is not None) else None
        return {
            "spend": _s(self.spend), "attributed_revenue": _s(self.revenue), "clicks": _s(self.clicks, "1"),
            "impressions": _s(self.impressions, "1"), "orders": _s(self.orders, "1"),
            "cpc": _s(cpc), "revenue_per_click": _s(rpc), "ctr": _s(_div(self.clicks * HUNDRED, self.impressions)),
            "cvr": _s(_div(self.orders * HUNDRED, self.clicks)), "acos": _s(acos), "roas": _s(_div(self.revenue, self.spend)),
            "sales_per_impression": _s(_div(self.orders * HUNDRED, self.impressions), "0.001"),
            "cpc_max": _s(cpc_max),
        }


def _month_bounds(month: str) -> tuple[date, date]:
    year, mon = int(month[:4]), int(month[5:7])
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1])


MAX_DROP = Decimal("0.75")
MIN_RAISE = Decimal("1.1")


def _recommend(acc: Acc, acos_max: Decimal | None, roas_target: Decimal | None, budget_use: Decimal | None,
               account_yield: Decimal | None, daily_budget: Decimal | None, status: str | None) -> dict[str, Any]:
    if status and status.lower().startswith("paus"):
        return {"action": "pausada", "text": "Pausada na exportação; números do período em que esteve ativa."}
    if acos_max is None:
        return {"action": "definir_acos", "text": "Defina o ACOS máximo da conta para receber recomendação."}
    if acc.clicks < MIN_CLICKS or acc.orders < MIN_ORDERS:
        return {"action": "pouco_dado", "text": f"{_br(acc.clicks, 0)} cliques e {_br(acc.orders, 0)} vendas: espere mais antes de mexer."}
    acos = _div(acc.spend * HUNDRED, acc.revenue)
    roas_real = _div(acc.revenue, acc.spend)
    own_yield = _div(roas_real, roas_target) if roas_target else None
    yield_used = own_yield if own_yield is not None else account_yield
    if yield_used is not None:
        yield_used = min(max(yield_used, Decimal("0.3")), Decimal("1.5"))
    roas_min = HUNDRED / acos_max
    if acos is None or acos > acos_max:
        suggested = roas_min / yield_used if yield_used else roas_min
        if roas_target is not None:
            suggested = max(suggested, roas_target * MIN_RAISE)
        return {
            "action": "subir_roas_objetivo",
            "suggested_roas_target": _s(suggested, "0.1"),
            "text": f"ACOS {_br(acos)}% acima de {_br(acos_max)}%. Suba para {_br(suggested, 1)}: CPC e volume caem.",
        }
    if acos <= acos_max * SCALE_ACOS_SHARE:
        if budget_use is not None and budget_use >= BUDGET_LIMITED and daily_budget is not None:
            new_budget = daily_budget * BUDGET_STEP
            return {
                "action": "aumentar_orcamento",
                "suggested_daily_budget": _s(new_budget),
                "text": (f"ACOS {_br(acos)}% e orçamento {_br(budget_use * HUNDRED, 0)}% usado. "
                         f"Suba o orçamento para R$ {_br(new_budget)}/dia."),
            }
        target_acos = acos_max * Decimal("0.8")
        suggested = (HUNDRED / target_acos) / yield_used if yield_used else HUNDRED / target_acos
        if roas_target is not None and suggested < roas_target:
            step = max(suggested, roas_target * MAX_DROP)
            partial = step > suggested
            return {
                "action": "baixar_roas_objetivo",
                "suggested_roas_target": _s(step, "0.1"),
                "final_roas_target": _s(suggested, "0.1"),
                "text": (f"ACOS {_br(acos)}%"
                         + (f", orçamento {_br(budget_use * HUNDRED, 0)}% usado" if budget_use is not None else "")
                         + f". Baixe para {_br(step, 1)}"
                         + (f" (alvo {_br(suggested, 1)}, até −25% por vez)" if partial else "")
                         + "; reavalie em 14 dias."),
            }
    return {"action": "manter", "text": f"ACOS {_br(acos)}% dentro de {_br(acos_max)}%."}


CAMPAIGN_TYPES = {"rentabilidade": "Rentabilidade", "crescimento": "Crescimento", "visibilidade": "Visibilidade"}


def suggest_type(roas_target: Decimal | None, acos_attr_max: Decimal | None) -> str | None:
    """Tipo sugerido pelo ROAS objetivo contra o ROAS mínimo da conta (100 ÷ ACOS máximo sobre a receita atribuída).

    Rentabilidade: objetivo de pelo menos 2× o mínimo (margem primeiro). Crescimento: entre o mínimo e 2×.
    Visibilidade: abaixo do mínimo (aceita ACOS acima do máximo para ganhar exposição). Só sugere; o tipo
    escolhido no Mercado Ads é o que vale, e o relatório exportado não o traz.
    """
    if roas_target is None or not acos_attr_max:
        return None
    roas_min = HUNDRED / acos_attr_max
    if roas_target >= roas_min * 2:
        return "rentabilidade"
    if roas_target >= roas_min:
        return "crescimento"
    return "visibilidade"


def cpc_control(store: LocalStore, *, workspace_id: str, profile_id: str, month: str,
                acos_max_override: Decimal | None = None, incrementality_override: Decimal | None = None) -> dict[str, Any]:
    """``acos_max_override`` e ``incrementality_override`` = simulação, sem gravar.

    Venda vinda de Ads (incrementalidade): parte da receita atribuída que é venda nova, que não
    aconteceria sem o anúncio. O ACOS máximo é sobre essa venda nova; sobre a receita atribuída ele
    vira ACOS máximo × incrementalidade (10% com 50% de venda nova = 5% sobre a atribuída).
    """
    start, end = _month_bounds(month)
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=start.isoformat(), end_date=end.isoformat())
    spans = {(str(f.get("period_start") or f.get("date"))[:10], str(f.get("period_end") or f.get("date"))[:10]) for f in facts}
    days = set()
    for a, b in spans:
        cursor = date.fromisoformat(a)
        while cursor <= date.fromisoformat(b):
            days.add(cursor)
            cursor += timedelta(days=1)
    covered_days = len(days)

    weeks = store.list_campaign_weeks(workspace_id, profile_id, (start - timedelta(weeks=8)).isoformat(), end.isoformat())
    # Configuração pela exportação mais recente entre o relatório por espaço e o de campanhas.
    config = store.latest_campaign_config(workspace_id, profile_id)
    weekly: dict[str, dict[str, Acc]] = defaultdict(dict)
    week_days: dict[str, int] = {}
    for row in weeks:
        weekly[row["campaign_name"]].setdefault(row["week_from"], Acc()).add(row)
        covered = row.get("days_covered")
        if covered is not None:
            week_days[row["week_from"]] = min(week_days.get(row["week_from"], 7), int(covered))

    targets = {
        (t["scope"], t["scope_key"]): value
        for t in store.list_ads_targets(workspace_id, profile_id)
        if (value := _d(t["acos_max_pct"])) is not None
    }
    saved_inc = store.list_ads_settings(workspace_id, profile_id, "incrementalidade").get(ACCOUNT)
    incrementality = incrementality_override if incrementality_override is not None else (
        _d(saved_inc["value"]) if saved_inc else HUNDRED)
    inc_factor = (incrementality or HUNDRED) / HUNDRED

    # Sugestão pelo processamento: vale quando nenhum ACOS máximo foi informado (nem simulado).
    profile = store.load_company_profile() or CompanyProfile()
    # TACOS da sugestão divide o gasto do relatório pelo faturamento: exige vendas em todos os dias dos Ads.
    evidence = sales_completeness.evidence(store, workspace_id, profile_id)
    ads_from = min((a for a, _ in spans), default=None)
    ads_to = max((b for _, b in spans), default=None)
    sales_complete = evidence.covers(ads_from, ads_to)
    suggestion = suggest_ads_targets(
        month=month,
        sales_lines=store.list_order_lines(workspace_id, profile_id=profile_id,
                                           date_from=start.isoformat(), date_to=end.isoformat()),
        ads_facts=facts,
        manual_entries=store.list_records("manual_entries", "workspace_id = ?", (workspace_id,)),
        general_costs=store.list_general_costs(workspace_id, profile_id),
        profile=profile,
        workspace_id=workspace_id,
        profile_id=profile_id,
        sales_complete=sales_complete,
    )
    suggested_acos = _d(suggestion["acos_max"])
    if suggested_acos is not None and suggested_acos <= 0:
        suggested_acos = None
    # A sugestão pela margem é sobre venda nova (aplica a venda vinda de Ads); a de eficiência já é sobre a atribuída.
    suggestion_factor = inc_factor if suggestion["incremental_basis"] else Decimal(1)
    declared_acos = acos_max_override if acos_max_override is not None else targets.get(("conta", ACCOUNT))
    account_source = ("simulado" if acos_max_override is not None else "informado" if declared_acos is not None
                      else "sugerido" if suggested_acos is not None else None)

    def effective(acos: Decimal | None) -> Decimal | None:
        return None if acos is None else acos * inc_factor

    account_acos = effective(declared_acos) if declared_acos is not None else (
        suggested_acos * suggestion_factor if suggested_acos is not None else None)
    types_saved = {k: v["value"] for k, v in store.list_ads_settings(workspace_id, profile_id, "tipo_campanha").items()}
    labels = store.campaign_labels(workspace_id, profile_id)
    aliases = store.campaign_aliases(workspace_id, profile_id)
    previous: dict[str, list[str]] = defaultdict(list)
    for old_name in aliases:
        previous[store.canonical_campaign(aliases, old_name)].append(old_name)
    campaign_brands = {m["key"]: m["brand"] for m in store.list_brand_mapping(workspace_id, profile_id)
                       if m["key_type"] == "campaign"}

    campaigns: dict[str, Acc] = defaultdict(Acc)
    listings: dict[str, dict[str, Any]] = {}
    total = Acc()
    for fact in facts:
        name = str(fact.get("campaign_name") or fact.get("campaign_id") or "(sem campanha)")
        campaigns[name].add(fact)
        total.add(fact)
        key = f"{name}|{fact.get('ad_id')}"
        item = listings.setdefault(key, {"campaign": name, "listing_id": fact.get("ad_id"), "title": fact.get("listing_title"), "acc": Acc()})
        item["acc"].add(fact)

    # Aproveitamento da conta: média ponderada pelo gasto do ROAS real ÷ objetivo das campanhas com objetivo.
    yields_num = yields_den = ZERO
    for name, acc in campaigns.items():
        target = _d((config.get(name) or {}).get("roas_target"))
        roas_real = _div(acc.revenue, acc.spend)
        if target and roas_real is not None and acc.orders >= MIN_ORDERS:
            yields_num += roas_real / target * acc.spend
            yields_den += acc.spend
    account_yield = _div(yields_num, yields_den)

    rows = []
    for name, acc in campaigns.items():
        cfg = config.get(name) or {}
        declared_campaign = targets.get(("campanha", name))
        own = suggestion["campaigns"].get(name) or {}
        own_suggested = _d(own.get("acos_max"))
        if own_suggested is not None and own_suggested <= 0:
            own_suggested = None
        if declared_campaign is not None:
            acos_max, acos_source = effective(declared_campaign), "campanha"
        elif declared_acos is not None:
            acos_max, acos_source = account_acos, "conta"
        elif own_suggested is not None:
            acos_max, acos_source = own_suggested * suggestion_factor, "sugerido_campanha"
        else:
            acos_max, acos_source = account_acos, ("sugerido" if account_acos is not None else None)
        margin_pct = own.get("margin_pct")
        incremental_revenue = acc.revenue * inc_factor
        surplus = (incremental_revenue * margin_pct / HUNDRED - acc.spend) if margin_pct is not None else None
        daily_budget = _d(cfg.get("daily_budget"))
        roas_target = _d(cfg.get("roas_target"))
        per_day = _div(acc.spend, Decimal(covered_days)) if covered_days else None
        budget_use = _div(per_day, daily_budget)
        roas_real = _div(acc.revenue, acc.spend)
        objective_yield = _div(roas_real, roas_target) if roas_target else None
        campaign_cvr = _div(acc.orders, acc.clicks)
        campaign_cpc = _div(acc.spend, acc.clicks)
        recommendation = _recommend(acc, acos_max, roas_target, budget_use, account_yield, daily_budget, cfg.get("status"))
        flagged = []
        for item in listings.values():
            if item["campaign"] != name:
                continue
            la: Acc = item["acc"]
            if la.spend <= 0:
                continue
            expected = la.clicks * campaign_cvr if campaign_cvr is not None else None
            la_acos = _div(la.spend * HUNDRED, la.revenue)
            la_cpc = _div(la.spend, la.clicks)
            reason = None
            if la.orders == 0 and la.revenue == 0 and expected is not None and expected >= ADS_EXPECTED_ORDERS:
                reason = ("cliques_sem_venda", f"{_br(la.clicks, 0)} cliques sem venda (a campanha converteria {_br(expected, 1)}): tirar da campanha ou pausar.")
            elif acos_max is not None and la.clicks >= 50 and la_acos is not None and la_acos > acos_max:
                reason = ("acos_acima", f"ACOS {_br(la_acos)}% acima do máximo com {_br(la.clicks, 0)} cliques: mover para campanha de ROAS objetivo maior ou tirar.")
            elif campaign_cpc is not None and la.clicks >= 20 and la_cpc is not None and la_cpc > campaign_cpc * 2:
                reason = ("cpc_alto", f"CPC R$ {_br(la_cpc)} acima do dobro da média da campanha (R$ {_br(campaign_cpc)}).")
            if reason:
                flagged.append({"listing_id": item["listing_id"], "title": item["title"], "flag": reason[0], "text": reason[1],
                                **la.metrics(acos_max)})
        flagged.sort(key=lambda x: Decimal(x["spend"] or "0"), reverse=True)
        trend = []
        for week_from, wa in sorted(weekly.get(name, {}).items()):
            week_len = week_days.get(week_from, 7)
            trend.append({"week_from": week_from, "cpc": _s(_div(wa.spend, wa.clicks)), "spend": _s(wa.spend),
                          "clicks": _s(wa.clicks, "1"), "roas": _s(_div(wa.revenue, wa.spend)),
                          "days_covered": week_len, "partial": week_len < 7})
        suggested_type = suggest_type(roas_target, acos_max)
        chosen_type = types_saved.get(name)
        rows.append({
            "campaign": name,
            "display_name": labels.get(name),
            "brand": campaign_brands.get(name),
            "previous_names": sorted(previous.get(name, [])),
            "status": cfg.get("status"),
            "campaign_type": chosen_type or suggested_type,
            "campaign_type_source": "informado" if chosen_type else ("sugerido" if suggested_type else None),
            "suggested_type": suggested_type,
            "daily_budget": _s(daily_budget),
            "roas_target": _s(roas_target, "0.01"),
            "acos_max": _s(acos_max),
            "acos_max_declared": _s(declared_campaign if declared_campaign is not None else declared_acos),
            "acos_max_source": acos_source,
            "acos_max_suggested": own.get("acos_max") or suggestion["acos_max"],
            "break_even_acos": own.get("break_even_acos"),
            "cost_coverage_pct": own.get("cost_coverage_pct"),
            "surplus_after_ads_est": _s(surplus),
            "budget_use_pct": _s(budget_use * HUNDRED if budget_use is not None else None, "1"),
            "spend_per_day": _s(per_day),
            "objective_yield_pct": _s(None if objective_yield is None else objective_yield * HUNDRED, "1"),
            **acc.metrics(acos_max),
            "recommendation": recommendation,
            "flagged_listings": flagged[:15],
            "flagged_count": len(flagged),
            "wasted_spend": _s(sum((Decimal(x["spend"]) for x in flagged if x["flag"] == "cliques_sem_venda"), ZERO)),
            "weekly": trend,
        })
    rows.sort(key=lambda r: Decimal(r["spend"] or "0"), reverse=True)
    wasted = sum((Decimal(r["wasted_spend"] or "0") for r in rows), ZERO)
    warnings = []
    if not facts:
        warnings.append("Nenhum relatório de Product Ads publicado dentro do mês.")
    elif not sales_complete and ads_from and ads_to:
        reasons = evidence.period(date.fromisoformat(ads_from), date.fromisoformat(ads_to))["reasons"]
        warnings.append("As vendas importadas não cobrem o período dos Ads. " + " ".join(reasons)
                        + " TACOS e participação dos Ads no faturamento ficam indisponíveis; ACOS e CPC continuam.")
    if not weeks:
        warnings.append("Sem o relatório de campanhas por espaço, orçamento diário e ROAS objetivo ficam vazios. "
                        "Exporte em Mercado Ads › Relatórios › Campanhas e publique em Importar planilhas.")
    if account_acos is None:
        warnings.append("Sem ACOS máximo informado e sem dados para sugerir um: não há CPC máximo nem recomendação.")
    if weeks:
        warnings.append("Orçamento diário e ROAS objetivo são a configuração do dia da exportação do relatório de campanhas "
                        "(o relatório não traz histórico). Se mudaram durante o mês, uso do orçamento e aproveitamento ficam aproximados.")
    missing_cfg = [r["campaign"] for r in rows if r["daily_budget"] is None and Decimal(r["spend"] or "0") > 0]
    if weeks and missing_cfg:
        warnings.append(f"Sem orçamento/ROAS objetivo no relatório de campanhas: {', '.join(missing_cfg[:5])}.")
    by_type: dict[str, dict[str, Any]] = {}
    total_spend = sum((c.spend for c in campaigns.values()), ZERO)
    total_revenue = sum((c.revenue for c in campaigns.values()), ZERO)
    for row in rows:
        key = row["campaign_type"] or "sem_tipo"
        group = by_type.setdefault(key, {"acc": Acc(), "campaigns": 0, "active": 0})
        group["acc"].add({"spend": row["spend"], "revenue": row["attributed_revenue"], "clicks": row["clicks"],
                          "impressions": row["impressions"], "orders": row["orders"]})
        group["campaigns"] += 1
        group["active"] += 0 if str(row["status"] or "").lower().startswith("paus") else 1
    type_rows = []
    for key in (*CAMPAIGN_TYPES, "sem_tipo"):
        if key not in by_type:
            continue
        group = by_type[key]
        acc_t: Acc = group["acc"]
        type_rows.append({
            "type": key, "label": CAMPAIGN_TYPES.get(key, "Sem tipo"), "campaigns": group["campaigns"], "active": group["active"],
            "spend_share_pct": _s(_div(acc_t.spend * HUNDRED, total_spend), "1"),
            "revenue_share_pct": _s(_div(acc_t.revenue * HUNDRED, total_revenue), "1"),
            **acc_t.metrics(None),
        })
    no_sale_all = ZERO
    for item in listings.values():
        la = item["acc"]
        if la.spend > 0 and la.orders == 0 and la.revenue == 0:
            no_sale_all += la.spend
    in_month = {r["campaign"] for r in rows}
    outside = sorted(
        ({"campaign": name, "first_day": cfg["first_day"]} for name, cfg in config.items()
         if name not in in_month and cfg.get("as_of") and cfg["as_of"] > end.isoformat()),  # sem gasto no mês, ativa depois dele
        key=lambda item: (item["first_day"], item["campaign"]),
    )
    return {
        "month": month,
        "config_as_of": max((cfg["as_of"] for cfg in config.values()), default=None),
        "campaigns_outside_month": outside,
        "simulated_acos_max": _s(acos_max_override),
        "ads_coverage_days": covered_days,
        "incrementality_pct": _s(incrementality),
        "incrementality_source": ("simulação" if incrementality_override is not None else "informado" if saved_inc else "padrão"),
        "simulated_incrementality": _s(incrementality_override),
        "by_type": type_rows,
        "suggestion": {k: v for k, v in suggestion.items() if k != "campaigns"},
        "acos_max_source": account_source,
        "account": {**total.metrics(account_acos), "acos_max": _s(account_acos), "acos_max_declared": _s(declared_acos),
                    "acos_max_suggested": suggestion["acos_max"],
                    "objective_yield_pct": _s(account_yield * HUNDRED if account_yield is not None else None, "1"),
                    "wasted_spend": _s(wasted), "no_sale_spend_all": _s(no_sale_all)},
        "campaigns": rows,
        "levers": "No Product Ads você não define lance: o Mercado Livre ajusta o CPC para buscar o ROAS objetivo. "
                  "As alavancas são o ROAS objetivo, o orçamento diário e quais anúncios ficam na campanha.",
        "rules": {
            "cpc_max": "CPC máximo = receita por clique × ACOS máximo sobre a receita atribuída.",
            "incrementality": ("Venda vinda de Ads = parte da receita atribuída que é venda nova. O ACOS máximo informado vale "
                               "sobre a venda nova; sobre a atribuída ele vira ACOS máximo × venda vinda de Ads. Padrão 100% "
                               "(toda receita atribuída é nova), a premissa mais otimista; teste de pausa mede o real."),
            "campaign_type": ("Tipo sugerido pelo ROAS objetivo: 2× o ROAS mínimo ou mais = rentabilidade; entre o mínimo e 2× = "
                              "crescimento; abaixo do mínimo = visibilidade. O relatório não traz o tipo do Mercado Ads: informe o real."),
            "suggested_roas": "ROAS objetivo sugerido = (1 ÷ ACOS máximo) ÷ aproveitamento do objetivo (ROAS real ÷ objetivo).",
            "suggested_acos": ("Sem ACOS informado, vale o sugerido pelo processamento. Pela margem: margem de contribuição das "
                               "vendas por Ads (faturamento − tarifa − frete − imposto − embalagem − custo do produto) menos a margem "
                               "a preservar (margem mínima declarada ou custos gerais do mês ÷ faturamento). Sem custo do produto em "
                               "metade da receita atribuída: referência de eficiência, o ACOS até o qual estão os anúncios que somam "
                               "80% da receita atribuída."),
            "surplus": ("Sobra após Ads (estimada) = receita atribuída × venda vinda de Ads × margem de contribuição dos anúncios "
                        "da campanha − investimento. Só com custo do produto em metade ou mais da receita atribuída da campanha."),
            "sample": "Recomendação só com 100+ cliques e 5+ vendas na campanha.",
            "scale": "Escalar quando o ACOS real fica até 60% do máximo: com orçamento 90%+ usado, aumentar 20%; senão, baixar o ROAS objetivo.",
            "listing": "Cliques sem venda: nenhuma venda nem receita atribuída e a conversão da campanha daria 2+ vendas.",
            "steps": "Baixar o ROAS objetivo no máximo 25% por vez (teste de volume); subir pelo menos 10% e direto até o sugerido (proteção de margem).",
            "no_sale_all": "Gasto sem venda atribuída (todos): qualquer anúncio com gasto e nenhuma venda atribuída, mesmo com poucos cliques.",
        },
        "warnings": warnings,
    }
