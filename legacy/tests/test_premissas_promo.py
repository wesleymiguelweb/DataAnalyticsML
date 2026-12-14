"""Premissas, central de promoções, arquivo de custos, rotina semanal e relatórios novos."""
import io
import math
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from app import parsers, premissas, tab_promocoes, tab_semanal
from app.ctx import Ctx
from app.store import Store

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"


@pytest.fixture()
def store(tmp_path):
    return Store(tmp_path, SAMPLES)


def br(x):
    if x in (None, ""):
        return 0.0
    if isinstance(x, (int, float)):
        return float(x)
    return float(str(x).replace("R$", "").replace(" ", "").replace(".", "").replace(",", ".") or 0)


# ---------------------------------------------------------------- premissas
def test_margem_por_componentes():
    P = premissas.resolve(dict(margem_modo="componentes", custo_produto_pct=40, comissao_pct=14, imposto_pct=6, frete_unit=10), dict(ticket=100.0))
    assert abs(P.margem - (1 - 0.60 - 0.10)) < 1e-12 and P.margem_fonte == "calculado"


def test_componentes_sem_custo_nao_inventa_margem():
    P = premissas.resolve(dict(margem_modo="componentes", comissao_pct=14), dict(ticket=100.0))
    assert P.margem is None and P.margem_fonte == "ausente"


def test_valor_fora_da_faixa_e_ignorado_e_avisado():
    P = premissas.resolve(dict(margem_contrib=130), {})
    assert P.margem is None and P.avisos


def test_reserva_de_ads_usa_tacos_medido_quando_vazia():
    P = premissas.resolve({}, dict(tacos=0.025))
    assert P.values["promo_ads_pct"] == 2.5 and P.fonte["promo_ads_pct"] == "medido"
    P = premissas.resolve(dict(promo_ads_pct=4), dict(tacos=0.025))
    assert P.values["promo_ads_pct"] == 4 and P.fonte["promo_ads_pct"] == "informado"


def test_incrementalidade_muda_o_equilibrio(store):
    a = Ctx(store, saved=dict(margem_contrib=25)).ca
    b = Ctx(store, saved=dict(margem_contrib=25, incrementalidade_pct=50)).ca
    assert abs(a["be"] - 1 / (0.25 * 0.70)) < 1e-9 and abs(b["be"] - 8.0) < 1e-9  # padrão de 70%; informado 50%


def test_margem_por_marca_vale_na_campanha(store):
    C = Ctx(store, saved=dict(margem_contrib=25, marcas={"Opeco": 50})).ca["C"].set_index("camp")
    assert abs(C.loc["Opeco [A]", "be"] - 1 / (0.5 * 0.7)) < 1e-9 and abs(C.loc["Rofer [A]", "be"] - 1 / (0.25 * 0.7)) < 1e-9


# ---------------------------------------------------------------- promoções
def test_desconto_suportado_formula():
    P = premissas.resolve(dict(margem_contrib=30, comissao_pct=14, imposto_pct=6, promo_margem_min_pct=10, promo_ads_pct=0), {})
    it = P.item(100.0, "Sem marca")
    # K = 100·(1 − 0,30 − 0,20) = 50 ; d = 1 − 50 / (100·(1 − 0,20 − 0,10)) = 1 − 50/70
    assert abs(it["K"] - 50) < 1e-9
    d = 1 - it["K"] / (100 * (1 - it["v0"] - 0 - 0.10))
    assert abs(d - (1 - 50 / 70)) < 1e-12
    preco_final = 100 * (1 - d)
    margem_final = preco_final * (1 - 0.20) - 50
    assert abs(margem_final / preco_final - 0.10) < 1e-9  # a margem fica exatamente no piso


def test_export_no_formato_do_mercado_livre(store):
    # imposto zerado de propósito: este teste checa o formato do export, não a alíquota padrão de 13%
    store.premissas.save(dict(margem_contrib=30, promo_margem_min_pct=10, imposto_pct=0))
    ctx = Ctx(store)
    content, n = tab_promocoes.export_ml(ctx)
    wb = openpyxl.load_workbook(io.BytesIO(content))
    assert wb.sheetnames == ["Como usar", "Promoções com base na sua renta"]
    ws = wb["Promoções com base na sua renta"]
    assert ws["A1"].value == "ITEM_ID" and ws["B1"].value == "SELLER_AMOUNT"
    rows = [(r[0], r[1]) for r in ws.iter_rows(min_row=5, values_only=True)]
    assert len(rows) == n > 0
    ids = [r[0] for r in rows]
    assert len(set(ids)) == len(ids) and all(isinstance(i, str) and i.isdigit() for i in ids)
    T = tab_promocoes.tabela(ctx)["T"].set_index("id")
    for i, v in rows[:300]:
        # sem custos variáveis informados, o teto é (margem − piso) / (1 − piso) do preço
        assert 0 < v <= T.loc[i, "preco"] * (0.30 - 0.10) / (1 - 0.10) + 1e-9
        assert abs(v * 100 - round(v * 100)) < 1e-6  # centavos inteiros


