"""Campanhas: funil de Ads e da conta, matriz de decisão e o detalhe campanha › espaço de publicidade.

O relatório de campanhas do Mercado Ads vem por semana, campanha e espaço de publicidade (página › posição), sem o anúncio.
Os grupos seguem o nome das campanhas: marca (Toyng, Opeco…) e curva entre colchetes ([A], [B], [B-C]); campanhas sem marca
no nome (Em Alta, 11.11, Liquida…) formam o grupo de sazonais e temáticas."""
from __future__ import annotations

import re
from typing import Any

import pandas as pd

from . import blocks as B
from . import core
from .ctx import Ctx
from .stats import div

ACAO = {
    "Abaixo do equilíbrio": ("Cortar ou subir objetivo", "alto"),
    "Limitada por orçamento": ("Aumentar orçamento", "oportunidade"),
    "Espaço para escalar": ("Baixar ROAS objetivo", "oportunidade"),
    "Travada": ("Melhorar anúncios", "medio"),
    "Clica e não compra": ("Revisar página", "medio"),
    "CTR baixo": ("Revisar foto e título", "medio"),
    "Pedido atípico": ("ROAS não confiável", "medio"),
    "Gasto irrelevante": ("Sem base", "baixo"),
    "Sem entrega": ("Sem entrega", "baixo"),
    "Sem alerta": ("Manter", "ok"),
}
ORDEM = {"alto": 0, "oportunidade": 1, "medio": 2, "ok": 3, "baixo": 4}
PAGINA = {"Página de producto": "Página de produto", "Fuera de Mercadolibre": "Fora do Mercado Livre"}
ESPACO = {"Desplazamiento vertical": "Rolagem vertical", "Primeros resultados": "Primeiros resultados", "Resto de resultados": "Demais resultados"}


def _curva(nome: str) -> str | None:
    m = re.search(r"\[([^\]]+)\]", nome)
    return m.group(1).strip() if m else None


def _grupo(nome: str) -> str:
    b = core.brand_of(nome)
    return b if b != "Sem marca" else "Sazonais e temáticas"


def _m(o: dict) -> dict:
    keys = ("imp", "cli", "vendas", "inv", "rec", "ctr", "cvr", "cpc", "roas", "acos", "ticket")
    return {k: o.get(k) for k in keys}


def _janelas(sem: list[str], de: str | None, ate: str | None) -> tuple[list[str], list[str]]:
    if de or ate:
        sel = [w for w in sem if (not de or w >= de) and (not ate or w <= ate)] or sem[-4:]
    else:
        sel = sem[-4:]
    i = sem.index(sel[0])
    prev = sem[max(0, i - len(sel)):i]
    return sel, prev


def _aporte_mensal(ctx: Ctx, df: pd.DataFrame | None = None) -> list[dict]:
    """Receita atribuída a Ads × receita da conta, mês a mês, pela regra única de ads_base (mesmos dias no gasto e no faturamento).
    Entram os meses com Ads em pelo menos 80% dos dias; abaixo de 100%, o faturamento é só dos dias cobertos."""
    from . import ads_base as AB

    M = ctx.mes
    if M is None or not len(M):
        return []
    out = []
    for k in M.k:
        r = AB.ml_mes(ctx, k)
        if r["status"] not in ("ok", "parcial") or r["cob_n"] < 0.8 * r["n"] or not r["fat"]:
            continue
        rec_conta, rec_ads, inv = float(r["fat"]), float(r["rec_ads"] or 0.0), float(r["gasto"] or 0.0)
        out.append(dict(k=k, mes=core.mes_label(k), rec_conta=rec_conta, rec_ads=min(rec_ads, rec_conta), rec_org=max(0.0, rec_conta - rec_ads),
                        share=div(rec_ads, rec_conta), inv=inv, tacos=r["tacos"], dias=r["cob_n"], dias_mes=r["n"], aprox=bool(r["repartido"]),
                        fonte=r["fonte_gasto"]))
    return out


