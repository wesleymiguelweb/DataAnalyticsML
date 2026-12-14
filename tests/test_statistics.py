"""Estimadores de ``backend/app/analytics/statistics.py``.

O intervalo de Wilson existia em três cópias (cockpit, inteligência de Ads e plano de
verba), cada uma com um tipo e uma política própria para "sem tentativas". Duas telas
podiam mostrar intervalos diferentes para a mesma proporção. Aqui fica fixado que a
fórmula é uma só, em Decimal, e que ela devolve ``None`` — não zero — quando não há base.
"""

from __future__ import annotations

import pathlib
import re
from decimal import Decimal

from backend.app.analytics.statistics import WILSON_Z_80, WILSON_Z_95, wilson_interval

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


def test_there_is_exactly_one_wilson_implementation_in_the_backend() -> None:
    """Guarda contra a volta das cópias: a fórmula mora só em statistics.py."""
    pattern = re.compile(r"^def wilson_interval\b", re.M)
    found = [
        str(path.relative_to(ROOT)).replace("\\", "/")
        for path in (ROOT / "backend").rglob("*.py")
        if pattern.search(path.read_text(encoding="utf-8"))
    ]
    assert found == ["backend/app/analytics/statistics.py"], found
