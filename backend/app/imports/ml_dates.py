"""Datas dos exports do Mercado Livre.

O mesmo relatório chega ora com data do Excel, ora como texto: "2026-11-01", "01/11/2026" ou "01-nov-2026" (mês
abreviado em português, o formato do export de campanhas). Quem lê a coluna não deve depender de qual veio. Texto que
não é uma data de calendário real ("31-nov-2026") devolve ``None``: quem chama recusa a linha, nunca chuta uma data.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime
from typing import Any

_MONTHS = {"jan": 1, "fev": 2, "mar": 3, "abr": 4, "mai": 5, "jun": 6, "jul": 7, "ago": 8, "set": 9, "out": 10,
           "nov": 11, "dez": 12}
_TEXT_MONTH = re.compile(r"^(\d{1,2})-([a-z]{3})-(\d{4})$")
_NUMERIC_FORMATS = ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d/%m/%y", "%d-%m-%y")


def _fold(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower().strip()


def parse_ml_date(raw: Any) -> date | None:
    """Data de calendário, ou ``None`` se o valor não for uma data reconhecível."""
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    if not isinstance(raw, str):
        return None
    text = _fold(raw)
    if not text:
        return None
    match = _TEXT_MONTH.match(text)
    if match:
        month = _MONTHS.get(match.group(2))
        if month is None:
            return None
        try:
            return date(int(match.group(3)), month, int(match.group(1)))
        except ValueError:
            return None
    for fmt in _NUMERIC_FORMATS:
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None
