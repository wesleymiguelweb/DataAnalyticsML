"""Testes de publicação e rollback de lotes importados."""

import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app


SOURCE = (
    "order_id;order_date;sku;quantity;unit_price;status\n"
    "P1;01/11/2026;SKU-A;2;10,50;paid\n"
    "P2;02/11/2026;SKU-B;1;20,00;paid\n"
).encode()
MAPPING = {
    "order_id": "order_id", "order_date": "order_date", "sku": "sku",
    "quantity": "quantity", "unit_price": "unit_price", "order_status": "status",
}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "datasets.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def _commit(client: TestClient, workspace_id: str = "ws_principal"):
    return client.post(
        "/api/v1/datasets/commit",
        data={
            "dataset_type": "order_items",
            "mapping_json": json.dumps(MAPPING),
            "number_format": "pt-BR",
            "currency_code": "BRL",
            "workspace_id": workspace_id,
        },
        files={"file": ("orders.csv", SOURCE, "text/csv")},
    )


def test_commit_is_idempotent_and_rollback_hides_facts(client: TestClient) -> None:
    first = _commit(client)
    assert first.status_code == 201
    payload = first.json()
    assert payload["idempotent"] is False
    assert payload["rows_valid"] == 2
    batch_id = payload["batch_id"]

    second = _commit(client)
    assert second.status_code == 201
    assert second.json()["idempotent"] is True
    assert second.json()["batch_id"] == batch_id

    batches = client.get("/api/v1/datasets/batches").json()["items"]
    assert len(batches) == 1
    assert batches[0]["manifest"]["file_hash"]

    facts = client.get("/api/v1/datasets/facts", params={"dataset_type": "order_items"}).json()["items"]
    assert len(facts) == 2
    assert all(fact["batch_id"] == batch_id for fact in facts)

    rollback = client.post(
        f"/api/v1/datasets/batches/{batch_id}/rollback", data={"reason": "planilha incorreta"}
    )
    assert rollback.status_code == 200
    assert client.get("/api/v1/datasets/facts").json()["items"] == []
    assert client.get("/api/v1/datasets/batches").json()["items"][0]["status"] == "rolled_back"


def test_invalid_dataset_is_rejected(client: TestClient) -> None:
    response = client.post(
        "/api/v1/datasets/commit",
        data={"dataset_type": "inexistente", "mapping_json": json.dumps(MAPPING)},
        files={"file": ("orders.csv", SOURCE, "text/csv")},
    )
    assert response.status_code == 422


def test_invalid_rows_go_to_quarantine(client: TestClient) -> None:
    source = (
        "order_id;order_date;sku;quantity;unit_price;status\n"
        ";01/11/2026;SKU-A;2;10,50;paid\n"
    ).encode()
    response = client.post(
        "/api/v1/datasets/commit",
        data={"dataset_type": "order_items", "mapping_json": json.dumps(MAPPING)},
        files={"file": ("orders.csv", source, "text/csv")},
    )
    assert response.status_code == 422
    assert "corrija" in str(response.json()["detail"]).lower()


def test_batches_facts_and_rollback_are_scoped_to_workspace(client: TestClient) -> None:
    store = app.state.local_store
    store.create_workspace("ws_outro", "Outro workspace", "local")

    primary = _commit(client, "ws_principal").json()
    other = _commit(client, "ws_outro").json()
    assert primary["batch_id"] != other["batch_id"]

    primary_facts = client.get("/api/v1/datasets/facts", params={"workspace_id": "ws_principal"}).json()["items"]
    other_facts = client.get("/api/v1/datasets/facts", params={"workspace_id": "ws_outro"}).json()["items"]
    assert len(primary_facts) == len(other_facts) == 2
    assert {row["workspace_id"] for row in primary_facts} == {"ws_principal"}
    assert {row["workspace_id"] for row in other_facts} == {"ws_outro"}

    denied = client.post(
        f"/api/v1/datasets/batches/{other['batch_id']}/rollback",
        data={"reason": "não deve atingir outro workspace", "workspace_id": "ws_principal"},
    )
    assert denied.status_code == 422
    assert len(client.get("/api/v1/datasets/facts", params={"workspace_id": "ws_outro"}).json()["items"]) == 2


def test_import_batch_and_facts_commit_atomically(tmp_path) -> None:
    store = LocalStore(tmp_path / "atomic.db")
    store.initialize()
    repeated_fact = {
        "fact_id": "same-id", "grain": "order_item", "entity_id": "order-1",
        "fact_date": "2026-11-01", "source_row": 2, "payload": {"amount": "10.00"},
    }
    with pytest.raises(sqlite3.IntegrityError):
        store.publish_import_batch(
            batch_id="batch-atomic", workspace_id="ws_principal", profile_id="p",
            data_source_id="src-atomic", dataset_type="order_items", file_hash="hash",
            rows_total=2, rows_valid=2, rows_quarantined=0, committed_at="2026-11-24T00:00:00+00:00",
            manifest={"workspace_id": "ws_principal"}, facts=[repeated_fact, repeated_fact],
            quarantine=[], audit={
                "audit_id": "audit-atomic", "principal": "local", "action": "import.commit",
                "entity_type": "import_batch", "entity_id": "batch-atomic", "after": {}, "reason": "test",
            },
        )
    assert store.get_import_batch("batch-atomic", "ws_principal") is None
    assert store.list_silver_facts("ws_principal") == []
