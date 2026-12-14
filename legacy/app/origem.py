"""Origem do dado: cada número que a tela mostra sabe de qual relatório veio, de que período, e como foi feito.

Quatro naturezas, que a tela mostra por escrito (nunca só por cor):
- medido:    lido direto de um relatório (investimento de um anúncio, visitas)
- calculado: conta feita sobre números medidos (ROAS = receita ÷ investimento)
- estimado:  resultado de um modelo estatístico, sempre com intervalo (ROAS esperado, projeção)
- premissa:  valor que o analista informou (margem, meta)
"""
from __future__ import annotations

from . import core
from .clock import hoje

ROTULO = {
    "campanhas": "Campanhas por semana",
    "ads_anuncio": "Anúncios patrocinados",
    "vendas_pub": "Vendas por publicidade",
    "conta_mes": "Produtos por mês",
    "conta_dia": "Produtos por dia",
    "publicacoes": "Publicações, 30 dias",
    "publicacoes_hist": "Publicações, ano",
    "negocio": "Evolução do negócio",
    "canais": "ERP: estoque e vendas",
    "pedidos": "ERP: pedidos e estoque",
    "promo_modelo": "Central de Promoções",
    "custos": "Custos por anúncio",
    "tabela_preco": "Tabela de preço",
    "premissas": "Premissas",
    "lancamentos": "Lançamentos do período (informados por você)",
    "painel": "Painel do Mercado Ads",
}
NATUREZA = {
    "medido": "Lido direto do relatório, sem conta.",
    "calculado": "Conta feita sobre números medidos.",
    "estimado": "Modelo estatístico: vem com intervalo, não é um número exato.",
    "premissa": "Valor que você informou: o app não consegue conferir.",
}


def fonte(ctx, t: str) -> dict:
    if t in ("premissas", "painel", "lancamentos"):
        return dict(tipo=t, rotulo=ROTULO[t], arquivo=None, de=None, ate=None, exemplo=False, dias=None)
    d = ctx.ds(t)
    if d is None:
        return dict(tipo=t, rotulo=ROTULO.get(t, t), arquivo=None, de=None, ate=None, exemplo=False, dias=None, falta=True)
    org = (ctx.store.origin.get(t) or {}) if getattr(ctx, "store", None) else {}
    ate = d.meta.get("ate")
    try:
        dias = (hoje() - __import__("pandas").Timestamp(ate).date()).days if ate else None
    except Exception:
        dias = None
    return dict(tipo=t, rotulo=ROTULO.get(t, t), arquivo=d.meta.get("file"), de=d.meta.get("de"), ate=ate, exemplo=org.get("origem") == "amostra", dias=dias)


def ref(ctx, tipos: list[str], natureza: str, formula: str = "", nota: str | None = None, periodo: tuple[str, str] | None = None) -> dict:
    """periodo: (de, ate) do recorte usado, quando menor que o do relatório inteiro."""
    fs = [fonte(ctx, t) for t in tipos]
    if periodo is None:
        com = [f for f in fs if f.get("de") and f.get("ate")]
        periodo = (min(f["de"] for f in com), max(f["ate"] for f in com)) if com else (None, None)
    txt = None
    if periodo[0] and periodo[1]:
        txt = core.fmt_date(periodo[0]) if periodo[0] == periodo[1] else f"{core.fmt_date(periodo[0])} a {core.fmt_date(periodo[1])}"
    curto = " + ".join(f["rotulo"] for f in fs)
    return dict(natureza=natureza, natureza_texto=NATUREZA[natureza], formula=formula, nota=nota, fontes=fs, periodo=txt, curto=curto)


def periodo_mes(ctx, k: str, tipo: str = "conta_mes") -> tuple[str, str]:
    """Período que um número mensal realmente cobre: do dia 1 ao último dia do mês, ou ao fim do relatório se ele acaba antes."""
    import pandas as pd

    fim = (pd.Period(k).end_time).strftime("%Y-%m-%d")
    d = ctx.ds(tipo)
    ate = d.meta.get("ate") if d is not None else None
    return (k + "-01", min(fim, ate) if ate else fim)
