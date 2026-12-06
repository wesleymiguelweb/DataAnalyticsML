"""Testes de metas, guardrails, entradas manuais e quarentena."""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path) -> TestClient:
    store = LocalStore(tmp_path / "planning.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_catalogs_come_from_semantic_files(client: TestClient) -> None:
    payload = client.get("/api/v1/planning/catalogs").json()
    assert "net_sales" in payload["metric_ids"]
    assert any(item["field_code"] == "sku_unit_cost" for item in payload["manual_fields"])


def test_targets_and_guardrails_validate_metric_ids(client: TestClient) -> None:
    bad_target = client.post("/api/v1/planning/targets", json={
        "metric_id": "metric_inexistente", "period_start": "2026-11-01",
        "period_end": "2026-11-30", "target_value": "1000",
    })
    assert bad_target.status_code == 422

    target = client.post("/api/v1/planning/targets", json={
        "metric_id": "net_sales", "grain": "account", "period_start": "2026-11-01",
        "period_end": "2026-11-30", "target_value": "50000.00",
    })
    assert target.status_code == 201
    assert target.json()["target_value"] == "50000.00"
    assert client.get("/api/v1/planning/targets").json()["items"][0]["metric_id"] == "net_sales"

    guardrail = client.post("/api/v1/planning/guardrails", json={
        "metric_id": "contribution_margin_after_ads", "min_value": "8.00",
        "effective_from": "2026-11-01",
    })
    assert guardrail.status_code == 201
    assert client.get("/api/v1/planning/guardrails").json()["items"][0]["min_value"] == "8.00"


def test_manual_entry_requires_catalog_field_and_approval(client: TestClient) -> None:
    bad = client.post("/api/v1/planning/manual-entries", json={
        "entity_type": "sku", "entity_id": "SKU-1", "field_code": "campo_qualquer",
        "value": "10", "valid_from": "2026-11-01", "justification": "teste",
    })
    assert bad.status_code == 422

    created = client.post("/api/v1/planning/manual-entries", json={
        "entity_type": "sku", "entity_id": "SKU-1", "field_code": "sku_unit_cost",
        "value": "12.50", "currency_code": "BRL", "valid_from": "2026-11-01",
        "justification": "Custo informado pelo ERP", "entry_kind": "supplement",
    })
    assert created.status_code == 201
    entry_id = created.json()["entry_id"]
    assert created.json()["status"] == "pending_review"

    approved = client.post(f"/api/v1/planning/manual-entries/{entry_id}/approve")
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    assert approved.json()["approved_by"] == "local"


def test_correction_requires_justification_and_links_previous(client: TestClient) -> None:
    first = client.post("/api/v1/planning/manual-entries", json={
        "entity_type": "sku", "entity_id": "SKU-2", "field_code": "sku_unit_cost",
        "value": "10", "valid_from": "2026-11-01", "justification": "inicial",
    }).json()
    bad = client.post("/api/v1/planning/manual-entries", json={
        "entity_type": "sku", "entity_id": "SKU-2", "field_code": "sku_unit_cost",
        "value": "11", "valid_from": "2026-11-02", "justification": "",
        "entry_kind": "correction", "supersedes": first["entry_id"],
    })
    assert bad.status_code == 422

    correction = client.post("/api/v1/planning/manual-entries", json={
        "entity_type": "sku", "entity_id": "SKU-2", "field_code": "sku_unit_cost",
        "value": "11", "valid_from": "2026-11-02", "justification": "reajuste do fornecedor",
        "entry_kind": "correction", "supersedes": first["entry_id"],
    })
    assert correction.status_code == 201
    assert correction.json()["supersedes"] == first["entry_id"]
    assert len(client.get("/api/v1/planning/manual-entries").json()["items"]) == 2


def test_quarantine_can_be_resolved(client: TestClient) -> None:
    store = app.state.local_store
    store.publish_import_batch(
        batch_id="batch-1", workspace_id="ws_principal", profile_id="loja_oficial",
        data_source_id="source-1", dataset_type="order_items", file_hash="hash-1",
        rows_total=1, rows_valid=1, rows_quarantined=0, committed_at="2026-11-24T00:00:00+00:00",
        manifest={"workspace_id": "ws_principal"}, facts=[], quarantine=[],
        audit={
            "audit_id": "audit-batch-1", "principal": "local", "action": "import.commit",
            "entity_type": "import_batch", "entity_id": "batch-1", "after": {}, "reason": "fixture",
        },
    )
    created = client.post("/api/v1/planning/quarantine", json={
        "batch_id": "batch-1", "source_row": 42, "reason_code": "missing_cmv",
        "payload": {"sku": "SKU-3"},
    })
    assert created.status_code == 201
    quarantine_id = created.json()["quarantine_id"]

    resolved = client.post(f"/api/v1/planning/quarantine/{quarantine_id}/resolve", json={"note": "custo cadastrado"})
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "resolved"
    assert resolved.json()["resolution_note"] == "custo cadastrado"


def test_planning_records_survive_new_store(tmp_path) -> None:
    store = LocalStore(tmp_path / "planning.db")
    store.initialize()
    from backend.app.planning.service import create_target

    create_target(
        store, workspace_id="ws", profile_id="p", metric_id="net_sales",
        grain="account", period_start=date(2026, 11, 1), period_end=date(2026, 11, 30),
        target_value="100", entity_id=None, created_by="local",
    )
    rows = LocalStore(tmp_path / "planning.db").list_records("targets")
    assert rows[0]["metric_id"] == "net_sales"
