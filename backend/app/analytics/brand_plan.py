"""Plano de verba por marca: como aplicar a verba do mês nas campanhas da marca.

O plano responde, para uma marca e um mês:

- quanto da verba já foi gasto, quanto está reservado para campanhas compartilhadas (que têm anúncios de
  mais de uma marca) e quanto sobra para distribuir nas campanhas próprias da marca;
- em quais campanhas colocar o dinheiro, em que ordem e por quê;
- quantos cliques, vendas e receita o plano deve gerar, com faixa de incerteza;
- qual ROAS objetivo configurar em cada campanha e qual ROAS real é necessário para bater a meta.

Regras (AGENTS.md §7 e §10):

- dinheiro em ``Decimal``; ausente é ``None``/``unavailable``, nunca zero;
- nada é alterado no Mercado Livre: o plano é um registro local e as ações são um diário manual;
- campanha só recebe verba nova se o ROAS observado estiver provado acima do piso do modo escolhido;
- verba que não encontra destino fica visível como sobra, com as alavancas para usá-la;
- a projeção usa os dados do período exportado, nunca uma promessa de tempo real;
- campanhas compartilhadas não são rateadas por título: o gasto da marca nelas vem do anúncio, e a reserva
  usa o ritmo atual. O que não tem marca fica de fora e é avisado.
"""

from __future__ import annotations

import calendar
import random
import zlib
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
MODES = {"retorno": "Retorno", "escala": "Escala"}
PROOF = {
    "prova_acima": "Provado acima do piso",
    "incerta": "Faixa cruza o piso",
    "prova_abaixo": "Provado abaixo do piso",
    "amostra_insuficiente": "Amostra insuficiente",
    "sem_gasto": "Sem gasto no mês",
    "sem_piso": "Sem ACOS definido",
}
#: Gasto mínimo no mês para uma campanha entrar na prova. Abaixo disso, um acerto isolado vira ROAS enorme.
MIN_PROOF_SPEND = Decimal(30)
#: Piso mínimo de cliques para a faixa de conversão fazer sentido.
MIN_CLICKS = 30
#: Teto do multiplicador de capacidade por impressões perdidas por orçamento.
MAX_CAPACITY_FACTOR = Decimal(4)
#: Rodadas do bootstrap de ROAS por semana. Fixo para o resultado ser reproduzível.
BOOTSTRAP_ROUNDS = 400
BOOTSTRAP_SEED = 20261212
Z_80 = Decimal("1.2816")


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _q(value: Decimal | None, places: str = "0.01") -> Decimal | None:
    return None if value is None else value.quantize(Decimal(places), rounding=ROUND_HALF_UP)


def _s(value: Decimal | None, places: str = "0.01") -> str | None:
    quantized = _q(value, places)
    return None if quantized is None else str(quantized)


def _div(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den


def _pct(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    value = _div(num, den)
    return None if value is None else value * HUNDRED


def month_bounds(month: str) -> tuple[date, date]:
    year, mon = int(month[:4]), int(month[5:7])
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1])


def wilson_interval(success: Decimal, total: Decimal, z: Decimal = Z_80) -> tuple[Decimal, Decimal] | None:
    """Faixa de confiança de 80% para uma proporção (Wilson), em Decimal."""
    if total <= 0:
        return None
    n = Decimal(total)
    p = min(max(success / n, ZERO), Decimal(1))
    z2 = z * z
    denominator = Decimal(1) + z2 / n
    centre = (p + z2 / (Decimal(2) * n)) / denominator
    variance = p * (Decimal(1) - p) / n + z2 / (Decimal(4) * n * n)
    margin = z * variance.sqrt() / denominator
    return max(ZERO, centre - margin), min(Decimal(1), centre + margin)


def _quantile(values: list[Decimal], q: Decimal) -> Decimal:
    if not values:
        return ZERO
    ordered = sorted(values)
    index = int((q * Decimal(len(ordered) - 1)).to_integral_value(rounding=ROUND_HALF_UP))
    return ordered[min(max(index, 0), len(ordered) - 1)]


def roas_interval(blocks: list[tuple[Decimal, Decimal]], campaign: str) -> tuple[Decimal, Decimal] | None:
    """Faixa de 80% do ROAS por bootstrap das semanas, com semente fixa por campanha.

    ``blocks`` = (gasto, receita) de cada semana. Menos de três semanas com gasto não forma faixa: a
    incerteza é grande demais para fingir precisão.
    """
    usable = [(spend, revenue) for spend, revenue in blocks if spend > 0]
    if len(usable) < 3:
        return None
    rng = random.Random(BOOTSTRAP_SEED + zlib.crc32(campaign.encode("utf-8")))
    values: list[Decimal] = []
    for _ in range(BOOTSTRAP_ROUNDS):
        spend = ZERO
        revenue = ZERO
        for _ in range(len(usable)):
            chosen = usable[rng.randrange(len(usable))]
            spend += chosen[0]
            revenue += chosen[1]
        if spend > 0:
            values.append(revenue / spend)
    if not values:
        return None
    return _quantile(values, Decimal("0.1")), _quantile(values, Decimal("0.9"))


