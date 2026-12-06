"""Testes de integração das rotas de publicidade e orçamento."""

from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.api.v1.advertising import get_ads_metrics_service, get_budget_service
from backend.app.budget.service import BudgetManagementService
from backend.app.core.local_db import LocalStore
from backend.app.main import app

WORKSPACE = "ws_principal"
PROFILE = "prof_ads"
SOURCE = "src_ads"
CAMPAIGN_A = "CAMP_A"
CAMPAIGN_B = "CAMP_B"


@pytest.fixture()
def client() -> Iterator[tuple[TestClient, BudgetManagementService, AdsMetricsService]]:
    budget = BudgetManagementService()
    metrics = AdsMetricsService()
    app.dependency_overrides[get_budget_service] = lambda: budget
    app.dependency_overrides[get_ads_metrics_service] = lambda: metrics
    with TestClient(app) as test_client:
        yield test_client, budget, metrics
    app.dependency_overrides.clear()


def _ok(response: Any, status: int = 200) -> dict[str, Any]:
    assert response.status_code == status, response.text
    return response.json()


def _create_pool(client: TestClient, amount: str = "10000.00", key: str | None = None) -> dict[str, Any]:
    return _ok(
        client.post(
            "/api/v1/advertising/budgets/pools",
            json={
                "workspace_id": WORKSPACE,
                "profile_id": PROFILE,
                "name": "Envelope Novembro 2026",
                "total_amount": amount,
                "currency": "BRL",
                "period_start": "2026-11-01",
                "period_end": "2026-11-30",
                "idempotency_key": key,
            },
        ),
        201,
    )


def _create_plan(
    client: TestClient,
    pool_id: str,
    amount: str = "8000.00",
    version: int = 1,
    period_start: str = "2026-11-01",
    period_end: str = "2026-11-30",
) -> dict[str, Any]:
    return _ok(
        client.post(
            "/api/v1/advertising/budgets/plans",
            json={
                "budget_pool_id": pool_id,
                "version": version,
                "period_start": period_start,
                "period_end": period_end,
                "total_allocated": amount,
                "currency": "BRL",
            },
        ),
        201,
    )


def _allocate_campaign(
    client: TestClient, plan_id: str, campaign_id: str, amount: str
) -> dict[str, Any]:
    return _ok(
        client.post(
            "/api/v1/advertising/budgets/allocations",
            json={
                "allocation_type": "campaign",
                "budget_plan_id": plan_id,
                "campaign_id": campaign_id,
                "amount": amount,
                "currency": "BRL",
            },
        ),
        201,
    )


def _suballocate_ad(
    client: TestClient, campaign_allocation_id: str, listing_id: str, amount: str
) -> dict[str, Any]:
    return _ok(
        client.post(
            "/api/v1/advertising/budgets/allocations",
            json={
                "allocation_type": "ad",
                "campaign_allocation_id": campaign_allocation_id,
                "listing_id": listing_id,
                "amount": amount,
                "currency": "BRL",
            },
        ),
        201,
    )


def _record_spend(
    client: TestClient,
    *,
    campaign_allocation_id: str,
    amount: str,
    ad_allocation_id: str | None = None,
    scope: str | None = None,
    key: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "campaign_allocation_id": campaign_allocation_id,
        "ad_allocation_id": ad_allocation_id,
        "amount": amount,
        "spend_date": "2026-11-15",
        "idempotency_key": key,
    }
    if scope is not None:
        payload["scope"] = scope
    return _ok(
        client.post("/api/v1/advertising/budgets/spend", json=payload),
        201,
    )


def _metric_payload(
    *,
    grain: str,
    entity_id: str,
    revenue: str,
    spend: str = "0.00",
    window: int = 14,
    rule: str = "last_click",
    ad_id: str | None = None,
    shares: tuple[str, str, str] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "workspace_id": WORKSPACE,
        "profile_id": PROFILE,
        "data_source_id": SOURCE,
        "metric_grain": grain,
        "entity_id": entity_id,
        "date": "2026-11-15",
        "impressions": 100000,
        "clicks": 2000,
        "spend": spend,
        "total_attributed_revenue": revenue,
        "currency": "BRL",
        "campaign_id": CAMPAIGN_A,
        "attribution_window_days": window,
        "attribution_rule": rule,
    }
    if ad_id is not None:
        payload["ad_id"] = ad_id
    if shares is not None:
        (
            payload["impressions_earned_share_percent"],
            payload["impressions_lost_to_budget_share_percent"],
            payload["impressions_lost_to_rank_share_percent"],
        ) = shares
    return payload


