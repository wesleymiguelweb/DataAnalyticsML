"""Controle de CPC: relatório de campanhas por espaço, ACOS máximo, recomendação de ROAS objetivo/orçamento."""

from __future__ import annotations

import io
from datetime import date, datetime
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_campaign_report
from backend.app.main import app
from tests.test_brand_budget import by_brand
from tests.test_brand_budget import seed as seed_brands
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_campaign_summary_report import _row as summary_row
from tests.test_ml_campaign_summary_report import _workbook as summary_workbook

HEADER = ("Nome", "Status", "Orçamento", "ROAS Objetivo", "Página do espaço de publicidade", "Espaço de publicidade",
          "Desde", "Até", "Impressões", "Cliques", "Vendas por publicidade", "Investimento", "Receita")


def campaigns_workbook(rows: list[tuple[object, ...]], coverage: str | None = None) -> bytes:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.title = "Relatório de campanha"
    if coverage:
        help_sheet = workbook.create_sheet("Ajuda", 0)
        help_sheet.append(("Publicidade", "Informações do relatório de publicidade"))
        help_sheet.append(("Tipo de relatório 27-nov-2026", "Relatório de campanhas por espaços de publicidade"))
        help_sheet.append((f"Data de criação {coverage} ",))
    sheet.append(HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def week(campaign: str, status: str, budget: object, roas: object, *, start: str = "02-nov-2026", end: str = "08-nov-2026",
         placement: str = "Primeiros resultados", clicks: int = 10, spend: str = "5", revenue: str = "50") -> tuple[object, ...]:
    return (campaign, status, budget, roas, "Busca", placement, start, end, 1000, clicks, 1, spend, revenue)


def sold(campaign: str, ad_id: str, *, clicks: int, spend: str, revenue: str, orders: int) -> tuple[object, ...]:
    return ads_row(campaign, ad_id, clicks=clicks, spend=spend, revenue=revenue, direct_revenue=revenue,
                   indirect_revenue="0", direct_orders=orders, indirect_orders=0, total_orders=orders)


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "cpc.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> dict:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text
    return response.json()


def seed(client: TestClient) -> None:
    ads = ads_period(
        date(2026, 11, 1), date(2026, 11, 30),
        sold("Cara [A]", "MLB1", clicks=200, spend="100.00", revenue="500.00", orders=10),        # ACOS 20%
        sold("Escala [A]", "MLB2", clicks=200, spend="300.00", revenue="10000.00", orders=20),    # ACOS 3%, R$ 10/dia
        sold("Folga [A]", "MLB3", clicks=200, spend="30.00", revenue="1000.00", orders=10),
        sold("Folga [A]", "MLB4", clicks=150, spend="20.00", revenue="0", orders=0),              # cliques sem venda
        sold("Pouca [A]", "MLB5", clicks=50, spend="10.00", revenue="100.00", orders=1),
        sold("Parada [A]", "MLB6", clicks=300, spend="90.00", revenue="300.00", orders=6),
    )
    publish(client, ads, "ads.xlsx")
    publish(client, campaigns_workbook([
        week("Cara [A]", "Ativa", 20, 4),
        week("Escala [A]", "Ativa", 10, 30),
        week("Folga [A]", "Ativa", 50, 40),
        week("Pouca [A]", "Ativa", 20, 10),
        week("Parada [A]", "Pausada", 30, 8),
    ]), "campanhas.xlsx")


def by_campaign(body: dict) -> dict[str, dict]:
    return {row["campaign"]: row for row in body["campaigns"]}


def test_campaign_report_is_detected_and_parsed() -> None:
    content = campaigns_workbook([
        week("Rofer [A]", "Ativa", 74, 12, clicks=100, spend="35.5"),
        week("Rofer [A]", "Ativa", 74, 12, placement="Carrossel", clicks=20, spend="4.5"),
        ("Rofer [A]", "Ativa", 74, 12, "Busca", "Carrossel", "31-nov-2026", "08-nov-2026", 1, 1, 0, "1", "0"),
    ])
    assert ml_campaign_report.detect(content, "x.xlsx")
    report = ml_campaign_report.parse(content, "x.xlsx")
    assert len(report.rows) == 2 and len(report.quarantine) == 1
    assert report.rows[0]["week_from"] == "2026-11-02" and report.rows[0]["daily_budget"] == "74"
    assert report.rows[0]["natural_key"] != report.rows[1]["natural_key"]
    summary = ml_campaign_report.summary(report)
    assert summary["spend"] == "40.00" and summary["cpc"] == "0.33"
    # o relatório de Product Ads por anúncio não é confundido com este
    ads = ads_period(date(2026, 11, 1), date(2026, 11, 30), sold("A", "MLB1", clicks=1, spend="1", revenue="1", orders=1))
    assert not ml_campaign_report.detect(ads, "ads.xlsx")


def test_excel_dates_with_a_declared_coverage_do_not_break_the_preview(client: TestClient) -> None:
    """Exportação nova: as datas vêm como data do Excel (datetime) e a aba Ajuda declara a cobertura (date).

    Comparar as duas dava "can't compare datetime.datetime to datetime.date" e a prévia caía em erro 500.
    """
    content = campaigns_workbook([
        week("Rofer [A]", "Ativa", 74, 12, start=datetime(2026, 11, 2), end=datetime(2026, 11, 8), clicks=100, spend="35.5"),  # type: ignore[arg-type]
        week("Rofer [A]", "Ativa", 74, 12, start=datetime(2026, 11, 9), end=datetime(2026, 11, 15), clicks=80, spend="30"),  # type: ignore[arg-type]
    ], coverage="03 novembro 2026 - 15 novembro 2026")
    report = ml_campaign_report.parse(content, "c.xlsx")
    assert [(r["week_from"], r["week_to"]) for r in report.rows] == [("2026-11-02", "2026-11-08"), ("2026-11-09", "2026-11-15")]
    assert [r["days_covered"] for r in report.rows] == [6, 7]                       # a primeira semana começa dia 3, não dia 2
    assert report.period == (date(2026, 11, 3), date(2026, 11, 15))
    preview = client.post("/api/v1/ml-reports/preview", files={"file": ("c.xlsx", content)})
    assert preview.status_code == 200, preview.text
    assert preview.json()["detected"] == "ml_campaigns"


def test_same_week_and_placement_twice_in_one_file_is_summed_not_dropped(client: TestClient) -> None:
    # Padrão do relatório real: a mesma campanha × semana × espaço em duas linhas seguidas, a primeira com gasto e a
    # segunda zerada. Ficar com a última apagava o gasto; somar preserva o total do arquivo.
    content = campaigns_workbook([
        week("Rofer [A]", "Ativa", 74, 12, clicks=172, spend="42.31", revenue="300"),
        week("Rofer [A]", "Ativa", 74, 12, clicks=0, spend="0", revenue="0"),
        week("Rofer [A]", "Ativa", 74, 12, placement="Carrossel", clicks=20, spend="4.5"),
    ])
    report = ml_campaign_report.parse(content, "c.xlsx")
    assert len(report.rows) == 2 and report.merged == {3: 2}
    first = report.rows[0]
    assert (first["clicks"], first["spend"], first["revenue"], first["impressions"]) == ("172", "42.31", "300", "2000")
    assert first["merged_rows"] == [2, 3] and first["source_row"] == 2
    summary = ml_campaign_report.summary(report)
    assert summary["spend"] == "46.81" and summary["rows_read"] == 3 and summary["rows_merged"] == 1
    assert any("linhas 2+3" in w and "R$ 42,31" in w for w in summary["warnings"])

    publish(client, content, "c.xlsx")
    store: LocalStore = app.state.local_store
    rows = store.list_campaign_weeks("ws_principal", "loja_oficial", "2026-11-01", "2026-11-30")
    assert sorted(r["spend"] for r in rows) == ["4.5", "42.31"]


def test_republishing_same_weeks_replaces_instead_of_summing(client: TestClient) -> None:
    publish(client, campaigns_workbook([week("Rofer [A]", "Ativa", 74, 12, clicks=100, spend="30")]), "c1.xlsx")
    publish(client, campaigns_workbook([week("Rofer [A]", "Ativa", 80, 15, clicks=120, spend="36")]), "c2.xlsx")
    store: LocalStore = app.state.local_store
    rows = store.list_campaign_weeks("ws_principal", "loja_oficial", "2026-11-01", "2026-11-30")
    assert len(rows) == 1 and rows[0]["spend"] == "36" and rows[0]["daily_budget"] == "80"


def test_recommendations_follow_acos_budget_and_sample(client: TestClient) -> None:
    seed(client)
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    assert all(r["recommendation"]["action"] in ("definir_acos", "pausada") for r in body["campaigns"])

    assert client.put("/api/v1/management/ads-targets", json={"items": [
        {"scope": "conta", "scope_key": "__conta__", "acos_max_pct": "10"}]}).status_code == 200
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    rows = by_campaign(body)

    cara = rows["Cara [A]"]
    # ACOS 20% > 10%: ROAS real 5 ÷ objetivo 4 = aproveitamento 125%; objetivo sugerido (100 ÷ 10) ÷ 1,25 = 8,0.
    assert cara["acos"] == "20.00" and cara["cpc"] == "0.50" and cara["revenue_per_click"] == "2.50"
    assert cara["cpc_max"] == "0.25"
    assert cara["recommendation"]["action"] == "subir_roas_objetivo"
    assert cara["recommendation"]["suggested_roas_target"] == "8.0"

    escala = rows["Escala [A]"]
    # ACOS 3% (≤ 60% do máximo), R$ 10/dia contra orçamento de R$ 10 → 100% usado → aumentar 20%.
    assert escala["budget_use_pct"] == "100"
    assert escala["recommendation"]["action"] == "aumentar_orcamento"
    assert escala["recommendation"]["suggested_daily_budget"] == "12.00"

    folga = rows["Folga [A]"]
    # ACOS 5% com orçamento sobrando: alvo (100 ÷ 8) ÷ aproveitamento 0,5 = 25; primeiro passo limitado a −25% (40 → 30).
    assert folga["acos"] == "5.00"
    assert folga["recommendation"]["action"] == "baixar_roas_objetivo"
    assert folga["recommendation"]["suggested_roas_target"] == "30.0"
    assert folga["recommendation"]["final_roas_target"] == "25.0"
    flagged = {f["listing_id"]: f for f in folga["flagged_listings"]}
    assert flagged["MLB4"]["flag"] == "cliques_sem_venda" and folga["wasted_spend"] == "20.00"

    assert rows["Pouca [A]"]["recommendation"]["action"] == "pouco_dado"
    assert rows["Parada [A]"]["recommendation"]["action"] == "pausada"

    account = body["account"]
    assert account["spend"] == "550.00" and account["clicks"] == "1100" and account["cpc"] == "0.50"
    assert account["wasted_spend"] == "20.00" and account["no_sale_spend_all"] == "20.00"


def test_campaign_acos_override_and_validation(client: TestClient) -> None:
    seed(client)
    for bad in ("0", "120", "abc"):
        response = client.put("/api/v1/management/ads-targets", json={"items": [
            {"scope": "conta", "scope_key": "__conta__", "acos_max_pct": bad}]})
        assert response.status_code == 422
    client.put("/api/v1/management/ads-targets", json={"items": [
        {"scope": "conta", "scope_key": "__conta__", "acos_max_pct": "10"},
        {"scope": "campanha", "scope_key": "Cara [A]", "acos_max_pct": "25"}]})
    rows = by_campaign(client.get("/api/v1/management/cpc?month=2026-11").json())
    assert rows["Cara [A]"]["acos_max"] == "25.00" and rows["Cara [A]"]["acos_max_source"] == "campanha"
    assert rows["Cara [A]"]["recommendation"]["action"] != "subir_roas_objetivo"
    # vazio volta a usar o da conta
    client.put("/api/v1/management/ads-targets", json={"items": [{"scope": "campanha", "scope_key": "Cara [A]", "acos_max_pct": None}]})
    rows = by_campaign(client.get("/api/v1/management/cpc?month=2026-11").json())
    assert rows["Cara [A]"]["acos_max"] == "10.00" and rows["Cara [A]"]["acos_max_source"] == "conta"


def test_brand_floor_in_reais_uses_the_larger_floor(client: TestClient) -> None:
    seed_brands(client)
    response = client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Silver Plastic", "floor_pct": "3", "floor_base": "mes_anterior", "floor_amount": "40"}]})
    assert response.status_code == 200
    row = by_brand(response.json())["Silver Plastic"]
    # 3% de outubro (500) = 15; mínimo em R$ = 40 → vale 40; gasto 10 (MLB9 está em conflito, fora da marca) → faltam 30.
    assert row["floor_pct_amount"] == "15.00" and row["rule"]["floor_amount"] == "40.00"
    assert row["floor_amount"] == "40.00" and row["spend"] == "10.00"
    assert row["status"] == "abaixo_do_piso" and row["to_floor"] == "30.00"
    bad = client.put("/api/v1/management/brand-budget", json={"month": "2026-11", "items": [
        {"brand": "Rofer", "cap_amount": "100", "floor_amount": "150"}]})
    assert bad.status_code == 422


def test_partial_weeks_come_from_the_help_sheet(client: TestClient) -> None:
    content = campaigns_workbook([
        week("Rofer [A]", "Ativa", 74, 12, start="16-nov-2026", end="22-nov-2026", clicks=100, spend="35"),
        week("Rofer [A]", "Ativa", 74, 12, start="23-nov-2026", end="29-nov-2026", clicks=40, spend="12"),
    ], coverage="28 agosto 2026 - 26 novembro 2026")
    report = ml_campaign_report.parse(content, "c.xlsx")
    assert report.coverage == (date(2026, 8, 28), date(2026, 11, 26))
    by_week = {r["week_from"]: r for r in report.rows}
    assert by_week["2026-11-16"]["partial_week"] is False
    assert by_week["2026-11-23"]["days_covered"] == 4 and by_week["2026-11-23"]["partial_week"] is True
    summary = ml_campaign_report.summary(report)
    assert summary["period"] == {"from": "2026-11-16", "to": "2026-11-26"}
    assert summary["partial_weeks"] == [{"from": "2026-11-23", "to": "2026-11-29", "days": 4}]

    publish(client, content, "c.xlsx")
    publish(client, ads_period(date(2026, 11, 1), date(2026, 11, 30),
                               sold("Rofer [A]", "MLB1", clicks=200, spend="60.00", revenue="600.00", orders=10)), "ads.xlsx")
    trend = by_campaign(client.get("/api/v1/management/cpc?month=2026-11").json())["Rofer [A]"]["weekly"]
    assert [(w["week_from"], w["partial"], w["days_covered"]) for w in trend] == [("2026-11-16", False, 7), ("2026-11-23", True, 4)]


def test_incrementality_lowers_the_attributed_acos_limit(client: TestClient) -> None:
    seed(client)
    client.put("/api/v1/management/ads-targets", json={"items": [{"scope": "conta", "scope_key": "__conta__", "acos_max_pct": "10"}]})
    full = by_campaign(client.get("/api/v1/management/cpc?month=2026-11").json())
    # Folga [A]: ACOS 5% sobre a atribuída. Com 100% de venda nova cabe no máximo de 10%.
    assert full["Folga [A]"]["recommendation"]["action"] == "baixar_roas_objetivo"

    assert client.put("/api/v1/management/ads-assumptions", json={"incrementality_pct": "40"}).status_code == 200
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    assert body["incrementality_pct"] == "40.00" and body["incrementality_source"] == "informado"
    # 10% sobre a venda nova = 4% sobre a atribuída: Folga [A] (5%) passa do máximo e o CPC máximo cai.
    assert body["account"]["acos_max_declared"] == "10.00" and body["account"]["acos_max"] == "4.00"
    folga = by_campaign(body)["Folga [A]"]
    assert folga["acos_max"] == "4.00" and folga["recommendation"]["action"] == "subir_roas_objetivo"
    assert client.get("/api/v1/management/ads-assumptions").json()["incrementality_pct"] == "40.00"
    # Simulação não grava; vazio volta ao padrão de 100%.
    assert client.get("/api/v1/management/cpc?month=2026-11&incrementalidade=80").json()["account"]["acos_max"] == "8.00"
    assert client.get("/api/v1/management/cpc?month=2026-11").json()["account"]["acos_max"] == "4.00"
    client.put("/api/v1/management/ads-assumptions", json={"incrementality_pct": None})
    assert client.get("/api/v1/management/cpc?month=2026-11").json()["incrementality_source"] == "padrão"
    assert client.put("/api/v1/management/ads-assumptions", json={"incrementality_pct": "0"}).status_code == 422


def test_campaign_types_informed_or_suggested(client: TestClient) -> None:
    seed(client)
    client.put("/api/v1/management/ads-targets", json={"items": [{"scope": "conta", "scope_key": "__conta__", "acos_max_pct": "10"}]})
    rows = by_campaign(client.get("/api/v1/management/cpc?month=2026-11").json())
    # ROAS mínimo = 100 ÷ 10 = 10. Escala [A] objetivo 30 (≥ 20) → rentabilidade; Pouca [A] 10 → crescimento;
    # Parada [A] 8 → visibilidade.
    assert (rows["Escala [A]"]["campaign_type"], rows["Escala [A]"]["campaign_type_source"]) == ("rentabilidade", "sugerido")
    assert rows["Pouca [A]"]["campaign_type"] == "crescimento" and rows["Parada [A]"]["campaign_type"] == "visibilidade"

    client.put("/api/v1/management/campaign-types", json={"items": [{"campaign": "Escala [A]", "campaign_type": "visibilidade"}]})
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    escala = by_campaign(body)["Escala [A]"]
    assert (escala["campaign_type"], escala["campaign_type_source"], escala["suggested_type"]) == ("visibilidade", "informado", "rentabilidade")
    visibility = next(t for t in body["by_type"] if t["type"] == "visibilidade")
    # Cara (objetivo 4, abaixo do mínimo) + Escala (informada) + Parada (8) = 100 + 300 + 90 = 490 de 550 investidos.
    assert visibility["campaigns"] == 3 and visibility["spend"] == "490.00" and visibility["spend_share_pct"] == "89"
    assert client.put("/api/v1/management/campaign-types", json={"items": [{"campaign": "X", "campaign_type": "outro"}]}).status_code == 422


def test_budget_and_roas_target_come_from_the_latest_export(client: TestClient) -> None:
    """O relatório por espaço (antigo) diz R$ 10 e 30x; o de campanhas exportado depois diz R$ 25 e 29,97x.
    Os dois guardam a configuração do dia da exportação: vale a mais recente, como no Mercado Livre."""
    seed(client)
    publish(client, summary_workbook([
        summary_row("Escala [A]", "2026-11-30", "2026-12-06", budget=25, roas_target="29.97"),
        summary_row("Nova [A]", "2026-11-02", "2026-11-08", budget=50, roas_target="11.97", impressions=0, clicks=0,
                    spend="0.00", revenue="0.00", direct=0, indirect=0, drev="0.00", irev="0.00"),  # listada zerada antes
        summary_row("Nova [A]", "2026-12-01", "2026-12-07", budget=50, roas_target="11.97"),
        summary_row("Virada [A]", "2026-11-30", "2026-12-06", budget=30, roas_target="9.97"),  # semana começa no mês, gasto só depois
    ]), "relatorioCampana.xlsx")
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    escala = by_campaign(body)["Escala [A]"]
    assert escala["daily_budget"] == "25.00" and float(escala["roas_target"]) == 29.97
    assert by_campaign(body)["Cara [A]"]["daily_budget"] == "20.00"  # sem linha nova, continua a do relatório por espaço
    assert body["config_as_of"] == "2026-12-07"
    assert "Nova [A]" not in by_campaign(body)  # sem gasto em novembro, não entra na tabela do mês…
    assert body["campaigns_outside_month"] == [  # …mas é avisada, inclusive a que entra na semana que vira o mês
        {"campaign": "Virada [A]", "first_day": "2026-11-30"}, {"campaign": "Nova [A]", "first_day": "2026-12-01"}]
