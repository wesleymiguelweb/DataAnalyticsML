from __future__ import annotations

import json
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.main import app

_SALES = (
    b"order_id;order_date;sku;quantity;line_amount;order_item_id;order_status\n"
    b"O-1;10/01/2026;SKU-1;2;100,00;I-1;paid\n"
    b"O-2;10/02/2026;SKU-1;1;70,00;I-2;paid\n"
    b"O-3;10/02/2026;SKU-2;1;20,00;I-3;cancelled\n"
    b"O-4;10/02/2026;sku-unknown;1;10,00;I-4;paid\n"
    b"O-5;10/02/2026;;1;5,00;I-5;paid\n"
)
_COSTS = (
    b"sku;valid_from;cogs\n"
    b"SKU-1;01/01/2026;30,00\n"
    b"SKU-1;01/02/2026;40,00\n"
    b"SKU-2;01/03/2026;8,00\n"
)
_SALES_MAPPING = {
    "order_id": "order_id",
    "order_date": "order_date",
    "sku": "sku",
    "quantity": "quantity",
    "total_amount": "line_amount",
    "order_item_id": "order_item_id",
    "order_status": "order_status",
}
_COSTS_MAPPING = {"sku": "sku", "valid_from": "valid_from", "cogs": "cogs"}


def _request(sales: bytes = _SALES, costs: bytes = _COSTS, **form: str):
    return TestClient(app).post(
        "/api/v1/imports/sku-cost-preview",
        data={
            "sales_mapping_json": json.dumps(_SALES_MAPPING),
            "costs_mapping_json": json.dumps(_COSTS_MAPPING),
            "sales_number_format": "pt-BR",
            "costs_number_format": "pt-BR",
            "currency_code": "BRL",
            **form,
        },
        files={
            "sales_file": ("sales.csv", sales, "text/csv"),
            "costs_file": ("costs.csv", costs, "text/csv"),
        },
    )


def test_sku_cost_preview_uses_exact_sku_and_cost_valid_on_order_date() -> None:
    response = _request()

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == "validated"
    assert result["publishable"] is False
    assert result["persistence_status"] == "preview_only"
    assert result["cost_coverage_status"] == "partial_actual"
    assert result["metrics"]["line_count"] == 5
    assert result["metrics"]["costed_line_count"] == 2
    assert result["metrics"]["unmatched_sku_rows"] == 1
    assert result["metrics"]["missing_effective_cost_rows"] == 2
    assert Decimal(result["metrics"]["cogs_amount_on_costed_lines"]) == Decimal("100.0000000000")
    assert Decimal(result["metrics"]["line_amount_after_cogs_on_costed_lines"]) == Decimal("70.0000000000")
    sku = next(row for row in result["top_skus"] if row["sku"] == "SKU-1")
    assert Decimal(sku["cogs_amount"]) == Decimal("100.0000000000")
    assert result["lineage"]["join_key"] == "exact_sku"
    assert "cancelled" in {row["order_status"] for row in result["status_breakdown"]}
    assert any("não representa margem" in item["title"].lower() for item in result["decision_highlights"])
    assert any("todos os status" in warning.lower() for warning in result["warnings"])


def test_sku_cost_preview_rejects_duplicate_effective_cost_for_same_sku() -> None:
    costs = (
        b"sku;valid_from;cogs\n"
        b"SKU-1;01/01/2026;30,00\n"
        b"SKU-1;01/01/2026;31,00\n"
    )

    response = _request(costs=costs)

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "invalid"
    assert result["invalid_rows"] == 1
    assert "mesmo SKU" in result["errors"][0]["message"]


def test_sku_cost_preview_requires_sku_mapping_and_valid_currency() -> None:
    missing_sku = dict(_SALES_MAPPING)
    missing_sku.pop("sku")
    response = _request(sales_mapping_json=json.dumps(missing_sku))
    assert response.status_code == 422
    assert "Mapeie SKU" in response.json()["detail"]

    bad_currency = _request(currency_code="REAL")
    assert bad_currency.status_code == 422
    assert "moeda ISO" in bad_currency.json()["detail"]


def test_sku_cost_preview_rejects_mixed_currency_values_when_column_is_mapped() -> None:
    sales_mapping = {**_SALES_MAPPING, "currency_code": "currency"}
    sales = (
        b"order_id;order_date;sku;quantity;line_amount;currency\n"
        b"O-1;10/01/2026;SKU-1;1;100,00;USD\n"
    )

    response = _request(
        sales=sales,
        sales_mapping_json=json.dumps(sales_mapping),
        currency_code="BRL",
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "invalid"
    assert result["errors"][0]["field"] == "currency_code"
    assert "USD" in result["errors"][0]["message"]
