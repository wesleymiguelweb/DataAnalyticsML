"""Custo por código: leitura da tabela de preço, conta do equilíbrio de Ads, busca por código, vínculos e controle do investimento.

Cada conta é conferida contra um valor feito à mão ou contra a definição escrita por extenso no teste, não contra o próprio código.
Os dados de Ads e de publicações são sintéticos, com resposta conhecida de antemão."""
import io
import math
from pathlib import Path

import numpy as np
import openpyxl
import pandas as pd
import pytest

from app import custos, parsers
from app.api import Api, ApiError
from app.ctx import Ctx
from app.parsers import Dataset, ParseError
from app.store import Store

ORIGINAL = Path("/tmp/plasti/original.xlsx")   # tabela real do usuário: só roda onde ela existe
PCT = dict(imp=0.13, op=0.12, mkt=0.17, contrib=0.05, fre=0.02, emb=0.03)
ITENS = [  # ean, sku opeco, sku marca, descrição, S
    (7000000000011, "55_11", "11", "COPO ALFA 200 ML (10 x 10)", 5.00),
    (7000000000028, "55_22", "22", "POTE BETA 500 ML (10 x 10)", 10.00),
    (7000000000035, "55_33", "33", "FORMA GAMA 1000 ML (10 x 10)", 20.00),
    ("7000000000042", "55_44", "44", "COLHER DELTA PRATA (40 x 25)", 28.40),
]


