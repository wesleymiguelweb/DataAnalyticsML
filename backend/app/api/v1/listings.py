"""Desempenho por anúncio: visitas e vendas do relatório "Métricas de desempenho dos seus anúncios".

Só leitura. A tabela é paginada, filtrada e ordenada aqui no servidor (milhares de linhas não vão ao navegador).
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.app.analytics import listing_costs, listing_performance
from backend.app.api.pagination import PageParams, page_params
from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.core.local_db import LocalStore
from backend.app.core.security import masking_enabled
from backend.app.planning.service import PlanningValidationError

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
        q=q, sort=sort, direction=direction, min_visits=min_visits, mask_costs=masking_enabled(request, principal),
    )


class ListingInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    listing_id: str = Field(min_length=1, max_length=40)
    variation: str | None = Field(default=None, max_length=120)
    period: str = Field(description="Período do relatório, AAAA-MM-DD_AAAA-MM-DD; a vigência começa no primeiro dia.")
    field: Literal["unit_cost", "fee_rate", "fixed_fee"]
    value: str = Field(max_length=20, description="Número com ponto decimal. Tarifa em pontos percentuais (14.5 = 14,5%).")
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/inputs")
def put_listing_input(
    request: Request,
    body: ListingInput,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Custo do produto, tarifa ou taxa fixa digitados para um anúncio, só onde a planilha não traz o dado.

    O valor vale a partir do primeiro dia do período do relatório e é versionado (corrigir substitui, apagar não
    existe). Se a planilha já traz o dado, responde 409 e nada é gravado.
    """
    authorize_workspace(request, body.workspace_id, principal)
    if not listing_performance.PERIOD_PATTERN.match(body.period):
        raise HTTPException(status_code=422, detail="Período inválido: use AAAA-MM-DD_AAAA-MM-DD.")
    start, _, end = body.period.partition("_")
    try:
        saved = listing_costs.save_input(
            _store(request), body.workspace_id, body.profile_id, operator_id=principal.operator_id,
            period_start=start, period_end=end, listing_id=body.listing_id, variation=body.variation,
            field=body.field, value_text=body.value,
        )
        if masking_enabled(request, principal):
            listing_costs.mask_item(saved)
        return saved
    except listing_costs.InputNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except listing_costs.InputLocked as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except (listing_costs.InputError, PlanningValidationError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
