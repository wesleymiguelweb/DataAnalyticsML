"""ERP × Mercado Livre: leitura, casamento, vínculos manuais, regras de decisão e controle de decisões."""
import math
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from app import casamento, tab_inicio, tab_oportunidades
from app.ctx import Ctx
from app.store import Store

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"
ERP = SAMPLES / "topVendas-30-11-2026-17-22.xlsx"


@pytest.fixture()
def store(tmp_path):
    return Store(tmp_path, SAMPLES)


def test_erp_totais_independentes(store):
    rows = [r for r in openpyxl.load_workbook(ERP, data_only=True).active.iter_rows(min_row=2, values_only=True) if r[2]]
    d = store.get("canais").df
    assert len(d) == len(rows)
    for c, i in (("estoque", 4), ("qtde", 5), ("total", 6)):
        assert abs(math.fsum(float(r[i]) for r in rows) - math.fsum(d[c])) < 0.005, c
    assert store.get("canais").meta["exportado_em"] == "2026-11-30"


def test_grupos_somam_codigos_com_mesma_descricao(store):
    G = casamento.grupos_erp(store.get("canais").df)
    d = store.get("canais").df
    assert abs(G.total.sum() - d.total.sum()) < 0.005 and abs(G.qtde.sum() - d.qtde.sum()) < 1e-9
    assert G.estoque.sum() == d.estoque.clip(lower=0).sum()  # estoque negativo não soma


def test_cor_diferente_nunca_casa(store):
    A = tab_oportunidades.analisar(Ctx(store))
    G, M = A["G"], A["casados"]
    for r in M.itertuples():
        _, gc = casamento._tok(G.descricao[r.g])
        _, lc = casamento._tok(f"{r.titulo} {r.cores_var}")
        assert not (gc and lc and not (gc & lc)), (G.descricao[r.g], r.titulo)


def test_ml_nunca_vende_mais_que_o_erp_nos_casados(store):
    A = tab_oportunidades.analisar(Ctx(store))
    D = A["D"]
    assert not D[D.n > 0].inconsistente.any()


def test_vinculo_manual_prevalece_e_recusa_exclui(store):
    ctx = Ctx(store)
    A = tab_oportunidades.analisar(ctx)
    alvo = A["pendentes"][0]["id"]
    store.vinculos.save({alvo: "26_FT300B"})
    A2 = tab_oportunidades.analisar(Ctx(store))
    r = A2["casados"].set_index("id").loc[alvo]
    assert r.conf == "exata" and "26_FT300B" in A2["G"].codigos[int(r.g)]
    store.vinculos.save({alvo: "-"})
    A3 = tab_oportunidades.analisar(Ctx(store))
    assert alvo not in set(A3["casados"].id) and alvo not in {p["id"] for p in A3["pendentes"]}


def test_sem_estoque_vira_repor_e_nunca_escalar(store):
    A = tab_oportunidades.analisar(Ctx(store))
    for r in A["rows"]:
        if r["estoque"] <= 0:
            assert r["decisao"] == "Repor estoque"
        if r["decisao"] in ("Escalar no ML", "Recuperar no ML", "Girar estoque"):
            assert r["estoque"] > 0 and (r["cobertura"] is None or r["cobertura"] >= 15)


def test_periodo_do_erp_muda_cobertura(store):
    a = {r["produto"]: r for r in tab_oportunidades.analisar(Ctx(store))["rows"]}
    b = {r["produto"]: r for r in tab_oportunidades.analisar(Ctx(store, saved=dict(canais_periodo_dias=167)))["rows"]}
    k = next(p for p, r in a.items() if r["cobertura"])
    assert abs(b[k]["cobertura"] - a[k]["cobertura"] * 167 / 334) < 1e-6


def test_fila_de_decisoes_tem_ids_estaveis_e_status(store):
    a = tab_inicio.acoes(Ctx(store))
    b = tab_inicio.acoes(Ctx(store))
    assert [x["id"] for x in a] == [x["id"] for x in b] and len({x["id"] for x in a}) == len(a)
    store.acoes.save({a[0]["id"]: dict(status="feito", em="2026-11-30")})
    c = {x["id"]: x for x in tab_inicio.acoes(Ctx(store))}
    assert c[a[0]["id"]]["status"] == "feito"


def test_api_status_e_vinculo(tmp_path):
    import importlib
    import os

    os.environ["ML_STATE_DIR"] = str(tmp_path / "s")
    os.environ["ML_SAMPLE_DIR"] = str(SAMPLES)
    from app import main

    importlib.reload(main)
    c = TestClient(main.app)
    assert c.put("/api/acoes/op:x:Repor estoque", json=dict(status="feito")).status_code == 200
    assert c.put("/api/acoes/op:x", json=dict(status="talvez")).status_code == 400
    assert c.put("/api/vinculos", json=dict(id="3852485795", codigo="26_FT300B")).json() == {"3852485795": "26_FT300B"}
    j = c.get("/api/tab/inicio").json()
    assert j["extra"]["acoes"] and all(a["status"] in ("a fazer", "feito", "ignorado") for a in j["extra"]["acoes"])
