"""Análise diagnóstica: por que aconteceu."""
from __future__ import annotations

import numpy as np
from scipy import stats as st

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div, robust_z

NOMES = {"visitas": "visitas", "conversao": "conversão", "ticket": "ticket médio"}


def spearman_matrix(df, cols: dict[str, str]):
    keys = list(cols)
    m = [[None] * len(keys) for _ in keys]
    for i, a in enumerate(keys):
        for j, b in enumerate(keys):
            x, y = df[a].to_numpy(float), df[b].to_numpy(float)
            if i == j:
                m[i][j] = 1.0
            elif np.ptp(x) == 0 or np.ptp(y) == 0:
                m[i][j] = None
            else:
                m[i][j] = float(st.spearmanr(x, y)[0])
    return [cols[k] for k in keys], m


def anomalias(ctx: Ctx) -> list[dict]:
    out = []

    def scan(label, periodo, serie, values, fmt):
        v = np.asarray(values, float)
        if len(v) < 6:
            return
        z = robust_z(v)
        med = float(np.median(v))
        for p, x, zz in zip(periodo, v, z):
            if abs(zz) >= 3.5:
                out.append(dict(serie=label, periodo=p, valor=x, esperado=med, z=float(zz), fmt=fmt))

    if ctx.mes is not None:
        M = ctx.mes
        for lab, c, f in [("Vendas brutas (mês)", "rec", "brl"), ("Visitas (mês)", "vis", "int"), ("Conversão (mês)", "conv", "pct2"), ("Ticket (mês)", "ticket", "brl")]:
            scan(lab, [core.mes_label(k) for k in M.k], lab, M[c], f)
    if ctx.dia is not None and len(ctx.dia["full"]) >= 6:
        F = ctx.dia["full"]
        scan("Vendas brutas (dia)", [core.fmt_date(k) for k in F.k], "dia", F.rec, "brl")
    if ctx.ca is not None:
        W = ctx.ca["semanas"]
        W = W[~W.parcial] if "parcial" in W else W  # semana em andamento daria desvio falso
        for lab, c, f in [("Investimento (semana)", "inv", "brl"), ("ROAS (semana)", "roas", "x"), ("CPC (semana)", "cpc", "brl2"), ("CTR (semana)", "ctr", "pct2")]:
            scan(lab, [core.fmt_date(k) for k in W.de], lab, W[c], f)
    return sorted(out, key=lambda r: -abs(r["z"]))


