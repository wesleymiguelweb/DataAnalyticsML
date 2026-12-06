"""Testes da análise 80/20 self-service.

A rota aceita apenas dimensão e métrica allowlisted. Os testes fixam:

- ranking e participação calculados no servidor;
- total de métrica de razão por razão de somas;
- comparação com o período anterior e acumulado do ano;
- fato de período maior que o recorte não é rateado;
- endpoint rejeita dimensão/métrica fora da lista.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.analysis_engine import (
    UnknownDimensionError,
    UnknownMetricError,
    run_quick_analysis,
)
from backend.app.domain.analysis import ListingType, OperationalAnalysis
from backend.app.main import app


def make_item(
    *,
    item_id: str,
    sku: str,
    net_revenue: str,
    spend: str,
    ads_revenue: str,
    before: str,
    after: str,
    period_start: date,
    period_end: date,
) -> OperationalAnalysis:
    return OperationalAnalysis(
        id=item_id,
        workspace_id="ws_quick",
        profile_id="profile_quick",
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
        organic_units=10,
        organic_revenue=Decimal(net_revenue),
        current_spend=Decimal(spend),
        current_revenue=Decimal(ads_revenue),
        total_gross_revenue=Decimal(net_revenue),
        total_net_revenue=Decimal(net_revenue),
        total_units_sold=10,
        total_cogs=Decimal(net_revenue) - Decimal(before),
        contribution_before_ads=Decimal(before),
        contribution_after_ads=Decimal(after),
        period_start=period_start,
        period_end=period_end,
    )


def november() -> list[OperationalAnalysis]:
    return [
        make_item(
            item_id="nov-1",
            sku="SKU-1",
            net_revenue="1900.00",
            spend="100.00",
            ads_revenue="1000.00",
            before="1246.00",
            after="1146.00",
            period_start=date(2026, 11, 1),
            period_end=date(2026, 11, 30),
        ),
        make_item(
            item_id="nov-2",
            sku="SKU-2",
            net_revenue="1000.00",
            spend="200.00",
            ads_revenue="500.00",
            before="600.00",
            after="400.00",
            period_start=date(2026, 11, 1),
            period_end=date(2026, 11, 30),
        ),
    ]


def october() -> list[OperationalAnalysis]:
    return [
        make_item(
            item_id="oct-1",
            sku="SKU-1",
            net_revenue="1500.00",
            spend="80.00",
            ads_revenue="700.00",
            before="900.00",
            after="820.00",
            period_start=date(2026, 10, 1),
            period_end=date(2026, 10, 31),
        ),
        make_item(
            item_id="oct-2",
            sku="SKU-2",
            net_revenue="800.00",
            spend="120.00",
            ads_revenue="300.00",
            before="400.00",
            after="280.00",
            period_start=date(2026, 10, 1),
            period_end=date(2026, 10, 31),
        ),
    ]


def run(**kwargs):
    defaults = {
        "dimension": "sku",
        "metric_id": "net_sales",
        "date_from": date(2026, 11, 1),
        "date_to": date(2026, 11, 30),
        "top_n": 10,
    }
    defaults.update(kwargs)
    return run_quick_analysis(november() + october(), **defaults)


def test_ranking_share_and_concentration() -> None:
    result = run()

    assert result["status"] == "ok"
    assert [row["entity_id"] for row in result["rows"]] == ["SKU-1", "SKU-2"]
    assert result["rows"][0]["rank"] == 1
    assert result["rows"][0]["value"] == "1900.00"
    assert result["rows"][0]["share_percent"] == "65.52"
    assert result["rows"][1]["cumulative_percent"] == "100.00"
    assert result["summary"]["total"] == "2900.00"
    assert result["summary"]["entities_for_80_percent"] == 2
    assert result["summary"]["concentration_share_percent"] == "100.00"
    assert result["summary"]["top_n_share_percent"] == "100.00"
    assert result["visual"]["kind"] == "hbar"
    assert result["visual"]["status"] == "ok"
    assert result["visual"]["headline"] == "Maior receita líquida: SKU-1."
    assert "(R$" not in result["visual"]["headline"]


def test_comparison_and_year_to_date() -> None:
    result = run()

    assert result["comparison"]["status"] == "ok"
    assert result["comparison"]["period"] == {"from": "2026-10-01", "to": "2026-10-31"}
    assert result["comparison"]["value"] == "2300.00"
    assert result["comparison"]["delta"] == "600.00"
    assert result["comparison"]["delta_percent"] == "26.09"
    assert result["year_to_date"]["status"] == "ok"
    assert result["year_to_date"]["value"] == "5200.00"
    assert result["year_to_date"]["periods_covered"] == 2


def test_ratio_metric_uses_ratio_of_sums() -> None:
    result = run(metric_id="acos")

    assert result["summary"]["metric_kind"] == "ratio"
    assert result["summary"]["total"] == "20.00"
    assert result["rows"][0]["entity_id"] == "SKU-2"
    assert result["rows"][0]["value"] == "40.00"
    assert result["rows"][0]["share_percent"] is None
    assert result["summary"]["positive_total"] is None
    assert result["summary"]["entities_for_80_percent"] is None
    assert any("razão" in warning.lower() for warning in result["warnings"])


def test_period_fact_larger_than_range_is_not_prorated() -> None:
    broad = make_item(
        item_id="broad",
        sku="SKU-BROAD",
        net_revenue="6000.00",
        spend="0.00",
        ads_revenue="0.00",
        before="3000.00",
        after="3000.00",
        period_start=date(2026, 10, 15),
        period_end=date(2026, 11, 15),
    )
    result = run_quick_analysis(
        [broad],
        dimension="sku",
        metric_id="net_sales",
        date_from=date(2026, 11, 1),
        date_to=date(2026, 11, 30),
    )

    assert result["status"] == "unavailable"
    assert result["rows"] == []
    assert result["summary"]["total"] is None
    assert result["coverage"]["records_excluded_by_period"] == 1
    assert any("não é rateado" in warning for warning in result["warnings"])


def test_top_n_limits_rows_and_reports_remainder() -> None:
    result = run(top_n=1)

    assert len(result["rows"]) == 1
    assert result["summary"]["rows_shown"] == 1
    assert result["summary"]["other_count"] == 1
    assert result["summary"]["other_value"] == "1000.00"
    assert result["summary"]["top_n_share_percent"] == "65.52"


def test_unknown_dimension_and_metric_are_rejected() -> None:
    with pytest.raises(UnknownDimensionError):
        run(dimension="buyer")
    with pytest.raises(UnknownMetricError):
        run(metric_id="profit_magic")


def test_missing_period_is_partial_not_ok() -> None:
    without_period = [
        replace(item, period_start=None, period_end=None) for item in november()
    ]
    result = run_quick_analysis(
        without_period,
        dimension="sku",
        metric_id="net_sales",
    )

    assert result["status"] == "partial"
    assert result["comparison"]["status"] == "unavailable"
    assert result["year_to_date"]["status"] == "unavailable"
    assert any("Período não declarado" in warning for warning in result["warnings"])


def test_negative_tail_is_explained_not_hidden() -> None:
    items = november() + [
        make_item(
            item_id="nov-loss",
            sku="SKU-LOSS",
            net_revenue="100.00",
            spend="300.00",
            ads_revenue="0.00",
            before="50.00",
            after="-250.00",
            period_start=date(2026, 11, 1),
            period_end=date(2026, 11, 30),
        )
    ]
    result = run_quick_analysis(
        items,
        dimension="sku",
        metric_id="contribution_after_ads",
        date_from=date(2026, 11, 1),
        date_to=date(2026, 11, 30),
    )

    assert result["rows"][-1]["entity_id"] == "SKU-LOSS"
    assert result["rows"][-1]["share_percent"] is None
    assert result["summary"]["total"] == "1296.00"
    assert any("negativo" in warning for warning in result["warnings"])


def test_api_quick_options_and_run(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        app.state,
        "analysis_repo",
        SimpleNamespace(get_all=lambda **_: november() + october()),
        raising=False,
    )
    monkeypatch.setattr(app.state, "local_store", None, raising=False)
    client = TestClient(app)

    options = client.get("/api/v1/analytics/quick/options")
    assert options.status_code == 200
    payload = options.json()
    assert {item["id"] for item in payload["dimensions"]} == {"account", "sku", "campaign", "ad"}
    assert any(item["metric_id"] == "net_sales" for item in payload["metrics"])

    response = client.post(
        "/api/v1/analytics/quick",
        json={
            "dimension": "sku",
            "metric_id": "net_sales",
            "date_from": "2026-11-01",
            "date_to": "2026-11-30",
        },
    )
    assert response.status_code == 201
    run_payload = response.json()
    assert run_payload["summary"]["total"] == "2900.00"
    assert run_payload["visual"]["kind"] == "hbar"

    bad = client.post(
        "/api/v1/analytics/quick",
        json={"dimension": "sku", "metric_id": "sql_livre"},
    )
    assert bad.status_code == 422
    assert "allowed" in bad.json()["detail"]
