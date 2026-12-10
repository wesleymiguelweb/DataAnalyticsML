"""Rotina de análise por janela: diário, semanal, 30, 60 e 90 dias.

Pergunta: nesta janela, o que mudou contra a janela anterior comparável, com quais dados, e o que falta exportar
(com as datas exatas) para responder o resto?

Janelas (âncora = último dia completo; por padrão, ontem no fuso do vendedor):
- ``day``: o dia da âncora contra o mesmo dia da semana nas 4 semanas anteriores (faixa mínimo–máximo e média). Dia
  contra véspera mistura efeito do dia da semana; um dia isolado é ruidoso, por isso é faixa, não variação.
- ``week``: a última semana completa de segunda a domingo (a semana dos relatórios do Mercado Ads) contra a anterior.
- ``30``/``60``/``90``: por padrão, semanas fechadas (4, 9 e 13 semanas: 28, 63 e 91 dias) terminando no último
  domingo completo, contra o mesmo número de semanas imediatamente antes. Semanas fechadas mantêm a mesma mistura de
  dias da semana nas duas janelas e casam com os relatórios semanais de Ads. ``align=days`` usa N dias corridos
  terminando na âncora; aí os relatórios semanais quase nunca cobrem a janela inteira, e isso aparece como parcial.

Fontes (cada uma com o grão que tem; nada é repartido por dia):
- Desempenho dos produtos por dia: visitas, vendas, vendas brutas da conta. Base das leituras de loja.
- Vendas (planilha de pedidos): só quando cobre a janela e passa na conferência com o ML (ADR 0015).
- Ads semanal: relatório de campanha + campanhas que só o relatório por espaço traz (``ads_weeks``).
- Anúncios patrocinados por anúncio, Desempenho das publicações: períodos fechados. Contam como cobertura só quando
  o período publicado cabe na janela (por anúncio) ou é exatamente a janela (publicações).
- Planilha de preços: retrato; vale pela idade na data final da janela.
- Desempenho dos produtos por mês: não recorta janelas; aparece para dizer isso.

Leituras só existem com a fonte cobrindo todos os dias da janela; comparação só com a janela anterior também coberta.
Razões vêm das somas. Ausente é ``None`` com motivo, nunca zero.
"""

from __future__ import annotations

import statistics
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from backend.app.analytics import ads_weeks, management, sales_completeness
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period

CADENCES = ("day", "week", "30", "60", "90")
ALIGNS = ("weeks", "days")
WEEKS_FOR = {"30": 4, "60": 9, "90": 13}
BAND_WEEKS = 4
BAND_MIN = 3  # mínimo de dias de comparação cobertos para haver faixa
PRICE_FRESH_DAYS = 7
DAY_LANES = {"trafego"}  # no diário, só o relatório por dia entra no checklist (o resto é semanal ou mensal)
WIDE = ("0001-01-01", "9999-12-31")
HUNDRED = Decimal(100)
ZERO = Decimal(0)
CADENCE_LABELS = {"day": "Diário", "week": "Semanal", "30": "30 dias", "60": "60 dias", "90": "90 dias"}

