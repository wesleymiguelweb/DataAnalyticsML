"""Base de custos: composição dos anúncios, custo por unidade vendida, planilha de ida e volta e ligação com o Lucro por produto."""
import io
from pathlib import Path

import openpyxl
import pandas as pd
import pytest

from app import ads_base as AB
from app import cadastro as CD
from app import custo_base as CB
from app import tab_sku as TS
from app.api import Api
from app.ctx import Ctx
from app.parsers import read_sheets
from app.store import Store

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"


@pytest.fixture()
def store(tmp_path):
    return Store(tmp_path, SAMPLES)


def _primeiro(ctx):
    L = CB.linhas(ctx)
    r = L[(L.rec > 0) & (L.comp_fonte == "EAN do anúncio (1 unidade)")].iloc[0]
    return r.idn, r.ean, L


# ------------------------------------------------------------------ composição digitada
def test_le_composicao_aceita_os_formatos_e_soma_repetidos():
    assert CD.le_composicao("7898603985359 x2 + 7898603985373") == [["7898603985359", 2.0], ["7898603985373", 1.0]]
    assert CD.le_composicao("2x 7898603985359; 7898603985373*3") == [["7898603985359", 2.0], ["7898603985373", 3.0]]
    assert CD.le_composicao("7898603985359 + 7898603985359") == [["7898603985359", 2.0]]
    assert CD.le_composicao("") == [] and CD.le_composicao(None) == []
    assert CD.composicao_txt([["7898603985359", 2.0], ["7898603985373", 1.0]]) == "7898603985359 x2 + 7898603985373"


@pytest.mark.parametrize("txt", ["abc", "7898603985350 x2", "7898603985359 x0"])
def test_le_composicao_recusa_o_que_nao_da_para_ler(txt):
    with pytest.raises(ValueError):
        CD.le_composicao(txt)


def test_kit_no_titulo_so_sugere():
    assert CB.kit_no_titulo("Kit 3 Facas Laguiole") == 3
    assert CB.kit_no_titulo("Vela Espiral 4 Unidades") == 4
    assert CB.kit_no_titulo("Jogo de Facas 6 Peças") is None  # peças de um produto só não é kit


# ------------------------------------------------------------------ custo por anúncio
def test_sem_custo_nada_e_inventado(store):
    idn, ean, L = _primeiro(Ctx(store))
    r = L.set_index("idn").loc[idn]
    assert pd.isna(r.custo) and r.fonte == "" and pd.isna(r.m)


def test_custo_do_ean_vale_para_o_anuncio_e_kit_multiplica(store):
    idn, ean, _ = _primeiro(Ctx(store))
    store.cadastro.save(CD.normaliza(dict(produtos=[dict(ean=ean, custo_unitario=40)])))
    r = CB.linhas(Ctx(store)).set_index("idn").loc[idn]
    assert r.custo == pytest.approx(40.0) and r.fonte == "informado no cadastro" and r.conf == "alta"
    # margem antes do Ads por unidade = preço − custo − embalagem − frete − preço × (tarifa + imposto + outros)
    assert r.margem == pytest.approx(r.preco - 40 - r.emb - r.frete - r.preco * (r.tarifa + Ctx(store).P.pct("imposto_pct") + Ctx(store).P.pct("outros_var_pct")))
    store.cadastro.save(CD.normaliza(dict(produtos=[dict(ean=ean, custo_unitario=40)], anuncios={idn: dict(comp=f"{ean} x3")})))
    r = CB.linhas(Ctx(store)).set_index("idn").loc[idn]
    assert r.custo == pytest.approx(120.0) and r.comp_fonte == "informada" and r.fonte.startswith("composição ×")


def test_custo_direto_do_anuncio_vence_a_composicao(store):
    idn, ean, _ = _primeiro(Ctx(store))
    store.cadastro.save(CD.normaliza(dict(produtos=[dict(ean=ean, custo_unitario=40)], anuncios={idn: dict(custo_unit="55,5")})))
    r = CB.linhas(Ctx(store)).set_index("idn").loc[idn]
    assert r.custo == pytest.approx(55.5) and r.fonte == "informado para o anúncio"


def test_lucro_por_produto_usa_o_custo_do_kit(store):
    idn, ean, _ = _primeiro(Ctx(store))
    store.cadastro.save(CD.normaliza(dict(produtos=[dict(ean=ean, custo_unitario=10)], anuncios={idn: dict(comp=f"{ean} x2")})))
    A = TS.dados(Ctx(store))["A"].set_index("ean")
    # todos os anúncios do EAN com venda precisam ter custo próprio; o do kit custa 2 × 10
    L = CB.linhas(Ctx(store))
    outros = L[(L.ean == ean) & (L.idn != idn) & (L.uni > 0)]
    if outros.empty:
        assert A.loc[ean, "custo_unit"] == pytest.approx(20.0)
    else:
        assert A.loc[ean, "custo_unit"] > 10.0


