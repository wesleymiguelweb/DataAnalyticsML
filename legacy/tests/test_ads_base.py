"""Base única de Ads (ads_base): definições, escolha da fonte por período, marca do produto por todas as bases, campos manuais e
o mesmo TACOS em todas as telas."""
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
import pytest

from app import ads_base as AB
from app.api import Api
from app.store import Store
from app import cadastro as CD
from app import tab_ads_base
from app import tab_orcamento as TO
from app.premissas import resolve


def ean(base12: str) -> str:
    s = sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(base12))
    return base12 + str((10 - s % 10) % 10)


E_SILVER, E_KIT, E_COMP, E_OPECO, E_CARSON, E_CAD, E_X = (ean(f"78900000000{i}") for i in range(1, 8))


def _ds(df, **meta):
    return SimpleNamespace(df=pd.DataFrame(df), meta=meta)


def _venda(venda, data, sku, idn, rec, pub=False, grupo="entregue"):
    return dict(venda=venda, data=data, sku=sku, idn=idn, rec=rec, unidades=1.0, publicidade=pub, grupo=grupo, titulo=f"Produto {idn}",
                entrega="Coleta", descontos=0.0, tar_envio=0.0, rec_envio=0.0, tarifa=-rec * 0.15, cancel=0.0, total=rec * 0.85, tipo="Premium",
                outros=0.0, estado="Entregue")


class _Ctx:
    def __init__(self, d: dict, orc: dict | None = None, cadastro: dict | None = None):
        self._d = d
        self.P = resolve({}, {})
        self.orcamento = orc or {}
        self.cadastro = cadastro or {}
        self.semana = None

    def ds(self, t):
        return self._d.get(t)


def _campanhas():
    rows = []
    for de in pd.date_range("2026-09-28", "2026-10-26", freq="7D"):
        rows.append(dict(camp="Silver Plastic [A]", de=de.strftime("%Y-%m-%d"), ate=(de + pd.Timedelta(days=6)).strftime("%Y-%m-%d"),
                         inv=70.0, rec=700.0, vendas=7.0))
    return _ds(rows, de="2026-09-28", ate="2026-11-01")


def _base(orc=None, cadastro=None):
    vendas = [
        _venda("v1", "2026-11-05", E_SILVER, "1", 1000.0, pub=True),
        _venda("v2", "2026-11-06", E_KIT, "2", 333.33),
        _venda("v3", "2026-11-07", E_OPECO, "3", 500.0, pub=True),
        _venda("v4", "2026-11-08", E_CARSON, "4", 200.0),
        _venda("v5", "2026-11-09", E_X, "5", 100.0),
        _venda("v6", "2026-10-15", E_SILVER, "1", 400.0),
    ]
    pedidos = [
        dict(pedido="p1", data="2026-11-05", canal="MERCADO LIVRE", seller="Silver Plastic", ean=E_SILVER, qtde=1, total=999.0),  # valor diferente: não casa
        dict(pedido="p2", data="2026-11-06", canal="MELI FULL", seller="Toyng", ean=E_COMP, qtde=2, total=333.33),  # o kit, pelos componentes
        dict(pedido="p4", data="2026-11-08", canal="MERCADO LIVRE", seller="Carson", ean=E_CARSON, qtde=1, total=200.0),
        dict(pedido="s1", data="2026-11-10", canal="SHOPEE", seller="Silver Plastic", ean=E_SILVER, qtde=4, total=2000.0),
        dict(pedido="a1", data="2026-11-11", canal="AMAZON FULL", seller="Toyng", ean=E_COMP, qtde=2, total=1000.0),
        dict(pedido="a2", data="2026-11-12", canal="AMAZON", seller="Carson", ean=E_CARSON, qtde=1, total=300.0),
        dict(pedido="z9", data="2026-11-30", canal="SHOPEE", seller="Silver Plastic", ean=E_SILVER, qtde=1, total=0.0),
    ]
    ads = [dict(idn="1", camp="Silver Plastic [A]", titulo="Produto 1", inv=200.0, rec=3000.0, vendas=10.0),
           dict(idn="3", camp="Opeco [A]", titulo="Produto 3", inv=100.0, rec=1000.0, vendas=4.0),
           dict(idn="5", camp="1.Em Alta", titulo="Produto 5", inv=50.0, rec=500.0, vendas=2.0),
           dict(idn="9", camp="1.Em Alta", titulo="Sem EAN", inv=5.0, rec=0.0, vendas=0.0)]
    d = {
        "conta_mes": _ds([dict(k="2026-10", rec=8000.0), dict(k="2026-11", rec=10000.0)], de="2026-10-01", ate="2026-11-30"),
        "campanhas": _campanhas(),
        "ads_anuncio": _ds(ads, de="2026-11-01", ate="2026-11-30"),
        "vendas_ml": _ds(vendas, de="2026-10-01", ate="2026-11-30"),
        "pedidos": _ds(pedidos, de="2026-01-01", ate="2026-11-30"),
    }
    orc = orc if orc is not None else TO.normaliza(dict(
        marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"]), dict(nome="Toyng", fornecedores=["Toyng"]), dict(nome="Opeco", fornecedores=[])],
        meses={"2026-11": dict(orcamento={"Silver": {"Shopee": 400}}, gasto={"Silver": {"Shopee": 300}}, receita_ads={"Silver": {"Shopee": 1500}})}))
    return _Ctx(d, orc, cadastro)


