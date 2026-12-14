"""História do período: narrativa por regra sobre o processamento já obtido.

A história é montada no servidor a partir da evolução da conta (com decomposição
contábil entre meses fechados), da inteligência comercial e da conferência de fontes.
O que estes testes travam: sem relatório vira ``unavailable`` com o próximo passo; mês
incompleto fica fora de soma, comparação e decomposição; a decomposição separa as
contas sem afirmar causa; capítulo sem fonte aparece como indisponível com o motivo,
nunca com número inventado. Planilhas sintéticas, nenhum dado real.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.story import period_story
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_business_intelligence import BUSINESS, TRAFFIC
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_ads_sales_report import pair
from tests.test_ml_ads_sales_report import workbook as ads_sales_workbook
from tests.test_ml_business_report import business_xlsx
from tests.test_ml_traffic_report import monthly_full_xlsx


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "period-story.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def read(client: TestClient) -> dict:
    response = client.get("/api/v1/analytics/period-story")
    assert response.status_code == 200, response.text
    return response.json()


def chapters(body: dict) -> dict[str, dict]:
    return {c["id"]: c for c in body["chapters"]}


def test_without_reports_the_story_says_what_to_import(client: TestClient) -> None:
    body = read(client)
    assert body["status"] == "unavailable"
    assert body["headline"]["title"] == "Ainda não há período para contar"
    assert body["chapters"][0]["id"] == "faltas" and body["chapters"][0]["status"] == "unavailable"
    assert body["next_steps"][0]["view"] == "import"
    assert "Desempenho dos produtos" in body["reason"]


def test_only_traffic_tells_what_happened_and_declares_the_rest(client: TestClient) -> None:
    # exportado em 01/04: os três meses fecham (exportar no dia 31 deixaria março incompleto)
    publish(client, monthly_full_xlsx(2026, TRAFFIC, date(2026, 4, 1)), "desempenho.xlsx")
    body = read(client)
    assert body["status"] == "ok"
    assert body["coverage"]["complete"] == ["2026-01", "2026-02", "2026-03"]
    assert body["coverage"]["partial"] == []

    by_id = chapters(body)
    assert list(by_id) == ["aconteceu", "composicao", "ads", "concentracao", "faltas"]

    happened = by_id["aconteceu"]
    assert happened["status"] == "ok"
    assert "3 mês(es) fechado(s)" in happened["text"]
    evidence = {item["label"]: item["value"] for item in happened["evidence"]}
    # somas dos meses fechados: 45.000 + 54.000 + 32.000; vendas 450+540+320; visitas 30.000
    assert evidence["Vendas brutas (meses fechados)"] == "R$ 131,0 mil"
    assert evidence["Vendas (meses fechados)"] == "1.310"
    assert evidence["Conversão dos meses fechados"] == "4,37%"

    composition = by_id["composicao"]
    assert composition["status"] == "ok"
    assert "não diz a causa" in composition["text"]
    assert composition["evidence"], composition

    assert by_id["ads"]["status"] == "unavailable"
    assert "Nenhum mês fechado tem relatório de Ads do mês inteiro" in by_id["ads"]["text"]
    assert by_id["concentracao"]["status"] == "unavailable"
    assert by_id["faltas"]["status"] == "partial"
    assert "não é afirmar a causa" in body["rules"]["decomposition"]
    assert "teto" not in str(body).lower()


def test_with_ads_and_business_the_story_counts_ads_and_concentration(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    publish(client, ads_period(date(2026, 1, 1), date(2026, 1, 31),
                               ads_row("A", "MLB1", spend="900.00", revenue="13500.00",
                                       direct_revenue="13500.00", indirect_revenue="0.00")), "ads_jan.xlsx")
    publish(client, ads_sales_workbook([
        pair(sponsored="MLB1", sold="MLB1", orders=2, revenue=2000.0),
        pair(sponsored="MLB2", sold="MLB2", orders=40, revenue=800.0),
        pair(sponsored="MLB3", sold="MLB3", orders=5, revenue=200.0),
    ]), "vendas_publicidade.xlsx")
    body = read(client)
    by_id = chapters(body)

    ads = by_id["ads"]
    assert ads["status"] == "partial"
    assert "TACOS bruto de 2,00%" in ads["text"]
    assert "margem de mídia, não lucro" in ads["text"]
    evidence = {item["label"]: item["value"] for item in ads["evidence"]}
    assert evidence["Gasto em Ads (meses fechados)"] == "R$ 900,00"

    concentration = by_id["concentracao"]
    assert concentration["status"] == "ok"
    assert "somam" in concentration["text"] and "80%" in concentration["text"]

    assert "faltam" in by_id["faltas"]["text"]


def test_the_partial_month_stays_out_of_the_story_sums(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, TRAFFIC, date(2026, 3, 15)), "desempenho.xlsx")
    body = read(client)
    assert body["coverage"]["partial"] == ["2026-03"]
    assert body["coverage"]["complete"] == ["2026-01", "2026-02"]

    happened = chapters(body)["aconteceu"]
    assert "incompleto e fora desta soma" in happened["text"]
    evidence = {item["label"]: item["value"] for item in happened["evidence"]}
    assert evidence["Vendas brutas (meses fechados)"] == "R$ 99,0 mil"  # jan + fev, sem março

    steps = {step["id"]: step for step in body["next_steps"]}
    assert steps["importar"]["view"] == "import"


def test_the_function_agrees_with_the_route(client: TestClient) -> None:
    # exportado em 01/04: os três meses fecham (exportar no dia 31 deixaria março incompleto)
    publish(client, monthly_full_xlsx(2026, TRAFFIC, date(2026, 4, 1)), "desempenho.xlsx")
    store = client.app.state.local_store
    direct = period_story(store, workspace_id="ws_principal", profile_id="loja_oficial")
    via_route = read(client)
    assert direct["status"] == via_route["status"] == "ok"
    assert direct["headline"] == via_route["headline"]
    assert [c["id"] for c in direct["chapters"]] == [c["id"] for c in via_route["chapters"]]
