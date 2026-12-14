"""Vendas do Mercado Livre: leitura (sem dados do comprador), repartição de pacotes, taxas medidas e teto de Ads por marca."""
from types import SimpleNamespace

import pandas as pd
import pytest

from app import tab_orcamento as TO
from app import vendas_ml as VML
from app.parsers import detect
from app.premissas import resolve

CAB = ["N.º de venda", "Data de venda", "Estado", "Pacote de diversos produtos", "Unidades", "Receita por produtos (BRL)",
       "Receita por acréscimo no preço (pago pelo comprador)", "Taxa de parcelamento equivalente ao acréscimo", "Tarifa de venda e impostos (BRL)",
       "Receita por envio (BRL)", "Tarifas de envio (BRL)", "Custo por diferenças nas medidas e no peso do pacote", "Descontos e bônus",
       "Cancelamentos e reembolsos (BRL)", "Total (BRL)", "Mês de faturamento das suas tarifas", "Venda por publicidade", "SKU", "# de anúncio",
       "Título do anúncio", "Variação", "Preço unitário de venda do anúncio (BRL)", "Tipo de anúncio", "Comprador", "CPF", "Endereço", "Forma de entrega"]
EAN = "7591543135210"


def L(venda, estado, un, rec, tar, env, desc, canc, total, sku, anuncio, preco, tipo, entrega, pub=""):
    v = lambda x: "" if x is None else str(x)
    return [venda, "3 de dezembro de 2026 13:47 hs.", estado, "", str(un), v(rec), "", "", v(tar), "", v(env), "", v(desc), v(canc), v(total),
            "novembro 2026", pub, sku, anuncio, "Produto", "", v(preco), tipo, "FULANO DE TAL", "123.456.789-00", "Rua X, 1", entrega]


def _rows():
    return [["Neste relatório você encontra..."], [None], ["Vendas", None, None, "Publicidade"], CAB,
            L("1", "Entregue", 1, 100.0, -16.0, -20.0, None, None, 64.0, EAN, "MLB111", 100.0, "Premium", "Coleta do Mercado Envios", "Sim"),
            L("2", "Pacote de 2 produtos", "", 50.0, -10.0, None, None, None, 35.0, "", "", "", "", ""),
            L("3", "Entregue", 1, None, None, None, None, None, None, EAN, "MLB111", 30.0, "Premium", "Coleta do Mercado Envios"),
            L("4", "Entregue", 2, None, None, None, None, None, None, "7908821503393", "MLB222", 10.0, "Clássico", "Coleta do Mercado Envios"),
            L("5", "Cancelada pelo comprador", 1, 40.0, 0.0, None, None, -40.0, 0.0, EAN, "MLB111", 40.0, "Premium", ""),
            L("6", "Entregue", 1, 30.0, -8.0, None, 9.0, None, 31.0, EAN, "MLB111", 30.0, "Premium", "Mercado Envios Flex"),
            L("7", "Entregue", 1, 200.0, -30.0, -25.0, None, None, 135.0, EAN, "MLB111", 200.0, "Premium", "Mercado Envios Full")]


def _ds():
    return detect([("Vendas BR", _rows())], "Vendas_BR_Mercado_Libre.xlsx")


def test_reconhece_e_nao_le_dados_do_comprador():
    ds = _ds()
    assert ds.type == "vendas_ml" and len(ds.df) == 6  # 4 vendas soltas + 2 produtos do pacote; a linha-mãe não vira produto
    assert not any(w in c for c in ds.df.columns for w in ("comprador", "cpf", "endereco"))
    assert not ds.df.astype(str).apply(lambda s: s.str.contains("FULANO|123.456")).any().any()


def test_pacote_reparte_o_dinheiro_pelo_preco_vezes_unidades():
    d = _ds().df.set_index("venda")
    assert d.loc["3", "rec"] == pytest.approx(30.0) and d.loc["4", "rec"] == pytest.approx(20.0)  # pesos 30 e 2 × 10
    assert d.loc["3", "tarifa"] == pytest.approx(-6.0) and d.loc["4", "total"] == pytest.approx(14.0)
    assert d.loc["3", "pacote"] == "2"


def test_totais_batem_com_o_arquivo_e_deducao_sem_coluna_vira_outros():
    ds = _ds()
    for k in ("rec", "tarifa", "tar_envio", "descontos", "cancel", "total"):
        assert ds.df[k].sum() == pytest.approx(ds.meta["raw_totals"][k])
    d = ds.df.set_index("venda")
    assert d.loc["7", "outros"] == pytest.approx(-10.0)  # 200 − 30 − 25 = 145, mas o Total é 135
    assert d.loc["1", "outros"] == pytest.approx(0.0)
    assert d.loc["5", "grupo"] == "cancelada" and d.loc["1", "data"] == "2026-12-03" and d.loc["1", "idn"] == "111"