@dataclass
class CampaignInput:
    campaign: str
    spend: Decimal = ZERO
    revenue: Decimal = ZERO
    clicks: Decimal = ZERO
    impressions: Decimal = ZERO
    orders: Decimal = ZERO
    share_lost_budget: Decimal | None = None
    share_lost_rank: Decimal | None = None
    share_won: Decimal | None = None
    daily_budget: Decimal | None = None
    status: str | None = None
    blocks: list[tuple[Decimal, Decimal]] = field(default_factory=list)


@dataclass
class SharedInput:
    campaign: str
    spend: Decimal = ZERO
    revenue: Decimal = ZERO


@dataclass
class MonthInputs:
    """Dados do mês já resolvidos por marca: campanhas próprias, compartilhadas e cobertura."""

    start: date
    end: date
    config: dict[str, dict[str, Any]]
    own: list[CampaignInput]
    shared: list[SharedInput]
    days_done: int
    data_to: date | None


def _capacity(campaign: CampaignInput, days_done: int, days_in_month: int) -> tuple[Decimal, str, Decimal | None]:
    """Capacidade de gasto no mês e o motivo. Sem impressões perdidas, a capacidade é o ritmo projetado."""
    projected = (campaign.spend / Decimal(days_done) * Decimal(days_in_month)) if days_done else campaign.spend
    if campaign.spend <= 0:
        return campaign.spend, "sem gasto no mês para estimar espaço", None
    if campaign.share_won is None or campaign.share_won <= 0 or campaign.share_lost_budget is None:
        return projected, "sem impressões perdidas por orçamento no relatório", None
    factor = Decimal(1) + campaign.share_lost_budget / campaign.share_won
    factor = min(max(factor, Decimal(1)), MAX_CAPACITY_FACTOR)
    reason = "impressões perdidas por orçamento"
    if campaign.share_lost_rank is not None and campaign.share_lost_rank > campaign.share_lost_budget:
        reason += "; a maior perda é por posição, não por verba"
    return projected * factor, reason, factor


def _proof(campaign: CampaignInput, floor_roas: Decimal | None) -> tuple[str, tuple[Decimal, Decimal] | None, Decimal | None]:
    """Prova pelo histórico de semanas, não pelo mês corrente: é o que sustenta a decisão de amanhã.

    A faixa é do ROAS semanal somado (bootstrap); o ROAS do mês fica separado na linha para o usuário ver
    realização e histórico lado a lado.
    """
    usable = [(spend, revenue) for spend, revenue in campaign.blocks if spend > 0]
    history_spend = sum((spend for spend, _ in usable), ZERO)
    history_revenue = sum((revenue for _, revenue in usable), ZERO)
    roas = _div(history_revenue, history_spend)
    interval = roas_interval(campaign.blocks, campaign.campaign)
    if campaign.spend <= 0 and history_spend <= 0:
        return "sem_gasto", interval, roas
    if floor_roas is None:
        return "sem_piso", interval, roas
    if history_spend < MIN_PROOF_SPEND:
        return "amostra_insuficiente", interval, roas
    if interval is None:
        return "incerta", interval, roas
    low, high = interval
    if low >= floor_roas:
        return "prova_acima", interval, roas
    if high < floor_roas:
        return "prova_abaixo", interval, roas
    return "incerta", interval, roas


def _why(proof: str, campaign: CampaignInput, roas: Decimal | None, interval: tuple[Decimal, Decimal] | None,
         floor: Decimal, extra: Decimal, cut: Decimal) -> str:
    weeks = len([block for block in campaign.blocks if block[0] > 0])
    roas_text = f"{_s(roas, '0.01')}×" if roas is not None else "sem ROAS"
    if interval:
        span = f"faixa {_s(interval[0], '0.01')}× a {_s(interval[1], '0.01')}×"
    else:
        span = "sem faixa por falta de semanas"
    context = (f"ROAS {roas_text} nas últimas {weeks} semanas" if weeks
               else f"ROAS {roas_text} sem histórico de semanas")
    floor_text = _s(floor, "0.01")
    if proof == "prova_acima":
        if cut >= CENT:
            action = (f"corta {_s(cut)} porque a verba não cobre o ritmo atual; "
                      "é a última a cortar entre as provadas")
        elif extra >= CENT:
            action = f"recebe {_s(extra)} a mais nesta reta final"
        else:
            action = "mantém o ritmo"
        return f"{context} ({span}) acima do piso {floor_text}×: {action}."
    if proof == "prova_abaixo":
        return (f"{context} ({span}) abaixo do piso {floor_text}×: não recebe verba nova"
                + (f" e corta {_s(cut)}" if cut >= CENT else "") + ".")
    if proof == "amostra_insuficiente":
        return (f"Histórico de {_s(MIN_PROOF_SPEND)} ou mais em semanas ainda não existe: mantém o ritmo "
                "até dar para provar o ROAS.")
    if proof == "sem_gasto":
        return "Sem gasto no mês: não há como provar ROAS; só entra com verba se você decidir testar."
    if proof == "sem_piso":
        return "Sem ACOS alvo ou máximo para esta campanha: não há piso de ROAS para comparar; mantém o ritmo."
    if interval is None:
        return (f"{context}: ainda não há semanas suficientes para uma faixa; "
                "mantém o ritmo e reavalia quando houver mais semanas.")
    return f"{context} ({span}) cruza o piso {floor_text}×: sem prova; mantém o ritmo e reavalia com mais semanas."


