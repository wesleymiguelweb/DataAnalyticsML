"""Testes da visão gerencial por SKU.

A agregação precisa somar fatos declarados sem copiar totais de campanha para
anúncios, calcular razões entre somas e preservar lacunas de período/SKU.
"""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.diagnostic_service import AnalysisRepository
from backend.app.analytics.sku_portfolio import build_portfolio, build_sku_detail
from backend.app.domain.analysis import ListingType, OperationalAnalysis
from backend.app.main import app


def make_analysis(
    *,
    analysis_id: str,
    sku: str | None,
    ad_id: str | None,
    campaign_name: str,
    cogs: str,
    organic_units: int,
    organic_revenue: str,
    ads_units: int,
    spend: str,
    ads_revenue: str,
    title: str = "Produto",
    data_origin: str = "manual_entry",
    currency: str = "BRL",
) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=analysis_id,
        workspace_id="ws_principal",
        profile_id="profile_test",
        title=title,
        analysis_type="diagnostic",
        campaign_id="CAMP_TEST",
        campaign_name=campaign_name,
        ad_id=ad_id,
        ad_title=f"Anúncio {title}",
        sku=sku,
        currency_code=currency,
        data_origin=data_origin,
        listing_type=ListingType.PREMIUM,
        sale_price=Decimal("100.00"),
        fixed_fee_per_unit=Decimal("0.00"),
        platform_fee_percent=Decimal("16.0"),
        cogs=Decimal(cogs),
        packaging_cost=Decimal("2.00"),
        seller_shipping=Decimal("0.00"),
        tax_rate_percent=Decimal("6.0"),
        organic_units=organic_units,
        organic_revenue=Decimal(organic_revenue),
        ads_units=ads_units,
        current_spend=Decimal(spend),
        current_revenue=Decimal(ads_revenue),
        target_acos_percent=Decimal("15.0"),
        lost_impression_share_budget=Decimal("10.0"),
        lost_impression_share_rank=Decimal("5.0"),
    )


@pytest.fixture
def repository() -> AnalysisRepository:
    return AnalysisRepository()


def seed_multi_ad(repository: AnalysisRepository) -> None:
    repository.create(
        make_analysis(
            analysis_id="an-a",
            sku="SKU-1",
            ad_id="AD-1",
            campaign_name="Campanha A",
            cogs="30.00",
            organic_units=10,
            organic_revenue="1000.00",
            ads_units=10,
            spend="100.00",
            ads_revenue="1000.00",
            title="Produto rentável",
            data_origin="demo_seed",
        )
    )
    repository.create(
        make_analysis(
            analysis_id="an-b",
            sku="SKU-1",
            ad_id="AD-2",
            campaign_name="Campanha B",
            cogs="60.00",
            organic_units=5,
            organic_revenue="500.00",
            ads_units=5,
            spend="400.00",
            ads_revenue="500.00",
            title="Produto dreno",
            data_origin="demo_seed",
        )
    )


def test_portfolio_sums_facts_and_uses_ratio_of_sums(repository: AnalysisRepository) -> None:
    seed_multi_ad(repository)
    payload = build_portfolio(repository.get_all())
    item = payload["items"][0]

    assert item["sku"] == "SKU-1"
    assert item["ad_count"] == 2
    assert item["net_revenue"] == "3000.00"
    assert item["contribution_before_ads"] == "1080.00"
    assert item["contribution_after_ads"] == "580.00"
    assert item["ads_spend"] == "500.00"
    assert item["ads_revenue"] == "1500.00"
    # 580 / 3000 = 19.33%; a média das margens seria 8.5%.
    assert item["contribution_margin_percent"] == "19.33"
    # 500 / 1500 = 33.33%; a média dos ACOS seria 45%.
    assert item["acos_percent"] == "33.33"
    assert item["break_even_spend"] == "1080.00"
    assert item["spend_above_break_even"] == "0.00"
    assert item["signal"] == "profitable"
    assert item["health_counts"] == {"champion": 1, "drain": 1}
    assert item["data_origins"] == ["demo_seed"]


def test_portfolio_reports_unassigned_and_quality(repository: AnalysisRepository) -> None:
    seed_multi_ad(repository)
    repository.create(
        make_analysis(
            analysis_id="an-no-sku",
            sku=None,
            ad_id="AD-3",
            campaign_name="Campanha C",
            cogs="10.00",
            organic_units=1,
            organic_revenue="100.00",
            ads_units=0,
            spend="0.00",
            ads_revenue="0.00",
        )
    )

    payload = build_portfolio(repository.get_all())

    assert payload["count"] == 1
    assert payload["unassigned"]["record_count"] == 1
    assert payload["unassigned"]["net_revenue"] == "100.00"
    assert payload["quality"]["records_without_sku"] == 1
    assert "1 análise(s) sem SKU" in payload["quality"]["notes"][-1]