def test_export_sem_margem_e_recusado(tmp_path):
    import importlib
    import os

    os.environ["ML_STATE_DIR"] = str(tmp_path / "s")
    os.environ["ML_SAMPLE_DIR"] = str(SAMPLES)
    from app import main

    importlib.reload(main)
    c = TestClient(main.app)
    assert c.get("/api/export/promocoes.xlsx").status_code == 409


def test_arquivo_de_custos_ida_e_volta(store):
    store.premissas.save(dict(margem_contrib=30, comissao_pct=14, imposto_pct=6))
    ctx = Ctx(store)
    wb = openpyxl.load_workbook(io.BytesIO(tab_promocoes.modelo_custos(ctx)))
    ws = wb["Custos"]
    first = [c.value for c in ws[2]]
    ws.cell(2, 8, 20.0)  # custo unitário do produto do anúncio de maior receita
    bio = io.BytesIO()
    wb.save(bio)
    ds = store.ingest(bio.getvalue(), "custos.xlsx")
    assert ds.type == "custos" and len(ds.df) == 1
    T = tab_promocoes.tabela(Ctx(store))["T"].set_index("id")
    r = T.loc[first[0]]
    assert r.fonte_margem == "arquivo de custos (custo)"
    assert abs(r.margem - (1 - 0.20 - 20.0 / r.preco)) < 1e-9


# ---------------------------------------------------------------- leitura dos relatórios novos
def test_negocio_totais_independentes(store):
    wb = openpyxl.load_workbook(SAMPLES / "evolucao_negocio.xlsx", data_only=True)
    rows = list(wb["Negócio"].iter_rows(values_only=True))
    meses = [r for r in rows if r and isinstance(r[0], str) and parsers.MESES.get(parsers.key(r[0])) and br(r[1]) > 0]
    d = store.get("negocio").df
    assert len(d) == len(meses)
    for c, i in (("vis", 1), ("comp", 2), ("vendas", 7), ("rec", 9)):
        assert abs(math.fsum(br(r[i]) for r in meses) - math.fsum(d[c])) < 0.005, c


def test_publicacoes_longas_vao_para_historico(store):
    assert store.get("publicacoes_hist") is not None and store.get("publicacoes") is not None
    h = store.get("publicacoes_hist")
    assert h.meta["de"] == "2026-01-01" and h.meta["ate"] == "2026-11-30"


def test_modelo_promocoes_remove_ids_repetidos(store):
    d = store.get("promo_modelo")
    assert d.df.id.is_unique and d.meta["duplicados"] + len(d.df) == d.meta["raw_totals"]["linhas"]


# ---------------------------------------------------------------- rotina semanal
def test_semanal_margem_baixa_pede_subir_objetivo(store):
    pl = tab_semanal.plano(Ctx(store, saved=dict(margem_contrib=4)))  # equilíbrio de 25x
    acoes = {r["acao"] for r in pl["rows"]}
    assert acoes & {"Subir ROAS objetivo", "Pausar ou reestruturar", "Observar"}
    for r in pl["rows"]:
        if r["acao"] in ("Subir ROAS objetivo", "Pausar ou reestruturar"):
            assert r["roas"] < r["be"]


def test_semanal_sem_margem_nao_usa_equilibrio(store):
    pl = tab_semanal.plano(Ctx(store))
    assert all(r["be"] is None for r in pl["rows"])
    assert not any(r["acao"] in ("Subir ROAS objetivo", "Pausar ou reestruturar") for r in pl["rows"])


def test_semanal_totais_da_semana_fecham(store):
    ctx = Ctx(store)
    pl = tab_semanal.plano(ctx)
    R = ctx.ca_full["rows"]
    assert abs(pl["tw"]["inv"] - R[R.de == pl["sel"]].inv.sum()) < 0.005
    assert abs(sum(r["inv"] for r in pl["rows"]) - pl["tw"]["inv"]) < 0.005


def test_diario_mede_antes_e_depois(store):
    store.ajustes.save([dict(id="x", data="2026-11-09", camp="Opeco [A]", acao="Subir ROAS objetivo")])
    e = tab_semanal.efeito_ajustes(Ctx(store))[0]
    R = Ctx(store).ca_full["rows"]
    g = R[R.camp == "Opeco [A]"]
    antes = g[g.de.isin(["2026-10-26", "2026-11-02"])]
    assert abs(e["inv_antes"] - antes.inv.sum() / 2) < 0.005 and e["status"] == "2 semanas medidas"
