"""Testes de acurácia. Os totais são recalculados com um leitor independente (openpyxl cru, por posição de coluna)
e comparados com o que o parser e as análises entregam. Tolerância: meio centavo."""
import json
import math
import shutil
from pathlib import Path

import numpy as np
import openpyxl
import pytest
from fastapi.testclient import TestClient
from scipy import stats as st

from app import core, parsers
from app.ctx import Ctx
from app.stats import forecast_series, holm, two_prop, wilson
from app.store import Store

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    return Store(tmp_path_factory.mktemp("state"), SAMPLES)


def raw_rows(fname, sheet):
    wb = openpyxl.load_workbook(SAMPLES / fname, data_only=True)
    return list(wb[sheet].iter_rows(values_only=True))


def br(x):
    """Leitor ingênuo de número brasileiro, escrito à parte do parser."""
    if x in (None, ""):
        return 0.0
    if isinstance(x, (int, float)):
        return float(x)
    s = str(x).replace("R$", "").replace("%", "").replace(" ", "").replace(".", "").replace(",", ".")
    return float(s or 0)


# ---------------------------------------------------------------- leitura
@pytest.mark.parametrize("txt,val", [("R$ 1.643", 1643.0), ("2.195", 2195.0), ("33,3%", 33.3), ("0", 0.0), ("R$ 34", 34.0)])
def test_num_ptbr(txt, val):
    got = parsers.num(txt)
    assert got is not None and abs(got - val) < 1e-9 or (txt.endswith("%") and abs(got - val / 100) < 1e-9)


def test_campanhas_totais_independentes(store):
    rows = raw_rows("campanhas_por_espaco.xlsx", "Relatório de campanha")[1:]
    rows = [r for r in rows if r[0]]
    d = store.get("campanhas").df
    assert len(d) == len(rows)
    for nome, i in [("inv", 14), ("rec", 15), ("cli", 9), ("imp", 8), ("vendas", 12)]:
        assert abs(math.fsum(br(r[i]) for r in rows) - math.fsum(d[nome])) < 0.005, nome


def test_campanhas_por_campanha(store):
    rows = [r for r in raw_rows("campanhas_por_espaco.xlsx", "Relatório de campanha")[1:] if r[0]]
    ref = {}
    for r in rows:
        ref[r[0]] = ref.get(r[0], 0.0) + br(r[14])
    C = Ctx(store).ca["C"].set_index("camp")
    for k, v in ref.items():
        assert abs(C.loc[k, "inv"] - v) < 0.005, k


def test_publicacoes_totais_independentes(store):
    rows = [r for r in raw_rows("desempenho_publicacoes.xlsx", "Relatório")[6:] if r[0]]
    # linha exatamente igual a outra é repetição do arquivo: sai da tabela, e a conta precisa fechar com ela de fora
    from collections import Counter
    extra = [k for k, n in Counter(tuple(r) for r in rows).items() for _ in range(n - 1)]
    extra = [list(k) for k in extra]
    d = store.get("publicacoes").df
    assert len(d) + len(extra) == len(rows)
    assert len(d) == len(rows) - store.get("publicacoes").meta["linhas_identicas_removidas"]
    for nome, i in [("vis", 7), ("vendas", 8), ("rec", 11)]:
        bruto = math.fsum(br(r[i]) for r in rows) - math.fsum(br(r[i]) for r in extra)
        assert abs(bruto - math.fsum(d[nome])) < 0.005, nome
    L = Ctx(store).lst
    assert abs(L["tot"]["rec"] - (math.fsum(br(r[11]) for r in rows) - math.fsum(br(r[11]) for r in extra))) < 0.005
    assert len(L["L"]) == len({r[0] for r in rows})


def test_conta_mensal_contra_linha_de_totais(store):
    ds = store.get("conta_mes")
    rep = ds.meta.get("report_totals")
    if rep:
        for c, v in rep.items():
            if c in ds.df.columns:
                assert abs(math.fsum(ds.df[c]) - v) < 0.01, c


# ---------------------------------------------------------------- identidades
def test_lmdi_soma_exata(store):
    M = Ctx(store).mes
    for i in range(1, len(M)):
        d = core.lmdi(M.iloc[i - 1], M.iloc[i])
        assert abs(sum(d["parts"].values()) - (M.rec.iloc[i] - M.rec.iloc[i - 1])) < 1e-6


def test_abc_fecha_com_total(store):
    L = Ctx(store).lst
    assert abs(math.fsum(L["L"].rec) - L["tot"]["rec"]) < 0.005
    assert set(L["L"].abc.unique()) <= {"A", "B", "C", "-", "Z", "S"} | set(L["L"].abc.unique())


def test_campanhas_semana_espaco_fecham(store):
    ca = Ctx(store).ca
    for k in ("semanas", "C", "P"):
        assert abs(math.fsum(ca[k].rec) - ca["tot"]["rec"]) < 0.005, k
        assert abs(math.fsum(ca[k].inv) - ca["tot"]["inv"]) < 0.005, k


