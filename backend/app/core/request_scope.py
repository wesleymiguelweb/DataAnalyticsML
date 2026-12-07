"""Período de análise escolhido na interface, válido durante uma requisição.

O seletor de período do topo da tela envia ``period_from`` e ``period_to`` (ISO, inclusivos) em
toda chamada à API. Um middleware guarda o período aqui e as leituras de fatos do banco local o
aplicam quando a rota não pediu datas explícitas. Assim todas as telas usam o mesmo recorte sem que
cada rota precise repetir os parâmetros.

Regras:

- sem período informado, nada é filtrado (comportamento anterior);
- fatos de vendas entram pela data do pedido;
- fatos de Ads de período (relatório mensal, por exemplo) só entram quando o período do relatório
  cabe inteiro no recorte; um relatório de 01–30/11 não é cortado para 15–30/11, porque o gasto
  não pode ser repartido por dia sem inventar;
- a chave do cache inclui o período, para uma tela não devolver números de outro recorte.
"""

from __future__ import annotations

from contextvars import ContextVar, Token
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True, slots=True)
class Period:
    date_from: date | None
    date_to: date | None

    @property
    def iso_from(self) -> str | None:
        return self.date_from.isoformat() if self.date_from else None

    @property
    def iso_to(self) -> str | None:
        return self.date_to.isoformat() if self.date_to else None

    def as_dict(self) -> dict[str, str | None]:
        return {"from": self.iso_from, "to": self.iso_to}


_period: ContextVar[Period | None] = ContextVar("analysis_period", default=None)
# Marcas da requisição. O dicionário é criado pelo middleware e mutado pelas leituras; como o objeto é
# compartilhado com a cópia de contexto da thread da rota, o middleware enxerga as marcas no fim.
_flags: ContextVar[dict[str, bool] | None] = ContextVar("request_flags", default=None)


class PeriodError(ValueError):
    """Período inválido enviado pela interface."""


def parse_period(raw_from: str | None, raw_to: str | None) -> Period | None:
    if not raw_from and not raw_to:
        return None
    try:
        start = date.fromisoformat(raw_from) if raw_from else None
        end = date.fromisoformat(raw_to) if raw_to else None
    except ValueError as error:
        raise PeriodError("Período inválido: use datas no formato AAAA-MM-DD.") from error
    if start and end and start > end:
        raise PeriodError("Período inválido: a data inicial é posterior à final.")
    return Period(start, end)


def set_period(period: Period | None) -> Token[Period | None]:
    return _period.set(period)


def reset_period(token: Token[Period | None]) -> None:
    _period.reset(token)


def current_period() -> Period | None:
    return _period.get()


def cache_suffix() -> str:
    period = _period.get()
    if period is None:
        return "periodo:tudo"
    return f"periodo:{period.iso_from or '-'}:{period.iso_to or '-'}"


def begin_flags() -> Token[dict[str, bool] | None]:
    return _flags.set({})


def end_flags(token: Token[dict[str, bool] | None]) -> dict[str, bool]:
    flags = _flags.get() or {}
    _flags.reset(token)
    return flags


def flag_truncated() -> None:
    """Uma leitura de fatos bateu no limite de linhas e foi cortada."""
    flags = _flags.get()
    if flags is not None:
        flags["truncated"] = True
