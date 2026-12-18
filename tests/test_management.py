"""Leitura de gestão: períodos comparáveis, resumo, verba × gasto e relatório de Ads do mês em andamento."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.management import resolve_windows
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period
from backend.app.main import app
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_sales_report import sale, workbook
from tests.test_query_engine import ads_workbook


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "management.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str):
    return client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})


def ads_period(start: date, end: date, *rows: tuple[object, ...]) -> bytes:
    shaped = []
    for row in rows:
        values = list(row)
        values[0], values[1] = start, end
        shaped.append(tuple(values))
    return ads_workbook(shaped)


def test_comparable_windows() -> None:
    sales = {"from": "2026-10-03", "to": "2026-12-03"}
    _full, prev = resolve_windows(Period(date(2026, 11, 1), date(2026, 11, 30)), sales)  # type: ignore[misc]
    assert (prev.start, prev.end) == (date(2026, 10, 1), date(2026, 10, 31))
    mtd, prev = resolve_windows(None, sales)  # type: ignore[misc]
    assert (mtd.start, mtd.end) == (date(2026, 12, 1), date(2026, 12, 3))
    assert (prev.start, prev.end) == (date(2026, 11, 1), date(2026, 11, 3))
    _week, prev = resolve_windows(Period(date(2026, 11, 24), date(2026, 11, 30)), sales)  # type: ignore[misc]
    assert (prev.start, prev.end) == (date(2026, 11, 17), date(2026, 11, 23))
    assert resolve_windows(None, None) is None


def test_summary_compares_periods_and_lists_gaps_and_actions(client: TestClient) -> None:
    rows = [
        sale("1", "10 de outubro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0),
        sale("2", "10 de novembro de 2026 10:00 hs.", "Entregue", 2, 300.0, -30.0, "", 270.0, listing="MLB1", price=150.0),
        sale("3", "12 de novembro de 2026 10:00 hs.", "Entregue", 1, 50.0, -5.0, "", 45.0, listing="MLB2", price=50.0),
    ]
    assert publish(client, workbook(rows), "vendas.xlsx").status_code == 201
    ads = ads_workbook([
        ads_row("Campanha A", "MLB1", spend="30.00", revenue="300.00", direct_revenue="300.00", indirect_revenue="0"),
        ads_row("Campanha A", "MLB77", spend="12.00", revenue="0", direct_revenue="0", indirect_revenue="0",
                direct_orders=0, total_orders=0),
    ])
    assert publish(client, ads, "ads.xlsx").status_code == 201

    body = client.get("/api/v1/management/summary?period_from=2026-11-01&period_to=2026-11-30").json()
    assert body["previous_period"]["from"] == "2026-10-01"
    assert body["kpis"]["faturamento_bruto"]["current"] == "350.00"
    # Vendas de 10/10 a 12/11: outubro tem 22 de 31 dias e novembro 12 de 30 na base. Soma contra soma
    # compararia dias diferentes; a variação vem da média por dia: 350 ÷ 12 contra 100 ÷ 22 = +541,67%.
    assert body["comparison"]["basis"] == "media_diaria"
    assert body["comparison"]["previous_days_covered"] == 22 and body["comparison"]["current_days_covered"] == 12
    assert body["kpis"]["faturamento_bruto"]["change_pct"] == "541.67"
    assert body["kpis"]["faturamento_bruto"]["basis"] == "media_diaria"
    assert body["kpis"]["ticket_medio"].get("basis") is None
    assert body["kpis"]["cancelamento_pct"]["change_pp"] == "0.00"
    # Ads cobrem 01 a 30/11 e as vendas só até 12/11: gasto do mês ÷ vendas de 12 dias não é TACOS. O gasto
    # continua visível; TACOS, sobra após Ads e "gasto sem venda" (sem vendas não se sabe se vendeu) ficam fora.
    assert body["ads"]["spend"] == "42.00" and body["ads"]["tacos"] is None
    assert body["margin"]["left_after_ads_before_cost"] is None
    assert body["spend_without_sales"] == []
    # Não avaliado não é "R$ 0,00 em 0 anúncios": total e contagens ficam nulos, com o motivo.
    assert body["spend_without_sales_status"] == "unavailable"
    assert "01/11/2026 a 30/11/2026" in body["spend_without_sales_reason"]
    assert body["spend_without_sales_total"] is None and body["spend_without_sales_count"] is None
    assert body["spend_without_sales_judged_total"] is None and body["spend_without_sales_judged_count"] is None
    assert body["sales_scope"]["current"]["complete"] is False
    assert body["sales_scope"]["current"]["days_covered"] == 12
    # Vendas vão até 12/11 e o período até 30/11: a comparação avisa que faltam vendas.
    assert {g["id"] for g in body["data_gaps"]} == {"custo_produto", "imposto", "vendas_atualizadas", "anterior_parcial"}
    assert body["products"]["gains"][0]["listing_id"] == "MLB1"

    # Semana dentro de novembro: o relatório mensal de Ads não entra e vira pendência com o período sugerido.
    week = client.get("/api/v1/management/summary?period_from=2026-11-09&period_to=2026-11-15").json()
    assert week["ads"]["spend"] is None
    assert week["spend_without_sales_status"] == "unavailable" and week["spend_without_sales_total"] is None
    assert "Nenhum relatório de Ads" in week["spend_without_sales_reason"]
    gap = next(g for g in week["data_gaps"] if g["id"] == "ads_periodo")
    assert gap["suggested_period"] == {"from": "2026-11-01", "to": "2026-11-30"}


def test_summary_crosses_ads_and_sales_only_with_full_sales_coverage(client: TestClient) -> None:
    rows = [
        sale("1", "1 de novembro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0),
        sale("2", "10 de novembro de 2026 10:00 hs.", "Entregue", 2, 300.0, -30.0, "", 270.0, listing="MLB1", price=150.0),
        sale("3", "30 de novembro de 2026 10:00 hs.", "Entregue", 1, 50.0, -5.0, "", 45.0, listing="MLB2", price=50.0),
    ]
    assert publish(client, workbook(rows), "vendas.xlsx").status_code == 201
    ads = ads_workbook([
        ads_row("Campanha A", "MLB1", spend="30.00", revenue="300.00", direct_revenue="300.00", indirect_revenue="0"),
        ads_row("Campanha A", "MLB77", spend="15.00", revenue="0", direct_revenue="0", indirect_revenue="0",
                direct_orders=0, total_orders=0),
    ])
    assert publish(client, ads, "ads.xlsx").status_code == 201

    body = client.get("/api/v1/management/summary?period_from=2026-11-01&period_to=2026-11-30").json()
    assert body["sales_scope"]["current"]["complete"] is True
    # Gasto 45 ÷ faturamento 450 = 10%. Repasse 405 − Ads 45 = 360, antes do custo do produto.
    assert body["ads"]["spend"] == "45.00" and body["ads"]["tacos"] == "10.00"
    assert body["margin"]["left_after_ads_before_cost"] == "360.00"
    assert [x["listing_id"] for x in body["spend_without_sales"]] == ["MLB77"]
    assert body["spend_without_sales_status"] == "evaluated" and body["spend_without_sales_reason"] is None
    assert (body["spend_without_sales_total"], body["spend_without_sales_count"]) == ("15.00", 1)
    # Gasto sem venda só vira "tirar dos Ads" com cliques que fariam esperar 2+ vendas; com poucos cliques a ação
    # diz para acompanhar, não para pausar.
    without = body["spend_without_sales"][0]
    expected = "gasto_sem_venda" if without["enough_clicks"] else "gasto_sem_venda_amostra"
    assert any(a["id"] == expected for a in body["actions"])
    assert "vendas_incompletas" not in {g["id"] for g in body["data_gaps"]}


def test_ads_budget_versions_status_and_projection(client: TestClient) -> None:
    first_half = ads_period(date(2026, 11, 1), date(2026, 11, 15),
                            ads_row("Campanha A", "MLB1", spend="150.00", revenue="600.00", direct_revenue="600.00", indirect_revenue="0"),
                            ads_row("Campanha B", "MLB2", spend="30.00", revenue="90.00", direct_revenue="90.00", indirect_revenue="0"))
    assert publish(client, first_half, "ads_1a15.xlsx").status_code == 201

    empty = client.get("/api/v1/management/ads-budget?month=2026-11").json()
    assert empty["ads_coverage"] == {"days": 15, "to": "2026-11-15", "complete": False}
    assert empty["totals"]["status"] == "sem_verba"

    saved = client.put("/api/v1/management/ads-budget", json={"month": "2026-11", "items": [
        {"campaign": "Campanha A", "amount": "250"}, {"campaign": "Campanha B", "amount": "100.00"}]})
    assert saved.status_code == 200
    rows = {r["campaign"]: r for r in saved.json()["rows"]}
    # A: 150 em 15 dias → projeção 300 contra verba 250 → acima do ritmo. B: 30 → 60 de 100 → abaixo.
    assert rows["Campanha A"]["projection"] == "300.00" and rows["Campanha A"]["status"] == "acima_do_ritmo"
    assert rows["Campanha B"]["status"] == "abaixo_do_ritmo"
    assert saved.json()["totals"]["budget"] == "350.00"

    # Nova versão vale; a anterior fica no histórico.
    client.put("/api/v1/management/ads-budget", json={"month": "2026-11", "items": [{"campaign": "Campanha A", "amount": "320"}]})
    rows = {r["campaign"]: r for r in client.get("/api/v1/management/ads-budget?month=2026-11").json()["rows"]}
    assert rows["Campanha A"]["budget"] == "320.00" and rows["Campanha A"]["status"] == "no_ritmo"

    assert client.put("/api/v1/management/ads-budget", json={"month": "2026-11", "items": [{"campaign": "A", "amount": "-1"}]}).status_code == 422
    assert client.put("/api/v1/management/ads-budget", json={"month": "2026-13", "items": [{"campaign": "A", "amount": "1"}]}).status_code == 422
    assert client.put("/api/v1/management/ads-budget", json={"month": "2026-11", "items": [{"campaign": "A", "amount": "1,005"}]}).status_code == 422


def test_longer_report_of_the_same_month_replaces_the_shorter_one(client: TestClient) -> None:
    week1 = ads_period(date(2026, 11, 1), date(2026, 11, 7),
                       ads_row("Campanha A", "MLB1", spend="70.00", revenue="200.00", direct_revenue="200.00", indirect_revenue="0"))
    month = ads_period(date(2026, 11, 1), date(2026, 11, 30),
                       ads_row("Campanha A", "MLB1", spend="300.00", revenue="900.00", direct_revenue="900.00", indirect_revenue="0"))
    assert publish(client, week1, "ads_semana.xlsx").status_code == 201
    preview = client.post("/api/v1/ml-reports/preview", files={"file": ("ads_mes.xlsx", month)}).json()
    assert preview["changes"]["replaces_periods"] == [{"from": "2026-11-01", "to": "2026-11-07"}]
    assert "blocking" not in preview
    committed = publish(client, month, "ads_mes.xlsx")
    assert committed.status_code == 201 and committed.json()["replaced"] == [{"from": "2026-11-01", "to": "2026-11-07"}]
    budget = client.get("/api/v1/management/ads-budget?month=2026-11").json()
    assert budget["totals"]["spend"] == "300.00" and budget["ads_coverage"]["complete"] is True

    overlapping = ads_period(date(2026, 11, 5), date(2026, 11, 20),
                             ads_row("Campanha A", "MLB1", spend="10.00", revenue="0", direct_revenue="0", indirect_revenue="0",
                                     direct_orders=0, total_orders=0))
    assert publish(client, overlapping, "ads_meio.xlsx").status_code == 422


def test_preview_blocks_a_different_file_for_an_already_published_ads_period(client: TestClient) -> None:
    first = ads_period(date(2026, 11, 1), date(2026, 11, 30),
                       ads_row("Campanha A", "MLB1", spend="300.00", revenue="900.00", direct_revenue="900.00", indirect_revenue="0"))
    other = ads_period(date(2026, 11, 1), date(2026, 11, 30),
                       ads_row("Campanha A", "MLB1", spend="310.00", revenue="905.00", direct_revenue="905.00", indirect_revenue="0"))
    assert publish(client, first, "ads_nov.xlsx").status_code == 201
    same_file = client.post("/api/v1/ml-reports/preview", files={"file": ("ads_nov.xlsx", first)}).json()
    assert "blocking" not in same_file and same_file["changes"]["already_published_same_period"] is True  # republicar o mesmo arquivo é inofensivo
    preview = client.post("/api/v1/ml-reports/preview", files={"file": ("ads_nov_2.xlsx", other)}).json()
    assert "contaria gasto em dobro" in preview["blocking"]  # a prévia avisa o que a publicação recusaria
    assert preview["changes"]["already_published_same_period"] is True and preview["changes"]["same_file_already_published"] is False
    assert publish(client, other, "ads_nov_2.xlsx").status_code == 422


def test_full_months_compare_by_sum(client: TestClient) -> None:
    rows = [
        sale("1", "1 de outubro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0),
        sale("2", "31 de outubro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0),
        sale("3", "1 de novembro de 2026 10:00 hs.", "Entregue", 1, 300.0, -30.0, "", 270.0, listing="MLB1", price=300.0),
        sale("4", "30 de novembro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0),
    ]
    assert publish(client, workbook(rows), "vendas.xlsx").status_code == 201
    body = client.get("/api/v1/management/summary?period_from=2026-11-01&period_to=2026-11-30").json()
    assert body["comparison"]["basis"] == "soma"
    assert body["kpis"]["faturamento_bruto"]["change_pct"] == "100.00"
    assert "anterior_parcial" not in {g["id"] for g in body["data_gaps"]}


def test_same_content_ads_export_for_a_published_period_is_a_no_op(client: TestClient) -> None:
    base = ads_row("Campanha A", "MLB1", spend="300.00", revenue="900.00", direct_revenue="900.00", indirect_revenue="0")
    first = ads_period(date(2026, 11, 1), date(2026, 11, 30), base)
    renamed = list(base)
    renamed[3] = "Título editado"  # outro arquivo (outro título, outra hora de exportação), mesmos totais
    again = ads_period(date(2026, 11, 1), date(2026, 11, 30), tuple(renamed))
    assert publish(client, first, "ads_nov.xlsx").status_code == 201
    preview = client.post("/api/v1/ml-reports/preview", files={"file": ("ads_nov_de_novo.xlsx", again)}).json()
    assert "blocking" not in preview and preview["changes"]["same_content_already_published"] is True
    assert any("Publicar não muda nada" in w for w in preview["warnings"])
    committed = publish(client, again, "ads_nov_de_novo.xlsx")
    assert committed.status_code == 201 and committed.json()["idempotent"] is True and committed.json()["same_content"] is True
    budget = client.get("/api/v1/management/ads-budget?month=2026-11").json()
    assert budget["totals"]["spend"] == "300.00"  # nada contado em dobro


def test_summary_with_only_ads_says_what_is_ready_and_what_is_missing(client: TestClient) -> None:
    """Sem vendas o resumo de KPIs não existe — mas dizer "nenhuma venda publicada" escondia os Ads já importados."""
    ads = ads_period(date(2026, 11, 1), date(2026, 11, 30),
                     ads_row("Campanha A", "MLB1", spend="300.00", revenue="900.00",
                             direct_revenue="900.00", indirect_revenue="0"))
    assert publish(client, ads, "ads_nov.xlsx").status_code == 201
    body = client.get("/api/v1/management/summary").json()
    assert body["status"] == "empty"
    assert "30/11/2026" in body["message"] and "planilha de vendas" in body["message"]
    assert body["available"]["ads"]["period_to"] == "2026-11-30"


def test_summary_with_nothing_published_keeps_the_import_hint(client: TestClient) -> None:
    body = client.get("/api/v1/management/summary").json()
    assert body["status"] == "empty"
    assert "Nenhuma venda publicada" in body["message"]
