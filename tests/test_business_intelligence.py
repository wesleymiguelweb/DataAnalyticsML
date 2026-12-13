"""Inteligência comercial: série mensal, resultado possível, concentração, vazamentos, foco e o que falta.

Planilhas sintéticas no formato exportado pelo Mercado Livre; nenhum dado real. O que os testes travam:
mês parcial fora de soma, variação e TACOS; componente ausente declarado em vez de zero; receita por produto
rotulada como atribuída à publicidade e sem margem; tendência só com três meses fechados; sazonalidade e
participação de mercado indisponíveis por falta de fonte.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_ads_sales_report import pair
from tests.test_ml_ads_sales_report import workbook as ads_sales_workbook
from tests.test_ml_business_report import business_xlsx
from tests.test_ml_campaign_summary_report import _row as summary_row
from tests.test_ml_campaign_summary_report import _workbook as summary_workbook
from tests.test_ml_traffic_report import monthly_full_xlsx

# (mês, visitas, únicos, novos, existentes, vendas, unidades, bruto) — jan a mar de 2026, todos fechados
BUSINESS = [
    ("Janeiro", 10_000, 400, 380, 20, 450, 600, 45_000),
    ("Fevereiro", 12_000, 500, 490, 10, 540, 700, 54_000),
    ("Março", 8_000, 300, 296, 4, 320, 420, 32_000),
]
# (mês, visitas, intenção, vendas, compradores, unidades, bruto) para o relatório de desempenho
TRAFFIC = [
    (1, 10_000, 800, 450, 400, 600, "45000.00"),
    (2, 12_000, 900, 540, 500, 700, "54000.00"),
    (3, 8_000, 700, 320, 300, 420, "32000.00"),
]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "bi.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def read(client: TestClient) -> dict:
    response = client.get("/api/v1/analytics/business-intelligence")
    assert response.status_code == 200, response.text
    return response.json()


def test_without_reports_says_what_to_export(client: TestClient) -> None:
    body = read(client)
    assert body["status"] == "empty" and body["months"] == []
    assert "Desempenho dos produtos" in body["message"] and "Evolução do negócio" in body["message"]
    # mesmo vazia, a tela já sabe dizer que participação de mercado não tem fonte
    assert body["market_share"]["status"] == "unavailable"


def test_business_report_alone_carries_the_monthly_series_and_the_concentration(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    body = read(client)
    assert body["status"] == "ok"
    assert body["coverage"] == {"from": "2026-01", "to": "2026-03", "months": 3, "complete": 3,
                                "partial": [], "sources": ["negocio"]}
    months = {m["month"]: m for m in body["months"]}
    jan = months["2026-01"]
    assert jan["source"] == "negocio" and jan["complete"] is True
    assert jan["gross"] == "45000.00" and jan["sales_count"] == "450" and jan["ticket"] == "100.00"
    # sem relatório de Ads do mês: sobra e TACOS ficam em branco, não em zero
    assert jan["ads_spend"] is None and jan["media_margin"] is None and jan["tacos_gross"] is None
    # variação só entre meses fechados, e o primeiro não tem anterior
    assert jan["change_pct"] is None and months["2026-02"]["change_pct"] == "20.0"
    assert months["2026-02"]["change_from"] == "jan/26"

    # concentração: faixas de preço e tipo de comprador, com a soma de cada bloco separada
    bands = {b["key"]: b for b in body["where_money_is"]["bands"]}
    assert bands["Maior que 129"]["gross"] == "80000.00" and bands["Maior que 129"]["share_pct"] == "40.0"
    assert bands["Maior que 129"]["label"] == "Acima de R$ 129"
    assert bands["0-29"]["label"] == "Até R$ 29"
    kinds = {k["key"]: k for k in body["where_money_is"]["buyer_types"]}
    assert kinds["Novos"]["share_pct"] == "97.7" and kinds["Frequentes"]["buyers"] == "34"

    # três meses fechados: tendência existe; sazonalidade exige doze e diz quantos faltam
    assert body["trend"]["status"] == "ok" and body["trend"]["months_complete"] == 3
    assert body["trend"]["direction"] == "baixa"
    assert body["trend"]["seasonality"]["status"] == "insufficient_history"
    assert body["trend"]["seasonality"]["months_needed"] == 12


def test_profit_and_loss_stops_where_the_source_stops(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    publish(client, ads_period(date(2026, 1, 1), date(2026, 1, 31),
                               ads_row("A", "MLB1", spend="900.00", revenue="13500.00",
                                       direct_revenue="13500.00", indirect_revenue="0.00")), "ads_jan.xlsx")
    body = read(client)
    result = body["result"]
    # só o mês com Ads do mês inteiro entra: faturamento de janeiro, não o trimestre
    assert result["status"] == "partial" and result["months"] == ["jan/26"]
    assert result["gross"] == "45000.00" and result["ads_spend"] == "900.00"
    assert result["media_margin"] == "44100.00" and result["ads_share_pct"] == "2.00"
    assert result["months_without_ads"] == ["fev/26", "mar/26"]
    missing = {c["id"] for c in result["unavailable_components"]}
    assert missing == {"cogs", "sale_fee", "shipping", "tax"}
    assert all(c["how_to_fix"] for c in result["unavailable_components"])
    assert "não lucro" in result["note"]
    months = {m["month"]: m for m in body["months"]}
    assert months["2026-01"]["media_margin"] == "44100.00" and months["2026-01"]["tacos_gross"] == "2.00"
    assert months["2026-02"]["media_margin"] is None


def test_partial_month_stays_out_of_sums_comparison_and_tacos(client: TestClient) -> None:
    # o relatório de desempenho exportado em 15/03 deixa março com 15 de 31 dias
    publish(client, monthly_full_xlsx(2026, TRAFFIC, date(2026, 3, 15)), "desempenho.xlsx")
    publish(client, ads_period(date(2026, 3, 1), date(2026, 3, 31),
                               ads_row("A", "MLB1", spend="500.00", revenue="2000.00",
                                       direct_revenue="2000.00", indirect_revenue="0.00")), "ads_mar.xlsx")
    body = read(client)
    months = {m["month"]: m for m in body["months"]}
    march = months["2026-03"]
    assert march["complete"] is False and march["partial_reason"]
    assert march["gross"] == "32000.00"            # o valor da origem continua visível
    assert march["conversion_pct"] is None         # razão de mês parcial, não
    assert march["media_margin"] is None and march["tacos_gross"] is None
    assert march["change_pct"] is None and march["comparable"] is False
    assert body["result"]["months"] == []          # nenhum mês fechado com Ads do mês inteiro
    assert "2026-03" in body["coverage"]["partial"]


def test_products_come_from_the_ads_sales_report_without_margin(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    publish(client, ads_sales_workbook([
        pair(sponsored="MLB1", sold="MLB1", orders=2, revenue=2000.0),      # caro, poucas vendas
        pair(sponsored="MLB2", sold="MLB2", orders=40, revenue=800.0),      # barato, muitas vendas
        pair(sponsored="MLB3", sold="MLB3", orders=5, revenue=200.0),
    ]), "vendas_publicidade.xlsx")
    body = read(client)
    products = body["products"]
    assert products["status"] == "partial_actual" and products["basis"] == "ads_attributed"
    assert products["totals"]["products"] == 3 and products["totals"]["revenue"] == "3000.00"
    assert [row["sold_id"] for row in products["rows"]] == ["MLB1", "MLB2", "MLB3"]
    assert [row["sold_id"] for row in products["rows_by_orders"]] == ["MLB2", "MLB3", "MLB1"]
    # mais vendido e maior receita são produtos diferentes, e a tela diz isso
    assert products["best_sellers"]["same_product"] is False
    assert products["best_sellers"]["by_orders"]["sold_id"] == "MLB2"
    assert products["best_sellers"]["by_revenue"]["sold_id"] == "MLB1"
    # margem por produto não existe sem custo e sem vínculo anúncio -> SKU
    assert all(row["margin"] is None and row["margin_status"] == "unavailable" for row in products["rows"])
    assert products["margin"]["status"] == "unavailable" and "SKU" in products["margin"]["reason"]
    assert "atribuição do Mercado Ads" in products["note"]
    focus = {item["id"]: item for item in body["focus"]}
    assert "mais vendido não é o que mais fatura" in focus["best-seller"]["title"]


def test_leaks_are_measured_with_evidence_and_the_estimate_is_labeled(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    # campanha que ficou em ROAS 4 contra objetivo 8: o excesso é gasto − receita ÷ objetivo
    publish(client, summary_workbook([summary_row(name="Camp A", start="2026-01-01", end="2026-01-31",
                                                  spend="50.00", revenue="200.00", drev="150.00", irev="50.00",
                                                  roas_target="8.00")]), "campanha.xlsx")
    # um anúncio gastou sem nenhuma venda atribuída, outro vendeu
    publish(client, ads_period(date(2026, 1, 1), date(2026, 1, 31),
                               ads_row("A", "MLB1", spend="30.00", revenue="0.00", direct_orders=0,
                                       indirect_orders=0, total_orders=0, direct_revenue="0.00",
                                       indirect_revenue="0.00"),
                               ads_row("A", "MLB2", spend="70.00", revenue="700.00", direct_revenue="700.00",
                                       indirect_revenue="0.00")), "ads_jan.xlsx")
    body = read(client)
    leaks = {leak["id"]: leak for leak in body["leaks"]}

    target = leaks["campaign-below-target"]
    assert target["basis"] == "observado" and target["value"] == "25.00"
    assert target["evidence"][0]["campaign"] == "Camp A" and target["evidence"][0]["roas_target"] == "8.00"

    zero = leaks["ads-without-sales"]
    assert zero["basis"] == "observado" and zero["value"] == "30.00"
    assert zero["evidence"][0]["ads"] == 1 and zero["evidence"][0]["share_pct"] == "30.0"

    # cancelados e devolvidos: zero declarado pela origem é valor, não ausência
    canceled = leaks["canceled-returned"]
    assert canceled["value"] == "0.00" and "Zero declarado" in canceled["text"]


def test_conversion_drop_between_closed_months_is_an_estimate(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, TRAFFIC, date(2026, 4, 1)), "desempenho.xlsx")
    body = read(client)
    leaks = {leak["id"]: leak for leak in body["leaks"]}
    drop = leaks["conversion-drop"]
    # fev converte 4,50% e mar 4,00%: a perda é estimada, e vem rotulada
    assert drop["basis"] == "estimado" and drop["unit"] == "money"
    assert Decimal(drop["value"]) > 0
    assert "daria cerca de" in drop["text"]


def test_campaign_heatmap_matrix_uses_closed_months_and_null_for_absent(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    publish(client, summary_workbook([
        summary_row(name="Camp A", start="2026-01-01", end="2026-01-31", spend="100.00",
                    revenue="800.00", drev="600.00", irev="200.00"),
        summary_row(name="Camp A", start="2026-02-01", end="2026-02-28", spend="300.00",
                    revenue="2400.00", drev="1800.00", irev="600.00"),
        summary_row(name="Camp B", start="2026-01-01", end="2026-01-31", spend="100.00",
                    revenue="800.00", drev="600.00", irev="200.00"),
        # abril não está entre os meses fechados da série: fica fora da matriz e do total
        summary_row(name="Camp A", start="2026-04-01", end="2026-04-30", spend="999.00",
                    revenue="7992.00", drev="5994.00", irev="1998.00"),
    ]), "campanha.xlsx")
    body = read(client)
    heat = body["campaign_heatmap"]
    assert heat["status"] == "ok" and heat["basis"] == "gasto do relatório de campanhas"
    assert [m["month"] for m in heat["months"]] == ["2026-01", "2026-02", "2026-03"]
    rows = {row["campaign"]: row for row in heat["rows"]}
    assert rows["Camp A"]["total"] == "400.00"
    cells_a = {c["month"]: c for c in rows["Camp A"]["cells"]}
    assert cells_a["2026-01"] == {"month": "2026-01", "spend": "100.00", "share_pct": "25.0"}
    assert cells_a["2026-02"]["share_pct"] == "75.0"
    # sem linha em março: célula ausente (null), nunca zero calculado
    assert cells_a["2026-03"]["spend"] is None and cells_a["2026-03"]["share_pct"] is None
    cells_b = {c["month"]: c for c in rows["Camp B"]["cells"]}
    assert cells_b["2026-02"]["spend"] is None
    assert heat["campaigns_total"] == 2 and "ausência, não zero" in heat["note"]


def test_market_share_and_seasonality_say_what_is_missing(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS), "negocio.xlsx")
    body = read(client)
    share = body["market_share"]
    assert share["status"] == "unavailable"
    assert "concorrente" in share["reason"] or "categoria" in share["reason"]
    assert share["what_would_be_needed"] and share["do_not_confuse"]
    assert body["trend"]["seasonality"]["how_to_fix"]


def test_trend_needs_three_closed_months(client: TestClient) -> None:
    publish(client, business_xlsx(BUSINESS[:2]), "negocio.xlsx")
    body = read(client)
    trend = body["trend"]
    assert trend["status"] == "insufficient_history" and trend["months_complete"] == 2
    assert trend["months_needed"] == 3 and "dois pontos" in trend["reason"]
    assert [point["month"] for point in trend["points"]] == ["2026-01", "2026-02"]