def test_three_ad_campaign_budget_and_attribution_flow(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http)
    plan = _create_plan(http, pool["id"])
    campaign_a = _allocate_campaign(http, plan["id"], CAMPAIGN_A, "5000.00")
    campaign_b = _allocate_campaign(http, plan["id"], CAMPAIGN_B, "3000.00")

    ad1 = _suballocate_ad(http, campaign_a["id"], "MLB101", "2000.00")
    ad2 = _suballocate_ad(http, campaign_a["id"], "MLB102", "1500.00")
    ad3 = _suballocate_ad(http, campaign_a["id"], "MLB103", "1000.00")

    summary = _ok(
        http.get(
            "/api/v1/advertising/budgets/summary",
            params={"workspace_id": WORKSPACE, "pool_id": pool["id"], "as_of": "2026-11-15"},
        )
    )
    pool_summary = summary["pools"][0]
    assert Decimal(pool_summary["funded_amount"]) == Decimal("10000.00")
    assert Decimal(pool_summary["planned_amount"]) == Decimal("8000.00")
    assert Decimal(pool_summary["allocated_amount"]) == Decimal("8000.00")
    assert Decimal(pool_summary["unplanned_amount"]) == Decimal("2000.00")

    campaign_a_summary = next(
        item for item in pool_summary["campaigns"] if item["campaign_id"] == CAMPAIGN_A
    )
    assert Decimal(campaign_a_summary["suballocated_amount"]) == Decimal("4500.00")
    assert Decimal(campaign_a_summary["unsuballocated_amount"]) == Decimal("500.00")
    assert campaign_a_summary["pacing"]["elapsed_days"] == 15
    assert campaign_a_summary["pacing"]["total_days"] == 30
    assert Decimal(campaign_a_summary["pacing"]["expected_spend_to_date"]) == Decimal("2500.00")
    assert Decimal(campaign_a_summary["pacing"]["pacing_percent"]) == Decimal("0")

    # Gasto efetivo: R$ 100 de campanha não detalhado por anúncio
    # + R$ 1.800 + R$ 1.200 + R$ 900 detalhados por anúncio = R$ 4.000.
    _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        amount="100.00",
        scope="campaign_unallocated",
    )
    _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        ad_allocation_id=ad1["id"],
        amount="1800.00",
    )
    _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        ad_allocation_id=ad2["id"],
        amount="1200.00",
    )
    _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        ad_allocation_id=ad3["id"],
        amount="900.00",
    )

    summary = _ok(
        http.get(
            "/api/v1/advertising/budgets/summary",
            params={"workspace_id": WORKSPACE, "pool_id": pool["id"], "as_of": "2026-11-15"},
        )
    )
    campaign_a_summary = next(
        item for item in summary["pools"][0]["campaigns"] if item["campaign_id"] == CAMPAIGN_A
    )
    assert Decimal(campaign_a_summary["effective_spend"]) == Decimal("4000.00")
    assert Decimal(campaign_a_summary["remaining_balance"]) == Decimal("1000.00")
    assert Decimal(campaign_a_summary["percent_consumed"]) == Decimal("80.00")
    assert Decimal(campaign_a_summary["pacing"]["pacing_percent"]) == Decimal("160.00")
    assert Decimal(campaign_a_summary["pacing"]["projected_spend"]) == Decimal("8000.00")
    assert campaign_a_summary["pacing"]["projected_over_allocation"] is True

    # Fatos nativos da fonte: campanha e três anúncios, mesma janela/regra.
    _ok(
        http.post(
            "/api/v1/advertising/metrics",
            json=_metric_payload(
                grain="campaign",
                entity_id=CAMPAIGN_A,
                spend="4000.00",
                revenue="32000.00",
                shares=("80.00", "15.00", "5.00"),
            ),
        ),
        201,
    )
    for ad_id, spend, revenue in (
        ("MLB101", "1800.00", "15000.00"),
        ("MLB102", "1200.00", "9000.00"),
        ("MLB103", "900.00", "6000.00"),
    ):
        _ok(
            http.post(
                "/api/v1/advertising/metrics",
                json=_metric_payload(
                    grain="ad",
                    entity_id=ad_id,
                    ad_id=ad_id,
                    spend=spend,
                    revenue=revenue,
                ),
            ),
            201,
        )

    campaign_metrics = _ok(
        http.get(
            "/api/v1/advertising/metrics",
            params={
                "profile_id": PROFILE,
                "workspace_id": WORKSPACE,
                "campaign_id": CAMPAIGN_A,
                "grain": "campaign",
            },
        )
    )
    assert campaign_metrics["count"] == 1
    item = campaign_metrics["items"][0]
    assert Decimal(item["spend"]) == Decimal("4000.00")
    assert Decimal(item["attributed_revenue"]) == Decimal("32000.00")
    assert Decimal(item["roas_multiple"]) == Decimal("8")
    assert Decimal(item["acos_percent"]) == Decimal("12.50")
    assert item["attribution_window_days"] == 14
    assert item["halo_attributed_revenue"] is None
    assert Decimal(item["impressions_earned_share_percent"]) == Decimal("80.00")

    ad_metrics = _ok(
        http.get(
            "/api/v1/advertising/metrics",
            params={"workspace_id": WORKSPACE, "profile_id": PROFILE, "campaign_id": CAMPAIGN_A, "grain": "ad"},
        )
    )
    assert ad_metrics["count"] == 3
    assert sum(Decimal(entry["spend"]) for entry in ad_metrics["items"]) == Decimal("3900.00")

    performance = _ok(
        http.get(
            f"/api/v1/advertising/campaigns/{CAMPAIGN_A}/budget-performance",
            params={
                "profile_id": PROFILE,
                "workspace_id": WORKSPACE,
                "grain": "campaign",
                "start_date": "2026-11-01",
                "end_date": "2026-11-30",
                "as_of": "2026-11-15",
                "roas_target": "10",
            },
        )
    )
    assert Decimal(performance["budget"]["effective_spend"]) == Decimal("4000.00")
    assert Decimal(performance["source_metrics"]["attributed_revenue"]) == Decimal("32000.00")
    assert Decimal(performance["source_metrics"]["roas_multiple"]) == Decimal("8")
    assert performance["targets"]["roas_target"] == "10"
    assert Decimal(performance["targets"]["roas_gap"]) == Decimal("-2")
    assert performance["targets"]["roas_target_met"] is False
    assert any("ROAS Objetivo" in warning for warning in performance["warnings"])
    assert performance["reconciliation"]["status"] == "unallocated_campaign_spend_present"
    assert Decimal(performance["reconciliation"]["unallocated_campaign_spend"]) == Decimal("100.00")
    assert Decimal(performance["reconciliation"]["source_variance"]) == Decimal("0")
    assert performance["reconciliation"]["is_reconciled"] is False
    assert any("resíduo" in warning for warning in performance["warnings"])

    # O anúncio informa seu próprio gasto e receita, sem herdar o total da campanha.
    ad_performance = _ok(
        http.get(
            f"/api/v1/advertising/ads/{ad1['id']}/performance",
            params={"workspace_id": WORKSPACE, "profile_id": PROFILE},
        )
    )
    assert ad_performance["listing_id"] == "MLB101"
    assert ad_performance["campaign_id"] == CAMPAIGN_A
    assert Decimal(ad_performance["budget"]["suballocated_amount"]) == Decimal("2000.00")
    assert Decimal(ad_performance["budget"]["effective_spend"]) == Decimal("1800.00")
    assert Decimal(ad_performance["budget"]["remaining_balance"]) == Decimal("200.00")
    assert Decimal(ad_performance["source_metrics"]["attributed_revenue"]) == Decimal("15000.00")
    assert Decimal(ad_performance["source_metrics"]["roas_multiple"]).quantize(
        Decimal("0.01")
    ) == Decimal("8.33")
    assert ad_performance["source_metrics"]["attribution_window_days"] == 14
    assert ad_performance["source_metrics"]["coverage_status"] == "partial_actual"
    assert ad_performance["warnings"] == []

    ad_summary = _ok(
        http.get(
            "/api/v1/advertising/budgets/allocations",
            params={"workspace_id": WORKSPACE, "campaign_allocation_id": campaign_a["id"]},
        )
    )
    assert ad_summary["count"] == 3
    assert campaign_b["id"] != campaign_a["id"]


