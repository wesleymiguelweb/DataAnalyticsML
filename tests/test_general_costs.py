"""Custos gerais com vigência: fixo, variável e pontual; novo valor e desativação a partir de um mês."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_sales_report import sale, workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "costs.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def total(client: TestClient, month: str) -> str | None:
    return client.get(f"/api/v1/management/costs?month={month}").json()["total"]


def test_costs_follow_their_validity(client: TestClient) -> None:
    assert total(client, "2026-11") is None  # nenhum custo cadastrado: indisponível, não zero
    rent = client.post("/api/v1/management/costs", json={
        "name": "Aluguel do galpão", "kind": "fixo", "category": "Aluguel e estrutura", "amount": "3000",
        "valid_from": "2026-10"}).json()["cost_id"]
    client.post("/api/v1/management/costs", json={
        "name": "Sistema ERP", "kind": "fixo", "category": "Assinaturas e sistemas", "amount": "500",
        "valid_from": "2026-10", "valid_to": "2026-11"})
    client.post("/api/v1/management/costs", json={
        "name": "Fotos do catálogo", "kind": "pontual", "category": "Outros", "amount": "1200", "valid_from": "2026-11",
        "valid_to": "2027-03"})
    assert total(client, "2026-09") == "0.00"
    assert total(client, "2026-10") == "3500.00"
    assert total(client, "2026-11") == "4700.00"  # pontual só no mês de início
    assert total(client, "2026-12") == "3000.00"  # ERP terminou em novembro

    # Aluguel sobe a partir de janeiro; dezembro continua com o valor antigo.
    client.post("/api/v1/management/costs", json={"cost_id": rent, "amount": "3300", "valid_from": "2027-01"})
    assert total(client, "2026-12") == "3000.00" and total(client, "2027-01") == "3300.00"
    # Desativado a partir de março.
    client.post("/api/v1/management/costs", json={"cost_id": rent, "valid_from": "2027-03", "active": False})
    assert total(client, "2027-02") == "3300.00" and total(client, "2027-03") == "0.00"
    row = next(r for r in client.get("/api/v1/management/costs?month=2027-02").json()["rows"] if r["cost_id"] == rent)
    assert [s["amount"] for s in row["segments"]] == [None, "3300", "3000"]

    for bad in ({"name": "X", "kind": "outro", "category": "Outros", "amount": "1", "valid_from": "2026-10"},
                {"name": "X", "kind": "fixo", "category": "Outros", "valid_from": "2026-10"},
                {"name": "X", "kind": "fixo", "category": "Outros", "amount": "1", "valid_from": "2026-10", "valid_to": "2026-09"}):
        assert client.post("/api/v1/management/costs", json=bad).status_code == 422


def test_month_dre_uses_the_costs_of_each_month(client: TestClient) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("vendas.xlsx", workbook([
        sale("1", "5 de outubro de 2026 10:00 hs.", "Entregue", 1, 1000.0, -100.0, "", 900.0, listing="MLB1", price=1000.0),
        sale("2", "5 de novembro de 2026 10:00 hs.", "Entregue", 1, 1000.0, -100.0, "", 900.0, listing="MLB1", price=1000.0),
    ]))}, data={"confirm": "true"})
    assert response.status_code == 201
    client.post("/api/v1/management/costs", json={
        "name": "Aluguel", "kind": "fixo", "category": "Aluguel e estrutura", "amount": "300", "valid_from": "2026-10"})
    client.post("/api/v1/management/costs", json={
        "name": "Feira", "kind": "pontual", "category": "Outros", "amount": "50", "valid_from": "2026-11"})
    dre = client.get("/api/v1/analytics/period-dre?granularity=month").json()
    assert dre["fixed_cost_source"] == "custos_gerais"
    by_month = {row["key"]: row["custo_fixo"] for row in dre["series"]}
    assert by_month == {"2026-10": "300.00", "2026-11": "350.00"}
    assert "fixed_cost" not in dre["unavailable_components"]
