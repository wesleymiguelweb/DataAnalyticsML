"""Calculadora de precificação: confere cada saída contra a conta feita à mão."""
import math

import pytest

from app import precificacao as PZ

BASE = dict(preco=129.9, custo=45, tipo="classico", comissao_classico=12, comissao_premium=17, regime="simples", imposto_pct=6,
            envio=22.5, embalagem=2, ads_pct=3, outros_pct=0, margem_alvo_pct=20, margem_min_pct=10)


def test_lucro_margem_roi_a_mao():
    r = PZ.calcular(BASE)
    v = 0.12 + 0.06 + 0.03
    lucro = 129.9 * (1 - v) - 22.5 - 2 - 45
    assert r["lucro"] == pytest.approx(lucro)
    assert r["margem"] == pytest.approx(lucro / 129.9)
    assert r["roi"] == pytest.approx(lucro / 45)
    assert r["markup"] == pytest.approx(129.9 / 45)
    assert sum(r["partes"].values()) + r["lucro"] == pytest.approx(129.9)


def test_preco_minimo_zera_lucro_e_preco_alvo_da_margem():
    r = PZ.calcular(BASE)
    assert PZ.calcular({**BASE, "preco": r["preco_minimo"]})["lucro"] == pytest.approx(0, abs=1e-9)
    assert PZ.calcular({**BASE, "preco": r["preco_alvo"]})["margem"] == pytest.approx(0.20)
    assert PZ.calcular({**BASE, "preco": r["preco_margem_min"]})["margem"] == pytest.approx(0.10)
    # com desconto, os preços de referência são de tabela: aplicado o desconto, chegam ao mesmo resultado
    rd = PZ.calcular({**BASE, "desconto_pct": 10})
    assert PZ.calcular({**BASE, "desconto_pct": 10, "preco": rd["preco_minimo"]})["lucro"] == pytest.approx(0, abs=1e-9)


def test_desconto_maximo_deixa_margem_minima():
    r = PZ.calcular(BASE)
    x = PZ.calcular({**BASE, "desconto_pct": r["desconto_max"] * 100})
    assert x["margem"] == pytest.approx(0.10)


def test_premium_mesmo_lucro_e_roas_equilibrio():
    r = PZ.calcular(BASE)
    p = PZ.calcular({**BASE, "tipo": "premium", "preco": r["preco_premium_mesmo_lucro"]})
    assert p["lucro"] == pytest.approx(r["classico"]["lucro"])
    # com Ads no ROAS de equilíbrio, o gasto por venda consome todo o lucro antes de Ads
    sem_ads = PZ.calcular({**BASE, "ads_pct": 0})
    assert 129.9 / r["roas_equilibrio"] == pytest.approx(sem_ads["lucro"])


def test_mei_sem_imposto_e_avisos():
    r = PZ.calcular({**BASE, "regime": "mei"})
    assert r["partes"]["imposto"] == 0
    r = PZ.calcular({**BASE, "preco": 60, "envio": 0})
    assert any("R$ 79" in a for a in r["avisos"])
    r = PZ.calcular({**BASE, "preco": 85, "desconto_pct": 10})
    assert any("outro lado de R$ 79" in a for a in r["avisos"])
    assert not PZ.calcular({**BASE, "preco": 0})["ok"]


def test_entradas_ruins_nao_quebram():
    r = PZ.calcular({**BASE, "custo": "", "envio": "abc", "imposto_pct": "6,5", "desconto_pct": 500})
    assert r["ok"] and math.isfinite(r["lucro"]) and r["roi"] is None
    assert r["partes"]["imposto"] == pytest.approx(129.9 * 0.05 * 0.065)


def test_status_faixas():
    assert PZ.calcular({**BASE, "preco": 60})["status"] == "prejuizo"
    assert PZ.calcular({**BASE, "preco": 100})["status"] == "abaixo"
    assert PZ.calcular({**BASE, "preco": 112})["status"] == "ok"
    assert PZ.calcular(BASE)["status"] == "otimo"


def test_api_web(tmp_path):
    import json
    from pathlib import Path

    from app import web
    from app.store import Store, ds_to_json

    st = Store(tmp_path / "s", Path(__file__).parents[1] / "sample_data")
    amostras = tmp_path / "amostras"
    amostras.mkdir()
    for t, ds in st.datasets.items():
        (amostras / f"{t}.json").write_text(ds_to_json(ds), "utf-8")
    web.init(str(tmp_path / "estado"), str(amostras))
    r = json.loads(web.rpc("preco_calc", json.dumps(BASE), None))
    assert r["status"] == 200 and r["json"]["lucro"] == pytest.approx(PZ.calcular(BASE)["lucro"])
    r = json.loads(web.rpc("preco_busca", json.dumps({"q": "bailarina"}), None))
    assert r["status"] == 200 and r["json"] and all("bailarina" in x["titulo"].lower() for x in r["json"])
    r = json.loads(web.rpc("cockpit", "{}", None))
    assert r["status"] == 200 and {"Resultado após Ads", "Dados mais antigos", "Decisões abertas"} <= {k["label"] for k in r["json"]["instrumentos"]}
    t = json.loads(web.rpc("tab", json.dumps({"tab": "precificacao"}), None))
    assert t["status"] == 200 and t["json"]["extra"]["defaults"]["comissao_classico"] > 0


ADS = {**BASE, "ads_modo": "aporte", "aporte_pct": 51, "roas": 15.75, "incr_pct": 60}


def test_ads_pelo_aporte_e_roas():
    r = PZ.calcular(ADS)
    a = 0.51 / 15.75
    assert r["ads"]["pct_efetivo"] == pytest.approx(a)
    assert r["partes"]["ads"] == pytest.approx(129.9 * a)
    org = 129.9 * (1 - 0.12 - 0.06) - 22.5 - 2 - 45
    assert r["ads"]["lucro_organico"] == pytest.approx(org)
    assert r["ads"]["lucro_via_ads"] == pytest.approx(org - 129.9 / 15.75)
    # a média ponderada das vendas orgânicas e das vendas via Ads é o lucro por unidade
    assert 0.49 * r["ads"]["lucro_organico"] + 0.51 * r["ads"]["lucro_via_ads"] == pytest.approx(r["lucro"])
    assert r["ads"]["valor_incremental"] == pytest.approx(0.6 * org - 129.9 / 15.75)


def test_roas_minimo_e_preco_minimo_via_ads():
    r = PZ.calcular(ADS)
    x = PZ.calcular({**ADS, "roas": r["ads"]["roas_margem_min"]})
    assert x["ads"]["margem_via_ads"] == pytest.approx(0.10)
    y = PZ.calcular({**ADS, "preco": r["ads"]["preco_minimo_via_ads"]})
    assert y["ads"]["lucro_via_ads"] == pytest.approx(0, abs=1e-9)


def test_aviso_quando_organico_paga_o_ads():
    r = PZ.calcular({**ADS, "preco": 100, "roas": 3, "aporte_pct": 20})
    assert r["lucro"] > 0 and r["ads"]["lucro_via_ads"] < 0
    assert any("orgânicas está pagando" in a for a in r["avisos"])
    assert not PZ.calcular({**ADS, "roas": 0})["ads"]["roas"]
