"""Ofertas do Mercado Ads: avaliação (objetivo × real, empate, verba), plano com datas e avisos em popup."""
import pandas as pd
import pytest

from app import clock
from app import ofertas_ads as OF
from app import tab_orcamento as TO
from test_ads_base import _base, _ds


def _ctx(ofertas=None, orc=None, custo=None):
    orc = orc if orc is not None else TO.normaliza(dict(
        marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"]), dict(nome="Toyng", fornecedores=["Toyng"]), dict(nome="Opeco")],
        custo_pct=custo or {}, meses={"2026-12": dict(orcamento={"Opeco": {"Mercado Livre": 50}})}))
    c = _base(orc=orc)
    # campanhas ativas com objetivo e real conhecidos nas últimas 4 semanas: real ÷ objetivo = 0,5; 0,8; 1,0; e uma pausada (fica de fora)
    rows = []
    for camp, obj, real, status in (("A", 20, 10, "Ativa"), ("B", 20, 16, "Ativa"), ("C", 10, 10, "Ativa"), ("P", 5, 50, "Pausada"),
                                    ("Opeco [A]", 25, 20, "Ativa")):
        rows.append(dict(camp=camp, status=status, orc=100, obj=obj, de="2026-11-23", ate="2026-11-29", inv=200.0, rec=200.0 * real, vendas=5))
    rows.append(dict(camp="Oferta ML", status="Ativa", orc=177, obj=19, de="2026-11-30", ate="2026-12-06", inv=100.0, rec=900.0, vendas=3))
    c._d["campanhas"] = _ds(rows, de="2026-11-23", ate="2026-12-06")
    c.ofertas = dict(ofertas=[OF.normaliza_oferta(o) for o in (ofertas or [])])
    return c


def _of(**kw):
    o = dict(id="o1", nome="Sugerida Opeco", nome_ml="", marca="Opeco", anuncios=["3", "5"], origem={"3": "Opeco [A]", "5": "1.Em Alta"},
             inicio="2026-12-04", fim="2026-12-14", roas_sugerido=10, orcamento_dia=177, bonus=177, roas_alvo=15, bonus_regra="pode", status="avaliando")
    o.update(kw)
    return o


@pytest.fixture(autouse=True)
def _hoje():
    clock.definir("2026-12-04")
    yield
    clock.definir(None)


def test_normaliza_valida_e_aceita_numero_brasileiro():
    o = OF.normaliza_oferta(dict(nome="X", anuncios=["MLB-123", "123", "456"], fim="2026-12-14", inicio="2026-12-04", roas_sugerido="10",
                                 orcamento_dia="1.177,50", roas_alvo="15x", custo_pct="45%"))
    assert o["anuncios"] == ["123", "456"] and o["orcamento_dia"] == pytest.approx(1177.5) and o["custo_pct"] == 45 and o["status"] == "avaliando"
    with pytest.raises(ValueError, match="término vem antes"):
        OF.normaliza_oferta(dict(nome="X", inicio="2026-12-10", fim="2026-12-01", roas_sugerido=10, orcamento_dia=1, roas_alvo=15))
    with pytest.raises(ValueError, match="obrigatório"):
        OF.normaliza_oferta(dict(nome="X", fim="2026-12-14", orcamento_dia=1, roas_alvo=15))


def test_razao_usa_so_campanhas_ativas_com_gasto():
    R = OF.razao_objetivo(_ctx())
    # ativas: A 0,5 · B 0,8 · C 1,0 · Opeco [A] 0,8 · Oferta ML 9/19; a pausada (10x o objetivo) fica de fora
    assert R["suficiente"] and R["n"] == 5 and R["med"] == pytest.approx(0.8)


def test_avaliacao_objetivo_para_o_alvo_e_real_esperado_do_sugerido():
    c = _ctx([_of()])
    av = OF.avaliar(c, OF.salvas(c)[0])
    assert av["obj_rec"] == 19  # 15 ÷ 0,8 = 18,75 → 19
    assert av["real_sug"] == pytest.approx(8.0)  # 10 × 0,8
    assert av["dias"] == 11 and av["gasto_max"] == pytest.approx(177 * 11) and av["bonus_pct"] == pytest.approx(1 / 11)
    assert av["roas_atual"] == pytest.approx((1000 + 500) / (100 + 50))  # anúncios 3 e 5 no relatório
    assert av["veredito"].startswith("Aceitar e mudar o ROAS objetivo para 19x")


