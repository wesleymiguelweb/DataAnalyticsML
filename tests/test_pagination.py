"""Contrato de paginação no servidor: auditoria e lotes importados."""

import json

import pytest
from fastapi.testclient import TestClient

from backend.app.api.pagination import MAX_PAGE_SIZE, PageParams, page_envelope
from backend.app.core.local_db import LocalStore
from backend.app.main import app


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "paging.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return store


def _audit(store: LocalStore, count: int, *, same_instant: bool = False) -> None:
    with store._connection() as connection:
        for index in range(count):
            store._insert_audit(connection, {
                "audit_id": f"a{index:04d}", "principal": "local", "action": "teste", "entity_type": "x",
                "entity_id": str(index), "created_at": "2026-12-08T10:00:00+00:00" if same_instant else f"2026-12-08T10:{index // 60:02d}:{index % 60:02d}+00:00",
            })


def _batches(store: LocalStore, count: int) -> None:
    with store._connection() as connection:
        for index in range(count):
            connection.execute(
                """INSERT INTO import_batches(batch_id, workspace_id, profile_id, data_source_id, dataset_type,
                       file_hash, status, rows_total, rows_valid, rows_quarantined, committed_at, manifest)
                   VALUES (?, 'ws_principal', 'loja_oficial', 'src', 'order_items', ?, 'active', 1, 1, 0, ?, ?)""",
                (f"b{index:04d}", f"h{index}", f"2026-11-{1 + index // 1000:02d}T00:{index // 60 % 60:02d}:{index % 60:02d}+00:00",
                 json.dumps({"index": index})),
            )


def test_envelope_math() -> None:
    page = page_envelope([1, 2], PageParams(page=2, page_size=2), total=5, sort="a:desc", tie_breaker="id")
    assert (page["page"], page["page_size"], page["total"], page["filtered_total"]) == (2, 2, 5, 5)
    assert page["has_more"] is True  # offset 2 + 2 itens < 5
    last = page_envelope([5], PageParams(page=3, page_size=2), total=5, sort="a:desc", tie_breaker="id")
    assert last["has_more"] is False


def test_audit_pages_are_complete_and_disjoint(store: LocalStore) -> None:
    _audit(store, 120)
    client = TestClient(app)
    first = client.get("/api/v1/admin/audit?page_size=50").json()
    assert (first["total"], first["page"], len(first["items"]), first["has_more"]) == (120, 1, 50, True)
    seen = [row["audit_id"] for row in first["items"]]
    for page in (2, 3):
        body = client.get(f"/api/v1/admin/audit?page={page}&page_size=50").json()
        seen += [row["audit_id"] for row in body["items"]]
    assert len(seen) == 120 and len(set(seen)) == 120            # nada repetido nem perdido
    assert seen == sorted(seen, reverse=True)                     # mais recentes primeiro
    assert body["has_more"] is False and len(body["items"]) == 20


def test_audit_tie_breaker_keeps_pages_stable(store: LocalStore) -> None:
    _audit(store, 30, same_instant=True)  # mesmo instante: sem desempate a ordem entre páginas é indefinida
    client = TestClient(app)
    ids = []
    for page in (1, 2, 3):
        ids += [r["audit_id"] for r in client.get(f"/api/v1/admin/audit?page={page}&page_size=10").json()["items"]]
    assert len(set(ids)) == 30 and ids == sorted(ids, reverse=True)


def test_page_beyond_the_end_is_empty_not_an_error(store: LocalStore) -> None:
    _audit(store, 3)
    body = TestClient(app).get("/api/v1/admin/audit?page=9&page_size=50").json()
    assert body["items"] == [] and body["total"] == 3 and body["has_more"] is False


def test_page_size_is_capped_and_validated(store: LocalStore) -> None:
    client = TestClient(app)
    assert client.get(f"/api/v1/admin/audit?page_size={MAX_PAGE_SIZE + 1}").status_code == 422
    assert client.get("/api/v1/admin/audit?page=0").status_code == 422


def test_batches_beyond_the_old_200_cut_are_still_reachable(store: LocalStore) -> None:
    _batches(store, 230)
    assert len(store.list_import_batches("ws_principal")) == 200      # o corte antigo, mantido para quem já usa
    client = TestClient(app)
    seen: list[str] = []
    page = 1
    while True:
        body = client.get(f"/api/v1/datasets/batches?page={page}&page_size=100").json()
        seen += [row["batch_id"] for row in body["items"]]
        if not body["has_more"]:
            break
        page += 1
    assert body["total"] == 230 and len(seen) == 230 and len(set(seen)) == 230
    assert "b0000" in seen                                            # o lote mais antigo estava fora da tela
