"""Projeção do fechamento do mês e meta semanal.

Regras fixadas aqui:
* walk-forward: a projeção de um corte só usa dados até o corte (nada do futuro);
* baseline ingênuo (ritmo do mês) e acerto medido; o método do dia da semana só é usado se bater o baseline;
* sem histórico, com dia faltando ou com poucos testes: ``insufficient_history`` com motivo, nunca número sem base;
* a faixa é o erro medido no backtest, não uma garantia; datas promocionais viram aviso;
* dinheiro em Decimal, sem float; meta semanal soma exatamente o que falta para a meta.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from backend.app.analytics.projection import backtest, goal_pace, month_end_projection

D = Decimal


def series(start: str, end: str, value=lambda d: D(100)) -> dict[date, Decimal]:
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    return {first + timedelta(days=i): D(value(first + timedelta(days=i))) for i in range((last - first).days + 1)}


def weekday_pattern(d: date) -> Decimal:
    return D(200) if d.weekday() == 0 else D(100)  # segunda vale o dobro


AS_OF = date(2026, 12, 8)  # terça; dezembro em andamento


# --------------------------------------------------------------------------- caso base

def test_constant_series_projects_the_exact_total_and_does_not_claim_to_beat_the_baseline() -> None:
    daily = series("2026-08-01", "2026-12-08")
    result = month_end_projection(daily, as_of=AS_OF)
    assert result["status"] == "ok" and result["month"] == "2026-12"
    assert result["actual_to_date"] == "800.00" and result["days_elapsed"] == 8 and result["days_remaining"] == 23
    assert result["projection"]["central"] == "3100.00"          # 31 dias x 100
    assert result["backtest"]["beats_baseline"] is False         # empate não é vitória
    assert result["projection"]["method"] == "ritmo_do_mes"      # sem vitória, usa o simples


def test_weekday_pattern_is_learned_and_beats_the_run_rate() -> None:
    daily = series("2026-08-01", "2026-12-08", weekday_pattern)
    result = month_end_projection(daily, as_of=AS_OF)
    assert result["backtest"]["beats_baseline"] is True and result["projection"]["method"] == "dia_da_semana"
    expected = sum(weekday_pattern(date(2026, 12, d)) for d in range(1, 32))
    assert D(result["projection"]["central"]) == expected
    assert D(result["backtest"]["mape"]["dia_da_semana"]) < D(result["backtest"]["mape"]["ritmo_do_mes"])


def test_projection_band_is_the_measured_backtest_error_not_a_guarantee() -> None:
    daily = series("2026-08-01", "2026-12-08", lambda d: 100 + (d.day % 5) * 20 + (d.month % 2) * 40)
    result = month_end_projection(daily, as_of=AS_OF)
    p, mape = result["projection"], D(result["projection"]["error_band_pct"])
    central = D(p["central"])
    assert D(p["low"]) == (central * (1 - mape / 100)).quantize(D("0.01"))
    assert D(p["high"]) == (central * (1 + mape / 100)).quantize(D("0.01"))
    assert "worst_pct" in result["backtest"] and result["backtest"]["tests"] >= 6


def test_money_comes_back_as_two_decimal_strings() -> None:
    result = month_end_projection(series("2026-08-01", "2026-12-08", weekday_pattern), as_of=AS_OF)
    for value in (result["actual_to_date"], result["projection"]["central"], result["projection"]["low"], result["projection"]["high"]):
        assert isinstance(value, str) and len(value.split(".")[1]) == 2


# --------------------------------------------------------------------------- walk-forward

def test_a_cut_never_sees_days_after_the_cut() -> None:
    base = series("2026-08-01", "2026-11-30", weekday_pattern)
    future_changed = {d: (v * 50 if d >= date(2026, 9, 8) else v) for d, v in base.items()}   # tudo depois do corte de 7/9 muda
    first = next(r for r in backtest(base) if r["month"] == "2026-09" and r["cut_day"] == 7)
    second = next(r for r in backtest(future_changed) if r["month"] == "2026-09" and r["cut_day"] == 7)
    assert first["dia_da_semana"] == second["dia_da_semana"] and first["ritmo_do_mes"] == second["ritmo_do_mes"]


def test_backtest_covers_only_fully_observed_months_with_enough_history_before_the_cut() -> None:
    rows = backtest(series("2026-08-01", "2026-12-08"))
    assert {r["month"] for r in rows} == {"2026-09", "2026-10", "2026-11"}   # agosto não tem 28 dias antes; dezembro não fechou
    assert {r["cut_day"] for r in rows} == {7, 14, 21} and len(rows) == 9


def test_backtest_rows_carry_projected_actual_and_error() -> None:
    row = backtest(series("2026-08-01", "2026-11-30"))[0]
    assert {"month", "cut_day", "actual", "dia_da_semana", "ritmo_do_mes", "mes_anterior"} <= row.keys()
    assert row["month"] == "2026-09" and row["actual"] == "3000.00"


# --------------------------------------------------------------------------- sem base suficiente

def test_short_history_is_insufficient_and_gives_no_validated_projection() -> None:
    result = month_end_projection(series("2026-11-10", "2026-12-08"), as_of=AS_OF)
    assert result["status"] == "insufficient_history" and result["projection"] is None
    assert "histórico" in result["reason"].lower()
    assert result["run_rate"]["central"] is not None and result["run_rate"]["validated"] is False


def test_missing_days_make_it_insufficient_instead_of_being_read_as_zero() -> None:
    daily = series("2026-08-01", "2026-12-08")
    del daily[date(2026, 11, 20)]
    result = month_end_projection(daily, as_of=AS_OF)
    assert result["status"] == "insufficient_history" and "sem registro" in result["reason"].lower()


def test_two_months_of_history_are_not_enough_to_validate() -> None:
    result = month_end_projection(series("2026-10-01", "2026-12-08"), as_of=AS_OF)
    assert result["status"] == "insufficient_history"


# --------------------------------------------------------------------------- avisos e crescimento

def test_promotional_months_carry_a_warning_the_model_cannot_learn_them() -> None:
    result = month_end_projection(series("2026-08-01", "2026-12-08"), as_of=AS_OF)
    assert any("datas promocionais" in c.lower() for c in result["caveats"])
    quiet = month_end_projection(series("2026-03-01", "2026-07-08"), as_of=date(2026, 7, 8))
    assert not any("datas promocionais" in c.lower() for c in quiet["caveats"])


def test_early_month_warns_that_the_test_only_measured_cuts_from_day_7() -> None:
    result = month_end_projection(series("2026-08-01", "2026-12-03"), as_of=date(2026, 12, 3))
    assert any("dia 7" in c for c in result["caveats"])


def test_growth_is_measured_against_the_previous_complete_month() -> None:
    result = month_end_projection(series("2026-08-01", "2026-12-08"), as_of=AS_OF)
    assert result["previous_month"] == {"month": "2026-11", "total": "3000.00"}
    assert result["growth_vs_previous_pct"] == "3.3"  # 3100 contra 3000


def test_last_day_of_a_month_projects_the_next_month_from_zero_actual() -> None:
    result = month_end_projection(series("2026-08-01", "2026-11-30", weekday_pattern), as_of=date(2026, 11, 30))
    assert result["month"] == "2026-12" and result["actual_to_date"] == "0.00" and result["days_elapsed"] == 0
    assert result["baselines"]["ritmo_do_mes"] is None


# --------------------------------------------------------------------------- meta e semanas

def _projection():
    return month_end_projection(series("2026-08-01", "2026-12-08", weekday_pattern), as_of=AS_OF)


def test_without_a_goal_only_the_weekly_projection_is_shown() -> None:
    pace = goal_pace(_projection(), target=None)
    assert pace["status"] == "sem_meta" and all(w["required"] is None for w in pace["weeks"])
    assert sum(D(w["projected"]) for w in pace["weeks"]) == D(_projection()["projection"]["central"]) - D(_projection()["actual_to_date"])


def test_weekly_targets_add_up_to_exactly_what_is_missing_for_the_goal() -> None:
    projection = _projection()
    pace = goal_pace(projection, target=D(5000))
    missing = D(5000) - D(projection["actual_to_date"])
    assert pace["status"] == "ok" and D(pace["remaining_to_goal"]) == missing
    assert sum(D(w["required"]) for w in pace["weeks"]) == missing


def test_pace_says_whether_the_projection_reaches_the_goal_and_by_how_much() -> None:
    projection = _projection()
    central = D(projection["projection"]["central"])
    behind = goal_pace(projection, target=central + 1000)
    ahead = goal_pace(projection, target=central - 500)
    assert behind["on_track"] is False and D(behind["gap"]) == D(1000)
    assert ahead["on_track"] is True and D(ahead["gap"]) == D(-500)
    assert D(behind["required_per_day"]) > D(behind["projected_per_day"])


def test_goal_already_reached_needs_nothing_more() -> None:
    pace = goal_pace(_projection(), target=D(100))
    assert pace["status"] == "meta_batida" and pace["weeks"] and all(D(w["required"]) == 0 for w in pace["weeks"])


def test_weeks_follow_monday_to_sunday_and_the_last_one_is_flagged_partial() -> None:
    weeks = goal_pace(_projection(), target=None)["weeks"]
    assert weeks[0]["from"] == "2026-12-09" and weeks[0]["to"] == "2026-12-13"   # quarta a domingo
    assert weeks[-1]["to"] == "2026-12-31" and weeks[-1]["partial"] is True and weeks[-1]["days"] == 4   # 28 a 31/12


def test_goal_pace_without_a_validated_projection_does_not_invent_weeks() -> None:
    insufficient = month_end_projection(series("2026-11-10", "2026-12-08"), as_of=AS_OF)
    pace = goal_pace(insufficient, target=D(5000))
    assert pace["status"] == "sem_projecao" and pace["weeks"] == []


def test_contribution_is_unavailable_until_product_costs_cover_the_revenue() -> None:
    pace = goal_pace(_projection(), target=D(5000), cost_coverage_pct=D(0), min_margin_pct=D(3))
    assert pace["contribution"]["status"] == "unavailable" and pace["min_contribution_margin_pct"] == "3"
    assert "custo do produto" in pace["contribution"]["reason"].lower()


@pytest.mark.parametrize("bad", [D(0), D(-10)])
def test_non_positive_goal_is_treated_as_no_goal(bad: Decimal) -> None:
    assert goal_pace(_projection(), target=bad)["status"] == "sem_meta"


def test_goal_equal_to_the_projection_counts_as_on_track_with_zero_gap() -> None:
    projection = _projection()
    pace = goal_pace(projection, target=D(projection["projection"]["central"]))
    assert pace["on_track"] is True and D(pace["gap"]) == 0


def test_response_lists_the_realized_days_of_the_month_for_the_chart() -> None:
    result = _projection()
    days = result["actual_days"]
    assert [d["date"] for d in days] == [f"2026-12-0{i}" for i in range(1, 9)]
    assert sum(D(d["value"]) for d in days) == D(result["actual_to_date"])
    assert month_end_projection(series("2026-11-10", "2026-12-08"), as_of=AS_OF)["actual_days"][0]["date"] == "2026-12-01"


def test_december_note_names_black_friday_when_it_is_inside_the_training_window() -> None:
    result = month_end_projection(series("2026-08-01", "2026-12-08"), as_of=AS_OF)
    assert any("black friday" in c.lower() for c in result["caveats"])
    january = month_end_projection(series("2026-08-01", "2027-01-08"), as_of=date(2027, 1, 8))
    assert not any("black friday" in c.lower() for c in january["caveats"])