def test_empate_usa_sobra_da_marca_e_custo_sobre_o_que_foi_vendido():
    c = _ctx([_of(custo_pct=40)])
    av = OF.avaliar(c, OF.salvas(c)[0])
    sob = av["sob"]
    assert av["empate"] == pytest.approx(1 / (sob["sobra"] - 0.40 * sob["k"]))


def test_sem_poder_mudar_o_roas_recusa_quando_o_real_esperado_cai_muito():
    c = _ctx([_of(bonus_regra="nao_pode", roas_sugerido=9)])
    av = OF.avaliar(c, OF.salvas(c)[0])
    assert av["perde_vs_atual"] and av["veredito"].startswith("Recusar")  # 9 × 0,8 = 7,2x esperado contra 10x de hoje


def test_plano_tem_datas_e_a_devolucao_no_dia_seguinte_ao_fim():
    c = _ctx([_of()])
    ps = OF.passos(c, OF.avaliar(c, OF.salvas(c)[0]))
    dev = [p for p in ps if p["oque"].startswith("Devolver")][0]
    assert dev["quando"] == "2026-12-15" and "1 anúncio para Opeco [A]" in dev["como"] and "1 anúncio para 1.Em Alta" in dev["como"]
    assert [p for p in ps if p["oque"].startswith("Ativar e mudar")][0]["situacao"] == "hoje"


def test_avisos_de_decidir_fim_devolver_roas_e_verba():
    clock.definir("2026-12-13")
    c = _ctx([_of(status="ativa", nome_ml="Oferta ML", roas_usado=19)])
    av = {("oferta-o1-roas" if a["id"].startswith("oferta-o1-roas") else a["id"]): a for a in OF.avisos(c)}
    assert av["oferta-o1-fim"]["nivel"] == "atencao" and "1 anúncio para Opeco [A]" in " ".join(av["oferta-o1-fim"]["fazer"])
    roas = av["oferta-o1-roas"]  # 900 ÷ 100 = 9x real contra alvo 15x
    assert "9,0x" in roas["aconteceu"] and "de 19x para 22x" in roas["fazer"][0]
    # Opeco gastou R$ 100 em novembro (anúncio 3): no ritmo, dezembro fecha em R$ 103, mais de 1,2 × a verba de R$ 50
    assert av["verba-Opeco-2026-12"]["link"] == "orcamento" and "2,1 vezes a verba" in av["verba-Opeco-2026-12"]["aconteceu"]
    clock.definir("2026-12-16")
    c = _ctx([_of(status="ativa")])
    ids = {a["id"]: a for a in OF.avisos(c)}
    assert ids["oferta-o1-devolver"]["nivel"] == "critico"
    c = _ctx([_of(status="ativa", devolvido=True)])
    assert "oferta-o1-devolver" not in {a["id"] for a in OF.avisos(c)}


def test_avisos_vem_do_mais_urgente_para_o_menos():
    clock.definir("2026-12-16")
    c = _ctx([_of(status="ativa"), _of(id="o2", nome="Outra", status="avaliando", fim="2026-12-20")])
    niveis = [a["nivel"] for a in OF.avisos(c)]
    assert niveis == sorted(niveis, key=["critico", "atencao", "info"].index)


def test_tela_de_ofertas_monta_com_e_sem_oferta():
    out = OF.build(_ctx())
    assert out["sections"][-1]["id"] == "vazio"
    out = OF.build(_ctx([_of(custo_pct=40)]))
    sec = [s for s in out["sections"] if s["id"] == "oferta-o1"][0]
    tipos = [b["type"] for b in sec["blocks"]]
    assert tipos[0] == "explain" and "kpis" in tipos and any(b.get("title") == "Plano com datas" for b in sec["blocks"])
