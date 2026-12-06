"""Data de hoje do ponto de vista do analista. No navegador o Python roda em UTC; a página informa a data local."""
from __future__ import annotations

from datetime import date

_hoje: date | None = None


def definir(iso: str | None) -> None:
    global _hoje
    _hoje = date.fromisoformat(iso) if iso else None


def hoje() -> date:
    return _hoje or date.today()