PLAN = [
    {"cadence": "day", "when": "Todo dia, 5 minutos",
     "question": "Ontem ficou dentro do normal para esse dia da semana?",
     "exports": [
         {"lane": "trafego", "report": "Desempenho dos produtos, por dia",
          "menu": "Métricas › Desempenho dos produtos › Exportar › por dia",
          "period": "Dos últimos 35 dias até ontem (a faixa usa as 4 semanas anteriores)"},
     ]},
    {"cadence": "week", "when": "Toda segunda-feira, 20 minutos",
     "question": "A semana passada foi melhor ou pior que a anterior, e por quê (tráfego, conversão, Ads, preço)?",
     "exports": [
         {"lane": "trafego", "report": "Desempenho dos produtos, por dia",
          "menu": "Métricas › Desempenho dos produtos › Exportar › por dia",
          "period": "Dos últimos 13 semanas até domingo (refaz as semanas anteriores; a versão mais nova vale)"},
         {"lane": "ads_semana", "report": "Campanhas por espaço",
          "menu": "Mercado Ads › Relatórios › Campanhas",
          "period": "Últimas 13 semanas, de segunda a domingo (guarda campanhas encerradas)"},
         {"lane": "ads_semana", "report": "Relatório de campanha (participação de impressões)",
          "menu": "Mercado Ads › Campanhas › Exportar",
          "period": "Últimas 13 semanas, por semana"},
         {"lane": "desempenho_anuncio", "report": "Desempenho das publicações",
          "menu": "Métricas › Desempenho das publicações",
          "period": "Segunda a domingo da semana passada, com todos os anúncios (sem filtrar só os que venderam)"},
         {"lane": "ads_anuncio", "report": "Anúncios patrocinados por anúncio",
          "menu": "Mercado Ads › Relatórios",
          "period": "Do dia 1º do mês até domingo (substitui o da semana anterior do mesmo mês)"},
         {"lane": "precos", "report": "Planilha de preços",
          "menu": "Anúncios › Modificar em massa › Preços",
          "period": "Retrato do dia, sem filtro (guarda o histórico de preço)"},
         {"lane": "vendas", "report": "Vendas",
          "menu": "Vendas › Exportar",
          "period": "Por data da venda, de segunda a domingo (os arquivos se somam sem duplicar)"},
     ]},
    {"cadence": "month", "when": "Dia 1º ou 2 de cada mês, 15 minutos",
     "question": "O mês fechou melhor ou pior, e a tendência de 30/60/90 dias confirma?",
     "exports": [
         {"lane": "conta_mes", "report": "Desempenho dos produtos, por mês",
          "menu": "Métricas › Desempenho dos produtos › Exportar › por mês",
          "period": "De 1º de janeiro até hoje (fecha o mês anterior)"},
         {"lane": "ads_anuncio", "report": "Anúncios patrocinados por anúncio",
          "menu": "Mercado Ads › Relatórios", "period": "O mês fechado inteiro"},
         {"lane": "desempenho_anuncio", "report": "Desempenho das publicações",
          "menu": "Métricas › Desempenho das publicações", "period": "O mês fechado inteiro, todos os anúncios"},
         {"lane": "negocio", "report": "Evolução do negócio",
          "menu": "Métricas › Evolução do negócio", "period": "De 1º de janeiro até hoje"},
     ]},
]
LANES = {
    "trafego": ("Desempenho dos produtos por dia", "dia",
                "Métricas › Desempenho dos produtos › Exportar › por dia"),
    "vendas": ("Vendas (planilha de pedidos)", "dia", "Vendas › Exportar, por data da venda"),
    "ads_semana": ("Ads por campanha, por semana", "semana",
                   "Mercado Ads › Relatórios › Campanhas (por espaço), semanas de segunda a domingo"),
    "ads_anuncio": ("Ads por anúncio", "período", "Mercado Ads › Relatórios › Anúncios patrocinados"),
    "desempenho_anuncio": ("Desempenho das publicações", "período", "Métricas › Desempenho das publicações"),
    "precos": ("Planilha de preços", "retrato", "Anúncios › Modificar em massa › Preços"),
    "conta_mes": ("Desempenho dos produtos por mês", "mês", "Métricas › Desempenho dos produtos › Exportar › por mês"),
}


@dataclass(frozen=True)
class Span:
    start: date
    end: date

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    def dates(self) -> list[date]:
        return [self.start + timedelta(days=i) for i in range(self.days)]

    def public(self) -> dict[str, Any]:
        return {"from": self.start.isoformat(), "to": self.end.isoformat(), "days": self.days}


def _d(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    return Decimal(str(value))


def _q(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places)))


def _div(num: Decimal | None, den: Decimal | None, scale: Decimal = Decimal(1)) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num * scale / den


def _br(day: date) -> str:
    return day.strftime("%d/%m/%Y")


def last_sunday(day: date) -> date:
    return day - timedelta(days=(day.weekday() + 1) % 7)


