"""Catálogo: cada anúncio na classe certa e os potenciais conferidos à mão, num cenário pequeno e controlado."""
import math

import pandas as pd
import pytest

from app import tab_catalogo as TC
from app.premissas import resolve
from app.stats import wilson


class _DS:
    def __init__(self, df, meta=None):
        self.df = df
        self.meta = meta or {}


class _Ctx:
    """Contexto mínimo: só o que tab_catalogo usa (ds e P)."""

    def __init__(self, pub, hist=None, saved=None):
        self._d = {"publicacoes": _DS(pub, {"de": "2026-11-01", "ate": "2026-11-30"})}
        if hist is not None:
            self._d["publicacoes_hist"] = _DS(hist)
        self.P = resolve(saved or {}, {})

    def ds(self, t):
        return self._d.get(t)


def _linha(id_, status="Ativa", sku="", vis=0, vendas=0, uni=0, rec=0, titulo="Vela Aniversário Coração"):
    return dict(id=id_, titulo=titulo, status=status, sku=sku, vis=vis, vendas=vendas, uni=uni, rec=rec)


def _cenario():
    """Base de 27 anúncios, uma por classe (exceto G, que tem 20). Preço 100 em todos com venda; ticket = 100 (upv = 1)."""
    rows = [_linha(f"f{i}", sku=f"F{i}", vis=100, vendas=3, uni=3, rec=300) for i in range(20)]  # G: 3% com 100 visitas
    rows += [
        _linha("1", sku="S1", vis=300, vendas=0),  # E: 300 visitas, zero venda, referência ~2,1% → E
        _linha("2", sku="S2", vis=0),  # C: ativo sem visita
        _linha("3", sku="S3", vis=20, vendas=0),  # D: poucas visitas, sem venda
        _linha("4", status="Inativa", sku="S4", vis=50, vendas=0),  # A
        _linha("5", status="Inativa", sku="", vis=50, vendas=2, uni=2, rec=200),  # B, sem SKU
        _linha("6", sku="S6", vis=1000, vendas=10, uni=10, rec=1000),  # F: 1% com 1000 visitas, abaixo da referência
        _linha("7", sku="S7", vis=10, vendas=1, uni=1, rec=100),  # H: vende, poucas visitas
    ]
    pub = pd.DataFrame(rows)
    hist = pd.DataFrame([dict(id="1", rec=300, uni=3)])  # preço do E sem venda no período vem do histórico
    return pub, hist


def test_visitas_para_zero_segue_a_formula():
    assert TC.visitas_para_zero(0.0384) == math.ceil(math.log(0.05) / math.log(1 - 0.0384))
    assert TC.visitas_para_zero(0.0255) == math.ceil(math.log(0.05) / math.log(1 - 0.0255)) == 116
    assert TC.visitas_para_zero(None) is None
    assert TC.visitas_para_zero(0) is None


def test_classes_de_cada_anuncio():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist))
    por_classe = {c["classe"]: c for c in x["classes"]}
    assert por_classe["A"]["n"] == 1 and por_classe["B"]["n"] == 1
    assert por_classe["C"]["n"] == 1 and por_classe["D"]["n"] == 1
    assert por_classe["E"]["n"] == 1 and por_classe["F"]["n"] == 1
    assert por_classe["G"]["n"] == 20 and por_classe["H"]["n"] == 1
    # as classes fecham com o total: nenhum anúncio fica de fora nem entra duas vezes
    assert sum(c["n"] for c in x["classes"]) == x["tot"]["ids"] == 27


def test_potencial_conservador_e_cenario_da_classe_f():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist))
    f = next(c for c in x["classes"] if c["classe"] == "F")
    # referência da faixa 50 a 150: 20 fillers (100 vis, 3 vendas) + id 1 (300, 0) + id 5 (50, 2) + id 6 (1000, 10)
    ref_faixa = (60 + 0 + 2 + 10) / (2000 + 300 + 50 + 1000)
    hi = wilson(10, 1000)[1]
    assert hi < ref_faixa  # a classe F exige diferença que não cabe no acaso
    assert f["pot"] == pytest.approx(1000 * (ref_faixa - hi) * 100)  # ticket = 100 (preço 100 × 1 unidade por venda)
    assert f["cen"] == pytest.approx(1000 * (ref_faixa - 0.01) * 100)
    assert f["cen"] >= f["pot"] > 0


def test_cenario_da_classe_e_usa_a_referencia_da_faixa():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist))
    e = next(c for c in x["classes"] if c["classe"] == "E")
    ref_faixa = (60 + 0 + 2 + 10) / (2000 + 300 + 50 + 1000)
    assert e["pot"] == 0  # conservador: sem conversão medida, o mínimo é zero
    assert e["cen"] == pytest.approx(300 * ref_faixa * 100)  # visitas × referência × ticket (preço do histórico = 100)


def test_sem_margem_o_potencial_fica_em_receita():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist))
    assert x["tot"]["margem_cadastrada"] is False
    assert all(c["mg"] is None for c in x["classes"] if c["estimavel"])


def test_com_margem_o_cenario_sai_em_margem():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist, saved={"margem_modo": "direta", "margem_contrib": 40}))
    assert x["tot"]["margem_cadastrada"] is True
    assert x["tot"]["mg"] == pytest.approx(x["tot"]["cen"] * 0.40)


def test_classes_sem_estimativa_nao_tem_potencial():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist))
    for c in x["classes"]:
        if c["classe"] not in ("E", "F"):
            assert c["pot"] is None and c["cen"] is None and c["estimavel"] is False


def test_id_repetido_vira_um_anuncio():
    pub = pd.DataFrame([_linha("9", sku="S9", vis=10, vendas=0), _linha("9", sku="S9", vis=20, vendas=0)])
    x = TC.dados(_Ctx(pub))
    assert x["tot"]["ids"] == 1 and x["tot"]["dup"] == 1
    assert x["tot"]["linhas"] == 2
    assert x["classes"][3]["vis"] == 30  # D: 30 visitas somadas, abaixo do limite de zero venda


def test_sku_e_anuncio_sem_sku_sao_contados_separadamente():
    pub, hist = _cenario()
    x = TC.dados(_Ctx(pub, hist))
    assert x["tot"]["sem_sku"] == 1  # anúncio 5
    assert x["tot"]["skus"] == 26  # 20 fillers + S1, S2, S3, S4, S6, S7
    assert x["tot"]["skus_venda"] == 22  # 20 fillers + S6 + S7
    assert x["tot"]["com_venda"] == 23  # 20 fillers + 5 + 6 + 7


def test_sem_relatorio_nao_quebra():
    assert TC.dados(_Ctx(pd.DataFrame(columns=["id"]))) is None
