"""Orçamento de Ads por marca × canal: grade, média 3m, faturamento por marca, TACOS e pendências."""
import pandas as pd
import pytest

from app import tab_orcamento as TO


class _DS:
    def __init__(self, df, meta=None):
        self.df, self.meta = df, meta or {}


class _Ctx:
    def __init__(self, orc, datasets=None, semana=None):
        self.orcamento, self._d, self.semana, self.cadastro = orc, datasets or {}, semana, {}

    def ds(self, t):
        return self._d.get(t)


GRADE = dict(canais=["Mercado Livre", "Shopee", "Amazon"],
             marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"]), dict(nome="Opeco", fornecedores=[])],
             meses={"2026-12": dict(orcamento={"Silver": {"Shopee": 3000, "Mercado Livre": 1000}, "Opeco": {"Mercado Livre": 500}}, gasto={}),
                    "2026-11": dict(orcamento={}, gasto={"Silver": {"Shopee": 2400}}),
                    "2026-10": dict(orcamento={}, gasto={"Silver": {"Shopee": 1800}})},
             media_informada={"Silver": {"Shopee": 9999, "Mercado Livre": 600}})


def _ped():
    linhas = []
    for mes in ("2026-09", "2026-10", "2026-11"):
        linhas += [dict(data=f"{mes}-10", canal="SHOPEE", seller="Silver Plastic", ean="1", total=30000.0),
                   dict(data=f"{mes}-11", canal="MERCADO LIVRE", seller="Silver Plastic", ean="1", total=8000.0),
                   dict(data=f"{mes}-11", canal="MELI FULL", seller="Silver Plastic", ean="1", total=2000.0),
                   dict(data=f"{mes}-12", canal="AMAZON", seller="Carson", ean="2", total=900.0)]
    linhas.append(dict(data="2026-12-02", canal="SHOPEE", seller="Silver Plastic", ean="1", total=500.0))
    return _DS(pd.DataFrame(linhas), dict(de="2026-09-10", ate="2026-12-03"))


def test_normaliza_aceita_virgula_e_recusa_negativo_e_mes_invalido():
    out = TO.normaliza(dict(marcas=[dict(nome="Silver", fornecedores="Silver Plastic, Outro")], meses={"2026-12": dict(orcamento={"Silver": {"Shopee": "4.500,00"}})}))
    assert out["marcas"][0]["fornecedores"] == ["Silver Plastic", "Outro"] and out["meses"]["2026-12"]["orcamento"]["Silver"]["Shopee"] == 4500.0
    with pytest.raises(ValueError, match="negativo"):
        TO.normaliza(dict(marcas=[dict(nome="S")], meses={"2026-12": dict(orcamento={"S": {"Shopee": -1}})}))
    with pytest.raises(ValueError, match="inválido"):
        TO.normaliza(dict(marcas=[dict(nome="S")], meses={"2026-13": dict(orcamento={"S": {"Shopee": 1}})}))
    with pytest.raises(ValueError, match="repetida"):
        TO.normaliza(dict(marcas=[dict(nome="S"), dict(nome="s")]))


def test_media_3m_usa_gasto_lancado_e_so_sem_ele_a_media_informada():
    med, fonte = TO.media3(TO.normaliza(GRADE), "2026-12")
    assert med[("Silver", "Shopee")] == pytest.approx((2400 + 1800) / 2) and fonte[("Silver", "Shopee")].startswith("gasto lançado")
    assert med[("Silver", "Mercado Livre")] == 600 and fonte[("Silver", "Mercado Livre")] == "média informada"


def test_faturamento_por_marca_e_canal_soma_contas_do_ml_e_usa_meses_fechados():
    F = TO.faturamento(_Ctx(GRADE, dict(pedidos=_ped())), TO.normaliza(GRADE), "2026-12")
    assert F["meses"] == ["2026-09", "2026-10", "2026-11"]
    assert F["fat3"][("Silver", "Mercado Livre")] == pytest.approx(10000.0)  # ML + Full
    assert F["fat3"][("Silver", "Shopee")] == pytest.approx(30000.0)
    assert F["atual"][("Silver", "Shopee")] == pytest.approx(500.0) and not F["mes_completo"]
    assert F["sem_marca"][("Carson", "Amazon")] == pytest.approx(900.0)


def test_tacos_e_situacao_de_cada_celula_conferidos_a_mao():
    R = TO.calcular(_Ctx(TO.normaliza(GRADE), dict(pedidos=_ped())), "2026-12")["R"].set_index(["marca", "canal"])
    sh = R.loc[("Silver", "Shopee")]
    assert sh.tacos3 == pytest.approx(2100 / 30000) and sh.tacos_prev == pytest.approx(3000 / 30000)
    assert sh.situacao == "Dentro do histórico"  # 10% contra 7%: 1,43×, abaixo do alerta de 1,5×
    ml = R.loc[("Silver", "Mercado Livre")]
    assert ml.tacos3 == pytest.approx(0.06) and ml.tacos_prev == pytest.approx(0.10) and ml.situacao.startswith("TACOS sobe")
    assert ml.precisa == pytest.approx(1000 / 0.06)
    assert R.loc[("Opeco", "Mercado Livre")].situacao.startswith("Pendente")  # sem faturamento: não vira zero nem TACOS infinito


def test_sem_base_de_pedidos_faturamento_fica_pendente():
    R = TO.calcular(_Ctx(TO.normaliza(GRADE)), "2026-12")["R"]
    assert (R.situacao == "Sem base de pedidos: faturamento pendente").all() and R.tacos_prev.isna().all()


def test_sem_orcamento_salvo_usa_o_exemplo_da_imagem():
    x = TO.calcular(_Ctx({}), "2026-12")
    assert x["d"]["exemplo"] and float(x["R"].orcamento.sum()) == 22500 and float(x["R"].media3.sum()) == pytest.approx(18364)


def test_tela_monta_sem_quebrar_com_e_sem_pedidos():
    for ds in (None, dict(pedidos=_ped())):
        out = TO.build(_Ctx(TO.normaliza(GRADE), ds, semana="2026-12"))
        assert any(s["id"] == "distribuicao" for s in out["sections"]) and out["extra"]["orcamento"]["mes"] == "2026-12"
