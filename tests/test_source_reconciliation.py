"""Conferência de fontes: a diferença entre relatórios do Mercado Livre é medida e atribuída a uma causa.

Planilhas sintéticas; nenhum dado real. O que os testes travam: arredondamento da origem não é divergência;
mês coberto por uma fonte só é dito; o desencontro entre as exportações de Ads é calculado por campo e por
mês, sem somar fontes; e os blocos do relatório de evolução do negócio são comparados entre si sem eleger um
vencedor em silêncio.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_business_report import business_xlsx
from tests.test_ml_campaign_summary_report import _row as summary_row
from tests.test_ml_campaign_summary_report import _workbook as summary_workbook
from tests.test_ml_traffic_report import monthly_full_xlsx

# A evolução do negócio arredonda ao real; o desempenho dos produtos traz centavos. Os dois descrevem
# os mesmos meses: janeiro e fevereiro de 2026.
BUSINESS = [
    ("Janeiro", 10_000, 400, 380, 20, 450, 600, 45_000),
    ("Fevereiro", 12_000, 500, 490, 10, 540, 700, 54_000),
]
TRAFFIC = [
    (1, 10_000, 800, 450, 400, 600, "45000.40"),   # 40 centavos acima: arredondamento da outra fonte
    (2, 12_000, 900, 540, 500, 700, "54000.00"),
]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "conferencia.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def read(client: TestClient) -> dict:
    response = client.get("/api/v1/analytics/source-reconciliation")
    assert response.status_code == 200, response.text
    return response.json()


def test_without_reports_there_is_nothing_to_check(client: TestClient) -> None:
    body = read(client)
    assert body["status"] == "unavailable" and "Importe" in body["reason"]
    assert body["verdicts"] == []


def test_rounding_of_the_origin_is_not_a_divergence(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS, end_text="28 de fevereiro de 2026", with_december=False), "negocio.xlsx")
    publish(client, monthly_full_xlsx(2026, TRAFFIC, date(2026, 3, 1)), "desempenho.xlsx")
    body = read(client)
    rows = {row["month"]: row for row in body["revenue"]["rows"]}
    january = rows["2026-01"]
    assert january["desempenho"]["gross"] == "45000.40" and january["negocio"]["gross"] == "45000.00"
    assert january["diff"] == "-0.40" and january["verdict"] == "igual"
    assert rows["2026-02"]["verdict"] == "igual" and rows["2026-02"]["diff"] == "0.00"
    verdicts = {item["id"]: item for item in body["verdicts"]}
    assert verdicts["revenue"]["tone"] == "positive"
    assert "arredondamento" in " ".join(body["revenue"]["notes"])


def test_a_month_covered_by_only_one_report_is_named(client: TestClient) -> None:
    # a evolução do negócio cobre janeiro e fevereiro; o desempenho dos produtos, só fevereiro
    publish(client, business_xlsx(BUSINESS, end_text="28 de fevereiro de 2026", with_december=False), "negocio.xlsx")
    publish(client, monthly_full_xlsx(2026, TRAFFIC[1:], date(2026, 3, 1)), "desempenho.xlsx")
    body = read(client)
    rows = {row["month"]: row for row in body["revenue"]["rows"]}
    assert rows["2026-01"]["verdict"] == "uma_fonte" and rows["2026-01"]["only_in"] == "negocio"
    assert rows["2026-01"]["desempenho"] is None and rows["2026-01"]["diff"] is None
    verdicts = {item["id"]: item for item in body["verdicts"]}
    assert "jan/26" in verdicts["revenue-gap"]["text"] and verdicts["revenue-gap"]["tone"] == "warning"


def test_the_ads_exports_are_compared_field_by_field_and_never_summed(client: TestClient) -> None:
    publish(client, summary_workbook([summary_row(name="Camp A", start="2026-01-01", end="2026-01-31")]),
            "campanha.xlsx")
    publish(client, ads_period(date(2026, 1, 1), date(2026, 1, 31),
                               ads_row("Camp A", "MLB1", spend="45.00", revenue="380.00",
                                       direct_revenue="380.00", indirect_revenue="0.00")), "anuncios.xlsx")
    body = read(client)
    assert body["ads"]["status"] == "ok"
    spend = next(row for row in body["ads"]["rows"] if row["field"] == "spend" and row["month"] == "2026-01")
    # o relatório de campanha declara R$ 50,00 e o de anúncios, R$ 45,00: 10% de desencontro
    assert spend["values"] == {"campaigns": "50.00", "ads": "45.00"}
    assert spend["spread_pct"] == "10.0" and spend["verdict"] == "relevante"
    # cada fonte declara o que mede e em que telas é usada: a conferência não elege uma em silêncio
    sources = {source["id"]: source for source in body["ads"]["sources"]}
    assert sources["campaigns"]["used_in"] and sources["ads"]["used_in"]
    # "worst" é o maior desencontro de qualquer campo, e nunca é menor que o do gasto
    assert Decimal(body["ads"]["worst"]["spread_pct"]) >= Decimal(spend["spread_pct"])
    assert any("duas vezes" in note or "Divergir aqui é esperado" in note for note in body["ads"]["notes"])


def test_a_partial_month_is_flagged_in_the_ads_comparison(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS, end_text="15 de fevereiro de 2026", with_december=False), "negocio.xlsx")
    publish(client, ads_period(date(2026, 2, 1), date(2026, 2, 28),
                               ads_row("Camp A", "MLB1", spend="50.00", revenue="400.00",
                                       direct_revenue="400.00", indirect_revenue="0.00")), "anuncios.xlsx")
    body = read(client)
    february = [row for row in body["ads"]["rows"] if row["month"] == "2026-02"]
    assert february and all(row["partial"] for row in february)


def test_the_business_report_is_compared_against_itself(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS, end_text="28 de fevereiro de 2026", with_december=False), "negocio.xlsx")
    body = read(client)
    blocks = {row["block"]: row for row in body["internal"]["rows"]}
    assert blocks["months"]["gross"] == "99000.00" and blocks["months"]["diff"] is None
    # faixas de preço somam 200.000 na planilha sintética e tipos de comprador, 128.000
    assert blocks["price_band"]["gross"] == "200000.00" and Decimal(blocks["price_band"]["diff"]) > 0
    assert blocks["buyer_type"]["gross"] == "128000.00"
    assert Decimal(body["internal"]["spread_pct"]) > 0
    assert "não somar" in body["internal"]["note"].lower() or "Não somar" in body["internal"]["note"]
    verdicts = {item["id"]: item for item in body["verdicts"]}
    assert "blocos" in verdicts["internal"]["text"]


def test_the_internal_check_uses_one_period_and_its_own_months(client: TestClient) -> None:
    # Duas exportações de períodos diferentes (até 31/01 e até 28/02): as faixas e os tipos de comprador de cada uma
    # ficam lado a lado na base. Somar as duas dobrava as faixas (400 mil contra 99 mil dos meses).
    publish(client, business_xlsx(BUSINESS[:1], end_text="31 de janeiro de 2026", with_december=False), "jan.xlsx")
    publish(client, business_xlsx(BUSINESS, end_text="28 de fevereiro de 2026", with_december=False), "fev.xlsx")
    internal = read(client)["internal"]
    blocks = {row["block"]: row for row in internal["rows"]}
    assert blocks["price_band"]["parts"] == 4 and blocks["price_band"]["gross"] == "200000.00"
    assert blocks["buyer_type"]["parts"] == 2 and blocks["buyer_type"]["gross"] == "128000.00"
    assert blocks["months"]["parts"] == 2 and blocks["months"]["gross"] == "99000.00"
    assert "Período conferido: 01/01/2026 a 28/02/2026 (o mais recente publicado" in internal["note"]
