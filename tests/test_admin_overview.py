"""Testes da mesa de decisão: CMV, fluxo operacional e caixa indisponível."""

from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.admin_overview import build_admin_overview
from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.order_dre import build_order_dre
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.main import app

client = TestClient(app)


def _fact(
    order_id: str,
    day: str,
    amount: str,
    *,
    sku: str,
    cogs: str | None,
) -> dict:
    payload = {
        "order_id": order_id,
        "order_date": day,
        "order_status": "paid",
        "sku": sku,
        "quantity": "1",
        "line_amount": amount,
        "sale_fee": "10.00",
        "shipping_cost": "5.00",
        "tax_amount": "0.00",
        "currency": "BRL",
        "mapped_fields": [
            "line_amount",
            "sale_fee",
            "shipping_cost",
            "tax_amount",
        ],
    }
    if cogs is not None:
        payload["cogs"] = cogs
        payload["mapped_fields"].append("cogs")
    return {
        "fact_id": f"fact-{order_id}",
        "grain": "order_item",
        "entity_id": order_id,
        "fact_date": day,
        "source_row": 2,
        "payload": payload,
    }


def _seed(store: LocalStore, *, complete_cost: bool) -> None:
    store.publish_import_batch(
        batch_id="batch-admin",
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-orders",
        dataset_type="order_items",
        file_hash="hash-admin",
        rows_total=2,
        rows_valid=2,
        rows_quarantined=0,
        committed_at="2026-11-20T00:00:00+00:00",
        manifest={"file_name": "vendas.csv"},
        facts=[
            _fact(
                "PED1",
                "2026-10-15",
                "1000.00",
                sku="SKU-1",
                cogs="400.00",
            ),
            _fact(
                "PED2",
                "2026-11-15",
                "1200.00",
                sku="SKU-2",
                cogs="480.00" if complete_cost else None,
            ),
        ],
        quarantine=[],
        audit={
            "audit_id": "audit-admin",
            "principal": "local",
            "action": "import.commit",
            "entity_type": "import_batch",
            "entity_id": "batch-admin",
            "after": {"rows_valid": 2},
            "reason": "publicacao_local",
        },
    )
    service = AdsMetricsService(store=store)
    for day, spend in (
        (date(2026, 10, 15), "100.00"),
        (date(2026, 11, 15), "120.00"),
    ):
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


def _report(
    store: LocalStore,
    *,
    profile: CompanyProfile | None = None,
    decision_statuses: dict | None = None,
) -> dict:
    orders = store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial")
    ads = store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial")
    costs = store.list_manual_cost_entries("ws_principal", profile_id="loja_oficial")
    order_dre = build_order_dre(
        orders,
        costs,
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )
    cockpit = build_cockpit(
        ads,
        orders,
        store.list_records("manual_entries", "workspace_id = ?", ("ws_principal",)),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        granularity="week",
        ads_source="ads_daily",
    )
    return build_admin_overview(
        order_dre,
        cockpit,
        company_profile=profile or CompanyProfile(),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        decision_statuses=decision_statuses,
    )


def test_cmv_gap_is_visible_and_never_becomes_zero(tmp_path):
    store = LocalStore(tmp_path / "admin-gap.db")
    store.initialize()
    _seed(store, complete_cost=False)

    report = _report(store)
    coverage = report["cost_coverage"]

    assert coverage["status"] == "partial_actual"
    assert coverage["revenue_total"] == "2200.00"
    assert coverage["revenue_with_known_cost"] == "1000.00"
    assert coverage["revenue_without_known_cost"] == "1200.00"
    assert coverage["coverage_percent"] == "45.45"
    assert coverage["gaps"][0]["sku"] == "SKU-2"

    decision = next(item for item in report["decisions"] if item["id"] == "cmv_missing")
    assert decision["impact_amount"] == "1200.00"
    assert decision["impact_basis"] == "receita sem CMV completo"
    assert decision["action"]["view"] == "planning"

    # Sem CMV completo, a contribuição do período permanece ausente.
    assert report["bottom_line"]["contribution_before_ads"] is None
    assert report["bottom_line"]["result_after_ads"] is None
    assert "cogs" in report["bottom_line"]["missing"]


