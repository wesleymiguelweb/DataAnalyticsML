"""Teste do score de saude da conta (inspirado no Metrify)."""

import json

from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app


def test_account_health_endpoint_returns_score(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "health.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    client = TestClient(app)

    source = (
        "order_id;order_date;sku;quantity;unit_price;status\n"
        "P1;01/11/2026;SKU-A;1;10,00;paid\n"
        "P2;02/11/2026;SKU-B;1;10,00;cancelled\n"
    ).encode()
    mapping = {"order_id": "order_id", "order_date": "order_date", "sku": "sku", "quantity": "quantity", "unit_price": "unit_price", "order_status": "status"}
    response = client.post(
        "/api/v1/datasets/commit",
        data={"dataset_type": "order_items", "mapping_json": json.dumps(mapping), "workspace_id": "ws_principal"},
        files={"file": ("orders.csv", source, "text/csv")},
    )
    assert response.status_code == 201

    health = client.get("/api/v1/analytics/account-health", params={"workspace_id": "ws_principal"})
    assert health.status_code == 200, health.text
    result = health.json()
    assert result["total_orders"] == 2
    assert result["cancelled_orders"] == 1
    assert result["score"] is not None
    assert "mediation" in result["unavailable_components"]
