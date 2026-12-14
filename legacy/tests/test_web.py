"""Versão web: serialização sem perda, ponte rpc e conferência com o painel do Mercado Ads."""
import json
from pathlib import Path

import pytest

from app import web
from app.ctx import Ctx
from app.store import Store, ds_from_json, ds_to_json
from app.tab_cruzamento import conferencia_painel

SAMPLES = Path(__file__).resolve().parent.parent / "sample_data"


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    return Store(tmp_path_factory.mktemp("w"), SAMPLES)


def test_serializacao_sem_perda(store):
    for t, ds in store.datasets.items():
        b = ds_from_json(ds_to_json(ds))
        assert ds.df.equals(b.df) and list(ds.df.dtypes) == list(b.df.dtypes), t
        assert all(ds.meta[k] == b.meta[k] for k in ds.meta), t


def test_conferencia_painel_bate_com_conta_manual(store):
    store.premissas.save(dict(painel_de="2026-11-02", painel_ate="2026-11-29", painel_inv=6000, painel_rec=100000))
    cp = conferencia_painel(Ctx(store))
    d = store.get("campanhas").df
    semanas = d[(d.de >= "2026-11-02") & (d.ate <= "2026-11-29")]
    assert abs(cp["inv_r"] - semanas.inv.sum()) < 0.01 and abs(cp["rec_r"] - semanas.rec.sum()) < 0.01
    assert abs(cp["gap_inv"] - (semanas.inv.sum() / 6000 - 1)) < 1e-9
    store.premissas.save({})


def test_ponte_rpc(tmp_path, store):
    amostras = tmp_path / "amostras"
    amostras.mkdir()
    for t, ds in store.datasets.items():
        (amostras / f"{t}.json").write_text(ds_to_json(ds), "utf-8")
    st = json.loads(web.init(str(tmp_path / "estado"), str(amostras)))
    # sem amostra: custos e tabela de preço são internos; pedidos e vendas do ML trazem dados de comprador e não vão como exemplo
    assert all(d["loaded"] for d in st["datasets"] if d["type"] not in ("custos", "tabela_preco", "pedidos", "vendas_ml"))
    r = json.loads(web.rpc("tab", json.dumps({"tab": "auditoria", "_hoje": "2026-11-30"})))
    assert r["status"] == 200
    falhas = [x for s in r["json"]["sections"] for b in s["blocks"] if b["type"] == "table" for x in b["rows"] if x.get("ok") == "FALHOU"]
    assert not falhas
    assert json.loads(web.rpc("tab", json.dumps({"tab": "inexistente"})))["status"] == 404
    assert json.loads(web.rpc("premissas_put", json.dumps({"values": {"margem_contrib": 30}})))["status"] == 200
    e = json.loads(web.rpc("estado_json"))["json"]
    assert e["premissas"]["margem_contrib"] == 30
    f = json.loads(web.rpc("export", json.dumps({"name": "promocoes"})))
    assert f["status"] == 200 and f["json"]["name"].endswith(".xlsx") and len(f["json"]["b64"]) > 1000
    up = json.loads(web.rpc("upload", json.dumps({"filename": "c.xlsx", "mode": "merge"}), (SAMPLES / "campanhas_por_espaco.xlsx").read_bytes()))
    assert up["status"] == 200 and up["json"]["type"] == "campanhas"
    assert ds_from_json(up["json"]["dataset_json"]).df.equals(store.get("campanhas").df)