def windows(cadence: str, anchor: date, align: str = "weeks") -> tuple[Span, list[Span], str]:
    """Janela analisada, janelas de comparação e a frase que explica a escolha."""
    if cadence == "day":
        target = Span(anchor, anchor)
        base = [Span(anchor - timedelta(days=7 * k), anchor - timedelta(days=7 * k)) for k in range(1, BAND_WEEKS + 1)]
        return target, base, (f"{_br(anchor)} contra o mesmo dia da semana nas {BAND_WEEKS} semanas anteriores: um dia "
                              "isolado varia muito, então a comparação é uma faixa, não uma variação.")
    if cadence == "week":
        end = last_sunday(anchor)
        target = Span(end - timedelta(days=6), end)
        return target, [Span(target.start - timedelta(days=7), target.start - timedelta(days=1))], (
            "Última semana completa (segunda a domingo, a semana dos relatórios do Mercado Ads) contra a anterior.")
    n = int(cadence)
    if align == "days":
        target = Span(anchor - timedelta(days=n - 1), anchor)
        return target, [Span(target.start - timedelta(days=n), target.start - timedelta(days=1))], (
            f"{n} dias corridos até {_br(anchor)} contra os {n} dias antes. Os relatórios semanais de Ads só cobrem a "
            "janela inteira se ela fechar num domingo; a mistura de dias da semana pode diferir entre as janelas.")
    weeks = WEEKS_FOR[cadence]
    end = last_sunday(anchor)
    target = Span(end - timedelta(days=7 * weeks - 1), end)
    base = Span(target.start - timedelta(days=7 * weeks), target.start - timedelta(days=1))
    return target, [base], (f"{n} dias como {weeks} semanas fechadas ({7 * weeks} dias, segunda a domingo) até "
                            f"{_br(end)}, contra as {weeks} semanas antes: mesma mistura de dias da semana nas duas "
                            "janelas e as mesmas semanas dos relatórios de Ads.")


def _missing_ranges(span: Span, covered: set[date]) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    start: date | None = None
    for day in span.dates():
        if day in covered:
            if start is not None:
                out.append({"from": start.isoformat(), "to": (day - timedelta(days=1)).isoformat()})
                start = None
        elif start is None:
            start = day
    if start is not None:
        out.append({"from": start.isoformat(), "to": span.end.isoformat()})
    return out


def _coverage(spans: Iterable[Span], covered: set[date]) -> dict[str, Any]:
    spans = list(spans)
    days = sum(s.days for s in spans)
    hit = sum(1 for s in spans for d in s.dates() if d in covered)
    status = "complete" if hit == days else "partial" if hit else "none"
    missing = [m for s in spans for m in _missing_ranges(s, covered)]
    return {"status": status, "days": days, "days_covered": hit, "missing": missing}


def _days_between(start: date, end: date) -> set[date]:
    return {start + timedelta(days=i) for i in range((end - start).days + 1)}


def _whole_week_days(span: Span) -> set[date]:
    """Dias das semanas de segunda a domingo inteiras dentro da janela: o que um relatório semanal pode cobrir."""
    first = span.start + timedelta(days=(7 - span.start.weekday()) % 7)
    days: set[date] = set()
    while first + timedelta(days=6) <= span.end:
        days |= _days_between(first, first + timedelta(days=6))
        first += timedelta(days=7)
    return days


# ---------------------------------------------------------------------------------------------------------------------
# Fontes
# ---------------------------------------------------------------------------------------------------------------------

def _traffic_days(store: LocalStore, ws: str, profile: str) -> dict[date, dict[str, Any]]:
    return {date.fromisoformat(r["period_date"]): r for r in store.list_traffic(ws, profile, "day", *WIDE)
            if not r.get("partial")}


def _ads_week_rows(store: LocalStore, ws: str, profile: str) -> list[dict[str, Any]]:
    rows, _filled = ads_weeks.merge(
        store.list_campaign_summary_weeks(ws, profile),
        store.list_campaign_weeks(ws, profile, date_from=WIDE[0], date_to=WIDE[1]),
    )
    return [r for r in rows if not r.get("partial_week")]


def _ads_covered(rows: list[dict[str, Any]]) -> set[date]:
    covered: set[date] = set()
    for row in rows:
        start = date.fromisoformat(str(row["week_from"]))
        covered |= _days_between(start, start + timedelta(days=6))
    return covered


def _sum(rows: list[dict[str, Any]], name: str) -> Decimal | None:
    values = [_d(r.get(name)) for r in rows]
    if not values or any(v is None for v in values):
        return None  # um dia ou campanha sem o valor deixa a janela sem ele, nunca com a soma do resto
    return sum((v for v in values if v is not None), ZERO)


def _traffic_values(days: list[dict[str, Any]]) -> dict[str, Decimal | None]:
    visits, sales, gross = _sum(days, "visits_unique"), _sum(days, "sales_count"), _sum(days, "gross")
    return {"visits": visits, "sales": sales, "gross": gross,
            "conversion": _div(sales, visits, HUNDRED), "ticket": _div(gross, sales)}


