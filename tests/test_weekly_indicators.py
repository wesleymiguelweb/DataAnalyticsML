"""Indicadores por semana a partir do relatório semanal de campanha (e do faturamento da loja).

Regras fixadas aqui:
* só semanas completas; semana curta é listada à parte;
* grandezas aditivas são somadas entre campanhas; razões (CTR, CPC, CVR, ACOS, ROAS, TACOS) saem da razão das somas;
* denominador zero ou valor ausente em qualquer campanha da semana deixa o indicador indisponível, nunca zero;
* variação: percentual para valores e razões em multiplicador, pontos para percentuais; sem base anterior, nada;
* o faturamento da loja só entra nas semanas que o chamador marca como completas.
"""

from __future__ import annotations

from decimal import Decimal

from backend.app.analytics.weekly_indicators import weekly_indicators
from tests.test_campaign_diagnosis import MONDAYS, row

D = Decimal


def values(result: dict, indicator: str) -> list[str | None]:
    return next(i for i in result["indicators"] if i["id"] == indicator)["values"]


def changes(result: dict, indicator: str) -> list[str | None]:
    return next(i for i in result["indicators"] if i["id"] == indicator)["changes"]


def metrics(campaign: str, week: int, *, spend, revenue, impressions, clicks, orders="0", **kw) -> dict:
    return {**row(campaign, week, spend=spend, revenue=revenue, impressions=impressions, **kw),
            "clicks": str(clicks), "orders": str(orders)}


def test_additive_values_are_summed_across_campaigns_per_week() -> None:
    rows = [metrics("A", 0, spend="100.00", revenue="1000.00", impressions=10_000, clicks=100, orders=5),
            metrics("B", 0, spend="50.00", revenue="150.00", impressions=2_000, clicks=20, orders=1)]
    result = weekly_indicators(rows)
    assert result["status"] == "ok" and [w["from"] for w in result["weeks"]] == [MONDAYS[0]]
    assert values(result, "spend") == ["150.00"] and values(result, "attributed_revenue") == ["1150.00"]
    assert values(result, "impressions") == ["12000"] and values(result, "clicks") == ["120"] and values(result, "orders") == ["6"]


def test_ratios_come_from_the_sums_not_from_an_average_of_ratios() -> None:
    rows = [metrics("A", 0, spend="100.00", revenue="1000.00", impressions=10_000, clicks=100, orders=5),   # ROAS 10, CTR 1%
            metrics("B", 0, spend="50.00", revenue="150.00", impressions=2_000, clicks=20, orders=1)]       # ROAS 3, CTR 1%
    result = weekly_indicators(rows)
    assert values(result, "roas") == ["7.67"]           # 1150 / 150, não (10 + 3) / 2
    assert values(result, "acos") == ["13.04"]          # 150 / 1150 x 100
    assert values(result, "ctr") == ["1.00"] and values(result, "cpc") == ["1.25"] and values(result, "cvr") == ["5.00"]


def test_zero_denominators_are_unavailable_not_zero() -> None:
    rows = [metrics("A", 0, spend="0", revenue="0", impressions=0, clicks=0)]
    result = weekly_indicators(rows)
    for indicator in ("roas", "acos", "ctr", "cpc", "cvr"):
        assert values(result, indicator) == [None], indicator
    assert values(result, "spend") == ["0.00"]            # soma zero é soma, não ausência


def test_a_missing_value_in_any_campaign_makes_the_week_unavailable() -> None:
    rows = [metrics("A", 0, spend="100.00", revenue="1000.00", impressions=10_000, clicks=100),
            {**metrics("B", 0, spend="50.00", revenue="150.00", impressions=2_000, clicks=20), "spend": None}]
    result = weekly_indicators(rows)
    assert values(result, "spend") == [None] and values(result, "roas") == [None] and values(result, "acos") == [None]
    assert values(result, "attributed_revenue") == ["1150.00"]      # o que não depende do gasto continua


