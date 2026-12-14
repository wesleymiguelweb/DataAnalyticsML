"""Resultado: quanto a conta fatura, quanto custa vender, quanto sobra antes e depois de Ads, e onde fica o ponto de equilíbrio.

Nenhum relatório do Mercado Livre traz comissão, frete ou custo do produto: esses custos vêm das Premissas, que a própria tela
deixa editar. Sem custo do produto a conta não fecha; a tela mostra então o custo máximo dos produtos que ainda deixa lucro."""
from __future__ import annotations

from typing import Any

import pandas as pd

from . import blocks as B
from . import core
from .ctx import Ctx
from .stats import div

# custos de venda: chave da premissa, rótulo, como incide (sobre o faturamento ou por venda)
CUSTOS = [
    ("comissao_pct", "Tarifa de venda do Mercado Livre", "pct", True),
    ("imposto_pct", "Impostos sobre a venda", "pct", True),
    ("frete_unit", "Frete pago por você", "venda", False),
    ("custo_fixo_unit", "Embalagem e operação", "venda", False),
    ("outros_var_pct", "Outros custos variáveis", "pct", False),
    ("custo_produto_pct", "Custo dos produtos", "pct", True),
]


def _ads_mes(ctx: Ctx) -> dict[str, dict]:
    """Investimento em Ads por mês: painel do Mercado Ads quando o período informado cobre o mês inteiro; senão o relatório."""
    from .tab_campanhas import _aporte_mensal

    d = ctx.ds("campanhas")
    out: dict[str, dict] = {}
    if d is not None:
        for m in _aporte_mensal(ctx, d.df):
            inv = m["inv"] * m["dias_mes"] / m["dias"] if m["dias"] < m["dias_mes"] else m["inv"]
            out[m["k"]] = dict(inv=inv, rec_ads=m["rec_ads"], share=m["share"],
                               fonte="relatório de campanhas" + (f", {m['dias']} de {m['dias_mes']} dias projetados para o mês" if m["dias"] < m["dias_mes"] else ""))
    v = ctx.P.values
    if v.get("painel_inv") and v.get("painel_de") and v.get("painel_ate"):
        de, ate = pd.Timestamp(v["painel_de"]), pd.Timestamp(v["painel_ate"])
        if de.day == 1 and ate == de + pd.offsets.MonthEnd(0):
            k = de.strftime("%Y-%m")
            o = out.setdefault(k, dict(rec_ads=None, share=None))
            o.update(inv=float(v["painel_inv"]), fonte="painel do Mercado Ads (inclui campanhas excluídas)")
            if v.get("painel_rec"):
                M = ctx.mes
                fat = float(M[M.k == k].rec.iloc[0]) if M is not None and k in set(M.k) else None
                o.update(rec_ads=float(v["painel_rec"]), share=div(float(v["painel_rec"]), fat) if fat else None)
    return out


COBERTURA_MIN_CUSTO = 0.8  # parte do faturamento com custo conhecido por produto para o custo do mês sair da soma dos produtos


def custo_produtos(ctx: Ctx) -> dict | None:
    """Custo dos produtos em % do faturamento, somado produto a produto (regra única: custo do EAN no cadastro; sem ele, o custo médio
    da marca). Só vale quando os produtos com custo cobrem pelo menos 80% do faturamento do período das publicações."""
    from .tab_sku import dados as sku_dados

    memo = ctx.__dict__.setdefault("_res_memo", {})
    if "custo_produtos" in memo:  # o Resultado chama uma vez por mês: o custo dos produtos é o mesmo
        return memo["custo_produtos"]
    cad = (getattr(ctx, "cadastro", None) or {}).get("produtos") or []
    anu = (getattr(ctx, "cadastro", None) or {}).get("anuncios") or {}
    tem = (any(p.get("custo_unitario") is not None for p in cad) or any(a.get("custo_unit") is not None for a in anu.values())
           or bool((getattr(ctx, "orcamento", None) or {}).get("custo_pct")) or ctx.ds("custos") is not None or ctx.ds("tabela_preco") is not None)
    if not tem:  # nenhum custo informado: nada a somar, e evita recalcular o Lucro por produto
        memo["custo_produtos"] = None
        return None
    memo["custo_produtos"] = _custo_produtos(ctx, sku_dados)
    return memo["custo_produtos"]


def _custo_produtos(ctx: Ctx, sku_dados) -> dict | None:
    try:
        x = sku_dados(ctx)
    except Exception:  # noqa: BLE001 — sem publicações ou cadastro: o Resultado volta a pedir o % nas Premissas
        return None
    if not x:
        return None
    A = x["A"]
    com = A[A.custo_unit.notna() & (A.rec > 0)]
    rec_tot = float(A.rec.sum())
    if not len(com) or not rec_tot:
        return None
    cob = float(com.rec.sum()) / rec_tot
    pct = float((com.custo_unit * com.uni).sum()) / float(com.rec.sum())
    return dict(pct=pct, cobertura=cob, de=x["de"], ate=x["ate"], n=len(com), valido=cob >= COBERTURA_MIN_CUSTO)


