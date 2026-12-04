"""Painel de controle do período: contas puras, validação dos lançamentos e a aba inteira sobre os dados de amostra."""
from datetime import date
from pathlib import Path

import pytest

from app import controle_calc as CC
from app import lancamentos as LC
from app.api import Api, ApiError
from app.ctx import Ctx
from app.store import Store

SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"

# Período real de 24/11 a 01/12/2026 (números informados no chat): vendas R$ 45.745, tarifas R$ 7.499, fretes R$ 5.738,
# Full R$ 348, devoluções R$ 22, outras R$ 616, Ads R$ 2.524.
PERIODO_REAL = dict(de="2026-11-24", ate="2026-12-01", vendas=45745, tarifas=7499, fretes=5738, full=348, devolucoes=22,
                    outras=616, ads_gasto=2524)


# ---------------------------------------------------------------- contas puras
def test_resultado_do_periodo_real_com_imposto_de_13_por_cento():
    r = CC.resultado(LC.normaliza(PERIODO_REAL), imposto_pct=13.0, custo_pct=40.0)
    assert r["imposto"] == pytest.approx(5946.85, abs=0.01)
    assert r["contribuicao"] == pytest.approx(25575.15, abs=0.01)  # 55,9% da venda antes do Ads e do produto
    assert r["apos_ads"] == pytest.approx(23051.15, abs=0.01)
    assert r["custo"] == pytest.approx(18298.0, abs=0.01)
    assert r["lucro"] == pytest.approx(4753.15, abs=0.01)  # 10,4% da venda: não é R$ 4.749 (erro de arredondamento do relatório anterior)
    assert r["roas_eq"] == pytest.approx(45745 / 25575.15, abs=1e-9)  # ≈ 1,789: equilíbrio sem custo do produto
    assert r["roas_eq_produto"] == pytest.approx(6.2861, abs=1e-3)
    assert r["tacos"] == pytest.approx(2524 / 45745, abs=1e-9)


def test_roas_alvo_com_margem_minima_de_10_pontos():
    r = CC.resultado(LC.normaliza(PERIODO_REAL), 13.0, 40.0, margem_min_pct=10.0)
    assert r["roas_alvo"] == pytest.approx(16.93, abs=0.05)  # o número da pesquisa com 13% de imposto


def test_roas_alvo_nao_existe_quando_a_margem_minima_nao_cabe():
    r = CC.resultado(LC.normaliza(PERIODO_REAL), 13.0, 50.0, margem_min_pct=10.0)  # custo 50%: sobra negativa
    assert r["roas_alvo"] is None


def test_imposto_sem_premissa_e_sem_valor_real_nao_e_inventado():
    r = CC.resultado(LC.normaliza(PERIODO_REAL), imposto_pct=None, custo_pct=40.0)
    assert r["imposto"] is None and r["imposto_src"] == "falta"
    assert r["contribuicao"] is None and r["lucro"] is None


def test_custo_sem_premissa_nao_fecha_o_lucro_mas_mostra_o_resultado_antes_do_produto():
    r = CC.resultado(LC.normaliza(PERIODO_REAL), imposto_pct=13.0, custo_pct=None)
    assert r["custo"] is None and r["custo_src"] == "falta"
    assert r["lucro"] is None
    assert r["apos_ads"] == pytest.approx(23051.15, abs=0.01)


def test_imposto_informado_no_lancamento_vence_a_premissa():
    l = LC.normaliza(dict(PERIODO_REAL, imposto=5000))
    r = CC.resultado(l, imposto_pct=13.0, custo_pct=40.0)
    assert r["imposto"] == 5000 and r["imposto_src"] == "informado"


def test_custo_informado_no_lancamento_vence_a_premissa():
    l = LC.normaliza(dict(PERIODO_REAL, custo_produto=20000))
    r = CC.resultado(l, 13.0, 40.0)
    assert r["custo"] == 20000 and r["custo_src"] == "informado"