def test_portfolio_search_filter_and_sort(repository: AnalysisRepository) -> None:
    seed_multi_ad(repository)
    repository.create(
        make_analysis(
            analysis_id="an-c",
            sku="SKU-2",
            ad_id="AD-9",
            campaign_name="Campanha Cauda",
            cogs="40.00",
            organic_units=1,
            organic_revenue="100.00",
            ads_units=2,
            spend="300.00",
            ads_revenue="200.00",
            title="Produto em déficit",
        )
    )

    searched = build_portfolio(repository.get_all(), search="déficit")
    assert searched["count"] == 1
    assert searched["items"][0]["sku"] == "SKU-2"

    deficits = build_portfolio(repository.get_all(), signal="post_ads_deficit")
    assert deficits["count"] == 1
    assert deficits["items"][0]["sku"] == "SKU-2"
    assert deficits["items"][0]["spend_above_break_even"] == "192.00"

    ranked = build_portfolio(repository.get_all(), sort="contribution", order="asc")
    assert [item["sku"] for item in ranked["items"]] == ["SKU-2", "SKU-1"]

    paged = build_portfolio(repository.get_all(), sort="sku", order="asc", page=2, page_size=1)
    assert paged["count"] == 2
    assert paged["items"][0]["sku"] == "SKU-2"
    assert paged["total_pages"] == 2


def test_portfolio_abc_curve_uses_accumulated_share(repository: AnalysisRepository) -> None:
    seed_multi_ad(repository)
    repository.create(
        make_analysis(
            analysis_id="an-c",
            sku="SKU-2",
            ad_id="AD-9",
            campaign_name="Campanha Cauda",
            cogs="40.00",
            organic_units=1,
            organic_revenue="100.00",
            ads_units=2,
            spend="300.00",
            ads_revenue="200.00",
            title="Produto em déficit",
        )
    )

    payload = build_portfolio(repository.get_all())
    abc = payload["abc"]

    # SKU-1 = 3000 de 3300 (90,91%); SKU-2 começa acima de 80% e fica em B.
    assert abc["revenue"]["A"]["sku_count"] == 1
    assert abc["revenue"]["A"]["revenue"] == "3000.00"
    assert abc["revenue"]["A"]["share_percent"] == "90.91"
    assert abc["revenue"]["B"]["sku_count"] == 1
    assert abc["revenue"]["B"]["revenue"] == "300.00"
    assert abc["revenue"]["B"]["share_percent"] == "9.09"
    assert abc["revenue"]["C"]["sku_count"] == 0

    sku_2 = next(item for item in payload["items"] if item["sku"] == "SKU-2")
    assert sku_2["abc_revenue_class"] == "B"
    assert sku_2["abc_revenue_cumulative_percent"] == "100.00"
    assert sku_2["abc_units_class"] == "B"

    assert "lucro" in abc["note"]
    assert "80%" in abc["method"]


def test_portfolio_abc_keeps_non_positive_revenue_outside(repository: AnalysisRepository) -> None:
    seed_multi_ad(repository)
    repository.create(
        make_analysis(
            analysis_id="an-zero",
            sku="SKU-0",
            ad_id="AD-0",
            campaign_name="Campanha Sem Receita",
            cogs="10.00",
            organic_units=0,
            organic_revenue="0.00",
            ads_units=0,
            spend="0.00",
            ads_revenue="0.00",
            title="Produto sem receita",
        )
    )

    payload = build_portfolio(repository.get_all())
    abc = payload["abc"]
    item = next(item for item in payload["items"] if item["sku"] == "SKU-0")

    assert abc["revenue"]["outside"]["sku_count"] == 1
    assert abc["revenue"]["outside"]["revenue"] == "0.00"
    assert abc["revenue"]["outside"]["share_percent"] == "0.00"
    assert item["abc_revenue_class"] is None
    assert item["abc_units_class"] is None
    assert "fora das classes" in abc["note"]


