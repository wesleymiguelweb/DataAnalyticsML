"""Evolução da conta mês a mês, a partir do relatório "Métricas do desempenho dos seus produtos" do Mercado Livre.

Pergunta: a conta cresce ou encolhe, e por qual conta — mais ou menos gente, conversão, tamanho da cesta ou preço?

Fonte: o relatório por mês; um mês ausente nele usa o relatório por dia quando os dias cobrem o mês inteiro. É dado
agregado do Mercado Livre: "vendas brutas" incluem canceladas e devolvidas e não passam pela planilha de vendas.
Por isso esta leitura vale mesmo quando a planilha de vendas está incompleta (e serve para conferi-la).

Regras (escritas também na resposta, para a tela mostrar):
- Mês incompleto (exportado no último dia, ou com dias faltando) fica marcado. Comparação com ele vira limite: se o
  mês mais novo está incompleto, a variação real é *pelo menos* a mostrada; se o mais antigo está, *no máximo*.
  Razões (conversão) e a decomposição ficam indisponíveis nesses casos.
- Decomposição: vendas brutas = visitas únicas × conversão × unidades por venda × preço médio por unidade
  (sem unidades: visitas × conversão × ticket). Método LMDI-I (média logarítmica): os efeitos somam a variação sem
  resíduo de interação; sobra só o arredondamento em centavos, devolvido à parte. Separa contas, não causas:
  "preço médio por unidade" mistura preço e mix de produtos.
- Intenção de compra: mês com menos visitantes com intenção do que compradores não é comportamento (todo comprador
  clica em comprar). A série quebra no primeiro mês em que a razão intenção ÷ compradores cai abaixo de 75% da
  mediana dos meses anteriores e não volta; desse mês em diante a intenção não é comparável.
- Ads por mês: só com o relatório de Ads cobrindo todos os dias do mês, sem cruzar a virada. O TACOS daqui é sobre
  vendas brutas do Mercado Livre e se chama assim; não é o TACOS do catálogo (receita líquida da planilha de vendas).
"""

from __future__ import annotations

import calendar
import statistics
from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.br_text import money, num, pct
from backend.app.analytics.statistics import wilson_interval
from backend.app.core.local_db import LocalStore
from backend.app.semantic import glossary

ZERO = Decimal(0)
HUNDRED = Decimal(100)
CENT = Decimal("0.01")
INTENT_BREAK_FACTOR = Decimal("0.75")
INTENT_MIN_PRIOR = 3
WIDE = ("0001-01-01", "9999-12-31")  # explícito: o período do topo da tela não recorta a série
MONTH_ABBR = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")
COUNTS = ("visits_unique", "visits_total", "likes", "intent_visitors", "sales_count", "buyers", "units", "gross")
SOURCE_LABEL = "Relatório Métricas do desempenho dos seus produtos (Mercado Livre)"
BUSINESS_LABEL = "Relatório Evolução do negócio (Mercado Livre)"
# A evolução do negócio traz as mesmas contagens do desempenho dos produtos para os meses em que as duas
# existem (conferido: visitas, vendas, unidades e vendas brutas coincidem), com duas diferenças: arredonda as
# vendas brutas ao real e não traz visitas totais, curtidas nem intenção de compra. Serve, então, para os meses
# que o relatório de desempenho não cobre — sem ela, um mês inteiro desaparecia da série.
BUSINESS_FIELDS = {"visits_unique": "visits", "sales_count": "sales_count", "units": "units", "gross": "gross"}