class _Ctx:
    def __init__(self, ds, saved=None, pedidos=None, ads=None, orc=None):
        self._d = {"vendas_ml": ds}
        if pedidos is not None:
            self._d["pedidos"] = pedidos
        if ads is not None:
            self._d["ads_anuncio"] = ads
        self.P = resolve(saved or {}, {})
        self.cadastro, self.orcamento, self.semana = {}, orc or {}, None

    def ds(self, t):
        return self._d.get(t)


def test_flex_sem_custo_informado_nao_transforma_bonus_em_lucro():
    L1 = VML.linhas(_Ctx(_ds())).set_index("venda")
    assert L1.loc["6", "frete_liq"] == pytest.approx(0.0)  # bônus de 9 consumido pela sua entrega
    L2 = VML.linhas(_Ctx(_ds(), dict(custo_flex_unit=5))).set_index("venda")
    assert L2.loc["6", "frete_liq"] == pytest.approx(-9.0 + 5.0)  # com custo informado: −bônus + custo
    assert L1.loc["1", "frete_liq"] == pytest.approx(20.0)


def test_taxas_por_ean_usam_so_entregues_e_faixa_quando_ha_poucas_vendas():
    VM = VML.medidas(_Ctx(_ds()))
    m = VM["ean"][EAN]  # entregues: vendas 1, 3, 6, 7 → receita 100 + 30 + 30 + 200 = 360
    assert m["n"] == 4 and m["tarifa"] == pytest.approx((16 + 6 + 8 + 30) / 360)
    # outros: venda 7 desconta 10 sem coluna; o pacote (50 − 10 = 40, Total 35) desconta 5, e 3 deles cabem ao produto da venda 3
    assert m["frete"] == pytest.approx((20 + 0 + 0 + 25) / 4) and m["outros"] == pytest.approx((10 + 3) / 360)
    assert m["canc"] == pytest.approx(40 / 400)
    t, fonte = VML.taxa_do_produto(VM, EAN, 90.0)
    assert fonte == "vendas do ML (4 entregues)"
    t2, fonte2 = VML.taxa_do_produto(VM, "7908821503393", 10.0)  # 1 venda só: vai para a faixa de preço
    assert fonte2 == "vendas do ML, faixa até R$ 29"


def test_economia_por_marca_e_teto_de_ads_conferidos_a_mao():
    ped = SimpleNamespace(df=pd.DataFrame([dict(ean=EAN, seller="Silver Plastic", data="2026-11-10", canal="MERCADO LIVRE", total=100.0, codigo="X")]), meta={})
    ads = SimpleNamespace(df=pd.DataFrame([dict(idn="111", inv=36.0, titulo="Produto")]), meta=dict(de="2026-12-01", ate="2026-12-31"))
    orc = TO.normaliza(dict(marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"])], custo_pct={"Silver": 30}, margem_min_pct=10,
                            meses={"2026-12": dict(orcamento={"Silver": {"Mercado Livre": 50}})}))
    ctx = _Ctx(_ds(), pedidos=ped, ads=ads, orc=orc)
    eco = TO.economia_ml(ctx, orc, TO.ads_ml_por_marca(ctx, orc))
    s = eco["E"].set_index("marca").loc["Silver"]
    ef = 100 + 30 + 40 - 40 + 30 + 200  # receita efetiva do EAN: cancelada sai
    bruta = ef + 40  # venda bruta: a cancelada conta (mesma base do TACOS em todas as telas)
    liq = 64 + 21 + 0 + (31 - 9) + 135  # Total, sem o bônus do Flex
    assert s.efetiva == pytest.approx(ef) and s.receita == pytest.approx(bruta)
    assert s.sobra == pytest.approx((liq - 0.13 * ef) / bruta)  # por R$ de venda bruta
    assert s.tacos == pytest.approx(36 / bruta) and s.custo_max == pytest.approx(s.sobra - 36 / bruta)
    # custo e margem mínima valem sobre o que foi vendido de fato: entram multiplicados por efetiva ÷ bruta
    assert s.teto == pytest.approx(s.sobra - (0.30 + 0.10) * ef / bruta)


def test_normaliza_recusa_custo_de_100_por_cento():
    with pytest.raises(ValueError, match="não deixa nada"):
        TO.normaliza(dict(marcas=[dict(nome="S")], custo_pct={"S": 100}))
