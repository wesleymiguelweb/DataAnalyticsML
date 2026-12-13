"""Testes da leitura financeira de cinco blocos da tela inicial."""

from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.financial_overview import build_financial_overview
from backend.app.analytics.order_dre import build_order_dre
from backend.app.analytics.period_dre import build_period_dre
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.main import app

client = TestClient(app)


def _fact(order_id: str, day: str, amount: str, cogs: str) -> dict:
    return {
        "fact_id": f"fact-{order_id}",
        "grain": "order_item",
        "entity_id": order_id,
        "fact_date": day,
        "source_row": 2,
        "payload": {
            "order_id": order_id,
            "order_date": day,
            "order_status": "paid",
            "sku": "SKU-1",
            "quantity": "1",
            "line_amount": amount,
            "sale_fee": "10.00",
            "shipping_cost": "5.00",
            "tax_amount": "0.00",
            "cogs": cogs,
            "currency": "BRL",
            "mapped_fields": ["line_amount", "sale_fee", "shipping_cost", "tax_amount", "cogs"],
        },
    }


def _seed_orders(store: LocalStore) -> None:
    store.publish_import_batch(
        batch_id="batch-financial",
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-orders",
        dataset_type="order_items",
        file_hash="hash-financial",
        rows_total=2,
        rows_valid=2,
        rows_quarantined=0,
        committed_at="2026-11-02T00:00:00+00:00",
        manifest={"file_name": "vendas.csv"},
        facts=[
            _fact("PED1", "2026-10-15", "1000.00", "400.00"),
            _fact("PED2", "2026-11-15", "1200.00", "480.00"),
        ],
        quarantine=[],
        audit={
            "audit_id": "audit-financial",
            "principal": "local",
            "action": "import.commit",
            "entity_type": "import_batch",
            "entity_id": "batch-financial",
            "after": {"rows_valid": 2},
            "reason": "publicacao_local",
        },
    )


def _seed(store: LocalStore, *, with_ads: bool = True, with_orders: bool = True) -> None:
    if with_orders:
        _seed_orders(store)
    if not with_ads:
        return
    service = AdsMetricsService(store=store)
    for day, spend in ((date(2026, 10, 15), "100.00"), (date(2026, 11, 15), "120.00")):
        service.build_daily(
            workspace_id="ws_principal",
            profile_id="loja_oficial",
            data_source_id="src-ads",
            metric_grain="ad",
            entity_id=f"MLB-{day.month}",
            fact_date=day,
            impressions=1000,
            clicks=20,
            spend=Decimal(spend),
            total_attributed_revenue=Decimal("300.00"),
            total_attributed_units=2,
            currency="BRL",
            ad_id=f"MLB-{day.month}",
        )


def _report(store: LocalStore) -> dict:
    orders = store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial")
    ads = store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial")
    costs = store.list_manual_cost_entries("ws_principal", profile_id="loja_oficial")
    profit = build_period_dre(
        orders, costs, ads, CompanyProfile(),
        workspace_id="ws_principal", profile_id="loja_oficial", granularity="month",
    )
    cockpit = build_cockpit(
        ads, orders, store.list_records("manual_entries", "workspace_id = ?", ("ws_principal",)),
        workspace_id="ws_principal", profile_id="loja_oficial", granularity="month",
        ads_source="ads_daily", profit_report=profit,
    )
    dre = build_order_dre(
        orders, costs, workspace_id="ws_principal", profile_id="loja_oficial"
    )
    return build_financial_overview(
        cockpit, dre, workspace_id="ws_principal", profile_id="loja_oficial"
    )


def _by_id(report: dict, card_id: str) -> dict:
    return next(card for card in report["cards"] if card["id"] == card_id)


