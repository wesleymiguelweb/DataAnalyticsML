"""Testes da DRE gerencial por período (mensal/trimestral/anual)."""

from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.analytics.ads_metrics_service import AdsMetricsService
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


def _seed(store: LocalStore) -> None:
    store.publish_import_batch(
        batch_id="batch-period-dre",
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-orders",
        dataset_type="order_items",
        file_hash="hash-period",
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
            "audit_id": "audit-period",
            "principal": "local",
            "action": "import.commit",
            "entity_type": "import_batch",
            "entity_id": "batch-period-dre",
            "after": {"rows_valid": 2},
            "reason": "publicacao_local",
        },
    )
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
            currency="BRL",
            ad_id=f"MLB-{day.month}",
        )


def _profile() -> CompanyProfile:
    return CompanyProfile(
        tax_regime="simples_nacional",
        effective_tax_rate_percent=Decimal("6.00"),
        monthly_fixed_cost=Decimal("100.00"),
        min_margin_guardrail_percent=Decimal("10.00"),
    )


def test_period_dre_monthly_kpis_and_deltas(tmp_path):
    store = LocalStore(tmp_path / "dre.db")
    store.initialize()
    _seed(store)

    report = build_period_dre(
        store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial"),
        store.list_manual_cost_entries("ws_principal", profile_id="loja_oficial"),
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        _profile(),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    assert report["status"] == "partial_actual"
    assert [row["key"] for row in report["series"]] == ["2026-10", "2026-11"]
    first, last = report["series"]
    # Receita líquida = valor da linha menos desconto; tarifa/frete são componentes separados.
    assert first["faturamento"] == "1000.00"
    assert first["margem_contribuicao"] == "585.00"
    assert first["gasto_ads"] == "100.00"
    # Imposto empresa = 1000 * 6% = 60; lucro = 1000-400-10-5-60-100(fixo)-100(ads) = 325
    assert first["lucro_liquido"] == "325.00"
    assert last["faturamento"] == "1200.00"
    assert last["acumulado"]["faturamento"] == "2200.00"
    assert last["deltas"]["faturamento_percent"] == "20.00"
    assert last["deltas"]["lucro_percent"] == "27.08"
    assert report["kpis"]["comparacao"]["faturamento_percent"] == "20.00"
    assert report["kpis"]["periodo_comparado"] == "10/26 → 11/26"
    assert isinstance(report["kpis"]["margem_contribuicao_percent"], str)
    assert isinstance(report["kpis"]["lucro_liquido_percent"], str)


def test_period_dre_aggregate_granularities(tmp_path):
    store = LocalStore(tmp_path / "dre-gran.db")
    store.initialize()
    _seed(store)
    facts = store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial")
    ads = store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial")

    quarter = build_period_dre(
        facts, [], ads, _profile(),
        workspace_id="ws_principal", profile_id="loja_oficial", granularity="quarter",
    )
    year = build_period_dre(
        facts, [], ads, _profile(),
        workspace_id="ws_principal", profile_id="loja_oficial", granularity="year",
    )

    assert [row["key"] for row in quarter["series"]] == ["2026-Q4"]
    assert quarter["series"][0]["custo_fixo"] == "300.00"
    assert [row["key"] for row in year["series"]] == ["2026"]
    assert year["series"][0]["custo_fixo"] == "1200.00"


def test_period_dre_without_company_profile_marks_unavailable(tmp_path):
    store = LocalStore(tmp_path / "dre-no-profile.db")
    store.initialize()
    _seed(store)

    report = build_period_dre(
        store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial"),
        [],
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        CompanyProfile(),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    assert report["kpis"]["lucro_liquido"] is None
    assert report["kpis"]["custo_fixo_acumulado"] is None
    assert "fixed_cost" in report["unavailable_components"]
    assert "company_tax" in report["unavailable_components"]


def test_period_dre_route(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "dre-route.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "company_profile", _profile(), raising=False)

    response = client.get("/api/v1/analytics/period-dre?granularity=month")
    assert response.status_code == 200
    body = response.json()
    assert body["granularity"] == "month"
    assert body["series"][0]["faturamento"] == "1000.00"
