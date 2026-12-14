"""Estoque: o que repor, reativar e parar de comprar, por produto (EAN).

Estoque vem da base de pedidos do ERP (foto da exportação, ligado pelo EAN) ou do código do ERP no cadastro. Cobertura em dias usa a
demanda de todos os canais nos últimos 30 dias, porque o estoque é um só; sem a base de pedidos, usa as vendas do Mercado Livre no período.
"""
from __future__ import annotations

import pandas as pd

from . import blocks as B
from . import tab_sku as TS
from .blocks import col, kpi
from .ctx import Ctx


def _rows(df: pd.DataFrame, extra: dict | None = None) -> list[dict]:
    out = []
    for r in df.itertuples(index=False):
        d = dict(ean=r.ean, produto=TS._tit(r.titulo), estoque=TS._f(r.estoque), full=TS._f(getattr(r, "est_full", None)), cob=TS._f(r.cob),
                 base=getattr(r, "cob_base", None) or "", rec=float(r.rec), rec_h=TS._f(r.rec_h), rec_fora=TS._f(getattr(r, "rec_fora", None)),
                 curva=r.curva, valor=(float(r.estoque) * float(r.preco_unit)) if (pd.notna(r.estoque) and pd.notna(r.preco_unit) and r.preco_unit) else None)
        out.append(d)
    return out


COLS = dict(
    ean=col("ean", "EAN"), produto=col("produto", "Produto"), estoque=col("estoque", "Estoque (un.)", "int"), full=col("full", "No Full", "int"),
    cob=col("cob", "Cobertura (dias)", "int"), base=col("base", "Base da cobertura"), rec=col("rec", "Faturamento ML (período)", "brl"),
    rec_h=col("rec_h", "Faturamento ML no ano", "brl"), rec_fora=col("rec_fora", "Fora do ML (período)", "brl"), curva=col("curva", "Curva", "tag"),
    valor=col("valor", "Estoque a preço de venda", "brl"))


def build(ctx: Ctx) -> dict:
    x = TS.dados(ctx)
    if x is None:
        return dict(sections=[B.section("vazio", "Sem dados", None, [B.text("Envie o relatório de desempenho das publicações (Dados).", "warn")])], extra={})
    A, P = x["A"], ctx.P
    alerta, excesso = P.num("cobertura_alerta_dias", 15), P.num("cobertura_excesso_dias", 120)
    com = A[A.estoque.notna()]
    rec_tot = float(A.rec.sum())
    repor = com[(com.vendas > 0) & (com.cob.notna()) & (com.cob < alerta)].sort_values("rec", ascending=False)
    reativar = A[A.situacao_estoque == "Inativo com estoque: verificar"].sort_values("rec_h", ascending=False, na_position="last")
    falta = A[A.situacao_estoque == "Inativo por falta de estoque"].sort_values("rec_h", ascending=False, na_position="last")
    ativo0 = A[A.situacao_estoque == "Ativo sem estoque: vai parar"].sort_values("rec", ascending=False)
    parado = com[(com.estoque > 0) & ((com.cob.isna() & (com.vendas <= 0)) | (com.cob > excesso))].sort_values("estoque", ascending=False)
    S = [B.section("resumo", "Estoque", f"Foto de {TS._dt(x['ped']['estoque_em'])}" if x.get("ped") else "Sem base de pedidos do ERP", [
        B.kpis([
            kpi("Com estoque informado", len(com), "int", f"{TS._pc(float(com.rec.sum()) / rec_tot) if rec_tot else '—'} do faturamento do ML",
                tone="warn" if rec_tot and float(com.rec.sum()) / rec_tot < 0.8 else None),
            kpi("Repor agora", len(repor), "int", f"cobertura abaixo de {alerta:.0f} dias · {TS._brl(float(repor.rec.sum()))} no período", tone="alto" if len(repor) else "ok"),
            kpi("Inativos com estoque", len(reativar), "int", f"reativar · {TS._brl(float(reativar.rec_h.fillna(0).sum()))} no ano", tone="alto" if len(reativar) else "ok"),
            kpi("Inativos por falta", len(falta), "int", f"{TS._brl(float(falta.rec_h.fillna(0).sum()))} no ano", tone="warn" if len(falta) else "ok"),
            kpi("Ativos sem estoque", len(ativo0), "int", "vão parar de vender", tone="warn" if len(ativo0) else "ok"),
            kpi("Estoque parado", len(parado), "int", f"sem venda ou acima de {excesso:.0f} dias de cobertura"),
        ])])]
    S.append(B.section("repor", "Repor agora", f"Vende e tem menos de {alerta:.0f} dias de estoque", [
        B.table(None, [COLS[k] for k in ("ean", "produto", "estoque", "full", "cob", "base", "rec", "rec_fora", "curva")], _rows(repor), page_size=15, sort="rec")]))
    S.append(B.section("reativar", "Inativos com estoque: reativar", "Anúncio pausado com mercadoria na prateleira: é a ação mais barata", [
        B.table(None, [COLS[k] for k in ("ean", "produto", "estoque", "full", "rec_h", "rec_fora")], _rows(reativar), page_size=15, sort="rec_h")]))
    S.append(B.section("falta", "Inativos por falta de estoque", "Repor se o produto vende; encerrar se não", [
        B.table(None, [COLS[k] for k in ("ean", "produto", "rec_h", "rec_fora")], _rows(falta), page_size=15, sort="rec_h")]))
    S.append(B.section("parado", "Estoque parado", f"Com estoque e sem venda em 30 dias, ou com mais de {excesso:.0f} dias de cobertura: candidatos a promoção ou Ads", [
        B.table(None, [COLS[k] for k in ("ean", "produto", "estoque", "full", "cob", "rec", "valor")], _rows(parado), page_size=15, sort="estoque",
                note="Valor a preço de venda médio do período; sem venda no período, fica vazio. O custo do estoque exige custo unitário no cadastro.")]))
    S.append(B.section("origem", "Origem e outros canais", None, TS._blocos_pedidos(x)))
    return dict(sections=S, extra={})
