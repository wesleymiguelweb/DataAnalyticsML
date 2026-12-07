"""Mesma medida, mesmo número entre telas (achados da auditoria de dezembro/2026).

- Funil e visão financeira usam as vendas publicadas como receita da conta quando a base cobre o
  período inteiro: TACOS e participação de Ads batem com o Resumo.
- Período coberto em parte não vira receita da conta (sem TACOS por aproximação).
- Ticket médio do DRE por pedido divide a receita reconhecida pelos pedidos reconhecidos.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_sales_report import sale, workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "audit.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def seed(client: TestClient, first_day: int = 1) -> None:
    publish(client, workbook([
        sale("1", f"{first_day} de novembro de 2026 10:00 hs.", "Entregue", 1, 600.0, -60.0, "", 540.0, listing="MLB1", price=600.0),
        sale("2", "15 de novembro de 2026 10:00 hs.", "Cancelada pelo comprador", 1, 200.0, 0.0, "", 0.0,
             refund=-200.0, listing="MLB1", price=200.0),
        sale("3", "30 de novembro de 2026 10:00 hs.", "Entregue", 1, 200.0, -20.0, "", 180.0, listing="MLB2", price=200.0),
    ]), "vendas.xlsx")
    publish(client, ads_period(date(2026, 11, 1), date(2026, 11, 30),
                               ads_row("A", "MLB1", spend="40.00", revenue="400.00", direct_revenue="400.00", indirect_revenue="0")),
            "ads.xlsx")


def test_tacos_and_ads_share_match_the_summary(client: TestClient) -> None:
    seed(client)
    query = "period_from=2026-11-01&period_to=2026-11-30"
    summary = client.get(f"/api/v1/management/summary?{query}").json()
    cockpit = client.get(f"/api/v1/analytics/cockpit?granularity=month&{query}").json()
    financial = client.get(f"/api/v1/analytics/financial-overview?{query}").json()
    # Faturamento bruto 1.000 (todas as vendas, como o Mercado Livre); gasto 40 → TACOS 4%.
    assert summary["ads"]["tacos"] == "4.00"
    assert cockpit["account_revenue_source"] == "published_sales"
    assert cockpit["kpis"]["account_revenue"] == "1000.00" and cockpit["kpis"]["tacos_percent"] == "4.00"
    share = next(c for c in financial["cards"] if c["id"] == "ads_participation")
    assert share["value"] == "40.00"
    # A receita sem canceladas tem outro nome: não colide com o faturamento bruto do Resumo.
    recognized = next(c for c in financial["cards"] if c["id"] == "gross_revenue")
    assert recognized["label"] == "Receita reconhecida" and recognized["value"] == "800.00"


def test_partly_covered_month_has_no_account_revenue(client: TestClient) -> None:
    seed(client, first_day=3)
    cockpit = client.get("/api/v1/analytics/cockpit?granularity=month&period_from=2026-11-01&period_to=2026-11-30").json()
    assert cockpit["kpis"]["account_revenue"] is None and cockpit["kpis"]["tacos_percent"] is None


def test_order_dre_ticket_uses_recognized_orders(client: TestClient) -> None:
    seed(client)
    body = client.get("/api/v1/analytics/order-dre?period_from=2026-11-01&period_to=2026-11-30").json()
    # Receita reconhecida 800 em 2 pedidos reconhecidos (o cancelado fica fora dos dois lados).
    assert body["metrics"]["net_revenue"] == "800.00"
    assert body["metrics"]["average_order_value"] == "400.00"
