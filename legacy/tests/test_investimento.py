"""Investimento: leitores dos relatórios por anúncio, o modelo estatístico e o painel por horizonte.

Cada teste compara com uma conta independente (relatório bruto lido com openpyxl, pandas puro ou fórmula fechada),
não com o próprio código.
"""
import datetime as dt
import io
from pathlib import Path

import numpy as np
import openpyxl
import pandas as pd
import pytest

from app import ads_modelo as M
from app import origem, painel, precificacao
from app import tab_investimento as TI
from app.api import Api
from app.ctx import Ctx
from app.store import Store

SAMPLES = Path(__file__).resolve().parents[1] / "sample_data"


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    return Store(tmp_path_factory.mktemp("inv"), SAMPLES)


@pytest.fixture(scope="module")
def ctx(store):
    return Ctx(store)


@pytest.fixture(scope="module")
def x(ctx):
    return TI.dados(ctx)


@pytest.fixture(scope="module")
def g(ctx, x):
    return ctx.__dict__["_inv_g"]


def _raw(arquivo: str, aba: str, cols: dict[str, int]) -> pd.DataFrame:
    """Lê o relatório do Mercado Ads direto das células: as duas primeiras linhas são títulos."""
    ws = openpyxl.load_workbook(SAMPLES / arquivo, read_only=True, data_only=True)[aba]
    rows = [r for r in ws.iter_rows(min_row=3, values_only=True) if r[0] is not None]
    return pd.DataFrame({k: [float(r[i] or 0) if k not in ("id",) else r[i] for r in rows] for k, i in cols.items()})


# ------------------------------------------------------------------ leitores
def test_ads_por_anuncio_bate_com_o_relatorio_bruto(store):
    raw = _raw("ads_por_anuncio.xlsx", "Relatório Anúncios patrocinados", dict(imp=6, cli=7, rec=11, inv=12, vendas=17))
    df = store.get("ads_anuncio").df
    assert len(df) == len(raw) == 4611
    for c in ("imp", "cli", "rec", "inv", "vendas"):
        assert df[c].sum() == pytest.approx(raw[c].sum(), abs=0.01), c
    assert df.inv.sum() == pytest.approx(7210.43, abs=0.01)
    # venda direta + indireta = venda por publicidade, linha a linha
    assert (df.vd + df.vi - df.vendas).abs().max() < 1e-9
    assert (df.rec_d + df.rec_i - df.rec).abs().max() < 0.02


def test_vendas_por_publicidade_bate_com_o_relatorio_bruto(store):
    raw = _raw("vendas_por_publicidade.xlsx", "Relatório de vendas", dict(vendas=8, rec=9))
    df = store.get("vendas_pub").df
    assert len(df) == len(raw) == 241
    assert df.vendas.sum() == raw.vendas.sum() == 430
    assert df.rec.sum() == pytest.approx(raw.rec.sum(), abs=0.01)
    # venda direta: o anúncio que recebeu o clique é o que vendeu
    assert (df.direta == (df.idn_pat == df.idn_ven)).all()


def test_chave_do_anuncio_junta_ads_e_publicacoes(store):
    ads, pub = store.get("ads_anuncio").df, store.get("publicacoes").df
    assert ads.idn.str.fullmatch(r"\d+").all()
    com = set(pub.id.map(lambda v: "".join(c for c in str(v) if c.isdigit())))
    ligados = ads[(ads.inv > 0)].idn.isin(com).mean()
    assert ligados > 0.5, ligados  # a maioria dos anúncios que gastam existe no relatório de publicações


def test_janelas_novas_somam_e_a_mesma_janela_substitui(tmp_path):
    st = Store(tmp_path, SAMPLES)
    orig = (SAMPLES / "ads_por_anuncio.xlsx").read_bytes()
    n0 = len(st.get("ads_anuncio").df)
    wb = openpyxl.load_workbook(io.BytesIO(orig))
    ws = wb["Relatório Anúncios patrocinados"]
    for r in ws.iter_rows(min_row=3):
        for c in r[:2]:
            if isinstance(c.value, dt.datetime):
                c.value = c.value - dt.timedelta(days=30)
    buf = io.BytesIO()
    wb.save(buf)
    st.ingest(buf.getvalue(), "ads_outubro.xlsx", mode="merge")
    df = st.get("ads_anuncio").df
    assert len(df) == 2 * n0 and df.de.nunique() == 2
    st.ingest(orig, "ads_novembro_de_novo.xlsx", mode="merge")  # reenviar a mesma janela não duplica
    assert len(st.get("ads_anuncio").df) == 2 * n0


