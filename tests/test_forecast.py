"""Previsão diária: série, cobertura, walk-forward e guardas de histórico."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.analytics.forecast import ForecastError, build_forecast
from backend.app.core.local_db import LocalStore
from backend.app.main import app

client = TestClient(app)
START = date(2026, 10, 1)


def _store(tmp_path) -> LocalStore:
    store = LocalStore(tmp_path / "forecast.db")
    store.initialize()
    return store


def _order_fact(
    index: int,
    *,
    day: date,
    sku: str = "SKU-A",
    status: str = "paid",
    quantity: str = "2",
    amount: str = "40.00",
    discount: str | None = None,
) -> dict:
    payload = {
        "order_id": f"P{index}",
        "order_date": day.isoformat(),
        "order_status": status,
        "sku": sku,
        "quantity": quantity,
        "line_amount": amount,
        "currency": "BRL",
        "mapped_fields": ["line_amount", "quantity", "order_date"],
    }
    if discount is not None:
        payload["discount_amount"] = discount
        payload["mapped_fields"].append("discount_amount")
    return {
        "fact_id": f"fact-{index}",
        "grain": "order_item",
        "entity_id": f"P{index}",
        "fact_date": day.isoformat(),
        "source_row": index + 1,
        "payload": payload,
    }


def _seed_orders(
    store: LocalStore,
    *,
    days: int = 14,
    skip: set[int] | None = None,
    statuses: dict[int, str] | None = None,
    sku: str = "SKU-A",
    start: date = START,
) -> None:
    skip = skip or set()
    statuses = statuses or {}
    facts = [
        _order_fact(
            index,
            day=start + timedelta(days=index),
            sku=sku,
            status=statuses.get(index, "paid"),
            quantity=str(2 + index % 3),
            amount=str(30 + index),
        )
        for index in range(days)
        if index not in skip
    ]
    store.publish_import_batch(
        batch_id="batch-forecast",
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-orders",
        dataset_type="order_items",
        file_hash="hash-forecast",
        rows_total=len(facts),
        rows_valid=len(facts),
        rows_quarantined=0,
        committed_at="2026-10-20T00:00:00+00:00",
        manifest={"file_name": "vendas.csv"},
        facts=facts,
        quarantine=[],
        audit={
            "audit_id": "audit-forecast",
            "principal": "local",
            "action": "import.commit",
            "entity_type": "import_batch",
            "entity_id": "batch-forecast",
            "after": {"rows_valid": len(facts)},
            "reason": "publicacao_local",
        },
    )


def _seed_ads(store: LocalStore, *, days: int = 14) -> None:
    service = AdsMetricsService(store=store)
    for index in range(days):
        day = START + timedelta(days=index)
        for grain, spend in (
            ("aggregate_profile", Decimal("10.00") + Decimal(index)),
            ("campaign", Decimal("7.00") + Decimal(index)),
        ):
            service.build_daily(
                workspace_id="ws_principal",
                profile_id="loja_oficial",
                data_source_id="src-ads",
                metric_grain=grain,
                entity_id="loja_oficial" if grain == "aggregate_profile" else "CAMP-1",
                fact_date=day,
                impressions=1000,
                clicks=30,
                spend=spend,
                total_attributed_revenue=Decimal("200.00"),
                total_attributed_units=2,
                currency="BRL",
            )


def test_forecast_returns_history_interval_and_backtest(tmp_path) -> None:
    store = _store(tmp_path)
    _seed_orders(store)

    result = build_forecast(
        store,
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        metric="units_sold",
        grain="account",
        horizon=7,
    )

    assert result["status"] == "ok"
    assert result["currency_code"] == "BRL"
    assert len(result["history"]) == 14
    assert len(result["forecast"]) == 7
    assert len(result["backtest"]) >= 2
    assert result["interval_level"] == 0.8
    assert result["coverage"]["observed_days"] == 14
    assert result["coverage"]["missing_days"] == 0
    assert result["data_as_of"] == "2026-10-20T00:00:00+00:00"
    assert result["last_observation_date"] == "2026-10-14"

    last_day = date.fromisoformat(result["period"]["to"])
    for offset, point in enumerate(result["forecast"], start=1):
        assert point["date"] == (last_day + timedelta(days=offset)).isoformat()
        assert Decimal(point["lower"]) <= Decimal(point["value"]) <= Decimal(point["upper"])
    assert result["model"]["id"] == result["backtest"][0]["model"]


def test_forecast_reports_insufficient_history_instead_of_inventing(tmp_path) -> None:
    store = _store(tmp_path)
    _seed_orders(store, days=2)

    result = build_forecast(
        store,
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        metric="units_sold",
        grain="account",
    )

    assert result["status"] == "insufficient_history"
    assert result["forecast"] == []
    assert "10 dias observados" in result["reason"]
    assert result["coverage"]["observed_days"] == 2
    # A tela valida o contrato em qualquer status: `is_complete` (booleano) precisa vir também sem histórico suficiente.
    # Aqui os 2 dias observados não têm buraco, então o valor calculado (True) vale; o padrão False só entra quando
    # a cobertura não o calcula (ver `test_forecast_refuses_to_split_monthly_total`).
    assert isinstance(result["coverage"]["is_complete"], bool)


def test_forecast_excludes_cancelled_and_flags_internal_gaps(tmp_path) -> None:
    store = _store(tmp_path)
    _seed_orders(store, skip={5}, statuses={6: "cancelled", 7: "returned"})

    result = build_forecast(
        store,
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        metric="net_revenue",
        grain="account",
    )

    assert result["status"] == "ok"
    assert result["coverage"]["excluded_rows"] == 2
    assert result["coverage"]["missing_days"] == 3
    gap = next(point for point in result["history"] if point["date"] == "2026-10-06")
    assert gap == {"date": "2026-10-06", "value": "0.00", "observed": False}
    assert any("tratados como zero" in note for note in result["assumptions"])
    assert any("cancelados ou devolvidos" in note for note in result["assumptions"])


def test_forecast_scope_validation(tmp_path) -> None:
    store = _store(tmp_path)
    _seed_orders(store)

    with pytest.raises(ForecastError, match="exige o parâmetro sku"):
        build_forecast(
            store,
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            grain="sku",
        )
    with pytest.raises(ForecastError, match="sku só é aceito"):
        build_forecast(
            store,
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            grain="account",
            sku="SKU-A",
        )
    with pytest.raises(ForecastError, match="Horizonte"):
        build_forecast(
            store,
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            horizon=0,
        )


def test_forecast_ads_uses_one_grain_only(tmp_path) -> None:
    store = _store(tmp_path)
    _seed_ads(store)

    result = build_forecast(
        store,
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        metric="ads_spend",
        grain="account",
        horizon=3,
    )

    assert result["status"] == "ok"
    assert result["ads_grain"] == "aggregate_profile"
    assert result["history"][-1]["value"] == "23.00"
    assert any("mais de um grão" in note for note in result["warnings"])
    assert any("Somente o grão aggregate_profile" in note for note in result["assumptions"])


def test_forecast_endpoint_persists_run_and_validates_scope(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = _store(tmp_path)
    _seed_orders(store)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    response = client.get(
        "/api/v1/analytics/forecast",
        params={
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "metric": "units_sold",
            "horizon": 5,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert len(body["forecast"]) == 5
    assert body["analysis_type"] == "predictive"
    assert body["analysis_id"].startswith("forecast-")
    assert body["query_fingerprint"] == body["fingerprint"]
    assert store.get_analysis_run(body["analysis_id"]) is not None

    invalid = client.get(
        "/api/v1/analytics/forecast",
        params={"grain": "sku"},
    )
    assert invalid.status_code == 422
    assert "sku" in invalid.json()["detail"]
