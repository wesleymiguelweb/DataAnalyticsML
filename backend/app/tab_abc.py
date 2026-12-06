"""Curva ABC por produto (EAN), no período do relatório de publicações: por faturamento, por unidades e por lucro.

A = produtos que, somados do maior para o menor, chegam a 80% do total; B, até 95%; C, o resto. Por lucro, só entram produtos com custo;
produto com prejuízo fica em "Prejuízo", fora das classes. A curva por lucro só é completa com custo em 100% do faturamento.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import blocks as B
from . import tab_sku as TS
from .blocks import col, kpi
from .ctx import Ctx


def classes(valor: pd.Series) -> pd.Series:
    """Classe ABC de cada item pela participação acumulada antes dele (o primeiro item é sempre A)."""
    v = valor.fillna(0).clip(lower=0)
    tot = float(v.sum())
    if tot <= 0:
        return pd.Series("C", index=valor.index)
    ordem = v.sort_values(ascending=False)
    antes = (ordem.cumsum() - ordem) / tot
    c = pd.Series(np.where(antes < 0.8, "A", np.where(antes < 0.95, "B", "C")), index=ordem.index)
    return c.reindex(valor.index)


def build(ctx: Ctx) -> dict:
    x = TS.dados(ctx)
    if x is None:
        return dict(sections=[B.section("vazio", "Sem dados", None, [B.text("Envie o relatório de desempenho das publicações (Dados).", "warn")])], extra={})
    A = x["A"]
    V = A[A.rec > 0].copy()
    alerta = ctx.P.num("cobertura_alerta_dias", 15)
    V["c_fat"], V["c_uni"] = classes(V.rec), classes(V.uni)
    com_l = V[V.lucro.notna()]
    V["c_luc"] = "Sem custo"
    if len(com_l):
        pos = com_l[com_l.lucro > 0]
        V.loc[pos.index, "c_luc"] = classes(pos.lucro)
        V.loc[com_l[com_l.lucro <= 0].index, "c_luc"] = "Prejuízo"
    tot_rec, tot_inv = float(V.rec.sum()), float(A.inv.sum())
    cob_l = float(com_l.rec.sum()) / tot_rec if tot_rec else 0.0

    def resumo(k: str) -> list[dict]:
        out = []
        for c in ("A", "B", "C", "Prejuízo", "Sem custo"):
            g = V[V[k] == c]
            if g.empty:
                continue
            out.append(dict(classe=c, n=len(g), pn=len(g) / len(V), rec=float(g.rec.sum()), prec=float(g.rec.sum()) / tot_rec if tot_rec else None,
                            uni=float(g.uni.sum()), inv=float(g.inv.sum()), pinv=float(g.inv.sum()) / tot_inv if tot_inv else None,
                            lucro=float(g.lucro.sum()) if g.lucro.notna().any() else None,
                            risco=int(((g.cob.notna()) & (g.cob < alerta)).sum() + (g.situacao_estoque == "Ativo sem estoque: vai parar").sum())))
        return out

    cols = [col("classe", "Classe", "tag"), col("n", "Produtos", "int"), col("pn", "% dos produtos", "pct"), col("rec", "Faturamento", "brl"),
            col("prec", "% do faturamento", "pct"), col("uni", "Unidades", "int"), col("inv", "Ads", "brl"), col("pinv", "% do Ads", "pct"),
            col("lucro", "Lucro depois do Ads", "brl"), col("risco", f"Estoque abaixo de {alerta:.0f} dias", "int")]
    a = V[V.c_fat == "A"]
    c_ads = float(V.loc[V.c_fat == "C", "inv"].sum())
    a_risco = a[(a.cob.notna() & (a.cob < alerta)) | (a.situacao_estoque.isin(["Ativo sem estoque: vai parar", "Inativo por falta de estoque"]))]
    S = [B.section("resumo", "Curva ABC", f"Produtos com venda no período · {TS._dt(x['de'])} a {TS._dt(x['ate'])}", [
        B.kpis([
            kpi("Curva A", len(a), "int", f"{TS._pc(len(a) / len(V)) if len(V) else '—'} dos produtos fazem 80% do faturamento"),
            kpi("Ads na curva C", c_ads, "brl", f"{TS._pc(c_ads / tot_inv) if tot_inv else '—'} do investimento em produtos que somam 5% do faturamento",
                tone="warn" if tot_inv and c_ads / tot_inv > 0.15 else None),
            kpi("Curva A em risco de estoque", len(a_risco), "int", f"{TS._brl(float(a_risco.rec.sum()))} do faturamento", tone="alto" if len(a_risco) else "ok"),
            kpi("Curva por lucro", cob_l, "pct", "do faturamento tem custo: o resto fica pendente" if cob_l < 1 else "completa",
                tone="warn" if cob_l < 0.8 else "ok"),
        ]),
        B.chart("Faturamento por classe", "bar", [dict(classe=r["classe"], rec=r["rec"], inv=r["inv"]) for r in resumo("c_fat")], "classe",
                [dict(key="rec", label="Faturamento", fmt="brl")], height=220),
    ])]
    S.append(B.section("faturamento", "Por faturamento", None, [B.table(None, cols, resumo("c_fat"), page_size=10, sort=None)]))
    S.append(B.section("unidades", "Por unidades", "Quem gira mais: o que não pode faltar no estoque", [B.table(None, cols, resumo("c_uni"), page_size=10, sort=None)]))
    S.append(B.section("lucro", "Por lucro", "Só produtos com custo informado", [
        B.text(f"{len(com_l)} produto(s) com custo, {TS._pc(cob_l)} do faturamento. Os outros ficam em “Sem custo”: informe o custo no cadastro "
               "(Lucro real) para eles entrarem.", "warn" if cob_l < 1 else "ok"),
        B.table(None, cols, resumo("c_luc"), page_size=10, sort=None)]))
    top = V.sort_values("rec", ascending=False).head(60).copy()
    top["acum"] = top.rec.cumsum() / tot_rec if tot_rec else None
    S.append(B.section("lista", "Produtos da curva A e B", "Os 60 de maior faturamento", [
        B.table(None, [col("ean", "EAN"), col("produto", "Produto"), col("c_fat", "Faturamento", "tag"), col("c_uni", "Unidades", "tag"), col("c_luc", "Lucro", "tag"),
                       col("rec", "Faturamento", "brl"), col("acum", "% acumulado", "pct"), col("inv", "Ads", "brl"), col("org", "Orgânico", "pct"),
                       col("estoque", "Estoque", "text"), col("cob", "Cobertura (dias)", "int")],
                [dict(ean=r.ean, produto=TS._tit(r.titulo), c_fat=r.c_fat, c_uni=r.c_uni, c_luc=r.c_luc, rec=float(r.rec), acum=TS._f(r.acum), inv=float(r.inv),
                      org=TS._f(r.org_pct), estoque=r.situacao_estoque, cob=TS._f(r.cob)) for r in top.itertuples()], page_size=20, sort="rec")]))
    return dict(sections=S, extra={})
