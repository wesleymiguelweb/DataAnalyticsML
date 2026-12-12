"""Testes do motor unificado de analyses e da API de execução."""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.analysis_engine import UnknownTemplateError, run_analysis
from backend.app.domain.analysis import ListingType, OperationalAnalysis
from backend.app.main import app


def make_analysis(
    *,
    analysis_id: str,
    sku: str,
    net_revenue: str,
    spend: str,
    ads_revenue: str,
    before: str,
    after: str,
    units: int,
    currency: str = "BRL",
) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=analysis_id,
        workspace_id="ws_test",
        profile_id="profile_test",
        title=f"Produto {sku}",
        analysis_type="diagnostic",
        campaign_id=f"CAMP-{sku}",
        campaign_name=f"Campanha {sku}",
        ad_id=f"AD-{sku}",
        ad_title=f"Anúncio {sku}",
        sku=sku,
        currency_code=currency,
        data_origin="manual_entry",
        listing_type=ListingType.PREMIUM,
        sale_price=Decimal("100.00"),
        organic_units=units,
        organic_revenue=Decimal(net_revenue),
        ads_units=units,
        current_spend=Decimal(spend),
        current_revenue=Decimal(ads_revenue),
        total_gross_revenue=Decimal(net_revenue),
        total_net_revenue=Decimal(net_revenue),
        total_units_sold=units,
        total_cogs=Decimal("100.00"),
        contribution_before_ads=Decimal(before),
        contribution_after_ads=Decimal(after),
        contribution_margin_percent=Decimal("20.00"),
        current_acos_percent=Decimal("10.00"),
        tacos_percent=Decimal("5.00"),
        current_roas_multiple=Decimal("10.00"),
        ads_revenue_share_percent=Decimal("50.00"),
        period_start=date(2026, 11, 1),
        period_end=date(2026, 11, 30),
    )


def seed() -> list[OperationalAnalysis]:
    return [
        make_analysis(
            analysis_id="an-1",
            sku="SKU-1",
            net_revenue="1900.00",
            spend="100.00",
            ads_revenue="1000.00",
            before="1246.00",
            after="1146.00",
            units=20,
        ),
        make_analysis(
            analysis_id="an-2",
            sku="SKU-2",
            net_revenue="1000.00",
            spend="200.00",
            ads_revenue="500.00",
            before="600.00",
            after="400.00",
            units=10,
        ),
    ]


def test_descriptive_uses_ratio_of_sums() -> None:
    run = run_analysis(seed(), template_id="seller_economics_overview", grain="sku")
    values = {metric["metric_id"]: metric["value"] for metric in run["metrics"]}

    assert run["analysis_type"] == "descriptive"
    assert values["net_sales"] == "2900.00"
    assert values["units_sold"] == "30"
    assert values["contribution_before_ads"] == "1846.00"
    assert values["contribution_after_ads"] == "1546.00"
    assert values["tacos"] == "10.34"
    assert [row["entity_id"] for row in run["rows"]] == ["SKU-1", "SKU-2"]
    assert run["coverage"]["records_analyzed"] == 2
    assert run["status"] == "ok"

    ads = run_analysis(seed(), template_id="ads_efficiency_review")
    ads_values = {metric["metric_id"]: metric["value"] for metric in ads["metrics"]}
    # 300 / 1500 = 20%; média dos ACOS seria 30%.
    assert ads_values["acos"] == "20.00"
    assert ads_values["attributed_ads_revenue"] == "1500.00"
    assert ads_values["roas"] == "5.00"


def test_fingerprint_is_deterministic_for_same_inputs() -> None:
    items = seed()
    first = run_analysis(items, template_id="sku_profitability_review")
    second = run_analysis(items, template_id="sku_profitability_review")

    assert first["query_fingerprint"] == second["query_fingerprint"]
    assert first["analysis_id"] == second["analysis_id"]
    assert first["calculated_at"] is not None


def test_exploratory_and_diagnostic_are_not_causal() -> None:
    exploratory = run_analysis(seed(), template_id="sku_margin_turnover_exploration")
    diagnostic = run_analysis(seed(), template_id="profit_change_diagnosis")

    assert exploratory["analysis_type"] == "exploratory"
    assert "não é causalidade" in " ".join(exploratory["warnings"]).lower()
    assert diagnostic["analysis_type"] == "diagnostic"
    assert "sem desenho causal" in " ".join(diagnostic["warnings"]).lower()
    assert diagnostic["result"]["bridge"]


def test_predictive_reports_insufficient_history() -> None:
    run = run_analysis(seed(), template_id="sku_demand_forecast")

    assert run["analysis_type"] == "predictive"
    assert run["result"]["status"] == "insufficient_history"
    assert run["result"]["forecast"] is None


def test_unknown_template_and_mixed_currency() -> None:
    with pytest.raises(UnknownTemplateError):
        run_analysis(seed(), template_id="template_inexistente")

    items = seed() + [
        make_analysis(
            analysis_id="an-usd",
            sku="SKU-USD",
            net_revenue="100.00",
            spend="0.00",
            ads_revenue="0.00",
            before="40.00",
            after="40.00",
            units=1,
            currency="USD",
        )
    ]
    with pytest.raises(Exception) as exc:
        run_analysis(items, template_id="seller_economics_overview")
    assert "moeda" in str(exc.value).lower()

    filtered = run_analysis(items, template_id="seller_economics_overview", currency="BRL")
    assert filtered["coverage"]["records_analyzed"] == 2


@pytest.fixture
def isolated_app_state():
    """Troca repositório e banco só durante o teste.

    ``monkeypatch.setattr`` sobre ``app.state`` (Starlette ``State``) apaga o atributo ao desfazer
    em vez de restaurá-lo; o teste seguinte ficava sem banco e ``/health`` respondia 503.
    """
    saved = {name: getattr(app.state, name) for name in ("analysis_repo", "local_store")}
    app.state.analysis_repo = SimpleNamespace(get_all=lambda **_: seed())
    app.state.local_store = None
    try:
        yield
    finally:
        for name, value in saved.items():
            setattr(app.state, name, value)


@pytest.mark.usefixtures("isolated_app_state")
def test_api_templates_run_and_get() -> None:
    client = TestClient(app)

    templates = client.get("/api/v1/analytics/templates")
    assert templates.status_code == 200
    assert len(templates.json()["items"]) >= 9
    assert len(templates.json()["routine_questions"]) == 5

    response = client.post(
        "/api/v1/analytics/run",
        json={"template_id": "seller_economics_overview", "grain": "sku", "sku": "SKU-1"},
    )
    assert response.status_code == 201
    payload = response.json()
    assert payload["coverage"]["records_analyzed"] == 1
    assert payload["rows"][0]["entity_id"] == "SKU-1"
    assert payload["visuals"][0]["visual_id"] == "profit_bridge"
    assert payload["profile"]["entity_count"] == 1

    saved = client.get(f"/api/v1/analytics/runs/{payload['analysis_id']}")
    assert saved.status_code == 200
    assert saved.json()["query_fingerprint"] == payload["query_fingerprint"]

    bad = client.post("/api/v1/analytics/run", json={"template_id": "nao_existe"})
    assert bad.status_code == 422
    assert "allowed" in bad.json()["detail"]

    missing = client.get("/api/v1/analytics/runs/inexistente")
    assert missing.status_code == 404


def test_health_does_not_expose_business_data() -> None:
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200
    # Só o estado do processo e do banco: nenhum número de negócio, caminho ou credencial.
    assert set(response.json()) == {"status", "database", "version"}
    assert response.json()["database"] == "ok"