def test_teto_de_tacos_e_a_margem_antes_do_ads_menos_a_minima():
    assert CC.teto_tacos(0.559, 10.0) == pytest.approx(0.459, abs=1e-9)
    assert CC.teto_tacos(0.05, 10.0) == 0.0  # sem folga, não há Ads a pagar
    assert CC.teto_tacos(None, 10.0) is None


def test_ritmo_do_mes_com_pro_rata_e_projecao():
    r = CC.ritmo_mes(date(2026, 11, 15), orcamento=9000.0, gasto=4500.0, folga_pct=10.0)
    assert r["pro_rata"] == pytest.approx(4500.0)  # 15 de 30 dias
    assert r["projecao"] == pytest.approx(9000.0)
    assert r["status"] == "no ritmo"
    assert r["estouro"] == pytest.approx(0.0)


def test_ritmo_do_mes_marca_acima_quando_passa_da_folga():
    r = CC.ritmo_mes(date(2026, 11, 15), orcamento=9000.0, gasto=5200.0, folga_pct=10.0)
    assert r["status"] == "acima"
    assert r["estouro"] == pytest.approx(1400.0)  # 5.200 em 15 dias projeta 10.400 no mês; contra 9.000 sobra estouro de 1.400


def test_ritmo_do_mes_sem_gasto_nao_projeta():
    r = CC.ritmo_mes(date(2026, 11, 15), orcamento=9000.0, gasto=None, folga_pct=10.0)
    assert r["projecao"] is None and r["status"] is None


def test_ritmo_de_vendas_projeta_linear_ate_o_fim_do_mes():
    r = CC.ritmo_vendas(date(2026, 11, 15), meta=230000.0, acumulado=100000.0)
    assert r["projecao"] == pytest.approx(200000.0)
    assert r["atingimento_projetado"] == pytest.approx(200000 / 230000)


@pytest.mark.parametrize("gasto,receita,eq,esperado", [
    (100, 120, 1.5, "perdendo"),       # ROAS 1,2 abaixo do equilíbrio 1,5
    (100, 200, 1.5, "candidata"),      # ROAS 2,0 ≥ 1,3 × 1,5
    (100, 160, 1.5, "manter"),         # ROAS 1,6 entre 1,0× e 1,3×
    (20, 100, 1.5, "gasto baixo"),     # abaixo do gasto mínimo
    (100, 100, None, "sem equilíbrio"),
])
def test_acao_da_campanha(gasto, receita, eq, esperado):
    assert CC.acao_campanha(gasto, receita, eq, gasto_min=50.0).startswith(esperado)


# ---------------------------------------------------------------- lançamentos
def test_valor_em_formato_brasileiro_e_aceito():
    l = LC.normaliza(dict(PERIODO_REAL, vendas="45.745,50", tarifas="7.499", fretes="1.234.567", full="12,5", devolucoes=22.5))
    assert l["vendas"] == 45745.5
    assert l["tarifas"] == 7499.0  # milhar sem vírgula não pode virar 7,499
    assert l["fretes"] == 1234567.0
    assert l["full"] == 12.5
    assert l["devolucoes"] == 22.5


def test_campo_obrigatorio_vazio_e_erro_nao_zero():
    with pytest.raises(ValueError, match="Investimento em Ads"):
        LC.normaliza(dict(PERIODO_REAL, ads_gasto=None))


def test_campo_opcional_vazio_continua_vazio():
    l = LC.normaliza(dict(PERIODO_REAL))
    assert l["imposto"] is None and l["custo_produto"] is None and l["ads_receita"] is None


def test_periodo_invertido_e_recusado():
    with pytest.raises(ValueError, match="fim é anterior"):
        LC.normaliza(dict(PERIODO_REAL, de="2026-12-01", ate="2026-11-24"))


def test_valor_negativo_e_recusado():
    with pytest.raises(ValueError, match="não pode ser negativo"):
        LC.normaliza(dict(PERIODO_REAL, tarifas=-1))