def tabela_xlsx(itens=ITENS, pcts=PCT, acrescimo="+ R$ 12,00", com_pct=True, cabecalho=" EAN OPECO") -> bytes:
    """Mesmo desenho da tabela do fornecedor: avisos no alto, cabeçalho, linha de percentuais, itens."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Tabela de Preço"
    ws["D2"] = "LEIA COM ATENÇÃO - TABELA DE CÁLCULO DE PREÇO POR CANAL"
    ws["B4"] = "OBS1: preencha o valor de varejo pretendido"
    head = [cabecalho, "SKU OPECO", "VARIAÇÃO OPECO", "EAN MARCA", "SKU MARCA", "NCM", "DESCRIÇÃO", "ATACADO TABELA", None, "VALOR LIQUIDO DA OPERAÇÃO", None,
            "% IMPOSTOS", "% OPERAÇÃO", "% MKT PLACES", "% CONTRIBUIÇÃO", "% FRETE", "% EMB", "VAREJO PRETENDIDO (Preço Portal)", "MERCADO LIVRE / B2W / MAGALU"]
    for j, h in enumerate(head, 2):
        ws.cell(16, j, h)
    if com_pct:
        for j, k in zip(range(13, 19), ("imp", "op", "mkt", "contrib", "fre", "emb")):
            ws.cell(17, j, pcts[k])
    ws.cell(17, 20, acrescimo)
    soma = sum(pcts.values())
    for i, (ean, sku, skum, desc, S) in enumerate(itens):
        r = 19 + i
        ws.cell(r, 2, ean)
        ws.cell(r, 3, sku)
        ws.cell(r, 4, "Cristal")
        ws.cell(r, 5, ean)
        ws.cell(r, 6, skum)
        ws.cell(r, 7, 39241000)
        ws.cell(r, 8, desc)
        ws.cell(r, 11, S * (1 - soma))
        ws.cell(r, 19, S)
        ws.cell(r, 20, S + 12)
    ws.cell(19 + len(itens), 2, 7999999999999)   # linha sem preço de varejo: não é item
    ws.cell(19 + len(itens), 8, "ITEM SEM PREÇO")
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def ads_df(rows):
    cols = ["camp", "id", "idn", "titulo", "status", "de", "ate", "imp", "cli", "inv", "rec", "vd", "vi", "vendas", "rec_d", "rec_i"]
    out = []
    for camp, i, titulo, cli, inv, vendas, rec in rows:
        out.append([camp, f"MLB{i}", str(i), titulo, "Ativo", "2026-11-01", "2026-11-30", cli * 10, cli, inv, rec, vendas, 0, vendas, rec, 0.0])
    return pd.DataFrame(out, columns=cols)


def pub_df(rows):
    cols = ["id", "titulo", "status", "variacao", "sku", "qual", "exp", "vis", "vendas", "comp", "uni", "rec", "op", "ruins", "boas"]
    return pd.DataFrame([[f"MLB{i}", t, "Ativo", "", sku, "x", "x", 100.0, 1.0, 1.0, 1.0, 10.0, 0.0, 0.0, 0.0] for i, t, sku in rows], columns=cols)


ADS = [  # camp, idn, título, cliques, investimento, vendas, receita
    ("Camp 1", 5000001001, "Copo Alfa 200 ml kit", 200, 10.0, 5.0, 85.0),               # ligado por SKU ao item 0 (T=17): custo/venda 2,00
    ("Camp 1", 5000001002, "Pote Beta 500 ml c/ tampa", 150, 20.0, 4.0, 88.0),           # ligado à mão ao item 1 (T=22): custo/venda 5,00
    ("Camp 2", 5000001003, "Forma Gama 1000 ml c/ tampa", 90, 3.0, 3.0, 75.0),           # sem vínculo, preço médio 25 (na faixa): custo/venda 1,00
    ("Camp 2", 5000001004, "Polaroid câmera instantânea", 40, 60.0, 1.0, 500.0),         # fora da faixa, sem vínculo
    ("Camp 2", 5000001005, "Produto sem venda e muito clique", 120, 8.0, 0.0, 0.0),      # sem venda, 120 cliques
    ("Camp 2", 5000001006, "Produto sem venda e pouco clique", 10, 2.0, 0.0, 0.0),       # sem venda, 10 cliques
    ("Camp 3", 5000001003, "Forma Gama 1000 ml c/ tampa", 10, 1.0, 0.0, 0.0),            # o mesmo anúncio em outra campanha: soma no anúncio
]
PUBS = [(5000001001, "Copo Alfa 200 ml kit", "7000000000011"), (5000001002, "Pote Beta 500 ml c/ tampa", "ABC"), (5000001003, "Forma Gama 1000 ml c/ tampa", ""), (5000001004, "Polaroid câmera instantânea", "")]


@pytest.fixture()
def api(tmp_path):
    st = Store(tmp_path / "estado", None)
    a = Api(st)
    a.upload(tabela_xlsx(), "tabela.xlsx")
    st.put(Dataset("ads_anuncio", ads_df(ADS), dict(file="ads.xlsx", de="2026-11-01", ate="2026-11-30", raw_totals={}, report_totals=None)), dict(origem="enviado", em=None))
    st.put(Dataset("publicacoes", pub_df(PUBS), dict(file="pub.xlsx", de="2026-10-31", ate="2026-11-30", raw_totals={}, report_totals=None)), dict(origem="enviado", em=None))
    a.clear()
    return a


def ctx_de(a, **prem):
    if prem:
        a.store.premissas.save({**a.store.premissas.data, **prem})
    return Ctx(a.store)


def eq_ref(S, A=12.0, prov=1, c=0.165, ml=7.15, out=0.0, pc=PCT):  # padrões do print de 03/12: Premium 16,5%, ML R$ 7,15
    """Equilíbrio escrito por extenso: repasse + reserva da tabela − comissão sobre o preço final − custo do ML − outros."""
    T = S + A
    return A + prov * (pc["mkt"] + pc["fre"]) * S - c * T - ml - out


# ------------------------------------------------------------------ leitura da tabela
def test_tabela_e_reconhecida_e_lida():
    ds = parsers.detect(parsers.read_sheets(tabela_xlsx(), "t.xlsx"), "t.xlsx")
    assert ds.type == "tabela_preco"
    assert len(ds.df) == 4                                   # a linha sem varejo pretendido não é item
    assert ds.meta["pcts"] == pytest.approx(PCT)
    assert ds.meta["acrescimo"] == 12.0 and ds.meta["acrescimo_fonte"] == "tabela"
    assert list(ds.df.ean) == ["7000000000011", "7000000000028", "7000000000035", "7000000000042"]   # número e texto viram o mesmo texto
    assert ds.df.sku_opeco.tolist()[0] == "55_11" and ds.df.sku_marca.tolist()[0] == "11"
    assert math.fsum(ds.df.S) == pytest.approx(ds.meta["raw_totals"]["S"]) == pytest.approx(5 + 10 + 20 + 28.4)
    assert ds.df.liquido.tolist() == pytest.approx([s * 0.48 for s in (5, 10, 20, 28.4)])


def test_acrescimo_com_outro_valor_e_sem_texto():
    assert parsers.detect(parsers.read_sheets(tabela_xlsx(acrescimo="+ R$ 9,50"), "t.xlsx"), "t.xlsx").meta["acrescimo"] == 9.5
    ds = parsers.detect(parsers.read_sheets(tabela_xlsx(acrescimo=None), "t.xlsx"), "t.xlsx")
    assert ds.meta["acrescimo"] == 12.0 and ds.meta["acrescimo_fonte"] == "padrão"   # sem texto: padrão declarado, não inventado em silêncio


def test_tabela_sem_percentuais_nao_vira_zero():
    with pytest.raises(ParseError, match="percentuais"):
        parsers.detect(parsers.read_sheets(tabela_xlsx(com_pct=False), "t.xlsx"), "t.xlsx")


@pytest.mark.skipif(not ORIGINAL.exists(), reason="tabela real não está nesta máquina")
def test_tabela_real_confere_com_a_coluna_k():
    ds = parsers.detect(parsers.read_sheets(ORIGINAL.read_bytes(), "o.xlsx"), "o.xlsx")
    assert len(ds.df) == 59 and ds.df.S.min() == pytest.approx(2.07622, abs=1e-5) and ds.df.S.max() == pytest.approx(28.40158, abs=1e-5)
    soma = sum(ds.meta["pcts"].values())
    assert soma == pytest.approx(0.52)
    assert (ds.df.S * (1 - soma) - ds.df.liquido).abs().max() < 1e-9      # S × 48% = coluna K em todos os 59 itens


# ------------------------------------------------------------------ a conta
def test_equilibrio_do_primeiro_item_bate_com_a_mao(api):
    ctx = ctx_de(api)
    r = custos.calcular(dict(S="7.60914"), custos.modelo(ctx))
    # 12 + 0,19 × 7,60914 − 0,165 × 19,60914 − 7,15 = 3,0602285 (feito na mão)
    assert r["equilibrio"] == pytest.approx(3.0602285, abs=1e-6)
    assert r["T"] == pytest.approx(19.60914) and r["liquido"] == pytest.approx(7.60914 * 0.48)
    assert r["acos_eq"] == pytest.approx(3.0602285 / 19.60914) and r["roas_eq"] == pytest.approx(19.60914 / 3.0602285)
    assert r["teto"] == pytest.approx(3.0602285 / 2) and r["fontes"]["tipo"] == "padrão"
    assert sum(x["valor"] for x in r["linhas"]) == pytest.approx(7.60914 * 0.52)
    assert [x["k"] for x in r["linhas"]] == ["imp", "op", "mkt", "contrib", "fre", "emb"]


@pytest.mark.parametrize("S", [2.08, 7.15, 12.5, 28.4])
@pytest.mark.parametrize("prov,tipo,ml,out", [(1, "premium", 6.65, 0), (0, "premium", 6.65, 0), (1, "classico", 5.65, 0), (0, "classico", 7.75, 0.5), (1, "premium", 6.25, 1.0)])
def test_equilibrio_acompanha_a_definicao(api, S, prov, tipo, ml, out):
    mod = custos.modelo(ctx_de(api))
    c = mod["com"][tipo]
    r = custos.calcular(dict(S=str(S), prov="sim" if prov else "nao", tipo=tipo, custo_ml=str(ml), outros=str(out)), mod)
    assert r["equilibrio"] == pytest.approx(eq_ref(S, prov=prov, c=c, ml=ml, out=out))
    # a função de vetor usada no controle dá o mesmo número que a conta de um item
    v = custos.eq_de_T(np.array([S + 12.0]), 12.0, PCT, float(prov), c, ml, out)[0]
    assert v == pytest.approx(r["equilibrio"])


def test_provisao_nao_derruba_o_equilibrio_pela_reserva(api):
    mod = custos.modelo(ctx_de(api))
    com, sem = (custos.calcular(dict(S="10", prov=p), mod)["equilibrio"] for p in ("sim", "nao"))
    assert com - sem == pytest.approx(0.19 * 10)


def test_situacao_do_item_nos_limites():
    assert custos.situacao(3.0, 1.5, 1.5)[0] == "Dentro do objetivo"           # igual ao objetivo ainda é objetivo
    assert custos.situacao(3.0, 1.5, 1.5001)[0] == "Entre objetivo e equilíbrio"
    assert custos.situacao(3.0, 1.5, 3.0)[0] == "Entre objetivo e equilíbrio"  # igual ao equilíbrio ainda empata
    assert custos.situacao(3.0, 1.5, 3.01)[0] == "Acima do equilíbrio"
    assert custos.situacao(0.0, 0.0, 1.0)[0] == "Sem equilíbrio" and custos.situacao(-1.0, 0.0, None)[0] == "Sem equilíbrio"
    assert custos.situacao(3.0, 1.5, None)[0] == "Falta o custo de Ads por venda"


def test_preco_em_que_o_equilibrio_zera():
    z = custos.preco_zero(12.0, PCT, 0.0, 0.165, 7.15, 0.0)
    assert z["valor"] == pytest.approx((12 - 7.15) / 0.165)                  # 29,39: acima disso a comissão come o repasse
    assert eq_ref(z["valor"] - 12, prov=0) == pytest.approx(0, abs=1e-9)
    z2 = custos.preco_zero(12.0, PCT, 1.0, 0.165, 7.15, 0.0)                 # reserva (19%) maior que a comissão (16,5%): nunca zera para preços positivos
    assert z2["valor"] < 0 and "qualquer preço" in z2["texto"]


def test_calculo_manual_sem_tabela_pede_o_que_falta(tmp_path):
    a = Api(Store(tmp_path / "s", None))
    r = a.custo_calc(dict(S="10"))
    assert r["ok"] is False and "percentuais" in r["avisos"][0] and "acréscimo" in r["avisos"][0]
    full = a.custo_calc(dict(S="10", acrescimo="12", pcts=dict(imp="13", op="12", mkt="17", contrib="5", fre="2", emb="3"), prov="sim"))
    assert full["ok"] and full["equilibrio"] == pytest.approx(eq_ref(10.0)) and full["fontes"]["pcts"] == "digitado" and full["fontes"]["S"] == "digitado"
    t = a.custo_calc(dict(T="22", acrescimo="12", pcts=dict(imp="13", op="12", mkt="17", contrib="5", fre="2", emb="3")))
    assert t["S"] == pytest.approx(10.0)                                     # preço final informado: S = T − acréscimo


def test_percentuais_digitados_substituem_os_da_tabela(api):
    r = api.custo_calc(dict(codigo="7000000000011", pcts=dict(mkt="20")))
    assert r["fontes"]["pcts"] == "digitado" and r["linhas"][2]["pct"] == pytest.approx(0.20)
    assert r["liquido"] == pytest.approx(5 * (1 - 0.55))


# ------------------------------------------------------------------ premissas provisórias
def test_valores_padrao_marcam_o_resultado_como_provisorio(api):
    ctx = ctx_de(api)
    m = custos.modelo(ctx)
    assert len(m["provisorio"]) == 4 and m["fontes"]["comissao_premium"] == "padrão"
    r = custos.calcular(dict(S="10"), m)
    assert any("provisório" in x for x in r["avisos"])
    ctx2 = ctx_de(api, tp_tipo_padrao="classico", tp_comissao_classico_pct=12, tp_custo_ml_unit=6.0, tp_provisao="nao")
    assert custos.modelo(ctx2)["provisorio"] == []
    assert custos.modelo(ctx2)["com"]["classico"] == pytest.approx(0.12)


# ------------------------------------------------------------------ busca por código
def test_busca_por_cada_codigo_e_por_descricao(api):
    ctx = ctx_de(api)
    for q, campo in (("7000000000011", "EAN OPECO"), ("55_11", "SKU OPECO"), ("5511", "SKU OPECO"), ("11", "SKU MARCA")):
        r = custos.buscar(ctx, q)
        assert len(r) == 1 and r[0]["ean"] == "7000000000011" and r[0]["como"] == campo, q
    r = custos.buscar(ctx, "forma gama")
    assert [x["ean"] for x in r if x["tipo"] == "item"] == ["7000000000035"]              # a descrição acha o item
    assert [x["anuncio"]["idn"] for x in r if x["tipo"] == "anuncio"] == ["5000001003"]    # e o título acha o anúncio que gastou, para ligar os dois
    assert custos.buscar(ctx, "inexistente xyz") == [] and custos.buscar(ctx, "") == []


def test_codigo_desconhecido_vira_erro_claro(api):
    with pytest.raises(ApiError) as e:
        api.custo_calc(dict(codigo="0000000000000"))
    assert e.value.status == 404


def test_busca_por_numero_e_titulo_de_anuncio(api):
    ctx = ctx_de(api)
    r = custos.buscar(ctx, "MLB5000001001")
    assert r[0]["tipo"] == "item" and r[0]["ean"] == "7000000000011" and r[0]["anuncio"]["metodo"].startswith("SKU do anúncio")   # ligado pelo SKU
    r = custos.buscar(ctx, "5000001003")
    assert r[0]["tipo"] == "anuncio" and r[0]["anuncio"]["inv"] == pytest.approx(4.0) and r[0]["anuncio"]["sugestoes"][0]["ean"] == "7000000000035"
    r = custos.buscar(ctx, "polaroid")
    assert r[0]["tipo"] == "anuncio" and r[0]["anuncio"]["sugestoes"] == []                                                          # sem parecido: não inventa sugestão


# ------------------------------------------------------------------ vínculos
def test_vinculo_manual_liga_recusa_e_desfaz(api):
    assert custos.elos(ctx_de(api))["5000001001"]["i"] == 0 and "5000001002" not in custos.elos(ctx_de(api))
    api.elo_set("MLB5000001002", "7000000000028")
    e = custos.elos(ctx_de(api))["5000001002"]
    assert e["i"] == 1 and e["metodo"] == "vínculo do analista"
    api.elo_set("5000001001", "-")                                                                  # o analista recusa o vínculo automático
    assert custos.elos(ctx_de(api))["5000001001"]["i"] is None
    api.elo_set("5000001001", "")
    assert custos.elos(ctx_de(api))["5000001001"]["i"] == 0                                         # desfeito: volta ao SKU
    with pytest.raises(ApiError) as err:
        api.elo_set("5000001003", "9999999999999")
    assert err.value.status == 400
    with pytest.raises(ApiError):
        api.elo_set("abc", "7000000000011")
    est = api.estado_json()
    assert est["elos"] == {"5000001002": "7000000000028"}
    api.store.elos.save({})
    api.estado_restaurar(est)
    assert api.store.elos.data == {"5000001002": "7000000000028"}


def test_sugestao_respeita_cor_e_medida(api):
    ctx = ctx_de(api)
    assert custos.sugerir(ctx, "Colher Delta Prata kit 40 unidades")[0]["ean"] == "7000000000042"
    assert custos.sugerir(ctx, "Colher Delta Dourada")[:1] == []                              # cor diferente nunca casa
    assert custos.sugerir(ctx, "Pote Beta 900 ml") == [] or custos.sugerir(ctx, "Pote Beta 900 ml")[0]["nota"] < custos.sugerir(ctx, "Pote Beta 500 ml")[0]["nota"]


# ------------------------------------------------------------------ controle do investimento
def test_situacao_de_cada_anuncio(api):
    api.elo_set("5000001002", "7000000000028")
    ctx = ctx_de(api, tp_ads_venda_unit=2.0)
    C = custos.controle(ctx)
    L = C["L"].set_index("idn")
    assert C["clq"] == 99                                                        # ln(0,05) ÷ ln(0,97) = 98,4 → 99 cliques
    eq0, eq1, eq3 = (2.57 + 0.025 * T for T in (17.0, 22.0, 25.0))               # 12 + 0,19(T−12) − 0,165T − 7,15: Premium 16,5%, ML 7,15, provisão
    assert L.loc["5000001001", "equil"] == pytest.approx(eq_ref(5.0)) == pytest.approx(eq0)
    assert L.loc["5000001001", "cps"] == pytest.approx(2.0) and L.loc["5000001001", "sit"] == "Entre objetivo e equilíbrio"   # 2,00 > objetivo 1,705
    assert L.loc["5000001002", "equil"] == pytest.approx(eq1) and L.loc["5000001002", "sit"] == "Acima do equilíbrio"          # 5,00 > 3,51
    assert L.loc["5000001003", "ref"] == "preço médio na faixa" and L.loc["5000001003", "inv"] == pytest.approx(4.0) and L.loc["5000001003", "vendas"] == 3
    assert L.loc["5000001003", "T"] == pytest.approx(25.0) and L.loc["5000001003", "equil"] == pytest.approx(eq3)
    assert L.loc["5000001003", "cps"] == pytest.approx(4.0 / 3) and L.loc["5000001003", "sit"] == "Dentro do objetivo"   # 1,33 ≤ objetivo (3,57 ÷ 2 = 1,785)
    assert L.loc["5000001004", "sit"] == "Fora da faixa da tabela" and not np.isfinite(L.loc["5000001004", "T"])
    assert L.loc["5000001005", "sit"] == "Sem venda, cliques ≥ mínimo" and L.loc["5000001006", "sit"] == "Sem venda, poucos cliques"


def test_total_investido_fecha_por_situacao_e_por_campanha(api):
    ctx = ctx_de(api)
    C = custos.controle(ctx)
    total = sum(r[4] for r in ADS)
    assert float(C["L"].inv.sum()) == pytest.approx(total) == pytest.approx(104.0)
    assert float(C["L"].groupby("sit").inv.sum().sum()) == pytest.approx(total)           # nenhuma situação perde ou duplica dinheiro
    j = api.tab("custos")
    sec = next(s for s in j["sections"] if s["id"] == "controle")
    camp = next(b for b in sec["blocks"] if b["type"] == "table" and b["title"].startswith("Campanhas"))
    assert sum(r["inv"] for r in camp["rows"]) == pytest.approx(total)
    for r in camp["rows"]:                                                                 # cada R$ da campanha cai em exatamente uma coluna
        assert r["dentro"] + r["acima"] + r["corte"] + r["poucos"] + r["sem"] == pytest.approx(r["inv"])
    sit = next(b for b in sec["blocks"] if b["type"] == "table" and b["title"].startswith("Investimento por situação"))
    assert sum(r["inv"] for r in sit["rows"]) == pytest.approx(total) and sum(r["pct"] for r in sit["rows"]) == pytest.approx(1.0)


def test_anuncio_em_duas_campanhas_soma_no_anuncio(api):
    L = custos.controle(ctx_de(api))["L"].set_index("idn")
    assert L.loc["5000001003", "inv"] == pytest.approx(3.0 + 1.0) and L.loc["5000001003", "camps"] == "Camp 2, Camp 3"


def test_mudar_premissa_muda_a_situacao(api):
    api.elo_set("5000001002", "7000000000028")
    base = custos.controle(ctx_de(api))["L"].set_index("idn")
    assert base.loc["5000001002", "sit"] == "Acima do equilíbrio"
    # com ML de R$ 2 e Clássico a 10% o equilíbrio sobe e o anúncio passa a empatar
    api.store.premissas.save(dict(tp_tipo_padrao="classico", tp_comissao_classico_pct=10, tp_custo_ml_unit=2.0))
    novo = custos.controle(Ctx(api.store))["L"].set_index("idn")
    assert novo.loc["5000001002", "equil"] == pytest.approx(eq_ref(10.0, c=0.10, ml=2.0)) and novo.loc["5000001002", "sit"] == "Entre objetivo e equilíbrio"
    api.store.premissas.save(dict(tp_provisao="nao"))
    sem_prov = custos.controle(Ctx(api.store))["L"].set_index("idn")
    assert base.loc["5000001001", "equil"] - sem_prov.loc["5000001001", "equil"] == pytest.approx(0.19 * 5.0)


def test_alerta_de_preco_diferente_da_tabela(api):
    api.elo_set("5000001002", "7000000000028")                       # preço realizado 88/4 = 22 = T do item: sem alerta
    L = custos.controle(ctx_de(api))["L"].set_index("idn")
    assert not L.loc["5000001002", "alerta_preco"]
    api.elo_set("5000001004", "7000000000042")                       # preço realizado 500 contra T = 40,4: alerta
    L = custos.controle(ctx_de(api))["L"].set_index("idn")
    assert L.loc["5000001004", "alerta_preco"] and L.loc["5000001004", "div"] == pytest.approx(500 / 40.4 - 1)
    assert L.loc["5000001004", "ref"] == "item da tabela" and L.loc["5000001004", "T"] == pytest.approx(40.4)   # o veredito usa o preço da tabela, não o realizado


def test_custo_de_ads_medido_nas_campanhas_de_ticket_parecido(api):
    # campanha “Barata”: 40 anúncios, cada um com R$ 2 de gasto e 1 venda de R$ 25 (ticket 25 está na faixa 17 a 40,4)
    linhas = [("Barata", 5000002000 + i, f"Item barato {i}", 10, 2.0, 1.0, 25.0) for i in range(40)]
    api.store.put(Dataset("ads_anuncio", ads_df(linhas + ADS), dict(file="ads.xlsx", de="2026-11-01", ate="2026-11-30", raw_totals={}, report_totals=None)), dict(origem="enviado", em=None))
    ref = custos.ads_ref(ctx_de(api), 17.0, 40.4)
    assert "Barata" in ref["campanhas"] and ref["ok"]
    sel = [c for c in ref["campanhas"] if c != "Barata"]
    inv = 80.0 + sum(r[4] for r in ADS if r[0] in sel)
    vend = 40.0 + sum(r[5] for r in ADS if r[0] in sel)
    assert ref["cps"] == pytest.approx(inv / vend) and ref["vendas"] == pytest.approx(vend)
    assert ref["lo"] <= ref["cps"] <= ref["hi"]
    m = custos.modelo(ctx_de(api))
    assert m["ads_venda_fonte"] == "medido" and m["ads_venda"] == pytest.approx(ref["cps"])
    inf = custos.modelo(ctx_de(api, tp_ads_venda_unit=1.5))
    assert inf["ads_venda"] == 1.5 and inf["ads_venda_fonte"] == "informado"          # o que você informa vale mais que o medido


def test_poucas_vendas_nao_viram_custo_medido(api):
    # em ADS só a campanha “Camp 1/2/3” tem ticket parecido, com poucas vendas (< 30): não dá número
    m = custos.modelo(ctx_de(api))
    assert m["ads_venda"] is None and m["ads_venda_fonte"] is None
    r = custos.calcular(dict(S="7.6"), m)
    assert r["ads"]["situacao"] == "Falta o custo de Ads por venda" and r["ads"]["valor"] is None


# ------------------------------------------------------------------ relações entre as bases
def test_cobertura_das_relacoes(api):
    api.elo_set("5000001002", "7000000000028")
    rel = custos.relacoes(ctx_de(api))
    def aresta(de, para, ini):
        return next(x for x in rel["edges"] if x["de"] == de and x["para"] == para and x["chave"].startswith(ini))

    sku = aresta("tabela_preco", "publicacoes", "SKU do anúncio")
    assert (sku["num"], sku["den"]) == (1, 4)                                          # só o item 0 tem SKU igual a um código da tabela
    man = aresta("tabela_preco", "publicacoes", "vínculo do analista")
    assert man["num"] == 1 and man["estado"] == "manual"
    ads = aresta("tabela_preco", "ads_anuncio", "item da tabela")
    assert (ads["num"], ads["den"]) == (2, 4) and ads["dinheiro"] == pytest.approx(30.0) and ads["inv_den"] == pytest.approx(104.0)   # anúncios 5000001001 (10) e 5000001002 (20)
    pub = aresta("publicacoes", "ads_anuncio", "número do anúncio")
    assert pub["num"] == 4 and pub["den"] == 6                                         # 5000001005 e 5000001006 não estão nas publicações
    assert pub["dinheiro"] == pytest.approx(10 + 20 + 4 + 60) and pub["inv_den"] == pytest.approx(104.0)
    assert {n["id"]: n["carregado"] for n in rel["nodes"]}["campanhas"] is False
    assert {x["para"]: x["estado"] for x in rel["edges"] if x["de"] == "ads_anuncio"}["campanhas"] == "falta base"


def test_pendentes_sugerem_item_pelo_titulo(api):
    p = custos.pendentes(ctx_de(api))
    assert [x["idn"] for x in p] == ["5000001002", "5000001003"]                       # só o que gastou, não está ligado e tem parecido (1001 já tem SKU; 1004 não parece com nada)
    assert [x["sug"][0]["ean"] for x in p] == ["7000000000028", "7000000000035"] and all(x["sug"][0]["nota"] >= custos.NOTA_MIN_SUG for x in p)
    api.elo_set("5000001002", "7000000000028")                                          # confirmado: sai da lista
    api.elo_set("5000001003", "-")                                                      # recusado: não volta a ser sugerido
    assert custos.pendentes(ctx_de(api)) == []


# ------------------------------------------------------------------ telas
def test_aba_custos_sem_tabela_explica_e_nao_quebra(tmp_path):
    a = Api(Store(tmp_path / "s", None))
    j = a.tab("custos")
    assert j["extra"]["custos"]["tem_tabela"] is False
    assert any("Envie a tabela" in b.get("body", "") for s in j["sections"] for b in s["blocks"])


def test_aba_custos_com_tabela_tem_origem_em_cada_numero(api):
    j = api.tab("custos")
    assert [s["id"] for s in j["sections"]] == ["tabela", "equilibrio", "controle", "codigos", "anuncios", "relacoes"]
    for s in j["sections"]:
        for b in s["blocks"]:
            if b["type"] == "kpis":
                for k in b["items"]:
                    o = k["origem"] or b.get("origem")
                    assert o and o["natureza"] in ("calculado", "estimado", "medido", "premissa"), (s["id"], k["label"])
            if b["type"] == "table":
                assert b["origem"], (s["id"], b["title"])
    prov = [b for b in j["sections"][0]["blocks"] if b["type"] == "text" and "provisório" in b["body"]]
    assert prov                                                                         # padrão do ML deixa o aviso à vista
    por_cod = next(b for b in j["sections"][3]["blocks"] if b["type"] == "table")
    assert len(por_cod["rows"]) == 4 and sum(1 for r in por_cod["rows"] if r["n"]) == 1 and por_cod["rows"][0]["sit"] != "Sem anúncio ligado"
    json_ok = api.custo_busca("copo")
    assert json_ok[0]["desc"].startswith("COPO ALFA")


def test_auditoria_confere_a_tabela(api):
    j = api.tab("auditoria")
    linhas = [r for s in j["sections"] for b in s["blocks"] if b["type"] == "table" for r in b["rows"] if str(r.get("ds", "")).startswith("Tabela de preço")]
    assert linhas and all(r["ok"] == "ok" for r in linhas), linhas


def test_tabela_nova_substitui_e_o_equilibrio_acompanha(api):
    novo = [(7000000000011, "55_11", "11", "COPO ALFA 200 ML (10 x 10)", 6.0)]
    api.upload(tabela_xlsx(novo, acrescimo="+ R$ 10,00"), "tabela2.xlsx")
    r = api.custo_calc(dict(codigo="7000000000011"))
    assert r["S"] == 6.0 and r["T"] == 16.0 and r["equilibrio"] == pytest.approx(eq_ref(6.0, A=10.0))
    assert api.custo_busca("55_22") == []                                              # o item antigo saiu junto com a tabela antiga


def test_itens_da_tela_trazem_o_que_o_ads_gastou_em_cada_codigo(api):
    api.elo_set("5000001002", "7000000000028")
    itens = {x["ean"]: x for x in api.tab("custos")["extra"]["custos"]["itens"]}
    a, b, c = itens["7000000000011"], itens["7000000000028"], itens["7000000000035"]
    assert (a["n"], a["inv"], a["vendas"], a["cps"]) == (1, 10.0, 5.0, 2.0)            # anúncio 1001, ligado pelo SKU
    assert (b["n"], b["inv"], b["vendas"], b["cps"]) == (1, 20.0, 4.0, 5.0)            # anúncio 1002, ligado à mão
    assert c["n"] == 0 and c["sit"] == "Sem anúncio ligado" and c["cps"] is None       # sem ligação, sem custo de Ads inventado
    assert a["eq"] == pytest.approx(eq_ref(5.0)) and b["sit"] == "Acima do equilíbrio"


# ------------------------------------------------------------------ veredito honesto na calculadora
def test_sem_anuncio_ligado_o_veredito_e_so_referencia(api):
    r = api.custo_calc(dict(codigo="7000000000035", ads_venda=""))          # item 2: nenhum anúncio ligado
    assert r["fontes"]["ads"] != "código" and r["ads"]["referencia"] is True
    ref = custos.modelo(ctx_de(api))
    assert r["ads"]["valor"] == ref["ads_venda"]                              # usa a referência de campanhas, mas rotulada como tal


def test_com_anuncio_ligado_vale_o_custo_do_proprio_codigo(api):
    api.elo_set("5000001002", "7000000000028")
    r = api.custo_calc(dict(codigo="7000000000028"))
    assert r["fontes"]["ads"] == "código" and r["ads"]["referencia"] is False
    assert r["ads"]["valor"] == pytest.approx(5.0)                            # 20 de Ads ÷ 4 vendas
    assert r["ads"]["situacao"] == "Acima do equilíbrio" and r["ads"]["sobra"] == pytest.approx(r["equilibrio"] - 5.0)
    d = api.custo_calc(dict(codigo="7000000000028", ads_venda="1,5"))         # o que o analista digita vale mais
    assert d["fontes"]["ads"] == "digitado" and d["ads"]["valor"] == 1.5 and d["ads"]["situacao"] != "Acima do equilíbrio"


def test_anuncio_ligado_sem_venda_nao_herda_a_referencia(api):
    # 1005 gastou 8 com 120 cliques e nenhuma venda: ligado ao item 3, o veredito é o do anúncio, não o das outras campanhas
    api.elo_set("5000001005", "7000000000042")
    r = api.custo_calc(dict(codigo="7000000000042"))
    assert r["ads"]["valor"] is None and r["ads"]["situacao"] == "Sem venda, cliques ≥ mínimo" and r["ads"]["tom"] == "alto"


def test_busca_por_trecho_do_codigo(api):
    ctx = ctx_de(api)
    r = custos.buscar(ctx, "0000028")                                           # últimos dígitos do EAN do item 1
    assert [x["ean"] for x in r if x["tipo"] == "item"] == ["7000000000028"] and "trecho" in r[0]["como"]
    assert custos.buscar(ctx, "123") == []                                      # curto demais para ser código: não adivinha


def test_resumo_do_topo_fecha_com_o_controle(api):
    res = api.tab("custos")["extra"]["custos"]["resumo"]
    C = custos.controle(ctx_de(api))["L"]
    assert res["tom"] == "alto"                                                 # há dinheiro em anúncio sem venda com cliques de sobra
    txt = res["texto"].replace("\xa0", " ")
    assert "R$ 104" in txt and "6 anúncios" in txt and "sem venda" in txt
    assert float(C.inv.sum()) == pytest.approx(104.0)


# ------------------------------------------------------------------ sem margem real, o equilíbrio da tabela é a base
SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"


def _com_amostras(tmp_path, itens):
    a = Api(Store(tmp_path / "estado", SAMPLES))
    a.upload(tabela_xlsx(itens), "tabela.xlsx")
    return a


def _kpi(j, label):
    return next((k for k in j["instrumentos"] if k["label"].startswith(label)), None)


def test_painel_sem_margem_real_usa_a_tabela_em_vez_de_pedir_custo(tmp_path):
    a = _com_amostras(tmp_path, ITENS)
    k = _kpi(a.cockpit(), "Resultado após Ads")
    assert k["value"] == "sem margem real" and "provisório" in k["note"] and k["link"] == "custos" and k.get("tone") != "warn"
    sem = Api(Store(tmp_path / "outro", SAMPLES))
    assert _kpi(sem.cockpit(), "Resultado após Ads")["value"] == "falta custo"          # sem tabela, continua pedindo custo


def test_ads_ticket_fora_da_faixa_da_tabela_nao_inventa_equilibrio(tmp_path):
    a = _com_amostras(tmp_path, ITENS)                                                    # T de 17 a 40,40; ticket da conta ≈ 137,73
    e = a.tab("c_ads")["extra"]["central"]["etapas"][0]
    assert e["tom"] == "falta" and "fora da faixa de preços da tabela" in e["manchete"] and "Custo por código" in e["manchete"]


def test_ads_ticket_dentro_da_faixa_compara_com_o_roas_de_equilibrio_da_tabela(tmp_path):
    caros = [(7000000000011, "55_11", "11", "ITEM CARO UM", 100.0), (7000000000028, "55_22", "22", "ITEM CARO DOIS", 150.0)]   # T de 112 a 162
    a = _com_amostras(tmp_path, caros)
    X = a.tab("investimento")["extra"]["inv_dados"]
    tk, lo = X["conta"]["ticket"], X["conta"]["roas_lo"]
    eq = 12 * (1 - 0.19) + (0.19 - 0.165) * tk - 7.15                                     # padrão: Premium 16,5% (print), ML R$ 7,15 (print), provisão sim
    be = tk / eq
    e = a.tab("c_ads")["extra"]["central"]["etapas"][0]
    assert f"ROAS de equilíbrio da tabela de preço, provisório ({str(round(be, 1)).replace('.', ',')}x)" in e["manchete"]
    assert e["tom"] == ("atencao" if lo < be else "ok")


def test_fila_troca_pedir_margem_por_pedir_custos_do_ml_quando_ha_tabela(tmp_path):
    from app import tab_inicio
    a = _com_amostras(tmp_path, ITENS)
    ids = {x["id"] for x in tab_inicio.acoes(a.ctx())}
    assert "config:ml" in ids and "config:margem" not in ids
    x = next(x for x in tab_inicio.acoes(a.ctx()) if x["id"] == "config:ml")
    assert "comissão Premium" in x["porque"] and x["link"] == "premissas"
    a.store.premissas.save(dict(tp_tipo_padrao="premium", tp_comissao_premium_pct=17, tp_custo_ml_unit=6.65, tp_provisao="sim"))   # tudo informado: nada provisório
    assert "config:ml" not in {x["id"] for x in tab_inicio.acoes(Api(a.store).ctx())}
    sem = Api(Store(tmp_path / "sem", SAMPLES))
    assert "config:margem" in {x["id"] for x in tab_inicio.acoes(sem.ctx())}                 # sem tabela, o pedido continua o de antes
