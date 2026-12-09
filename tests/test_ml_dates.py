"""Datas dos exports do Mercado Livre: data do Excel, texto numérico e texto com mês abreviado em português.

O mesmo relatório de Anúncios patrocinados chegou ora com datas reais, ora com texto ("01-nov-2026") depois de
reexportado/convertido; o leitor precisa aceitar os dois, e recusar de vez o que não é data.
"""

from __future__ import annotations

from datetime import date, datetime

import pytest

from backend.app.imports.ml_ads_report import MlAdsReportError, parse_ml_ads_workbook
from backend.app.imports.ml_dates import parse_ml_date
from tests.test_ml_ads_report import HEADER, _row, _workbook


@pytest.mark.parametrize(("raw", "expected"), [
    (datetime(2026, 11, 1, 0, 0), date(2026, 11, 1)),
    (date(2026, 11, 30), date(2026, 11, 30)),
    ("2026-11-01", date(2026, 11, 1)),
    ("01/11/2026", date(2026, 11, 1)),
    ("01-11-2026", date(2026, 11, 1)),
    ("1/11/26", date(2026, 11, 1)),
    ("01-nov-2026", date(2026, 11, 1)),
    ("30-nov-2026", date(2026, 11, 30)),
    (" 27-NOV-2026 ", date(2026, 11, 27)),
    ("5-set-2026", date(2026, 9, 5)),
    ("12-fev-2027", date(2027, 2, 12)),
    ("03-mar-2026", date(2026, 3, 3)),
])
def test_accepts_every_date_shape_the_exports_use(raw: object, expected: date) -> None:
    assert parse_ml_date(raw) == expected


@pytest.mark.parametrize("raw", [None, "", "  ", "-", "31-nov-2026", "30-fev-2026", "01-xyz-2026", "ontem", "2026-13-01", 20261101, 0])
def test_refuses_what_is_not_a_date_instead_of_guessing(raw: object) -> None:
    assert parse_ml_date(raw) is None


def _with_text_dates(rows: list[tuple[object, ...]]) -> list[tuple[object, ...]]:
    return [("01-nov-2026", "30-nov-2026", *row[2:]) for row in rows]


def test_ads_report_with_text_dates_reads_the_same_as_with_real_dates() -> None:
    rows = [_row("Campanha A", "MLB1"), _row("Campanha B", "MLB2", spend="25.50", revenue="300.00", direct_orders=3, total_orders=3,
                                  direct_revenue="250.00", indirect_revenue="50.00")]
    real = parse_ml_ads_workbook(_workbook(rows), file_name="real.xlsx")
    text = parse_ml_ads_workbook(_workbook(_with_text_dates(rows)), file_name="texto.xlsx")
    def keyed(report):
        return [(r.campaign, r.ad_id, r.period_start, r.period_end, r.spend, r.attributed_revenue, r.total_orders) for r in report.rows]

    assert keyed(text) == keyed(real)
    assert len(text.rows) == 2 and text.rows[0].period_start == date(2026, 11, 1) and text.rows[0].period_end == date(2026, 11, 30)
    assert (text.period_start, text.period_end) == (real.period_start, real.period_end) == (date(2026, 11, 1), date(2026, 11, 30))


def test_ads_report_still_names_the_row_when_the_date_is_really_invalid() -> None:
    rows = [("31-nov-2026", "30-nov-2026", *_row("Campanha A", "MLB1")[2:])]
    with pytest.raises(MlAdsReportError, match="Linha 3: período"):
        parse_ml_ads_workbook(_workbook(rows), file_name="ruim.xlsx")


def test_header_constant_is_the_one_the_real_export_uses() -> None:
    assert HEADER[:2] == ("Desde", "Até")
