"""Importação do relatório real de Product Ads por anúncio (grão de período).

Os testes montam um XLSX pequeno com o mesmo layout do export do Seller Center
(cabeçalho na linha 2, dados a partir da linha 3) e verificam que:

- o período declarado nunca é convertido em série diária;
- ``entity_id`` preserva campanha + anúncio quando o mesmo MLB se repete;
- a reconciliação de vendas/receitas diretas + indiretas é validada;
- a importação é idempotente e o cockpit mensal reconcilia com a origem;
- na granularidade semanal os fatos de período ficam fora, com aviso;
- a previsão diária devolve ``insufficient_history`` em vez de ratear o total.
"""

from __future__ import annotations

import io
from datetime import date
from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.forecast import build_forecast
from backend.app.core.local_db import LocalStore
from backend.app.imports.ml_ads_report import (
    MlAdsReportError,
    import_ml_ads_report,
    parse_ml_ads_workbook,
)
from backend.app.intelligence.tools import ToolContext, build_registry
from backend.app.main import app

client = TestClient(app)

HEADER = (
    "Desde",
    "Até",
    "Campanha",
    "Título do anúncio patrocinado",
    "Código do anúncio",
    "Status",
    "Impressões",
    "Cliques",
    "Investimento (moeda local)",
    "Receita (moeda local)",
    "Vendas diretas",
    "Vendas indiretas",
    "Vendas por publicidade (Diretas + Indiretas)",
    "Receita por vendas diretas (moeda local)",
    "Receita por vendas indiretas",
    "CPC (moeda local)",
    "CTR",
    "CVR",
    "ACOS",
    "ROAS",
)


def _row(
    campaign: str,
    ad_id: str,
    *,
    start: date = date(2026, 11, 1),
    end: date = date(2026, 11, 30),
    impressions: int = 1_000,
    clicks: int = 20,
    spend: str = "10.00",
    revenue: str = "50.00",
    direct_orders: int = 1,
    indirect_orders: int = 0,
    total_orders: int = 1,
    direct_revenue: str = "40.00",
    indirect_revenue: str = "10.00",
) -> tuple[object, ...]:
    return (
        start,
        end,
        campaign,
        f"Título {ad_id}",
        ad_id,
        "Ativo",
        impressions,
        clicks,
        spend,
        revenue,
        direct_orders,
        indirect_orders,
        total_orders,
        direct_revenue,
        indirect_revenue,
        "0.50",
        "2.00",
        "5.00",
        "20.00",
        "5.00",
    )