def test_operational_flow_and_bottom_line_with_complete_cost(tmp_path):
    store = LocalStore(tmp_path / "admin-complete.db")
    store.initialize()
    _seed(store, complete_cost=True)

    profile = CompanyProfile(
        tax_regime="simples_nacional",
        effective_tax_rate_percent=Decimal("8.00"),
        monthly_fixed_cost=Decimal("100.00"),
    )
    report = _report(store, profile=profile)

    assert report["cost_coverage"]["coverage_percent"] == "100.00"
    assert report["bottom_line"]["contribution_before_ads"] == "1290.00"
    assert report["bottom_line"]["ads_spend"] == "220.00"
    assert report["bottom_line"]["result_after_ads"] == "1070.00"
    assert report["operational_flow"]["totals"]["inflow"] == "2200.00"
    assert report["operational_flow"]["totals"]["outflow"] == "910.00"
    assert report["operational_flow"]["totals"]["result_after_ads"] == "1070.00"
    assert len(report["operational_flow"]["periods"]) == 2

    first_week = report["operational_flow"]["periods"][0]
    assert first_week["period_start"] == "2026-10-12"
    assert first_week["inflow"] == "1000.00"
    assert first_week["outflow"] == "415.00"
    assert first_week["ads_spend"] == "100.00"
    assert first_week["result_after_ads"] == "485.00"


def test_cash_is_explicitly_unavailable_and_says_what_unlocks_it(tmp_path):
    store = LocalStore(tmp_path / "admin-cash.db")
    store.initialize()
    _seed(store, complete_cost=True)

    report = _report(store)

    assert report["cash"]["status"] == "unavailable"
    assert report["cash"]["reason_code"] == "missing_settlement_dates"
    fields = {item["field"] for item in report["cash"]["what_unlocks"]}
    assert {"payment_release_date", "payment_net_amount", "order_id"} <= fields

    readiness = {item["id"]: item for item in report["data_readiness"]}
    assert readiness["settlement"]["status"] == "unavailable"
    assert readiness["settlement"]["action"] is None  # o item já está na tela de caixa; não há origem importável para oferecer


def test_no_sales_returns_import_decision_without_estimates(tmp_path):
    store = LocalStore(tmp_path / "admin-empty.db")
    store.initialize()

    report = _report(store)

    assert report["status"] == "unavailable"
    assert report["headline"]["title"].startswith("Importe vendas")
    assert report["bottom_line"]["net_revenue"] is None
    assert report["cost_coverage"]["coverage_percent"] is None
    # Sem receita, "com custo" não é R$ 0,00 (a tela mostrava "R$ 0,00 com custo" ao lado de "— sem custo").
    assert report["cost_coverage"]["revenue_total"] is None
    assert report["cost_coverage"]["revenue_with_known_cost"] is None
    assert report["cost_coverage"]["revenue_without_known_cost"] is None
    assert report["operational_flow"]["periods"] == []
    assert report["decisions"][0]["id"] == "no_sales"


