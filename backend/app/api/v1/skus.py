"""Rotas de portfólio por SKU.

A visão é calculada no servidor a partir das análises operacionais. O cliente
recebe valores decimais como strings e não recalcula margem, ACOS ou TACOS.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from backend.app.analytics.diagnostic_service import AnalysisRepository
from backend.app.core.masking import mask_payload
from backend.app.core.security import masking_enabled
from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.analytics.sku_portfolio import (
    MixedCurrencyError,
    build_portfolio,
    build_sku_detail,
)

router = APIRouter(prefix="/api/v1/skus", tags=["skus"])


def _repository(request: Request) -> AnalysisRepository:
    repository = getattr(request.app.state, "analysis_repo", None)
    if repository is None:
        raise HTTPException(
            status_code=503,
            detail="Repositório de análises indisponível para a visão por SKU.",
        )
    return repository


@router.get("/portfolio")
def sku_portfolio(
    request: Request,
    search: str | None = Query(default=None, max_length=120),
    signal: Literal[
        "all",
        "profitable",
        "post_ads_deficit",
        "pre_ads_deficit",
        "break_even",
        "no_media",
    ] = Query(default="all"),
    cluster: Literal[
        "champion",
        "drain",
        "opportunity_budget",
        "opportunity_rank",
    ]
    | None = Query(default=None),
    sort: Literal[
        "attention",
        "contribution",
        "revenue",
        "margin",
        "ads_dependence",
        "sku",
    ] = Query(default="attention"),
    order: Literal["asc", "desc"] = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    workspace_id: str = Query(default="ws_principal", min_length=1, max_length=120),
    principal: Principal = Depends(get_principal),
) -> dict:
    authorize_workspace(request, workspace_id, principal)
    repository = _repository(request)
    try:
        result = build_portfolio(
            repository.get_all(workspace_id=workspace_id),
            search=search,
            signal=signal,
            cluster=cluster,
            sort=sort,
            order=order,
            page=page,
            page_size=page_size,
            currency=currency.upper() if currency else None,
        )
    except MixedCurrencyError as error:
        raise HTTPException(
            status_code=409,
            detail={"message": str(error), "currencies": error.currencies},
        ) from error
    return mask_payload(result) if masking_enabled(request) else result


@router.get("/{sku}")
def sku_detail(
    request: Request,
    sku: str,
    currency: str | None = Query(default=None, min_length=3, max_length=3),
    workspace_id: str = Query(default="ws_principal", min_length=1, max_length=120),
    principal: Principal = Depends(get_principal),
) -> dict:
    authorize_workspace(request, workspace_id, principal)
    repository = _repository(request)
    try:
        detail = build_sku_detail(
            repository.get_all(workspace_id=workspace_id),
            sku,
            currency=currency.upper() if currency else None,
        )
    except MixedCurrencyError as error:
        raise HTTPException(
            status_code=409,
            detail={"message": str(error), "currencies": error.currencies},
        ) from error
    if detail is None:
        raise HTTPException(status_code=404, detail="SKU não encontrado nas análises cadastradas.")
    return mask_payload(detail) if masking_enabled(request) else detail
