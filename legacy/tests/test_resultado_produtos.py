"""Resultado (DRE e equilíbrio) e Produtos (funil e oportunidades) conferidos à mão."""
from pathlib import Path

import pytest

from app import tab_produtos as TP
from app import tab_resultado as TR
from app.ctx import Ctx
from app.store import Store

SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"
PAINEL = dict(painel_de="2026-11-01", painel_ate="2026-11-30", painel_inv=7105, painel_rec=111887)
CUSTOS = dict(margem_modo="componentes", comissao_pct=14, imposto_pct=6, frete_unit=12, custo_fixo_unit=1.5, custo_produto_pct=40)


@pytest.fixture()
def store(tmp_path):
    return Store(tmp_path, SAMPLES)


def test_dre_a_mao(store):
    store.premissas.save({**PAINEL, **CUSTOS, "custo_fixo_mes": 20000})
    a = TR.dados(Ctx(store))["atual"]
    m = store.get("conta_mes").df.iloc[-1]
    fat, vendas = float(m.rec), float(m.vendas)
    custos = fat * (0.14 + 0.06 + 0.40) + vendas * (12 + 1.5)
    assert a["custos"] == pytest.approx(custos)
    assert a["mc"] == pytest.approx(fat - custos)
    assert a["ads"] == 7105  # painel cobre o mês inteiro
    assert a["rap"] == pytest.approx(fat - custos - 7105)
    assert a["rop"] == pytest.approx(fat - custos - 7105 - 20000)
    mp = (fat - custos) / fat
    assert a["eq"]["roas"] == pytest.approx(1 / (mp * 0.70))  # ROAS atribuído: com a incrementalidade padrão de 70%
    assert a["eq"]["fat"] == pytest.approx((7105 + 20000) / mp)
    assert a["custo_venda"] == pytest.approx(custos / vendas)


def test_sem_custo_do_produto_mostra_o_maximo(store):
    c = {k: v for k, v in CUSTOS.items() if k != "custo_produto_pct"}
    store.premissas.save({**PAINEL, **c})
    a = TR.dados(Ctx(store))["atual"]
    assert not a["completo"] and a["faltam"] == ["custo_produto_pct"] and "eq" not in a
    # com o custo máximo, o resultado depois de Ads fica em zero
    store.premissas.save({**PAINEL, **c, "custo_produto_pct": a["custo_produto_max"] * 100})
    b = TR.dados(Ctx(store))["atual"]
    assert b["rap"] == pytest.approx(0, abs=1e-6)


def test_margem_direta(store):
    store.premissas.save({**PAINEL, "margem_modo": "direta", "margem_contrib": 25})
    a = TR.dados(Ctx(store))["atual"]
    assert a["direta"] and a["mc_pct"] == pytest.approx(0.25) and a["completo"]


def test_produtos_funil_e_segmentos(store):
    x = TP.dados(Ctx(store))
    df = store.get("publicacoes").df
    assert x["tot"]["vis"] == pytest.approx(df.vis.sum()) and x["tot"]["rec"] == pytest.approx(df.rec.sum())
    assert sum(f["n"] for f in x["faixas"]) <= len(df)
    for a in x["anuncios"]:
        if a["seg"] == "vitrine":
            assert a["hi"] < a["ref"] and a["vis"] >= a["vis_ref"]
        if a["seg"] == "joia":
            assert a["lo"] > a["ref"] and a["vis"] < a["vis_ref"]
        if a["seg"] == "inativa":
            assert a["status"] == "Inativa" and a["potencial"] == pytest.approx(a["rec"])
    assert x["conc"]["n50"] <= x["conc"]["n80"] <= x["conc"]["com_venda"]
    assert x["oportunidades"] == sorted(x["oportunidades"], key=lambda o: -o["potencial"])
