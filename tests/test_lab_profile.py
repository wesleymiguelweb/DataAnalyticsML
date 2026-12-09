"""Perfil de dados do Laboratório (EDA): estatística por coluna, qualidade e correlações com aviso de amostra pequena."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from backend.app.analytics import lab_profile


def cols(*items: tuple[str, str]) -> list[dict[str, str]]:
    return [{"name": name, "kind": kind, "type": kind.upper()} for name, kind in items]


def by_name(result: dict) -> dict[str, dict]:
    return {c["name"]: c for c in result["columns"]}


def test_numeric_column_statistics_and_missing_are_not_zero() -> None:
    rows = [(Decimal(v),) for v in (1, 2, 3, 4, 100)] + [(None,), (Decimal(0),)]
    stats = by_name(lab_profile.profile(cols(("v", "number")), rows))["v"]
    assert stats["n"] == 6 and stats["missing"] == 1 and stats["missing_pct"] == pytest.approx(100 / 7)
    assert stats["min"] == 0 and stats["max"] == 100 and stats["zeros"] == 1 and stats["negatives"] == 0
    assert stats["mean"] == pytest.approx(110 / 6) and stats["median"] == pytest.approx(2.5)
    assert stats["std"] == pytest.approx(40.03, abs=0.01)  # desvio amostral (n-1)
    assert stats["p25"] == pytest.approx(1.25) and stats["p75"] == pytest.approx(3.75)
    assert stats["outliers_iqr"]["high"] == 1 and stats["outliers_iqr"]["low"] == 0   # 100 está acima de Q3 + 1,5·IQR
    assert sum(stats["histogram"]["counts"]) == 6 and len(stats["histogram"]["edges"]) == len(stats["histogram"]["counts"]) + 1


def test_text_column_top_values_distinct_and_id_like_flag() -> None:
    rows = [("a",)] * 6 + [("b",)] * 3 + [(None,)]
    stats = by_name(lab_profile.profile(cols(("t", "text")), rows))["t"]
    assert stats["n"] == 9 and stats["missing"] == 1 and stats["distinct"] == 2
    assert stats["top"][0] == {"value": "a", "count": 6, "pct": pytest.approx(600 / 9)}
    ids = by_name(lab_profile.profile(cols(("id", "text")), [(f"MLB{i}",) for i in range(40)]))["id"]
    assert ids["looks_like_id"] is True and "top" in ids


def test_date_column_span_and_missing_periods_on_a_daily_series() -> None:
    days = [date(2026, 12, 1) + timedelta(days=i) for i in (0, 1, 2, 4, 5, 8)]  # faltam 3, 6, 7
    stats = by_name(lab_profile.profile(cols(("d", "date")), [(d,) for d in days]))["d"]
    assert stats["min"] == "2026-12-01" and stats["max"] == "2026-12-09" and stats["span_days"] == 9
    assert stats["distinct"] == 6 and stats["granularity"] == "dia" and stats["missing_periods"] == 3


def test_gaps_are_counted_in_the_series_own_unit_not_in_days() -> None:
    months = [date(2026, m, 1) for m in (1, 2, 3, 5, 6, 8)]                      # faltam abril e julho
    stats = by_name(lab_profile.profile(cols(("mes", "date")), [(d,) for d in months]))["mes"]
    assert stats["granularity"] == "mês" and stats["missing_periods"] == 2
    weeks = [date(2026, 11, 2) + timedelta(weeks=i) for i in (0, 1, 2, 4, 5)]    # falta a semana 3
    stats = by_name(lab_profile.profile(cols(("semana", "date")), [(d,) for d in weeks]))["semana"]
    assert stats["granularity"] == "semana" and stats["missing_periods"] == 1


def test_irregular_dates_report_no_gap_instead_of_a_misleading_number() -> None:
    odd = [date(2026, 1, 3), date(2026, 1, 20), date(2026, 3, 9), date(2026, 3, 11)]
    stats = by_name(lab_profile.profile(cols(("d", "date")), [(d,) for d in odd]))["d"]
    assert stats["granularity"] is None and stats["missing_periods"] is None


def test_repeated_dates_do_not_hide_a_daily_series() -> None:
    days = [date(2026, 12, 1), date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3), date(2026, 12, 3), date(2026, 12, 5)]
    stats = by_name(lab_profile.profile(cols(("d", "date")), [(d,) for d in days]))["d"]
    assert stats["granularity"] == "dia" and stats["missing_periods"] == 1 and stats["distinct"] == 4


def test_boolean_column_counts() -> None:
    stats = by_name(lab_profile.profile(cols(("b", "bool")), [(True,), (True,), (False,), (None,)]))["b"]
    assert (stats["true"], stats["false"], stats["missing"]) == (2, 1, 1)


def test_correlation_flags_small_samples_and_never_claims_causation() -> None:
    rows = [(Decimal(i), Decimal(2 * i + 1), Decimal(10 - i)) for i in range(1, 11)]
    result = lab_profile.profile(cols(("x", "number"), ("y", "number"), ("z", "number")), rows)
    pair = next(p for p in result["correlations"]["pairs"] if {p["a"], p["b"]} == {"x", "y"})
    assert pair["spearman"] == pytest.approx(1.0) and pair["pearson"] == pytest.approx(1.0)
    assert pair["n"] == 10 and pair["low_sample"] is True and pair["strength"] == "forte"
    negative = next(p for p in result["correlations"]["pairs"] if {p["a"], p["b"]} == {"x", "z"})
    assert negative["spearman"] == pytest.approx(-1.0)
    assert any("causa" in note for note in result["notes"])
    assert any("poucas linhas" in w.lower() for w in result["warnings"])


def test_correlation_uses_only_rows_where_both_values_exist() -> None:
    rows = [(Decimal(i), Decimal(i) if i % 2 else None) for i in range(1, 81)]
    pair = lab_profile.profile(cols(("x", "number"), ("y", "number")), rows)["correlations"]["pairs"][0]
    assert pair["n"] == 40 and pair["low_sample"] is False


def test_constant_and_empty_columns_and_duplicates_are_reported() -> None:
    rows = [(Decimal(1), None, "x"), (Decimal(1), None, "x"), (Decimal(1), None, "y")]
    result = lab_profile.profile(cols(("c", "number"), ("e", "number"), ("t", "text")), rows)
    assert result["quality"]["constant_columns"] == ["c"] and result["quality"]["empty_columns"] == ["e"]
    assert result["quality"]["duplicate_rows"] == 1
    assert all(p["a"] != "c" and p["b"] != "c" for p in result["correlations"]["pairs"])  # sem variância, sem correlação


def test_empty_result_is_reported_not_profiled() -> None:
    result = lab_profile.profile(cols(("v", "number")), [])
    assert result["status"] == "empty" and result["rows"] == 0 and result["columns"] == []


def test_ties_are_ranked_with_the_average_rank() -> None:
    rows = [(Decimal(1), Decimal(5)), (Decimal(1), Decimal(5)), (Decimal(2), Decimal(7)), (Decimal(3), Decimal(9))]
    pair = lab_profile.profile(cols(("a", "number"), ("b", "number")), rows)["correlations"]["pairs"][0]
    assert pair["spearman"] == pytest.approx(1.0)


def test_truncated_input_is_declared() -> None:
    result = lab_profile.profile(cols(("v", "number")), [(Decimal(i),) for i in range(5)], truncated=True)
    assert any("primeiras" in w for w in result["warnings"])