def build(ctx: Ctx) -> dict:
    S = []
    if ctx.mes is not None and len(ctx.mes) >= 3:
        M = ctx.mes.reset_index(drop=True)
        rows = []
        for i in range(1, len(M)):
            d = core.lmdi(M.iloc[i - 1], M.iloc[i])
            rows.append(dict(mes=core.mes_label(M.k[i]), visitas=d["parts"]["visitas"], conversao=d["parts"]["conversao"],
                             ticket=d["parts"]["ticket"], total=d["dR"]))
        pico = int(M.rec.idxmax())
        d_pico = core.lmdi(M.iloc[pico], M.iloc[-1]) if pico != len(M) - 1 else None
        d_ant = core.lmdi(M.iloc[-2], M.iloc[-1])
        worst = min(d_ant["parts"], key=d_ant["parts"].get)
        bl = [B.text("A receita é visitas × conversão × ticket. A decomposição reparte a variação entre os três fatores sem resíduo: "
                     "a soma das barras de cada mês é exatamente a variação de vendas brutas daquele mês.", "info"),
              B.chart("Quanto cada fator somou ou tirou da receita, mês contra mês anterior", "bar", rows, "mes",
                      [dict(key="visitas", label="Visitas", fmt="brl"), dict(key="conversao", label="Conversão", fmt="brl"),
                       dict(key="ticket", label="Ticket médio", fmt="brl")], stacked=True, yfmt="brl"),
              B.table("Contribuição por mês", [col("mes", "Mês"), col("visitas", "Visitas", "brls"), col("conversao", "Conversão", "brls"),
                                               col("ticket", "Ticket", "brls"), col("total", "Variação total", "brls")], rows[::-1], page_size=12)]
        if d_pico:
            p = d_pico["parts"]
            bl.append(B.text(f"Do pico ({core.mes_label(M.k[pico])}) até {core.mes_label(M.k.iloc[-1])}, a receita variou {B.brl(d_pico['dR'])}: "
                             f"visitas {B.brl(p['visitas'])}, conversão {B.brl(p['conversao'])}, ticket {B.brl(p['ticket'])}.", "alto",
                             "Pico até agora"))
        if d_ant["parts"][worst] < 0:
            bl.append(B.text(f"No último mês a maior perda veio de {NOMES[worst]} ({B.brl(d_ant['parts'][worst])}).", "warn"))
        S.append(B.section("decomp", "De onde veio a variação da receita", None, bl))
        i0, iN = M.iloc[0], M.iloc[-1]
        q_int = 1 - div(iN.int_conv, i0.int_conv)
        q_conv = 1 - div(iN.conv, i0.conv)
        bl = [B.chart("Funil: visita → intenção de compra → venda", "line",
                      [dict(x=core.mes_label(r.k), int=r.int_conv, conv=r.conv) for r in M.itertuples()], "x",
                      [dict(key="int", label="Visitas com intenção de compra", fmt="pct"), dict(key="conv", label="Conversão em vendas", fmt="pct2")], yfmt="pct")]
        if q_int > 0.4 and q_int > 2 * max(q_conv, 0.01):
            bl.append(B.text(f"A taxa de intenção de compra caiu {B.pc(q_int, 0)} no período e a de vendas, {B.pc(q_conv, 0)}. Uma queda tão desigual costuma ser "
                             "mudança na forma de medir, não de comportamento. Não decida com base em intenção sem confirmar com o Mercado Livre.", "warn"))
        S.append(B.section("funil", "Funil", None, bl))
    an = anomalias(ctx)
    bl = [B.text("Critério: z-score modificado (mediana e MAD) ≥ 3,5 em módulo. Com poucos pontos, valores moderados não são sinalizados; é de propósito para evitar falso alarme.", "info")]
    if an:
        bl.append(B.table("Valores fora do padrão", [col("serie", "Série"), col("periodo", "Período"), col("valor", "Valor", "dyn"), col("esperado", "Mediana", "dyn"),
                                                      col("z", "z modificado", "num2")], an, page_size=12))
    else:
        bl.append(B.text("Nenhum ponto passou do limite nas séries carregadas.", "ok"))
    if ctx.ca is not None and len(ctx.ca["at"]):
        a = ctx.ca["at"]
        bl.append(B.table("Linhas de campanha com pedido atípico", [col("camp", "Campanha"), col("de", "Semana", "date"), col("espaco", "Espaço"), col("vendas", "Vendas", "int"),
                                                                    col("rec", "Receita", "brl"), col("ticket", "Receita por venda", "brl")],
                          a.to_dict("records"), note=f"Mediana de receita por venda da conta: {B.brl(ctx.ca['ticket_med'])}. Confirme se foi atacado ou B2B.", page_size=5))
    S.append(B.section("anom", "Anomalias", None, bl))
    if ctx.ca is not None:
        ca = ctx.ca
        C, rows_ = ca["C"], ca["rows"]
        bl = []
        for a in ca["alertas"]:
            bl.append(B.text(a["d"] or a["t"], {"alto": "alto", "medio": "warn"}.get(a["nivel"], "info"), a["t"] if a["d"] else None))
        W = ca["semanas"]
        W = W[~W.parcial] if "parcial" in W else W
        if len(W) >= 3:
            last = W.de.iloc[-1]
            g = rows_.groupby(["camp", "de"]).inv.sum().unstack(fill_value=0)
            prev = [c for c in g.columns if c < last][-4:]
            cmp_ = []
            for camp in g.index:
                cmp_.append(dict(camp=camp, ultima=float(g.loc[camp, last]) if last in g.columns else 0.0,
                                 media=float(g.loc[camp, prev].mean()) if prev else 0.0))
            cmp_ = [r for r in cmp_ if r["ultima"] > 1 or r["media"] > 1]
            bl.append(B.chart(f"Investimento por campanha: semana de {core.fmt_date(last)} contra a média das {len(prev)} anteriores", "hbar", cmp_, "camp",
                              [dict(key="media", label="Média anterior", fmt="brl"), dict(key="ultima", label="Última semana", fmt="brl")], yfmt="brl"))
        diag = []
        for r in C.to_dict("records"):
            diag.append(dict(camp=r["camp"], inv=r["inv"], roas_limpo=r["roas_limpo"], obj=r["obj"], uso_orc=r["uso_orc"], cvr=r["cvr"],
                             flags=" · ".join(d["s"] for d in r["diag"]), nivel=r["diag"][0]["nivel"]))
        bl.append(B.table("Diagnóstico por campanha", [col("camp", "Campanha"), col("inv", "Invest.", "brl"), col("roas_limpo", "ROAS limpo", "x"), col("obj", "Objetivo", "x"),
                                                       col("uso_orc", "Uso orç.", "pct0"), col("cvr", "Conv.", "pct"), col("flags", "Diagnóstico")], diag, sort="inv", page_size=20))
        wk = ca["semanas"].copy()
        wk = wk[~wk.parcial] if "parcial" in wk else wk
        if len(wk) >= 5:
            labs, mat = spearman_matrix(wk, {"inv": "Investimento", "roas": "ROAS", "cpc": "CPC", "ctr": "CTR", "cvr": "Conv. do clique"})
            bl.append(B.heatmap(f"Correlação (Spearman) entre métricas semanais de Ads, n = {len(wk)} semanas", labs, labs, mat, fmt="num2", diverging=True,
                                note="Correlação não prova causa. Com poucas semanas, só valores acima de |0,55| têm algum peso."))
        S.append(B.section("camp", "Campanhas: por que o ROAS está onde está", None, bl))
    if ctx.lst is not None:
        L, tot = ctx.lst["L"], ctx.lst["tot"]
        qs = []
        for q, g in L.groupby("quad"):
            qs.append(dict(q=q, n=len(g), vis=g.vis.sum(), vendas=g.vendas.sum(), rec=g.rec.sum(), oport=g.oport.sum()))
        G = L[L.quad == "Gargalo de conversão"].sort_values("oport", ascending=False).head(15)
        Z = L[L.quad == "Tráfego sem venda"].sort_values("vis", ascending=False).head(10)
        bl = [B.text(f"Cada anúncio é comparado com a mediana dos {30} anúncios de preço mais parecido (sem contar ele mesmo), porque item caro converte menos por natureza. "
                     f"Mediana de visitas usada como corte: {B.n(ctx.lst['vis_corte'])}.", "info"),
              B.table("Grupos", [col("q", "Grupo", "tag"), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"), col("vendas", "Vendas", "int"),
                                 col("rec", "Receita", "brl"), col("oport", "Teto de ganho", "brl")], qs, sort="rec", page_size=8,
                      note="Teto de ganho: receita extra se o anúncio convertesse como os vizinhos de preço. É um limite superior, não previsão."),
              B.table("Gargalos de conversão com maior teto de ganho", [col("titulo", "Anúncio"), col("vis", "Visitas", "int"), col("vendas", "Vendas", "int"),
                                                                         col("conv", "Conversão", "pct2"), col("alvo", "Preço parecido", "pct2"), col("ticket", "Ticket", "brl"), col("oport", "Teto", "brl")],
                      G.to_dict("records"), page_size=15),
              B.table("Muita visita e nenhuma venda", [col("titulo", "Anúncio"), col("vis", "Visitas", "int"), col("status", "Status"), col("qual", "Qualidade"), col("exp", "Experiência")],
                      Z.to_dict("records"), page_size=10)]
        S.append(B.section("lst", "Anúncios: onde a venda se perde", None, bl))
    if not S:
        S.append(B.section("vazio", "Sem dados", None, [B.text("Envie ao menos um relatório pelo botão acima.", "warn")]))
    from .conta_extra import queda_anuncios

    q = queda_anuncios(ctx)
    if q:
        S.insert(min(1, len(S)), q)
    return dict(sections=S)
