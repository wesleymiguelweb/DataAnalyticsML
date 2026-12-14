"""Curva ABC, tolerância de período e guia de exportação."""
from types import SimpleNamespace

import pandas as pd

from app import alinhamento as AL
from app import tab_abc, tab_guia
from app.premissas import resolve


def test_classes_abc_pelo_acumulado_antes_do_item():
    # acumulado antes de cada item: 0, 50%, 80%, 90%, 96% → A até 80% (exclusive), B até 95%, C depois
    v = pd.Series([50.0, 30.0, 10.0, 6.0, 4.0], index=list("abcde"))
    assert tab_abc.classes(v).to_dict() == dict(a="A", b="A", c="B", d="B", e="C")
    assert tab_abc.classes(pd.Series([0.0, 0.0])).tolist() == ["C", "C"]


class _Ctx:
    def __init__(self, metas):
        self._d = {t: SimpleNamespace(df=pd.DataFrame(), meta=m) for t, m in metas.items()}
        self.store = SimpleNamespace(origin={}, lancamentos=SimpleNamespace(data=[]))
        self.cadastro, self.orcamento, self.P = {}, {}, resolve({}, {})

    def ds(self, t):
        return self._d.get(t)


METAS = dict(publicacoes=dict(de="2026-10-31", ate="2026-11-30"), ads_anuncio=dict(de="2026-11-01", ate="2026-11-30"),
             vendas_pub=dict(de="2026-11-16", ate="2026-12-01"))


def test_um_dia_de_diferenca_nao_e_periodo_diferente():
    L = {l["tipo"]: l for l in AL.alinhamento(_Ctx(METAS))["linhas"]}
    assert L["ads_anuncio"]["situacao"] == "ok" and "1 dia" in L["ads_anuncio"]["nota"]
    assert L["vendas_pub"]["situacao"] == "diferente"  # 15 dias de diferença continua sendo período diferente


def test_guia_lista_situacao_de_cada_planilha():
    out = tab_guia.build(_Ctx(METAS))
    assert out["sections"][0]["id"] == "prontidao"  # primeiro: cada base contra o mês de referência
    guia = next(s for s in out["sections"] if s["id"] == "guia")
    rows = next(b for b in guia["blocks"] if b["type"] == "table")["rows"]
    por = {r["planilha"]: r for r in rows}
    assert por["Vendas (exportação do painel de vendas)"]["sit"] == "falta"  # o app lê; só não foi enviada
    assert por["Fatura do mês (tarifas e envios cobrados)"]["sit"] == "pendente"  # lançada à mão, não enviada
    assert por["Administração de pedidos (todos os canais, com estoque)"]["sit"] == "falta"
    assert por["Vendas por publicidade"]["sit"] == "período diferente"
    assert all(r["onde"] and r["periodo"] and r["freq"] for r in rows)
