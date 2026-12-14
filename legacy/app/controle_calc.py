"""Contas do painel de controle. Funções puras: entram números medidos ou informados, saem resultados.

Convenções: percentuais das premissas vêm em pontos (13 = 13%); os resultados de percentual saem em fração (0,13 = 13%),
como o resto do app. Onde falta um dado, o resultado fica None: nunca um valor inventado."""
from __future__ import annotations

import calendar
from datetime import date

ROAS_ESCALA = 1.3  # ROAS direto ≥ 1,3× o equilíbrio é candidato a mais verba (regra da pesquisa; ajustável em Premissas no futuro)


def _div(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or b == 0:
        return None
    return a / b


def resultado(l: dict, imposto_pct: float | None, custo_pct: float | None, margem_min_pct: float | None = None) -> dict:
    """Resultado de um período a partir do lançamento (ver lancamentos.CAMPOS).

    Imposto: valor real se informado; senão alíquota das Premissas sobre as vendas; senão None.
    Custo dos produtos: valor real se informado; senão custo % das Premissas sobre as vendas; senão None.
    ROAS de equilíbrio: paga o próprio Ads. ROAS alvo: já deixa a margem mínima depois do Ads (só com margem mínima informada).
    """
    V = float(l["vendas"])
    taxas = sum(float(l.get(k) or 0.0) for k in ("tarifas", "fretes", "full", "devolucoes", "outras"))

    if l.get("imposto") is not None:
        imp, imp_src = float(l["imposto"]), "informado"
    elif imposto_pct is not None:
        imp, imp_src = V * imposto_pct / 100.0, "premissa"
    else:
        imp, imp_src = None, "falta"

    mc = None if imp is None else V - taxas - imp  # contribuição antes do Ads e antes do produto
    ads = float(l["ads_gasto"])
    apos_ads = None if mc is None else mc - ads

    if l.get("custo_produto") is not None:
        custo, custo_src = float(l["custo_produto"]), "informado"
    elif custo_pct is not None:
        custo, custo_src = V * custo_pct / 100.0, "premissa"
    else:
        custo, custo_src = None, "falta"

    lucro = None if apos_ads is None or custo is None else apos_ads - custo
    ads_rec = l.get("ads_receita")
    margem_pre = _div(mc, V)
    return dict(
        vendas=V, taxas=taxas, imposto=imp, imposto_src=imp_src, contribuicao=mc, ads=ads, apos_ads=apos_ads,
        custo=custo, custo_src=custo_src, lucro=lucro,
        pct_taxas=_div(taxas, V), pct_imposto=_div(imp, V), pct_contribuicao=margem_pre, pct_apos_ads=_div(apos_ads, V),
        pct_custo=_div(custo, V), pct_lucro=_div(lucro, V),
        tacos=_div(ads, V), margem_pre_ads=margem_pre,
        # ROAS de equilíbrio = 1 ÷ margem: quanto a venda atribuída precisa render para pagar o próprio Ads
        roas_eq=_div(V, mc) if mc is not None and mc > 0 else None,
        roas_eq_produto=_div(V, mc - custo) if mc is not None and custo is not None and mc - custo > 0 else None,
        roas_alvo=_roas_alvo(V, mc, custo, margem_min_pct),
        roas_atribuido=_div(ads_rec, ads) if ads_rec is not None else None,
    )


def _roas_alvo(V: float, mc: float | None, custo: float | None, margem_min_pct: float | None) -> float | None:
    """ROAS alvo = 1 ÷ (margem depois do produto − margem mínima). Se a margem mínima não cabe, não há ROAS: None."""
    if mc is None or custo is None or margem_min_pct is None:
        return None
    folga = mc - custo - margem_min_pct / 100.0 * V
    return _div(V, folga) if folga > 0 else None


def teto_tacos(margem_pre_ads: float | None, margem_minima_pct: float | None) -> float | None:
    """Teto de TACOS = margem antes do Ads − margem mínima depois do Ads (ambas em fração, a mínima em pontos).
    Sem folga (margem abaixo da mínima), o teto é 0: não há Ads a pagar."""
    if margem_pre_ads is None or margem_minima_pct is None:
        return None
    return max(0.0, margem_pre_ads - margem_minima_pct / 100.0)


def ritmo_mes(fim: date, orcamento: float | None, gasto: float | None, folga_pct: float) -> dict:
    """Gasto de Ads do mês até a data `fim`, contra o pró-rata do orçamento e a projeção de fechamento."""
    dias_mes = calendar.monthrange(fim.year, fim.month)[1]
    dias = fim.day
    pro = None if orcamento is None else orcamento * dias / dias_mes
    proj = None if gasto is None else gasto / dias * dias_mes
    if pro is None or gasto is None:
        status = None
    elif gasto > pro * (1 + folga_pct / 100.0):
        status = "acima"
    elif gasto < pro * (1 - folga_pct / 100.0):
        status = "abaixo"
    else:
        status = "no ritmo"
    return dict(dias=dias, dias_mes=dias_mes, orcamento=orcamento, gasto=gasto, pro_rata=pro,
                consumo=_div(gasto, orcamento), projecao=proj,
                estouro=None if proj is None or orcamento is None else proj - orcamento, status=status)


def ritmo_vendas(fim: date, meta: float | None, acumulado: float | None) -> dict:
    """Vendas brutas do mês até `fim` contra a meta, com projeção linear de fechamento."""
    dias_mes = calendar.monthrange(fim.year, fim.month)[1]
    dias = fim.day
    pro = None if meta is None else meta * dias / dias_mes
    proj = None if acumulado is None else acumulado / dias * dias_mes
    return dict(meta=meta, acumulado=acumulado, pro_rata=pro, projecao=proj,
                falta=None if meta is None or acumulado is None else meta - acumulado,
                atingimento_projetado=_div(proj, meta))


def acao_campanha(gasto: float, receita: float, eq: float | None, gasto_min: float) -> str:
    """Ação sugerida para uma campanha no período. Sem equilíbrio ou sem gasto mínimo, não há decisão."""
    if eq is None:
        return "sem equilíbrio: informe o lançamento do período"
    if gasto < gasto_min:
        return "gasto baixo: sem decisão ainda"
    roas = _div(receita, gasto)
    if roas is None:
        return "sem gasto"
    if roas < eq:
        return "perdendo: revisar ou pausar"
    if roas >= ROAS_ESCALA * eq:
        return "candidata a mais verba, se houver perda por orçamento"
    return "manter"
