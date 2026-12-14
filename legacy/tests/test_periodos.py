"""Período de referência, semana em andamento e prontidão das bases."""
from types import SimpleNamespace

import pandas as pd
import pytest

from app import clock
from app import core
from app import periodos as PE


def _ds(df, **meta):
    return SimpleNamespace(df=pd.DataFrame(df), meta=meta)


class _Ctx:
    def __init__(self, d):
        self._d = d
        self.store = SimpleNamespace(origin={})

    def ds(self, t):
        return self._d.get(t)


def _camp(fim="2026-11-26"):
    rows = []
    for de in pd.date_range("2026-11-02", "2026-11-23", freq="7D"):
        ate = min(de + pd.Timedelta(days=6), pd.Timestamp(fim))
        rows.append(dict(camp="A", de=de.strftime("%Y-%m-%d"), ate=ate.strftime("%Y-%m-%d"), inv=70.0 * ((ate - de).days + 1) / 7, rec=700.0,
                         vendas=7.0, cli=100.0, imp=1000.0, status="Ativa", obj=10.0, orc=20.0, pagina="Busca", espaco="Topo"))
    return _ds(rows, de="2026-11-02", ate=fim)


@pytest.fixture(autouse=True)
def _hoje():
    clock.definir("2026-12-04")
    yield
    clock.definir(None)


def _ctx(**extra):
    d = dict(conta_mes=_ds([dict(k="2026-10", rec=1.0), dict(k="2026-11", rec=1.0)], de="2026-10-01", ate="2026-11-30"), campanhas=_camp(),
             conta_dia=_ds([], de="2026-11-15", ate="2026-11-30"), publicacoes=_ds([], de="2026-10-31", ate="2026-11-30"),
             ads_anuncio=_ds([], de="2026-11-01", ate="2026-11-30"), vendas_ml=_ds([], de="2026-10-03", ate="2026-12-03"),
             pedidos=_ds([], de="2025-01-01", ate="2026-12-03", estoque_em="2026-12-03"))
    d.update(extra)
    return _Ctx(d)


def test_mes_e_semana_de_referencia():
    c = _ctx()
    assert PE.mes_referencia(c) == "2026-11"  # dezembro está em andamento
    s = PE.semana_referencia(c)
    assert (s["de"], s["ate"]) == ("2026-11-16", "2026-11-22") and s["andamento"] == dict(de="2026-11-23", ate="2026-11-26", dias=4)


def test_cobertura_diz_o_que_falta_de_que_dia_a_que_dia():
    C = {l["tipo"]: l for l in PE.cobertura(_ctx())}
    assert C["publicacoes"]["situacao"] == "cobre (1 dia de diferença)"  # total de 31/10 a 30/11: aceito como novembro
    assert C["ads_anuncio"]["situacao"] == "cobre"
    assert C["vendas_ml"]["situacao"] == "cobre"
    assert C["conta_dia"]["situacao"] == "cobre em parte" and C["conta_dia"]["faltam"] == 14 and "de 01/11 a 14/11" in C["conta_dia"]["acao"]
    assert C["campanhas"]["situacao"] == "cobre em parte" and "até 30/11" in C["campanhas"]["acao"] and "4 dias" in C["campanhas"]["acao"]
    assert C["pedidos"]["situacao"] == "foto de 03/12"
    assert C["vendas_pub"]["situacao"] == "não enviada"
    p = PE.prontidao(_ctx())
    assert not p["pronto"] and [l["tipo"] for l in p["bloqueia"]] == ["campanhas"]


def test_pronto_quando_as_obrigatorias_cobrem_o_mes():
    p = PE.prontidao(_ctx(campanhas=_camp("2026-11-29")))
    # campanhas até 29/11 (domingo): 1 dia de folga para 30/11 e a última semana fechada
    assert p["pronto"] and p["semana"]["andamento"] is None and p["semana"]["de"] == "2026-11-23"


def test_semana_em_andamento_fora_do_alarme_e_das_4_semanas():
    df = _camp()._d if False else _camp().df
    assert core.semanas_completas(df) == ["2026-11-02", "2026-11-09", "2026-11-16"]
    ca = core.campanhas(df)
    W = ca["semanas"]
    assert W.parcial.tolist() == [False, False, False, True] and W.dias.tolist() == [7, 7, 7, 4]
    # a semana de 4 dias gasta 4/7 das outras: antes isso virava "investimento caiu 43%"; agora não há alarme
    assert not any("caiu" in a["t"] for a in ca["alertas"])


def test_estoque_e_canais_pela_base_de_pedidos():
    from test_ads_base import _base

    from app import tab_oportunidades as OP
    c = _base()
    pe = c._d["pedidos"].df.assign(est_total=[5, 0, -2, 5, 0, -2, 5], est_full=0, codigo="C", descricao="Produto")
    pe.loc[pe.pedido == "z9", "data"] = "2026-11-30"
    c._d["pedidos"] = SimpleNamespace(df=pe, meta=dict(de="2026-11-01", ate="2026-11-30", estoque_em="2026-11-30"))
    G, info = OP._grupos_pedidos(c)
    G = G.set_index("ean")
    assert info["ini"] == "2026-09-02"  # 90 dias corridos até a foto do estoque (30/11), contando os dois
    assert (G.estoque >= 0).all() and G.estoque_neg.any()  # negativo no ERP conta como 0 e fica marcado
    from test_ads_base import E_CARSON, E_SILVER
    # E_SILVER: 1 venda no ML (999) + Shopee (2000 + 0); a última linha dá a foto do estoque
    assert G.at[E_SILVER, "total"] == pytest.approx(2999.0) and G.at[E_SILVER, "erp_ml_uni"] == pytest.approx(1.0)
    assert G.at[E_SILVER, "marca"] == "Silver" and G.at[E_CARSON, "marca"] == "Pendente"


def test_auditoria_entre_telas_fecha_na_amostra(tmp_path):
    from pathlib import Path

    from app import entre_telas as ET
    from app.api import Api
    from app.store import Store
    clock.definir(None)
    api = Api(Store(tmp_path, Path(__file__).resolve().parents[1] / "sample_data"))
    R = ET.checks(api.ctx())
    assert R and all(r["situacao"] in ("ok", "sem dado") for r in R), [r for r in R if r["situacao"] == "diferente"]
