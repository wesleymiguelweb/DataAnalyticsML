"""Exploratória (padrões e hipóteses) e confirmatória (testes formais com correção)."""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats as st

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div, holm, mann_kendall, two_prop
from .tab_diagnostica import spearman_matrix


def _hist(values, bins, title, note=None):
    c, e = np.histogram(values, bins=bins)
    data = [dict(x=f"{10 ** e[i]:,.0f}".replace(",", ".") if title.startswith("Visitas") or title.startswith("Ticket") else f"{e[i]:.1%}", n=int(c[i])) for i in range(len(c))]
    return B.chart(title, "bar", data, "x", [dict(key="n", label="Anúncios", fmt="int")], note=note)


def exploratoria(ctx: Ctx) -> list[dict]:
    S = []
    if ctx.lst is not None:
        L = ctx.lst["L"]
        v = L[L.vis >= 30]
        bl = [B.text(f"Exploração dos {len(v)} anúncios com 30 visitas ou mais. Serve para levantar hipóteses; os testes formais estão na aba seguinte.", "info")]
        bl.append(_hist(np.log10(L[L.vis >= 1].vis), 12, "Visitas por anúncio (início de cada faixa, escala logarítmica)", "A maior parte dos anúncios recebe poucas visitas; poucos concentram o tráfego."))
        s = L[L.vendas > 0]
        if len(s) > 10:
            bl.append(_hist(np.log10(s.ticket), 12, "Ticket dos anúncios que venderam (início de cada faixa, escala logarítmica)"))
        labs, mat = spearman_matrix(v.assign(conv100=v.conv, lticket=v.ticket.where(v.vendas > 0, np.nan).fillna(v.ticket.median())),
                                    {"vis": "Visitas", "vendas": "Vendas", "rec": "Receita", "conv": "Conversão", "op": "Opiniões", "ruins": "Opiniões ruins", "n_var": "Variações"})
        bl.append(B.heatmap("Correlação de Spearman entre variáveis dos anúncios", labs, labs, mat, fmt="num2", diverging=True,
                            note="Spearman usa postos, então resiste a valores extremos. Receita e vendas correlacionam com visitas quase por definição; procure o que foge disso."))
        mis = []
        for c, nome in [("qual", "Qualidade do anúncio"), ("exp", "Experiência de compra")]:
            n_sem = int((L[c] == "Sem calcular").sum())
            mis.append(dict(campo=nome, sem=n_sem, share=n_sem / len(L), receita=float(L[L[c] == "Sem calcular"].rec.sum()), rec_share=div(L[L[c] == "Sem calcular"].rec.sum(), L.rec.sum())))
        bl.append(B.table("Dados faltantes (“Sem calcular”)", [col("campo", "Campo"), col("sem", "Anúncios", "int"), col("share", "% dos anúncios", "pct"), col("receita", "Receita", "brl"), col("rec_share", "% da receita", "pct")],
                          mis, note="O Mercado Livre não calcula esses indicadores para anúncios de pouco movimento. Comparações entre grupos precisam lembrar disso.", page_size=4))
        S.append(B.section("ex_lst", "Anúncios", None, bl))
    if ctx.ca is not None:
        C = ctx.ca["C"]
        c = C[C.inv >= 20]
        bl = []
        if len(c) >= 6:
            labs, mat = spearman_matrix(c, {"inv": "Investimento", "roas_limpo": "ROAS limpo", "obj": "ROAS objetivo", "uso_orc": "Uso do orçamento", "ctr": "CTR", "cvr": "Conv. do clique", "cpc": "CPC"})
            bl += [B.heatmap(f"Correlação entre métricas das campanhas, n = {len(c)}", labs, labs, mat, fmt="num2", diverging=True,
                             note="Poucas campanhas: correlações moderadas (até |0,5|) podem ser acaso."),
                   B.chart("ROAS objetivo × ROAS entregue (sem pedido atípico)", "scatter", [dict(x=r.obj, y=r.roas_limpo, label=r.camp) for r in c.itertuples()], "x",
                           [dict(key="y", label="ROAS entregue", fmt="x")], xfmt="x", yfmt="x", note="Pontos abaixo da diagonal entregam menos do que o objetivo.", colorKey=None)]
        S.append(B.section("ex_camp", "Campanhas", None, bl or [B.text("Campanhas com gasto insuficientes.", "warn")]))
    if ctx.mes is not None and len(ctx.mes) >= 6:
        M = ctx.mes
        labs, mat = spearman_matrix(M, {"vis": "Visitas", "conv": "Conversão", "ticket": "Ticket", "rec": "Vendas brutas", "int_conv": "Intenção"})
        S.append(B.section("ex_conta", "Conta, mês a mês", None, [B.heatmap(f"Correlação entre indicadores mensais, n = {len(M)}", labs, labs, mat, fmt="num2", diverging=True)]))
    return S


