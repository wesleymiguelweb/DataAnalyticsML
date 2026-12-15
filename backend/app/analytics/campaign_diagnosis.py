"""Diagnóstico de campanhas do Mercado Ads a partir do relatório semanal de campanha.

Para cada campanha, junta numa linha a evidência que decide o que fazer: quanto gastou, quanto retornou contra o
ROAS objetivo que o próprio Mercado Livre usa, e por que perde impressões (orçamento do dia ou classificação).

Regras de leitura:

* só períodos completos (7 dias ou mais) entram; período curto é listado à parte e fica fora das contas;
* a evidência de uma campanha é medida em **dias de dados**, não em linhas: uma exportação de 91 dias vale 13 semanas,
  e não "1 semana". Menos de ``MIN_DAYS`` dias é ``poucos_dados``;
* ROAS e ACOS são razão de somas, nunca média de razões; participação nunca é média (ver ``campaign_share``);
* "mais verba" só é recomendado com perda por orçamento **e** retorno acima do ROAS objetivo (perto dele não basta);
* retorno a partir de 90% do ROAS objetivo conta como "perto"; só abaixo disso é "abaixo do objetivo";
* sem participação, sem ROAS objetivo ou sem gasto, o veredito diz que não dá para afirmar; nada vira zero;
* o retorno é ROAS bruto de mídia (receita atribuída ÷ gasto): não é lucro nem efeito causal dos anúncios;
* as ações são hipóteses a testar, escritas como associação, não como causa.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.campaign_share import (
    BUDGET_LOSS_LIMIT,
    RANK_LOSS_LIMIT,
    summarize_classes,
)

DEFAULT_WEEKS = 4
MIN_WEEKS = 2
#: Evidência mínima por campanha: duas semanas de dados, em qualquer formato de exportação (semanas ou período único).
MIN_DAYS = MIN_WEEKS * 7

# ROAS a partir de 90% do objetivo conta como "perto" do objetivo, não como abaixo. Regra de leitura do app, não do
# Mercado Livre: sem ela, 99% e 33% do objetivo recebem a mesma ordem e o veredito deixa de priorizar.
TARGET_TOLERANCE = Decimal("0.9")

_CENT = Decimal("0.01")
_TENTH = Decimal("0.1")

VERDICTS: dict[str, str] = {
    "sem_venda": "Gasta sem vender",
    "abaixo_do_objetivo": "Retorno abaixo do objetivo",
    "candidata_a_verba": "Candidata a mais verba",
    "limitada_por_classificacao": "Limitada por classificação",
    "manter": "Manter e acompanhar",
    "poucos_dados": "Poucos dados",
    "sem_gasto": "Sem gasto",
}

HOW_TO_READ = [
    "O retorno é o ROAS bruto de mídia (receita atribuída a Ads ÷ gasto): não é lucro, porque não desconta custo do produto, tarifa, frete nem imposto.",
    "Só entram períodos completos (7 dias ou mais): semanas de segunda a domingo ou uma exportação inteira de vários meses. Períodos curtos aparecem à parte e ficam fora das contas.",
    f"A evidência é medida em dias de dados, não em linhas: com menos de {MIN_DAYS} dias a campanha fica em \"Poucos dados\".",
    "Retorno a partir de 90% do ROAS objetivo conta como \"perto\" dele; é regra de leitura do app, não do Mercado Livre.",
    "Participação de impressões não é somada nem tirada em média entre campanhas: cada campanha-semana é classificada sozinha, e o que se soma é contagem e gasto.",
    "As ações são hipótese a testar com a evidência ao lado, não efeito medido; o relatório não prova que mudar a verba ou o objetivo muda o resultado.",
]


def _dec(raw: Any) -> Decimal | None:
    return None if raw is None or raw == "" else Decimal(str(raw))


def _money(value: Decimal) -> str:
    return str(value.quantize(_CENT, rounding=ROUND_HALF_UP))


def _pct_of(part: Decimal, whole: Decimal) -> str | None:
    return str((part * 100 / whole).quantize(_TENTH, rounding=ROUND_HALF_UP)) if whole > 0 else None


def _limit(classes: list[dict[str, Any]]) -> str:
    """Causa dominante da perda de impressões pela contagem de semanas; empate no topo é ``misto``."""
    if not classes:
        return "indisponivel"
    ranked = sorted(classes, key=lambda c: -c["rows"])
    if len(ranked) > 1 and ranked[0]["rows"] == ranked[1]["rows"]:
        return "misto"
    return str(ranked[0]["code"])


def _verdict(*, spend: Decimal, revenue: Decimal, days: int, vs_target: str, limit: str) -> str:
    if spend == 0:
        return "sem_gasto"
    if days < MIN_DAYS:
        return "poucos_dados"
    if revenue == 0:
        return "sem_venda"
    if vs_target == "abaixo":
        return "abaixo_do_objetivo"
    if limit == "orcamento" and vs_target == "acima":
        return "candidata_a_verba"
    if limit == "classificacao":
        return "limitada_por_classificacao"
    return "manter"


def _action(verdict: str, *, limit: str, vs_target: str) -> str:
    """Ação curta da linha. O porquê longo (regra do Mercado Livre) fica na evidência."""
    if verdict == "sem_gasto":
        return "Não gastou no período. Confira se a campanha está ativa."
    if verdict == "poucos_dados":
        return f"Menos de {MIN_DAYS} dias de dados da campanha: espere mais uma semana fechada antes de mexer."
    if verdict == "sem_venda":
        return "Gastou sem venda atribuída. Revise os anúncios e considere pausar o que não vende."
    if verdict == "abaixo_do_objetivo":
        if limit == "classificacao":
            return "Não aumente a verba. Perde por classificação: revise a relevância dos anúncios e o ROAS objetivo."
        if limit == "orcamento":
            return "Não aumente a verba: esgota o orçamento, mas o retorno está abaixo do objetivo."
        return "Não aumente a verba. Revise primeiro os anúncios que gastam sem vender."
    if verdict == "candidata_a_verba":
        return "Candidata a mais verba: aumente aos poucos e acompanhe por uma semana. Retorno bruto, não é lucro; confira a margem."
    if verdict == "limitada_por_classificacao":
        return "Mais verba não aumenta as impressões. Teste ajustar a relevância dos anúncios ou o ROAS objetivo (hipótese)."
    if vs_target == "sem_objetivo":
        return "ROAS objetivo não informado: não dá para afirmar se o retorno é bom. Mantenha e acompanhe."
    if vs_target == "perto" and limit == "orcamento":
        return "Perto do objetivo, mas ainda não acima: espere passar dele antes de aumentar a verba."
    if limit == "misto":
        return "Perde por orçamento em umas semanas e por classificação em outras, sem causa dominante. Mantenha e acompanhe."
    if limit == "indisponivel":
        return "Participação indisponível; retorno dentro do objetivo. Mantenha e acompanhe."
    return "Sem gargalo claro e retorno dentro do objetivo. Mantenha e acompanhe."


def _span_text(*, days: int, periods: int) -> str:
    """Quanto de dado sustenta a leitura: semanas inteiras como sempre; outro formato diz os dias e os períodos."""
    if days == 7 * periods:
        return f"{periods} semana(s) completa(s) analisada(s)."
    return f"{days} dias de dados analisados ({days / 7:.1f} semanas), em {periods} período(s)."


def _evidence(*, days: int, periods: int, share: dict[str, Any], vs_target: str) -> list[str]:
    lines = [_span_text(days=days, periods=periods)]
    if share["rows_with_share"] == 0:
        lines.append("Participação indisponível: o Mercado Livre não a calculou nessas semanas.")
    else:
        names = {"orcamento": "por orçamento", "classificacao": "por classificação", "sem_gargalo": "sem causa dominante"}
        for c in share["classes"]:
            lines.append(f"Perdeu {names[c['code']]} em {c['rows']} de {share['rows_with_share']} semana(s).")
    if share["classes"] and any(c["code"] == "classificacao" for c in share["classes"]):
        lines.append("Segundo o Mercado Livre, a classificação depende da relevância do anúncio e do ROAS objetivo da campanha.")
    lines.append({
        "acima": "Retorno acima do ROAS objetivo.",
        "perto": "Retorno perto do ROAS objetivo (a partir de 90%).",
        "abaixo": "Retorno abaixo do ROAS objetivo (menos de 90%).",
        "sem_objetivo": "ROAS objetivo não informado.",
        "indisponivel": "Retorno indisponível: sem gasto.",
    }[vs_target])
    return lines


def _ads_money(
    rows: Iterable[Mapping[str, Any]], start: str, end: str,
) -> dict[str, dict[str, Decimal]] | None:
    """Gasto e receita por campanha no relatório por anúncio, para o mesmo intervalo.

    Devolve ``None`` quando algum fato não cabe inteiro no intervalo: um total de período não é
    cortado para caber numa janela menor, porque isso inventaria um gasto diário que a fonte não tem.
    """
    by_campaign: dict[str, dict[str, Decimal]] = {}
    for row in rows:
        period_start = str(row.get("period_start") or row.get("date") or "")
        period_end = str(row.get("period_end") or period_start)
        if not period_start or period_start < start or period_end > end:
            return None
        name = row.get("campaign_name") or row.get("campaign_id")
        if not name:
            continue
        item = by_campaign.setdefault(name, {"spend": Decimal(0), "revenue": Decimal(0)})
        item["spend"] += _dec(row.get("spend")) or Decimal(0)
        item["revenue"] += _dec(row.get("attributed_revenue") or row.get("total_attributed_revenue")) or Decimal(0)
    return by_campaign or None


def _campaign(
    name: str, rows: list[dict[str, Any]], caps: Mapping[str, str] | None,
    money: Mapping[str, Decimal] | None = None,
) -> dict[str, Any]:
    ordered = sorted(rows, key=lambda r: r["week_from"])
    latest = ordered[-1]
    report_spend = sum((Decimal(r["spend"]) for r in ordered), Decimal(0))
    report_revenue = sum((Decimal(r["revenue"]) for r in ordered), Decimal(0))
    # O dinheiro vem do relatório por anúncio quando ele cobre o mesmo intervalo: é a fonte das
    # demais telas de Ads. O relatório de campanha fica na conferência, não em um segundo total.
    spend = money["spend"] if money is not None else report_spend
    revenue = money["revenue"] if money is not None else report_revenue
    roas = revenue / spend if spend > 0 else None
    target = _dec(latest.get("roas_target"))
    if target is None:
        vs_target = "sem_objetivo"
    elif roas is None:
        vs_target = "indisponivel"
    elif roas >= target:
        vs_target = "acima"
    elif roas >= target * TARGET_TOLERANCE:
        vs_target = "perto"
    else:
        vs_target = "abaixo"
    pct_of_target = (
        str((roas * 100 / target).quantize(_TENTH, rounding=ROUND_HALF_UP)) if roas is not None and target else None
    )

    share = summarize_classes(r for r in ordered if r["shares_available"] or Decimal(r["impressions"]) > 0)
    limit = _limit(share["classes"])
    days = sum(int(r.get("period_days") or 0) for r in ordered)
    verdict = _verdict(spend=spend, revenue=revenue, days=days, vs_target=vs_target, limit=limit)
    return {
        "campaign": name,
        "status": latest.get("campaign_status"),
        "daily_budget": latest.get("daily_budget"),
        "roas_target": None if target is None else str(target),
        "monthly_cap": (caps or {}).get(name),
        "weeks": len(ordered),
        "days": days,
        "money_source": "ads_report" if money is not None else "campaign_report",
        "spend": _money(spend),
        "attributed_revenue": _money(revenue),
        "roas": None if roas is None else str(roas.quantize(_CENT, rounding=ROUND_HALF_UP)),
        "acos_percent": str((spend * 100 / revenue).quantize(_CENT, rounding=ROUND_HALF_UP)) if revenue > 0 else None,
        "roas_vs_target": vs_target,
        "roas_pct_of_target": pct_of_target,
        "share": {
            "limit": limit,
            "weeks_with_share": share["rows_with_share"],
            "weeks_without_share": share["rows_without_share"],
            "classes": share["classes"],
            "lost_budget_max": share["lost_budget_max"],
            "lost_rank_min": share["lost_rank_min"],
        },
        "verdict": verdict,
        "verdict_label": VERDICTS[verdict],
        "action": _action(verdict, limit=limit, vs_target=vs_target),
        "evidence": _evidence(days=days, periods=len(ordered), share=share, vs_target=vs_target),
        "_spend": spend,
    }


def _empty(weeks: int, partial: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "status": "sem_dados", "period": None, "weeks_used": 0, "weeks_excluded_partial": partial, "totals": None,
        "campaigns": [], "verdicts": [], "share": summarize_classes([]), "cap_month": None,
        "money_source": "campaign_report", "reconciliation": None,
        "method": _method(weeks), "how_to_read": HOW_TO_READ,
    }


def _method(weeks: int) -> dict[str, Any]:
    return {"window_weeks": weeks, "min_weeks_per_campaign": MIN_WEEKS, "min_days_per_campaign": MIN_DAYS,
            "budget_loss_limit": str(BUDGET_LOSS_LIMIT), "rank_loss_limit": str(RANK_LOSS_LIMIT),
            "target_tolerance_pct": str(TARGET_TOLERANCE * 100)}


def diagnose(
    rows: Iterable[Mapping[str, Any]], *, weeks: int = DEFAULT_WEEKS,
    caps: Mapping[str, str] | None = None, cap_month: str | None = None,
    money_rows: Iterable[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Veredito por campanha sobre as últimas ``weeks`` semanas completas. Função pura: sem relógio, sem banco.

    ``money_rows`` é o relatório por anúncio (gasto e receita por campanha). Quando ele cobre o
    mesmo intervalo, é a fonte do dinheiro — a mesma das outras telas de Ads; o relatório de
    campanha continua sendo a fonte do ROAS objetivo, do orçamento e da participação de impressões.
    """
    all_rows = [dict(r) for r in rows]
    partial = sorted({(r["week_from"], r["week_to"], r["period_days"]) for r in all_rows if r["partial_week"]})
    partial_out = [{"from": a, "to": b, "days": d} for a, b, d in partial]
    complete = [r for r in all_rows if not r["partial_week"]]
    periods = sorted({(r["week_from"], r["week_to"]) for r in complete})[-weeks:]
    if not periods:
        return _empty(weeks, partial_out)
    # período curto anterior ao intervalo analisado não muda nenhuma conta: não vale um aviso
    partial_out = [p for p in partial_out if p["to"] >= periods[0][0]]
    days_used = sum((date.fromisoformat(end) - date.fromisoformat(start)).days + 1 for start, end in periods)

    chosen = set(periods)
    window = [r for r in complete if (r["week_from"], r["week_to"]) in chosen]
    by_campaign: dict[str, list[dict[str, Any]]] = {}
    for r in window:
        by_campaign.setdefault(r["campaign_name"], []).append(r)

    ads_money = _ads_money(money_rows or (), periods[0][0], periods[-1][1])
    money_note: str | None = None
    if money_rows is not None and ads_money is None:
        money_note = ("O relatório por anúncio não cobre o mesmo intervalo ou não foi publicado; "
                      "esta leitura usa o dinheiro do relatório de campanha.")
    if ads_money is not None and any(name not in ads_money for name in by_campaign):
        ads_money = None
        money_note = ("O relatório por anúncio não tem todas as campanhas do relatório de campanha; "
                      "esta leitura usa o dinheiro do relatório de campanha.")
    money_source = "ads_report" if ads_money is not None else "campaign_report"

    campaigns = [
        _campaign(name, group, caps, money=(ads_money or {}).get(name))
        for name, group in by_campaign.items()
    ]
    campaigns.sort(key=lambda c: (-c["_spend"], c["campaign"]))

    total_spend = sum((c["_spend"] for c in campaigns), Decimal(0))
    total_revenue = sum((Decimal(c["attributed_revenue"]) for c in campaigns), Decimal(0))
    report_spend = sum((Decimal(r["spend"]) for r in window), Decimal(0))
    report_revenue = sum((Decimal(r["revenue"]) for r in window), Decimal(0))
    verdicts = []
    for code, label in VERDICTS.items():
        members = [c for c in campaigns if c["verdict"] == code]
        if members:
            verdicts.append({"code": code, "label": label, "campaigns": len(members),
                             "spend_pct": _pct_of(sum((c["_spend"] for c in members), Decimal(0)), total_spend)})
    for c in campaigns:
        del c["_spend"]

    reconciliation = {
        "money_source": money_source,
        "campaign_report": {"spend": _money(report_spend), "attributed_revenue": _money(report_revenue)},
        "ads_report": (
            {"spend": _money(total_spend), "attributed_revenue": _money(total_revenue)}
            if money_source == "ads_report" else None
        ),
        "difference": (
            {"spend": _money(total_spend - report_spend),
             "attributed_revenue": _money(total_revenue - report_revenue)}
            if money_source == "ads_report" else None
        ),
        "note": money_note or (
            "Os dois relatórios do Mercado Livre não fecham no mesmo período. Os valores desta tela vêm do "
            "relatório por anúncio, a mesma fonte das outras telas de Ads; a diferença contra o relatório de "
            "campanha fica visível para conferência."
            if money_source == "ads_report" else
            "O dinheiro desta tela vem do relatório de campanha; as telas de Ads usam o relatório por anúncio."
        ),
    }

    return {
        "status": "ok",
        "period": {"from": periods[0][0], "to": periods[-1][1]},
        "weeks_used": len(periods),
        "days_used": days_used,
        "weeks_excluded_partial": partial_out,
        "totals": {
            "campaigns": len(campaigns),
            "spend": _money(total_spend),
            "attributed_revenue": _money(total_revenue),
            "roas": str((total_revenue / total_spend).quantize(_CENT, rounding=ROUND_HALF_UP)) if total_spend > 0 else None,
            "acos_percent": str((total_spend * 100 / total_revenue).quantize(_CENT, rounding=ROUND_HALF_UP)) if total_revenue > 0 else None,
        },
        "money_source": money_source,
        "reconciliation": reconciliation,
        "campaigns": campaigns,
        "verdicts": verdicts,
        "share": summarize_classes(r for r in window if r["shares_available"] or Decimal(r["impressions"]) > 0),
        "cap_month": cap_month,
        "method": _method(weeks),
        "how_to_read": HOW_TO_READ,
    }
