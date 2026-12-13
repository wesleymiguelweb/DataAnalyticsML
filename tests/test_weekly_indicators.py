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

from backend.app.analytics import ads_weeks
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


def indicator(result: dict, ident: str) -> dict:
    return next(i for i in result["indicators"] if i["id"] == ident)


def month_blocks() -> list[dict]:
    # Caso real: o relatório de campanha pode vir em blocos de mês-calendário (aqui 19, 31, 30 e 11 dias), não em semanas.
    # A primeira e a última não são meses inteiros (o relatório começa e termina no meio do mês).
    return [
        metrics("A", 0, spend="190.00", revenue="1900.00", impressions=19_000, clicks=190, start="2026-09-12", days=19),
        metrics("A", 0, spend="310.00", revenue="3100.00", impressions=31_000, clicks=310, start="2026-10-01", days=31),
        metrics("A", 0, spend="300.00", revenue="6000.00", impressions=30_000, clicks=300, start="2026-11-01", days=30),
        metrics("A", 0, spend="110.00", revenue="2200.00", impressions=11_000, clicks=110, start="2026-12-01", days=11),
    ]


def test_regular_weeks_are_flagged_regular_and_all_comparable() -> None:
    rows = [metrics("A", i, spend="10.00", revenue="100.00", impressions=100, clicks=1) for i in range(3)]
    result = weekly_indicators(rows)
    assert result["regular"] is True
    assert [w["days"] for w in result["weeks"]] == [7, 7, 7]
    assert [w["comparable_with_previous"] for w in result["weeks"]] == [False, True, True]


def test_periods_that_are_not_weeks_are_flagged_and_show_their_length() -> None:
    result = weekly_indicators(month_blocks())
    assert result["regular"] is False
    assert [w["days"] for w in result["weeks"]] == [19, 31, 30, 11]


def test_totals_compare_only_between_comparable_periods_but_ratios_always_do() -> None:
    result = weekly_indicators(month_blocks())
    # 19 × 31 dias e 30 × 11 dias: o total cresce com os dias, então não há variação. Out × nov são dois meses inteiros.
    assert [w["comparable_with_previous"] for w in result["weeks"]] == [False, False, True, False]
    assert changes(result, "spend") == [None, None, "-3.23", None]                  # 310 -> 300
    assert changes(result, "attributed_revenue") == [None, None, "93.55", None]     # 3100 -> 6000
    # A razão das somas não depende da duração: ROAS e ACOS comparam sempre.
    assert changes(result, "roas") == [None, "0.00", "100.00", "0.00"]               # 10x, 10x, 20x, 20x
    assert changes(result, "acos") == [None, "0.00", "-5.00", "0.00"]                # 10%, 10%, 5%, 5%


def test_additive_indicators_carry_a_per_day_average_and_ratios_do_not() -> None:
    result = weekly_indicators(month_blocks())
    revenue = indicator(result, "attributed_revenue")
    assert revenue["additive"] is True
    assert revenue["per_day"] == ["100.00", "100.00", "200.00", "200.00"]            # 1900/19, 3100/31, 6000/30, 2200/11
    roas = indicator(result, "roas")
    assert roas["additive"] is False and roas["per_day"] is None


def test_store_gross_sales_never_attach_to_a_period_that_is_not_a_week() -> None:
    # `sales_gross` é por semana (segunda a domingo): um bloco de 31 dias que começa numa segunda não herda 7 dias de vendas.
    rows = [metrics("A", 0, spend="310.00", revenue="3100.00", impressions=31_000, clicks=310, start=MONDAYS[0], days=31)]
    result = weekly_indicators(rows, sales_gross={MONDAYS[0]: D("7000.00")})
    assert values(result, "gross_sales") == [None] and values(result, "tacos") == [None]


def test_each_indicator_declares_unit_and_which_direction_is_better() -> None:
    result = weekly_indicators([metrics("A", 0, spend="1.00", revenue="1.00", impressions=1, clicks=1)])
    meta = {i["id"]: (i["unit"], i["better"]) for i in result["indicators"]}
    assert meta["roas"] == ("multiple", "up") and meta["acos"] == ("percent", "down") and meta["ctr"] == ("percent", "up")
    assert meta["spend"] == ("currency", None) and meta["impressions"] == ("count", None) and meta["tacos"] == ("percent", "down")


def test_no_complete_week_returns_no_data() -> None:
    assert weekly_indicators([metrics("A", 0, spend="1", revenue="1", impressions=1, clicks=1, days=2)])["status"] == "sem_dados"
    assert weekly_indicators([])["status"] == "sem_dados"


def test_campaigns_missing_from_the_campaign_report_come_from_placements() -> None:
    def campaign(week: str, name: str, spend: str) -> dict:
        return {"week_from": week, "week_to": "x", "campaign_name": name, "partial_week": False, "period_days": 7,
                "spend": spend, "revenue": "100", "clicks": 10, "impressions": 100, "orders": 1}

    def placement(week: str, name: str, spend: str, *, days: int = 7, revenue: str | None = "50") -> dict:
        return {"week_from": week, "week_to": "x", "campaign_name": name, "partial_week": days < 7, "days_covered": days,
                "spend": spend, "revenue": revenue, "clicks": 5, "impressions": 50, "orders": 1}

    rows, filled = ads_weeks.merge(
        [campaign("2026-11-02", "Opeco [A]", "307.35")],
        [placement("2026-11-02", "opeco  [a]", "150.00"), placement("2026-11-02", "Opeco [A]", "154.03"),  # já no de campanha
         placement("2026-11-02", "11.11", "100.00"), placement("2026-11-02", "11.11", "77.40"),            # encerrada
         placement("2026-10-26", "Aiká [A]", "2.29"),                                                     # semana sem campanha
         placement("2026-11-23", "Rofer [A]", "92.77", days=4),                                           # semana curta
         placement("2026-11-09", "Toyng [B]", "10.00", revenue=None)],                                    # receita ausente
    )
    spend = {(r["week_from"], r["campaign_name"]): r["spend"] for r in rows}
    assert spend[("2026-11-02", "Opeco [A]")] == "307.35"  # nunca soma os dois relatórios da mesma campanha
    assert spend[("2026-11-02", "11.11")] == "177.40" and ("2026-11-23", "Rofer [A]") not in spend
    assert next(r for r in rows if r["campaign_name"] == "Toyng [B]")["revenue"] is None  # ausente não vira zero
    assert filled["2026-11-02"] == {"whole_week": False, "campaigns": [{"campaign": "11.11", "spend": "177.40"}]}
    assert filled["2026-10-26"]["whole_week"] is True
    result = weekly_indicators(rows, weeks=8)
    spend_row = next(i for i in result["indicators"] if i["id"] == "spend")
    weeks = [w["from"] for w in result["weeks"]]
    assert spend_row["values"][weeks.index("2026-11-02")] == "484.75"
