"""Texto e sentimento: títulos dos anúncios e contagem de opiniões.

Os relatórios não trazem o texto das avaliações nem de atendimentos; só a quantidade de opiniões boas e ruins por anúncio.
Por isso o sentimento é medido por contagem, e a análise de texto recai sobre os títulos."""
from __future__ import annotations

import re

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .parsers import key as norm
from .stats import div, holm, two_prop, wilson

STOP = set("de da do das dos para com e a o as os em um uma por kit un pcs pç pc cm mm ml l g kg x y ou no na nos nas ao se que 1 2 3 4 5 6 7 8 9 10 12 20 30".split())


def tokens(t: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", norm(t)) if w not in STOP and len(w) > 2]


def termos(L: pd.DataFrame) -> list[dict]:
    from collections import defaultdict

    docs = [set(tokens(t)) for t in L.titulo]
    idx = defaultdict(list)
    for i, d in enumerate(docs):
        for w in d:
            idx[w].append(i)
    vis, ven = L.vis.to_numpy(), L.vendas.to_numpy()
    V, S = vis.sum(), ven.sum()
    out = []
    for w, ii in idx.items():
        if len(ii) < 25:
            continue
        v1, s1 = vis[ii].sum(), ven[ii].sum()
        v0, s0 = V - v1, S - s1
        if v1 < 3000 or v0 < 3000:
            continue
        r = two_prop(s1, v1, s0, v0)
        out.append(dict(termo=w, n=len(ii), vis=float(v1), vendas=float(s1), conv=div(s1, v1), conv_sem=div(s0, v0), lift=div(div(s1, v1), div(s0, v0)), p=r["p"]))
    if out:
        q = holm([o["p"] for o in out])
        for o, qq in zip(out, q):
            o["q"] = qq
            o["sinal"] = "acima" if qq < 0.05 and o["lift"] > 1 else "abaixo" if qq < 0.05 else "sem diferença clara"
    return out


def build(ctx: Ctx) -> dict:
    S = []
    if ctx.lst is None:
        return dict(sections=[B.section("vazio", "Sem dados", None, [B.text("Envie o relatório de desempenho das publicações pelo botão acima.", "warn")])])
    L = ctx.lst["L"].copy()
    L["marca"] = L.titulo.map(core.brand_of)
    T = termos(L)
    bl = [B.text("Análise dos títulos dos anúncios. Para cada palavra, compara a conversão dos anúncios que a contêm com a dos que não a contêm. "
                 "É associação, não causa: a palavra pode marcar um tipo de produto (por exemplo, uma categoria que converte mais), não ser a razão da venda. "
                 "Valores-p com correção de Holm entre todas as palavras testadas.", "info")]
    if T:
        d = pd.DataFrame(T)
        sig = d[d.q < 0.05]
        bl.append(B.kpis([kpi("Palavras testadas", len(d), "int"), kpi("Com conversão acima", int(((d.q < 0.05) & (d.lift > 1)).sum()), "int"), kpi("Com conversão abaixo", int(((d.q < 0.05) & (d.lift < 1)).sum()), "int")]))
        cols = [col("termo", "Palavra"), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"), col("conv", "Conversão com a palavra", "pct2"), col("conv_sem", "Sem a palavra", "pct2"),
                col("lift", "Razão", "num2"), col("q", "p ajustado", "p"), col("sinal", "Leitura", "tag")]
        bl.append(B.table("Palavras mais associadas à conversão", cols, d.sort_values("q").to_dict("records"), page_size=15,
                          note="Razão = conversão com a palavra ÷ conversão sem ela. Só entram palavras em 25 anúncios ou mais e com 3.000 visitas de cada lado."))
        bl.append(B.table("Palavras mais frequentes", [col("termo", "Palavra"), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"), col("vendas", "Vendas", "int"), col("conv", "Conversão", "pct2")],
                          d.sort_values("n", ascending=False).to_dict("records"), page_size=15))
    else:
        bl.append(B.text("Nenhuma palavra com volume suficiente para o teste.", "warn"))
    L["palavras"] = L.titulo.map(lambda t: len(tokens(t)))
    L["chars"] = L.titulo.str.len()
    g = L[L.vis >= 30].copy()
    g["faixa"] = pd.cut(g.chars, [0, 50, 70, 90, 110, 1000], labels=["até 50", "51 a 70", "71 a 90", "91 a 110", "mais de 110"])
    tg = g.groupby("faixa", observed=True).agg(n=("id", "size"), vis=("vis", "sum"), vendas=("vendas", "sum")).reset_index()
    tg["conv"] = tg.vendas / tg.vis
    tg["lo"], tg["hi"] = zip(*[wilson(a, b) for a, b in zip(tg.vendas, tg.vis)])
    tg["faixa"] = tg.faixa.astype(str)
    bl.append(B.table("Conversão por tamanho do título (anúncios com 30 visitas ou mais)", [col("faixa", "Caracteres"), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"), col("conv", "Conversão", "pct2"),
                                                                                            col("lo", "IC 95% inf.", "pct2"), col("hi", "IC 95% sup.", "pct2")], tg.to_dict("records"), page_size=6,
                      note="Faixas com IC sobreposto não se distinguem."))
    S.append(B.section("titulos", "Títulos dos anúncios", None, bl))

    tot_b, tot_r = float(L.boas.sum()), float(L.ruins.sum())
    sb = [B.text("O relatório só informa quantas opiniões positivas e negativas cada anúncio recebeu, sem o texto. "
                 "Não é possível classificar comentários nem medir temas (prazo, embalagem, defeito). Para isso, é preciso exportar as avaliações do Mercado Livre, que não estão nestes arquivos.", "warn")]
    if tot_b + tot_r > 0:
        lo, hi = wilson(tot_b, tot_b + tot_r)
        sb.append(B.kpis([kpi("Opiniões", tot_b + tot_r, "int"), kpi("Positivas", tot_b / (tot_b + tot_r), "pct", f"IC 95%: {B.pc(lo, 1)} a {B.pc(hi, 1)}"),
                          kpi("Anúncios com opinião", int((L.op > 0).sum()), "int", f"{B.pc((L.op > 0).mean(), 1)} do total"), kpi("Anúncios com opinião negativa", int((L.ruins > 0).sum()), "int")]))

        def grp(by, nome):
            t = L.groupby(by, observed=True).agg(n=("id", "size"), boas=("boas", "sum"), ruins=("ruins", "sum"), vis=("vis", "sum"), vendas=("vendas", "sum")).reset_index()
            t["op"] = t.boas + t.ruins
            t = t[t.op > 0].copy()
            t["pos"] = t.boas / t.op
            t["lo"], t["hi"] = zip(*[wilson(a, b) for a, b in zip(t.boas, t.op)])
            t["conv"] = t.vendas / t.vis.where(t.vis > 0)
            t[by] = t[by].astype(str)
            return B.table(f"Opiniões por {nome}", [col(by, nome.capitalize()), col("n", "Anúncios", "int"), col("op", "Opiniões", "int"), col("pos", "% positivas", "pct"), col("lo", "IC 95% inf.", "pct"),
                                                    col("hi", "IC 95% sup.", "pct"), col("conv", "Conversão", "pct2")], t.sort_values("op", ascending=False).to_dict("records"), page_size=8)

        sb += [grp("marca", "marca"), grp("exp", "experiência de compra"), grp("qual", "qualidade do anúncio")]
        c1, c0 = L[L.op > 0], L[L.op == 0]
        if c1.vis.sum() and c0.vis.sum():
            r = two_prop(c1.vendas.sum(), c1.vis.sum(), c0.vendas.sum(), c0.vis.sum())
            sb.append(B.text(f"Anúncios com opiniões convertem {B.pc(r['p1'], 2)} contra {B.pc(r['p2'], 2)} dos sem opiniões (p {B.n(r['p'], 4)}). "
                             "Não conclua que opiniões causam vendas: anúncios que vendem mais acumulam mais opiniões.", "info"))
    S.append(B.section("sentimento", "Sentimento por contagem de opiniões", None, sb))
    return dict(sections=S)