# ------------------------------------------------------------------ definições
def test_definicoes_de_acos_tacos_roas():
    x = AB.indicadores(50.0, 1000.0, 5000.0)
    assert x["acos"] == pytest.approx(0.05) and x["tacos"] == pytest.approx(0.01) and x["roas"] == pytest.approx(20.0) and x["share"] == pytest.approx(0.2)
    assert AB.indicadores(None, 1000.0, 5000.0)["tacos"] is None  # gasto que falta não vira zero
    assert AB.indicadores(50.0, None, 5000.0)["acos"] is None


# ------------------------------------------------------------------ fonte por período
def test_mes_com_relatorio_de_anuncios_inteiro_usa_o_relatorio_de_anuncios():
    r = AB.ml_mes(_base(), "2026-11")
    assert r["status"] == "ok" and r["fonte_gasto"] == "Anúncios patrocinados" and r["fonte_fat"] == "Desempenho dos produtos por mês"
    assert r["gasto"] == pytest.approx(355.0) and r["fat"] == pytest.approx(10000.0) and r["tacos"] == pytest.approx(0.0355)


def test_mes_sem_relatorio_de_anuncios_usa_campanhas_repartidas_por_dia():
    r = AB.ml_mes(_base(), "2026-10")
    # semana 28/09–04/10 entra com 4 dias de 7 e semana 26/10–01/11 com 6 de 7
    assert r["status"] == "ok" and r["repartido"] and r["gasto"] == pytest.approx(70 * 4 / 7 + 70 * 3 + 70 * 6 / 7)
    assert r["tacos"] == pytest.approx(r["gasto"] / 8000.0)


def test_cobertura_parcial_da_o_tacos_so_dos_dias_cobertos_e_diz_quais():
    r = AB.ml_periodo(_base(), "2026-10-20", "2026-11-10")  # campanhas até 01/11; vendas exportadas cobrem tudo
    assert r["status"] == "parcial" and r["cob_n"] == 13 and r["n"] == 22 and "13 de 22 dias" in r["nota"]
    assert r["fonte_fat"] == "Vendas (exportação)"
    assert r["fat"] == pytest.approx(0.0)  # nenhuma venda exportada de 20/10 a 01/11: os dias do Ads mandam no denominador
    assert any("Campanhas" in f["texto"] for f in r["faltas"])


def test_periodo_a_um_dia_do_mes_vale_como_o_mes():
    c = _base()
    assert AB.ml_periodo(c, "2026-10-31", "2026-11-30")["tacos"] == pytest.approx(AB.ml_mes(c, "2026-11")["tacos"])


def test_sem_base_de_ads_fica_pendente_com_o_que_exportar():
    r = AB.ml_mes(_base(), "2026-12")
    assert r["status"] == "pendente" and r["tacos"] is None and r["faltas"] and r["faltas"][0]["tipo"] == "Exportar do canal"