# ------------------------------------------------------------------ identidades
def test_roas_e_cvr_vezes_ticket_sobre_cpc(x, g):
    a = g[(g.vendas > 0) & (g.cli > 0) & (g.inv > 0)]
    assert len(a) > 100
    assert ((a.roas - a.cvr * a.ticket / a.cpc).abs() / a.roas).max() < 1e-9  # identidade exata no modelo
    n = 0
    for r in x["anuncios"]:  # e continua valendo nos números que chegam à tela (arredondados): quem recalcula na tela não erra
        if r["vendas"] > 0 and r["cli"] > 0 and r["inv"] > 0:
            assert r["roas"] == pytest.approx(r["cvr"] * r["ticket"] / r["cpc"], rel=1e-3)
            n += 1
    assert n > 100


def test_nada_se_perde_na_conta_por_anuncio(g, store, x):
    ads = store.get("ads_anuncio").df
    assert g.inv.sum() == pytest.approx(ads.inv.sum(), abs=0.01)
    assert g.rec.sum() == pytest.approx(ads.rec.sum(), abs=0.01)
    assert x["conta"]["inv"] == pytest.approx(ads.inv.sum(), abs=0.01)
    assert sum(s["inv"] for s in x["segmentos"]) == pytest.approx(ads.inv.sum(), abs=0.01)
    assert sum(c["inv"] for c in x["campanhas"]) == pytest.approx(ads.inv.sum(), abs=0.01)
    assert sum(s["n"] for s in x["segmentos"]) == len(g)  # todo anúncio cai em exatamente um segmento
    assert sum(s["n"] for s in x["segmentos"] if s["seg"] != "parado") == int((g.inv > 0).sum())  # e só os parados não gastaram


# ------------------------------------------------------------------ estatística
def test_posterior_fica_entre_a_prior_e_o_observado(g):
    a = g[g.cli > 0]
    obs = np.minimum(a.vendas, a.cli) / a.cli
    lo, hi = np.minimum(a.p0, obs), np.maximum(a.p0, obs)
    assert ((a.cvr_post >= lo - 1e-9) & (a.cvr_post <= hi + 1e-9)).all()


def test_quem_nao_vendeu_com_muitos_cliques_perde_para_a_media(g):
    z = g[(g.vendas == 0) & (g.cli >= 300)]
    assert len(z) and (z.cvr_post < z.p0).all()
    assert (z.roas_p90 < z.roas_p90.max() + 1).all()  # sanidade: intervalos finitos
    assert np.isfinite(z.roas_p10).all() and (z.roas_p10 <= z.roas_p50).all() and (z.roas_p50 <= z.roas_p90).all()


def test_intervalo_ordenado_e_media_esperada_dentro_dele(g):
    a = g[g.cli > 0]
    assert (a.roas_p10 <= a.roas_p90 + 1e-9).all()
    dentro = ((a.roas_esp >= a.roas_p10 - 1e-6) & (a.roas_esp <= a.roas_p90 + 1e-6)).mean()
    assert dentro > 0.97  # a média do posterior quase sempre cai entre p10 e p90


def test_benjamini_hochberg_contra_exemplo_conhecido():
    p = np.array([0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216])
    r = M.bh(p, 0.05)
    assert r.sum() == 2 and r[:2].all()  # limiares 0,005 e 0,010; o terceiro (0,039) passa de 0,015
    assert (M.bh(np.random.default_rng(1).uniform(size=500), 0.10).sum()) <= 50  # sob nulo, FDR de 10% não rejeita tudo
    assert M.bh(np.array([])).size == 0


def test_bh_rejeita_pelo_menos_o_que_bonferroni_rejeita():
    rng = np.random.default_rng(3)
    p = np.concatenate([rng.uniform(0, 1e-4, 20), rng.uniform(size=200)])
    assert (M.bh(p, 0.05) >= (p <= 0.05 / len(p))).all()


def test_calibracao_o_modelo_nao_infla_as_vendas(x):
    c = x["modelo"]["calibracao"]
    assert abs(c["esp_vendas"] / c["vendas"] - 1) < 0.10, c  # a prior esperava vendas na mesma ordem das observadas
    assert abs(c["esp_rec"] / c["rec"] - 1) < 0.25, c


