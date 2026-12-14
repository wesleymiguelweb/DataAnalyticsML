"""Plano de ação (situação, prazo, registro) e regras de Ads (verba mínima, faixa de incrementalidade, quanto e onde)."""
from datetime import date, timedelta
from pathlib import Path

import pytest

from app import clock
from app import plano as PL
from app import tab_sku as TS
from app.api import Api
from app.premissas import resolve
from app.store import Store

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"


@pytest.fixture()
def store(tmp_path):
    return Store(tmp_path, SAMPLES)


# ------------------------------------------------------------------ plano de ação
def test_situacao_prazo_e_atraso():
    h = clock.hoje()
    acoes = [dict(id="a", hz="semana"), dict(id="b", hz="dia"), dict(id="c", hz="mes")]
    guardado = {"a": dict(status="a fazer", criada=(h - timedelta(days=10)).isoformat()),
                "b": dict(status="feito", em=h.isoformat(), criada=(h - timedelta(days=5)).isoformat(), nota="feito no ML")}
    PL.situacao(acoes, guardado)
    a, b, c = acoes
    assert a["prazo"] == (h - timedelta(days=3)).isoformat() and a["atrasada"]
    assert b["status"] == "feito" and not b["atrasada"] and b["nota"] == "feito no ML"
    assert c["criada"] == h.isoformat() and not c["atrasada"]


def test_registrar_guarda_data_sem_recalcular_e_limpa_o_antigo(store):
    h = clock.hoje()
    store.acoes.save({"velha": dict(status="a fazer", criada=(h - timedelta(days=PL.DIAS_GUARDAR + 5)).isoformat()),
                      "feita": dict(status="feito", em=h.isoformat(), criada="2026-01-01")})
    v = store.acoes.version
    PL.registrar(store, [dict(id="nova", criada=h.isoformat())])
    d = store.acoes.data
    assert "nova" in d and "velha" not in d and "feita" in d
    assert store.acoes.version == v  # registro não muda a versão: as telas não recalculam


def test_acao_em_andamento_guarda_nota_e_data_de_criacao(store):
    api = Api(store)
    api.acao_set("x", "em andamento", "começado")
    api.acao_set("x", "a fazer")  # reabrir não apaga a nota nem a criação
    d = store.acoes.data["x"]
    assert d["status"] == "a fazer" and d["nota"] == "começado" and d["criada"]
    with pytest.raises(Exception):
        api.acao_set("x", "talvez")


def test_tela_do_plano_junta_as_fontes(store):
    j = Api(store).tab("plano")
    A = j["extra"]["acoes"]
    assert A and all({"status", "criada", "prazo", "atrasada"} <= set(a) for a in A)
    assert j["sections"][0]["id"] == "resumo"
    assert all(a["id"] in store.acoes.data for a in A)  # data de criação registrada


# ------------------------------------------------------------------ regras de Ads por produto
def _linha(**k):
    P = resolve({}, {})
    m = k.pop("m", 0.30)
    incr, (lo, hi) = P.incr, P.incr_faixa
    eq = 1 / (m * incr)
    base = dict(ativo=True, vendas=20, vis=500, cob=None, estoque=None, m=m, inv=100.0, roas=None, roas_eq=eq, roas_eq_ot=1 / (m * hi), roas_eq_pe=1 / (m * lo),
                ticket=200.0, verba_min=200.0 / eq, incr_lo=lo, incr_hi=hi, campanha="Silver [A]", org_pct=0.5)
    base.update(k)
    return base


def test_sem_venda_abaixo_da_verba_minima_observa():
    r = _linha(roas=0.0, inv=47.0, ticket=1758.0, verba_min=1758.0 / 4.0)
    acao, motivo = TS._decidir(r, None)
    assert acao == "Observar Ads" and "cedo para cortar" in motivo


def test_reduz_so_abaixo_do_equilibrio_otimista_e_diz_quanto_e_onde():
    r = _linha()
    entre = (r["roas_eq_ot"] + r["roas_eq"]) / 2
    assert TS._decidir(_linha(roas=entre), None)[0] == "Manter Ads"  # depende da incrementalidade: não mexe
    acao, motivo = TS._decidir(_linha(roas=r["roas_eq_ot"] * 0.8, inv=500.0), None)
    assert acao == "Reduzir Ads" and "Silver [A]" in motivo and "R$\xa0100" in motivo  # 20% de R$ 500


def test_escala_so_com_lucro_na_incrementalidade_baixa():
    r = _linha()
    assert TS._decidir(_linha(roas=r["roas_eq"] * 1.4), None)[0] == "Manter Ads"  # acima do central, abaixo do pessimista
    acao, motivo = TS._decidir(_linha(roas=r["roas_eq_pe"] * 1.1, inv=300.0), None)
    assert acao == "Escalar Ads" and "Silver [A]" in motivo and "R$\xa060" in motivo


def test_incrementalidade_padrao_e_faixa():
    P = resolve({}, {})
    assert P.incr == pytest.approx(0.70) and P.incr_faixa == pytest.approx((0.50, 0.90))
    P2 = resolve(dict(incrementalidade_pct=95), {})
    assert P2.incr_faixa == pytest.approx((0.75, 1.0))