FACTOR_LABELS = {  # nomes do glossário onde a medida existe lá
    "visits": glossary.measure("visitas").nome,
    "conversion": glossary.measure("conversao").nome,
    "units_per_sale": "Unidades por venda",
    "price_per_unit": "Preço médio por unidade",
    "ticket": glossary.measure("ticket_venda").nome,
}
FACTOR_WORDS = {  # (efeito negativo, efeito positivo) em frase corrida
    "visits": ("menos visitas", "mais visitas"),
    "conversion": ("conversão menor", "conversão maior"),
    "units_per_sale": ("menos unidades por venda", "mais unidades por venda"),
    "price_per_unit": ("preço médio por unidade menor (preço ou mix)", "preço médio por unidade maior (preço ou mix)"),
    "ticket": ("ticket menor", "ticket maior"),
}
RULES = {
    "decomposition": ("Vendas brutas = visitas × conversão × unidades por venda × preço médio por unidade. "
                      "Os efeitos (LMDI) somam a variação; separam contas, não causas."),
    "partial": ("Mês incompleto não entra em conversão nem na decomposição. Na comparação, o valor do mês "
                "incompleto é um mínimo: a variação vira 'pelo menos' ou 'no máximo'."),
    "intent": ("A intenção de compra quebra quando há menos visitantes com intenção do que compradores, ou quando a "
               "razão intenção ÷ compradores cai abaixo de 75% da mediana dos meses anteriores e não volta."),
    "tacos_gross": ("TACOS bruto = gasto em Ads ÷ vendas brutas do relatório do Mercado Livre, no mês "
                    "inteiro. Vendas brutas incluem canceladas e devolvidas: não é o TACOS sobre receita líquida."),
    "ads_share": ("Peso dos Ads nas vendas = receita de Ads ÷ vendas brutas. Atribuição do Mercado Ads (inclui vendas de outros "
                  "produtos do anúncio clicado), não venda a mais por causa dos Ads."),
    "conversion_ci": ("O intervalo ao lado da conversão é de confiança de 95% (Wilson) sobre as visitas únicas do "
                      "mês: quanto menor o volume, mais larga a faixa. Intervalos sobrepostos não provam que os "
                      "meses são iguais — e um intervalo estreito não transforma a taxa em causa de nada."),
}


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _q(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _div(num_: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num_ is None or den is None or den == 0:
        return None
    return num_ / den


def _label(month: str) -> str:
    return f"{MONTH_ABBR[int(month[5:7]) - 1]}/{month[2:4]}"


def _month_bounds(month: str) -> tuple[date, date]:
    year, mon = int(month[:4]), int(month[5:7])
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1])


# --------------------------------------------------------------------------------------------
# Série mensal
# --------------------------------------------------------------------------------------------

def _sum_field(rows: list[dict[str, Any]], name: str) -> Decimal | None:
    values = [_d(r.get(name)) for r in rows]
    if not values or any(v is None for v in values):
        return None  # um dia sem o valor: o mês fica sem ele, nunca com a soma dos outros
    return sum((v for v in values if v is not None), ZERO)


def _business_note(months: list[str]) -> str:
    quais = ", ".join(_label(m) for m in months)
    return (f"{quais}: mês que o relatório de desempenho não cobre, preenchido com o relatório de evolução do "
            "negócio — ele arredonda as vendas brutas ao real e não traz visitas totais, curtidas nem intenção.")


def _from_business(row: dict[str, Any]) -> dict[str, Any]:
    """Contagens do mês vindas da evolução do negócio; o que o relatório não traz fica em branco, nunca zero."""
    return {name: _d(row.get(BUSINESS_FIELDS[name])) if name in BUSINESS_FIELDS else None for name in COUNTS}


def _business_months(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, dict[str, Any]]:
    return {str(r["period_date"])[:7]: r for r in store.list_business(workspace_id, profile_id, "month")
            if r.get("period_date")}