def conta(ctx: Ctx, fat: float, vendas: float, canc: float, ads: float | None) -> dict:
    P = ctx.P
    v = dict(P.values)
    cp = None
    if v.get("custo_produto_pct") is None:  # sem % informado: o custo do mês sai da soma dos produtos, se ela cobre o faturamento
        cp = custo_produtos(ctx)
        if cp and cp["valido"]:
            v["custo_produto_pct"] = cp["pct"] * 100
    liq = fat - canc
    linhas = []
    # margem única só quando ela existe ou quando o modo foi escolhido; no padrão, a tela pede custo por custo
    direta = v.get("margem_modo") == "direta" and (v.get("margem_contrib") is not None or P.fonte.get("margem_modo") == "informado")
    if direta:
        mi = v.get("margem_contrib")
        m = mi / 100 if mi is not None else None
        linhas.append(dict(key="margem_contrib", label="Custos de venda e dos produtos", valor=liq * (1 - m) if m is not None else None, entrada=mi,
                           base=f"100% − margem informada de {m:.1%}".replace(".", ",") if m is not None else None,
                           fonte=P.fonte.get("margem_contrib"), obrigatorio=True))
        faltam = [] if m is not None else ["margem_contrib"]
    else:
        faltam = []
        for key, label, como, obrig in CUSTOS:
            e = v.get(key)
            valor = None if e is None else (liq * e / 100 if como == "pct" else vendas * e)
            if e is None and obrig:
                faltam.append(key)
            fonte = P.fonte.get(key)
            if key == "custo_produto_pct" and cp and cp["valido"] and P.values.get(key) is None:
                fonte = f"soma dos produtos ({B.pc(cp['cobertura'], 0)} do faturamento com custo)"
            linhas.append(dict(key=key, label=label, como=como, valor=valor, entrada=e, fonte=fonte, obrigatorio=obrig))
    custos = sum(x["valor"] for x in linhas if x["valor"] is not None)
    completo = not faltam
    mc = liq - custos
    fixos = v.get("custo_fixo_mes")
    rap = mc - ads if ads is not None else None
    rop = rap - fixos if rap is not None and fixos is not None else None
    out = dict(fat=fat, canc=canc, liq=liq, vendas=vendas, linhas=linhas, custos=custos, completo=completo, faltam=faltam, direta=direta,
               mc=mc, mc_pct=div(mc, liq), ads=ads, tacos=div(ads, fat) if ads is not None else None, rap=rap, rap_pct=div(rap, liq) if rap is not None else None,
               fixos=fixos, rop=rop, custo_venda=div(liq - mc, vendas) if completo else None,
               custo_produtos=cp)
    if completo and mc > 0:
        mp = mc / liq
        out["eq"] = dict(
            margem=mp, roas=1 / (mp * ctx.incr) if ctx.incr else None, tacos_max=mp, incr=ctx.incr,
            fat=((ads or 0) + (fixos or 0)) / mp, ads_consome=div(ads, mc) if ads is not None else None,
            seguranca=div(fat - ((ads or 0) + (fixos or 0)) / mp, fat),
        )
    elif not completo and "custo_produto_pct" in faltam and len(faltam) == 1:
        # sem custo do produto: até quanto ele pode ir sem dar prejuízo
        sobra = mc - (ads or 0) - (fixos or 0)
        out["custo_produto_max"] = div(sobra, liq)
    return out


def dados(ctx: Ctx, mes: str | None = None) -> dict | None:
    M = ctx.mes
    if M is None or not len(M):
        return None
    N = ctx.neg
    A = _ads_mes(ctx)
    meses = []
    for r in M.itertuples():
        canc = 0.0
        if N is not None and r.k in set(N.k):
            n = N[N.k == r.k].iloc[0]
            canc = float((n.canc_v or 0) + (n.dev_v or 0))
        a = A.get(r.k)
        c = conta(ctx, float(r.rec), float(r.vendas), canc, a["inv"] if a else None)
        meses.append(dict(k=r.k, mes=core.mes_label(r.k), uni=float(r.uni), ads_fonte=a["fonte"] if a else None,
                          rec_ads=a.get("rec_ads") if a else None, share_ads=a.get("share") if a else None, **c))
    ks = [m["k"] for m in meses]
    sel = mes if mes in ks else ks[-1]
    atual = next(m for m in meses if m["k"] == sel)
    i = ks.index(sel)
    ant = meses[i - 1] if i else None
    v = ctx.P.values
    return dict(mes=sel, meses=meses, atual=atual, anterior=ant, meta=v.get("meta_receita_mes"), modo=v.get("margem_modo"),
                incr=ctx.incr, opcoes=[dict(k=m["k"], mes=m["mes"]) for m in meses])


def build(ctx: Ctx) -> Any:
    x = dados(ctx, ctx.semana or None)
    if x is None:
        return dict(sections=[B.section("sem", "Sem dados da conta", None, [B.text("Envie o desempenho dos produtos por mês.", "warn")])], extra={})
    return dict(sections=[B.section("notas", "De onde vêm os números", None, [B.text(
        "Faturamento, vendas, cancelamentos e devoluções vêm dos relatórios do Mercado Livre. Ads vem do painel do Mercado Ads quando você "
        "informou o mês inteiro em Premissas › Conferência; senão, do relatório de campanhas, repartido pelos dias de cada semana. "
        "Comissão, impostos, frete, embalagem e custo dos produtos não aparecem em nenhum relatório: são as Premissas, editáveis nesta tela. "
        "Frete e embalagem são por venda (pedido), não por unidade.", "info")])], extra=dict(resultado=x))