def confirmatoria(ctx: Ctx) -> list[dict]:
    T = []  # cada teste: dict(id, h1, teste, stat, p, efeito, ic, leitura)

    def prop(id_, h1, s1, n1, s2, n2, rot1, rot2):
        r = two_prop(s1, n1, s2, n2)
        T.append(dict(id=id_, h1=h1, teste=r["method"], stat=r["stat"], p=r["p"],
                      efeito=f"{rot1} {B.pc(r['p1'], 2)} × {rot2} {B.pc(r['p2'], 2)} (diferença {B.n(r['diff'] * 100, 2)} p.p.)", ic=f"{B.n(r['ci'][0] * 100, 2)} a {B.n(r['ci'][1] * 100, 2)} p.p."))

    if ctx.lst is not None:
        L = ctx.lst["L"]
        a, b = L[L.exp == "Ruim"], L[L.exp == "Boa"]
        if a.vis.sum() and b.vis.sum():
            prop("T1", "Anúncios com experiência de compra ruim convertem menos que os de experiência boa", a.vendas.sum(), a.vis.sum(), b.vendas.sum(), b.vis.sum(), "ruim", "boa")
        a, b = L[L.qual == "Básica"], L[L.qual == "Sem calcular"]
        if a.vis.sum() and b.vis.sum():
            prop("T2", "A conversão difere entre qualidade “Básica” e “Sem calcular”", a.vendas.sum(), a.vis.sum(), b.vendas.sum(), b.vis.sum(), "básica", "sem calcular")
        c1, c0 = L[L.op >= 1], L[L.op == 0]
        if c1.vis.sum() and c0.vis.sum():
            prop("T3", "Anúncios com opiniões convertem mais que anúncios sem opiniões", c1.vendas.sum(), c1.vis.sum(), c0.vendas.sum(), c0.vis.sum(), "com opiniões", "sem opiniões")
    if ctx.ca is not None:
        rows = ctx.ca["rows"]
        Cx = ctx.ca["C"]
        Cx = Cx[Cx.inv >= 20]
        if len(Cx) >= 6 and Cx.obj.nunique() > 1:
            med = float(Cx.obj.median())
            alto = set(Cx[Cx.obj > med].camp)
            baixo = set(Cx[Cx.obj <= med].camp)
            a, b = rows[rows.camp.isin(alto)], rows[rows.camp.isin(baixo)]
            if a.cli.sum() > 50 and b.cli.sum() > 50:
                prop("T4", f"A conversão do clique difere entre campanhas com ROAS objetivo acima da mediana ({B.xx(med)}) e as demais", a.vendas.sum(), a.cli.sum(), b.vendas.sum(), b.cli.sum(), "objetivo alto", "objetivo baixo")
        C = ctx.ca["C"]
        c = C[C.inv >= 20]
        if len(c) >= 8 and c.obj.nunique() > 2:
            rho, p = st.spearmanr(c.obj, c.uso_orc)
            T.append(dict(id="T5", h1="Campanhas com ROAS objetivo maior usam menos do orçamento", teste="Spearman", stat=float(rho), p=float(p), efeito=f"ρ = {B.n(rho, 2)} (n = {len(c)})", ic="—"))
    if ctx.mes is not None and len(ctx.mes) >= 6:
        M = ctx.mes
        for id_, c_, nome in [("T6", "conv", "conversão"), ("T7", "vis", "visitas únicas")]:
            r = mann_kendall(M[c_])
            T.append(dict(id=id_, h1=f"Há tendência monotônica de {nome} ao longo dos meses", teste="Kendall (tendência)", stat=r["tau"], p=r["p"],
                          efeito=f"τ = {B.n(r['tau'], 2)}; inclinação de Theil–Sen {B.n(r['slope'], 4 if c_ == 'conv' else 0)} por mês", ic="—"))
        h = len(M) // 2
        u = st.mannwhitneyu(M.conv.iloc[:h], M.conv.iloc[h:], alternative="two-sided")
        T.append(dict(id="T8", h1="A conversão da primeira metade dos meses difere da segunda metade", teste="Mann-Whitney", stat=float(u.statistic), p=float(u.pvalue),
                      efeito=f"mediana {B.pc(float(M.conv.iloc[:h].median()), 2)} × {B.pc(float(M.conv.iloc[h:].median()), 2)} ({h} × {len(M) - h} meses)", ic="—"))
    if not T:
        return [B.text("Sem dados suficientes para testar hipóteses.", "warn")]
    adj = holm([t["p"] for t in T])
    rows = []
    for t, q in zip(T, adj):
        rows.append(dict(id=t["id"], h1=t["h1"], teste=t["teste"], efeito=t["efeito"], ic=t["ic"], p=t["p"], q=q, dec="Rejeita H0" if q < 0.05 else "Não rejeita H0"))
    bl = [B.text("Cada linha testa uma hipótese definida antes de olhar o resultado. H0 é “não há diferença/tendência”. Os valores-p foram corrigidos por Holm para o conjunto inteiro (controla a chance de falso positivo "
                 "ao fazer vários testes), com α = 0,05. “Não rejeita H0” significa que os dados não bastam para afirmar o efeito, não que ele não exista.", "info"),
          B.table("Testes de hipótese", [col("id", "Teste"), col("h1", "Hipótese (H1)"), col("teste", "Método"), col("efeito", "Resultado"), col("ic", "IC 95%"), col("p", "p", "p"), col("q", "p ajustado (Holm)", "p"), col("dec", "Decisão", "tag")],
                  rows, page_size=12,
                  note="As visitas são tratadas como tentativas independentes; a mesma pessoa pode visitar vários anúncios, então os valores-p de conversão são um pouco otimistas. Opiniões e experiência têm viés de sobrevivência: anúncios que vendem mais acumulam mais opiniões.")]
    return bl


def build(ctx: Ctx) -> dict:
    S = exploratoria(ctx)
    S.append(B.section("conf", "Testes de hipótese (confirmatória)", "Hipóteses fixas, com correção para múltiplos testes", confirmatoria(ctx)))
    return dict(sections=S)