def _base_rows(store: LocalStore, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
    monthly = {r["period_date"][:7]: r for r in store.list_traffic(workspace_id, profile_id, "month", *WIDE)}
    daily: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in store.list_traffic(workspace_id, profile_id, "day", *WIDE):
        daily[row["period_date"][:7]].append(row)
    business = _business_months(store, workspace_id, profile_id)
    out: list[dict[str, Any]] = []
    for month in sorted(set(monthly) | set(daily) | set(business)):
        first, last = _month_bounds(month)
        days_in_month = (last - first).days + 1
        m_row = monthly.get(month)
        m_complete = bool(m_row) and not m_row.get("partial") and int(m_row.get("days_covered") or 0) == days_in_month
        days = daily.get(month, [])
        complete_days = [r for r in days if not r.get("partial")]
        b_row = business.get(month)
        b_covered = int(b_row.get("days_covered") or 0) if b_row else 0
        b_complete = bool(b_row) and not b_row.get("partial") and b_covered == days_in_month
        record: dict[str, Any] = {"month": month, "label": _label(month), "days_in_month": days_in_month}
        if m_row and m_complete:
            record.update(source="mes", complete=True, days_covered=days_in_month, partial_reason=None,
                          **{name: _d(m_row.get(name)) for name in COUNTS})
        elif len(complete_days) == days_in_month:
            record.update(source="dia", complete=True, days_covered=days_in_month, partial_reason=None,
                          **{name: _sum_field(complete_days, name) for name in COUNTS})
        elif b_complete and b_row is not None:
            record.update(source="negocio", complete=True, days_covered=days_in_month, partial_reason=None,
                          **_from_business(b_row))
        elif m_row:
            covered = int(m_row.get("days_covered") or 0)
            if covered < days_in_month:
                reason = f"O relatório cobre {covered} de {days_in_month} dias do mês."
            else:
                reason = (f"Exportado no último dia ({last:%d/%m}): visitas e vendas desse dia param na hora da "
                          "exportação. Exporte de novo com data final de hoje para fechar o mês.")
            record.update(source="mes", complete=False, days_covered=covered, partial_reason=reason, export_day=True,
                          **{name: _d(m_row.get(name)) for name in COUNTS})
        elif b_row is not None:
            record.update(source="negocio", complete=False, days_covered=b_covered,
                          partial_reason=(f"Só o relatório de evolução do negócio cobre este mês, e em "
                                          f"{b_covered} de {days_in_month} dias."),
                          **_from_business(b_row))
        else:
            record.update(source="dia", complete=False, days_covered=len(complete_days),
                          partial_reason=f"O relatório por dia tem {len(complete_days)} de {days_in_month} dias completos.",
                          **{name: _sum_field(complete_days, name) if complete_days else None for name in COUNTS})
        out.append(record)
    return out


def account_months(store: LocalStore, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
    """Meses do relatório da conta com contagens e razões em Decimal (sem a parte de apresentação).

    Já traz conversão, ticket, unidades por venda e preço por unidade pela mesma regra da tela — mês incompleto
    fica sem conversão. Quem só quer as contagens cruas ignora essas chaves.
    """
    rows = _base_rows(store, workspace_id, profile_id)
    break_index = _intent_break(rows)
    for index, row in enumerate(rows):
        _derive(row, break_index, index)
    return rows


def ads_months(store: LocalStore, workspace_id: str, profile_id: str,
               months: list[str]) -> dict[str, dict[str, Any] | None]:
    """Gasto e receita de Ads por mês, só de relatórios inteiros dentro do mês — a mesma regra da série.

    Quem precisa de Ads por mês chama isto, para não existirem duas definições de "Ads deste mês" no sistema.
    """
    return _ads_by_month(store, workspace_id, profile_id, months)


def _intent_break(rows: list[dict[str, Any]]) -> int | None:
    ratios = [_div(r.get("intent_visitors"), r.get("buyers")) for r in rows]
    for index, ratio in enumerate(ratios):
        prior = [r for r in ratios[:index] if r is not None]
        if ratio is None or len(prior) < INTENT_MIN_PRIOR:
            continue
        threshold = statistics.median(prior) * INTENT_BREAK_FACTOR
        if all(r is not None and r < threshold for r in ratios[index:]):
            return index
    return None


def _ads_by_month(store: LocalStore, workspace_id: str, profile_id: str, months: list[str]) -> dict[str, dict[str, Any] | None]:
    """Gasto e receita atribuída por mês, só de relatórios de Ads inteiros dentro do mês.

    Uma leitura só (intervalo explícito, o período do topo não recorta). Relatório cujo período cruza a virada do
    mês não é dividido: o mês fica marcado como "cruza a virada", em vez de sumir ou receber o gasto todo.
    """
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=WIDE[0], end_date=WIDE[1])
    spans_of: list[tuple[date, date, dict[str, Any]]] = []
    for fact in facts:
        lo, hi = fact.get("period_start") or fact.get("date"), fact.get("period_end") or fact.get("date")
        if lo and hi:
            spans_of.append((date.fromisoformat(str(lo)[:10]), date.fromisoformat(str(hi)[:10]), fact))
    out: dict[str, dict[str, Any] | None] = {}
    for month in months:
        start, end = _month_bounds(month)
        inside = [(lo, hi, f) for lo, hi, f in spans_of if lo >= start and hi <= end]
        crossing = [(lo, hi) for lo, hi, _ in spans_of if lo <= end and hi >= start and (lo < start or hi > end)]
        if crossing:
            lo, hi = min(c[0] for c in crossing), max(c[1] for c in crossing)
            out[month] = {"status": "crosses_month", "days_covered": None, "spend": None, "attributed_revenue": None,
                          "note": (f"O relatório de Ads vai de {lo:%d/%m/%Y} a {hi:%d/%m/%Y} e cruza a virada do mês: "
                                   "não dá para separar o gasto deste mês. Exporte o Product Ads do mês fechado.")}
            continue
        if not inside:
            out[month] = None
            continue
        spend = sum((_d(f.get("spend")) or ZERO for _, _, f in inside), ZERO)
        revenue = sum((_d(f.get("total_attributed_revenue")) or ZERO for _, _, f in inside), ZERO)
        covered = {date.fromordinal(o) for lo, hi, _ in inside for o in range(lo.toordinal(), hi.toordinal() + 1)}
        days = (end - start).days + 1
        if len(covered) < days:
            out[month] = {"status": "incomplete", "days_covered": len(covered), "spend": _q(spend),
                          "attributed_revenue": _q(revenue),
                          "note": f"O relatório de Ads cobre {len(covered)} de {days} dias: gasto parcial, sem TACOS."}
            continue
        out[month] = {"status": "complete", "days_covered": days, "spend": _q(spend), "attributed_revenue": _q(revenue),
                      "acos": _q(_div(spend * HUNDRED, revenue)), "note": None, "_spend": spend, "_revenue": revenue}
    return out


def _derive(record: dict[str, Any], break_index: int | None, index: int) -> None:
    visits, sales, units, gross = (record.get(k) for k in ("visits_unique", "sales_count", "units", "gross"))
    complete = record["complete"]
    record["conversion_pct"] = _div(sales * HUNDRED, visits) if complete and sales is not None else None
    # Incerteza da taxa: Wilson sobre (vendas, visitas únicas). É estimador estatístico (float em
    # statistics.py, por contrato daquele módulo); aqui volta a Decimal em pontos percentuais. Mês
    # incompleto não tem conversão nem intervalo — a mesma regra do ponto.
    if record["conversion_pct"] is not None and visits is not None and visits > 0 and sales is not None:
        low, high = wilson_interval(float(sales), float(visits))
        record["conversion_ci_low_pct"] = Decimal(str(low)) * HUNDRED
        record["conversion_ci_high_pct"] = Decimal(str(high)) * HUNDRED
    else:
        record["conversion_ci_low_pct"] = None
        record["conversion_ci_high_pct"] = None
    record["ticket"] = _div(gross, sales)
    record["units_per_sale"] = _div(units, sales)
    record["price_per_unit"] = _div(gross, units)
    intent, buyers = record.get("intent_visitors"), record.get("buyers")
    record["intent_pct"] = _div(intent * HUNDRED, visits) if intent is not None else None
    record["intent_per_buyer"] = _div(intent, buyers)
    if intent is not None and buyers is not None and buyers > 0 and intent < buyers:
        record["intent_status"] = "below_buyers"
    elif break_index is not None and index >= break_index:
        record["intent_status"] = "series_break"
    elif intent is None:
        record["intent_status"] = "unavailable"
    else:
        record["intent_status"] = "ok"


def _attach_ads(record: dict[str, Any], ads: dict[str, Any] | None) -> None:
    if ads is None:
        record["ads"] = None
        return
    if ads["status"] != "complete":
        ads.update(acos=None, tacos_gross=None, ads_share_pct=None, bound=None)  # mesmo formato em todo mês
        record["ads"] = ads
        return
    spend, revenue, gross = ads.pop("_spend"), ads.pop("_revenue"), record.get("gross")
    ads["bound"] = None
    if gross is None or gross <= 0:
        ads.update(tacos_gross=None, ads_share_pct=None, note="O relatório da conta não traz vendas brutas deste mês.")
    else:
        ads.update(tacos_gross=_q(spend * HUNDRED / gross), ads_share_pct=_q(revenue * HUNDRED / gross))
        if not record["complete"]:
            ads["bound"] = "upper"
            ads["note"] = ("Vendas brutas do mês incompletas: o TACOS e a participação reais são menores que estes "
                           "(são o máximo).")
    record["ads"] = ads


def _index(rows: list[dict[str, Any]]) -> None:
    """Base 100 no primeiro mês completo: mostra qual fator andou, sem a tela calcular nada."""
    base = next((r for r in rows if r["complete"]), None)
    for row in rows:
        row["index"] = None
        if base is None or not row["complete"]:
            continue
        row["index"] = {
            key: _q(_div(row.get(field) * HUNDRED, base.get(field)) if row.get(field) is not None else None, "0.1")
            for key, field in (("visits", "visits_unique"), ("conversion", "conversion_pct"), ("ticket", "ticket"),
                               ("price_per_unit", "price_per_unit"), ("gross", "gross"))
        }


def _public(record: dict[str, Any]) -> dict[str, Any]:
    out = {
        "month": record["month"], "label": record["label"], "source": record["source"],
        "status": "complete" if record["complete"] else "partial", "partial_reason": record["partial_reason"],
        "days_in_month": record["days_in_month"], "days_covered": record["days_covered"],
        "visits_unique": _q(record.get("visits_unique"), "1"), "visits_total": _q(record.get("visits_total"), "1"),
        "sales_count": _q(record.get("sales_count"), "1"), "buyers": _q(record.get("buyers"), "1"),
        "units": _q(record.get("units"), "1"), "gross": _q(record.get("gross")),
        "conversion_pct": _q(record.get("conversion_pct")),
        "conversion_ci_low_pct": _q(record.get("conversion_ci_low_pct")),
        "conversion_ci_high_pct": _q(record.get("conversion_ci_high_pct")),
        "ticket": _q(record.get("ticket")),
        "units_per_sale": _q(record.get("units_per_sale"), "0.001"), "price_per_unit": _q(record.get("price_per_unit")),
        "intent_pct": _q(record.get("intent_pct")), "intent_per_buyer": _q(record.get("intent_per_buyer")),
        "intent_status": record["intent_status"], "ads": record.get("ads"), "index": record.get("index"),
    }
    return out


# --------------------------------------------------------------------------------------------
# Comparação e decomposição
# --------------------------------------------------------------------------------------------

def _change(base: Decimal | None, target: Decimal | None, bound: str | None, places: str = "0.01") -> dict[str, Any]:
    if base is None or target is None:
        return {"base": _q(base, places), "target": _q(target, places), "diff": None, "pct": None, "bound": None}
    return {"base": _q(base, places), "target": _q(target, places), "diff": _q(target - base, places),
            "pct": _q(_div((target - base) * HUNDRED, base), "0.1"), "bound": bound}


def _decompose(base: dict[str, Any], target: dict[str, Any]) -> dict[str, Any]:
    g0, g1 = base.get("gross"), target.get("gross")
    v0, v1 = base.get("visits_unique"), target.get("visits_unique")
    s0, s1 = base.get("sales_count"), target.get("sales_count")
    u0, u1 = base.get("units"), target.get("units")
    needed = (g0, g1, v0, v1, s0, s1)
    if any(x is None or x <= 0 for x in needed):
        return {"status": "unavailable", "reason": "Faltam visitas, vendas ou vendas brutas positivas nos dois meses."}
    assert g0 is not None and g1 is not None and v0 is not None and v1 is not None and s0 is not None and s1 is not None
    if u0 is not None and u1 is not None and u0 > 0 and u1 > 0:
        pairs = [("visits", v0, v1), ("conversion", s0 / v0, s1 / v1), ("units_per_sale", u0 / s0, u1 / s1),
                 ("price_per_unit", g0 / u0, g1 / u1)]
    else:
        pairs = [("visits", v0, v1), ("conversion", s0 / v0, s1 / v1), ("ticket", g0 / s0, g1 / s1)]
    weight = g0 if g1 == g0 else (g1 - g0) / (g1.ln() - g0.ln())  # média logarítmica L(g1, g0)
    factors = []
    total = ZERO
    for key, x0, x1 in pairs:
        effect = (weight * (x1 / x0).ln()).quantize(CENT, rounding=ROUND_HALF_UP)
        total += effect
        factors.append({"id": key, "label": FACTOR_LABELS[key], "effect": str(effect),
                        "change_pct": _q((x1 / x0 - 1) * HUNDRED, "0.1")})
    change = g1 - g0
    return {"status": "ok", "method": "LMDI-I", "base_gross": _q(g0), "target_gross": _q(g1), "change": _q(change),
            "factors": factors, "rounding": _q(change - total)}


def _compare(base: dict[str, Any] | None, target: dict[str, Any] | None) -> dict[str, Any] | None:
    if base is None or target is None:
        return None
    if not base["complete"] and not target["complete"]:
        status, bound = "unavailable", None
    elif not target["complete"]:
        status, bound = "partial", "lower"
    elif not base["complete"]:
        status, bound = "partial", "upper"
    else:
        status, bound = "ok", None
    reasons: list[str] = []
    for row in (base, target):
        if not row["complete"]:
            reasons.append(f"{row['label']} está incompleto. {row['partial_reason']}")
    out: dict[str, Any] = {"base": base["month"], "target": target["month"], "base_label": base["label"],
                           "target_label": target["label"], "status": status, "bound": bound, "reasons": reasons}
    if status == "unavailable":
        out.update(changes=None, decomposition={"status": "unavailable", "reason": "Os dois meses estão incompletos."})
        return out
    ratios_ok = status == "ok"
    out["changes"] = {
        "gross": _change(base.get("gross"), target.get("gross"), bound),
        "sales_count": _change(base.get("sales_count"), target.get("sales_count"), bound, "1"),
        "units": _change(base.get("units"), target.get("units"), bound, "1"),
        "visits_unique": _change(base.get("visits_unique"), target.get("visits_unique"), bound, "1"),
        "conversion_pct": _change(base.get("conversion_pct"), target.get("conversion_pct"), None) if ratios_ok else None,
        "ticket": _change(base.get("ticket"), target.get("ticket"), None) if ratios_ok else None,
        "price_per_unit": _change(base.get("price_per_unit"), target.get("price_per_unit"), None) if ratios_ok else None,
        "units_per_sale": (_change(base.get("units_per_sale"), target.get("units_per_sale"), None, "0.001")
                           if ratios_ok else None),
    }
    out["decomposition"] = _decompose(base, target) if ratios_ok else {
        "status": "unavailable",
        "reason": "Decomposição só entre meses completos: no mês incompleto visitas e vendas param em horas diferentes.",
    }
    if out["decomposition"]["status"] == "ok":
        out["decomposition"]["steps"] = _waterfall(out["decomposition"], base["label"], target["label"])
    return out


def _waterfall(dec: dict[str, Any], base_label: str, target_label: str) -> list[dict[str, Any]]:
    """Degraus da cascata já posicionados (início e fim de cada barra): o gráfico só desenha."""
    running = Decimal(dec["base_gross"])
    steps: list[dict[str, Any]] = [{"id": "base", "label": base_label, "kind": "total", "value": dec["base_gross"],
                                    "start": "0.00", "end": dec["base_gross"]}]
    for factor in dec["factors"]:
        effect = Decimal(factor["effect"])
        steps.append({"id": factor["id"], "label": factor["label"], "kind": "up" if effect >= 0 else "down",
                      "value": factor["effect"], "start": _q(running), "end": _q(running + effect)})
        running += effect
    steps.append({"id": "target", "label": target_label, "kind": "total", "value": dec["target_gross"],
                  "start": "0.00", "end": dec["target_gross"]})
    return steps


# --------------------------------------------------------------------------------------------
# Leitura em frases
# --------------------------------------------------------------------------------------------

def _effects_text(decomposition: dict[str, Any], falling: bool) -> str:
    change = abs(Decimal(decomposition["change"]))
    factors = sorted(decomposition["factors"], key=lambda f: abs(Decimal(f["effect"])), reverse=True)
    same, other = [], []
    for factor in factors:
        effect = Decimal(factor["effect"])
        if change and abs(effect) < change * Decimal("0.05"):
            continue
        negative, positive = FACTOR_WORDS[factor["id"]]
        word = negative if effect < 0 else positive
        (same if (effect < 0) == falling else other).append(f"{money(abs(effect))} por {word}")

    def join(items: list[str]) -> str:
        return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " e " + items[-1]

    text = join(same) if same else ""
    if other:
        text += f"; {join(other)} {'compensaram' if len(other) > 1 else 'compensou'} parte"
    return text


def _last_month_text(cmp: dict[str, Any]) -> dict[str, str]:
    gross = cmp["changes"]["gross"]
    diff = Decimal(gross["diff"])
    t, b = cmp["target_label"], cmp["base_label"]
    more = diff >= 0
    amount, rate = money(abs(diff)), pct(abs(Decimal(gross["pct"]))) if gross["pct"] is not None else "—"
    signed = f"{'+' if more else '−'}{rate}"
    if cmp["bound"] == "lower" and more:
        text = f"{t} (incompleto) já soma pelo menos {amount} a mais que {b} ({signed} ou mais)."
    elif cmp["bound"] == "lower":
        text = f"{t} (incompleto) soma {amount} a menos que {b} até a exportação; a diferença do mês fechado é menor."
    elif cmp["bound"] == "upper" and more:
        text = f"{t} soma {amount} a mais que {b} ({b} incompleto: a diferença real é menor)."
    elif cmp["bound"] == "upper":
        text = f"{t} soma pelo menos {amount} a menos que {b} ({b} incompleto: a queda real é maior)."
    else:
        text = f"{t} soma {amount} {'a mais' if more else 'a menos'} que {b} ({signed})."
    return {"id": "last", "tone": "positive" if more else "negative", "text": text}


def _insights(rows: list[dict[str, Any]], from_peak: dict[str, Any] | None, last_cmp: dict[str, Any] | None,
              break_index: int | None) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    complete = [r for r in rows if r["complete"]]
    gross_rows = [r for r in rows if r.get("gross") is not None]
    if gross_rows and len(gross_rows) == len(rows):
        total = sum((r["gross"] for r in rows), ZERO)
        sales = sum((r.get("sales_count") or ZERO for r in rows), ZERO)
        partial = [r["label"] for r in rows if not r["complete"]]
        tail = f" ({', '.join(partial)} incompleto)" if partial else ""
        out.append({"id": "period", "tone": "neutral",
                    "text": f"De {rows[0]['label']} a {rows[-1]['label']}: {money(total)} em vendas brutas e "
                            f"{num(sales)} vendas{tail}."})
    peak = max((r for r in complete if r.get("gross") is not None), key=lambda r: r["gross"], default=None)
    latest = complete[-1] if complete else None
    if peak and latest and peak is not latest:
        drop = _div((latest["gross"] - peak["gross"]) * HUNDRED, peak["gross"])
        out.append({"id": "peak", "tone": "negative",
                    "text": f"O maior mês foi {peak['label']} ({money(peak['gross'])}). {latest['label']}, o último mês "
                            f"completo, ficou {pct(abs(drop) if drop is not None else None)} abaixo."})
        if from_peak and from_peak["decomposition"]["status"] == "ok":
            dec = from_peak["decomposition"]
            out.append({"id": "why", "tone": "neutral",
                        "text": f"Da queda de {money(abs(Decimal(dec['change'])))} entre {peak['label']} e "
                                f"{latest['label']}: {_effects_text(dec, falling=True)}. A decomposição separa as "
                                "contas; não diz a causa."})
    conv = [r for r in complete if r.get("conversion_pct") is not None]
    if conv:
        best = max(conv, key=lambda r: r["conversion_pct"])
        last_conv = conv[-1]
        if best is not last_conv:
            out.append({"id": "conversion", "tone": "negative" if last_conv["conversion_pct"] < best["conversion_pct"] else "neutral",
                        "text": f"Conversão (vendas ÷ visitas únicas): {pct(best['conversion_pct'], 2)} em "
                                f"{best['label']}, a maior, contra {pct(last_conv['conversion_pct'], 2)} em "
                                f"{last_conv['label']}."})
    if last_cmp and last_cmp.get("changes") and last_cmp["changes"]["gross"]["diff"] is not None:
        out.append(_last_month_text(last_cmp))
    if break_index is not None:
        out.append({"id": "intent", "tone": "warning",
                    "text": f"A medida de intenção de compra muda a partir de {rows[break_index]['label']}: a razão "
                            "visitantes com intenção ÷ compradores cai abaixo de 75% da mediana dos meses anteriores e "
                            "não volta. A conversão em intenção desses meses fica fora da leitura; a conversão em "
                            "vendas não usa essa medida."})
    for row in rows:
        ads = row.get("ads")
        if not ads or ads.get("status") != "complete" or ads.get("tacos_gross") is None:
            continue
        lead = "no máximo " if ads.get("bound") == "upper" else ""
        out.append({"id": f"ads-{row['month']}", "tone": "neutral",
                    "text": f"Em {row['label']}, Ads gastou {money(Decimal(ads['spend']))}: {lead}"
                            f"{pct(ads['tacos_gross'], 2)} das vendas brutas (TACOS bruto). A receita "
                            f"atribuída a Ads equivale a {lead}{pct(ads['ads_share_pct'])} delas: atribuição, não "
                            "venda a mais."})
    for row in rows:
        if not row["complete"] and row.get("export_day"):
            out.append({"id": f"partial-{row['month']}", "tone": "warning",
                        "text": f"{row['label']} está incompleto: foi exportado no último dia. Exporte o relatório de "
                                "novo com data final de hoje para fechar o mês."})
    return out


# --------------------------------------------------------------------------------------------
# Entrada
# --------------------------------------------------------------------------------------------

def build_account_trend(store: LocalStore, *, workspace_id: str, profile_id: str, base: str | None = None,
                        target: str | None = None) -> dict[str, Any]:
    rows = _base_rows(store, workspace_id, profile_id)
    calculated_at = datetime.now(UTC).isoformat(timespec="seconds")
    if not rows:
        return {"status": "unavailable", "calculated_at": calculated_at, "rules": RULES, "months": [],
                "reason": ("Nenhum relatório de desempenho da conta importado. Exporte em Métricas › Desempenho dos "
                           "produtos › Exportar (por mês, do início do ano até hoje) e publique em Dados › Importar.")}
    break_index = _intent_break(rows)
    ads = _ads_by_month(store, workspace_id, profile_id, [r["month"] for r in rows])
    for index, row in enumerate(rows):
        _derive(row, break_index, index)
        _attach_ads(row, ads[row["month"]])
    _index(rows)
    by_month = {r["month"]: r for r in rows}
    complete = [r for r in rows if r["complete"]]

    # Comparação pedida; padrão: último mês completo contra o anterior a ele.
    target_row = by_month.get(target) if target else (complete[-1] if complete else rows[-1])
    if target_row is None:
        selected = None
    else:
        pos = rows.index(target_row)
        base_row = by_month.get(base) if base else (rows[pos - 1] if pos > 0 else None)
        selected = _compare(base_row, target_row)
    peak = max((r for r in complete if r.get("gross") is not None), key=lambda r: r["gross"], default=None)
    from_peak = _compare(peak, complete[-1]) if peak and complete and peak is not complete[-1] else None
    last_cmp = _compare(rows[-2], rows[-1]) if len(rows) > 1 else None

    totals_rows = rows if all(r.get("gross") is not None for r in rows) else []
    visits_c = sum((r["visits_unique"] or ZERO for r in complete), ZERO)
    sales_c = sum((r["sales_count"] or ZERO for r in complete), ZERO)
    gross_c = sum((r["gross"] or ZERO for r in complete), ZERO) if all(r.get("gross") is not None for r in complete) else None
    insights = _insights(rows, from_peak, last_cmp, break_index)
    from_business = [r["month"] for r in rows if r.get("source") == "negocio"]
    first_last, end_last = _month_bounds(rows[-1]["month"])
    data_as_of = end_last if rows[-1]["complete"] else first_last.replace(day=max(1, int(rows[-1]["days_covered"])))
    return {
        "status": "ok",
        "currency": "BRL",
        "calculated_at": calculated_at,
        "data_as_of": data_as_of.isoformat(),
        "source": {
            "label": (f"{SOURCE_LABEL} + {BUSINESS_LABEL}" if from_business else SOURCE_LABEL),
            "note": ("Dado agregado do Mercado Livre: vendas brutas incluem canceladas e devolvidas e não vêm da "
                     "planilha de vendas. O período do topo da tela não recorta esta série."
                     + (f" {_business_note(from_business)}" if from_business else "")),
        },
        "coverage": {
            "from": rows[0]["month"], "to": rows[-1]["month"], "months": len(rows), "complete": len(complete),
            "partial": [r["month"] for r in rows if not r["complete"]],
        },
        "months": [_public(r) for r in rows],
        "totals": {
            "gross": _q(sum((r["gross"] for r in totals_rows), ZERO)) if totals_rows else None,
            "sales_count": _q(sum((r.get("sales_count") or ZERO for r in rows), ZERO), "1"),
            "units": (_q(sum((r["units"] for r in rows), ZERO), "1")
                      if all(r.get("units") is not None for r in rows) else None),
            "includes_partial": any(not r["complete"] for r in rows),
            "conversion_pct": _q(_div(sales_c * HUNDRED, visits_c)),
            "ticket": _q(_div(gross_c, sales_c)) if gross_c is not None else None,
            "complete_months": len(complete),
        },
        "comparison": selected,
        "from_peak": from_peak,
        "intent": {"break_from": rows[break_index]["month"] if break_index is not None else None,
                   "below_buyers": [r["month"] for r in rows if r["intent_status"] == "below_buyers"]},
        "insights": insights,
        "rules": RULES,
    }
