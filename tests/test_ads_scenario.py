"""Cenário de Ads: melhor cenário estimado do que a verba extra poderia render, nunca previsão.

Regras fixadas aqui:
* só campanha-semana que perdeu impressões por orçamento (mesmo limite de ``campaign_share``) entra;
* extra de impressões = impressões ganhas x perda por orçamento / participação ganha; gasto e receita extras
  mantêm a eficiência da própria semana (por isso é teto, não previsão);
* sem participação calculada ou com participação ganha zero a conta não é feita (nunca vira zero);
* semana curta fica fora; só as últimas N semanas completas;
* o total "acima do objetivo" separa campanhas cujo retorno já passou do ROAS objetivo.
"""

from __future__ import annotations

from decimal import Decimal

from backend.app.analytics.ads_scenario import ads_scenario
from tests.test_campaign_diagnosis import MONDAYS, row

D = Decimal


def limited(campaign="A", week=0, **kw):
    # perdeu 30 por orçamento, ganhou 40 de participação
    return row(campaign, week, lost_budget=30, lost_rank=30, **kw)


def test_extra_spend_and_revenue_scale_by_lost_over_won_share() -> None:
    result = ads_scenario([limited(spend="100.00", revenue="1000.00")])
    assert result["kind"] == "teto_otimista" and result["status"] == "ok"
    campaign = result["campaigns"][0]
    assert campaign["extra_spend"] == "75.00" and campaign["extra_revenue"] == "750.00"
    assert result["totals"]["extra_spend"] == "75.00" and result["totals"]["extra_revenue"] == "750.00"


def test_rows_below_the_budget_limit_add_nothing() -> None:
    result = ads_scenario([row("A", 0, lost_budget=14, lost_rank=10), row("A", 1, lost_budget=0, lost_rank=90)])
    assert result["status"] == "sem_limite_por_orcamento" and result["campaigns"] == []
    assert result["totals"]["extra_spend"] == "0.00" and result["totals"]["budget_limited_rows"] == 0


def test_limit_is_inclusive_at_15_points() -> None:
    result = ads_scenario([row("A", 0, lost_budget=15, lost_rank=0, spend="100.00", revenue="500.00")])
    assert result["campaigns"][0]["weeks_limited"] == 1 and result["campaigns"][0]["extra_spend"] == "17.65"   # 100 x 15 / 85


def test_zero_won_share_is_skipped_and_counted_not_treated_as_infinite() -> None:
    result = ads_scenario([row("A", 0, lost_budget=60, lost_rank=40)])   # ganhou 0
    assert result["campaigns"] == [] and result["totals"]["skipped_no_base"] == 1


def test_rows_without_share_are_left_out_and_counted() -> None:
    result = ads_scenario([row("A", 0, lost_budget=None, lost_rank=None), limited("A", 1)])
    assert result["totals"]["rows_without_share"] == 1 and result["totals"]["budget_limited_rows"] == 1


def test_partial_weeks_are_not_used() -> None:
    result = ads_scenario([limited("A", 0, days=3), limited("A", 1)])
    assert result["totals"]["budget_limited_rows"] == 1


def test_only_the_last_weeks_enter_the_window() -> None:
    rows = [limited("A", i) for i in range(5)]
    result = ads_scenario(rows, weeks=2)
    assert result["weeks_used"] == 2 and result["totals"]["budget_limited_rows"] == 2
    assert result["per_week"]["extra_spend"] == "75.00"      # média por semana da janela, não total


def test_per_week_divides_by_the_weeks_in_the_window_not_by_the_number_of_periods() -> None:
    # Relatório em blocos de mês (31 e 30 dias): 150,00 de extra em 61 dias são 8,71 semanas, não 2 "semanas".
    october = limited("A", spend="100.00", revenue="1000.00", start="2026-10-01", days=31)    # extra 75,00 / 750,00
    november = limited("A", spend="100.00", revenue="1000.00", start="2026-11-01", days=30)   # extra 75,00 / 750,00
    result = ads_scenario([october, november])
    assert result["weeks_used"] == 2 and result["days_used"] == 61
    assert result["totals"]["extra_spend"] == "150.00"
    assert result["per_week"]["extra_spend"] == "17.21"       # 150 ÷ (61 ÷ 7); dividir por 2 períodos daria 75,00
    assert result["per_week"]["extra_revenue"] == "172.13"    # 1500 ÷ (61 ÷ 7)


def test_weekly_windows_keep_the_plain_average_and_report_the_days() -> None:
    result = ads_scenario([limited("A", i) for i in range(3)], weeks=3)
    assert result["days_used"] == 21 and result["per_week"]["extra_spend"] == "75.00"
    assert ads_scenario([])["days_used"] == 0


def test_campaigns_below_the_roas_target_are_split_from_the_eligible_total() -> None:
    good = limited("Boa", 0, spend="100.00", revenue="1500.00", target="10")        # ROAS 15 >= 10
    bad = limited("Ruim", 0, spend="100.00", revenue="500.00", target="10")         # ROAS 5 < 10
    result = ads_scenario([good, bad])
    by_name = {c["campaign"]: c for c in result["campaigns"]}
    assert by_name["Boa"]["above_target"] is True and by_name["Ruim"]["above_target"] is False
    assert result["totals"]["extra_revenue"] == "1500.00"                              # 1500*.75 + 500*.75
    assert result["totals"]["extra_revenue_above_target"] == "1125.00"


def test_campaign_without_target_is_not_counted_as_above_target() -> None:
    result = ads_scenario([limited("A", 0, target=None)])
    assert result["campaigns"][0]["above_target"] is None
    assert result["totals"]["extra_revenue_above_target"] == "0.00"


def test_share_of_spend_in_budget_limited_weeks_shows_whether_budget_is_the_bottleneck() -> None:
    rows = [limited("A", 0, spend="10.00"), row("B", 0, spend="90.00", lost_budget=0, lost_rank=90)]
    assert ads_scenario(rows)["totals"]["budget_limited_spend_pct"] == "10.0"


def test_assumptions_are_stated_and_nothing_is_called_a_forecast() -> None:
    result = ads_scenario([limited()])
    text = " ".join(result["assumptions"]).lower()
    assert "mesma eficiência" in text and "não é previsão" in text and "não é lucro" in text


def test_no_rows_returns_empty_status() -> None:
    assert ads_scenario([])["status"] == "empty"


def test_window_uses_the_latest_weeks_not_the_oldest() -> None:
    old_limited = [limited("A", 0), limited("A", 1)]
    recent_clean = [row("A", i, lost_budget=0, lost_rank=90) for i in (2, 3, 4)]
    result = ads_scenario(old_limited + recent_clean, weeks=3)
    assert result["status"] == "sem_limite_por_orcamento" and result["period"]["from"] == MONDAYS[2]