def test_elasticidade_recupera_o_parametro_conhecido():
    rng = np.random.default_rng(5)
    rows = []
    for k in range(8):
        alfa = rng.normal(6, 0.5)
        for w in range(12):
            inv = float(np.exp(rng.normal(5, 0.5)))
            rows.append(dict(camp=f"c{k}", de=f"2026-{(w // 4) + 1:02d}-{(w % 4) * 7 + 1:02d}", inv=inv, rec=float(np.exp(alfa + 0.7 * np.log(inv) + rng.normal(0, 0.08)))))
    e = M.elasticidade(pd.DataFrame(rows))
    assert e["b_lo"] < 0.7 < e["b_hi"] and abs(e["b_bruto"] - 0.7) < 0.06
    assert e["satura"]  # b < 1 com folga: retornos decrescentes
    rows2 = [dict(r, rec=float(np.exp(6 + 1.0 * np.log(r["inv"]) + rng.normal(0, 0.08)))) for r in rows]
    e1 = M.elasticidade(pd.DataFrame(rows2))
    assert e1["b_lo"] < 1.0 < e1["b_hi"] and not e1["satura"]


def test_elasticidade_real_tem_intervalo_e_nao_afirma_saturacao(x):
    e = x["elasticidade"]
    assert e["b_lo"] <= e["b"] <= e["b_hi"] and e["n"] >= 12
    assert not e["satura"]  # o intervalo real cobre 1: o relatório não prova retornos decrescentes


# ------------------------------------------------------------------ simulação
EL = dict(b=0.8, b_bruto=0.8, se=0.05, b_lo=0.72, b_hi=0.88)
CAMPS = [dict(camp="A", inv=1000.0, rec=15000.0, roas_lo=12, roas_mid=15, roas_hi=18),
         dict(camp="B", inv=500.0, rec=3000.0, roas_lo=4, roas_mid=6, roas_hi=8)]


def test_simulacao_sem_mudanca_nao_muda_nada():
    r = M.simular(CAMPS, {}, EL, None, 1.0)
    assert r["d_inv"] == 0 and r["d_rec"]["p50"] == 0 and r["d_rec"]["p10"] == 0


def test_simulacao_retornos_decrescentes():
    alta = M.simular(CAMPS, {"A": 0.5}, EL, None, 1.0)
    assert alta["d_inv"] == pytest.approx(500)
    assert 0 < alta["d_rec"]["p50"] < 15000 * 0.5  # b < 1: ganha menos que proporcional
    assert alta["d_rec"]["p10"] < alta["d_rec"]["p50"] < alta["d_rec"]["p90"] and alta["p_rec_pos"] > 0.99
    queda = M.simular(CAMPS, {"A": -0.5}, EL, None, 1.0)
    assert -15000 * 0.5 < queda["d_rec"]["p50"] < 0  # cortar perde menos que proporcional
    pess = M.simular(CAMPS, {"A": 0.5}, EL, None, 1.0, eficiencia_nova=0.5)
    assert pess["d_rec"]["p50"] == pytest.approx(alta["d_rec"]["p50"] * 0.5, rel=0.02)


def test_lucro_so_com_margem_e_conta_certa():
    sem = M.simular(CAMPS, {"A": 0.2}, EL, None, 1.0)
    assert "d_lucro" not in sem
    com = M.simular(CAMPS, {"A": 0.2}, EL, 0.25, 0.8)
    assert com["d_lucro"]["p50"] == pytest.approx(0.8 * 0.25 * com["d_rec"]["p50"] - 200, abs=15)


def test_realocacao_sugerida_nao_aumenta_o_gasto(x):
    s = x["sugestao"]
    assert s["efeito"]["d_inv"] == pytest.approx(0, abs=0.5)
    assert s["efeito"]["d_rec"]["p10"] <= s["efeito"]["d_rec"]["p50"] <= s["efeito"]["d_rec"]["p90"]
    assert s["efeito_pess"]["d_rec"]["p50"] < s["efeito"]["d_rec"]["p50"]  # o cenário pessimista é de fato pior
    tiram = [m for m in s["moves"] if m["tipo"] == "tirar"]
    ponham = [m for m in s["moves"] if m["tipo"] == "pôr"]
    assert tiram and ponham and sum(m["valor"] for m in s["moves"]) == pytest.approx(0, abs=0.5)
    camps = {c["camp"]: c for c in x["campanhas"]}
    for m in s["moves"]:
        c = camps[m["camp"]]
        assert not c["sazonal"] and c["ativa"]  # nunca mexe em campanha sazonal ou parada
        if m["tipo"] == "pôr":
            assert m["valor"] <= c["inv"] * 1.0 + 0.5  # no máximo dobrar por rodada