def test_sku_detail_has_cost_bridge_and_own_ad_facts(repository: AnalysisRepository) -> None:
    seed_multi_ad(repository)
    detail = build_sku_detail(repository.get_all(), "SKU-1")

    assert detail is not None
    assert detail["identity"]["ad_count"] == 2
    assert len(detail["ads"]) == 2
    assert detail["cost_bridge"]["reconciles"] is True
    assert detail["cost_bridge"]["difference"] == "0.00"

    by_ad = {row["ad_id"]: row for row in detail["ads"]}
    assert by_ad["AD-1"]["ads_spend"] == "100.00"
    assert by_ad["AD-1"]["ads_revenue"] == "1000.00"
    assert by_ad["AD-2"]["ads_spend"] == "400.00"
    assert by_ad["AD-2"]["ads_revenue"] == "500.00"
    assert by_ad["AD-2"]["acos_percent"] == "80.00"
    assert by_ad["AD-2"]["break_even_acos_percent"] == "16.00"
    assert by_ad["AD-2"]["health_cluster"] == "drain"
    assert by_ad["AD-1"]["lost_impression_share_budget"] == "10.00"
    assert by_ad["AD-1"]["lost_impression_share_rank"] == "5.00"

    codes = {highlight["code"] for highlight in detail["decision"]["highlights"]}
    assert "media_within_capacity" in codes
    assert "ads_dependence" in codes
    assert "drain_ads" in codes
    assert "period_not_declared" in codes


def test_sku_detail_identifies_pre_ads_deficit(repository: AnalysisRepository) -> None:
    repository.create(
        make_analysis(
            analysis_id="an-loss",
            sku="SKU-LOSS",
            ad_id="AD-LOSS",
            campaign_name="Campanha Loss",
            cogs="95.00",
            organic_units=1,
            organic_revenue="100.00",
            ads_units=1,
            spend="50.00",
            ads_revenue="100.00",
        )
    )

    detail = build_sku_detail(repository.get_all(), "SKU-LOSS")
    assert detail is not None
    assert detail["metrics"]["signal"] == "pre_ads_deficit"
    assert detail["metrics"]["pre_ads_deficit"] == "38.00"
    assert detail["metrics"]["break_even_spend"] == "0.00"
    assert detail["metrics"]["spend_above_break_even"] == "50.00"
    codes = {highlight["code"] for highlight in detail["decision"]["highlights"]}
    assert "pre_ads_deficit" in codes
    observations = " ".join(
        highlight["observation"] for highlight in detail["decision"]["highlights"]
    )
    assert "R$ -" not in observations
    assert "-R$" in observations


def test_api_serializes_decimal_strings_and_returns_404(monkeypatch: pytest.MonkeyPatch) -> None:
    repository = AnalysisRepository()
    seed_multi_ad(repository)
    monkeypatch.setattr(app.state, "analysis_repo", repository, raising=False)
    client = TestClient(app)

    response = client.get("/api/v1/skus/portfolio")
    assert response.status_code == 200
    payload = response.json()
    assert payload["items"][0]["net_revenue"] == "3000.00"
    assert isinstance(payload["items"][0]["net_revenue"], str)
    assert payload["context"]["coverage_status"] == "partial_actual"

    detail = client.get("/api/v1/skus/SKU-1")
    assert detail.status_code == 200
    assert detail.json()["cost_bridge"]["reconciles"] is True

    missing = client.get("/api/v1/skus/SKU-INEXISTENTE")
    assert missing.status_code == 404


def test_mixed_currencies_are_not_summed(monkeypatch: pytest.MonkeyPatch) -> None:
    repository = AnalysisRepository()
    seed_multi_ad(repository)
    repository.create(
        make_analysis(
            analysis_id="an-usd",
            sku="SKU-USD",
            ad_id="AD-USD",
            campaign_name="Campanha USD",
            cogs="10.00",
            organic_units=1,
            organic_revenue="100.00",
            ads_units=0,
            spend="0.00",
            ads_revenue="0.00",
            currency="USD",
        )
    )
    monkeypatch.setattr(app.state, "analysis_repo", repository, raising=False)
    client = TestClient(app)

    blocked = client.get("/api/v1/skus/portfolio")
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["currencies"] == ["BRL", "USD"]

    filtered = client.get("/api/v1/skus/portfolio", params={"currency": "BRL"})
    assert filtered.status_code == 200
    payload = filtered.json()
    assert payload["context"]["currency_code"] == "BRL"
    assert {item["sku"] for item in payload["items"]} == {"SKU-1"}
    assert payload["context"]["currency_codes"] == ["BRL"]

    empty = client.get("/api/v1/skus/portfolio", params={"currency": "EUR"})
    assert empty.status_code == 200
    assert empty.json()["items"] == []
    assert empty.json()["count"] == 0

    wrong_currency = client.get("/api/v1/skus/SKU-1", params={"currency": "USD"})
    assert wrong_currency.status_code == 404

    usd_detail = client.get("/api/v1/skus/SKU-USD", params={"currency": "USD"})
    assert usd_detail.status_code == 200
    assert usd_detail.json()["context"]["currency_code"] == "USD"