def _workbook(rows: list[tuple[object, ...]]) -> bytes:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.title = "Relatório Anúncios patrocinados"
    sheet.append(("Relatório Anúncios patrocinados — 01/11/2026 a 30/11/2026",))
    sheet.append(HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    workbook.close()
    return buffer.getvalue()


def _report(rows: list[tuple[object, ...]] | None = None):
    content = _workbook(
        rows
        if rows is not None
        else [
            _row("Campanha A", "MLB1"),
            _row(
                "Campanha B",
                "MLB1",
                impressions=2_000,
                clicks=40,
                spend="R$ 1.234,56",
                revenue="R$ 5.000,00",
                direct_orders=2,
                indirect_orders=1,
                total_orders=3,
                direct_revenue="R$ 4.000,00",
                indirect_revenue="R$ 1.000,00",
            ),
            # Linha sem atividade: lida, mas ignorada na importação por padrão.
            _row(
                "Campanha B",
                "MLB2",
                impressions=0,
                clicks=0,
                spend="0",
                revenue="0",
                direct_orders=0,
                indirect_orders=0,
                total_orders=0,
                direct_revenue="0",
                indirect_revenue="0",
            ),
        ]
    )
    return parse_ml_ads_workbook(content, file_name="ads.xlsx")


def _import(store: LocalStore, *, data_source: str = "src_ads", workspace_id: str = "ws_a"):
    return import_ml_ads_report(
        store,
        _report(),
        workspace_id=workspace_id,
        profile_id="p1",
        data_source_id=data_source,
        currency="BRL",
        import_batch_id="batch-1",
    )


@pytest.fixture()
def store(tmp_path: Path) -> LocalStore:
    local = LocalStore(tmp_path / "ads.db")
    local.initialize()
    return local


def test_parser_preserves_period_and_decimal_formats() -> None:
    report = _report()

    assert report.period_start == date(2026, 11, 1)
    assert report.period_end == date(2026, 11, 30)
    assert report.total_rows == 3
    assert report.zero_activity_rows == 1
    assert str(report.rows[1].spend) == "1234.56"
    assert str(report.rows[1].attributed_revenue) == "5000.00"
    assert report.rows[0].entity_id == "Campanha A::MLB1"
    assert report.rows[1].entity_id == "Campanha B::MLB1"


def test_parser_accepts_monthly_blocks_without_overlap() -> None:
    """O export mensal traz uma linha por anúncio em cada mês; os períodos não se sobrepõem e todos entram."""
    rows = [
        _row("Campanha A", "MLB1", start=date(2026, 9, 12), end=date(2026, 9, 30), clicks=10),
        _row("Campanha A", "MLB1", start=date(2026, 10, 1), end=date(2026, 10, 31), clicks=30),
        _row("Campanha A", "MLB1", start=date(2026, 11, 1), end=date(2026, 11, 30), clicks=40),
    ]

    report = _report(rows)

    assert report.periods == (
        (date(2026, 9, 12), date(2026, 9, 30)),
        (date(2026, 10, 1), date(2026, 10, 31)),
        (date(2026, 11, 1), date(2026, 11, 30)),
    )
    assert report.period_start == date(2026, 9, 12)
    assert report.period_end == date(2026, 11, 30)
    assert [row.period_start for row in report.rows] == [date(2026, 9, 12), date(2026, 10, 1), date(2026, 11, 1)]
    assert any("3 períodos" in note for note in report.notes)


def test_parser_rejects_overlapping_periods_in_the_same_file() -> None:
    """Dois blocos que se sobrepõem contariam o mesmo gasto duas vezes: o arquivo é recusado por inteiro."""
    rows = [
        _row("Campanha A", "MLB1", start=date(2026, 11, 1), end=date(2026, 11, 15)),
        _row("Campanha A", "MLB1", start=date(2026, 11, 10), end=date(2026, 11, 30)),
    ]

    with pytest.raises(MlAdsReportError, match="sobrepõem"):
        _report(rows)


def test_a_one_real_split_rounding_gap_is_kept_with_a_note() -> None:
    """O export mensal do ML arredonda a receita direta/indireta e o total de forma independente em algumas linhas."""
    report = _report([
        _row("Campanha A", "MLB1", revenue="50.00", direct_revenue="14.00", indirect_revenue="35.00"),
    ])

    assert report.rows[0].attributed_revenue == Decimal("50.00")
    assert report.rows[0].revenue_split_gap == Decimal("-1.00")
    assert any("fica indisponível nessas linhas" in note for note in report.notes)
    with pytest.raises(MlAdsReportError, match="difere do total"):
        _report([_row("Campanha A", "MLB1", revenue="50.00", direct_revenue="10.00", indirect_revenue="30.00")])


def test_import_keeps_the_total_when_the_split_does_not_close(store: LocalStore) -> None:
    """O total é a verdade da fonte; o rateio que não fecha ao centavo fica indisponível em vez de mentir."""
    report = parse_ml_ads_workbook(_workbook([
        _row("Campanha A", "MLB1", revenue="50.00", direct_revenue="14.00", indirect_revenue="35.00"),
    ]), file_name="ads.xlsx")

    import_ml_ads_report(store, report, workspace_id="ws_a", profile_id="p1", data_source_id="src_ads",
                         import_batch_id="batch-1")

    fact = store.list_ads_metrics(workspace_id="ws_a", profile_id="p1")[0]
    assert fact["total_attributed_revenue"] == "50.00"
    assert fact["direct_attributed_revenue"] is None and fact["indirect_attributed_revenue"] is None


def test_parser_rejects_unreconciled_orders() -> None:
    rows = [_row("Campanha A", "MLB1", direct_orders=1, indirect_orders=1, total_orders=3)]

    with pytest.raises(MlAdsReportError, match="vendas diretas"):
        _report(rows)


def test_import_is_idempotent_and_avoids_entity_collision(store: LocalStore) -> None:
    first = _import(store)
    second = _import(store)

    assert first.inserted == 2
    assert first.duplicates == 0
    assert first.skipped_zero_activity == 1
    assert second.inserted == 0
    assert second.duplicates == 2

    ads = store.list_ads_metrics(workspace_id="ws_a", profile_id="p1")
    assert len(ads) == 2
    assert {row["entity_id"] for row in ads} == {
        "Campanha A::MLB1",
        "Campanha B::MLB1",
    }
    assert all(row["observation_grain"] == "period" for row in ads)
    assert all(row["period_start"] == "2026-11-01" for row in ads)
    assert all(row["period_end"] == "2026-11-30" for row in ads)
    assert all(row["attribution_window_days"] is None for row in ads)
    assert all(row["attribution_rule"] is None for row in ads)
    # O relatório declara vendas, não unidades; unidade fica indisponível.
    assert all(row["total_attributed_units"] is None for row in ads)
    assert all(row["attributed_orders"] is not None for row in ads)
    # O total não é duplicado entre campanhas: 10 + 1234.56.
    assert sum(Decimal(row["spend"]) for row in ads) == Decimal("1244.56")


def test_import_stores_each_non_overlapping_period(store: LocalStore) -> None:
    """Cada bloco mensal vira um fato do seu período; republicar o mesmo arquivo não duplica."""
    report = parse_ml_ads_workbook(_workbook([
        _row("Campanha A", "MLB1", start=date(2026, 9, 12), end=date(2026, 9, 30), spend="10.00"),
        _row("Campanha A", "MLB1", start=date(2026, 10, 1), end=date(2026, 10, 31), spend="20.00"),
    ]), file_name="ads.xlsx")

    def run() -> object:
        return import_ml_ads_report(
            store, report, workspace_id="ws_a", profile_id="p1", data_source_id="src_ads", import_batch_id="batch-1",
        )

    first, second = run(), run()

    assert (first.inserted, first.duplicates) == (2, 0)  # type: ignore[attr-defined]
    assert (second.inserted, second.duplicates) == (0, 2)  # type: ignore[attr-defined]
    ads = store.list_ads_metrics(workspace_id="ws_a", profile_id="p1")
    assert len(ads) == 2
    assert {(row["period_start"], row["period_end"]) for row in ads} == {
        ("2026-09-12", "2026-09-30"), ("2026-10-01", "2026-10-31"),
    }
    assert sum(Decimal(row["spend"]) for row in ads) == Decimal("30.00")


def test_cockpit_month_keeps_total_and_week_excludes_period_facts(store: LocalStore) -> None:
    _import(store)
    ads = store.list_ads_metrics(workspace_id="ws_a", profile_id="p1")

    monthly = build_cockpit(
        ads,
        [],
        [],
        workspace_id="ws_a",
        profile_id="p1",
        granularity="month",
        date_from="2026-11-01",
        date_to="2026-11-30",
        ads_source="ads_period",
    )
    assert monthly["kpis"]["impressions"] == 3_000
    assert monthly["kpis"]["clicks"] == 60
    assert monthly["kpis"]["spend"] == "1244.56"
    assert monthly["kpis"]["attributed_revenue"] == "5050.00"
    assert monthly["kpis"]["attributed_orders"] == 4
    assert len(monthly["series"]) == 1
    assert monthly["series"][0]["period_start"] == "2026-11-01"
    assert monthly["series"][0]["period_end"] == "2026-11-30"
    assert monthly["ads_observation"]["period_facts_included"] == 2

    weekly = build_cockpit(
        ads,
        [],
        [],
        workspace_id="ws_a",
        profile_id="p1",
        granularity="week",
        date_from="2026-11-01",
        date_to="2026-11-30",
        ads_source="ads_period",
    )
    assert weekly["series"] == []
    assert weekly["kpis"]["spend"] is None
    assert weekly["ads_observation"]["period_facts_excluded"] == 2
    assert any("granularidade week" in warning for warning in weekly["warnings"])


def test_forecast_refuses_to_split_monthly_total(store: LocalStore) -> None:
    _import(store)

    result = build_forecast(
        store,
        workspace_id="ws_a",
        profile_id="p1",
        metric="ads_spend",
        grain="account",
        date_from=date(2026, 11, 1),
        date_to=date(2026, 11, 30),
    )

    assert result["status"] == "insufficient_history"
    assert "totais de período" in result["reason"]
    assert result["coverage"]["observed_days"] == 0
    # Caso da base real (Ads só traz totais de período): o contrato da tela exige `is_complete` também aqui.
    assert result["coverage"]["is_complete"] is False


def test_intelligence_tools_report_period_coverage(store: LocalStore) -> None:
    _import(store)
    registry = build_registry()
    context = ToolContext(
        store=store,
        workspace_id="ws_a",
        profile_id="p1",
        date_from="2026-11-01",
        date_to="2026-11-30",
        currency="BRL",
    )

    coverage = registry["data_coverage"].handler(
        context, {"dataset": "product_ads"}
    )
    assert coverage.status == "partial"
    assert coverage.data["datasets"][0]["observation_grain"] == "period"
    assert coverage.data["datasets"][0]["date_min"] == "2026-11-01"
    assert coverage.data["datasets"][0]["date_max"] == "2026-11-30"

    cockpit = registry["cockpit_summary"].handler(context, {})
    assert cockpit.status == "ok"
    assert cockpit.data["granularity"] == "month"
    assert cockpit.data["kpis"]["spend"] == "1244.56"
    assert cockpit.data["ads_observation"]["period_facts_included"] == 2


def test_cockpit_route_defaults_to_month_for_period_facts(
    monkeypatch: pytest.MonkeyPatch, store: LocalStore
) -> None:
    _import(store, workspace_id="ws_principal")
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    response = client.get("/api/v1/analytics/cockpit?workspace_id=ws_principal&profile_id=p1")

    assert response.status_code == 200
    body = response.json()
    assert body["ads_source"] == "ads_period"
    assert body["granularity"] == "month"
    assert body["series"][0]["period_start"] == "2026-11-01"
    assert body["series"][0]["period_end"] == "2026-11-30"
    assert body["kpis"]["spend"] == "1244.56"
