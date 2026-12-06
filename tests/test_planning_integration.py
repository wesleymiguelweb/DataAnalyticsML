"""Testes da integração entre planejamento e motores analíticos."""

from datetime import date
from decimal import Decimal

from backend.app.analytics.analysis_engine import run_analysis
from backend.app.analytics.deviation_analysis import build_deviation_report
from backend.app.analytics.planning_context import load_planning
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.domain.analysis import ListingType, OperationalAnalysis
from backend.app.planning.service import (
    PlanningValidationError,
    approve_manual_entry,
    create_guardrail,
    create_manual_entry,
    create_target,
)


def item() -> OperationalAnalysis:
    return OperationalAnalysis(
        id="an-1",
        workspace_id="ws",
        profile_id="p",
        title="Anúncio",
        analysis_type="diagnostic",
        campaign_id="CAMP",
        campaign_name="Campanha",
        ad_id="AD",
        ad_title="Anúncio",
        sku="SKU-1",
        listing_type=ListingType.PREMIUM,
        sale_price=Decimal("100.00"),
        cogs=Decimal("50.00"),
        organic_units=10,
        organic_revenue=Decimal("1000.00"),
        ads_units=10,
        current_spend=Decimal("100.00"),
        current_revenue=Decimal("1000.00"),
        period_start=date(2026, 11, 1),
        period_end=date(2026, 11, 30),
    )


def planning(tmp_path):
    store = LocalStore(tmp_path / "integration.db")
    store.initialize()
    create_target(
        store, workspace_id="ws", profile_id="p", metric_id="net_sales", grain="account",
        period_start=date(2026, 11, 1), period_end=date(2026, 11, 30),
        target_value="1000.00", entity_id=None, created_by="local",
    )
    create_guardrail(
        store, workspace_id="ws", profile_id="p",
        metric_id="contribution_margin_after_ads", grain="account",
        min_value="10.00", max_value=None, effective_from=date(2026, 11, 1),
        entity_id=None, created_by="local",
    )
    entry = create_manual_entry(
        store, workspace_id="ws", profile_id="p", entity_type="sku", entity_id="SKU-1",
        field_code="sku_unit_cost", value="20.00", currency_code="BRL",
        valid_from=date(2026, 11, 1), justification="Custo corrigido no ERP",
        entry_kind="supplement", created_by="local", supersedes=None,
    )
    approve_manual_entry(store, entry["entry_id"], "admin")
    return store


def test_manual_field_rejects_entity_type_outside_catalog(tmp_path) -> None:
    store = LocalStore(tmp_path / "invalid-entity.db")
    store.initialize()
    try:
        create_manual_entry(
            store, workspace_id="ws", profile_id="p", entity_type="sku", entity_id="SKU-1",
            field_code="total_profile_sales", value="1000.00", currency_code="BRL",
            valid_from=date(2026, 11, 1), justification="Receita da conta",
            entry_kind="supplement", created_by="local", supersedes=None,
        )
    except PlanningValidationError as error:
        assert "não é permitida" in str(error)
    else:
        raise AssertionError("O campo de receita total não deveria aceitar entidade SKU.")


def test_approved_manual_cost_changes_analysis_and_target(tmp_path) -> None:
    store = planning(tmp_path)
    context = load_planning(store, workspace_id="ws", profile_id="p")

    run = run_analysis([item()], template_id="seller_economics_overview", planning=context)

    assert run["planning"]["manual_entries_applied"] == ["SKU-1:cogs"]
    assert run["planning"]["targets"][0]["status"] == "achieved"
    assert run["planning"]["guardrails"][0]["status"] in {"within", "violated"}
    assert run["quality"]["origin"] == ["manual_entry"]

    # 1000 receita, cogs 200 em vez de 500 => contribuição maior.
    assert Decimal(run["metrics"][2]["value"]) > Decimal("1000.00")


def test_deviation_report_uses_planning_context(tmp_path) -> None:
    store = planning(tmp_path)
    context = load_planning(store, workspace_id="ws", profile_id="p")
    report = build_deviation_report(
        [item()], dimension="sku", profile=CompanyProfile(), planning=context
    )
    assert report["targets"][0]["metric_id"] == "net_sales"
    assert report["guardrails"][0]["metric_id"] == "contribution_margin_after_ads"
    assert report["manual_entries_applied"] == ["SKU-1:cogs"]
