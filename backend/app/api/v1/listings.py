"""Desempenho por anúncio: visitas e vendas do relatório "Métricas de desempenho dos seus anúncios".

Só leitura. A tabela é paginada, filtrada e ordenada aqui no servidor (milhares de linhas não vão ao navegador).
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from backend.app.analytics import listing_performance
from backend.app.api.pagination import PageParams, page_params
from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.core.local_db import LocalStore

router = APIRouter(prefix="/api/v1/listings", tags=["listings"])


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if not isinstance(store, LocalStore):
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


@router.get("/performance")
def get_listing_performance(
    request: Request,
    params: PageParams = Depends(page_params),
    period: str | None = Query(default=None, description="Período publicado, AAAA-MM-DD_AAAA-MM-DD; padrão: o mais recente."),
    segment: Literal[*listing_performance.FILTERS] | None = None,  # type: ignore[valid-type]
    status: Literal["ativa", "inativa"] | None = None,
    q: str | None = Query(default=None, max_length=80, description="Busca por título, SKU, variação ou ID do anúncio."),
    sort: Literal[*listing_performance.SORTS] = "gross",  # type: ignore[valid-type]
    direction: Literal["asc", "desc"] = "desc",
    min_visits: int = Query(default=listing_performance.DEFAULT_MIN_VISITS, ge=1, le=10_000),
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    if period is not None and not listing_performance.PERIOD_PATTERN.match(period):
        raise HTTPException(status_code=422, detail="Período inválido: use AAAA-MM-DD_AAAA-MM-DD.")
    return listing_performance.listing_performance(
        _store(request), workspace_id, profile_id, params=params, period=period, segment=segment, status=status,
        q=q, sort=sort, direction=direction, min_visits=min_visits,
    )
