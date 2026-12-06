"""Contexto de uma requisição: dados carregados + premissas do analista, com cálculos em cache."""
from __future__ import annotations

import math
from functools import cached_property

import pandas as pd

from . import core, premissas
from .stats import div
from .store import Store


class Ctx:
    def __init__(self, store: Store, margem_pct: float | None = None, de: str | None = None, ate: str | None = None,
                 saved: dict | None = None, semana: str | None = None):
        self.store = store
        base = dict(saved if saved is not None else (store.premissas.data if getattr(store, "premissas", None) else {}))
        if margem_pct:  # atalho usado em testes e chamadas antigas
            base.update(margem_modo="direta", margem_contrib=margem_pct)
        self.saved = base
        self.de, self.ate = de or None, ate or None
        self.semana = semana or None
        self.P = premissas.resolve(base, self.medidas)
        self.margem = self.P.margem or 0.0
        self.incr = self.P.incr

    def ds(self, t: str):
        return self.store.get(t)

    @property
    def ofertas(self) -> dict:
        """Ofertas do Mercado Ads registradas (ver ofertas_ads.py)."""
        o = getattr(self.store, "ofertas", None)
        return o.data if o is not None else {}

    @property
    def orcamento(self) -> dict:
        """Orçamento e gasto real de Ads por marca × canal, por mês (ver tab_orcamento.py)."""
        o = getattr(self.store, "orcamento", None)
        return o.data if o is not None else {}

    @property
    def cadastro(self) -> dict:
        """Cadastro manual de produtos (EAN → tipo, custo, frete, embalagem, código ERP) e EAN informado por anúncio."""
        c = getattr(self.store, "cadastro", None)
        return c.data if c is not None else {}

    # ---- medidas que alimentam premissas (não dependem delas)
    @cached_property
    def medidas(self) -> dict:
        out: dict = dict(ticket=None, preco_unit=None, tacos=None, tacos_meses=None, tacos_de=None, tacos_ate=None)
        neg, mes = self.ds("negocio"), self.ds("conta_mes")
        src = neg.df if neg is not None else (mes.df if mes is not None else None)
        if src is not None and len(src):
            t = src.tail(3)
            out["ticket"] = div(t.rec.sum(), t.vendas.sum()) or None
            out["preco_unit"] = div(t.rec.sum(), t.uni.sum()) or None
        from . import ads_base as AB  # regra única: mesmo TACOS em todas as telas

        cm = AB.ml_meses_completos(self)
        if cm["tacos"] is not None:
            out["tacos"] = cm["tacos"]
            out["tacos_meses"] = ", ".join(core.mes_label(m) for m in cm["meses"])
            out["tacos_de"], out["tacos_ate"] = cm["de"], cm["ate"]
        return out

    @cached_property
    def mes(self) -> pd.DataFrame | None:
        d = self.ds("conta_mes")
        return core.conta_enrich(d.df) if d is not None else None

    @cached_property
    def dia(self) -> dict | None:
        d = self.ds("conta_dia")
        return core.conta_dia(d.df) if d is not None else None

    @cached_property
    def lst(self) -> dict | None:
        d = self.ds("publicacoes") or self.ds("publicacoes_hist")
        return core.listings(d.df) if d is not None else None

    @cached_property
    def lst_meta(self) -> dict | None:
        """Período da mesma fonte que `lst`: o recente quando existe, senão o histórico."""
        d = self.ds("publicacoes") or self.ds("publicacoes_hist")
        return d.meta if d is not None else None

    @cached_property
    def lst_fonte(self) -> str | None:
        return "publicacoes" if self.ds("publicacoes") is not None else ("publicacoes_hist" if self.ds("publicacoes_hist") is not None else None)

    @cached_property
    def neg(self) -> pd.DataFrame | None:
        d = self.ds("negocio")
        if d is None:
            return None
        n = d.df.copy()
        n["ticket"] = n.rec / n.vendas.where(n.vendas > 0)
        n["conv"] = n.vendas / n.vis.where(n.vis > 0)
        n["share_exist"] = n.exist / n.comp.where(n.comp > 0)
        n["vendas_por_comp"] = n.vendas / n.comp.where(n.comp > 0)
        return n

    def margem_ads_marca(self) -> dict[str, float]:
        return {b: m * self.incr for b, m in self.P.marcas.items()}

    @cached_property
    def ca(self) -> dict | None:
        d = self.ds("campanhas")
        return core.campanhas(d.df, self.de, self.ate, self.margem * self.incr, self.margem_ads_marca()) if d is not None else None

    @cached_property
    def ca_full(self) -> dict | None:
        d = self.ds("campanhas")
        return core.campanhas(d.df, None, None, self.margem * self.incr, self.margem_ads_marca()) if d is not None else None

    @cached_property
    def ca4(self) -> dict | None:
        """Últimas 4 semanas de campanha, com pedidos atípicos detectados dentro da própria janela."""
        d = self.ds("campanhas")
        if d is None:
            return None
        sem = core.semanas_completas(d.df) or core.semanas(d.df)  # as 4 últimas semanas fechadas: a em andamento fica de fora
        return core.campanhas(d.df, sem[max(0, len(sem) - 4)], sem[-1], self.margem * self.incr, self.margem_ads_marca())

    @cached_property
    def ritmo(self) -> dict | None:
        if self.mes is None or self.dia is None:
            return None
        return core.ritmo_diario(self.mes, self.dia, self.ds("conta_mes").meta.get("ate"))

    @cached_property
    def custos(self) -> dict:
        """Mapa id → linha e sku → linha do arquivo interno de custos."""
        d = self.ds("custos")
        if d is None:
            return dict(id={}, sku={})
        rows = d.df.to_dict("records")
        return dict(id={r["id"]: r for r in rows if r["id"]}, sku={r["sku"]: r for r in rows if r["sku"]})


def finite(x) -> bool:
    return x is not None and isinstance(x, (int, float)) and math.isfinite(x)