def _ads_values(rows: list[dict[str, Any]]) -> dict[str, Decimal | None]:
    spend, revenue = _sum(rows, "spend"), _sum(rows, "revenue")
    clicks, impressions = _sum(rows, "clicks"), _sum(rows, "impressions")
    return {"spend": spend, "revenue": revenue, "acos": _div(spend, revenue, HUNDRED), "roas": _div(revenue, spend),
            "clicks": clicks, "cpc": _div(spend, clicks), "ctr": _div(clicks, impressions, HUNDRED)}


def _sales_values(store: LocalStore, ws: str, profile: str, span: Span) -> dict[str, Decimal | None]:
    result = management._run(store, Period(span.start, span.end), "vendas", ["faturamento_bruto", "pedidos", "unidades"],
                             [], workspace_id=ws, profile_id=profile)
    values = (result.get("rows") or [{}])[0].get("values", {}) if result.get("rows") else {}
    return {"gross": _d(values.get("faturamento_bruto")), "orders": _d(values.get("pedidos")),
            "units": _d(values.get("unidades"))}


# ---------------------------------------------------------------------------------------------------------------------
# Leituras
# ---------------------------------------------------------------------------------------------------------------------

READINGS = (
    # id, lane, rótulo, unidade, campo, melhor
    ("gross", "trafego", "Vendas brutas (conta)", "money", "gross", "up"),
    ("visits", "trafego", "Visitas únicas", "count", "visits", "up"),
    ("sales", "trafego", "Vendas (contagem do ML)", "count", "sales", "up"),
    ("conversion", "trafego", "Conversão", "percent", "conversion", "up"),
    ("ticket", "trafego", "Ticket médio", "money", "ticket", "up"),
    ("ads_spend", "ads_semana", "Gasto com Ads", "money", "spend", None),
    ("ads_revenue", "ads_semana", "Receita atribuída a Ads", "money", "revenue", "up"),
    ("acos", "ads_semana", "ACOS", "percent", "acos", "down"),
    ("roas", "ads_semana", "ROAS", "multiple", "roas", "up"),
    ("cpc", "ads_semana", "CPC", "money", "cpc", "down"),
    ("ctr", "ads_semana", "CTR", "percent", "ctr", "up"),
    ("sales_gross", "vendas", "Faturamento bruto (planilha de vendas)", "money", "gross", "up"),
    ("orders", "vendas", "Pedidos (planilha de vendas)", "count", "orders", "up"),
)
CROSS = (
    ("tacos_gross", "TACOS sobre vendas brutas", "spend", "down"),
    ("ads_share", "Receita de Ads ÷ vendas brutas", "revenue", None),
)
PLACES = {"money": "0.01", "count": "1", "percent": "0.01", "multiple": "0.01"}


def _change(value: Decimal | None, base: Decimal | None, unit: str) -> dict[str, str] | None:
    if value is None or base is None:
        return None
    if unit == "percent":
        return {"kind": "pp", "value": _q(value - base) or "0"}
    if base == 0:
        return None
    return {"kind": "pct", "value": _q((value - base) * HUNDRED / base) or "0"}


def _reading(ident: str, lane: str, label: str, unit: str, better: str | None, value: Decimal | None,
             base_values: list[Decimal | None], *, band: bool, reason: str | None) -> dict[str, Any]:
    places = PLACES[unit]
    item: dict[str, Any] = {"id": ident, "lane": lane, "label": label, "unit": unit, "better": better,
                            "value": _q(value, places), "baseline": None, "change": None, "band": None,
                            "status": "ok" if value is not None else "unavailable", "reason": None}
    if value is None:
        item["reason"] = reason or "Sem dado para esta janela."
        return item
    present = [v for v in base_values if v is not None]
    if band:
        if len(present) < BAND_MIN:
            item["reason"] = f"Faixa precisa de {BAND_MIN} dos {BAND_WEEKS} dias de comparação; há {len(present)}."
            return item
        low, high = min(present), max(present)
        mean = sum(present, ZERO) / len(present)
        mean_places = "0.01" if unit == "count" else places  # média de contagens: 26,25 não vira 26
        item["band"] = {"min": _q(low, places), "max": _q(high, places), "mean": _q(mean, mean_places),
                        "n": len(present)}
        item["baseline"] = _q(mean, mean_places)
        item["change"] = _change(value, mean, unit)
        if value < low or value > high:
            item["status"] = "outside_band"
        return item
    if len(present) == len(base_values) == 1:
        item["baseline"] = _q(present[0], places)
        item["change"] = _change(value, present[0], unit)
    else:
        item["reason"] = "A janela anterior não está coberta por esta fonte: sem comparação."
    return item