# ------------------------------------------------------------------ composição pelos pedidos do ERP
def test_composicao_lida_nos_pedidos_casados(monkeypatch):
    class C:
        pass

    ctx = C()
    V = pd.DataFrame(dict(venda=["v1", "v2", "v3"], dia=pd.to_datetime(["2026-11-02", "2026-11-03", "2026-11-04"]), rec=[100.0, 200.0, 100.0],
                          idn=["111", "111", "111"], unidades=[1.0, 2.0, 1.0], ean=["", "", ""]))
    P = pd.DataFrame(dict(pedido=["p1", "p1", "p2", "p2", "p3"], dia=pd.to_datetime(["2026-11-02", "2026-11-02", "2026-11-03", "2026-11-03", "2026-11-04"]),
                          total=[60.0, 40.0, 120.0, 80.0, 100.0], ean=["7898603985359", "7898603985373", "7898603985359", "7898603985373", "7898603985359"],
                          qtde=[2.0, 1.0, 4.0, 2.0, 1.0], canal_g=[AB.ML] * 5))
    monkeypatch.setattr(AB, "_pedidos", lambda c: P)
    monkeypatch.setattr(AB, "vendas", lambda c: V)
    out = CB.composicao_erp(ctx)
    # p1 e p2: 2 × 359 + 1 × 373 por unidade vendida; p3 é outra composição. 2 de 3 = 67% ≥ 60%
    assert out["111"]["comp"] == [["7898603985359", 2.0], ["7898603985373", 1.0]]
    assert out["111"]["n"] == 2 and out["111"]["total"] == 3


# ------------------------------------------------------------------ planilha de ida e volta
def test_planilha_volta_e_grava_no_cadastro(store):
    api = Api(store)
    idn, ean, _ = _primeiro(api.ctx())
    content, nome = api.export("base_custos")
    assert nome.startswith("base_de_custos_")
    wb = openpyxl.load_workbook(io.BytesIO(content))
    assert wb.sheetnames == [CB.LER_PRIMEIRO, CB.ABA_PRODUTOS, CB.ABA_ANUNCIOS]
    wp, wa = wb[CB.ABA_PRODUTOS], wb[CB.ABA_ANUNCIOS]
    hp, ha = [c.value for c in wp[1]], [c.value for c in wa[1]]
    linha_p = next(r for r in range(2, wp.max_row + 1) if str(wp.cell(r, 1).value) == ean)
    wp.cell(linha_p, hp.index("Custo unitário (R$)") + 1).value = "12,34"
    linha_a = next(r for r in range(2, wa.max_row + 1) if str(wa.cell(r, 1).value) == idn)
    wa.cell(linha_a, ha.index("Composição (EAN x quantidade)") + 1).value = f"{ean} x2"
    wa.cell(linha_a + 1, ha.index("Composição (EAN x quantidade)") + 1).value = "não é composição"
    bio = io.BytesIO()
    wb.save(bio)
    v0 = store.version
    r = api.upload(bio.getvalue(), "base_preenchida.xlsx")
    assert r["type"] == "base_custos" and "1 linha com erro" in r["mensagem"]
    cad = store.cadastro.data
    assert CD.mapa(cad)[ean]["custo_unitario"] == pytest.approx(12.34)
    assert CD.por_anuncio(cad)[idn]["comp"] == [[ean, 2.0]]
    assert store.version == v0  # não virou relatório: só o cadastro mudou
    # a planilha baixada de novo traz o que foi gravado nas colunas amarelas; célula apagada apaga
    content2, _ = api.export("base_custos")
    wb2 = openpyxl.load_workbook(io.BytesIO(content2))
    wp2 = wb2[CB.ABA_PRODUTOS]
    lp = next(r for r in range(2, wp2.max_row + 1) if str(wp2.cell(r, 1).value) == ean)
    assert wp2.cell(lp, hp.index("Custo unitário (R$)") + 1).value == pytest.approx(12.34)
    wp2.cell(lp, hp.index("Custo unitário (R$)") + 1).value = None
    bio2 = io.BytesIO()
    wb2.save(bio2)
    r2 = api.upload(bio2.getvalue(), "base_preenchida.xlsx")
    assert "apagado" in r2["mensagem"]
    assert ean not in CD.mapa(store.cadastro.data) or CD.mapa(store.cadastro.data)[ean]["custo_unitario"] is None


def test_relatorio_comum_nao_e_confundido_com_a_base(store):
    content = (SAMPLES / "desempenho_publicacoes.xlsx").read_bytes()
    assert not CB.e_base(read_sheets(content, "x.xlsx"))


def test_cadastro_parcial_nao_apaga_o_resto(store):
    api = Api(store)
    store.cadastro.save(CD.normaliza(dict(produtos=[dict(ean="7898603985359", custo_unitario=3, obs="nota")], anuncios={"9": dict(custo_unit=5)})))
    api.cadastro_put(dict(produtos_parcial=[dict(ean="7898603985373", custo_unitario="2,5")]))
    cad = store.cadastro.data
    assert CD.mapa(cad)["7898603985359"]["obs"] == "nota" and CD.mapa(cad)["7898603985373"]["custo_unitario"] == 2.5
    assert CD.por_anuncio(cad)["9"]["custo_unit"] == 5
    api.cadastro_put(dict(anuncios_parcial={"9": {}}))
    assert "9" not in CD.por_anuncio(store.cadastro.data)


def test_tela_base_de_custos(store):
    j = Api(store).tab("base_custos")
    ids = [s["id"] for s in j["sections"]]
    assert ids[0] == "resumo" and "anuncios" in ids and "regra" in ids
    assert j["extra"]["download"] == "base_custos" and j["extra"]["base"]["anuncios"]