def test_media_above_break_even_is_flagged_with_excess_spend():
    order_dre = {
        "metrics": {
            "gross_revenue": "1000.00",
            "net_revenue": "1000.00",
            "cogs": "800.00",
            "sale_fee": "100.00",
            "shipping_cost": "50.00",
            "tax_amount": "0.00",
            "contribution_before_ads": "50.00",
        },
        "orders": [
            {
                "order_id": "PED-1",
                "recognized_line_count": 1,
                "net_revenue": "1000.00",
                "cogs": "800.00",
                "sale_fee": "100.00",
                "shipping_cost": "50.00",
                "tax_amount": "0.00",
                "contribution_before_ads": "50.00",
                "coverage_status": "complete_actual",
            }
        ],
        "skus": [
            {
                "sku": "SKU-1",
                "recognized_line_count": 1,
                "net_revenue": "1000.00",
                "cogs": "800.00",
                "quantity": "1",
                "line_count": 1,
            }
        ],
        "currency_code": "BRL",
        "coverage_status": "complete_actual",
    }
    cockpit = {
        "kpis": {
            "spend": "100.00",
            "attributed_revenue": "500.00",
            "account_revenue": "1000.00",
        },
        "series": [],
        "currency_code": "BRL",
        "ads_source": "ads_daily",
    }

    report = build_admin_overview(
        order_dre,
        cockpit,
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    media = report["media"]
    assert media["acos_percent"] == "20.00"
    assert media["break_even_acos_percent"] == "10.00"
    assert media["above_break_even"] is True
    assert media["status"] == "complete_actual"

    decision = next(item for item in report["decisions"] if item["id"] == "ads_above_break_even")
    assert decision["impact_amount"] == "50.00"
    assert decision["impact_basis"] == "gasto acima do ACOS máximo (equilíbrio)"


def test_decision_status_is_applied_and_resolved_items_leave_the_open_count(tmp_path):
    store = LocalStore(tmp_path / "admin-status.db")
    store.initialize()
    _seed(store, complete_cost=False)

    base = _report(store)
    base_open = base["decision_count"]["open_total"]
    statuses = {
        "cmv_missing": {
            "status": "done",
            "note": "custo importado",
            "updated_at": "2026-12-01T10:00:00+00:00",
        }
    }
    report = _report(store, decision_statuses=statuses)

    decision = next(item for item in report["decisions"] if item["id"] == "cmv_missing")
    assert decision["status"] == "done"
    assert decision["status_note"] == "custo importado"
    assert decision["status_updated_at"] == "2026-12-01T10:00:00+00:00"
    assert report["decisions"][-1]["id"] == "cmv_missing"
    assert report["decision_count"]["done"] == 1
    assert report["decision_count"]["ignored"] == 0
    assert report["decision_count"]["open_total"] == base_open - 1
    assert report["decision_count"]["total"] == base["decision_count"]["total"]


def test_admin_overview_api_exposes_contract(tmp_path, monkeypatch: pytest.MonkeyPatch):
    store = LocalStore(tmp_path / "admin-api.db")
    store.initialize()
    _seed(store, complete_cost=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "company_profile", CompanyProfile(), raising=False)

    response = client.get(
        "/api/v1/analytics/admin-overview",
        params={"workspace_id": "ws_principal", "profile_id": "loja_oficial"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["workspace_id"] == "ws_principal"
    assert payload["cost_coverage"]["revenue_without_known_cost"] == "1200.00"
    assert payload["cash"]["reason_code"] == "missing_settlement_dates"
    assert payload["calculated_at"]
    assert payload["decisions"]


def test_decision_status_api_persists_and_reopens(tmp_path, monkeypatch: pytest.MonkeyPatch):
    store = LocalStore(tmp_path / "admin-status-api.db")
    store.initialize()
    _seed(store, complete_cost=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "company_profile", CompanyProfile(), raising=False)

    params = {"workspace_id": "ws_principal", "profile_id": "loja_oficial"}
    first = client.get("/api/v1/analytics/admin-overview", params=params)
    assert first.status_code == 200
    period = first.json()["period"]

    body = {
        "status": "done",
        "note": "custo importado",
        "period_from": period["from"],
        "period_to": period["to"],
    }
    updated = client.patch(
        "/api/v1/analytics/admin-overview/decisions/cmv_missing",
        params=params,
        json=body,
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "done"
    assert updated.json()["updated_by"] == "local"

    refreshed = client.get("/api/v1/analytics/admin-overview", params=params).json()
    decision = next(item for item in refreshed["decisions"] if item["id"] == "cmv_missing")
    assert decision["status"] == "done"
    assert decision["status_note"] == "custo importado"
    assert refreshed["decision_count"]["done"] == 1

    reopened = client.patch(
        "/api/v1/analytics/admin-overview/decisions/cmv_missing",
        params=params,
        json={"status": "open", "period_from": period["from"], "period_to": period["to"]},
    )
    assert reopened.status_code == 200
    refreshed = client.get("/api/v1/analytics/admin-overview", params=params).json()
    assert refreshed["decision_count"]["done"] == 0
    decision = next(item for item in refreshed["decisions"] if item["id"] == "cmv_missing")
    assert decision["status"] == "open"

    unknown = client.patch(
        "/api/v1/analytics/admin-overview/decisions/nao_existe",
        params=params,
        json={"status": "done"},
    )
    assert unknown.status_code == 404
    invalid = client.patch(
        "/api/v1/analytics/admin-overview/decisions/cmv_missing",
        params=params,
        json={"status": "talvez"},
    )
    assert invalid.status_code == 422