def _campaign_out(campaign: CampaignInput, *, proof: str, interval: tuple[Decimal, Decimal] | None,
                  roas: Decimal | None, floor_roas: Decimal | None, remaining_days: int, days_in_month: int,
                  days_done: int, planned_future: Decimal, suggested_roas: Decimal | None, cut: Decimal) -> dict[str, Any]:
    capacity, capacity_reason, capacity_factor = _capacity(campaign, days_done, days_in_month)
    planned_month = campaign.spend + planned_future
    planned_daily = planned_future / Decimal(remaining_days) if remaining_days > 0 else planned_month / Decimal(days_in_month)
    cpc = _div(campaign.spend, campaign.clicks)
    cvr = _div(campaign.orders, campaign.clicks) if campaign.clicks >= MIN_CLICKS else None
    aov = _div(campaign.revenue, campaign.orders)
    cvr_interval = wilson_interval(campaign.orders, campaign.clicks) if campaign.clicks >= MIN_CLICKS else None

    future_clicks = _div(planned_future, cpc)
    future_orders = (future_clicks * cvr) if (future_clicks is not None and cvr is not None) else None
    expected_orders = campaign.orders + future_orders if future_orders is not None else None
    expected_revenue = (campaign.revenue + future_orders * aov
                        if (future_orders is not None and aov is not None) else None)
    expected_roas = _div(expected_revenue, planned_month)
    clicks_per_sale = _div(Decimal(1), cvr) if cvr else None
    clicks_per_sale_interval = None
    if cvr_interval and cvr_interval[0] > 0:
        clicks_per_sale_interval = (Decimal(1) / cvr_interval[1], Decimal(1) / cvr_interval[0])
    budget_per_order = clicks_per_sale * cpc if (clicks_per_sale is not None and cpc is not None) else None
    return {
        "campaign": campaign.campaign,
        "status": campaign.status,
        "daily_budget": _s(campaign.daily_budget),
        "spend": _s(campaign.spend),
        "revenue": _s(campaign.revenue),
        "roas": _s(_div(campaign.revenue, campaign.spend), "0.01"),
        "roas_history": _s(roas, "0.01"),
        "weeks": len([block for block in campaign.blocks if block[0] > 0]),
        "roas_interval": None if interval is None else [_s(interval[0], "0.01"), _s(interval[1], "0.01")],
        "proof": proof,
        "proof_label": PROOF[proof],
        "capacity": {
            "spend": _s(capacity),
            "factor": _s(capacity_factor, "0.01"),
            "reason": capacity_reason,
            "share_lost_budget_pct": _s(campaign.share_lost_budget),
            "share_lost_rank_pct": _s(campaign.share_lost_rank),
            "share_won_pct": _s(campaign.share_won),
        },
        "planned": {
            "month": _s(planned_month),
            "future": _s(planned_future),
            "daily": _s(planned_daily),
            "cut": _s(cut) if cut > 0 else None,
        },
        "expected": {
            "clicks": _s(future_clicks, "1"),
            "orders": _s(expected_orders, "1"),
            "revenue": _s(expected_revenue),
            "roas": _s(expected_roas, "0.01"),
            "cpc": _s(cpc),
            "cvr_pct": _s(cvr * HUNDRED if cvr is not None else None),
            "cvr_interval_pct": None if cvr_interval is None else [
                _s(cvr_interval[0] * HUNDRED), _s(cvr_interval[1] * HUNDRED)],
            "aov": _s(aov),
            "clicks_per_sale": _s(clicks_per_sale, "0.1"),
            "clicks_per_sale_interval": None if clicks_per_sale_interval is None else [
                _s(clicks_per_sale_interval[0], "0.1"), _s(clicks_per_sale_interval[1], "0.1")],
            "budget_per_order": _s(budget_per_order),
        },
        "roas_target_suggested": _s(suggested_roas, "0.01"),
        "required_roas": _s(floor_roas, "0.01"),
        "why": _why(proof, campaign, roas, interval, floor_roas, ZERO, cut),
    }


def _suggested_roas(floor_roas: Decimal | None, roas: Decimal | None, current_target: Decimal | None) -> Decimal | None:
    if floor_roas is None:
        return None
    own_yield = _div(roas, current_target) if current_target else None
    used = own_yield if own_yield is not None else Decimal(1)
    used = min(max(used, Decimal("0.3")), Decimal("1.5"))
    return floor_roas / used


def _priority(proof: str, roas: Decimal | None) -> tuple[int, Decimal]:
    """Ordem de corte: o menos eficiente primeiro. Empate no ROAS, a ordem alfabética decide no caller."""
    rank = {"prova_abaixo": 0, "incerta": 1, "sem_piso": 1, "amostra_insuficiente": 2, "sem_gasto": 3,
            "prova_acima": 4}[proof]
    return rank, roas if roas is not None else ZERO


