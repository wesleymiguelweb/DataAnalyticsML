"""Estimadores de ``backend/app/analytics/statistics.py``.

O intervalo de Wilson existia em três cópias (cockpit, inteligência de Ads e plano de
verba), cada uma com um tipo e uma política própria para "sem tentativas". Duas telas
podiam mostrar intervalos diferentes para a mesma proporção. Aqui fica fixado que a
fórmula é uma só, em Decimal, e que ela devolve ``None`` — não zero — quando não há base.

Os quatro estimadores seguintes (comparação de duas proporções, correção de Holm,
z-score modificado e correlação de postos) ainda não têm consumidor na aplicação: foram
escritos para o roadmap de diagnóstico. Ficam verificados aqui para que, quando uma tela
os usar, o número já esteja conferido — e para que não sejam reescritos por engano.
"""

from __future__ import annotations

import pathlib
import re
from decimal import Decimal

from backend.app.analytics.statistics import (
    WILSON_Z_80,
    WILSON_Z_95,
    holm_adjust,
    modified_z_scores,
    spearman_correlation,
    two_proportion_test,
    wilson_interval,
)

ROOT = pathlib.Path(__file__).resolve().parents[1]


def test_wilson_interval_matches_the_textbook_values() -> None:
    interval = wilson_interval(5, 10)
    assert interval is not None
    assert (round(interval[0], 3), round(interval[1], 3)) == (Decimal("0.237"), Decimal("0.763"))

    nothing_converted = wilson_interval(0, 10)
    assert nothing_converted is not None
    assert nothing_converted[0] == Decimal(0)
    assert round(nothing_converted[1], 3) == Decimal("0.278")


def test_without_trials_there_is_no_interval() -> None:
    # Zero aqui seria afirmar uma conversão medida; a resposta certa é "não sei".
    assert wilson_interval(3, 0) is None
    assert wilson_interval(0, 0) is None


def test_the_interval_stays_inside_zero_and_one_and_contains_the_rate() -> None:
    interval = wilson_interval(Decimal(37), Decimal(1000))
    assert interval is not None
    low, high = interval
    assert Decimal(0) <= low < Decimal("0.037") < high <= Decimal(1)


def test_eighty_percent_is_narrower_than_ninety_five() -> None:
    wide = wilson_interval(50, 1000, WILSON_Z_95)
    narrow = wilson_interval(50, 1000, WILSON_Z_80)
    assert wide is not None and narrow is not None
    assert wide[0] < narrow[0] and narrow[1] < wide[1]


def test_more_data_narrows_the_interval() -> None:
    few = wilson_interval(5, 100)
    many = wilson_interval(50, 1000)
    assert few is not None and many is not None
    assert (many[1] - many[0]) < (few[1] - few[0])


def test_two_proportion_test_compares_rates_and_says_which_method_used() -> None:
    result = two_proportion_test(120, 1000, 80, 1000)
    assert result["method"] == "Z de duas proporções"
    assert result["p1"] == 0.12 and result["p2"] == 0.08
    assert round(result["diff"], 4) == 0.04
    assert result["ci_low"] is not None and result["ci_low"] < 0.04 < result["ci_high"]
    assert result["p_value"] is not None and result["p_value"] < 0.05

    # Com frequência esperada pequena o teste z não vale; cai para Fisher exato.
    rare = two_proportion_test(1, 20, 0, 20)
    assert rare["method"] == "Fisher exato" and rare["statistic"] is None


def test_two_proportion_test_without_trials_is_unavailable_not_zero() -> None:
    result = two_proportion_test(0, 0, 5, 100)
    assert result["method"] == "unavailable"
    assert result["p1"] is None and result["diff"] is None and result["p_value"] is None


def test_holm_adjust_controls_the_family_wise_error() -> None:
    # p × (m - posição): 0,01×3 = 0,03; 0,04×2 = 0,08; o maior fica como está.
    assert holm_adjust([0.01, 0.04, 0.2]) == [0.03, 0.08, 0.2]
    # A sequência é monotônica: um ajuste nunca fica abaixo do anterior.
    adjusted = holm_adjust([0.001, 0.3, 0.002])
    assert adjusted[0] <= adjusted[2] <= adjusted[1]
    assert holm_adjust([]) == []


def test_modified_z_scores_flag_the_outlier_and_ignore_the_rest() -> None:
    scores = modified_z_scores([10, 10, 10, 10, 40])
    assert scores[:4] == [0.0, 0.0, 0.0, 0.0]
    assert scores[4] > 2.5  # limiar usual de Iglewicz-Hoaglin
    assert modified_z_scores([7, 7, 7]) == [0.0, 0.0, 0.0]


def test_spearman_correlation_uses_ranks_and_refuses_flat_series() -> None:
    def rho(x: list[float], y: list[float]) -> float | None:
        value = spearman_correlation(x, y)
        return None if value is None else round(value, 10)  # float do scipy: 0,9999999999999999

    assert rho([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]) == 1.0
    assert rho([1, 2, 3, 4, 5], [10, 8, 6, 4, 2]) == -1.0
    # Postos, não valores: a relação é monotônica mas não linear.
    assert rho([1, 2, 3, 4], [1, 4, 9, 16]) == 1.0
    assert spearman_correlation([3, 3, 3], [1, 2, 3]) is None


def test_there_is_exactly_one_wilson_implementation_in_the_backend() -> None:
    """Guarda contra a volta das cópias: a fórmula mora só em statistics.py."""
    pattern = re.compile(r"^def wilson_interval\b", re.M)
    found = [
        str(path.relative_to(ROOT)).replace("\\", "/")
        for path in (ROOT / "backend").rglob("*.py")
        if pattern.search(path.read_text(encoding="utf-8"))
    ]
    assert found == ["backend/app/analytics/statistics.py"], found
