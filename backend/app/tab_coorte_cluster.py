"""Coorte (grupos por época de entrada) e agrupamento (registros parecidos)."""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div


def coortes_campanhas(ctx: Ctx) -> list[dict]:
    ca = ctx.ca
    rows = ca["rows"]
    C = ca["C"]
    prim = C.set_index("camp").primeira_semana.dropna()
    r = rows[rows.camp.isin(prim.index)].copy()
    r["entrada"] = r.camp.map(prim)
    r["idade"] = ((pd.to_datetime(r.de) - pd.to_datetime(r.entrada)).dt.days // 7).astype(int)
    r = r[r.idade >= 0]
    g = r.groupby(["entrada", "idade"]).agg(inv=("inv", "sum"), rec=("rec_limpa", "sum"), n=("camp", "nunique")).reset_index()
    g["roas"] = g.rec / g.inv.where(g.inv > 0)
    ent = sorted(g.entrada.unique())
    max_idade = int(g.idade.max())
    labs = [f"Semana {i}" for i in range(max_idade + 1)]
    rows_lbl = [f"Entrada {core.fmt_date(e)} ({int(g[g.entrada == e].n.max())} camp.)" for e in ent]

    def mat(c):
        m = []
        for e in ent:
            sub = g[g.entrada == e].set_index("idade")[c]
            m.append([float(sub[i]) if i in sub.index and pd.notna(sub[i]) else None for i in range(max_idade + 1)])
        return m

    tot = g.groupby("entrada").agg(inv=("inv", "sum"), rec=("rec", "sum"), n=("n", "max"), sem=("idade", "nunique")).reset_index()
    tot["roas"] = tot.rec / tot.inv.where(tot.inv > 0)
    # ROAS acumulado nas 4 primeiras semanas de vida
    prim4 = g[g.idade < 4].groupby("entrada").agg(inv=("inv", "sum"), rec=("rec", "sum")).reset_index()
    prim4["roas4"] = prim4.rec / prim4.inv.where(prim4.inv > 0)
    tot = tot.merge(prim4[["entrada", "roas4"]], on="entrada", how="left")
    bl = [B.text("Coorte aqui é o grupo de campanhas que começaram a gastar na mesma semana. Linhas: semana de entrada. Colunas: idade da campanha em semanas. "
                 "Os relatórios não identificam o comprador nem a data de criação do anúncio: não há coorte individual de clientes ou de anúncios. A visão de novos × recorrentes está na seção de compradores. "
                 "A primeira semana do relatório (24/08) reúne campanhas que já existiam: a idade delas é contada a partir do início do relatório, não do lançamento real.", "info"),
          B.heatmap("ROAS (sem pedido atípico) por idade da campanha", rows_lbl, labs, mat("roas"), fmt="x", note="Células vazias: a coorte ainda não chegou a essa idade, ou não houve gasto."),
          B.heatmap("Investimento por idade da campanha", rows_lbl, labs, mat("inv"), fmt="brl"),
          B.table("Resumo por coorte", [col("entrada", "Semana de entrada"), col("n", "Campanhas", "int"), col("sem", "Semanas observadas", "int"), col("inv", "Investimento", "brl"),
                                        col("rec", "Receita limpa", "brl"), col("roas", "ROAS", "x"), col("roas4", "ROAS nas 4 primeiras semanas", "x")],
                  [dict(entrada=core.fmt_date(r_.entrada), n=int(r_.n), sem=int(r_.sem), inv=r_.inv, rec=r_.rec, roas=r_.roas, roas4=r_.roas4) for r_ in tot.itertuples()], page_size=12,
                  note="Cada coorte tem poucas campanhas: compare o padrão (o ROAS melhora ou piora com a idade?), não a diferença exata entre linhas.")]
    return bl


def coortes_conta(ctx: Ctx) -> list[dict]:
    M = ctx.mes
    if M is None or len(M) < 6:
        return []
    h = len(M) // 2
    a, b = M.iloc[:h], M.iloc[h:]
    rows = []
    for nome, c, fmt in [("Visitas únicas por mês", "vis", "int"), ("Conversão", "conv", "pct2"), ("Ticket médio", "ticket", "brl"), ("Vendas brutas por mês", "rec", "brl")]:
        m0, m1 = float(a[c].mean()), float(b[c].mean())
        rows.append(dict(ind=nome, p1=m0, p2=m1, var=div(m1 - m0, m0), fmt=fmt))
    return [B.table(f"Primeira metade ({core.mes_label(a.k.iloc[0])} a {core.mes_label(a.k.iloc[-1])}) × segunda ({core.mes_label(b.k.iloc[0])} a {core.mes_label(b.k.iloc[-1])})",
                    [col("ind", "Indicador"), col("p1", "Média 1ª metade", "dyn"), col("p2", "Média 2ª metade", "dyn"), col("var", "Variação", "pcts")], rows, page_size=6,
                    note="Coorte por período: compara duas épocas da própria conta. Não separa efeito de sazonalidade, de campanha e de preço.")]


def kmeans_best(X: np.ndarray, kmax: int = 6, seed: int = 0):
    from sklearn.cluster import KMeans
    from sklearn.metrics import silhouette_score

    best = None
    sil = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for k in range(2, kmax + 1):
            if len(X) <= k + 1:
                break
            km = KMeans(k, n_init=10, random_state=seed).fit(X)
            s = float(silhouette_score(X, km.labels_, sample_size=min(len(X), 3000), random_state=seed))
            sil[k] = s
            if best is None or s > best[0]:
                best = (s, k, km)
    return best, sil


def cluster_anuncios(ctx: Ctx) -> list[dict]:
    L = ctx.lst["L"]
    v = L[L.vis >= 30].copy()
    if len(v) < 60:
        return [B.text("Menos de 60 anúncios com 30 visitas ou mais: sem base para agrupar.", "warn")]
    from sklearn.preprocessing import StandardScaler

    v["f_vis"] = np.log10(v.vis)
    v["f_conv"] = np.log10(v.conv + 0.002)
    v["f_ticket"] = np.log10(v.ticket.where(v.vendas > 0, np.nan).fillna(v.ticket.median()) + 1)
    v["f_op"] = np.log1p(v.op)
    feats = ["f_vis", "f_conv", "f_ticket", "f_op"]
    X = StandardScaler().fit_transform(v[feats])
    (s, k, km), sil = kmeans_best(X)
    v["cl"] = km.labels_
    prof = v.groupby("cl").agg(n=("id", "size"), vis=("vis", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum"), vis_med=("vis", "median"), ticket_med=("ticket", "median"),
                                 op=("op", "mean"), ativo=("ativo", "mean")).reset_index()
    prof["conv"] = prof.vendas / prof.vis
    prof["share_rec"] = prof.rec / prof.rec.sum()
    prof["share_n"] = prof.n / prof.n.sum()
    vm, cm, tm = prof.vis_med.median(), prof.conv.median(), prof.ticket_med.median()

    def nome(r):
        a = "muito tráfego" if r.vis_med > vm * 1.5 else "pouco tráfego" if r.vis_med < vm / 1.5 else "tráfego médio"
        b = "conversão alta" if r.conv > cm * 1.3 else "conversão baixa" if r.conv < cm / 1.3 else "conversão média"
        c = "ticket alto" if r.ticket_med > tm * 1.3 else "ticket baixo" if r.ticket_med < tm / 1.3 else "ticket médio"
        return f"{a}, {b}, {c}"

    prof["perfil"] = prof.apply(nome, axis=1)
    prof["grupo"] = [f"Grupo {i + 1}" for i in range(len(prof))]
    sil_rows = [dict(k=int(a), sil=b, esc="escolhido" if a == k else "") for a, b in sil.items()]
    bl = [B.text(f"Agrupamento (K-means) de {len(v)} anúncios com 30 visitas ou mais, por visitas, conversão, ticket e opiniões (todas em escala logarítmica e padronizadas). "
                 f"O número de grupos foi escolhido pela silhueta: {k} grupos, silhueta {B.n(s, 2)}.", "info"),
          B.text("Silhueta acima de 0,5 indica grupos bem separados; entre 0,25 e 0,5, estrutura fraca; abaixo de 0,25, os grupos são um corte arbitrário de um contínuo. "
                 + ("Aqui a estrutura é fraca: use os grupos como segmentação prática, não como categorias naturais." if s < 0.5 else "Os grupos são bem separados."), "warn" if s < 0.5 else "ok"),
          B.table("Perfil dos grupos", [col("grupo", "Grupo", "tag"), col("perfil", "Perfil"), col("n", "Anúncios", "int"), col("share_n", "% dos anúncios", "pct"), col("vis_med", "Visitas (mediana)", "int"),
                                        col("conv", "Conversão", "pct2"), col("ticket_med", "Ticket (mediana)", "brl"), col("rec", "Receita", "brl"), col("share_rec", "% da receita", "pct")],
                  prof.to_dict("records"), page_size=8, sort="rec",
                  note="Conversão = vendas ÷ visitas do grupo inteiro. O nome do perfil compara cada grupo com a mediana dos grupos."),
          B.table("Silhueta por número de grupos", [col("k", "Grupos", "int"), col("sil", "Silhueta", "num2"), col("esc", "", "tag")], sil_rows, page_size=6)]
    sc = v.sample(min(len(v), 800), random_state=0)
    sc["grupo"] = sc.cl.map(lambda i: f"Grupo {i + 1}")
    bl.append(B.chart("Visitas × conversão por grupo (amostra de até 800 anúncios)", "scatter", [dict(x=float(r.vis), y=float(r.conv), grupo=r.grupo) for r in sc.itertuples()], "x",
                      [dict(key="y", label="Conversão", fmt="pct2")], xfmt="int", yfmt="pct2", colorKey="grupo", note="Cada ponto é um anúncio. Eixo de visitas em valores absolutos."))
    return bl


def cluster_campanhas(ctx: Ctx) -> list[dict]:
    C = ctx.ca["C"]
    c = C[C.inv >= 20].copy()
    if len(c) < 8:
        return [B.text(f"Só {len(c)} campanhas com investimento relevante: pouco para agrupar. Use o diagnóstico individual.", "warn")]
    from sklearn.preprocessing import StandardScaler

    c["f1"] = np.log10(c.inv)
    c["f2"] = np.log10(c.roas_limpo + 0.5)
    c["f3"] = np.log10(c.ctr + 1e-4)
    c["f4"] = np.log10(c.cvr + 1e-4)
    c["f5"] = c.uso_orc.fillna(c.uso_orc.median()).clip(0, 1.5)
    X = StandardScaler().fit_transform(c[["f1", "f2", "f3", "f4", "f5"]])
    best, sil = kmeans_best(X, kmax=min(4, len(c) - 2))
    if best is None:
        return []
    s, k, km = best
    c["g"] = [f"Grupo {i + 1}" for i in km.labels_]
    t = c.groupby("g").agg(n=("camp", "size"), inv=("inv", "sum"), rec=("rec", "sum"), roas=("roas_limpo", "mean"), ctr=("ctr", "mean"), cvr=("cvr", "mean"), uso=("uso_orc", "mean"),
                           camps=("camp", lambda x: ", ".join(x))).reset_index()
    return [B.text(f"{len(c)} campanhas agrupadas por investimento, ROAS limpo, CTR, conversão do clique e uso do orçamento. Silhueta {B.n(s, 2)} com {k} grupos. Amostra pequena: o agrupamento é descritivo.", "info"),
            B.table("Grupos de campanhas", [col("g", "Grupo", "tag"), col("n", "Campanhas", "int"), col("inv", "Investimento", "brl"), col("rec", "Receita", "brl"), col("roas", "ROAS médio", "x"),
                                            col("ctr", "CTR médio", "pct2"), col("cvr", "Conv. do clique", "pct2"), col("uso", "Uso do orçamento", "pct0"), col("camps", "Campanhas")], t.to_dict("records"), page_size=6)]


def build(ctx: Ctx) -> dict:
    S = []
    if ctx.ca is not None and ctx.ca["C"].primeira_semana.notna().sum() >= 3:
        S.append(B.section("co_camp", "Coorte de campanhas por semana de entrada", None, coortes_campanhas(ctx)))
    from .conta_extra import coorte_compradores

    cb = coorte_compradores(ctx)
    if cb:
        S.insert(0, cb)
    cc = coortes_conta(ctx) if ctx.mes is not None else []
    if cc:
        S.append(B.section("co_conta", "Coorte por período: conta", None, cc))
    if ctx.lst is not None:
        S.append(B.section("cl_lst", "Agrupamento de anúncios", None, cluster_anuncios(ctx)))
    if ctx.ca is not None:
        S.append(B.section("cl_camp", "Agrupamento de campanhas", None, cluster_campanhas(ctx)))
    if not S:
        S.append(B.section("vazio", "Sem dados", None, [B.text("Envie ao menos um relatório pelo botão acima.", "warn")]))
    return dict(sections=S)