def build_plan(
    *,
    month: str,
    brand: str,
    mode: str,
    budget: Decimal | None,
    budget_source: str,
    target_acos_pct: Decimal | None,
    max_acos_pct: Decimal | None,
    goal_revenue: Decimal | None,
    campaigns: list[CampaignInput],
    shared: list[SharedInput],
    config: dict[str, dict[str, Any]],
    days_in_month: int,
    days_done: int,
    data_to: date | None,
    campaign_acos: dict[str, Decimal] | None = None,
) -> dict[str, Any]:
    """Monta o plano a partir dos dados já normalizados. Função pura: não lê banco nem grava nada.

    ``campaign_acos`` é o ACOS alvo/máximo por campanha (informado na tela ou herdado do ACOS da conta). A
    campanha que tem meta própria usa a dela; as demais usam a meta do modo.
    """
    if mode not in MODES:
        raise ValueError("modo inválido: use retorno ou escala")
    floors_by_campaign = {str(k): v for k, v in (campaign_acos or {}).items() if v is not None and v > 0}
    if mode == "retorno":
        acos = target_acos_pct
        floor_roas = HUNDRED / acos if acos and acos > 0 else None
        floor_source = "ACOS alvo"
    else:
        acos = max_acos_pct
        floor_roas = HUNDRED / acos if acos and acos > 0 else None
        floor_source = "ACOS máximo"

    def floor_of(item: CampaignInput) -> Decimal | None:
        own = floors_by_campaign.get(item.campaign)
        if own:
            return HUNDRED / own
        return floor_roas

    has_floor = floor_roas is not None or any(floor_of(c) is not None for c in campaigns)

    day_count = max(days_in_month, 1)
    done = min(max(days_done, 0), day_count)
    remaining = max(day_count - done, 0)
    own_spend = sum((c.spend for c in campaigns), ZERO)
    own_revenue = sum((c.revenue for c in campaigns), ZERO)
    shared_spend = sum((s.spend for s in shared), ZERO)
    shared_revenue = sum((s.revenue for s in shared), ZERO)
    spend_total = own_spend + shared_spend
    shared_reserve = (shared_spend / Decimal(done) * Decimal(remaining)) if done else ZERO
    shared_projected_spend = shared_spend + shared_reserve
    shared_roas = _div(shared_revenue, shared_spend)
    shared_projected_revenue = (shared_revenue + shared_reserve * shared_roas) if shared_roas is not None else None

    allocatable = None
    over_budget = ZERO
    if budget is not None:
        allocatable = budget - spend_total - shared_reserve
        if allocatable < 0:
            over_budget = -allocatable
            allocatable = ZERO

    baseline_future = {
        c.campaign: (c.spend / Decimal(done) * Decimal(remaining)) if done else ZERO for c in campaigns
    }
    baseline_total = sum(baseline_future.values(), ZERO)
    plans = dict(baseline_future)
    status = "ok"
    leftover = None

    if budget is None:
        status = "sem_verba"
    elif not has_floor:
        status = "sem_acos"
    elif allocatable is not None:
        if allocatable >= baseline_total:
            extra = allocatable - baseline_total
            # Capacidade: só campanhas provadas acima do piso, da maior para a menor eficiência.
            ordered = []
            for c in campaigns:
                floor_c = floor_of(c)
                if floor_c is None:
                    continue
                proof, _, roas = _proof(c, floor_c)
                capacity, _, _ = _capacity(c, done, day_count)
                planned_now = baseline_future[c.campaign]
                room = max(capacity - c.spend - planned_now, ZERO)
                if proof == "prova_acima" and room >= CENT:
                    ordered.append((roas or ZERO, c.campaign, room))
            ordered.sort(key=lambda item: (-item[0], item[1]))
            for _, name, room in ordered:
                if extra <= 0:
                    break
                give = min(extra, room)
                plans[name] += give
                extra -= give
            leftover = extra if extra >= CENT else ZERO
            if leftover > 0:
                status = "sobra"
        else:
            # Verba menor que o ritmo: corta do menos eficiente para o mais eficiente até fechar a conta.
            status = "corte"
            need = baseline_total - allocatable
            ranked = []
            for c in campaigns:
                proof, _, roas = _proof(c, floor_of(c))
                ranked.append((_priority(proof, roas), c.campaign, baseline_future[c.campaign]))
            ranked.sort(key=lambda item: (item[0][0], item[0][1], item[1]))
            for _, name, _value in ranked:
                if need <= 0:
                    break
                cut = min(need, plans[name])
                plans[name] -= cut
                need -= cut
            leftover = ZERO
    lines: list[dict[str, Any]] = []
    for c in campaigns:
        current = config.get(c.campaign) or {}
        current_target = _d(current.get("roas_target"))
        floor_c = floor_of(c)
        proof, interval, roas = _proof(c, floor_c)
        planned_future = plans[c.campaign]
        baseline = baseline_future[c.campaign]
        cut = max(baseline - planned_future, ZERO)
        suggested = _suggested_roas(floor_c, roas, current_target)
        line = _campaign_out(c, proof=proof, interval=interval, roas=roas, floor_roas=floor_c,
                             remaining_days=remaining, days_in_month=day_count, days_done=done,
                             planned_future=planned_future, suggested_roas=suggested, cut=cut)
        extra = max(planned_future - baseline, ZERO)
        line["why"] = _why(proof, c, roas, interval, floor_c or ZERO, extra, cut)
        line["planned"]["baseline_future"] = _s(baseline)
        line["planned"]["delta_future"] = _s(planned_future - baseline)
        line["acos_pct"] = _s(floors_by_campaign.get(c.campaign) or acos)
        lines.append(line)

    planned_own = sum((c.spend + plans[c.campaign] for c in campaigns), ZERO)
    planned_future_total = sum(plans.values(), ZERO)
    expected_own_revenue = sum((Decimal(line["expected"]["revenue"]) for line in lines
                                if line["expected"]["revenue"] is not None), ZERO)
    expected_brand_revenue = expected_own_revenue + (shared_projected_revenue or ZERO)
    planned_brand_spend = planned_own + shared_projected_spend
    expected_roas = _div(expected_brand_revenue, planned_brand_spend)

    required_roas = None
    goal_block = None
    if goal_revenue is not None and budget is not None and budget > 0:
        required_roas = goal_revenue / budget
        total_cpc = _div(own_spend, sum((c.clicks for c in campaigns), ZERO))
        total_cvr = _div(sum((c.orders for c in campaigns), ZERO), sum((c.clicks for c in campaigns), ZERO))
        total_aov = _div(own_revenue, sum((c.orders for c in campaigns), ZERO))
        required_orders = _div(goal_revenue, total_aov)
        required_clicks = _div(required_orders, total_cvr)
        required_budget = required_clicks * total_cpc if (required_clicks is not None and total_cpc is not None) else None
        if expected_brand_revenue >= goal_revenue:
            goal_status = "alcancavel"
        elif required_roas is not None and floor_roas is not None and required_roas < floor_roas:
            goal_status = "conflita_com_piso"
        else:
            goal_status = "nao_alcancavel"
        goal_block = {
            "revenue": _s(goal_revenue),
            "required_roas": _s(required_roas, "0.01"),
            "expected_revenue": _s(expected_brand_revenue),
            "gap": _s(max(goal_revenue - expected_brand_revenue, ZERO)),
            "required_orders": _s(required_orders, "1"),
            "required_clicks": _s(required_clicks, "1"),
            "required_budget": _s(required_budget),
            "status": goal_status,
        }

    warnings: list[str] = []
    if not data_to:
        warnings.append("Nenhum relatório de Ads publicado dentro do mês: o plano usa só a verba e não tem gasto para comparar.")
    elif done < day_count:
        warnings.append(
            f"Gasto e vendas vão até {data_to.strftime('%d/%m/%Y')} ({done} de {day_count} dias). "
            "A projeção e o plano da reta final são estimativas; exporte de novo depois que o mês fechar."
        )
    if budget is None:
        warnings.append("A marca ainda não tem verba definida para este mês: defina o teto em Regras antes de salvar o plano.")
    if over_budget > 0:
        warnings.append(f"O gasto do mês já passou da verba em {_s(over_budget)}; o plano não consegue desfazer o que foi gasto.")
    if status == "sem_acos":
        warnings.append("Defina o ACOS alvo (Retorno) ou o ACOS máximo (Escala) para o sistema saber onde fica o piso de ROAS.")
    if any(line["proof"] == "sem_piso" for line in lines):
        warnings.append("Campanha sem ACOS definido fica fora da distribuição: informe o ACOS da campanha ou o da conta.")
    if leftover is not None and leftover > 0:
        warnings.append(
            f"{_s(leftover)} da verba não têm destino provado acima do piso. Veja as alavancas para usá-la sem comprar ROAS ruim."
        )
    if any(c.status and str(c.status).lower().startswith("paus") for c in campaigns):
        warnings.append("Campanha pausada na exportação não entra na distribuição; os números são do período em que esteve ativa.")
    if not campaigns:
        warnings.append("A marca não tem campanha própria neste mês; a verba só pode ir para campanhas compartilhadas, que não são rateadas por título.")

    levers: list[dict[str, str]] = []
    if leftover is not None and leftover > 0:
        rank_limited = [line["campaign"] for line in lines if
                        line["proof"] == "prova_acima" and line["capacity"]["share_lost_rank_pct"] is not None
                        and line["capacity"]["share_lost_budget_pct"] is not None
                        and Decimal(line["capacity"]["share_lost_rank_pct"]) > Decimal(line["capacity"]["share_lost_budget_pct"])]
        for line in lines:
            if line["proof"] == "incerta":
                levers.append({"kind": "reavaliar_incerta", "campaign": line["campaign"],
                               "text": "Faixa cruza o piso: espere mais semanas ou baixe o ROAS objetivo para testar com pouco dinheiro."})
        for name in rank_limited:
            levers.append({"kind": "posicao", "campaign": name,
                           "text": "A maior perda é por posição, não por orçamento: subir verba pode não trazer mais impressões."})
        levers.append({"kind": "reserva", "campaign": "", "text": "Manter a sobra como reserva para a próxima semana ou para um teste novo."})
        warnings.append("Sobra sem destino não é dinheiro perdido: ela fica fora do gasto até você decidir onde aplicar.")

    total_clicks = sum((c.clicks for c in campaigns), ZERO)
    total_orders = sum((c.orders for c in campaigns), ZERO)
    aggregate_cvr = _div(total_orders, total_clicks)
    clicks_for_one_order = _div(Decimal(1), aggregate_cvr) if aggregate_cvr else None
    aggregate_cpc = _div(own_spend, total_clicks)
    budget_for_one_order = clicks_for_one_order * aggregate_cpc if (clicks_for_one_order is not None and aggregate_cpc is not None) else None

    return {
        "month": month,
        "brand": brand,
        "mode": mode,
        "mode_label": MODES[mode],
        "status": status,
        "budget": {"amount": _s(budget), "source": budget_source},
        "acos": {
            "base_pct": _s(acos),
            "source": floor_source,
            "floor_roas": _s(floor_roas, "0.01"),
            "target_acos_pct": _s(target_acos_pct),
            "max_acos_pct": _s(max_acos_pct),
        },
        "goal": goal_block,
        "required_roas": _s(required_roas or floor_roas, "0.01"),
        "days": {
            "in_month": day_count,
            "done": done,
            "remaining": remaining,
            "data_to": data_to.isoformat() if data_to else None,
            "coverage_complete": bool(data_to and done >= day_count),
        },
        "totals": {
            "spend_own": _s(own_spend),
            "spend_shared": _s(shared_spend),
            "spend_total": _s(spend_total),
            "shared_reserve": _s(shared_reserve),
            "shared_projected_spend": _s(shared_projected_spend),
            "shared_projected_revenue": _s(shared_projected_revenue),
            "allocatable": _s(allocatable),
            "planned_own": _s(planned_own),
            "planned_future": _s(planned_future_total),
            "planned_total": _s(planned_own + shared_projected_spend),
            "leftover": _s(leftover),
            "over_budget": _s(over_budget) if over_budget > 0 else None,
            "expected_own_revenue": _s(expected_own_revenue),
            "expected_brand_revenue": _s(expected_brand_revenue),
            "expected_roas": _s(expected_roas, "0.01"),
            "revenue_so_far": _s(own_revenue + shared_revenue),
            "clicks_per_sale": _s(clicks_for_one_order, "0.1"),
            "budget_per_sale": _s(budget_for_one_order),
            "aggregate_cpc": _s(aggregate_cpc),
        },
        "shared": [
            {"campaign": item.campaign, "spend": _s(item.spend), "revenue": _s(item.revenue),
             "roas": _s(_div(item.revenue, item.spend), "0.01")}
            for item in sorted(shared, key=lambda s: (s.campaign,))
        ],
        "campaigns": lines,
        "levers": levers,
        "warnings": warnings,
        "limits": [
            "Orçamento diário, ROAS objetivo e status são os da data da exportação e se repetem em todos os períodos: não há histórico de mudança de meta.",
            "A faixa de ROAS por semana é uma estimativa estatística, não uma garantia: o Mercado Ads ajusta o CPC sozinho.",
            "Receita de Ads é bruta e não é lucro; o arquivo não traz CMV, tarifa ou frete.",
            "Depois de aplicar, comparar antes e depois é associação, não prova de que o plano causou o resultado.",
        ],
    }


