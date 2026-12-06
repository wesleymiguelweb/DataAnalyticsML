from __future__ import annotations

import csv
import io
import json
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app.main import app

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "product_ads_report_reference.csv"
ADS_MAPPING = {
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


def test_ads_report_export_contains_validated_rows_daily_summary_and_decisions() -> None:
    response = _client().post(
        "/api/v1/imports/export-report",
        data={
            "dataset_type": "product_ads",
            "mapping_json": json.dumps(ADS_MAPPING),
            "number_format": "pt-BR",
            "currency_code": "BRL",
        },
        files={"file": (FIXTURE.name, FIXTURE.read_bytes(), "text/csv")},
    )

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert {
            "resumo.csv",
            "dados_analisados.csv",
            "serie_temporal.csv",
            "pontos_para_decisao.csv",
            "manifesto.json",
        }.issubset(archive.namelist())
        records = list(
            csv.DictReader(
                io.StringIO(archive.read("dados_analisados.csv").decode("utf-8-sig")),
                delimiter=";",
            )
        )
        daily = list(
            csv.DictReader(
                io.StringIO(archive.read("serie_temporal.csv").decode("utf-8-sig")),
                delimiter=";",
            )
        )
        highlights = archive.read("pontos_para_decisao.csv").decode("utf-8-sig")
        manifest = json.loads(archive.read("manifesto.json"))

    assert len(records) == 7
    assert sum(int(row["clicks"]) for row in daily) == 380
    assert len(daily) == 7
    assert "Margem não calculada" in highlights
    assert manifest["persistence_status"] == "preview_only"
    assert manifest["source"]["file_hash"]


def test_order_item_export_neutralizes_formula_cells_and_includes_limitations() -> None:
    source = (
        b"order_id;order_date;sku;quantity;unit_price;order_item_id;order_status\n"
        b"1001;2026-11-20;=2+2;2;10,50;item-1;paid\n"
    )
    mapping = {
        "order_id": "order_id",
        "order_date": "order_date",
        "sku": "sku",
        "quantity": "quantity",
        "unit_price": "unit_price",
        "order_item_id": "order_item_id",
        "order_status": "order_status",
    }
    response = _client().post(
        "/api/v1/imports/export-report",
        data={
            "dataset_type": "order_items",
            "mapping_json": json.dumps(mapping),
            "number_format": "pt-BR",
            "currency_code": "BRL",
        },
        files={"file": ("orders.csv", source, "text/csv")},
    )

    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert {"por_sku.csv", "por_status.csv"}.issubset(archive.namelist())
        records = list(
            csv.DictReader(
                io.StringIO(archive.read("dados_analisados.csv").decode("utf-8-sig")),
                delimiter=";",
            )
        )
        highlights = archive.read("pontos_para_decisao.csv").decode("utf-8-sig")

    assert records[0]["sku"] == "'=2+2"
    assert records[0]["line_amount"] == "21.00"
    assert "Valor de linhas não é lucro nem liquidação" in highlights


def test_invalid_analysis_cannot_be_exported() -> None:
    source = (
        b"order_id;order_date;quantity;unit_price\n"
        b"1001;2026-11-20;0;10,50\n"
    )
    mapping = {
        "order_id": "order_id",
        "order_date": "order_date",
        "quantity": "quantity",
        "unit_price": "unit_price",
    }
    response = _client().post(
        "/api/v1/imports/export-report",
        data={"dataset_type": "order_items", "mapping_json": json.dumps(mapping)},
        files={"file": ("invalid-orders.csv", source, "text/csv")},
    )

    assert response.status_code == 422
    assert "corrija e valide" in response.json()["detail"]
