"""Painel do vendedor (dashboard): KPIs/barras/tendência de uma fonte e tabela por marca."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.dashboard import reconciliation_note, sales_by_status
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_brand_plan_api import summary_row, summary_workbook
from tests.test_ml_ads_report import _row as ads_row
from tests.test_query_engine import ads_workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "dashboard.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    test_client = TestClient(app)
    dec_rows = []
    for start, end in (("2026-12-01", "2026-12-07"), ("2026-12-08", "2026-12-14"), ("2026-12-15", "2026-12-21")):
        dec_rows.append(summary_row("Toyng [A]", start, end, spend="50.00", revenue="400.00", clicks=100,
                                    direct=3, indirect=1, drev="300.00", irev="100.00"))
        dec_rows.append(summary_row("Toyng [B]", start, end, spend="30.00", revenue="90.00", clicks=100,
                                    direct=3, indirect=1, drev="60.00", irev="30.00", budget=30))
    nov_row = summary_row("Toyng [A]", "2026-11-02", "2026-11-08", spend="70.00", revenue="700.00", clicks=100,
                          direct=3, indirect=1, drev="500.00", irev="200.00")
    published = test_client.post(
        "/api/v1/ml-reports/commit",
        files={"file": ("campanha.xlsx", summary_workbook([nov_row, *dec_rows]))},
        data={"confirm": "true"},
    )
    assert published.status_code == 201, published.text
    ads = test_client.post(
        "/api/v1/ml-reports/commit",
        files={"file": ("ads.xlsx", ads_workbook([
            ads_row("Toyng [A]", "MLB-E2E-A", start=date(2026, 12, 1), end=date(2026, 12, 21),
                    impressions=10_000, clicks=300, spend="150.00", revenue="2400.00",
                    direct_orders=4, indirect_orders=0, total_orders=4,
                    direct_revenue="1800.00", indirect_revenue="600.00"),
            ads_row("Toyng [B]", "MLB-E2E-B", start=date(2026, 12, 1), end=date(2026, 12, 21),
                    impressions=10_000, clicks=300, spend="90.00", revenue="270.00",
                    direct_orders=4, indirect_orders=0, total_orders=4,
                    direct_revenue="180.00", indirect_revenue="90.00"),
        ]))},
        data={"confirm": "true"},
    )
    assert ads.status_code == 201, ads.text
    return test_client


def test_dashboard_default_month_reconciles_kpis_bars_and_trend(client: TestClient) -> None:
    body = client.get("/api/v1/management/dashboard").json()

    assert body["month"] == "2026-12"
    assert body["months_available"] == ["2026-11", "2026-12"]
    assert body["data_as_of"] == "2026-12-21"
    assert body["calculated_at"]
    # KPIs (escopo: todas as campanhas de dezembro) = soma das barras.
    bars_spend = sum(Decimal(b["spend"]) for b in body["bars"])
    bars_revenue = sum(Decimal(b["revenue"]) for b in body["bars"])
    assert Decimal(body["kpis"]["spend"]) == bars_spend == Decimal("240.00")
    assert Decimal(body["kpis"]["revenue"]) == bars_revenue == Decimal("1470.00")
    assert body["kpis"]["roas"] == "6.13"
    assert [b["campaign"] for b in body["bars"]] == ["Toyng [A]", "Toyng [B]"]
    assert body["bars"][0]["kind"] == "own" and body["bars"][0]["brand"] == "Toyng"
    # Tendência: blocos nov (1) + dez (3 semanas do arquivo).
    assert [t["from"] for t in body["trend"]] == ["2026-11-02", "2026-12-01", "2026-12-08", "2026-12-15"]
    assert body["trend"][0]["roas"] == "10.00"
    # Sem Relatório de Vendas publicado neste banco, o bloco nasce vazio (nunca zero disfarçado).
    assert body["sales_by_status"] == []
    # Marcas (relatório por anúncio: 2.400 + 270 = R$ 2.670,00 de receita) e KPIs (relatório de campanha:
    # R$ 1.470,00) não fecham: a tela precisa dizer isso, com os dois números e sem distribuir a diferença.
    # O gasto fecha (240 = 240) e aparece na mesma frase.
    assert body["brands_note"] is not None
    assert "R$ 2.670,00 de receita contra R$ 1.470,00" in body["brands_note"]
    assert "R$ 240,00 de gasto contra R$ 240,00" in body["brands_note"]
    assert client.get("/api/v1/management/dashboard?brand=Toyng").json()["brands_note"] is None  # filtro: não se compara


def test_dashboard_brand_and_campaign_filters_narrow_the_scope(client: TestClient) -> None:
    by_brand = client.get("/api/v1/management/dashboard?brand=Toyng").json()
    assert [b["campaign"] for b in by_brand["bars"]] == ["Toyng [A]", "Toyng [B]"]
    assert Decimal(by_brand["kpis"]["spend"]) == Decimal("240.00")

    by_campaign = client.get("/api/v1/management/dashboard?campaign=Toyng%20%5BB%5D").json()
    assert [b["campaign"] for b in by_campaign["bars"]] == ["Toyng [B]"]
    assert by_campaign["kpis"]["spend"] == "90.00"
    assert by_campaign["kpis"]["roas"] == "3.00"

    brands = client.get("/api/v1/management/dashboard?brand=Toyng").json()["brands"]
    toyng = next(r for r in brands if r["brand"] == "Toyng")
    assert toyng["spend"] == "240.00"  # gasto da marca pelos anúncios (Ads por anúncio, dez)
    assert toyng["cap_amount"] is None  # nenhuma regra declarada neste banco


def test_dashboard_validates_month_and_empty_base_is_unavailable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "empty.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    empty_client = TestClient(app)

    body = empty_client.get("/api/v1/management/dashboard").json()
    assert body["status"] == "unavailable"
    assert body["kpis"]["spend"] is None and body["bars"] == [] and body["trend"] == []
    assert body["calculated_at"]  # bloco de contexto mesmo sem dados

    assert empty_client.get("/api/v1/management/dashboard?month=2026-13").status_code == 422


def fact(order_id: str, group: str, amount: str | None, currency: str = "BRL") -> dict:
    return {"order_id": order_id, "status_group": group, "line_amount": amount, "currency_code": currency}


def test_sales_by_status_groups_orders_and_keeps_missing_out() -> None:
    rows, note = sales_by_status([
        fact("10", "entregue", "60.00"), fact("10", "entregue", "40.00"),  # 1 pedido, 2 itens
        fact("11", "em_andamento", "50.00"),
        fact("12", "cancelada", "30.00"),
        fact("13", "devolvida", None),  # sem valor: receita do grupo fica indisponível, não zero
    ])

    assert note is None
    by_group = {r["status_group"]: r for r in rows}
    entregue = by_group["entregue"]
    assert entregue["label"] == "Entregue" and entregue["recognized"] is True
    assert entregue["orders"] == "1" and entregue["items"] == 2
    assert entregue["gross_revenue"] == "100.00" and entregue["avg_ticket"] == "100.00"
    assert entregue["share_pct"] == "25.00"
    assert by_group["cancelada"]["recognized"] is False
    assert by_group["devolvida"]["gross_revenue"] is None and by_group["devolvida"]["avg_ticket"] is None
    # Ordenação: maior receita reconhecida primeiro; grupo sem receita por último.
    assert [r["status_group"] for r in rows][-1] == "devolvida"


def test_reconciliation_note_only_when_the_two_reports_disagree() -> None:
    d = Decimal
    assert reconciliation_note(d("240.00"), d("1470.00"), d("240.00"), d("1470.00")) is None
    assert reconciliation_note(d("240.00"), d("1470.00"), d("240.00"), d("1475.00")) is None  # 0,34% < 0,5%
    note = reconciliation_note(d("2200.00"), d("48000.00"), d("2300.00"), d("50000.00"))   # ~4% e ~4% de diferença
    assert note is not None and "R$ 2.200,00 de gasto contra R$ 2.300,00" in note
    assert "R$ 48.000,00 de receita contra R$ 50.000,00" in note
    # Sem dado de marcas (relatório por anúncio ausente) ou sem KPI de referência: nada a comparar.
    assert reconciliation_note(None, None, d("100.00"), d("500.00")) is None
    assert reconciliation_note(d("50.00"), d("10.00"), d("0"), d("0")) is None


def test_sales_by_status_refuses_mixed_currencies() -> None:
    rows, note = sales_by_status([fact("1", "entregue", "10.00"), fact("2", "entregue", "9.00", "USD")])

    assert rows == []
    assert note and "moedas diferentes" in note
