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
        b"order_id;order_date;sku;quantity;unit_price;status\n"
        b"P1;01/11/2026;SKU-A;1;10,00;paid\n"
        b"P2;02/11/2026;SKU-B;1;10,00;cancelled\n"
    )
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
    # A leitura diz de quando são os pedidos e o que existe publicado.
    assert result["period"] == {"from": "2026-11-01", "to": "2026-11-02"}
    assert result["data_as_of"] == "2026-11-02"
    assert result["available_period"] == {"from": "2026-11-01", "to": "2026-11-02"}

    # O seletor de período do topo vale para a saúde da conta, como para a DRE da mesma tela.
    scoped = client.get("/api/v1/analytics/account-health",
                        params={"workspace_id": "ws_principal", "period_from": "2026-11-02", "period_to": "2026-11-02"}).json()
    assert (scoped["total_orders"], scoped["cancelled_orders"]) == (1, 1)
    assert scoped["period"] == {"from": "2026-11-02", "to": "2026-11-02"}
    assert scoped["available_period"] == {"from": "2026-11-01", "to": "2026-11-02"}


def _line(order_id: str, status: str, day: str = "2026-11-01") -> dict:
    return {"fact_date": day, "payload": {"order_id": order_id, "order_date": day, "order_status": status}}


def test_an_order_with_a_cancelled_and_a_returned_item_is_counted_once() -> None:
    from backend.app.analytics.account_health import build_account_health

    report = build_account_health([
        _line("P1", "Entregue"),
        _line("P2", "Cancelada"), _line("P2", "Devolvida"),   # antes contava como cancelado E devolvido
        _line("P3", "Entregue"), _line("P3", "Devolvida", "2026-11-04"),
        _line("P4", "chargeback"),                             # mesma classificação da DRE por pedido
    ], workspace_id="ws", profile_id="p")
    assert (report["total_orders"], report["cancelled_orders"], report["returned_orders"],
            report["recognized_orders"]) == (4, 1, 2, 1)
    assert report["cancelled_orders"] + report["returned_orders"] + report["recognized_orders"] == report["total_orders"]
    assert (report["cancellation_rate_percent"], report["return_rate_percent"]) == ("25.00", "50.00")
    assert report["data_as_of"] == "2026-11-04"


def test_account_health_without_orders_is_unavailable_not_zero() -> None:
    from backend.app.analytics.account_health import build_account_health

    empty = build_account_health([], workspace_id="ws", profile_id="p")
    assert empty["status"] == "unavailable"
    assert empty["total_orders"] is None
    assert empty["data_as_of"] is None and empty["period"] == {"from": None, "to": None}
    assert empty["score"] is None
    assert empty["label"] == "Indisponível"

    # Linhas sem número de pedido não podem virar "conta saudável, score 100".
    no_ids = build_account_health(
        [{"payload": {"order_id": "", "order_status": "paid"}}], workspace_id="ws", profile_id="p",
    )
    assert no_ids["status"] == "unavailable"
    assert no_ids["score"] is None
    assert no_ids["cancellation_rate_percent"] is None
