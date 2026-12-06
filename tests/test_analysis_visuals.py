"""Testes dos visuais analíticos e do perfil de dataset.

Os visuais são calculados no servidor a partir dos mesmos fatos e filtros da
execução. Estes testes fixam as regras que não podem regredir:

- ponte de resultado só é publicada quando reconcilia;
- funil exige contagens do mesmo processo;
- tendência exige mais de um período declarado;
- perfil não transforma ausência em zero;
- todo valor monetário continua string decimal, nunca float.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from decimal import Decimal

from backend.app.analytics.analysis_engine import run_analysis
from backend.app.analytics.visuals import build_visuals
from backend.app.domain.analysis import ListingType, OperationalAnalysis


def make_item(
    *,
    item_id: str,
    sku: str,
    net_revenue: str,
    spend: str,
    ads_revenue: str,
    before: str,
    after: str,
    units: int = 10,
    cogs: str = "100.00",
    impressions: int = 0,
    clicks: int = 0,
    ads_units: int = 0,
    period_start: date | None = date(2026, 11, 1),
    period_end: date | None = date(2026, 11, 30),
) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=item_id,
        workspace_id="ws_visual",
        profile_id="profile_visual",
        title=f"Produto {sku}",
        analysis_type="diagnostic",
        campaign_id=f"CAMP-{sku}",
        campaign_name=f"Campanha {sku}",
        ad_id=f"AD-{sku}",
        ad_title=f"Anúncio {sku}",
        sku=sku,
        currency_code="BRL",
        data_origin="manual_entry",
        listing_type=ListingType.PREMIUM,
        sale_price=Decimal("100.00"),
        organic_units=units,
        organic_revenue=Decimal(net_revenue),
        ads_units=ads_units,
        current_spend=Decimal(spend),
        current_revenue=Decimal(ads_revenue),
        ads_impressions=impressions,
        ads_clicks=clicks,
        total_gross_revenue=Decimal(net_revenue),
        total_net_revenue=Decimal(net_revenue),
        total_units_sold=units,
        total_cogs=Decimal(cogs),
        contribution_before_ads=Decimal(before),
        contribution_after_ads=Decimal(after),
        period_start=period_start,
        period_end=period_end,
    )


def items() -> list[OperationalAnalysis]:
    return [
        make_item(
            item_id="an-1",
            sku="SKU-1",
            net_revenue="1900.00",
            spend="100.00",
            ads_revenue="1000.00",
            before="1246.00",
            after="1146.00",
            units=20,
            cogs="654.00",
            impressions=10_000,
            clicks=500,
            ads_units=20,
        ),
        make_item(
            item_id="an-2",
            sku="SKU-2",
            net_revenue="1000.00",
            spend="200.00",
            ads_revenue="500.00",
            before="600.00",
            after="400.00",
            units=10,
            cogs="400.00",
            impressions=5_000,
            clicks=100,
            ads_units=10,
        ),
    ]


def by_id(visuals: list[dict], visual_id: str) -> dict:
    return next(visual for visual in visuals if visual["visual_id"] == visual_id)


def test_run_includes_visuals_and_profile() -> None:
    run = run_analysis(items(), template_id="sku_profitability_review", grain="sku")

    assert run["visuals"]
    assert run["profile"]["entity_count"] == 2
    assert {visual["visual_id"] for visual in run["visuals"]} >= {
        "profit_bridge",
        "ranking",
        "pareto",
        "distribution",
        "relationship",
        "ads_funnel",
    }
    # JSON serializável e sem float em dinheiro.
    for visual in run["visuals"]:
        for row in visual["data"]:
            if visual["unit"] == "currency":
                for key in ("value", "start", "end", "delta"):
                    if key in row and row[key] is not None:
                        assert isinstance(row[key], str)
            elif visual["unit"] == "count":
                if "value" in row:
                    assert isinstance(row["value"], int)
    assert all(metric["status"] == "ok" for metric in run["profile"]["metrics"])


def test_bridge_reconciles_with_contribution() -> None:
    visuals, warnings = build_visuals(
        items(),
        [
            {"entity_id": "SKU-1", "contribution_after_ads": "1146.00"},
            {"entity_id": "SKU-2", "contribution_after_ads": "400.00"},
        ],
        template_id="seller_economics_overview",
        analysis_type="descriptive",
        grain="sku",
    )
    bridge = by_id(visuals, "profit_bridge")

    assert bridge["status"] == "ok"
    assert bridge["kind"] == "waterfall"
    assert bridge["data"][0]["label"] == "Receita líquida"
    assert bridge["data"][-1]["label"] == "Contribuição após Ads"
    assert bridge["data"][-1]["end"] == "1546.00"
    assert bridge["summary"]["contribution_after_ads"] == "1546.00"
    assert warnings == []


def test_bridge_is_unavailable_when_it_does_not_reconcile() -> None:
    broken = [
        replace(items()[0], contribution_after_ads=Decimal("999.00")),
        items()[1],
    ]
    visuals, _ = build_visuals(
        broken,
        [],
        template_id="seller_economics_overview",
        analysis_type="descriptive",
        grain="sku",
    )
    bridge = by_id(visuals, "profit_bridge")

    assert bridge["status"] == "unavailable"
    assert "não reconcilia" in bridge["reason"]
    assert bridge["data"] == []


def test_funnel_uses_counts_of_the_same_process() -> None:
    visuals, _ = build_visuals(
        items(),
        [],
        template_id="ads_efficiency_review",
        analysis_type="descriptive",
        grain="sku",
    )
    funnel = by_id(visuals, "ads_funnel")

    assert funnel["status"] == "ok"
    assert [stage["value"] for stage in funnel["data"]] == [15_000, 600, 30]
    assert funnel["summary"]["ctr_percent"] == "4.00"
    assert funnel["summary"]["conversion_percent"] == "5.00"


def test_funnel_is_unavailable_without_impressions() -> None:
    without_impressions = [replace(item, ads_impressions=0) for item in items()]
    visuals, _ = build_visuals(
        without_impressions,
        [],
        template_id="ads_efficiency_review",
        analysis_type="descriptive",
        grain="sku",
    )
    funnel = by_id(visuals, "ads_funnel")

    assert funnel["status"] == "unavailable"
    assert "Impressões e cliques" in funnel["reason"]


def test_trend_requires_more_than_one_declared_period() -> None:
    visuals, _ = build_visuals(
        items(),
        [],
        template_id="sku_profitability_review",
        analysis_type="descriptive",
        grain="sku",
    )
    assert by_id(visuals, "trend")["status"] == "unavailable"

    previous = [
        replace(item, period_start=date(2026, 10, 1), period_end=date(2026, 10, 31))
        for item in items()
    ]
    visuals, _ = build_visuals(
        previous + items(),
        [],
        template_id="sku_profitability_review",
        analysis_type="descriptive",
        grain="sku",
    )
    trend = by_id(visuals, "trend")

    assert trend["status"] == "ok"
    assert [row["label"] for row in trend["data"]] == ["2026-10", "2026-11"]
    assert trend["summary"]["periods"] == 2


def test_profile_marks_missing_instead_of_zero() -> None:
    rows = [
        {"entity_id": "SKU-1", "contribution_after_ads": "10.00"},
        {"entity_id": "SKU-2", "contribution_after_ads": None},
    ]
    run = run_analysis(items(), template_id="seller_economics_overview", grain="sku")
    # Usa o perfil real da execução para garantir o formato.
    assert run["profile"]["metrics"][0]["missing"] == 0

    from backend.app.analytics.visuals import build_profile

    profile = build_profile(rows, grain="sku")
    metric = next(item for item in profile["metrics"] if item["metric_id"] == "contribution_after_ads")

    assert metric["status"] == "ok"
    assert metric["count"] == 1
    assert metric["missing"] == 1
    assert metric["median"] == "10.00"


def test_no_visuals_for_predictive_run() -> None:
    run = run_analysis(items(), template_id="sku_demand_forecast", grain="sku")
    assert run["visuals"] == []