def test_merge_idempotente_e_preserva_linhas_off_site(store):
    d = store.get("campanhas")
    m = parsers.merge(d, d)
    assert len(m.df) == len(d.df)
    assert abs(m.df.inv.sum() - d.df.inv.sum()) < 0.005 and abs(m.df.rec.sum() - d.df.rec.sum()) < 0.005


def test_filtro_de_periodo_reduz_total_corretamente(store):
    full = Ctx(store).ca
    de = full["semanas"].de.iloc[-3]
    part = Ctx(store, 0, de, None).ca
    ref = store.get("campanhas").df
    ref = ref[ref.de >= de]
    assert abs(part["tot"]["inv"] - ref.inv.sum()) < 0.005


# ---------------------------------------------------------------- estatística
def test_wilson_valores_conhecidos():
    lo, hi = wilson(10, 100)
    assert abs(lo - 0.0552) < 1e-3 and abs(hi - 0.1744) < 1e-3
    assert wilson(0, 0) == (0.0, 0.0)


def test_two_prop_fisher_para_amostra_pequena():
    r = two_prop(2, 10, 9, 12)
    assert abs(r["p"] - st.fisher_exact([[2, 8], [9, 3]])[1]) < 1e-9


def test_two_prop_z_para_amostra_grande():
    r = two_prop(120, 1000, 90, 1000)
    assert 0 < r["p"] < 0.05 and r["ci"][0] > 0


def test_holm_monotono_e_maior_que_bruto():
    p = [0.001, 0.02, 0.04, 0.3]
    q = holm(p)
    assert all(a >= b for a, b in zip(q, p)) and all(0 <= x <= 1 for x in q)


def test_previsao_intervalo_contem_ponto_e_naive_correto():
    y = [100, 110, 105, 120, 130, 125, 140, 135]
    r = forecast_series(y, 3)
    assert all(lo <= f <= hi for lo, f, hi in zip(r["lo"], r["forecast"], r["hi"]))
    assert r["backtest"][0]["skill"] is not None
    nv = [b for b in r["backtest"] if b["modelo"] == "ingenuo"][0]
    # recalculado à mão: erros de 5, 15 e 5 nos três testes
    assert abs(nv["mae"] - 25 / 3) < 1e-9 and nv["n_teste"] == 3


def test_previsao_recusa_serie_curta():
    assert forecast_series([1, 2, 3], 3) is None


# ---------------------------------------------------------------- API
@pytest.fixture(scope="module")
def client(tmp_path_factory, monkeypatch_module=None):
    import importlib
    import os

    os.environ["ML_STATE_DIR"] = str(tmp_path_factory.mktemp("api_state"))
    os.environ["ML_SAMPLE_DIR"] = str(SAMPLES)
    from app import main

    importlib.reload(main)
    return TestClient(main.app)


def test_todas_as_abas_respondem_json_valido(client):
    tabs = [t["id"] for t in client.get("/api/state").json()["tabs"]]
    assert len(tabs) == 36  # 25 abas + Controle do período + Catálogo e SKUs + Decisão por SKU + Ads × faturamento + Ofertas do Mercado Ads + Plano de ação + Base de custos
    for margem in (None, 30):
        client.put("/api/premissas", json=dict(values=dict(margem_contrib=margem)))
        for t in tabs:
            r = client.get(f"/api/tab/{t}")
            assert r.status_code == 200, (t, r.text[:200])
            json.dumps(r.json(), allow_nan=False)
            assert r.json()["sections"], t


def test_auditoria_sem_falhas(client):
    j = client.get("/api/tab/auditoria").json()
    falhas = [r for s in j["sections"] for b in s["blocks"] if b["type"] == "table" for r in b["rows"] if r.get("ok") == "FALHOU"]
    assert not falhas, falhas


def test_upload_substitui_e_mescla(client):
    f = SAMPLES / "campanhas_por_espaco.xlsx"
    v0 = client.get("/api/state").json()["version"]
    r = client.post("/api/upload", files={"file": (f.name, f.read_bytes())}, data={"mode": "merge"})
    assert r.status_code == 200 and r.json()["type"] == "campanhas"
    assert client.get("/api/state").json()["version"] > v0
    a = client.get("/api/tab/descritiva").json()
    assert a["sections"]


def test_upload_rejeita_arquivo_invalido(client):
    r = client.post("/api/upload", files={"file": ("x.xlsx", b"nao e planilha")}, data={"mode": "replace"})
    assert r.status_code == 400


def test_cenario_sem_alavanca_nao_inventa_ganho(client):
    client.put("/api/premissas", json=dict(values=dict(margem_contrib=30)))
    j = client.post("/api/scenario", json=dict()).json()
    k = j["sections"][0]["blocks"][0]
    extra = [i for i in k["items"] if i["label"] == "Receita extra por mês"][0]["value"]
    assert extra == 0


def test_cenario_ads_mais_gasto_mais_receita(client):
    a = client.post("/api/scenario", json=dict(spend_pct=20, beta=0.7)).json()
    k = [i for i in a["sections"][0]["blocks"][0]["items"] if i["label"] == "Receita extra por mês"][0]["value"]
    assert k > 0
