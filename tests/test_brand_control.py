"""Controle por marca com valores que mudam: simulação, histórico, ritmo diário e marcas novas por planilha."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.brand_budget import parse_mapping_file
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_brand_budget import by_brand
from tests.test_brand_budget import seed as seed_brands
from tests.test_cpc_control import campaigns_workbook, week
from tests.test_cpc_control import seed as seed_cpc
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_sales_report import sale, workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "control.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def test_simulation_does_not_save_and_history_keeps_every_version(client: TestClient) -> None:
    seed_brands(client)
    client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [{"brand": "Rofer", "cap_amount": "50"}]})
    simulated = client.post("/api/v1/management/brand-budget/simulate", json={"month": "2026-11", "items": [
        {"brand": "Rofer", "cap_amount": "200"}, {"brand": "Marca Nova", "floor_amount": "30"}]}).json()
    assert simulated["simulated"] is True
    rows = by_brand(simulated)
    assert rows["Rofer"]["rule"]["cap_amount"] == "200.00" and rows["Rofer"]["status"] == "dentro_da_regra"
    # Marca nova, sem venda nem gasto, entra com a regra simulada.
    assert rows["Marca Nova"]["rule"]["floor_amount"] == "30.00"

    saved = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    assert saved["Rofer"]["rule"]["cap_amount"] == "50.00" and saved["Rofer"]["status"] == "passou_do_teto"
    assert "Marca Nova" not in saved

    client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [{"brand": "rofer", "cap_amount": "80"}]})
    history = client.get("/api/v1/management/brand-budget/history?month=2026-11&brand=Rofer").json()["versions"]
    assert [v["cap_amount"] for v in history] == ["80", "50"]
    bad = client.post("/api/v1/management/brand-budget/simulate", json={"month": "2026-11", "items": [{"brand": "Rofer", "floor_pct": "120"}]})
    assert bad.status_code == 422


def test_daily_pace_and_campaign_budget_reach(client: TestClient) -> None:
    publish(client, workbook([
        sale("1", "5 de novembro de 2026 10:00 hs.", "Entregue", 1, 1000.0, -100.0, "", 900.0, listing="MLB1", price=1000.0),
    ]), "vendas.xlsx")
    # Gasto de 1 a 15/11: R$ 60 → faltam 15 dias.
    publish(client, ads_period(date(2026, 11, 1), date(2026, 11, 15),
                               ads_row("Rofer [A]", "MLB1", spend="60.00", revenue="1000.00", direct_revenue="1000.00", indirect_revenue="0")),
            "ads.xlsx")
    publish(client, campaigns_workbook([week("Rofer [A]", "Ativa", 10, 12)]), "campanhas.xlsx")
    body = client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Rofer", "cap_amount": "100", "floor_amount": "90"}]}).json()
    pace = by_brand(body)["Rofer"]["pace"]
    assert body["remaining_days"] == 15 and pace["remaining_days"] == 15
    assert pace["current_daily"] == "4.00"
    # Até o teto: (100 − 60) ÷ 15 = 2,67/dia; até o piso: (90 − 60) ÷ 15 = 2,00/dia.
    assert pace["daily_max_to_cap"] == "2.67" and pace["daily_min_to_floor"] == "2.00"
    # Orçamento diário de R$ 10 por 15 dias deixa o mês chegar a R$ 210: passa do teto se ninguém mexer.
    assert pace["campaigns_daily_budget"] == "10.00" and pace["max_possible"] == "210.00"
    assert pace["budget_allows_over_cap"] is True and pace["floor_unreachable"] is False
    assert "Entre R$ 2,00 e R$ 2,67 por dia nos 15 dias restantes" in pace["text"]

    body = client.post("/api/v1/management/brand-budget/simulate", json={"month": "2026-11", "items": [
        {"brand": "Rofer", "floor_amount": "300"}]}).json()
    pace = by_brand(body)["Rofer"]["pace"]
    assert pace["floor_unreachable"] is True and "não chega ao piso" in pace["text"]


def test_erp_brands_by_ean_and_grouping(client: TestClient) -> None:
    publish(client, workbook([
        sale("1", "5 de novembro de 2026 10:00 hs.", "Entregue", 1, 500.0, -50.0, "", 450.0, sku="7891", listing="MLB1", price=500.0),
        sale("2", "6 de novembro de 2026 10:00 hs.", "Entregue", 1, 300.0, -30.0, "", 270.0, sku="7892", listing="MLB2", price=300.0),
    ]), "vendas.xlsx")
    publish(client, ads_period(date(2026, 11, 1), date(2026, 11, 30),
                               ads_row("Rofer [A]", "MLB1", spend="20.00", revenue="500.00", direct_revenue="500.00", indirect_revenue="0")),
            "ads.xlsx")
    # Administração de pedidos do ERP: o EAN é o SKU da venda; cliente nunca é lido.
    erp = (b"Seller;Pedido;Cliente;EAN;Marca\n"
           b"1;10;Fulano de Tal;7891;LAGUIOLE LA TOUR\n"
           b"1;11;Beltrano;7891;LAGUIOLE LA TOUR\n"
           b"1;12;Ciclano;7892;CARSON\n"
           b"1;13;Fulano;7899;SILVERCHEF\n"
           b"1;14;Fulano;7899;TOYNG\n")
    parsed = parse_mapping_file(erp, "AdmPedidos.csv")
    assert parsed["conflicts"] == 1 and parsed["rows_read"] == 5
    assert sorted((i["key"], i["brand"]) for i in parsed["items"]) == [("7891", "LAGUIOLE LA TOUR"), ("7892", "CARSON")]
    assert not any("Fulano" in str(v) for i in parsed["items"] for v in i.values())

    response = client.post("/api/v1/management/brands/upload", files={"file": ("AdmPedidos.csv", erp)})
    assert response.status_code == 200 and response.json()["skus"] == 2
    rows = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    assert "LAGUIOLE LA TOUR" in rows and "CARSON" in rows  # marcas novas aparecem sozinhas

    groups = client.get("/api/v1/management/brand-aliases?month=2026-11").json()
    laguiole = next(r for r in groups["rows"] if r["source"] == "LAGUIOLE LA TOUR")
    assert laguiole["suggested"] == "Rofer" and "100% do faturamento de LAGUIOLE LA TOUR" in laguiole["evidence"]
    carson = next(r for r in groups["rows"] if r["source"] == "CARSON")
    assert carson["suggested"] is None  # sem campanha com nome de marca: fica separada até alguém decidir

    client.put("/api/v1/management/brand-aliases", json={"items": [{"source": "laguiole la tour", "target_brand": "Rofer"}]})
    rows = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    assert "LAGUIOLE LA TOUR" not in rows
    assert Decimal(rows["Rofer"]["revenue_month"]) == Decimal("500.00") and rows["Rofer"]["spend"] == "20.00"
    assert rows["CARSON"]["revenue_month"] == "300.00"
    # Desfazer: destino vazio volta a separar (o histórico fica).
    client.put("/api/v1/management/brand-aliases", json={"items": [{"source": "LAGUIOLE LA TOUR", "target_brand": None}]})
    assert "LAGUIOLE LA TOUR" in by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())


def test_cpc_acos_simulation_is_not_saved(client: TestClient) -> None:
    seed_cpc(client)
    simulated = client.get("/api/v1/management/cpc?month=2026-11&acos_max=25").json()
    assert simulated["simulated_acos_max"] == "25.00" and simulated["account"]["acos_max"] == "25.00"
    saved = client.get("/api/v1/management/cpc?month=2026-11").json()
    assert saved["simulated_acos_max"] is None and saved["account"]["acos_max"] is None
    assert client.get("/api/v1/management/cpc?month=2026-11&acos_max=0").status_code == 422


def test_rules_carry_forward_until_changed_or_ended(client: TestClient) -> None:
    seed_brands(client)
    # Rofer: R$ 3.000 a partir de outubro, sem fim → vale em outubro, novembro, dezembro...
    client.put("/api/v1/management/brand-budget", json={"month": "2026-10", "items": [{"brand": "Rofer", "cap_amount": "3000"}]})
    # Silver Plastic: piso de 3% só em outubro e novembro.
    client.put("/api/v1/management/brand-budget", json={"month": "2026-10", "valid_to": "2026-11", "items": [
        {"brand": "Silver Plastic", "floor_pct": "3"}]})
    nov = by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())
    assert nov["Rofer"]["rule"]["cap_amount"] == "3000.00" and nov["Rofer"]["rule"]["valid_from"] == "2026-10"
    assert nov["Rofer"]["rule"]["valid_to"] is None
    assert nov["Silver Plastic"]["rule"]["floor_pct"] == "3.00"
    dec = by_brand(client.get("/api/v1/management/brand-budget?month=2026-12").json())
    assert dec["Rofer"]["rule"]["cap_amount"] == "3000.00"
    assert "Silver Plastic" not in dec or dec["Silver Plastic"]["rule"]["floor_pct"] is None

    # Aprovação muda em dezembro: R$ 3.500 daí em diante. Outubro e novembro continuam com R$ 3.000.
    client.put("/api/v1/management/brand-budget", json={"month": "2026-12", "items": [{"brand": "Rofer", "cap_amount": "3500"}]})
    assert by_brand(client.get("/api/v1/management/brand-budget?month=2026-11").json())["Rofer"]["rule"]["cap_amount"] == "3000.00"
    assert by_brand(client.get("/api/v1/management/brand-budget?month=2027-01").json())["Rofer"]["rule"]["cap_amount"] == "3500.00"
    history = client.get("/api/v1/management/brand-budget/history?month=2027-01&brand=Rofer").json()["versions"]
    assert [(v["cap_amount"], v["valid_from"], v["valid_to"]) for v in history] == [("3500", "2026-12", None), ("3000", "2026-10", None)]

    bad = client.put("/api/v1/management/brand-budget", json={"month": "2026-12", "valid_to": "2026-11", "items": [
        {"brand": "Rofer", "cap_amount": "1"}]})
    assert bad.status_code == 422