def test_api_simula_cenario_do_front(store):
    a = Api(store)
    camps = {c["camp"]: c for c in a.tab("investimento")["extra"]["inv_dados"]["campanhas"]}
    nome = max(camps, key=lambda k: camps[k]["inv"])
    r = a.invest_sim(dict(deltas={nome: 0.25}))
    assert r["ok"] and r["d_inv"] == pytest.approx(camps[nome]["inv"] * 0.25, abs=0.02)
    assert r["d_rec"]["p10"] <= r["d_rec"]["p50"] <= r["d_rec"]["p90"]
    assert a.invest_sim(dict(deltas={}))["d_rec"]["p50"] == 0
    r2 = a.invest_sim(dict(deltas={nome: 50}))  # pedido absurdo é limitado a +200%
    assert r2["d_inv"] == pytest.approx(camps[nome]["inv"] * 2.0, abs=0.02)


# ------------------------------------------------------------------ assistidas
def test_vendas_assistidas_fecham_com_o_relatorio(x, store):
    a = x["assistidas"]
    df = store.get("vendas_pub").df
    assert a["vendas"] == df.vendas.sum() and a["rec"] == pytest.approx(df.rec.sum(), abs=0.01)
    assert a["rec_dir"] + a["rec_ass"] == pytest.approx(a["rec"], abs=0.01)
    assert a["vendas_dir"] + a["vendas_ass"] == a["vendas"]
    assert a["rec_familia"] <= a["rec_ass"] + 0.01  # família só existe entre as assistidas


# ------------------------------------------------------------------ origem e painel
def test_periodo_do_numero_mensal_e_o_mes(ctx):
    assert origem.periodo_mes(ctx, "2026-11") == ("2026-11-01", "2026-11-30")
    assert origem.periodo_mes(ctx, "2026-02") == ("2026-02-01", "2026-02-28")
    m = ctx.P.medidas
    # regra única (ads_base): novembro entra porque o relatório de anúncios cobre o mês inteiro, mesmo sem as campanhas de 27 a 30/11
    assert (m["tacos_de"], m["tacos_ate"]) == ("2026-09-01", "2026-11-30")


def test_origem_tem_natureza_fonte_e_periodo(ctx):
    r = origem.ref(ctx, ["conta_dia"], "medido")
    assert r["natureza"] == "medido" and r["fontes"][0]["rotulo"] == "Produtos por dia" and r["periodo"]
    with pytest.raises(KeyError):
        origem.ref(ctx, ["conta_dia"], "chute")


def test_painel_do_dia_bate_com_a_conta_manual(ctx, store):
    d = store.get("conta_dia").df.sort_values("k")
    parcial = ctx.dia["parcial"]
    full = d.iloc[:-1] if parcial else d
    ult, ref = full.iloc[-1], full.iloc[-15:-1]
    sec = painel.dia(ctx)[0]
    k = next(b for b in sec["blocks"] if b["type"] == "kpis")["items"]
    v = next(i for i in k if i["label"].startswith("Vendas brutas"))
    assert v["value"] == pytest.approx(float(ult.rec))
    ant = full[full.k == (pd.Timestamp(ult.k) - pd.Timedelta(days=7)).strftime("%Y-%m-%d")]
    esperado = float(ult.rec) / float(ant.rec.iloc[0]) - 1 if len(ant) else float(ult.rec) / float(ref.rec.mean()) - 1
    assert v["delta"] == pytest.approx(esperado)  # o percentual em destaque é contra o mesmo dia da semana
    conv = next(i for i in k if i["label"] == "Conversão do dia")
    assert conv["value"] == pytest.approx(float(ult.vendas) / float(ult.vis))
    assert v["origem"]["natureza"] == "medido" and conv["origem"]["natureza"] == "calculado"
    if parcial:  # o dia incompleto nunca entra como "último dia"
        assert str(d.k.iloc[-1]) not in v["label"]


