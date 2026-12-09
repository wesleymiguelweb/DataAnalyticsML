"""Classificação de uma campanha-período pela causa da perda de impressões, usando só valores nativos da linha.

A participação do Mercado Ads não é aditiva entre campanhas nem entre períodos (metric_catalog: ``native_period_only``).
Por isso nada aqui tira média de percentuais: cada linha é classificada sozinha, e o que se soma são contagens e gasto.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from backend.app.analytics.campaign_share import (
    BUDGET_LOSS_LIMIT,
    RANK_LOSS_LIMIT,
    classify_share,
    summarize_classes,
)

D = Decimal


@pytest.mark.parametrize(("lost_budget", "lost_rank", "expected"), [
    (0, 91, "classificacao"),
    (0, 50, "classificacao"),          # limite inclusivo
    (14, 60, "classificacao"),
    (15, 10, "orcamento"),             # limite inclusivo
    (35, 5, "orcamento"),
    (30, 60, "orcamento"),             # orçamento vence: verba é a causa que se resolve sozinha
    (0, 49, "sem_gargalo"),
    (10, 20, "sem_gargalo"),
])
def test_each_row_is_classified_by_its_own_native_values(lost_budget: int, lost_rank: int, expected: str) -> None:
    assert classify_share(D(lost_budget), D(lost_rank)) == expected


def test_limits_are_the_documented_ones() -> None:
    assert (BUDGET_LOSS_LIMIT, RANK_LOSS_LIMIT) == (D(15), D(50))


def _row(lost_budget, lost_rank, spend, available=True):
    return {"shares_available": available, "share_lost_budget": None if lost_budget is None else str(lost_budget),
            "share_lost_rank": None if lost_rank is None else str(lost_rank), "spend": str(spend)}


def test_summary_counts_rows_and_splits_spend_instead_of_averaging_percentages() -> None:
    rows = [_row(0, 90, "100.00"), _row(0, 80, "100.00"), _row(0, 70, "100.00"), _row(40, 5, "100.00")]
    summary = summarize_classes(rows)
    by = {c["code"]: c for c in summary["classes"]}
    assert summary["rows_with_share"] == 4 and summary["rows_without_share"] == 0
    assert by["classificacao"]["rows"] == 3 and by["classificacao"]["spend_pct"] == "75.0"
    assert by["orcamento"]["rows"] == 1 and by["orcamento"]["spend_pct"] == "25.0"
    assert "sem_gargalo" not in by  # só aparece classe que tem linha
    assert summary["lost_budget_max"] == "40" and summary["lost_rank_min"] == "5"


def test_a_cheap_row_does_not_weigh_like_an_expensive_one() -> None:
    """O gasto é aditivo; a participação não. Uma linha barata de orçamento não pode virar metade do diagnóstico."""
    rows = [_row(0, 90, "990.00"), _row(40, 5, "10.00")]
    by = {c["code"]: c for c in summarize_classes(rows)["classes"]}
    assert by["classificacao"]["spend_pct"] == "99.0" and by["orcamento"]["spend_pct"] == "1.0"


def test_rows_without_a_computed_share_are_counted_apart_never_as_zero() -> None:
    rows = [_row(0, 90, "100.00"), _row(None, None, "50.00", available=False)]
    summary = summarize_classes(rows)
    assert summary["rows_with_share"] == 1 and summary["rows_without_share"] == 1
    assert summary["classes"][0]["spend_pct"] == "100.0"  # a linha sem participação não entra na base


def test_no_row_with_share_gives_no_classes_and_no_extremes() -> None:
    summary = summarize_classes([_row(None, None, "10.00", available=False)])
    assert summary == {"rows_with_share": 0, "rows_without_share": 1, "classes": [], "lost_budget_max": None, "lost_rank_min": None}


def test_zero_spend_base_does_not_divide_by_zero() -> None:
    summary = summarize_classes([_row(0, 90, "0"), _row(0, 80, "0")])
    assert summary["classes"][0]["rows"] == 2 and summary["classes"][0]["spend_pct"] is None