def test_budget_invariants_and_idempotency(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http, key="pool-key")
    assert _create_pool(http, key="pool-key")["id"] == pool["id"]

    plan = _create_plan(http, pool["id"])
    campaign_a = _allocate_campaign(http, plan["id"], CAMPAIGN_A, "5000.00")
    _allocate_campaign(http, plan["id"], CAMPAIGN_B, "3000.00")

    over = http.post(
        "/api/v1/advertising/budgets/allocations",
        json={
            "allocation_type": "campaign",
            "budget_plan_id": plan["id"],
            "campaign_id": "CAMP_OVER",
            "amount": "100.00",
        },
    )
    assert over.status_code == 409

    over_sub = http.post(
        "/api/v1/advertising/budgets/allocations",
        json={
            "allocation_type": "ad",
            "campaign_allocation_id": campaign_a["id"],
            "listing_id": "MLB101",
            "amount": "6000.00",
        },
    )
    assert over_sub.status_code == 409

    first = _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        amount="1000.00",
        key="spend-key",
    )
    second = _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        amount="1000.00",
        key="spend-key",
    )
    assert first["id"] == second["id"]

    spend_list = _ok(
        http.get(
            "/api/v1/advertising/budgets/spend",
            params={"workspace_id": WORKSPACE, "campaign_allocation_id": campaign_a["id"]},
        )
    )
    assert spend_list["count"] == 1

    ledger = _ok(http.get("/api/v1/advertising/budgets/ledger", params={"workspace_id": WORKSPACE, "pool_id": pool["id"]}))
    assert ledger["append_only"] is True
    assert any(entry["entry_type"] == "pool_funding" for entry in ledger["items"])
    assert any(entry["entry_type"] == "ad_suballocation" for entry in ledger["items"]) is False


