"""Teste de rentabilidade por anuncio e alocacao de orcamento."""

import json
from datetime import date

from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from backend.app.domain.models import AdMetricsDaily, AttributionRule
from backend.app.analytics.ads_metrics_service import AdsMetricsService


def test_ad_profitability_endpoint(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "ads.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    client = TestClient(app)

    service = AdsMetricsService(store=store)
    service.build_daily(
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-ads",
        metric_grain="ad",
        entity_id="MLB1",
        fact_date=date(2026, 11, 1),
        impressions=1000,
        clicks=50,
        spend=__import__("decimal").Decimal("10.00"),
        total_attributed_revenue=__import__("decimal").Decimal("100.00"),
        currency="BRL",
        ad_id="MLB1",
        campaign_id="C1",
    )

    source = (
        "order_id;order_date;sku;quantity;unit_price;listing_id;status;tarifa;frete;imposto;desconto\n"
        "P1;01/11/2026;SKU-A;1;100,00;MLB1;paid;10,00;5,00;2,50;0,00\n"
    ).encode()
    mapping = {
        "order_id": "order_id", "order_date": "order_date", "sku": "sku", "quantity": "quantity",
        "unit_price": "unit_price", "listing_id": "listing_id", "order_status": "status",
        "sale_fee": "tarifa", "shipping_cost": "frete", "tax_amount": "imposto", "discount_amount": "desconto",
    }
    response = client.post(
        "/api/v1/datasets/commit",
        data={"dataset_type": "order_items", "mapping_json": json.dumps(mapping), "workspace_id": "ws_principal"},
        files={"file": ("orders.csv", source, "text/csv")},
    )
    assert response.status_code == 201, response.text

    result = client.get("/api/v1/analytics/ad-profitability", params={"workspace_id": "ws_principal", "profile_id": "loja_oficial"})
    assert result.status_code == 200, result.text
    payload = result.json()
    assert payload["ad_count"] == 1
    assert payload["items"][0]["ad_id"] == "MLB1"
    assert payload["items"][0]["has_listing_match"] is True
