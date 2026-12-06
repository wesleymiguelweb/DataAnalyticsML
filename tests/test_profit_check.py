"""Teste do verificador de lucro (precificador automatico inspirado no Metrify)."""

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app


@pytest.fixture
def client(monkeypatch, tmp_path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "pricing.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_profit_check_reports_profit(monkeypatch, client: TestClient) -> None:
    monkeypatch.setattr(app.state, "analysis_repo", __import__("types").SimpleNamespace(get_all=lambda **_: []), raising=False)
    response = client.post(
        "/api/v1/company/pricing/check",
        json={
            "unit_cash_cost": "10.00",
            "platform_fee_percent": "16.00",
            "tax_rate_percent": "8.00",
            "monthly_fixed_cost": "1000.00",
            "declared_monthly_revenue": "50000.00",
            "units": 100,
            "target_sale_price": "40.00",
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["will_profit"] is True
    assert result["status"] == "complete_actual"
    assert result["results"]["profit"] is not None
