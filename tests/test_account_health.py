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


def test_account_health_without_orders_is_unavailable_not_zero() -> None:
    from backend.app.analytics.account_health import build_account_health

    empty = build_account_health([], workspace_id="ws", profile_id="p")
    assert empty["status"] == "unavailable"
    assert empty["total_orders"] is None
    assert empty["score"] is None
    assert empty["label"] == "Indisponível"

    # Linhas sem número de pedido não podem virar "conta saudável, score 100".
    no_ids = build_account_health(
        [{"payload": {"order_id": "", "order_status": "paid"}}], workspace_id="ws", profile_id="p",
    )
    assert no_ids["status"] == "unavailable"
    assert no_ids["score"] is None
    assert no_ids["cancellation_rate_percent"] is None