def test_transfer_release_and_reconciliation(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http)
    plan = _create_plan(http, pool["id"])
    campaign_a = _allocate_campaign(http, plan["id"], CAMPAIGN_A, "5000.00")
    campaign_b = _allocate_campaign(http, plan["id"], CAMPAIGN_B, "3000.00")

    transfer = _ok(
        http.post(
            f"/api/v1/advertising/budgets/allocations/{campaign_b['id']}/transfer",
            json={"target_campaign_id": CAMPAIGN_A, "amount": "500.00", "idempotency_key": "transfer-once"},
        )
    )
    assert Decimal(transfer["source_allocated_amount"]) == Decimal("2500.00")
    replay = _ok(
        http.post(
            f"/api/v1/advertising/budgets/allocations/{campaign_b['id']}/transfer",
            json={"target_campaign_id": CAMPAIGN_A, "amount": "500.00", "idempotency_key": "transfer-once"},
        )
    )
    assert Decimal(replay["source_allocated_amount"]) == Decimal("2500.00")

    release = _ok(
        http.post(
            f"/api/v1/advertising/budgets/allocations/{campaign_a['id']}/release",
            json={"amount": "400.00", "reason": "Teste de liberação"},
        )
    )
    assert Decimal(release["allocated_amount"]) == Decimal("5100.00")

    too_much = http.post(
        f"/api/v1/advertising/budgets/allocations/{campaign_a['id']}/release",
        json={"amount": "6000.00"},
    )
    assert too_much.status_code == 409

    policy = _ok(http.get("/api/v1/advertising/attribution-policy"))
    products = {item["product"]: item for item in policy["policies"]}
    assert products["product_ads"]["attribution_window_days"] == 14
    assert products["brand_ads"]["attribution_rule"] == "last_click"