def test_partial_weeks_are_left_out_and_listed() -> None:
    rows = [metrics("A", 0, spend="20.00", revenue="200.00", impressions=100, clicks=1),
            metrics("A", 1, spend="10.00", revenue="100.00", impressions=100, clicks=1, days=3)]
    result = weekly_indicators(rows)
    assert [w["from"] for w in result["weeks"]] == [MONDAYS[0]]
    assert result["excluded_partial"] == [{"from": MONDAYS[1], "to": "2026-11-11", "days": 3}]
    assert values(result, "spend") == ["20.00"]                      # a semana curta não entra na conta


def test_a_short_period_older_than_the_window_is_not_worth_a_notice() -> None:
    rows = [metrics("A", 0, spend="10.00", revenue="100.00", impressions=100, clicks=1, days=3),
            metrics("A", 1, spend="20.00", revenue="200.00", impressions=100, clicks=1)]
    assert weekly_indicators(rows)["excluded_partial"] == []


def test_only_the_latest_weeks_are_returned_in_order() -> None:
    rows = [metrics("A", i, spend="10.00", revenue="100.00", impressions=100, clicks=1) for i in range(5)]
    result = weekly_indicators(rows, weeks=3)
    assert [w["from"] for w in result["weeks"]] == MONDAYS[2:]


def test_change_is_percent_for_values_and_points_for_percentages() -> None:
    rows = [metrics("A", 0, spend="100.00", revenue="1000.00", impressions=10_000, clicks=100),
            metrics("A", 1, spend="150.00", revenue="1200.00", impressions=10_000, clicks=200)]
    result = weekly_indicators(rows)
    assert changes(result, "spend") == [None, "50.00"]          # +50%
    assert changes(result, "ctr") == [None, "1.00"]             # 1% -> 2%: +1 ponto
    assert changes(result, "roas") == [None, "-20.00"]          # 10 -> 8: -20%


def test_no_change_without_a_previous_value_or_with_a_zero_base() -> None:
    rows = [metrics("A", 0, spend="0", revenue="0", impressions=0, clicks=0), metrics("A", 1, spend="10.00", revenue="100.00", impressions=100, clicks=1)]
    result = weekly_indicators(rows)
    assert changes(result, "spend") == [None, None]              # base zero: variação percentual não existe
    assert changes(result, "ctr") == [None, None]                # semana anterior indisponível


def test_store_gross_sales_and_tacos_only_for_weeks_marked_complete() -> None:
    rows = [metrics("A", 0, spend="100.00", revenue="1000.00", impressions=10_000, clicks=100),
            metrics("A", 1, spend="200.00", revenue="1000.00", impressions=10_000, clicks=100)]
    result = weekly_indicators(rows, sales_gross={MONDAYS[1]: D("10000.00")})
    assert values(result, "gross_sales") == [None, "10000.00"]
    assert values(result, "tacos") == [None, "2.00"]             # 200 / 10000


def test_no_sales_argument_means_no_store_indicators() -> None:
    result = weekly_indicators([metrics("A", 0, spend="1.00", revenue="1.00", impressions=1, clicks=1)])
    assert values(result, "gross_sales") == [None] and values(result, "tacos") == [None]


def test_each_indicator_declares_unit_and_which_direction_is_better() -> None:
    result = weekly_indicators([metrics("A", 0, spend="1.00", revenue="1.00", impressions=1, clicks=1)])
    meta = {i["id"]: (i["unit"], i["better"]) for i in result["indicators"]}
    assert meta["roas"] == ("multiple", "up") and meta["acos"] == ("percent", "down") and meta["ctr"] == ("percent", "up")
    assert meta["spend"] == ("currency", None) and meta["impressions"] == ("count", None) and meta["tacos"] == ("percent", "down")


def test_no_complete_week_returns_no_data() -> None:
    assert weekly_indicators([metrics("A", 0, spend="1", revenue="1", impressions=1, clicks=1, days=2)])["status"] == "sem_dados"
    assert weekly_indicators([])["status"] == "sem_dados"