# --------------------------------------------------------------------------------------------
# Serviço: lê o banco e monta o plano
# --------------------------------------------------------------------------------------------

def _own_campaign(name: str | None, brand: str) -> bool:
    from backend.app.analytics.brand_budget import brand_from_campaign, brand_key
    named = brand_from_campaign(name)
    return bool(named and brand_key(named) == brand_key(brand))


def month_inputs(
    store: LocalStore, *, workspace_id: str, profile_id: str, month: str, brand: str,
) -> MonthInputs:
    """Gasto, vendas, semanas e configuração do mês, já separados entre campanhas próprias e compartilhadas."""
    from backend.app.analytics import brand_budget

    start, end = month_bounds(month)
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=start.isoformat(), end_date=end.isoformat())
    all_lines = store.list_order_lines(workspace_id, profile_id=profile_id,
                                       date_from=start.isoformat(), date_to=end.isoformat())
    resolver = brand_budget.build_resolver(store, workspace_id, profile_id, all_lines, facts)
    config = store.latest_campaign_config(workspace_id, profile_id)

    # Campanhas próprias: as que levam o nome da marca antes do colchete. As demais são compartilhadas.
    summary = store.list_campaign_summary_weeks(workspace_id, profile_id, start.isoformat(), end.isoformat())
    by_campaign: dict[str, dict[str, Any]] = {}
    for row in summary:
        name = str(row["campaign_name"])
        acc = by_campaign.setdefault(name, {"spend": ZERO, "revenue": ZERO, "clicks": ZERO, "impressions": ZERO,
                                            "orders": ZERO, "lost_budget": ZERO, "lost_budget_w": ZERO,
                                            "lost_rank": ZERO, "lost_rank_w": ZERO, "won": ZERO, "won_w": ZERO})
        acc["spend"] += Decimal(str(row.get("spend") or 0))
        acc["revenue"] += Decimal(str(row.get("revenue") or 0))
        acc["clicks"] += Decimal(str(row.get("clicks") or 0))
        acc["impressions"] += Decimal(str(row.get("impressions") or 0))
        acc["orders"] += Decimal(str(row.get("orders") or 0))
        # Participação é média ponderada por impressões da semana: somar percentuais de semanas diferentes
        # compararia semanas de tamanhos diferentes como se fossem iguais.
        weight = Decimal(str(row.get("impressions") or 0))
        for key, field_name in (("share_lost_budget", "lost_budget"), ("share_lost_rank", "lost_rank"),
                                ("share_won", "won")):
            value = row.get(key)
            if value not in (None, "") and weight > 0:
                acc[field_name] += Decimal(str(value)) * weight
                acc[field_name + "_w"] += weight

    # Semanas para o bootstrap: até 16 semanas antes do fim do mês, uma linha por semana. O relatório por espaço
    # é mais granular (campanha × semana × espaço) e tem preferência; o relatório de campanha completa as semanas
    # que só existem nele, sem somar as duas fontes para a mesma semana.
    placement_weeks: dict[str, dict[str, list[Decimal]]] = defaultdict(lambda: defaultdict(lambda: [ZERO, ZERO]))
    for row in store.list_campaign_weeks(workspace_id, profile_id,
                                         (start - timedelta(weeks=16)).isoformat(), end.isoformat()):
        bucket = placement_weeks[str(row["campaign_name"])][str(row["week_from"])]
        bucket[0] += Decimal(str(row.get("spend") or 0))
        bucket[1] += Decimal(str(row.get("revenue") or 0))
    summary_weeks: dict[str, dict[str, list[Decimal]]] = defaultdict(lambda: defaultdict(lambda: [ZERO, ZERO]))
    for row in store.list_campaign_summary_weeks(workspace_id, profile_id,
                                                 (start - timedelta(weeks=16)).isoformat(), end.isoformat()):
        bucket = summary_weeks[str(row["campaign_name"])][str(row["week_from"])]
        bucket[0] += Decimal(str(row.get("spend") or 0))
        bucket[1] += Decimal(str(row.get("revenue") or 0))
    weekly: dict[str, dict[str, list[Decimal]]] = defaultdict(dict)
    for name in set(placement_weeks) | set(summary_weeks):
        for week in set(placement_weeks.get(name, {})) | set(summary_weeks.get(name, {})):
            weekly[name][week] = (placement_weeks[name][week] if week in placement_weeks.get(name, {})
                                  else summary_weeks[name][week])

    own_inputs: list[CampaignInput] = []
    shared_acc: dict[str, SharedInput] = {}
    for name, metrics in sorted(by_campaign.items()):
        current = config.get(name) or {}

        def weighted_share(field_name: str, current_metrics: dict[str, Any] = metrics) -> Decimal | None:
            weight = current_metrics.get(field_name + "_w") or ZERO
            return (current_metrics[field_name] / weight) if weight > 0 else None

        row = CampaignInput(
            campaign=name, spend=metrics["spend"], revenue=metrics["revenue"],
            clicks=metrics["clicks"], impressions=metrics["impressions"], orders=metrics["orders"],
            share_lost_budget=weighted_share("lost_budget"), share_lost_rank=weighted_share("lost_rank"),
            share_won=weighted_share("won"), daily_budget=_d(current.get("daily_budget")),
            status=current.get("status"),
            blocks=[(v[0], v[1]) for _, v in sorted(weekly.get(name, {}).items())][-16:],
        )
        if _own_campaign(name, brand):
            own_inputs.append(row)
        else:
            # Gasto da marca na campanha compartilhada vem do anúncio, não do total da campanha.
            for fact in facts:
                if fact.get("campaign_name") != name:
                    continue
                found, _, _ = resolver.listing(str(fact.get("ad_id") or ""))
                if found and brand_budget.brand_key(found) == brand_budget.brand_key(brand):
                    item = shared_acc.setdefault(name, SharedInput(campaign=name))
                    item.spend += Decimal(str(fact.get("spend") or 0))
                    item.revenue += Decimal(str(fact.get("total_attributed_revenue") or 0))

    # Dias cobertos: relatório de campanha (semana a semana) e fatos de Ads, dentro do mês.
    spans: set[tuple[date, date]] = set()
    for row in summary:
        a, b = row.get("week_from"), row.get("week_to")
        if a and b:
            spans.add((date.fromisoformat(str(a)[:10]), date.fromisoformat(str(b)[:10])))
    for fact in facts:
        a = fact.get("period_start") or fact.get("date")
        b = fact.get("period_end") or fact.get("date")
        if a and b:
            spans.add((date.fromisoformat(str(a)[:10]), date.fromisoformat(str(b)[:10])))
    days = set()
    for a, b in spans:
        cursor = a
        while cursor <= b:
            days.add(cursor)
            cursor = date.fromordinal(cursor.toordinal() + 1)
    days_done = len([d for d in days if start <= d <= end])
    data_to = min(max(days), end) if days else None

    return MonthInputs(start=start, end=end, config=config, own=own_inputs,
                       shared=list(shared_acc.values()), days_done=days_done, data_to=data_to)