def test_five_blocks_with_explicit_formulas_and_status(tmp_path):
    store = LocalStore(tmp_path / "financial.db")
    store.initialize()
    _seed(store)

    report = _report(store)

    assert [card["id"] for card in report["cards"]] == [
        "gross_revenue", "after_ads_revenue", "ads_participation",
        "conversion_funnel", "cost_revenue_ratio",
    ]
    assert report["currency_code"] == "BRL"
    assert report["data_as_of"] is not None
    assert report["calculated_at"] is not None
    assert all(card["formula"] and card["source"] for card in report["cards"])

    gross = _by_id(report, "gross_revenue")
    assert gross["value"] == "2200.00"
    assert gross["unit"] == "currency"

    after_ads = _by_id(report, "after_ads_revenue")
    assert after_ads["value"] == "1980.00"  # 2200 - (100 + 120)
    assert after_ads["status"] == "complete_actual"  # completo para a fórmula, não é lucro
    assert "não é lucro" in after_ads["note"].lower()

    participation = _by_id(report, "ads_participation")
    assert participation["value"] is None
    assert participation["status"] == "unavailable"
    assert "total_profile_sales" in participation["missing"]

    funnel = _by_id(report, "conversion_funnel")
    assert [step["id"] for step in funnel["steps"]] == [
        "impressions", "clicks", "attributed_orders", "attributed_revenue",
    ]
    assert funnel["steps"][0]["value"] == 2000
    assert funnel["conversion_percent"] == "10.00"

    ratio = _by_id(report, "cost_revenue_ratio")
    # (880 CMV + 20 tarifa + 10 frete + 0 imposto + 220 Ads) / 2200 = 51,36%
    assert ratio["value"] == "51.36"
    assert ratio["revenue_base"] == "2200.00"
    assert ratio["cost_total"] == "1130.00"
    assert ratio["missing"] == []

    simple = report["simple"]
    assert simple["gross_revenue"] == "2200.00"
    assert simple["margin_before_ads"] == "1290.00"
    assert simple["margin_after_ads"] == "1070.00"  # 1290 - (100 + 120) Ads
    assert simple["margin_before_ads_missing"] == []
    assert simple["margin_after_ads_missing"] == []


def test_missing_ads_never_becomes_zero(tmp_path):
    store = LocalStore(tmp_path / "financial-no-ads.db")
    store.initialize()
    _seed(store, with_ads=False)

    report = _report(store)

    gross = _by_id(report, "gross_revenue")
    assert gross["value"] == "2200.00"

    after_ads = _by_id(report, "after_ads_revenue")
    assert after_ads["value"] is None
    assert after_ads["status"] == "unavailable"
    assert "ads_spend" in after_ads["missing"]

    ratio = _by_id(report, "cost_revenue_ratio")
    assert ratio["value"] is None
    assert ratio["status"] == "unavailable"
    assert "ads_spend" in ratio["missing"]
    assert "ads_spend" in report["unavailable_components"]
    assert report["simple"]["margin_before_ads"] == "1290.00"
    assert report["simple"]["margin_after_ads"] is None
    assert "ads_spend" in report["simple"]["margin_after_ads_missing"]


def test_no_sales_never_becomes_zero_revenue_or_negative_after_ads(tmp_path):
    # Só Ads importado, nenhuma venda: o faturamento é ausente. Antes saía "0.00" e "pós Ads" virava −gasto
    # (um prejuízo inventado), exatamente o que a tela do vendedor sem o Relatório de Vendas mostrava.
    store = LocalStore(tmp_path / "financial-no-sales.db")
    store.initialize()
    _seed(store, with_orders=False)

    report = _report(store)

    gross = _by_id(report, "gross_revenue")
    assert gross["value"] is None
    assert gross["status"] == "unavailable"
    assert "gross_revenue" in gross["missing"]

    after_ads = _by_id(report, "after_ads_revenue")
    assert after_ads["value"] is None
    assert after_ads["status"] == "unavailable"
    assert "gross_revenue" in after_ads["missing"]

    assert report["simple"]["gross_revenue"] is None
    assert report["simple"]["margin_before_ads"] is None
    assert report["simple"]["margin_after_ads"] is None


def test_financial_overview_route(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "financial-route.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "company_profile", CompanyProfile(), raising=False)

    response = client.get("/api/v1/analytics/financial-overview")
    assert response.status_code == 200
    body = response.json()
    assert body["profile_id"] == "loja_oficial"
    assert len(body["cards"]) == 5
    assert _by_id(body, "gross_revenue")["value"] == "2200.00"
