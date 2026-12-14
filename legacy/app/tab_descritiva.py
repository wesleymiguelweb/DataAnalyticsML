"""Análise descritiva: o que aconteceu."""
from __future__ import annotations

import numpy as np

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div, wilson


def _delta(b: float, a: float) -> float | None:
    return b / a - 1 if a else None


def describe(x) -> dict:
    a = np.asarray(list(x), float)
    m = a.mean() if len(a) else 0.0
    return dict(n=len(a), media=m, mediana=float(np.median(a)) if len(a) else 0.0,
                dp=float(a.std(ddof=1)) if len(a) > 1 else 0.0, min=float(a.min()) if len(a) else 0.0,
                max=float(a.max()) if len(a) else 0.0, cv=div(a.std(ddof=1), m) if len(a) > 1 else 0.0)


def build(ctx: Ctx) -> dict:
    S = []
    if ctx.mes is not None:
        M = ctx.mes
        b, a = M.iloc[-1], M.iloc[-2] if len(M) > 1 else M.iloc[-1]
        pico = M.loc[M.rec.idxmax()]
        vs = core.mes_label(a.k)
        bl = [
            B.text(f"{core.mes_label(b.k)} vendeu {B.brl(b.rec)} brutos, {B.pc(_delta(b.rec, a.rec), 1, True)} contra {vs}. "
                   f"O pico do ano foi {core.mes_label(pico.k)} ({B.brl(pico.rec)}); o mês atual está "
                   f"{B.pc(1 - b.rec / pico.rec, 0)} abaixo dele." if b.k != pico.k else
                   f"{core.mes_label(b.k)} vendeu {B.brl(b.rec)} brutos, {B.pc(_delta(b.rec, a.rec), 1, True)} contra {vs}. É o melhor mês do ano.", "info"),
            B.kpis([kpi("Vendas brutas", b.rec, "brl", f"vs {vs}", _delta(b.rec, a.rec)),
                    kpi("Visitas únicas", b.vis, "int", f"vs {vs}", _delta(b.vis, a.vis)),
                    kpi("Conversão", b.conv, "pct2", f"vs {vs}", _delta(b.conv, a.conv)),
                    kpi("Ticket médio", b.ticket, "brl", f"vs {vs}", _delta(b.ticket, a.ticket)),
                    kpi("Vendas", b.vendas, "int", f"vs {vs}", _delta(b.vendas, a.vendas)),
                    kpi("Unidades por venda", b.upv, "num2", f"vs {vs}", _delta(b.upv, a.upv))]),
            B.chart("Vendas brutas por mês e conversão", "combo",
                    [dict(x=core.mes_label(r.k), rec=r.rec, conv=r.conv) for r in M.itertuples()], "x",
                    [dict(key="rec", label="Vendas brutas", fmt="brl", kind="bar"),
                     dict(key="conv", label="Conversão (eixo direito)", fmt="pct2", kind="line", axis="right")],
                    y2fmt="pct", yfmt="brl"),
            B.table("Mês a mês", [col("mes", "Mês"), col("vis", "Visitas únicas", "int"), col("int", "Intenção", "pct"),
                                  col("vendas", "Vendas", "int"), col("conv", "Conversão", "pct2"),
                                  col("ticket", "Ticket", "brl"), col("upv", "Un./venda", "num2"), col("rec", "Vendas brutas", "brl")],
                    [dict(mes=core.mes_label(r.k), vis=r.vis, int=r.int_conv, vendas=r.vendas, conv=r.conv,
                          ticket=r.ticket, upv=r.upv, rec=r.rec) for r in M.iloc[::-1].itertuples()], page_size=12),
        ]
        rows = []
        for lab, ser, f in [("Vendas brutas", M.rec, "brl"), ("Visitas únicas", M.vis, "int"), ("Conversão", M.conv, "pct2"),
                            ("Ticket médio", M.ticket, "brl")]:
            d = describe(ser)
            rows.append(dict(m=lab, **d, f=f))
        bl.append(B.table("Estatísticas descritivas dos meses", [col("m", "Métrica"), col("n", "Meses", "int"), col("media", "Média", "num2"),
                                                                 col("mediana", "Mediana", "num2"), col("dp", "Desvio-padrão", "num2"),
                                                                 col("min", "Mín.", "num2"), col("max", "Máx.", "num2"), col("cv", "Coef. de variação", "pct")],
                          rows, note="Média, mediana e dispersão dos meses carregados. O coeficiente de variação mostra o quanto cada métrica oscila.",
                          page_size=10))
        bl.append(B.text("O relatório de produtos chama a receita de “Vendas brutas (ARS)”, mas os valores estão em reais. É rótulo errado do Mercado Livre.", "info"))
        S.append(B.section("conta", "Conta, mês a mês", "Visitas × conversão × ticket = vendas brutas", bl))
    if ctx.dia is not None:
        D = ctx.dia
        R, full = D["rows"], D["full"]
        bl = [B.kpis([kpi("Média por dia", full.rec.mean(), "brl", f"{len(full)} dias completos"),
                      kpi("Melhor dia", full.rec.max(), "brl", core.fmt_date(full.loc[full.rec.idxmax(), "k"])),
                      kpi("Pior dia", full.rec.min(), "brl", core.fmt_date(full.loc[full.rec.idxmin(), "k"])),
                      kpi("Conversão média", div(full.vendas.sum(), full.vis.sum()), "pct2")]),
              B.chart("Vendas brutas por dia e conversão", "combo",
                      [dict(x=core.fmt_date(r.k) + (" (incompleto)" if D["parcial"] and i == len(R) - 1 else ""), rec=r.rec, conv=r.conv)
                       for i, r in enumerate(R.itertuples())], "x",
                      [dict(key="rec", label="Vendas brutas", fmt="brl", kind="bar"),
                       dict(key="conv", label="Conversão", fmt="pct2", kind="line", axis="right")], y2fmt="pct", yfmt="brl")]
        if D["parcial"]:
            bl.append(B.text(f"O último dia ({core.fmt_date(R.k.iloc[-1])}) está incompleto e ficou fora das médias.", "warn"))
        if ctx.ritmo:
            r = ctx.ritmo
            bl.append(B.text(f"De {core.fmt_date(r['de'])} a {core.fmt_date(r['ate'])} a conta vendeu {B.brl(r['r1'])} por dia, contra "
                             f"{B.brl(r['r0'])} por dia nos outros {r['resto_dias']} dias de {core.mes_label(r['mk'])} ({B.pc(r['r1'] / r['r0'] - 1, 1, True)}).", "alto"))
        S.append(B.section("dia", "Conta, dia a dia", None, bl))
    from .conta_extra import compradores

    cp = compradores(ctx)
    if cp:
        S.append(cp)
    if ctx.lst is not None:
        t, L = ctx.lst["tot"], ctx.lst["L"]
        meta = ctx.lst_meta
        ab = []
        for c in ["A", "B", "C", "—"]:
            g = L[L.abc == c]
            ab.append(dict(c="Sem venda" if c == "—" else c, n=len(g), rec=g.rec.sum(), share=div(g.rec.sum(), t["rec"]),
                           vis=g.vis.sum(), conv=div(g.vendas.sum(), g.vis.sum())))
        top = L[L.rec > 0].head(15)
        par = L[L.rec > 0]
        bl = [B.text(f"Período de {core.fmt_date(meta['de'])} a {core.fmt_date(meta['ate'])}. {ab[0]['n']} anúncios fazem 80% da receita; "
                     f"{t['n'] - t['com_venda']} de {t['n']} não venderam.", "info"),
              B.kpis([kpi("Vendas brutas", t["rec"], "brl"), kpi("Vendas", t["vendas"], "int", f"{B.n(t['uni'])} unidades"),
                      kpi("Visitas únicas", t["vis"], "int"), kpi("Conversão", t["conv"], "pct2"), kpi("Ticket médio", t["ticket"], "brl"),
                      kpi("Anúncios com venda", t["com_venda"], "int", f"de {t['n']}"),
                      kpi("Ativos / inativos", f"{t['ativos']} / {t['inativos']}", "text")]),
              B.chart("Curva ABC: receita acumulada por anúncio", "line",
                      [dict(x=int(r.rank), cum=r.cum) for r in par.itertuples()], "x",
                      [dict(key="cum", label="Receita acumulada", fmt="pct")], yfmt="pct", xfmt="int",
                      note="O eixo horizontal é a posição do anúncio no ranking de receita."),
              B.table("Classes ABC", [col("c", "Classe"), col("n", "Anúncios", "int"), col("rec", "Receita", "brl"),
                                      col("share", "% da receita", "pct"), col("vis", "Visitas", "int"), col("conv", "Conversão", "pct2")], ab,
                      note="A: até 80% da receita acumulada; B: de 80% a 95%; C: o restante.", page_size=5),
              B.table("Os 15 anúncios que mais faturaram", [col("titulo", "Anúncio"), col("abc", "Classe", "tag"), col("vis", "Visitas", "int"),
                                                           col("vendas", "Vendas", "int"), col("conv", "Conversão", "pct2"), col("rec", "Receita", "brl")],
                      [dict(titulo=r.titulo, abc=r.abc, vis=r.vis, vendas=r.vendas, conv=r.conv, rec=r.rec) for r in top.itertuples()], page_size=15)]
        for campo, nome in [("qual", "Qualidade do anúncio"), ("exp", "Experiência de compra")]:
            rows = []
            for k, g in L.groupby(campo):
                lo, hi = wilson(g.vendas.sum(), g.vis.sum())
                rows.append(dict(k=k, n=len(g), vis=g.vis.sum(), vendas=g.vendas.sum(), conv=div(g.vendas.sum(), g.vis.sum()),
                                 ic=f"{lo:.2%} a {hi:.2%}", rec=g.rec.sum()))
            bl.append(B.table(f"Conversão por {nome.lower()}", [col("k", nome), col("n", "Anúncios", "int"), col("vis", "Visitas", "int"),
                                                                col("vendas", "Vendas", "int"), col("conv", "Conversão", "pct2"),
                                                                col("ic", "IC 95%"), col("rec", "Receita", "brl")], rows, sort="rec", page_size=8))
        bl.append(B.text("“Vendas brutas” por anúncio vêm em reais inteiros no relatório do Mercado Livre (ex.: R$ 34). "
                         "Cada linha pode ter até R$ 0,50 de arredondamento.", "info"))
        S.append(B.section("anuncios", "Anúncios", None, bl))
    if ctx.ca is not None:
        ca = ctx.ca
        t, C, W = ca["tot"], ca["C"], ca["semanas"]
        bl = [B.text(f"{B.brl(t['inv'])} investidos geraram {B.brl(t['rec'])} em {B.n(t['vendas'])} vendas atribuídas (diretas e indiretas), de "
                     f"{core.fmt_date(ca['de'])} a {core.fmt_date(W.ate.iloc[-1])}. Usaram {B.pc(t['uso_orc'], 0)} do orçamento.", "info"),
              B.kpis([kpi("Investimento", t["inv"], "brl"), kpi("Receita atribuída", t["rec"], "brl"),
                      kpi("ROAS", t["roas"], "x", f"sem pedido atípico: {B.xx(t['roas_limpo'])}"), kpi("ACOS", t["acos"], "pct"),
                      kpi("CPC", t["cpc"], "brl2"), kpi("CTR", t["ctr"], "pct2"), kpi("Conversão do clique", t["cvr"], "pct2")]),
              B.chart("Investimento por semana e ROAS sem pedido atípico", "combo",
                      [dict(x=core.fmt_date(r.de), inv=r.inv, roas=r.roas_limpo) for r in W.itertuples()], "x",
                      [dict(key="inv", label="Investimento", fmt="brl", kind="bar"),
                       dict(key="roas", label="ROAS sem atípico (eixo direito)", fmt="x", kind="line", axis="right")],
                      yfmt="brl", y2fmt="x", refs=([dict(y=ca["be"], label=f"equilíbrio {B.xx(ca['be'])}", axis="right")] if ca["be"] else [])),
              B.table("Campanhas", [col("camp", "Campanha"), col("status", "Status"), col("inv", "Invest.", "brl"), col("share_inv", "% inv.", "pct0"),
                                    col("rec", "Receita", "brl"), col("share_rec", "% rec.", "pct0"), col("roas_limpo", "ROAS limpo", "x"),
                                    col("obj", "Objetivo", "x"), col("uso_orc", "Uso orç.", "pct0"), col("ctr", "CTR", "pct2"),
                                    col("cvr", "Conv.", "pct"), col("cpc", "CPC", "brl2")],
                      C.drop(columns=["diag"]).to_dict("records"), sort="inv", page_size=20),
              B.table("Espaços de publicidade", [col("esp", "Espaço"), col("inv", "Invest.", "brl"), col("roas", "ROAS", "x"), col("ctr", "CTR", "pct2"),
                                                 col("cvr", "Conv.", "pct"), col("cpc", "CPC", "brl2")],
                      ca["P"][ca["P"].inv > 0].to_dict("records"), sort="inv", page_size=10,
                      note="O ROAS por espaço inclui eventuais pedidos atípicos.")]
        S.append(B.section("campanhas", "Campanhas de Mercado Ads", "Receita atribuída = vendas diretas + indiretas, como no relatório", bl))
    if not S:
        S.append(B.section("vazio", "Sem dados", None, [B.text("Envie ao menos um relatório pelo botão acima.", "warn")]))
    return dict(sections=S)