def test_transfer_cannot_move_already_spent_budget(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http)
    plan = _create_plan(http, pool["id"])
    campaign_a = _allocate_campaign(http, plan["id"], CAMPAIGN_A, "5000.00")
    _allocate_campaign(http, plan["id"], CAMPAIGN_B, "3000.00")

    _record_spend(
        http,
        campaign_allocation_id=campaign_a["id"],
        amount="4500.00",
        scope="campaign_unallocated",
    )

    blocked = http.post(
        f"/api/v1/advertising/budgets/allocations/{campaign_a['id']}/transfer",
        json={"target_campaign_id": CAMPAIGN_B, "amount": "600.00"},
    )
    assert blocked.status_code == 409
    assert "gasto efetivo" in blocked.json()["detail"]

    allowed = _ok(
        http.post(
            f"/api/v1/advertising/budgets/allocations/{campaign_a['id']}/transfer",
            json={"target_campaign_id": CAMPAIGN_B, "amount": "500.00"},
        )
    )
    assert Decimal(allowed["source_allocated_amount"]) == Decimal("4500.00")


def test_new_plan_supersedes_previous_and_uses_only_its_allocations(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http)
    plan_v1 = _create_plan(http, pool["id"], amount="8000.00", version=1)
    campaign_v1 = _allocate_campaign(http, plan_v1["id"], CAMPAIGN_A, "1000.00")
    _record_spend(
        http,
        campaign_allocation_id=campaign_v1["id"],
        amount="300.00",
        scope="campaign_unallocated",
    )

    _create_plan(http, pool["id"], amount="7000.00", version=2)

    plans = _ok(
        http.get("/api/v1/advertising/budgets/plans", params={"workspace_id": WORKSPACE, "budget_pool_id": pool["id"]})
    )
    statuses = {item["version"]: item["status"] for item in plans["items"]}
    assert statuses == {1: "superseded", 2: "approved"}

    summary = _ok(
        http.get(
            "/api/v1/advertising/budgets/summary",
            params={"workspace_id": WORKSPACE, "pool_id": pool["id"], "as_of": "2026-11-15"},
        )
    )
    pool_summary = summary["pools"][0]
    assert Decimal(pool_summary["planned_amount"]) == Decimal("7000.00")
    assert Decimal(pool_summary["unplanned_amount"]) == Decimal("3000.00")
    assert Decimal(pool_summary["allocated_amount"]) == Decimal("0")
    # Replanejar não apaga o gasto real do plano substituído.
    assert Decimal(pool_summary["effective_spend"]) == Decimal("300.00")
    assert Decimal(pool_summary["current_plan_effective_spend"]) == Decimal("0")
    assert Decimal(pool_summary["remaining_balance"]) == Decimal("9700.00")
    assert pool_summary["campaigns"] == []

    plan_v2 = next(item for item in plans["items"] if item["version"] == 2)
    _allocate_campaign(http, plan_v2["id"], CAMPAIGN_A, "1000.00")

    summary = _ok(
        http.get(
            "/api/v1/advertising/budgets/summary",
            params={"workspace_id": WORKSPACE, "pool_id": pool["id"], "as_of": "2026-11-15"},
        )
    )
    assert Decimal(summary["pools"][0]["allocated_amount"]) == Decimal("1000.00")


def test_plan_must_stay_inside_pool_period(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http)
    response = http.post(
        "/api/v1/advertising/budgets/plans",
        json={
            "budget_pool_id": pool["id"],
            "version": 1,
            "period_start": "2026-10-01",
            "period_end": "2026-11-30",
            "total_allocated": "5000.00",
            "currency": "BRL",
        },
    )
    assert response.status_code == 422