def brand_plan(
    store: LocalStore, *, workspace_id: str, profile_id: str, month: str, brand: str, mode: str,
    target_acos_pct: Decimal | None = None, max_acos_pct: Decimal | None = None,
    goal_revenue: Decimal | None = None, budget_override: Decimal | None = None,
) -> dict[str, Any]:
    """Lê gasto, vendas e configuração do mês, resolve a marca e devolve o plano (sem gravar)."""
    from backend.app.analytics import brand_budget

    inputs = month_inputs(store, workspace_id=workspace_id, profile_id=profile_id, month=month, brand=brand)
    rules = {brand_budget.brand_key(r["brand"]): r for r in store.list_brand_budget_rules(workspace_id, profile_id, month)}
    rule = rules.get(brand_budget.brand_key(brand))
    saved_budget = _d((rule or {}).get("cap_amount"))
    budget = budget_override if budget_override is not None else saved_budget
    budget_source = "informado" if budget_override is not None else "regra da marca" if saved_budget is not None else "sem verba"
    account_acos = next((_d(t["acos_max_pct"]) for t in store.list_ads_targets(workspace_id, profile_id)
                         if t["scope"] == "conta" and t["scope_key"] == "__conta__"), None)
    if mode == "retorno" and target_acos_pct is None:
        target_acos_pct = account_acos
    if mode == "escala" and max_acos_pct is None:
        max_acos_pct = account_acos
    campaign_acos = {
        str(t["scope_key"]): value
        for t in store.list_ads_targets(workspace_id, profile_id)
        if t["scope"] == "campanha" and (value := _d(t["acos_max_pct"])) is not None
    }

    return build_plan(
        month=month, brand=brand, mode=mode, budget=budget, budget_source=budget_source,
        target_acos_pct=target_acos_pct, max_acos_pct=max_acos_pct, goal_revenue=goal_revenue,
        campaigns=inputs.own, shared=inputs.shared, config=inputs.config,
        days_in_month=inputs.end.day, days_done=inputs.days_done, data_to=inputs.data_to,
        campaign_acos=campaign_acos,
    )