# ------------------------------------------------------------------ marca do produto
def test_marca_segue_a_ordem_cadastro_erp_campanha_pedido_casado():
    c = _base(cadastro=dict(produtos=[dict(ean=E_CAD, marca="Silver Plastic"), dict(ean=E_CARSON, marca="")]))
    M = AB.marcas(c)
    assert M[E_SILVER]["marca"] == "Silver" and M[E_SILVER]["origem"] == "fornecedor no ERP"
    assert M[E_OPECO]["marca"] == "Opeco" and M[E_OPECO]["origem"] == "nome da campanha"
    assert M[E_KIT]["marca"] == "Toyng" and M[E_KIT]["origem"] == "pedido do ERP casado com a venda"
    assert M[E_CAD]["marca"] == "Silver" and M[E_CAD]["origem"] == "informada no cadastro"  # o fornecedor digitado vira a marca dele
    assert M[E_CARSON]["marca"] == "Pendente" and "Carson" in M[E_CARSON]["motivo"]
    assert M[E_X]["marca"] == "Pendente" and "fora do ERP" in M[E_X]["motivo"]


def test_casamento_de_pedido_exige_mesmo_dia_mesmo_valor_um_para_um():
    c = _base()
    x = AB.casados(c)
    assert x["e2s"] == {E_KIT: "Toyng"}  # v1 tem valor diferente do p1; v4 casa, mas o EAN já está no ERP
    assert x["precisao"] == pytest.approx(1.0)  # v4 ↔ p4: o EAN da venda está no pedido
    # dois pedidos iguais no mesmo dia: ambíguo, não casa
    c2 = _base()
    c2._d["pedidos"].df = pd.concat([c2._d["pedidos"].df, c2._d["pedidos"].df[c2._d["pedidos"].df.pedido == "p2"].assign(pedido="p2b")])
    assert E_KIT not in AB.casados(c2)["e2s"]


def test_marca_digitada_fora_do_orcamento_fica_como_foi_digitada():
    c = _base(cadastro=dict(produtos=[dict(ean=E_X, marca="Polaroid")]))
    assert AB.marcas(c)[E_X]["marca"] == "Polaroid"


def test_anuncio_sem_ean_pega_a_marca_da_campanha_ou_fica_pendente():
    c = _base()
    assert AB.marca_do_anuncio(c, "9")[0] == "Pendente"  # “1.Em Alta” não tem marca no nome
    assert AB.marca_no_texto(c, "Silver Plastic [B-C]") == "Silver" and AB.marca_no_texto(c, "Silver x Toyng") == ""


# ------------------------------------------------------------------ quadro do mês
def test_quadro_cruza_ml_erp_e_grade_manual():
    q = AB.quadro(_base(), "2026-11")
    C = q["canais"].set_index("canal")
    assert C.at["Mercado Livre", "tacos"] == pytest.approx(0.0355)
    assert C.at["Shopee", "fat"] == pytest.approx(2000.0) and C.at["Shopee", "gasto"] == pytest.approx(300.0)
    assert C.at["Shopee", "tacos"] == pytest.approx(0.15) and C.at["Shopee", "acos"] == pytest.approx(0.2)
    assert C.at["Amazon", "gasto"] != C.at["Amazon", "gasto"] and C.at["Amazon", "situacao"] == "manual"  # NaN: gasto não informado
    M = q["marcas"].set_index(["marca", "canal"])
    assert M.at[("Silver", "Shopee"), "orc"] == pytest.approx(400.0) and M.at[("Silver", "Shopee"), "uso"] == pytest.approx(0.75)
    assert M.at[("Silver", "Mercado Livre"), "gasto"] == pytest.approx(200.0)  # anúncio 1 → EAN → fornecedor → Silver
    assert M.at[("Opeco", "Mercado Livre"), "gasto"] == pytest.approx(100.0)
    assert M.at[("Toyng", "Mercado Livre"), "fat"] == pytest.approx(333.33)  # o kit, pela marca do componente
    assert M.at[("Pendente", "Mercado Livre"), "gasto"] == pytest.approx(55.0)  # E_X na campanha sem marca + anúncio sem EAN
    textos = " | ".join(q["pendencias"].texto)
    assert "gasto de Ads da Amazon" in textos and "fornecedor “Carson”" in textos and "Informe a marca de" in textos
    # TACOS geral só dos canais com gasto conhecido, e diz quanto do faturamento eles cobrem
    T = q["total"]
    assert T["tacos"] == pytest.approx((355 + 300) / (10000 + 2000)) and "Amazon" in T["canais_sem_gasto"]
    assert T["cobertura"] == pytest.approx(12000 / (10000 + 2000 + 1300))


