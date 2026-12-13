"""Evolução da conta mês a mês: série, mês incompleto como limite, decomposição exata, quebra da intenção e Ads.

Planilhas sintéticas no formato exportado pelo Mercado Livre; nenhum dado real."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from hypothesis import given, settings
from hypothesis import strategies as st

from backend.app.analytics.account_trend import _compare, _decompose
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_business_report import business_xlsx
from tests.test_ml_traffic_report import daily_xlsx, monthly_full_xlsx

TRAFFIC_LIKE_FEB_MAR = [
    (2, 12_000, 900, 540, 500, 700, "54000.00"),
    (3, 8_000, 700, 320, 300, 420, "32000.00"),
]

# (mês, visitas, intenção, vendas, compradores, unidades, vendas brutas)
SERIES = [
    (6, 10000, 800, 300, 280, 390, "36000.00"),
    (7, 11000, 900, 330, 300, 420, "39600.00"),
    (8, 10500, 860, 320, 290, 400, "38400.00"),
    (9, 9000, 700, 250, 230, 320, "27500.00"),
    (10, 9200, 300, 260, 240, 330, "29900.00"),   # intenção cai para 1,25 compradores
    (11, 9100, 200, 270, 250, 340, "31000.00"),   # intenção abaixo dos compradores; exportado em 30/11
]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "trend.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str) -> None:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def trend(client: TestClient, query: str = "") -> dict:
    response = client.get(f"/api/v1/analytics/account-trend{query}")
    assert response.status_code == 200, response.text
    return response.json()


def test_without_report_says_what_to_export(client: TestClient) -> None:
    body = trend(client)
    assert body["status"] == "unavailable" and body["months"] == []
    assert "Desempenho dos produtos" in body["reason"]


def test_series_comparison_and_partial_month(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, SERIES, date(2026, 11, 30)), "desempenho.xlsx")
    body = trend(client)
    months = {m["month"]: m for m in body["months"]}
    assert body["coverage"] == {"from": "2026-06", "to": "2026-11", "months": 6, "complete": 5, "partial": ["2026-11"]}
    june = months["2026-06"]
    assert june["status"] == "complete" and june["conversion_pct"] == "3.00" and june["ticket"] == "120.00"
    assert june["price_per_unit"] == "92.31" and june["units_per_sale"] == "1.300"
    assert june["index"]["visits"] == "100.0"
    # intervalo de confiança de 95% (Wilson) da conversão: contém o ponto e não é simétrico por acidente
    assert Decimal(june["conversion_ci_low_pct"]) < Decimal(june["conversion_pct"]) < Decimal(june["conversion_ci_high_pct"])
    assert "conversion_ci" in body["rules"] and "Wilson" in body["rules"]["conversion_ci"]
    nov = months["2026-11"]
    # exportado no último dia: conversão fora (visitas e vendas param em horas diferentes), sem índice
    assert nov["status"] == "partial" and nov["conversion_pct"] is None and nov["index"] is None
    assert nov["conversion_ci_low_pct"] is None and nov["conversion_ci_high_pct"] is None
    assert "data final de hoje" in nov["partial_reason"]
    assert body["totals"]["gross"] == "202400.00" and body["totals"]["includes_partial"] is True
    # conversão do período só com meses completos, razão de somas: 1460 ÷ 49700
    assert body["totals"]["conversion_pct"] == "2.94"

    # padrão: último mês completo (out) contra o anterior (set)
    cmp = body["comparison"]
    assert (cmp["base"], cmp["target"], cmp["status"]) == ("2026-09", "2026-10", "ok")
    assert cmp["changes"]["gross"]["diff"] == "2400.00" and cmp["changes"]["gross"]["pct"] == "8.7"
    dec = cmp["decomposition"]
    assert dec["status"] == "ok" and [f["id"] for f in dec["factors"]] == [
        "visits", "conversion", "units_per_sale", "price_per_unit"]
    total = sum(Decimal(f["effect"]) for f in dec["factors"]) + Decimal(dec["rounding"])
    assert total == Decimal("2400.00") and abs(Decimal(dec["rounding"])) <= Decimal("0.02")

    # do pico (jul) ao último completo (out)
    assert (body["from_peak"]["base"], body["from_peak"]["target"]) == ("2026-07", "2026-10")
    texts = " ".join(i["text"] for i in body["insights"])
    assert "O maior mês foi jul/26" in texts and "A decomposição separa as contas; não diz a causa." in texts
    # nov incompleto contra out: só limite inferior, sem razões nem decomposição
    assert "nov/26 (incompleto) já soma pelo menos" in texts


def test_business_report_fills_the_month_the_traffic_report_does_not_cover(client: TestClient) -> None:
    # evolução do negócio cobre jan–mar; o desempenho dos produtos, só fev–mar. Janeiro entra pela outra
    # fonte, com a origem declarada — e o contrato da tela precisa aceitar source="negocio".
    publish(client, business_xlsx(), "negocio.xlsx")
    publish(client, monthly_full_xlsx(2026, TRAFFIC_LIKE_FEB_MAR, date(2026, 4, 1)), "desempenho.xlsx")
    body = trend(client)
    months = {m["month"]: m for m in body["months"]}
    january = months["2026-01"]
    assert january["source"] == "negocio" and january["status"] == "complete"
    assert january["gross"] == "45000.00" and january["sales_count"] == "450"
    assert january["conversion_pct"] == "4.50"
    assert Decimal(january["conversion_ci_low_pct"]) < Decimal("4.50") < Decimal(january["conversion_ci_high_pct"])
    assert months["2026-02"]["source"] == "mes"
    assert "Evolução do negócio" in body["source"]["label"]
    assert "jan/26" in body["source"]["note"]


def test_comparison_with_partial_month_is_a_bound(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, SERIES, date(2026, 11, 30)), "desempenho.xlsx")
    lower = trend(client, "?base=2026-10&target=2026-11")["comparison"]
    assert lower["status"] == "partial" and lower["bound"] == "lower"
    assert lower["changes"]["gross"]["bound"] == "lower" and lower["changes"]["conversion_pct"] is None
    assert lower["decomposition"]["status"] == "unavailable"
    upper = trend(client, "?base=2026-11&target=2026-10")["comparison"]
    assert upper["bound"] == "upper" and upper["changes"]["gross"]["bound"] == "upper"


def test_intent_break_is_detected_and_flagged(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, SERIES, date(2026, 11, 30)), "desempenho.xlsx")
    body = trend(client)
    status = {m["month"]: m["intent_status"] for m in body["months"]}
    # razão intenção ÷ compradores: 2,86 / 3,0 / 2,97 / 3,04 / 1,25 / 0,8 → quebra em outubro (< 75% da mediana)
    assert body["intent"] == {"break_from": "2026-10", "below_buyers": ["2026-11"]}
    assert status["2026-09"] == "ok" and status["2026-10"] == "series_break" and status["2026-11"] == "below_buyers"
    assert any(i["id"] == "intent" for i in body["insights"])


def test_ads_only_with_full_month_and_bound_when_sales_partial(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, SERIES, date(2026, 11, 30)), "desempenho.xlsx")
    # Ads de outubro inteiro e de novembro inteiro
    publish(client, ads_period(date(2026, 10, 1), date(2026, 10, 31), ads_row("A", "MLB1", spend="598.00", revenue="8970.00", direct_revenue="8970.00", indirect_revenue="0")),
            "ads_out.xlsx")
    publish(client, ads_period(date(2026, 11, 1), date(2026, 11, 30), ads_row("A", "MLB1", spend="620.00", revenue="9300.00", direct_revenue="9300.00", indirect_revenue="0")),
            "ads_nov.xlsx")
    months = {m["month"]: m for m in trend(client)["months"]}
    oct_ads = months["2026-10"]["ads"]
    assert oct_ads["status"] == "complete" and oct_ads["bound"] is None
    assert oct_ads["tacos_gross"] == "2.00" and oct_ads["ads_share_pct"] == "30.00" and oct_ads["acos"] == "6.67"
    nov_ads = months["2026-11"]["ads"]
    # vendas brutas de novembro incompletas: TACOS é o máximo
    assert nov_ads["bound"] == "upper" and nov_ads["tacos_gross"] == "2.00"
    assert months["2026-09"]["ads"] is None


def test_ads_report_crossing_the_month_is_not_split(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, SERIES, date(2026, 11, 30)), "desempenho.xlsx")
    publish(client, ads_period(date(2026, 10, 15), date(2026, 11, 14), ads_row("A", "MLB1", spend="100.00")), "ads.xlsx")
    months = {m["month"]: m for m in trend(client)["months"]}
    ads = months["2026-11"]["ads"]
    assert ads["status"] == "crosses_month" and ads["spend"] is None and "cruza a virada" in ads["note"]
    # outubro também: o gasto não é dividido nem some sem aviso
    assert months["2026-10"]["ads"]["status"] == "crosses_month" and months["2026-10"]["ads"]["tacos_gross"] is None


def test_daily_report_fills_a_month_only_when_it_covers_every_day(client: TestClient) -> None:
    # dezembro completo por dia (exportado em 01/01, que fica incompleto e de fora) e novembro só até 20
    publish(client, daily_xlsx(date(2026, 12, 1), date(2027, 1, 1), visits=1000, sales=30), "dias_dez.xlsx")
    publish(client, daily_xlsx(date(2026, 11, 1), date(2026, 11, 20), visits=1000, sales=30), "dias_nov.xlsx")
    months = {m["month"]: m for m in trend(client)["months"]}
    assert months["2026-12"]["source"] == "dia" and months["2026-12"]["status"] == "complete"
    assert months["2026-12"]["visits_unique"] == "31000" and months["2026-12"]["conversion_pct"] == "3.00"
    assert months["2026-11"]["status"] == "partial" and months["2026-11"]["days_covered"] == 19


def test_invalid_month_parameter_is_rejected(client: TestClient) -> None:
    assert client.get("/api/v1/analytics/account-trend?target=2026-13").status_code == 422
    assert client.get("/api/v1/analytics/account-trend?base=nov").status_code == 422


def _month(visits: int, sales: int, units: int, gross: str) -> dict:
    return {"month": "2026-01", "label": "jan/26", "complete": True, "partial_reason": None,
            "visits_unique": Decimal(visits), "sales_count": Decimal(sales), "units": Decimal(units),
            "gross": Decimal(gross), "conversion_pct": None, "ticket": None, "price_per_unit": None,
            "units_per_sale": None}


positive = st.integers(min_value=1, max_value=200_000)


@settings(max_examples=200, deadline=None)
@given(v0=positive, v1=positive, s0=st.integers(1, 5000), s1=st.integers(1, 5000), extra0=st.integers(0, 3000),
       extra1=st.integers(0, 3000), g0=st.integers(100, 10**8), g1=st.integers(100, 10**8))
def test_decomposition_effects_add_up_to_the_change(v0: int, v1: int, s0: int, s1: int, extra0: int, extra1: int,
                                                    g0: int, g1: int) -> None:
    base = _month(v0, s0, s0 + extra0, f"{g0 / 100:.2f}")
    target = _month(v1, s1, s1 + extra1, f"{g1 / 100:.2f}")
    dec = _decompose(base, target)
    effects = sum(Decimal(f["effect"]) for f in dec["factors"])
    change = Decimal(dec["change"])
    # LMDI não deixa resíduo de interação: só o arredondamento dos 4 efeitos em centavos
    assert effects + Decimal(dec["rounding"]) == change
    assert abs(Decimal(dec["rounding"])) <= Decimal("0.02")


def test_decomposition_without_units_uses_ticket_and_equal_months_have_zero_effects() -> None:
    base = _month(1000, 30, 40, "3000.00")
    base["units"] = None
    same = dict(base)
    dec = _decompose(base, same)
    assert [f["id"] for f in dec["factors"]] == ["visits", "conversion", "ticket"]
    assert all(Decimal(f["effect"]) == 0 for f in dec["factors"]) and dec["change"] == "0.00"
    assert _compare(None, base) is None


def test_story_without_sales_points_to_the_account_trend(client: TestClient) -> None:
    publish(client, monthly_full_xlsx(2026, SERIES, date(2026, 11, 30)), "desempenho.xlsx")
    body = client.get("/api/v1/management/story?month=2026-10").json()
    assert body["status"] == "empty" and body["alternative"] == "account-trend"
    assert "Evolução da conta" in body["message"]
