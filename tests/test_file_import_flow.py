from __future__ import annotations

import json
from io import BytesIO
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook
from openpyxl.worksheet.table import Table, TableStyleInfo
from fastapi.testclient import TestClient

from backend.app.imports.service import ImportFileError, parse_file, profile_file
from backend.app.main import app
from backend.app.pipeline.mapping import ValueNormalizer

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "product_ads_report_reference.csv"
MAPPING = {
    "date": "data",
    "report_row_type": "report_row_type",
    "clicks": "cliques",
    "impressions": "impressoes",
    "spend": "custo_fonte",
    "attributed_revenue": "vendas_totais_valor",
    "attributed_orders": "vendas_totais_qtd",
    "direct_attributed_revenue": "vendas_diretas_valor",
    "direct_attributed_orders": "vendas_diretas_qtd",
    "indirect_attributed_revenue": "vendas_indiretas_valor",
    "indirect_attributed_orders": "vendas_indiretas_qtd",
}


def _client() -> TestClient:
    return TestClient(app)


def test_preview_profiles_ads_csv_and_suggests_fields() -> None:
    response = _client().post(
        "/api/v1/imports/preview",
        files={"file": (FIXTURE.name, FIXTURE.read_bytes(), "text/csv")},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["row_count"] == 8
    assert data["supported_dataset"] == "product_ads"
    assert data["file_hash"] and len(data["file_hash"]) == 64
    assert next(column for column in data["columns"] if column["name"] == "cliques")["suggested_field"] == "clicks"


def test_preview_redacts_personal_columns_but_keeps_product_data_visible() -> None:
    source = b"sku,nome_produto,email_cliente,telefone\nSKU-1,Cafeteira,ana@example.com,11999999999\n"
    response = _client().post(
        "/api/v1/imports/preview",
        files={"file": ("products.csv", source, "text/csv")},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["preview"][0]["nome_produto"] == "Cafeteira"
    assert data["preview"][0]["email_cliente"] == "[redigido]"
    assert data["preview"][0]["telefone"] == "[redigido]"
    assert next(column for column in data["columns"] if column["name"] == "email_cliente")["examples"] == ["[redigido]"]
    assert "ana@example.com" not in response.text


def test_preview_suggests_exact_canonical_headers_for_order_items() -> None:
    source = b"order_id,order_date,sku,quantity,unit_price\nP1,2026-11-01,SKU-A,2,10.50\n"
    response = _client().post(
        "/api/v1/imports/preview",
        files={"file": ("orders.csv", source, "text/csv")},
    )

    assert response.status_code == 200
    suggested = {column["name"]: column["suggested_field"] for column in response.json()["columns"]}
    assert suggested == {
        "order_id": "order_id",
        "order_date": "order_date",
        "sku": "sku",
        "quantity": "quantity",
        "unit_price": "unit_price",
    }


def test_preview_recognizes_line_amount_as_order_item_total() -> None:
    source = b"order_id,order_date,sku,quantity,line_amount\nP1,2026-11-01,SKU-A,2,10.50\n"
    response = _client().post(
        "/api/v1/imports/preview",
        files={"file": ("orders.csv", source, "text/csv")},
    )

    assert response.status_code == 200
    suggested = {column["name"]: column["suggested_field"] for column in response.json()["columns"]}
    assert suggested["line_amount"] == "total_amount"


def test_product_ads_validation_reconciles_source_totals_without_persisting() -> None:
    response = _client().post(
        "/api/v1/imports/validate-product-ads",
        data={"mapping_json": json.dumps(MAPPING)},
        files={"file": (FIXTURE.name, FIXTURE.read_bytes(), "text/csv")},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "validated"
    assert result["publishable"] is False
    assert result["persistence_status"] == "preview_only"
    assert result["reconciliation_passed"] is True
    assert result["metrics"]["clicks"] == 380
    assert result["metrics"]["impressions"] == 216271
    assert result["metrics"]["spend"] == "67.25"
    assert result["metrics"]["attributed_revenue"] == "934.01"
    assert result["metrics"]["attributed_orders"] == 32
    assert Decimal(result["metrics"]["acos_percent"]).quantize(Decimal("0.0001")) == Decimal("7.2001")
    assert Decimal(result["metrics"]["roas"]).quantize(Decimal("0.0001")) == Decimal("13.8886")


def test_product_ads_validation_blocks_missing_values_and_reconciliation_mismatch() -> None:
    original = FIXTURE.read_bytes()
    missing_value = original.replace(b";48;31999;", b";;31999;", 1)
    invalid = _client().post(
        "/api/v1/imports/validate-product-ads",
        data={"mapping_json": json.dumps(MAPPING)},
        files={"file": (FIXTURE.name, missing_value, "text/csv")},
    )
    assert invalid.status_code == 200
    assert invalid.json()["status"] == "invalid"
    assert invalid.json()["publishable"] is False
    assert invalid.json()["invalid_rows"] == 1

    mismatch = original.replace(b";48;31999;", b";48;31998;", 1)
    unreconciled = _client().post(
        "/api/v1/imports/validate-product-ads",
        data={"mapping_json": json.dumps(MAPPING)},
        files={"file": (FIXTURE.name, mismatch, "text/csv")},
    )
    assert unreconciled.status_code == 200
    assert unreconciled.json()["status"] == "invalid"
    assert unreconciled.json()["reconciliation_passed"] is False


def test_xlsx_named_table_can_be_selected_and_profiled() -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Ads"
    sheet.append(["data", "cliques", "impressoes"])
    sheet.append(["2026-04-01", 2, 100])
    table = Table(displayName="AdsData", ref="A1:C2")
    table.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
    sheet.add_table(table)
    output = BytesIO()
    workbook.save(output)
    workbook.close()

    parsed = parse_file("ads.xlsx", output.getvalue(), sheet_name="Ads", table_name="AdsData")
    profile = profile_file(parsed)

    assert profile["selected_sheet"] == "Ads"
    assert profile["selected_table"] == "AdsData"
    assert profile["row_count"] == 1
    assert profile["columns"][1]["inferred_type"] == "integer"


def test_preview_rejects_duplicate_headers_and_unsupported_formats() -> None:
    try:
        parse_file("duplicate.csv", b"a;a\n1;2\n")
    except ImportFileError as error:
        assert "duplicados" in str(error)
    else:
        raise AssertionError("Expected duplicate headers to be rejected")

    try:
        parse_file("binary.pdf", b"not a supported format")
    except ImportFileError as error:
        assert "não suportado" in str(error)
    else:
        raise AssertionError("Expected unsupported file type to be rejected")


def test_order_items_are_aggregated_in_duckdb_with_currency_and_status_visible() -> None:
    source = (
        "order_id;order_date;sku;quantity;unit_price;order_item_id;status\n"
        "P1;01/11/2026;SKU-A;2;10,50;I1;paid\n"
        "P1;01/11/2026;SKU-B;1;5,00;I2;paid\n"
        "P2;02/11/2026;;1;20,00;I1;cancelled\n"
    ).encode()
    mapping = {
        "order_id": "order_id",
        "order_date": "order_date",
        "sku": "sku",
        "quantity": "quantity",
        "unit_price": "unit_price",
        "order_item_id": "order_item_id",
        "order_status": "status",
    }

    response = _client().post(
        "/api/v1/imports/validate-order-items",
        data={"mapping_json": json.dumps(mapping), "currency_code": "BRL", "number_format": "pt-BR"},
        files={"file": ("orders.csv", source, "text/csv")},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "validated"
    assert result["metrics"]["line_revenue"] == "46.0000000000"
    assert result["metrics"]["order_count"] == 2
    assert result["metrics"]["quantity"] == "4.0000000000"
    assert Decimal(result["metrics"]["average_item_price"]) == Decimal("11.5")
    assert result["metrics"]["missing_sku_rows"] == 1
    assert result["lineage"]["sql_engine"] == "DuckDB"
    assert sum(row["order_count"] for row in result["status_breakdown"]) == 2
    assert any("não foram excluídas automaticamente" in warning for warning in result["warnings"])
    assert result["top_skus"][0]["sku"] == "SKU-A"


def test_order_items_reject_invalid_rows_and_preserve_explicit_locale_parsing() -> None:
    assert ValueNormalizer.parse_decimal("1.234,56", "pt-BR") == Decimal("1234.56")
    assert ValueNormalizer.parse_decimal("1,234.56", "en-US") == Decimal("1234.56")
    assert ValueNormalizer.parse_integer("1,234", "en-US") == 1234

    mapping = {"order_id": "order_id", "order_date": "date", "quantity": "qty", "total_amount": "line"}
    response = _client().post(
        "/api/v1/imports/validate-order-items",
        data={"mapping_json": json.dumps(mapping), "number_format": "en-US", "currency_code": "USD"},
        files={
            "file": (
                "orders.csv",
                b'order_id,date,qty,line\n,"2026-11-01",1,"1,234.50"\n',
                "text/csv",
            )
        },
    )

    assert response.status_code == 200
    assert response.json()["status"] == "invalid"
    assert "order_id" in response.json()["errors"][0]["message"]
