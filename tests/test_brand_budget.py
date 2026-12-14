"""Verba por marca: marca de cada anúncio, teto em R$, piso em % (três bases) e planilha de marcas."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.brand_budget import brand_from_campaign, parse_mapping_file
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_sales_report import sale, workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "brands.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def seed(client: TestClient) -> None:
    rows = [
        # outubro (base "mês anterior")
        sale("10", "10 de outubro de 2026 10:00 hs.", "Entregue", 1, 1000.0, -100.0, "", 900.0, sku="R-1", listing="MLB1", price=1000.0),
        sale("11", "11 de outubro de 2026 10:00 hs.", "Entregue", 1, 500.0, -50.0, "", 450.0, sku="S-1", listing="MLB3", price=500.0),
        # novembro
        sale("20", "10 de novembro de 2026 10:00 hs.", "Entregue", 2, 2000.0, -200.0, "", 1800.0, sku="R-1", listing="MLB1", price=1000.0),
        sale("21", "11 de novembro de 2026 10:00 hs.", "Entregue", 1, 300.0, -30.0, "", 270.0, sku="R-2", listing="MLB2", price=300.0),
        sale("22", "12 de novembro de 2026 10:00 hs.", "Entregue", 1, 800.0, -80.0, "", 720.0, sku="S-1", listing="MLB3", price=800.0),
        sale("23", "13 de novembro de 2026 10:00 hs.", "Entregue", 1, 400.0, -40.0, "", 360.0, sku="X-1", listing="MLB9", price=400.0),
    ]
    publish(client, workbook(rows), "vendas.xlsx")
    ads = ads_period(
        date(2026, 11, 1), date(2026, 11, 30),
        ads_row("Rofer [A]", "MLB1", spend="60.00", revenue="2000.00", direct_revenue="2000.00", indirect_revenue="0"),
        # anúncio da Rofer numa campanha genérica: o gasto segue a marca do anúncio (informada depois)
        ads_row("1.Em Alta", "MLB2", spend="15.00", revenue="0", direct_revenue="0", indirect_revenue="0", direct_orders=0, total_orders=0),
        ads_row("Silver Plastic [A]", "MLB3", spend="10.00", revenue="800.00", direct_revenue="800.00", indirect_revenue="0"),
        # mesmo anúncio em campanhas de duas marcas: conflito
        ads_row("Rofer [B]", "MLB9", spend="5.00", revenue="0", direct_revenue="0", indirect_revenue="0", direct_orders=0, total_orders=0),
        ads_row("Silver Plastic [B]", "MLB9", spend="5.00", revenue="0", direct_revenue="0", indirect_revenue="0", direct_orders=0, total_orders=0),
    )
    publish(client, ads, "ads.xlsx")


def by_brand(body: dict) -> dict[str, dict]:
    return {row["brand"]: row for row in body["rows"]}


def test_no_sales_imported_means_unavailable_not_zero(client: TestClient) -> None:
    ads = ads_period(
        date(2026, 11, 1), date(2026, 11, 30),
        ads_row("Rofer [A]", "MLB1", spend="60.00", revenue="2000.00", direct_revenue="2000.00", indirect_revenue="0"),
    )
    publish(client, ads, "ads.xlsx")
    saved = client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Rofer", "cap_amount": "500.00", "floor_pct": "10", "floor_base": "mes_anterior"}]})
    assert saved.status_code == 200, saved.text

    body = client.get("/api/v1/management/brand-budget?month=2026-11").json()
    row = by_brand(body)["Rofer"]

    assert row["spend"] == "60.00"
    # Sem nenhum relatório de vendas, faturamento e base do piso são ausentes: nada de R$ 0,00 nem de
    # piso de "10% de R$ 0" aparecendo como se fosse número real.
    assert row["revenue_month"] is None and row["revenue_previous_month"] is None
    assert row["floor_base_value"] is None and row["floor_pct_amount"] is None and row["floor_amount"] is None
    assert body["totals"]["revenue_month"] is None


def test_brand_from_campaign_name() -> None:
    assert brand_from_campaign("Rofer [A]") == "Rofer"
    assert brand_from_campaign("Silver Plastic [B-C]") == "Silver Plastic"
    assert brand_from_campaign("1.Em Alta") is None


def test_brand_resolution_order_and_conflicts(client: TestClient) -> None:
    seed(client)
    body = client.get("/api/v1/management/brand-budget?month=2026-11").json()
    rows = by_brand(body)
    assert rows["Rofer"]["spend"] == "60.00" and rows["Rofer"]["revenue_month"] == "2000.00"
    assert rows["Sem marca"]["spend"] == "25.00"  # MLB2 (campanha genérica) + MLB9 (conflito)
    assert body["totals"]["conflicts"] == 1

    pending = client.get("/api/v1/management/brands?month=2026-11").json()
    origins = {r["listing_id"]: (r["origin"], r["candidates"]) for r in pending["rows"]}
    assert origins["MLB9"] == ("conflito", ["Rofer", "Silver Plastic"])
    assert origins["MLB2"][0] == "sem_marca"

    # Anúncio informado vence o nome da campanha; SKU informado cobre venda sem anúncio de marca.
    saved = client.put("/api/v1/management/brands", json={"items": [
        {"key_type": "listing", "key": "mlb2", "brand": "rofer"},
        {"key_type": "listing", "key": "MLB9", "brand": "Silver Plastic"},
    ]})
    assert saved.status_code == 200
    rows = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    assert rows["Rofer"]["spend"] == "75.00" and rows["Rofer"]["revenue_month"] == "2300.00"
    assert rows["Silver Plastic"]["spend"] == "20.00" and rows["Silver Plastic"]["revenue_month"] == "1200.00"
    assert "Sem marca" not in rows


def test_cap_and_floor_with_three_bases(client: TestClient) -> None:
    seed(client)
    client.put("/api/v1/management/brands", json={"items": [{"key_type": "listing", "key": "MLB9", "brand": "Silver Plastic"},
                                                              {"key_type": "sku", "key": "R-2", "brand": "Rofer"}]})
    response = client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Rofer", "cap_amount": "50"},
        {"brand": "Silver Plastic", "floor_pct": "3", "floor_base": "mes_anterior"},
    ]})
    assert response.status_code == 200
    rows = by_brand(response.json())
    # Rofer: gasto 75 (60 + 15 do MLB2 pelo SKU R-2) contra limite 50.
    assert rows["Rofer"]["status"] == "passou_do_teto" and rows["Rofer"]["room_to_cap"] == "-25.00"
    # Silver Plastic: piso 3% de outubro (500) = 15; gasto 20 → dentro.
    assert rows["Silver Plastic"]["floor_amount"] == "15.00" and rows["Silver Plastic"]["status"] == "dentro_da_regra"

    client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Silver Plastic", "floor_pct": "3", "floor_base": "mes_atual"}]})
    rows = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    # Novembro da Silver Plastic até 13/11: 800 + 400 = 1200 → projeção 1200 ÷ 13 × 30 = 2.769,23 (estimativa);
    # piso 3% = 83,08; gasto 20 → abaixo, faltam 63,08.
    assert rows["Silver Plastic"]["floor_base_estimated"] is True
    assert rows["Silver Plastic"]["floor_amount"] == "83.08"
    assert rows["Silver Plastic"]["status"] == "abaixo_do_piso" and rows["Silver Plastic"]["to_floor"] == "63.08"

    client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Silver Plastic", "floor_pct": "2,5", "floor_base": "meta", "target_revenue": "400"}]})
    rows = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    assert rows["Silver Plastic"]["floor_amount"] == "10.00" and rows["Silver Plastic"]["status"] == "dentro_da_regra"

    summary = client.get("/api/v1/management/summary?period_from=2026-11-01&period_to=2026-11-30").json()
    action = next(a for a in summary["actions"] if a["id"] == "verba_marca")
    assert "Rofer: passou do limite" in action["detail"]


def test_rule_validation(client: TestClient) -> None:
    bad = [
        {"brand": "Rofer", "floor_pct": "120"},
        {"brand": "Rofer", "cap_amount": "-1"},
        {"brand": "Rofer", "floor_pct": "3", "floor_base": "meta"},
        {"brand": "Rofer", "floor_pct": "3", "floor_base": "trimestre"},
        {"brand": "Sem marca", "cap_amount": "10"},
    ]
    for item in bad:
        assert client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [item]}).status_code == 422


def test_mapping_spreadsheet() -> None:
    csv_content = "Anúncio;SKU;Marca\nMLB-123;;Rofer\n;S-9;Silver Plastic\n;;\n".encode()
    assert parse_mapping_file(csv_content, "marcas.csv")["items"] == [
        {"key_type": "listing", "key": "MLB123", "brand": "Rofer"},
        {"key_type": "sku", "key": "S-9", "brand": "Silver Plastic"},
    ]
    with pytest.raises(ValueError):
        parse_mapping_file(b"a;b\n1;2\n", "x.csv")


def test_brand_tacos_needs_sales_for_every_ads_day(client: TestClient) -> None:
    # Vendas de novembro só até 13/11 e Ads de novembro inteiro: gasto da marca ÷ faturamento de 13 dias não é TACOS.
    seed(client)
    body = client.get("/api/v1/management/brand-budget?month=2026-11").json()
    rows = by_brand(body)
    assert rows["Rofer"]["spend"] == "60.00" and rows["Rofer"]["tacos"] is None
    assert any("não cobrem o período dos Ads" in w for w in body["warnings"])