def test_periodo_repetido_e_recusado_e_lista_sai_ordenada():
    with pytest.raises(ValueError, match="aparece mais de uma vez"):
        LC.normaliza_lista([PERIODO_REAL, PERIODO_REAL])
    out = LC.normaliza_lista([dict(PERIODO_REAL, de="2026-12-02", ate="2026-12-02"), PERIODO_REAL])
    assert [x["de"] for x in out] == ["2026-11-24", "2026-12-02"]


def test_achar_so_pega_o_periodo_exato():
    itens = LC.normaliza_lista([PERIODO_REAL])
    assert LC.achar(itens, "2026-11-24", "2026-12-01") is not None
    assert LC.achar(itens, "2026-11-24", "2026-11-30") is None


# ---------------------------------------------------------------- aba inteira
@pytest.fixture(scope="module")
def api_amostra(tmp_path_factory):
    st = Store(tmp_path_factory.mktemp("controle"), SAMPLES)
    return Api(st)


def _kpi(out, sid, label):
    sec = next(s for s in out["sections"] if s["id"] == sid)
    for b in sec["blocks"]:
        if b["type"] == "kpis":
            for k in b["items"]:
                if k["label"] == label:
                    return k
    raise AssertionError(f"KPI {label!r} não encontrado na seção {sid!r}")


def test_aba_controle_sem_lancamento_nao_mostra_numero_de_base_incompleta(api_amostra):
    api_amostra.lancamentos_put([])
    out = api_amostra.tab("controle")
    assert [s["id"] for s in out["sections"]] == ["bases", "resultado", "mes", "alertas", "campanhas", "origem"]
    # o período padrão (31/10 a 30/11) está a 1 dia de novembro: vale o mês, com gasto e vendas pela regra única (ads_base)
    from app import ads_base as AB
    r = AB.ml_periodo(api_amostra.ctx(), "2026-11-01", "2026-11-30")
    k = _kpi(out, "resultado", "Vendas do período (medido)")
    assert r["status"] == "ok" and k["value"] == pytest.approx(r["fat"])
    assert _kpi(out, "resultado", "TACOS do período")["value"] == pytest.approx(r["tacos"])
    # período que nenhuma base cobre inteiro: o indicador vira vazio com o motivo, não um número parcial
    out = api_amostra.tab("controle", de="2026-12-01", ate="2026-12-31")
    k = _kpi(out, "resultado", "Vendas do período (medido)")
    assert k["value"] is None and k["note"]
    assert _kpi(out, "resultado", "TACOS do período")["value"] is None


def test_aba_controle_com_lancamento_e_premissas_fecha_o_resultado(tmp_path):
    api = Api(Store(tmp_path, SAMPLES))  # armazenamento próprio: este teste grava premissas e lançamentos
    m = Ctx(api.store).lst_meta
    de, ate = str(m["de"])[:10], str(m["ate"])[:10]
    api.premissas_put(dict(imposto_pct=13, custo_produto_pct=40, margem_minima_pct=10, tacos_max_pct=4,
                           orcamento_ads_mes=9200, meta_receita_mes=230000))
    api.lancamentos_put([dict(de=de, ate=ate, vendas=100000, tarifas=20000, fretes=10000, ads_gasto=3000, ads_receita=40000)])
    out = api.tab("controle")
    # 100.000 − 30.000 − imposto 13.000 = 57.000 contribuição; − Ads 3.000 − custo 40.000 = 14.000
    assert _kpi(out, "resultado", "Lucro após Ads")["value"] == pytest.approx(14000.0, abs=0.01)
    assert _kpi(out, "resultado", "ROAS atribuído a Ads")["value"] == pytest.approx(40000 / 3000, abs=1e-6)
    assert _kpi(out, "mes", "Orçamento de Ads do mês")["value"] == 9200


def test_lancamento_invalido_chega_ao_usuario_como_422(api_amostra):
    with pytest.raises(ApiError) as e:
        api_amostra.lancamentos_put([dict(de="2026-11-01", ate="2026-11-30", vendas=1, tarifas=0, fretes=0)])
    assert e.value.status == 422 and "Investimento em Ads" in e.value.message
