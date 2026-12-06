from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.main import app


def _client() -> TestClient:
    return TestClient(app)


def _post_combine(left: bytes, right: bytes, **data: str) -> dict:
    response = _client().post(
        "/api/v1/imports/combine-preview",
        data={
            "left_key": "sku",
            "right_key": "seller_sku",
            "cardinality": "many_to_one",
            "same_source_confirmed": "true",
            "relationship_confirmed": "true",
            "left_number_format": "pt-BR",
            "right_number_format": "pt-BR",
            **data,
        },
        files={
            "left_file": ("orders.csv", left, "text/csv"),
            "right_file": ("products.csv", right, "text/csv"),
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_combine_preview_uses_exact_keys_full_outer_join_and_decimal_sql() -> None:
    result = _post_combine(
        (
            b"sku;quantity;email_cliente\n"
            b"SKU-A;2;person@example.com\n"
            b"SKU-A;1;other@example.com\n"
        ),
        (
            b"seller_sku;cogs;category\n"
            b"SKU-A;10,50;Cafe\n"
            b"SKU-B;20,00;Caneca\n"
        ),
    )

    assert result["status"] == "prepared_preview"
    assert result["publishable"] is False
    assert result["persistence_status"] == "preview_only"
    assert result["query_engine"] == "DuckDB"
    assert result["dataframe"]["row_count"] == 3
    assert result["reconciliation"] == {
        "left_rows": 2,
        "right_rows": 2,
        "matched_rows": 2,
        "unmatched_left_rows": 0,
        "unmatched_right_rows": 1,
        "null_left_keys": 0,
        "null_right_keys": 0,
        "output_rows": 3,
        "passed": True,
    }
    cogs_row = next(
        column for column in result["dataframe"]["columns"] if column["name"] == "right__cogs"
    )
    assert cogs_row["data_type"] == "decimal"
    assert result["dataframe"]["preview_rows"][0]["left__email_cliente"] == "[redigido]"
    assert Decimal(result["dataframe"]["preview_rows"][0]["right__cogs"]) == Decimal("10.5")
    assert result["lineage"]["sources"][0]["file_hash"]
    assert any("não some" in warning for warning in result["warnings"])


def test_combine_preview_blocks_duplicate_keys_on_the_unique_side() -> None:
    response = _client().post(
        "/api/v1/imports/combine-preview",
        data={
            "left_key": "sku",
            "right_key": "seller_sku",
            "cardinality": "many_to_one",
            "same_source_confirmed": "true",
            "relationship_confirmed": "true",
        },
        files={
            "left_file": ("orders.csv", b"sku;quantity\nSKU-A;1\n", "text/csv"),
            "right_file": (
                "products.csv",
                b"seller_sku;cogs\nSKU-A;10.00\nSKU-A;11.00\n",
                "text/csv",
            ),
        },
    )

    assert response.status_code == 422
    assert "chave única na base B" in response.json()["detail"]


def test_combine_preview_requires_source_and_relationship_confirmation() -> None:
    response = _client().post(
        "/api/v1/imports/combine-preview",
        data={
            "left_key": "sku",
            "right_key": "seller_sku",
            "cardinality": "one_to_one",
            "same_source_confirmed": "true",
        },
        files={
            "left_file": ("orders.csv", b"sku;quantity\nSKU-A;1\n", "text/csv"),
            "right_file": ("products.csv", b"seller_sku;cogs\nSKU-A;10.00\n", "text/csv"),
        },
    )

    assert response.status_code == 422
    assert "colunas escolhidas identificam" in response.json()["detail"]


def test_combine_preview_refuses_titles_as_relationship_keys() -> None:
    response = _client().post(
        "/api/v1/imports/combine-preview",
        data={
            "left_key": "produto",
            "right_key": "produto",
            "cardinality": "one_to_one",
            "same_source_confirmed": "true",
            "relationship_confirmed": "true",
        },
        files={
            "left_file": ("orders.csv", b"produto;quantity\nCafe;1\n", "text/csv"),
            "right_file": ("products.csv", b"produto;cogs\nCafe;10.00\n", "text/csv"),
        },
    )

    assert response.status_code == 422
    assert "identificador estável" in response.json()["detail"]


def test_import_profile_marks_safe_identifiers_and_sensitive_columns() -> None:
    response = _client().post(
        "/api/v1/imports/preview",
        files={
            "file": (
                "orders.csv",
                b"order_id;customer_email;product_title\n1001;buyer@example.com;Cafe\n",
                "text/csv",
            ),
        },
    )

    assert response.status_code == 200, response.text
    columns = {column["name"]: column for column in response.json()["columns"]}
    assert columns["order_id"]["is_identifier"] is True
    assert columns["order_id"]["sensitive"] is False
    assert columns["customer_email"]["is_identifier"] is False
    assert columns["customer_email"]["sensitive"] is True
    assert columns["product_title"]["is_identifier"] is False