def test_spend_scope_must_match_granularity(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    pool = _create_pool(http)
    plan = _create_plan(http, pool["id"])
    campaign = _allocate_campaign(http, plan["id"], CAMPAIGN_A, "1000.00")
    ad = _suballocate_ad(http, campaign["id"], "MLB101", "500.00")

    without_ad = http.post(
        "/api/v1/advertising/budgets/spend",
        json={
            "campaign_allocation_id": campaign["id"],
            "scope": "ad",
            "amount": "10.00",
            "spend_date": "2026-11-15",
        },
    )
    assert without_ad.status_code == 409

    with_ad_but_wrong_scope = http.post(
        "/api/v1/advertising/budgets/spend",
        json={
            "campaign_allocation_id": campaign["id"],
            "ad_allocation_id": ad["id"],
            "scope": "campaign_unallocated",
            "amount": "10.00",
            "spend_date": "2026-11-15",
        },
    )
    assert with_ad_but_wrong_scope.status_code == 409


def test_attribution_conflicts_are_rejected(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
) -> None:
    http, _budget, _metrics = client

    mismatch = _metric_payload(grain="campaign", entity_id=CAMPAIGN_A, revenue="100.00")
    mismatch["direct_attributed_revenue"] = "60.00"
    mismatch["indirect_attributed_revenue"] = "30.00"
    response = http.post("/api/v1/advertising/metrics", json=mismatch)
    assert response.status_code == 409

    _ok(
        http.post(
            "/api/v1/advertising/metrics",
            json=_metric_payload(grain="campaign", entity_id=CAMPAIGN_A, revenue="100.00"),
        ),
        201,
    )
    duplicate = http.post(
        "/api/v1/advertising/metrics",
        json=_metric_payload(grain="campaign", entity_id=CAMPAIGN_A, revenue="100.00"),
    )
    assert duplicate.status_code == 409

    _ok(
        http.post(
            "/api/v1/advertising/metrics",
            json=_metric_payload(
                grain="campaign", entity_id=CAMPAIGN_A, revenue="50.00", window=7
            ),
        ),
        201,
    )
    mixed = http.get(
        "/api/v1/advertising/metrics",
        params={"workspace_id": WORKSPACE, "profile_id": PROFILE, "campaign_id": CAMPAIGN_A, "grain": "campaign"},
    )
    assert mixed.status_code == 409
    assert "janelas" in mixed.json()["detail"]


def test_ads_metrics_are_isolated_by_workspace(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    http, _budget, _metrics = client
    store = LocalStore(tmp_path / "ads-workspaces.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    other_workspace = "ws_ads_other"
    store.create_workspace(other_workspace, "Outra operação", "local")

    own_fact = _metric_payload(
        grain="campaign", entity_id=CAMPAIGN_A, revenue="100.00", spend="10.00"
    )
    other_fact = {
        **own_fact,
        "workspace_id": other_workspace,
        "total_attributed_revenue": "900.00",
        "spend": "90.00",
    }
    _ok(http.post("/api/v1/advertising/metrics", json=own_fact), 201)
    _ok(http.post("/api/v1/advertising/metrics", json=other_fact), 201)

    own_result = _ok(
        http.get(
            "/api/v1/advertising/metrics",
            params={
                "workspace_id": WORKSPACE,
                "profile_id": PROFILE,
                "campaign_id": CAMPAIGN_A,
                "grain": "campaign",
            },
        )
    )
    other_result = _ok(
        http.get(
            "/api/v1/advertising/metrics",
            params={
                "workspace_id": other_workspace,
                "profile_id": PROFILE,
                "campaign_id": CAMPAIGN_A,
                "grain": "campaign",
            },
        )
    )
    assert Decimal(own_result["items"][0]["spend"]) == Decimal("10.00")
    assert Decimal(own_result["items"][0]["attributed_revenue"]) == Decimal("100.00")
    assert Decimal(other_result["items"][0]["spend"]) == Decimal("90.00")
    assert Decimal(other_result["items"][0]["attributed_revenue"]) == Decimal("900.00")


def test_ads_metrics_route_uses_persistent_app_service(
    client: tuple[TestClient, BudgetManagementService, AdsMetricsService],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    http, _budget, _metrics = client
    database = tmp_path / "ads-persistent-route.db"
    store = LocalStore(database)
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(
        app.state, "ads_metrics_service", AdsMetricsService(store=store), raising=False
    )
    app.dependency_overrides.pop(get_ads_metrics_service, None)

    payload = _metric_payload(
        grain="campaign", entity_id=CAMPAIGN_A, revenue="100.00", spend="10.00"
    )
    _ok(http.post("/api/v1/advertising/metrics", json=payload), 201)

    restarted_store = LocalStore(database)
    restarted_store.initialize()
    restarted_service = AdsMetricsService(store=restarted_store)
    facts = restarted_service.list_daily(
        workspace_id=WORKSPACE,
        profile_id=PROFILE,
        campaign_id=CAMPAIGN_A,
        grain="campaign",
    )
    assert len(facts) == 1
    assert facts[0].spend == Decimal("10.00")
    assert facts[0].total_attributed_revenue == Decimal("100.00")