def test_ads_do_dia_usa_receita_sem_atipicos(ctx):
    ads = next(s for s in painel.dia(ctx) if s["id"] == "hz_dia_ads")
    rec = next(i for i in ads["blocks"][0]["items"] if i["label"].startswith("Receita atribuída"))
    t = ctx.ca4["tot"]
    d4 = (pd.Timestamp(ctx.ca4["rows"].ate.max()) - pd.Timestamp(ctx.ca4["de"])).days + 1
    assert rec["value"] == pytest.approx((t["rec"] - t["rec_atip"]) / d4)
    assert rec["value"] < t["rec"] / d4  # há pedidos atípicos na janela


def test_painel_semana_e_mes_respondem_com_origem_em_cada_numero(ctx):
    for hz in ("semana", "mes"):
        for s in painel.build(ctx, hz):
            for b in s["blocks"]:
                if b["type"] == "kpis":
                    for k in b["items"]:
                        assert k["origem"] and k["origem"]["natureza"] in origem.NATUREZA, (hz, k["label"])
    mes = painel.mes(ctx)
    roas = next(i for s in mes for b in s["blocks"] if b["type"] == "kpis" for i in b["items"] if i["label"] == "ROAS medido")
    assert roas["intervalo"][0] < roas["value"] < roas["intervalo"][1]


def test_inicio_marca_o_horizonte_de_cada_decisao(store):
    r = Api(store).tab("inicio")
    ids = [s["id"] for s in r["sections"]]
    assert {"hz_dia", "hz_sem", "hz_mes", "fila"} <= set(ids)
    assert all(a["hz"] in ("dia", "semana", "mes") for a in r["extra"]["acoes"])
    estoque = [a for a in r["extra"]["acoes"] if a["tipo"] == "Repor estoque"]
    assert estoque and all(a["hz"] == "dia" for a in estoque)
    realoc = [a for a in r["extra"]["acoes"] if a["tipo"] == "Realocar verba"]
    assert len(realoc) == 1 and realoc[0]["hz"] == "semana" and realoc[0]["valor"] > 0


# ------------------------------------------------------------------ calculadora de preço
def test_busca_da_calculadora_traz_ads_do_anuncio(ctx, g):
    r = precificacao.buscar(ctx, "polaroid", 6)
    com = [i for i in r if i["ads"]]
    assert com
    for i in com:
        a = i["ads"]
        linha = g[g.idn == "".join(c for c in str(i["id"]) if c.isdigit())].iloc[0]
        assert a["inv"] == pytest.approx(float(linha.inv), abs=0.01) and a["roas_p10"] <= a["roas_p90"]
        assert (a["de"], a["ate"]) == ("2026-11-01", "2026-11-30")
    sem = [i for i in precificacao.buscar(ctx, "bailarina", 12) if i["ads"] is None]
    for i in sem:  # sem Ads na janela: o campo é vazio, nunca zero inventado
        assert g[(g.idn == "".join(c for c in str(i["id"]) if c.isdigit())) & (g.inv > 0)].empty


# ---------------------------------------------------------------- cache compartilhado do modelo
def test_modelo_calculado_uma_vez_por_versao_dos_dados(store):
    """Início, cockpit e aba pedem o mesmo cálculo: o segundo Ctx lê o resultado do primeiro, sem recalcular."""
    a, b = Ctx(store), Ctx(store)
    xa = TI.dados(a)
    assert TI.dados(b) is xa
    assert b.__dict__["_inv_g"] is a.__dict__["_inv_g"]          # a calculadora de preço lê o mesmo conjunto por anúncio


def test_premissa_nova_nao_reaproveita_calculo_velho(store):
    """Mudar a margem muda o resultado do modelo (equilíbrio, lucro): o cache precisa tratar como outra entrada."""
    base = Ctx(store)
    outro = Ctx(store, saved={**base.saved, "margem_modo": "direta", "margem_contrib": 0.37})
    assert TI._chave(base) != TI._chave(outro)
    assert TI.dados(outro) is not TI.dados(base)


def test_janela_e_periodo_fazem_parte_da_chave(store):
    base = TI._chave(Ctx(store))
    assert TI._chave(Ctx(store, semana="2026-11-02")) != base
    assert TI._chave(Ctx(store, de="2026-11-01")) != base
    assert TI._chave(Ctx(store)) == base                          # mesma entrada, mesma chave
