"""Plano de verba por marca: cálculo pela API, versões salvas, comparação e diário de ações."""

from __future__ import annotations

import io
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_campaign_summary_report import HEADER


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "brand_plan.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str):
    return client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})


def summary_row(name: str, start: str, end: str, *, spend: str, revenue: str, clicks: int,
                direct: int, indirect: int, drev: str, irev: str, budget: int = 50,
                roas_target: str = "8.00", status: str = "Ativa") -> tuple[object, ...]:
    """Linha do relatório de campanha com as razões coerentes com gasto, cliques, receita e vendas."""
    spend_value, revenue_value = float(spend), float(revenue)
    orders = direct + indirect
    cpc = spend_value / clicks
    ctr = clicks / 10_000 * 100
    cvr = orders / clicks * 100
    acos = spend_value / revenue_value * 100 if revenue_value else 0
    roas = revenue_value / spend_value if spend_value else 0
    return (name, status, budget, roas_target, start, end, 10_000, 20, 30, 50, 2, clicks, f"{cpc:.2f}",
            f"{ctr:.2f}", f"{cvr:.2f}", revenue, spend, f"{acos:.2f}", f"{roas:.2f}", orders, direct, indirect,
            drev, irev, orders)


def summary_workbook(rows: list[tuple[object, ...]]) -> bytes:
    book = openpyxl.Workbook()
    glossary = book.active
    glossary.title = "Glossário"
    glossary.append(("Impressões", "É a quantidade de vezes que seus anúncios são mostrados."))
    sheet = book.create_sheet("Relatório de campanha")
    sheet.append(HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    book.close()
    return buffer.getvalue()


def december_report(client: TestClient) -> None:
    """Toyng [A] com ROAS 8 e Toyng [B] com ROAS 3, três semanas de dezembro de 2026."""
    weeks = [("2026-12-01", "2026-12-07"), ("2026-12-08", "2026-12-14"), ("2026-12-15", "2026-12-21")]
    rows = []
    for start, end in weeks:
        rows.append(summary_row("Toyng [A]", start, end, spend="50.00", revenue="400.00", clicks=100,
                                direct=3, indirect=1, drev="300.00", irev="100.00"))
        rows.append(summary_row("Toyng [B]", start, end, spend="30.00", revenue="90.00", clicks=100,
                                direct=3, indirect=1, drev="60.00", irev="30.00", budget=30))
    response = publish(client, summary_workbook(rows), "campanha.xlsx")
    assert response.status_code == 201, response.text
    assert response.json()["kind"] == "ml_campaign_summary"
    assert response.json()["rows_quarantined"] == 0, response.json()


def set_brand_budget(client: TestClient, amount: str = "1000.00") -> None:
    response = client.put("/api/v1/management/brand-budget", json={"month": "2026-12", "items": [
        {"brand": "Toyng", "cap_amount": amount},
    ]})
    assert response.status_code == 200, response.text


def test_plan_reads_the_brand_budget_and_sends_extra_only_to_the_proven_campaign(client: TestClient) -> None:
    december_report(client)
    set_brand_budget(client)

    response = client.get("/api/v1/management/brand-plan?month=2026-12&brand=Toyng&mode=retorno&target_acos=25")
    assert response.status_code == 200, response.text
    body = response.json()

    lines = {line["campaign"]: line for line in body["campaigns"]}
    assert body["budget"] == {"amount": "1000.00", "source": "regra da marca"}
    assert body["acos"]["floor_roas"] == "4.00"
    assert body["days"] == {"in_month": 31, "done": 21, "remaining": 10, "data_to": "2026-12-21",
                            "coverage_complete": False}
    assert body["totals"]["allocatable"] == "760.00"
    assert lines["Toyng [A]"]["proof"] == "prova_acima"
    assert lines["Toyng [B]"]["proof"] == "prova_abaixo"
    assert float(lines["Toyng [A]"]["planned"]["future"]) > float(lines["Toyng [A]"]["planned"]["baseline_future"])
    assert lines["Toyng [B]"]["planned"]["future"] == lines["Toyng [B]"]["planned"]["baseline_future"]
    # A capacidade de A vem das impressões perdidas por orçamento: 30 perdidas ÷ 20 ganhas = 2,5× o ritmo.
    assert lines["Toyng [A]"]["capacity"]["factor"] == "2.50"
    assert body["status"] == "sobra"
    assert float(body["totals"]["leftover"]) > 0
    assert any("sem destino" in item for item in body["warnings"])
    assert body["saved"] == []
    assert body["unmapped_shared"] == {"spend": "0.00", "by_campaign": []}
    # Cliques e orçamento por venda têm faixa; a meta não é prometida.
    assert lines["Toyng [A]"]["expected"]["clicks_per_sale"] is not None
    assert lines["Toyng [A]"]["expected"]["clicks_per_sale_interval"] is not None
    assert any("associação" in item for item in body["limits"])


def test_plan_without_budget_keeps_the_baseline_and_explains_it(client: TestClient) -> None:
    december_report(client)

    body = client.get("/api/v1/management/brand-plan?month=2026-12&brand=Toyng&mode=retorno&target_acos=25").json()

    assert body["status"] == "sem_verba"
    assert body["budget"] == {"amount": None, "source": "sem verba"}
    assert body["totals"]["planned_future"] == body["totals"]["planned_future"]
    assert any("verba definida" in item for item in body["warnings"])


def test_saving_versions_the_plan_and_the_comparison_keeps_the_snapshot(client: TestClient) -> None:
    december_report(client)
    set_brand_budget(client)
    payload = {"month": "2026-12", "brand": "Toyng", "mode": "retorno", "target_acos_pct": "25"}

    first = client.post("/api/v1/management/brand-plan", json=payload)
    assert first.status_code == 200, first.text
    plan_id = first.json()["saved"]["plan_id"]
    assert first.json()["saved"]["version"] == 1

    second = client.post("/api/v1/management/brand-plan",
                         json={**payload, "plan_id": plan_id, "note": "reta final"})
    assert second.status_code == 200
    assert second.json()["saved"]["version"] == 2
    assert second.json()["saved"]["plan_id"] == plan_id

    saved = client.get("/api/v1/management/brand-plan/saved?month=2026-12&brand=Toyng").json()["plans"]
    assert len(saved) == 1 and saved[0]["version"] == 2 and saved[0]["status_label"] == "Rascunho"
    assert saved[0]["budget_amount"] == "1000.00"

    detail = client.get(f"/api/v1/management/brand-plan/{plan_id}").json()
    assert detail["plan"]["note"] == "reta final"
    comparison = detail["comparison"]
    line = next(item for item in comparison["lines"] if item["campaign"] == "Toyng [A]")
    assert line["actual_spend"] == "150.00"
    assert line["actual_revenue"] == "1200.00"
    assert line["actual_roas"] == "8.00"
    assert line["expected_revenue"] is not None     # projeção gravada na versão salva
    assert comparison["totals"]["actual_own_spend"] == "240.00"
    assert "associação" in comparison["note"]

    deleted = client.delete(f"/api/v1/management/brand-plan/{plan_id}")
    assert deleted.status_code == 200
    assert client.get("/api/v1/management/brand-plan/saved?month=2026-12").json()["plans"] == []
    tombstone = client.get(f"/api/v1/management/brand-plan/{plan_id}").json()["plan"]
    assert tombstone["status"] == "excluido" and tombstone["version"] == 3


def test_action_journal_versions_and_uses_a_tombstone(client: TestClient) -> None:
    base = {"month": "2026-12", "brand": "Toyng", "campaign": "Toyng [A]", "kind": "orcamento",
            "amount": "180.00", "note": "subir o diário", "effective_date": "2026-12-15", "status": "aplicada"}

    created = client.post("/api/v1/management/brand-actions", json=base)
    assert created.status_code == 200, created.text
    action_id = created.json()["saved"]["action_id"]
    assert created.json()["saved"]["version"] == 1

    corrected = client.post("/api/v1/management/brand-actions",
                            json={**base, "action_id": action_id, "amount": "200.00"})
    assert corrected.status_code == 200 and corrected.json()["saved"]["version"] == 2
    items = client.get("/api/v1/management/brand-actions?month=2026-12&brand=Toyng").json()["actions"]
    assert len(items) == 1
    assert items[0]["amount"] == "200.00" and items[0]["kind_label"] == "Orçamento diário"
    assert items[0]["author"]

    refused = client.post("/api/v1/management/brand-actions", json={**base, "kind": "voar"})
    assert refused.status_code == 422
    bad_date = client.post("/api/v1/management/brand-actions", json={**base, "effective_date": "15/12/2026"})
    assert bad_date.status_code == 422

    assert client.delete(f"/api/v1/management/brand-actions/{action_id}").status_code == 200
    assert client.get("/api/v1/management/brand-actions?month=2026-12").json()["actions"] == []


def test_plan_validates_brand_mode_and_acos(client: TestClient) -> None:
    assert client.get("/api/v1/management/brand-plan?month=2026-12&mode=retorno").status_code == 422
    assert client.get("/api/v1/management/brand-plan?month=2026-12&brand=Toyng&mode=outro").status_code == 422
    assert client.get("/api/v1/management/brand-plan?month=2026-12&brand=Toyng&target_acos=0").status_code == 422
    assert client.get("/api/v1/management/brand-plan?month=13-2026&brand=Toyng").status_code == 422
