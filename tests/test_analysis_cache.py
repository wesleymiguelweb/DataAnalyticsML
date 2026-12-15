"""O mesmo recorte é calculado uma vez por versão dos dados e reaproveitado nas telas seguintes.

O defeito que estes testes travam: cada tela recalculava a própria leitura e duas telas podiam
mostrar números diferentes para o mesmo período. A leitura cara agora sai do cache com o
`calculated_at` do cálculo original, e muda quando entra um lote novo.
"""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.api.v1 import analytics as analytics_api
from backend.app.core.local_db import LocalStore
from backend.app.main import ANALYSIS_CACHE_ROUTES, app
from tests.test_ml_ads_report import _row as ads_row
from tests.test_query_engine import ads_workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "cache.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def _publish(client: TestClient, spend: str, revenue: str, start: date = date(2026, 12, 1),
             end: date = date(2026, 12, 31)) -> None:
    response = client.post(
        "/api/v1/ml-reports/commit",
        files={"file": ("ads.xlsx", ads_workbook([
            ads_row("C1", "MLB-CACHE-1", start=start, end=end,
                    impressions=10_000, clicks=300, spend=spend, revenue=revenue,
                    direct_orders=3, indirect_orders=1, total_orders=4,
                    direct_revenue=str(round(float(revenue) * 0.75, 2)),
                    indirect_revenue=str(round(float(revenue) * 0.25, 2))),
        ]))},
        data={"confirm": "true"},
    )
    assert response.status_code == 201, response.text


def test_the_cockpit_is_computed_once_and_the_second_read_reuses_it(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    _publish(client, spend="150.00", revenue="1600.00")
    calls: list[int] = []
    original = analytics_api.build_cockpit

    def counting(*args, **kwargs):
        calls.append(1)
        return original(*args, **kwargs)

    monkeypatch.setattr(analytics_api, "build_cockpit", counting)

    first = client.get("/api/v1/analytics/cockpit")
    second = client.get("/api/v1/analytics/cockpit")
    assert first.status_code == second.status_code == 200
    assert len(calls) == 1, "a segunda leitura recalculou o cockpit"
    # O corpo é o mesmo, inclusive o carimbo do cálculo original: duas telas, um número.
    assert second.json() == first.json()
    datetime.fromisoformat(second.json()["calculated_at"])


def test_a_new_batch_invalidates_the_reading(client: TestClient) -> None:
    _publish(client, spend="150.00", revenue="1600.00")
    before = client.get("/api/v1/analytics/cockpit").json()
    assert before["kpis"]["spend"] == "150.00"

    _publish(client, spend="90.00", revenue="400.00", start=date(2027, 1, 1), end=date(2027, 1, 31))
    after = client.get("/api/v1/analytics/cockpit").json()
    assert after["kpis"]["spend"] == "240.00", "a leitura continuou presa na versão anterior dos dados"
    assert after["calculated_at"] != before["calculated_at"]


def test_a_budget_change_invalidates_without_a_new_batch(client: TestClient) -> None:
    """Verba não entra por importação: mexer no limite mensal muda a leitura da tela de verba."""
    _publish(client, spend="150.00", revenue="1600.00")
    first = client.get("/api/v1/management/ads-budget?month=2026-12").json()
    saved = client.put(
        "/api/v1/management/ads-budget",
        json={"month": "2026-12", "items": [{"campaign": "C1", "amount": "500.00"}]},
    )
    assert saved.status_code == 200, saved.text
    second = client.get("/api/v1/management/ads-budget?month=2026-12").json()
    assert second != first, "a verba nova não apareceu na leitura seguinte"


def test_only_the_listed_analytic_reads_are_cached() -> None:
    assert "/api/v1/analytics/cockpit" in ANALYSIS_CACHE_ROUTES
    assert "/api/v1/management/campaign-diagnosis" in ANALYSIS_CACHE_ROUTES
    # Cadastro e leitura de apoio mudam por caminhos fora da impressão digital: não entram.
    assert "/api/v1/management/brands" not in ANALYSIS_CACHE_ROUTES
    assert "/api/v1/analytics/runs" not in ANALYSIS_CACHE_ROUTES
