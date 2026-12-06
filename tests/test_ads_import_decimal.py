"""Regressões de normalização decimal na importação de Ads.

O parser antigo removia todo ponto antes de converter, então ``180.00`` virava
``18000`` e ``0.18`` virava ``18``. Estes testes fixam a localidade explícita e
o comportamento seguro em modo ``auto``.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest

from backend.app.imports.ads_import_service import (
    AdsImportError,
    _parse_decimal,
    _parse_int,
    parse_ads_rows,
)


def test_decimal_auto_keeps_english_decimal_point() -> None:
    assert _parse_decimal("180.00") == Decimal("180.00")
    assert _parse_decimal("0.18") == Decimal("0.18")


def test_decimal_pt_br_with_thousands_separator() -> None:
    assert _parse_decimal("1.234,56") == Decimal("1234.56")
    assert _parse_decimal("R$ 1.234,56") == Decimal("1234.56")


def test_decimal_explicit_locale_disambiguates() -> None:
    assert _parse_decimal("1.234", "pt-BR") == Decimal("1234")
    assert _parse_decimal("1,234.56", "en-US") == Decimal("1234.56")
    assert _parse_decimal("1,234", "en-US") == Decimal("1234")


def test_integer_does_not_inflate_decimal_places() -> None:
    assert _parse_int("250.0") == 250
    assert _parse_int("250.00") == 250
    assert _parse_int("1.000", "pt-BR") == 1000


def test_parse_ads_rows_preserves_template_values() -> None:
    template = Path("data/templates/ads_campanha_modelo.csv").read_bytes()
    rows = parse_ads_rows(template, "ads_campanha_modelo.csv")

    assert len(rows) == 5
    assert rows[0].spend == Decimal("180.00")
    assert rows[0].attributed_revenue == Decimal("1200.00")
    assert rows[0].impressions == 10000
    assert rows[0].clicks == 250
    assert rows[0].attributed_orders == 8


def test_parse_ads_rows_accepts_brazilian_numbers() -> None:
    content = (
        "data,campanha_id,anuncio_id,gasto_brl,receita_atribuida_brl,impressoes,cliques\n"
        "2026-11-01,CAMP-1,MLB1,\"1.234,56\",\"2.500,00\",\"10.000\",\"250\"\n"
    ).encode("utf-8")

    rows = parse_ads_rows(content, "ads.csv", number_format="pt-BR")

    assert rows[0].spend == Decimal("1234.56")
    assert rows[0].attributed_revenue == Decimal("2500.00")
    assert rows[0].impressions == 10000
    assert rows[0].clicks == 250


def test_parse_ads_rows_rejects_unknown_locale() -> None:
    with pytest.raises(AdsImportError):
        parse_ads_rows(b"data,gasto_brl\n2026-11-01,10\n", "ads.csv", number_format="pt_BR")