def _funil_conta(ctx: Ctx) -> dict | None:
    M = ctx.mes
    if M is None or len(M) < 2:
        return None
    rows = []
    for r in M.itertuples():
        rows.append(dict(k=r.k, mes=core.mes_label(r.k), vis=float(r.vis), int_uni=float(r.int_uni), vendas=float(r.vendas), comp=float(r.comp),
                         uni=float(r.uni), rec=float(r.rec), conv=div(r.vendas, r.vis), razao_int=div(r.int_uni, r.vendas)))
    # a intenção de compra deveria ser maior que as vendas (todo “Comprar agora” conta); quando fica menor, a medição mudou
    quebra = next((x["k"] for x in rows if x["razao_int"] is not None and x["razao_int"] < 1.5
                   and all((y["razao_int"] or 0) >= 1.5 for y in rows if y["k"] < x["k"])), None)
    return dict(meses=rows, intencao_quebra=quebra, intencao_quebra_label=core.mes_label(quebra) if quebra else None)


def dados(ctx: Ctx) -> dict | None:
    d = ctx.ds("campanhas")
    if d is None:
        return None
    df = d.df
    sem = core.semanas(df)
    sel, prev = _janelas(sem, ctx.de, ctx.ate)
    mg, mm = ctx.margem * ctx.incr, ctx.margem_ads_marca()
    now = core.campanhas(df, sel[0], sel[-1], mg, mm)
    ant = core.campanhas(df, prev[0], prev[-1], mg, mm) if prev else None
    ate_fim = df[df.de == sel[-1]].ate.max()
    janela = dict(de=sel[0], ate=ate_fim, semanas=len(sel), prev_de=prev[0] if prev else None,
                  prev_ate=df[df.de == prev[-1]].ate.max() if prev else None, prev_semanas=len(prev),
                  opcoes=[dict(n=n, de=sem[-n], ate=sem[-1]) for n in (4, 8, 12) if n <= len(sem)] + [dict(n=len(sem), de=sem[0], ate=sem[-1], tudo=True)])

    tot_now, tot_ant = now["tot"], (ant["tot"] if ant else None)
    funil = dict(atual=dict(_m(tot_now), roas_limpo=tot_now["roas_limpo"], rec_atip=tot_now["rec_atip"]),
                 anterior=dict(_m(tot_ant), roas_limpo=tot_ant["roas_limpo"]) if tot_ant else None)

    # séries semanais (todas as semanas) por campanha
    serie_all = df.groupby(["camp", "de"]).agg(inv=("inv", "sum"), rec=("rec", "sum"), vendas=("vendas", "sum")).reset_index()
    serie = {c: [dict(de=r.de, inv=float(r.inv), roas=div(r.rec, r.inv) if r.inv >= 5 else None) for r in g.itertuples()] for c, g in serie_all.groupby("camp")}
    semanas_conta = []
    for w in sem:
        g = df[df.de == w]
        semanas_conta.append(dict(de=w, ate=g.ate.max(), inv=float(g.inv.sum()), rec=float(g.rec.sum()), vendas=float(g.vendas.sum()),
                                  roas=div(g.rec.sum(), g.inv.sum()), janela=w in sel))

    dw = df[df.de.isin(sel)]
    esp_c = {}
    for (c, pg, es), g in dw.groupby(["camp", "pagina", "espaco"]):
        o = core._agg(g)
        esp_c.setdefault(c, []).append(dict(_m(o), pagina=PAGINA.get(pg, pg), espaco=ESPACO.get(es, es)))
    C = now["C"]
    Ca = ant["C"].set_index("camp") if ant is not None else None
    camps = []
    for r in C.to_dict("records"):
        diag = r["diag"]
        top = sorted(diag, key=lambda x: ORDEM.get(ACAO.get(x["s"], ("", "medio"))[1], 9))[0]
        acao, nivel = ACAO.get(top["s"], (top["s"], top["nivel"]))
        if str(r["status"]).lower().startswith("paus"):
            acao, nivel = "Pausada", "baixo"
        p = Ca.loc[r["camp"]].to_dict() if Ca is not None and r["camp"] in Ca.index else None
        camps.append(dict(
            camp=r["camp"], grupo=_grupo(r["camp"]), curva=_curva(r["camp"]), status=r["status"], obj=r["obj"], orc=r["orc"], uso_orc=r["uso_orc"],
            **_m(r), roas_limpo=r["roas_limpo"], rec_atip=r["rec_atip"], be=r["be"] or None, margem_gerada=r["margem_gerada"],
            share_inv=r["share_inv"], share_rec=r["share_rec"], acao=acao, nivel=nivel, diag=[dict(s=x["s"], t=x["t"], nivel=x["nivel"]) for x in diag],
            anterior=dict(inv=p["inv"], rec=p["rec"], vendas=p["vendas"], roas_limpo=p["roas_limpo"], ctr=p["ctr"], cvr=p["cvr"]) if p else None,
            serie=serie.get(r["camp"], []), espacos=sorted(esp_c.get(r["camp"], []), key=lambda x: -x["inv"]),
        ))
    grupos = []
    for gname in sorted({c["grupo"] for c in camps}, key=lambda g: -sum(c["inv"] for c in camps if c["grupo"] == g)):
        cs = [c for c in camps if c["grupo"] == gname]
        inv, rec = sum(c["inv"] for c in cs), sum(c["rec"] for c in cs)
        recl = sum(c["rec"] - c["rec_atip"] for c in cs)
        pi = sum((c["anterior"] or {}).get("inv", 0) or 0 for c in cs)
        pr = sum((c["anterior"] or {}).get("rec", 0) or 0 for c in cs)
        grupos.append(dict(grupo=gname, n=len(cs), inv=inv, rec=rec, vendas=sum(c["vendas"] for c in cs), roas=div(rec, inv), roas_limpo=div(recl, inv),
                           share_inv=div(inv, tot_now["inv"]), anterior=dict(inv=pi, rec=pr, roas=div(pr, pi)) if pi else None))

    esp = []
    for (pg, es), g in dw.groupby(["pagina", "espaco"]):
        o = core._agg(g)
        esp.append(dict(_m(o), pagina=PAGINA.get(pg, pg), espaco=ESPACO.get(es, es), share_inv=div(o["inv"], tot_now["inv"]),
                        share_rec=div(o["rec"], tot_now["rec"]), share_imp=div(o["imp"], tot_now["imp"]), share_cli=div(o["cli"], tot_now["cli"])))
    esp.sort(key=lambda x: -x["inv"])

    from .tab_cruzamento import conferencia_painel

    try:
        cp = conferencia_painel(ctx)
    except Exception:
        cp = None
    ativos = [c for c in camps if c["inv"] >= 20]
    ref_x = float(pd.Series([c["inv"] for c in ativos]).median()) if ativos else 0.0
    return dict(janela=janela, funil=funil, be=now.get("be") or (1 / mg if mg else None), conta=_funil_conta(ctx), aporte=_aporte_mensal(ctx, df),
                campanhas=camps, grupos=grupos, espacos=esp, semanas=semanas_conta, painel=cp, ref_inv=ref_x,
                ref_roas=(1 / mg) if mg else tot_now["roas_limpo"], ref_tipo="equilíbrio" if mg else "média da conta", incr=ctx.incr,
                aporte_premissa=ctx.P.values.get("ads_aporte_pct"), alertas=now.get("alertas", []))