def build_routine(store: LocalStore, *, workspace_id: str, profile_id: str, today: date, cadence: str = "week",
                  anchor: date | None = None, align: str = "weeks") -> dict[str, Any]:
    if cadence not in CADENCES:
        raise ValueError(f"cadência inválida: {cadence}")
    if align not in ALIGNS:
        raise ValueError(f"alinhamento inválido: {align}")
    anchor = anchor or today - timedelta(days=1)
    if anchor >= today:
        anchor = today - timedelta(days=1)  # o dia em curso nunca está completo
    target, base, window_note = windows(cadence, anchor, align)
    band = cadence == "day"

    traffic = _traffic_days(store, workspace_id, profile_id)
    ads_rows = _ads_week_rows(store, workspace_id, profile_id)
    evidence = sales_completeness.evidence(store, workspace_id, profile_id)

    lanes: dict[str, dict[str, Any]] = {}

    def lane(ident: str, target_cov: dict[str, Any], base_cov: dict[str, Any] | None, last: date | None,
             export_from: date | None = None, export_to: date | None = None, note: str | None = None,
             status: str | None = None) -> None:
        label, grain, menu = LANES[ident]
        state = status or target_cov["status"]
        if band and ident not in DAY_LANES:
            export_from = None  # rotina diária: 5 minutos, um relatório; as outras fontes entram na semanal
        lanes[ident] = {
            "id": ident, "label": label, "grain": grain, "status": state, "target": target_cov, "baseline": base_cov,
            "last_date": None if last is None else last.isoformat(), "note": note,
            "export": None if state in ("complete", "not_applicable") or export_from is None else {
                "menu": menu, "from": export_from.isoformat(), "to": (export_to or target.end).isoformat()},
        }

    # Desempenho dos produtos por dia
    t_cov = set(traffic)
    t_target, t_base = _coverage([target], t_cov), _coverage(base, t_cov)
    first_needed = min([target.start, *[b.start for b in base]])
    lane("trafego", t_target, t_base, max(traffic) if traffic else None,
         export_from=first_needed, export_to=target.end,
         note=None if traffic else "Nenhum dia publicado: o relatório mensal não recorta janelas.")

    # Vendas
    sales_cov = set()
    for start, end in evidence.spans:
        sales_cov |= _days_between(start, end)
    s_target = _coverage([target], sales_cov)
    sales_ok = evidence.covers(target.start, target.end)
    sales_reasons = evidence.period(target.start, target.end).get("reasons") or []
    if s_target["status"] == "complete" and not sales_ok:
        s_target = {**s_target, "status": "partial"}
    lane("vendas", s_target, _coverage(base, sales_cov), evidence.spans[-1][1] if evidence.spans else None,
         export_from=target.start, export_to=target.end,
         note=" ".join(sales_reasons) if not sales_ok else None)

    # Ads semanal
    a_cov = _ads_covered(ads_rows)
    if band:
        lane("ads_semana", {"status": "not_applicable", "days": 1, "days_covered": 0, "missing": []}, None,
             max(a_cov) if a_cov else None, status="not_applicable",
             note="Os relatórios de Ads vêm por semana: não respondem por um dia isolado.")
    else:
        a_target = _coverage([target], a_cov)
        exportable = set().union(*(_whole_week_days(w) for w in [target, *base]))
        gap = bool(exportable - a_cov)  # falta semana inteira que dá para exportar; pontas de semana nunca fecham
        note = None
        if a_target["status"] != "complete":
            note = ("Só semanas completas (segunda a domingo) inteiras dentro da janela entram; o gasto não é repartido "
                    "por dia.")
            if not gap:
                note += " As semanas exportáveis já estão publicadas: para ler Ads, use semanas fechadas."
        lane("ads_semana", a_target, _coverage(base, a_cov), max(a_cov) if a_cov else None,
             export_from=first_needed if gap else None, export_to=target.end, note=note)

    # Ads por anúncio (períodos fechados)
    per_ad = store.list_ads_report_periods(workspace_id, profile_id)
    ad_cov: set[date] = set()
    for p in per_ad:
        s, e = date.fromisoformat(str(p["period_start"])[:10]), date.fromisoformat(str(p["period_end"])[:10])
        if s >= target.start and e <= target.end:
            ad_cov |= _days_between(s, e)
    lane("ads_anuncio", _coverage([target], ad_cov), None,
         max((date.fromisoformat(str(p["period_end"])[:10]) for p in per_ad), default=None),
         note=("Conta só relatório com período inteiro dentro da janela. Alimenta as telas de Ads por anúncio; o gasto "
               "da rotina vem do relatório semanal (os dois nunca se somam). Exporte do dia 1º do mês até domingo: o "
               "relatório seguinte do mesmo mês substitui o anterior, e períodos que se sobrepõem são recusados."))

    # Desempenho das publicações (período exato)
    periods = store.list_listing_performance_periods(workspace_id, profile_id)
    exact = next((p for p in periods if p["period_start"] == target.start.isoformat()
                  and p["period_end"] == target.end.isoformat()), None)
    sold_only = False
    if exact is not None:
        rows = store.list_listing_performance(workspace_id, profile_id, exact["period_start"], exact["period_end"])
        sold_only = bool(rows) and all(r.get("sold_only_export") for r in rows)
    latest = periods[0] if periods else None
    lp_note = None
    if band:
        lp_note = "Retrato de período: não responde por um dia. Entra na rotina semanal."
    elif exact is None:
        lp_note = ("É um retrato do período: só serve se for exatamente esta janela."
                   + (f" O mais recente publicado é {_br(date.fromisoformat(latest['period_start']))} a "
                      f"{_br(date.fromisoformat(latest['period_end']))}." if latest else ""))
    elif sold_only:
        lp_note = ("A exportação desta janela só traz anúncios que venderam: a conversão somada fica acima da real. "
                   "Exporte de novo com todos os anúncios.")
    lane("desempenho_anuncio",
         {"status": "complete" if exact else "none", "days": target.days,
          "days_covered": target.days if exact else 0,
          "missing": [] if exact else [{"from": target.start.isoformat(), "to": target.end.isoformat()}]},
         None, date.fromisoformat(latest["period_end"]) if latest else None,
         export_from=target.start, export_to=target.end, note=lp_note,
         status="not_applicable" if band else "partial" if exact and sold_only else None)

    # Planilha de preços (retrato)
    snapshots = [s for s in store.list_listing_price_snapshots(workspace_id, profile_id)
                 if s["captured_on"] <= target.end.isoformat()]
    price_info: dict[str, Any] | None = None
    if snapshots:
        snap = snapshots[0]
        age = (target.end - date.fromisoformat(snap["captured_on"])).days
        rows = store.list_listing_prices(workspace_id, profile_id, snap["captured_on"])
        with_channel = [r for r in rows if r.get("channel_gap_pct") is not None]
        above = [r for r in with_channel if r.get("above_channel")]
        gaps = sorted(Decimal(r["channel_gap_pct"]) for r in with_channel)
        price_info = {"captured_on": snap["captured_on"], "age_days": age, "rows": len(rows),
                      "listings": len({r["listing_id"] for r in rows}), "with_channel_price": len(with_channel),
                      "above_channel": len(above),
                      "median_gap_pct": _q(Decimal(statistics.median(gaps))) if gaps else None}
        fresh = age <= PRICE_FRESH_DAYS
        lane("precos", {"status": "complete" if fresh else "partial", "days": 1, "days_covered": 1, "missing": []},
             None, date.fromisoformat(snap["captured_on"]), export_from=target.end, export_to=target.end,
             note=None if fresh else f"O retrato tem {age} dias na data final da janela; preço muda toda semana.",
             status="complete" if fresh else "stale")
    else:
        lane("precos", {"status": "none", "days": 1, "days_covered": 0, "missing": []}, None, None,
             export_from=target.end, export_to=target.end, note="Nenhuma planilha de preços publicada até esta data.")

    # Desempenho dos produtos por mês
    months = store.list_traffic(workspace_id, profile_id, "month", *WIDE)
    lane("conta_mes", {"status": "not_applicable", "days": target.days, "days_covered": 0, "missing": []}, None,
         date.fromisoformat(months[-1]["period_date"]) if months else None, status="not_applicable",
         note=("Vem por mês: não recorta janelas de dias ou semanas. Serve para a Evolução da conta; para esta rotina, "
               "exporte o mesmo relatório por dia."))

    # Leituras
    traffic_now = _traffic_values([traffic[d] for d in target.dates()]) if t_target["status"] == "complete" else None
    traffic_base = [(_traffic_values([traffic[d] for d in b.dates()])
                     if all(d in traffic for d in b.dates()) else None) for b in base]

    def ads_for(span: Span) -> dict[str, Decimal | None] | None:
        if not all(d in a_cov for d in span.dates()):
            return None
        return _ads_values([r for r in ads_rows if span.start <= date.fromisoformat(str(r["week_from"])) <= span.end])

    ads_now = None if band else ads_for(target)
    ads_base = [None if band else ads_for(b) for b in base]
    sales_now = _sales_values(store, workspace_id, profile_id, target) if sales_ok else None
    sales_base = [_sales_values(store, workspace_id, profile_id, b) if evidence.covers(b.start, b.end) else None
                  for b in base]

    reasons = {
        "trafego": "Faltam dias do relatório Desempenho dos produtos por dia nesta janela.",
        "ads_semana": ("Ads vêm por semana: não respondem por um dia." if band
                       else "Faltam semanas completas de Ads nesta janela."),
        "vendas": " ".join(sales_reasons) or "A planilha de vendas não cobre a janela.",
    }
    sources = {"trafego": (traffic_now, traffic_base), "ads_semana": (ads_now, ads_base), "vendas": (sales_now, sales_base)}
    readings = []
    for ident, lane_id, label, unit, field, better in READINGS:
        now, bases = sources[lane_id]
        value = None if now is None else now.get(field)
        readings.append(_reading(ident, lane_id, label, unit, better, value,
                                 [None if b is None else b.get(field) for b in bases], band=band,
                                 reason=reasons[lane_id] if now is None else None))
    for ident, label, field, better in CROSS:
        if ads_now is None or traffic_now is None:
            value = None
            why = ("Precisa de Ads e de vendas brutas cobrindo a mesma janela inteira."
                   if not band else "Ads vêm por semana: não há razão por dia.")
        else:
            value, why = _div(ads_now.get(field), traffic_now.get("gross"), HUNDRED), None
        base_vals = []
        for ab, tb in zip(ads_base, traffic_base, strict=True):
            base_vals.append(None if ab is None or tb is None else _div(ab.get(field), tb.get("gross"), HUNDRED))
        readings.append(_reading(ident, "cruzado", label, "percent", better, value, base_vals, band=band, reason=why))

    checklist = [
        {"lane": ident, "label": item["label"], "status": item["status"], **item["export"]}
        for ident, item in lanes.items() if item["export"] is not None
    ]
    available = [r for r in readings if r["value"] is not None]
    return {
        "status": "ok" if available else "unavailable",
        "cadence": cadence, "cadence_label": CADENCE_LABELS[cadence], "align": align if cadence in WEEKS_FOR else None,
        "anchor": anchor.isoformat(), "today": today.isoformat(),
        "window": target.public(), "baseline": [b.public() for b in base], "window_note": window_note,
        "lanes": list(lanes.values()), "readings": readings, "prices": price_info,
        "checklist": checklist, "plan": PLAN,
        "data_as_of": max((lane_["last_date"] for lane_ in lanes.values() if lane_["last_date"]), default=None),
        "calculated_at": datetime.now(UTC).isoformat(), "currency": "BRL",
        "latest_complete_day": max(traffic).isoformat() if traffic else None,
        "rules": [
            "Leitura só com a fonte cobrindo todos os dias da janela; comparação só com a janela anterior também coberta.",
            "Razões (conversão, ACOS, CPC, CTR, TACOS) saem das somas da janela, nunca da média de dias ou semanas.",
            "Ads semanal = relatório de campanha + campanhas encerradas que só o relatório por espaço traz.",
            "TACOS aqui é sobre vendas brutas do Mercado Livre (incluem canceladas); não é o TACOS sobre receita líquida.",
            "Ausente é indisponível com motivo, nunca zero.",
        ],
    }