def test_sem_receita_de_ads_manual_nao_ha_acos_e_vira_pendencia():
    orc = TO.normaliza(dict(marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"])], meses={"2026-11": dict(gasto={"Silver": {"Shopee": 300}})}))
    q = AB.quadro(_base(orc=orc), "2026-11")
    C = q["canais"].set_index("canal")
    assert C.at["Shopee", "tacos"] == pytest.approx(0.15) and pd.isna(C.at["Shopee", "acos"])
    assert any("receita de Ads" in t for t in q["pendencias"].texto)


def test_grade_aceita_receita_de_ads_e_cadastro_aceita_marca():
    o = TO.normaliza(dict(marcas=[dict(nome="S")], meses={"2026-11": dict(receita_ads={"S": {"Shopee": "1.500,50"}})}))
    assert o["meses"]["2026-11"]["receita_ads"] == {"S": {"Shopee": 1500.5}}
    c = CD.normaliza(dict(produtos=[dict(ean=E_X, marca=" Polaroid ")]))
    assert c["produtos"][0]["marca"] == "Polaroid"


def test_tela_ads_x_faturamento_monta_com_mes_escolhido():
    c = _base()
    c.semana = "2026-11"
    out = tab_ads_base.build(c)
    ids = [s["id"] for s in out["sections"]]
    assert ids[:3] == ["resumo", "canais", "marcas"] and "pendencias" in ids and "como_ler" in ids
    assert out["extra"]["mes"] == "2026-11"


# ------------------------------------------------------------------ mesmo TACOS em todas as telas (amostra)
@pytest.fixture(scope="module")
def api_amostra(tmp_path_factory):
    return Api(Store(tmp_path_factory.mktemp("ads_base"), Path(__file__).resolve().parents[1] / "sample_data"))


def test_todas_as_telas_usam_o_mesmo_tacos(api_amostra):
    from app import tab_campanhas, tab_semanal, tab_sku

    ctx = api_amostra.ctx()
    cm = AB.ml_meses_completos(ctx)
    assert ctx.P.medidas["tacos"] == pytest.approx(cm["tacos"])
    ap = {r["k"]: r for r in tab_campanhas._aporte_mensal(ctx)}
    for k, r in ap.items():
        assert r["tacos"] == pytest.approx(AB.ml_mes(ctx, k)["tacos"])
    x = tab_sku.dados(ctx)
    pub = ctx.ds("publicacoes").meta
    assert x["tot"]["tacos"] == pytest.approx(AB.tacos_ml(ctx, pub["de"], pub["ate"]))
    for de in ("2026-11-16", "2026-11-23"):
        t = tab_semanal.ctx_tacos_semana(ctx, de)
        r = AB.ml_periodo(ctx, de, (pd.Timestamp(de) + pd.Timedelta(days=6)).strftime("%Y-%m-%d"))
        assert t == (pytest.approx(r["tacos"]) if r["status"] == "ok" else None)
    q = AB.quadro(ctx, "2026-11")
    assert q["canais"].set_index("canal").at["Mercado Livre", "tacos"] == pytest.approx(AB.ml_mes(ctx, "2026-11")["tacos"])


def test_orcamento_monta_com_verba_no_ml_e_marca_sem_custo():
    # regressão: marca com verba no ML e teto vazio (sem custo) não pode quebrar a comparação verba × teto
    orc = TO.normaliza(dict(marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"]), dict(nome="Toyng", fornecedores=["Toyng"]), dict(nome="Opeco")],
                            custo_pct={"Toyng": 40}, margem_min_pct=10,
                            meses={"2026-11": dict(orcamento={"Silver": {"Mercado Livre": 500}, "Toyng": {"Mercado Livre": 100}})}))
    c = _base(orc=orc)
    c.semana = "2026-11"
    out = TO.build(c)
    eco = next(s for s in out["sections"] if s["id"] == "economia")
    linhas = next(b for b in eco["blocks"] if b["type"] == "table")["rows"]
    assert {r["marca"] for r in linhas} >= {"Silver", "Toyng", "Opeco"}
