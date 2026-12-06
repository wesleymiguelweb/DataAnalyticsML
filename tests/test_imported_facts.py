"""Testes do resumo de bases publicadas, sem soma com análises manuais."""

import json

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.imported_facts import summarize_imported_facts
from backend.app.core.local_db import LocalStore
from backend.app.imports.commit_service import commit_dataset
from backend.app.main import app


SOURCES = {
    "order_items": (
        "order_id;order_date;sku;quantity;unit_price;status\n"
        "P1;01/11/2026;SKU-A;2;10,50;paid\n"
        "P2;02/11/2026;SKU-B;1;20,00;paid\n"
    ).encode(),
    "product_ads": (
        "date;campaign_id;impressions;clicks;spend;attributed_revenue;attributed_orders\n"
        "01/11/2026;CAMP;1000;50;100,00;500,00;10\n"
    ).encode(),
}
MAPPINGS = {
    "order_items": {
        "order_id": "order_id", "order_date": "order_date", "sku": "sku",
        "quantity": "quantity", "unit_price": "unit_price", "order_status": "status",
    },
    "product_ads": {
        "date": "date", "campaign_id": "campaign_id", "impressions": "impressions",
        "clicks": "clicks", "spend": "spend", "attributed_revenue": "attributed_revenue",
        "attributed_orders": "attributed_orders",
    },
}


def test_order_items_summary_keeps_missing_components_unavailable() -> None:
    rows = [{
        "payload": json.dumps({
            "order_id": "P1", "order_date": "2026-11-01", "sku": "SKU-A",
            "quantity": "2", "line_amount": "21.00", "order_status": "paid",
        })
    }]
    summary = summarize_imported_facts(rows, "order_items")
    assert summary["metrics"]["average_item_price"] == "10.50"
    assert summary["metrics"]["order_count"] == 1
    assert "cogs" in summary["unavailable_components"]
    assert "margin" not in summary["metrics"] or summary["metrics"].get("contribution_after_ads") is None


def test_product_ads_uses_ratios_of_sums() -> None:
    rows = [{
        "payload": json.dumps({
            "date": "2026-11-01", "impressions": 1000, "clicks": 50,
            "spend": "100.00", "attributed_revenue": "500.00",
        })
    }]
    summary = summarize_imported_facts(rows, "product_ads")
    assert summary["metrics"]["ctr_percent"] == "5.00"
    assert summary["metrics"]["cpc"] == "2.00"
    assert summary["metrics"]["acos_percent"] == "20.00"
    assert summary["metrics"]["roas"] == "5.00"


def test_api_exposes_imported_summary_separately(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    store = LocalStore(tmp_path / "imported.db")
    store.initialize()
    for dataset_type in SOURCES:
        commit_dataset(
            store, file_name=f"{dataset_type}.csv", content=SOURCES[dataset_type],
            dataset_type=dataset_type, mapping=MAPPINGS[dataset_type],
            number_format="pt-BR", currency_code="BRL",
            workspace_id="ws", profile_id="p",
        )
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "analysis_repo", SimpleNamespace(get_all=lambda **_: []), raising=False)
    client = TestClient(app)

    orders = client.get(
        "/api/v1/analytics/imported-summary",
        params={"dataset_type": "order_items", "workspace_id": "ws"},
    ).json()
    assert orders["status"] == "partial_actual"
    assert orders["metrics"]["order_count"] == 2

    ads = client.get(
        "/api/v1/analytics/imported-summary",
        params={"dataset_type": "product_ads", "workspace_id": "ws"},
    ).json()
    assert ads["metrics"]["acos_percent"] == "20.00"

    deviations_response = client.get("/api/v1/analytics/deviations", params={"workspace_id": "ws"})
    assert deviations_response.status_code == 200, deviations_response.text
    deviations = deviations_response.json()
    assert deviations["imported"]["order_items"]["records"] == 2
    assert "não são somadas" in deviations["imported"]["note"]
