"""Números, dinheiro e percentuais em texto corrido brasileiro, para frases montadas no servidor."""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal

__all__ = ["money", "num", "pct"]


def num(value: Decimal | str | None, places: int = 0) -> str:
    """Número em formato brasileiro (1.234,5)."""
    if value is None:
        return "—"
    q = Decimal(str(value)).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    text = f"{abs(q):,.{places}f}".replace(",", "§").replace(".", ",").replace("§", ".")
    return f"-{text}" if q < 0 else text


def money(value: Decimal | str | None, compact: bool = True) -> str:
    """R$ em texto corrido: "R$ 3,19 milhões", "R$ 250,2 mil", "R$ 159,87"; negativo vira "−R$ 159,87"."""
    if value is None:
        return "—"
    v = Decimal(str(value))
    sign = "−" if v < 0 else ""
    v = abs(v)
    if compact and v >= 1_000_000:
        return f"{sign}R$ {num(v / 1_000_000, 2)} {'milhão' if v < 2_000_000 else 'milhões'}"
    if compact and v >= 10_000:
        return f"{sign}R$ {num(v / 1000, 1)} mil"
    return f"{sign}R$ {num(v, 2)}"


def pct(value: Decimal | str | None, places: int = 1) -> str:
    return "—" if value is None else f"{num(value, places)}%"
