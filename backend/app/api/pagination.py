"""Contrato único de paginação no servidor (AGENTS.md: consultas grandes nunca vão inteiras ao navegador).

Toda lista que cresce com o uso devolve o mesmo envelope, e os controllers só repassam página e tamanho:

    {"items": [...], "page": 1, "page_size": 50, "total": 812, "filtered_total": 812,
     "has_more": true, "sort": "created_at:desc", "tie_breaker": "audit_id"}

`total` é o tamanho do escopo autorizado; `filtered_total` é o que sobrou depois dos filtros (igual ao
total quando não há filtro). `tie_breaker` é a coluna que desempata a ordenação: sem ela, linhas com o
mesmo valor trocariam de página entre uma consulta e outra.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from fastapi import Query

MAX_PAGE_SIZE = 200
DEFAULT_PAGE_SIZE = 50


@dataclass(frozen=True)
class PageParams:
    page: int = 1
    page_size: int = DEFAULT_PAGE_SIZE

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size

    @property
    def limit(self) -> int:
        return self.page_size


def page_params(
    page: int = Query(default=1, ge=1, description="Página, a partir de 1."),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, description="Itens por página (máx. 200)."),
) -> PageParams:
    """Dependência FastAPI: `params: PageParams = Depends(page_params)`."""
    return PageParams(page=page, page_size=page_size)


def page_envelope(
    items: list[Any],
    params: PageParams,
    *,
    total: int,
    filtered_total: int | None = None,
    sort: str,
    tie_breaker: str,
) -> dict[str, Any]:
    filtered = total if filtered_total is None else filtered_total
    return {
        "items": items,
        "page": params.page,
        "page_size": params.page_size,
        "total": total,
        "filtered_total": filtered,
        "has_more": params.offset + len(items) < filtered,
        "sort": sort,
        "tie_breaker": tie_breaker,
    }
