"""Aba Campanhas: totais, janelas, grupos e espaços conferidos contra o relatório bruto."""
from pathlib import Path

import pytest

from app import tab_campanhas as TC
from app.ctx import Ctx
from app.store import Store

SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    return Store(tmp_path_factory.mktemp("st"), SAMPLES)


@pytest.fixture()
def x(store):
    return TC.dados(Ctx(store))


def test_janela_padrao_quatro_semanas_e_anterior(store, x):
    df = store.get("campanhas").df
    sem = sorted(df.de.unique())
    assert x["janela"]["de"] == sem[-4] and x["janela"]["semanas"] == 4 and x["janela"]["prev_de"] == sem[-8]
    w = df[df.de.isin(sem[-4:])]
    a = x["funil"]["atual"]
    for k in ("imp", "cli", "vendas", "inv", "rec"):
        assert a[k] == pytest.approx(w[k].sum())
    p = df[df.de.isin(sem[-8:-4])]
    assert x["funil"]["anterior"]["inv"] == pytest.approx(p.inv.sum())


def test_campanhas_grupos_e_espacos_somam_o_total(x):
    inv = x["funil"]["atual"]["inv"]
    assert sum(c["inv"] for c in x["campanhas"]) == pytest.approx(inv)
    assert sum(g["inv"] for g in x["grupos"]) == pytest.approx(inv)
    assert sum(e["inv"] for e in x["espacos"]) == pytest.approx(inv)
    for c in x["campanhas"]:
        assert sum(e["inv"] for e in c["espacos"]) == pytest.approx(c["inv"])
        assert c["grupo"] and c["acao"]


def test_grupo_pela_marca_e_curva_pelo_colchete():
    assert TC._curva("Opeco [B-C]") == "B-C" and TC._curva("11.11") is None
    assert TC._grupo("Toyng [A]") == "Toyng" and TC._grupo("1.Em Alta") == "Sazonais e temáticas"


def test_aporte_mensal_e_intencao(store, x):
    m = {r["k"]: r for r in x["aporte"]}
    assert "2026-10" in m and "2026-08" not in m  # agosto começa no dia 24: fora
    o = m["2026-10"]
    assert o["rec_ads"] + o["rec_org"] == pytest.approx(o["rec_conta"])
    assert x["conta"]["intencao_quebra"] == "2026-09"


def test_janela_escolhida(store):
    df = store.get("campanhas").df
    sem = sorted(df.de.unique())
    y = TC.dados(Ctx(store, de=sem[-8], ate=sem[-1]))
    assert y["janela"]["semanas"] == 8 and y["janela"]["prev_semanas"] == len(sem) - 8
