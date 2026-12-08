"""História do mês: texto gerado por regra a partir dos dados, decomposição exata e cascata que fecha."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.story import money, num
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_brand_budget import seed as seed_sales_and_ads


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)
    store = LocalStore(tmp_path / "story.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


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
    # A cascata fecha: 100 − tarifa − frete − outros = o que chega na conta.
    closing = Decimal(100) + sum(Decimal(steps[i]["value"]) for i in ("tarifa", "frete", "outros"))
    assert abs(closing - Decimal(steps["repasse"]["value"])) <= Decimal("0.02")
    # Sem imposto e sem custo do produto, os degraus aparecem como dado ausente (nunca zero).
    assert steps["imposto"]["kind"] == "unknown" and steps["imposto"]["value"] is None
    assert steps["cmv"]["kind"] == "unknown"

    impacts = [Decimal(a["impact"]) for a in body["chapters"]["actions"]["items"] if a["impact"]]
    assert impacts == sorted(impacts, reverse=True)
    trust = {t["id"] for t in body["chapters"]["trust"]["items"]}
    assert {"custo_produto", "imposto"} <= trust
    assert body["chapters"]["trust"]["assumptions"]["tax_rate"] is None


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
