"""Produtos: funil de conversão por anúncio (visitas › compradores › vendas › unidades) e as oportunidades que ele aponta.

A conversão de cada anúncio é comparada com a da conta por intervalo de Wilson: só entra em “converte abaixo” ou “converte acima”
quando a diferença não cabe no acaso. Os potenciais em R$ usam o lado conservador do intervalo."""
from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .ctx import Ctx
from .stats import div, wilson

MIN_VIS = 30
FAIXAS = [0, 50, 150, 500, float("inf")]
FAIXA_NOMES = [("ate50", "até R$ 50"), ("50a150", "R$ 50 a 150"), ("150a500", "R$ 150 a 500"), ("500mais", "acima de R$ 500")]

SEG = {
    "estrela": ("Vende e tem visita", "Proteger: estoque, preço e posição", "ok"),
    "vitrine": ("Muita visita, pouca venda", "Corrigir a página: preço, frete, fotos, avaliações", "alto"),
    "joia": ("Converte bem, pouca visita", "Levar tráfego: Ads, título e categoria", "oportunidade"),
    "media": ("Sem diferença clara", "Manter e acompanhar", "ok"),
    "fraco": ("Pouca visita e pouca venda", "Revisar ou deixar de lado", "baixo"),
    "inativa": ("Inativa com venda recente", "Reativar: conferir estoque e preço", "alto"),
}