def compare_plan(payload: dict[str, Any], inputs: MonthInputs) -> dict[str, Any]:
    """Plano salvo × realizado do mês até a data dos dados. Associação, não prova de causa."""
    days_in_month = inputs.end.day
    done = min(max(inputs.days_done, 0), days_in_month)
    actual = {item.campaign: item for item in inputs.own}
    planned = {str(line.get("campaign")): line for line in payload.get("campaigns") or []}
    lines: list[dict[str, Any]] = []
    for name in sorted(set(planned) | set(actual)):
        line = planned.get(name) or {}
        item = actual.get(name)
        planned_month = _d((line.get("planned") or {}).get("month"))
        pace = planned_month * Decimal(done) / Decimal(days_in_month) if planned_month is not None else None
        expected = line.get("expected") or {}
        lines.append({
            "campaign": name,
            "planned_month": _s(planned_month),
            "planned_pace": _s(pace),
            "actual_spend": _s(item.spend if item else None),
            "actual_revenue": _s(item.revenue if item else None),
            "actual_roas": _s(_div(item.revenue, item.spend) if item else None, "0.01"),
            "actual_clicks": _s(item.clicks if item else None, "1"),
            "actual_orders": _s(item.orders if item else None, "1"),
            "expected_revenue": expected.get("revenue"),
            "expected_roas": expected.get("roas"),
            "spend_vs_pace": _s(item.spend - pace if (item and pace is not None) else None),
            "status": ("sem_plano" if item and not planned else
                       "sem_dados" if planned and not item else "ok"),
        })
    total_planned = sum((_d(line["planned_month"]) or ZERO) for line in lines)
    total_pace = sum((_d(line["planned_pace"]) or ZERO) for line in lines)
    total_spend = sum((item.spend for item in inputs.own), ZERO)
    total_revenue = sum((item.revenue for item in inputs.own), ZERO)
    shared_spend = sum((item.spend for item in inputs.shared), ZERO)
    shared_revenue = sum((item.revenue for item in inputs.shared), ZERO)
    expected_revenue = sum((_d(line["expected_revenue"]) or ZERO) for line in lines)
    return {
        "month": payload.get("month"),
        "brand": payload.get("brand"),
        "days": {"in_month": days_in_month, "done": done,
                 "data_to": inputs.data_to.isoformat() if inputs.data_to else None},
        "totals": {
            "planned_own": _s(total_planned),
            "planned_pace": _s(total_pace),
            "actual_own_spend": _s(total_spend),
            "actual_own_revenue": _s(total_revenue),
            "actual_own_roas": _s(_div(total_revenue, total_spend), "0.01"),
            "actual_shared_spend": _s(shared_spend),
            "actual_shared_revenue": _s(shared_revenue),
            "actual_brand_spend": _s(total_spend + shared_spend),
            "actual_brand_revenue": _s(total_revenue + shared_revenue),
            "expected_own_revenue": _s(expected_revenue),
            "spend_vs_pace": _s(total_spend - total_pace),
        },
        "lines": lines,
        "note": "Depois de aplicar, a comparação plano × realizado é associação, não prova de que o plano causou o resultado.",
    }


def unmapped_shared_spend(store: LocalStore, *, workspace_id: str, profile_id: str, month: str) -> dict[str, Any]:
    """Gasto em campanhas compartilhadas que não tem marca resolvida: fica fora de toda verba e é avisado."""
    from backend.app.analytics import brand_budget

    start, end = month_bounds(month)
    facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                   start_date=start.isoformat(), end_date=end.isoformat())
    lines = store.list_order_lines(workspace_id, profile_id=profile_id,
                                   date_from=start.isoformat(), date_to=end.isoformat())
    resolver = brand_budget.build_resolver(store, workspace_id, profile_id, lines, facts)
    total = ZERO
    detail: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for fact in facts:
        name = str(fact.get("campaign_name") or "")
        if brand_budget.brand_from_campaign(name):
            continue  # campanha própria de alguma marca
        found, _, _ = resolver.listing(str(fact.get("ad_id") or ""))
        if found is None:
            share = Decimal(str(fact.get("spend") or 0))
            if share > 0:
                total += share
                detail[name] += share
    return {"spend": _s(total), "by_campaign": [{"campaign": k, "spend": _s(v)} for k, v in sorted(detail.items())]}