def build(ctx: Ctx) -> Any:
    x = dados(ctx)
    if x is None:
        return dict(sections=[B.section("sem", "Sem relatório de campanhas", None, [B.text(
            "Envie o relatório de campanhas por espaço de publicidade do Mercado Ads (Relatórios › Campanhas).", "warn")])], extra={})
    notas = [
        "O relatório de campanhas do Mercado Ads desce até o espaço de publicidade (página e posição), mas não traz o anúncio. "
        "Os grupos vêm do nome das campanhas: marca e curva entre colchetes.",
        "ROAS “limpo” tira pedidos atípicos (ticket muito acima do normal). As vendas por publicidade somam diretas e indiretas "
        "(compra de outro anúncio seu até 15 dias depois do clique), por isso o ROAS atribuído é otimista.",
    ]
    if x["conta"] and x["conta"]["intencao_quebra"]:
        notas.append(f"A “intenção de compra” do relatório da conta ficou menor que as vendas a partir de {x['conta']['intencao_quebra_label']}: "
                     "pela definição do Mercado Livre ela deveria ser maior. A medição mudou; por isso ela fica fora do funil.")
    if x["painel"] and x["painel"].get("gap_inv") is not None and abs(x["painel"]["gap_inv"]) > 0.05:
        notas.append(f"O relatório tem {abs(x['painel']['gap_inv']) * 100:.0f}% {'menos' if x['painel']['gap_inv'] < 0 else 'mais'} investimento que o painel. "
                     "O painel avisa que inclui campanhas excluídas; o relatório provavelmente não, e é isso que falta.")
    return dict(sections=[B.section("notas", "Como ler", None, [B.text(" ".join(notas), "info")])], extra=dict(camp_dados=x))
