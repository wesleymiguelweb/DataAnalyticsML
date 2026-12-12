"""História do mês: texto gerado por regra a partir dos dados, decomposição exata e cascata que fecha."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.story import money, num
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_brand_budget import seed as seed_partial_november
from tests.test_ml_sales_report import sale, workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)
    store = LocalStore(tmp_path / "story.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def seed_sales_and_ads(client: TestClient) -> None:
    """Base da história completa: o seed de marcas (vendas de 10/10 a 13/11) mais um arquivo com 1º e 30/11, que fecha novembro."""
    seed_partial_november(client)
    rows = [
        sale("30", "1 de novembro de 2026 10:00 hs.", "Entregue", 1, 200.0, -20.0, "", 180.0, sku="R-2", listing="MLB2", price=200.0),
        sale("31", "30 de novembro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, sku="X-1", listing="MLB9", price=100.0),
    ]
    published = client.post("/api/v1/ml-reports/commit", files={"file": ("vendas-novembro.xlsx", workbook(rows))},
                            data={"confirm": "true"})
    assert published.status_code == 201, published.text


def test_brazilian_number_formatting() -> None:
    assert num(Decimal("1234.5"), 1) == "1.234,5"
    assert money(Decimal("250247.15")) == "R$ 250,2 mil"
    assert money(Decimal("-159.87")) == "−R$ 159,87"
    assert money(None) == "—"


def test_empty_base_has_no_story(client: TestClient) -> None:
    body = client.get("/api/v1/management/story").json()
    assert body["status"] == "empty"


def test_story_chapters_are_consistent_with_the_numbers(client: TestClient) -> None:
    seed_sales_and_ads(client)
    body = client.get("/api/v1/management/story?month=2026-11").json()
    assert body["status"] == "ok" and body["month"] == "2026-11"
    assert body["headline"]["title"].startswith("O faturamento de novembro")
    assert body["previous_label"] == "outubro"

    why = body["chapters"]["why"]["decomposition"]
    assert why["available"]
    # Efeito pedidos + efeito ticket = variação total (decomposição exata, sem resíduo).
    total = Decimal(why["volume_effect"]) + Decimal(why["ticket_effect"])
    assert abs(total - Decimal(why["total_change"])) <= Decimal("0.01")
    assert abs(Decimal(why["start"]) + total - Decimal(why["end"])) <= Decimal("0.01")

    steps = {s["id"]: s for s in body["chapters"]["flow"]["steps"]}
    # A cascata fecha: 100 − tarifa − frete − cancelamentos + bônus − descontos sem coluna = o que chega na conta.
    assert {"cancelamentos", "bonus"} <= set(steps) and steps["bonus"]["kind"] == "in"
    middle = ("tarifa", "frete", "cancelamentos", "bonus", "ajustes")
    closing = Decimal(100) + sum(Decimal(steps[i]["value"]) for i in middle if i in steps)
    assert abs(closing - Decimal(steps["repasse"]["value"])) <= Decimal("0.02")
    # Sem imposto e sem custo do produto, os degraus aparecem como dado ausente (nunca zero).
    assert steps["imposto"]["kind"] == "unknown" and steps["imposto"]["value"] is None
    assert steps["cmv"]["kind"] == "unknown"

    # Ordem das ações: primeiro o comprovado nos dados (gasto sem venda com amostra), depois o que depende de premissa.
    ids = [a["id"] for a in body["chapters"]["actions"]["items"]]
    if "gasto_sem_venda" in ids and "acos_acima" in ids:
        assert ids.index("gasto_sem_venda") < ids.index("acos_acima")
    # Toda história diz até quando vão os dados e quando foi calculada.
    assert body["calculated_at"] and {s["id"] for s in body["sources"]} >= {"vendas", "ads", "trafego"}
    assert body["chapters"]["why"]["traffic"]["current"]["status"] == "unavailable"
    trust = {t["id"] for t in body["chapters"]["trust"]["items"]}
    assert {"custo_produto", "imposto"} <= trust
    assert body["chapters"]["trust"]["assumptions"]["tax_rate"] is None


def test_story_with_incomplete_sales_does_not_headline_a_partial_total(client: TestClient) -> None:
    # Vendas de novembro só até 13/11 e Ads de novembro inteiro: o total de 13 dias não é "o faturamento de
    # novembro" e gasto do mês ÷ vendas de 13 dias não é TACOS.
    seed_partial_november(client)
    body = client.get("/api/v1/management/story?month=2026-11").json()
    assert body["status"] == "ok" and body["sales_complete"] is False
    headline = body["headline"]
    assert headline["incomplete"] is True
    assert headline["title"] == "Novembro: as vendas importadas não cobrem o mês"
    assert "vai até 13/11/2026" in headline["subtitle"] and "TACOS" in headline["subtitle"]
    assert "Ads investiu R$ 95,00" in headline["subtitle"]
    for key in ("gross", "orders", "ticket", "repasse_pct"):
        assert body["kpis"][key]["value"] is None and body["kpis"][key]["status"] == "incomplete"
    assert body["kpis"]["tacos"]["value"] is None and body["kpis"]["tacos"]["max"] is None
    assert body["chapters"]["flow"]["steps"] == []
    assert body["chapters"]["why"]["decomposition"]["available"] is False
    assert body["chapters"]["why"]["gains"] == [] and body["chapters"]["why"]["drops"] == []
    assert all(row["revenue_share"] is None for row in body["chapters"]["brands"]["rows"])
    assert "vendas_atualizadas" in {t["id"] for t in body["chapters"]["trust"]["items"]}


def test_incomplete_sales_story_uses_the_account_report_with_its_source(client: TestClient) -> None:
    from datetime import date

    from tests.test_ml_traffic_report import monthly_full_xlsx

    seed_partial_november(client)
    rows = [(10, 9000, 700, 250, 230, 320, "27500.00"), (11, 9100, 650, 270, 250, 340, "31000.00")]
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("conta.xlsx", monthly_full_xlsx(2026, rows, date(2026, 12, 3)))},
                           data={"confirm": "true"})
    assert response.status_code == 201, response.text
    body = client.get("/api/v1/management/story?month=2026-11").json()
    assert body["sales_complete"] is False
    # o tamanho do mês vem do relatório da conta, com a fonte na manchete; o resto continua indisponível
    assert body["headline"]["title"] == "Novembro: R$ 31,0 mil em vendas brutas, +12,7% sobre outubro"
    assert body["headline"]["source"] == "account_report" and "relatório de desempenho da conta" in body["headline"]["subtitle"]
    assert body["kpis"]["gross"] == {"value": "31000.00", "change_pct": "12.7", "status": "account_report", "bound": None,
                                     "partial": False}
    assert body["kpis"]["orders"]["status"] == "incomplete" and body["kpis"]["tacos"]["value"] is None
    assert body["account"]["decomposition"]["status"] == "ok" and body["chapters"]["flow"]["steps"] == []


def test_tax_setting_enters_the_flow(client: TestClient) -> None:
    seed_sales_and_ads(client)
    saved = client.put("/api/v1/company/profile", json={"tax_regime": "simples_nacional", "effective_tax_rate_percent": "6",
                                                         "min_margin_guardrail_percent": "10"})
    assert saved.status_code == 200, saved.text
    body = client.get("/api/v1/management/story?month=2026-11").json()
    steps = {s["id"]: s for s in body["chapters"]["flow"]["steps"]}
    assert steps["imposto"]["kind"] == "out" and Decimal(steps["imposto"]["value"]) < 0
    assumptions = body["chapters"]["trust"]["assumptions"]
    assert assumptions["tax_rate"] == "6.00" and assumptions["min_margin"] == "10.00"
    cpc = client.get("/api/v1/management/cpc?month=2026-11").json()
    assert "imposto (Empresa e impostos)" not in cpc["suggestion"]["missing"]


def test_visits_split_orders_into_traffic_and_conversion(client: TestClient) -> None:
    from datetime import date

    from backend.app.imports import ml_reports_service as service
    from tests.test_ml_traffic_report import monthly_xlsx

    seed_sales_and_ads(client)
    store = app.state.local_store
    service.commit(store, monthly_xlsx(2026, [(10, 31000, 620), (11, 30000, 510)], date(2026, 11, 30)), "m.xlsx",
                   workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    body = client.get("/api/v1/management/story?month=2026-11").json()
    traffic = body["chapters"]["why"]["traffic"]
    assert traffic["available"]
    assert body["label"] == "novembro de 2026"  # o nome do mês não pode ser sobrescrito pelos avisos de visitas
    assert traffic["current"]["conversion_pct"] == "1.70" and traffic["previous"]["conversion_pct"] == "2.00"
    # Visitas por dia iguais (1.000), conversão caiu: o efeito é todo da conversão.
    assert traffic["visits_change_pct"] == "0.0" and traffic["driver"] == "conversao"
    assert any(t.startswith("Visitas por dia") for t in body["chapters"]["why"]["text"])
    # Novembro exportado em 30/11: a confiança avisa que o último dia está incompleto.
    assert any(t["id"].startswith("trafego") for t in body["chapters"]["trust"]["items"])


def test_backup_waits_for_interval_instead_of_running_on_every_start(tmp_path: Path) -> None:
    import os
    import time

    from backend.app.core.backups import PREFIX, SUFFIX, _first_wait

    assert _first_wait(tmp_path, 3600) == 0.0  # sem backup ainda: grava já
    recent = tmp_path / f"{PREFIX}20261208-100000{SUFFIX}"
    recent.write_bytes(b"x")
    # A hora do arquivo pode vir uma fração de segundo à frente de `time.time()` (resolução do sistema de arquivos):
    # a espera passa de 3600 por menos de um segundo, sem mudar o que o backup faz.
    assert 3500 < _first_wait(tmp_path, 3600) <= 3601
    old = time.time() - 7200
    os.utime(recent, (old, old))
    assert _first_wait(tmp_path, 3600) == 0.0