def dados(ctx: Ctx) -> dict | None:
    d = ctx.ds("publicacoes")
    if d is None:
        return None
    df = d.df
    g = df.groupby("id").agg(titulo=("titulo", "first"), status=("status", "first"), sku=("sku", lambda x: next((v for v in x if v), "")),
                             qual=("qual", "first"), exp=("exp", "first"), vis=("vis", "sum"), comp=("comp", "sum"), vendas=("vendas", "sum"),
                             uni=("uni", "sum"), rec=("rec", "sum"), ruins=("ruins", "sum"), boas=("boas", "sum")).reset_index()
    g["marca"] = g.titulo.map(core.brand_of)
    tot = dict(vis=float(g.vis.sum()), comp=float(g.comp.sum()), vendas=float(g.vendas.sum()), uni=float(g.uni.sum()), rec=float(g.rec.sum()))
    tot.update(conv=div(tot["vendas"], tot["vis"]), conv_comp=div(tot["comp"], tot["vis"]), ticket=div(tot["rec"], tot["vendas"]),
               uni_por_venda=div(tot["uni"], tot["vendas"]))
    # preço por unidade: do período; sem venda no período, do histórico do ano. A conversão de referência é a da faixa de preço,
    # porque item barato converte mais que item caro e comparar os dois aponta oportunidade que não existe.
    preco = (g.rec / g.uni.where(g.uni > 0))
    h = ctx.ds("publicacoes_hist")
    if h is not None:
        hh = h.df.groupby("id").agg(rec=("rec", "sum"), uni=("uni", "sum"))
        ph = (hh.rec / hh.uni.where(hh.uni > 0))
        preco = preco.fillna(g.id.map(ph))
    g["preco"] = preco
    g["faixa"] = pd.cut(g.preco, FAIXAS, labels=[f[0] for f in FAIXA_NOMES], right=False).astype(object).where(g.preco.notna(), None)
    base = g[g.vis >= MIN_VIS]
    ref_conta = div(base.vendas.sum(), base.vis.sum()) or 0.0
    faixas = []
    for k, nome in FAIXA_NOMES:
        b = base[base.faixa == k]
        faixas.append(dict(faixa=k, nome=nome, n=int(len(b)), vis=float(b.vis.sum()), vendas=float(b.vendas.sum()),
                           conv=div(b.vendas.sum(), b.vis.sum()) if len(b) >= 5 else None, vis_ref=float(b.vis.median()) if len(b) >= 5 else None))
    F = {f["faixa"]: f for f in faixas}
    ref = ref_conta
    vis_ref = float(base.vis.median()) if len(base) else 0.0
    ticket_conta = tot["ticket"] or 0.0

    rows = []
    for r in g.itertuples():
        lo, hi = wilson(min(r.vendas, r.vis), r.vis) if r.vis > 0 else (0.0, 0.0)  # vendas podem passar das visitas únicas (recompra)
        conv = div(r.vendas, r.vis)
        fx = F.get(r.faixa) if r.faixa else None
        rf = fx["conv"] if fx and fx["conv"] is not None else None
        vr = fx["vis_ref"] if fx and fx["vis_ref"] is not None else vis_ref
        ticket = div(r.rec, r.vendas) or (r.preco * (tot["uni_por_venda"] or 1) if r.preco == r.preco and r.preco else None)
        seg, pot = None, 0.0
        if r.status == "Inativa" and r.vendas > 0:
            seg, pot = "inativa", float(r.rec)
        elif r.vis >= MIN_VIS:
            if rf is None:
                seg = "media"  # sem preço conhecido ou faixa com poucos anúncios: sem referência justa
            elif r.vis >= vr and hi < rf:
                seg, pot = "vitrine", r.vis * (rf - hi) * (ticket or 0)
            elif r.vis < vr and lo > rf:
                seg, pot = "joia", r.vis * lo * (ticket or 0)  # se as visitas dobrarem, convertendo no limite de baixo
            elif r.vis >= vr:
                seg = "estrela" if (conv or 0) >= rf else "media"
            else:
                seg = "fraco" if hi < rf else "media"
        if seg is None:
            continue
        flags = []
        if r.exp == "Ruim":
            flags.append("experiência de compra ruim")
        if r.qual == "Básica":
            flags.append("qualidade do anúncio básica")
        tot_op = r.ruins + r.boas
        if tot_op >= 5 and r.ruins / tot_op > 0.2:
            flags.append(f"{r.ruins / tot_op:.0%} de opiniões ruins".replace(".", ","))
        nome, acao, nivel = SEG[seg]
        rows.append(dict(id=r.id, titulo=r.titulo, marca=r.marca, status=r.status, vis=float(r.vis), comp=float(r.comp), vendas=float(r.vendas),
                         uni=float(r.uni), rec=float(r.rec), conv=conv, lo=lo, hi=hi, ticket=ticket, seg=seg, seg_nome=nome, acao=acao, nivel=nivel,
                         preco=float(r.preco) if r.preco == r.preco and r.preco else None, faixa=r.faixa, ref=rf, vis_ref=vr,
                         potencial=float(max(0.0, pot)), qual=r.qual, exp=r.exp, flags=flags, share_rec=div(r.rec, tot["rec"])))
    rows.sort(key=lambda x: -x["vis"])
    segs = []
    for k, (nome, acao, nivel) in SEG.items():
        s = [x for x in rows if x["seg"] == k]
        segs.append(dict(seg=k, nome=nome, acao=acao, nivel=nivel, n=len(s), vis=sum(x["vis"] for x in s), rec=sum(x["rec"] for x in s),
                         potencial=sum(x["potencial"] for x in s), share_vis=div(sum(x["vis"] for x in s), tot["vis"])))
    # concentração: quantos anúncios fazem 50% e 80% da receita
    rs = np.sort(g.rec.values)[::-1]
    cum = np.cumsum(rs) / rs.sum() if rs.sum() else rs
    conc = dict(n50=int(np.searchsorted(cum, 0.5) + 1), n80=int(np.searchsorted(cum, 0.8) + 1), top10=float(cum[min(9, len(cum) - 1)]) if len(cum) else None,
                com_venda=int((g.vendas > 0).sum()), total=int(len(g)), sem_visita=int((g.vis == 0).sum()))
    marcas = []
    for m, gg in g.groupby("marca"):
        marcas.append(dict(marca=m, n=int(len(gg)), vis=float(gg.vis.sum()), vendas=float(gg.vendas.sum()), rec=float(gg.rec.sum()),
                           conv=div(gg.vendas.sum(), gg.vis.sum()), share_rec=div(gg.rec.sum(), tot["rec"])))
    marcas.sort(key=lambda x: -x["rec"])
    oport = sorted([x for x in rows if x["potencial"] > 0], key=lambda x: -x["potencial"])[:25]
    return dict(de=d.meta.get("de"), ate=d.meta.get("ate"), tot=tot, ref=ref, vis_ref=vis_ref, faixas=faixas, min_vis=MIN_VIS, poucos=int(((g.vis > 0) & (g.vis < MIN_VIS)).sum()),
                anuncios=[x for x in rows if x["seg"] != "inativa" or x["vis"] >= 1][:600], segmentos=segs, oportunidades=oport, conc=conc, marcas=marcas)


def build(ctx: Ctx) -> Any:
    x = dados(ctx)
    if x is None:
        return dict(sections=[B.section("sem", "Sem relatório de anúncios", None, [B.text("Envie o desempenho das publicações (Métricas › Anúncios).", "warn")])], extra={})
    return dict(sections=[B.section("notas", "Como ler", None, [B.text(
        f"Período do relatório de anúncios: {core.fmt_date(x['de'])} a {core.fmt_date(x['ate'])}. Visitas são visitas únicas de cada anúncio; somadas, "
        "a mesma pessoa pode contar em mais de um anúncio. Um anúncio só é classificado com pelo menos "
        f"{MIN_VIS} visitas, e “converte abaixo/acima” só quando o intervalo de confiança de 95% não inclui a conversão de referência, "
        "que é a da faixa de preço do anúncio (item barato converte mais que item caro). Sem preço conhecido, o anúncio fica sem classificação. "
        "O potencial em R$ é por mês e conservador: usa o limite do intervalo mais desfavorável; para quem converte bem, supõe o dobro de visitas. "
        "Anúncio inativo com venda no período aparece pela receita que deixou de entrar.", "info")])], extra=dict(prod_dados=x))
