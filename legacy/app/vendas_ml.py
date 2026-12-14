"""Taxas medidas nas vendas do Mercado Livre: o que o canal cobra de verdade por produto, para substituir os padrões.

Por EAN, só com vendas entregues (cancelamento distorce a tarifa):
    tarifa %        = − tarifa de venda e impostos ÷ receita por produtos
    frete por venda = − (tarifas de envio + receita por envio + bônus) ÷ vendas, com o custo da sua entrega no Flex somado
    outros %        = − deduções do Total sem coluna própria (ex.: cupom bancado por você) ÷ receita
    cancelados %    = − cancelamentos e reembolsos ÷ receita (todas as vendas do EAN)
Produto com menos de MIN_VENDAS entregues usa a faixa de preço dele. Flex: o arquivo não traz o custo da sua entrega; sem ele informado
(premissa "custo_flex_unit"), o bônus do Flex é tratado como igual a esse custo, para não virar lucro que não existe.
"""
from __future__ import annotations

import math

import pandas as pd

from . import cadastro as CD

MIN_VENDAS = 3
FAIXAS = [0, 29, 50, 79, 100, 200, math.inf]
ROTULOS = ["até R$ 29", "R$ 29 a 50", "R$ 50 a 79", "R$ 79 a 100", "R$ 100 a 200", "acima de R$ 200"]


def faixa(preco: float | None) -> str | None:
    if preco is None or not preco or pd.isna(preco):
        return None
    for lo, hi, r in zip(FAIXAS, FAIXAS[1:], ROTULOS):
        if lo < preco <= hi:
            return r
    return None


def linhas(ctx) -> pd.DataFrame | None:
    """Vendas com EAN (do SKU ou do anúncio informado no cadastro) e frete líquido por linha."""
    v = ctx.ds("vendas_ml")
    if v is None or v.df is None or v.df.empty:
        return None
    d = v.df.copy()
    manual = CD.ean_dos_anuncios(getattr(ctx, "cadastro", None) or {})
    d["ean"] = [CD.ean_do_relatorio(s)[0] or manual.get(i, "") for s, i in zip(d.sku, d.idn)]
    flex = d.entrega.str.lower().str.contains("flex", na=False)
    P = getattr(ctx, "P", None)
    custo_flex = P.values.get("custo_flex_unit") if P is not None else None
    # bônus: no Flex, sem o seu custo de entrega informado, o bônus é consumido por ele (não entra)
    bonus = d.descontos.where(~flex | (custo_flex is not None), 0.0)
    d["frete_liq"] = -(d.tar_envio + d.rec_envio + bonus) + (flex.astype(float) * float(custo_flex) if custo_flex is not None else 0.0)
    d["preco"] = d.rec / d.unidades.where(d.unidades > 0)
    d["faixa"] = d.preco.map(faixa)
    return d


def _taxas(g: pd.DataFrame) -> dict:
    rec = float(g.rec.sum())
    return dict(n=len(g), rec=rec, tarifa=(-float(g.tarifa.sum()) / rec) if rec else None, frete=float(g.frete_liq.sum()) / len(g) if len(g) else None,
                outros=(-float(g.outros.sum()) / rec) if rec else None,
                tipo=g.tipo[g.tipo != ""].mode().iat[0] if (g.tipo != "").any() else "",
                entrega=g.entrega[g.entrega != ""].mode().iat[0] if (g.entrega != "").any() else "")


def _taxas_por(E: pd.DataFrame, chave: str) -> dict:
    """O mesmo que _taxas, para cada valor de `chave`, sem laço por grupo (a base de vendas tem milhares de produtos)."""
    if not len(E):
        return {}
    g = E.groupby(chave).agg(n=("rec", "size"), rec=("rec", "sum"), tar=("tarifa", "sum"), fre=("frete_liq", "sum"), out=("outros", "sum"))

    def comum(c: str) -> dict:
        x = E[E[c] != ""].groupby([chave, c]).size().reset_index(name="k").sort_values([chave, "k", c], ascending=[True, False, True])
        return x.drop_duplicates(chave).set_index(chave)[c].to_dict()
    tp, en = comum("tipo"), comum("entrega")
    out = {}
    for k, r in g.iterrows():
        rec = float(r.rec)
        out[k] = dict(n=int(r.n), rec=rec, tarifa=(-float(r.tar) / rec) if rec else None, frete=float(r.fre) / int(r.n) if r.n else None,
                      outros=(-float(r.out) / rec) if rec else None, tipo=tp.get(k, ""), entrega=en.get(k, ""))
    return out


def medidas(ctx) -> dict | None:
    memo = ctx.__dict__.setdefault("_vml_memo", {}) if hasattr(ctx, "__dict__") else {}
    if "medidas" not in memo:
        memo["medidas"] = _medidas(ctx)
    return memo["medidas"]


def _medidas(ctx) -> dict | None:
    d = linhas(ctx)
    if d is None:
        return None
    E = d[d.grupo == "entregue"]
    por_ean = _taxas_por(E[E.ean != ""], "ean")
    canc = d[d.ean != ""].groupby("ean").apply(lambda g: -float(g.cancel.sum()) / float(g.rec.sum()) if float(g.rec.sum()) else None)
    for e, v in canc.items():
        por_ean.setdefault(e, dict(n=0, rec=0.0, tarifa=None, frete=None, outros=None, tipo="", entrega=""))["canc"] = v
    por_faixa = {f: _taxas(g) for f, g in E.dropna(subset=["faixa"]).groupby("faixa")}
    v = ctx.ds("vendas_ml")
    return dict(ean=por_ean, faixa=por_faixa, geral=_taxas(E) if len(E) else None, de=v.meta.get("de"), ate=v.meta.get("ate"), d=d)


def taxa_do_produto(VM: dict | None, ean: str, preco: float | None) -> tuple[dict | None, str]:
    """Taxas do produto: do próprio EAN com vendas suficientes; senão, da faixa de preço; senão, None."""
    if not VM:
        return None, ""
    m = VM["ean"].get(ean)
    if m and m.get("n", 0) >= MIN_VENDAS and m.get("tarifa") is not None:
        return m, f"vendas do ML ({m['n']} entregues)"
    f = faixa(preco)
    if f and f in VM["faixa"]:
        return VM["faixa"][f], f"vendas do ML, faixa {f}"
    return None, ""
