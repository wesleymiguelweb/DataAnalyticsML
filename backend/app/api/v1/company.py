"""Rotas do perfil financeiro da empresa (tributação e custos internos)."""

from __future__ import annotations

from typing import Any, Literal

from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from backend.app.analytics.company_dre import build_company_dre
from backend.app.analytics.pricing import InvalidMarkupInput, price_from_profile, calculate_profit_check
from backend.app.core.masking import mask_payload
from backend.app.core.security import masking_enabled
from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.company.profile import CompanyProfile, InvalidCompanyProfile, apply_update

router = APIRouter(prefix="/api/v1/company", tags=["company"])


class CompanyProfileUpdate(BaseModel):
    tax_regime: Literal["not_declared", "simples_nacional", "lucro_presumido", "lucro_real"] | None = None
    effective_tax_rate_percent: str | None = Field(default=None, max_length=20)
    monthly_fixed_cost: str | None = Field(default=None, max_length=20)
    min_margin_guardrail_percent: str | None = Field(default=None, max_length=20)
    currency_code: str | None = Field(default=None, min_length=3, max_length=3)
    timezone: str | None = Field(default=None, max_length=64)


class MarkupRequest(BaseModel):
    unit_cash_cost: str = Field(max_length=20)
    platform_fee_percent: str = Field(max_length=20)
    units: int = Field(ge=1, le=1_000_000)
    target_margin_percent: str | None = Field(default=None, max_length=20)


class ProfitCheckRequest(BaseModel):
    unit_cash_cost: str = Field(max_length=20)
    platform_fee_percent: str = Field(max_length=20)
    tax_rate_percent: str = Field(max_length=20)
    monthly_fixed_cost: str = Field(max_length=20)
    declared_monthly_revenue: str = Field(max_length=20)
    units: int = Field(ge=1, le=1_000_000)
    target_sale_price: str = Field(max_length=20)


def _profile(request: Request) -> CompanyProfile:
    profile = getattr(request.app.state, "company_profile", None)
    if profile is not None:
        return profile
    store = getattr(request.app.state, "local_store", None)
    profile = store.load_company_profile() if store is not None else None
    if profile is None:
        profile = CompanyProfile()
    request.app.state.company_profile = profile
    return profile


@router.get("/profile")
def get_profile(
    request: Request,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return _profile(request).to_dict()


@router.put("/profile")
def put_profile(
    request: Request,
    payload: CompanyProfileUpdate,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    current = _profile(request)
    changes = {key: value for key, value in payload.model_dump().items() if value is not None}
    try:
        updated = apply_update(current, changes)
    except InvalidCompanyProfile as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
    request.app.state.company_profile = updated
    store = getattr(request.app.state, "local_store", None)
    if store is not None:
        store.save_company_profile(updated)
    return updated.to_dict()


@router.get("/readiness")
def get_readiness(
    request: Request,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return {"items": _profile(request).readiness()}


@router.post("/pricing/markup")
def calculate_markup(
    request: Request,
    payload: MarkupRequest,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    repository = getattr(request.app.state, "analysis_repo", None)
    if repository is None:
        raise HTTPException(status_code=503, detail="Repositório de análises indisponível.")
    try:
        return price_from_profile(
            profile=_profile(request),
            items=repository.get_all(workspace_id=workspace_id),
            unit_cash_cost=Decimal(payload.unit_cash_cost),
            platform_fee_percent=Decimal(payload.platform_fee_percent),
            units=payload.units,
            target_margin_percent=(
                Decimal(payload.target_margin_percent) if payload.target_margin_percent else None
            ),
        )
    except (InvalidMarkupInput, InvalidOperation) as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error


@router.post("/pricing/check")
def check_profit(
    request: Request,
    payload: ProfitCheckRequest,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    _profile(request)
    try:
        return calculate_profit_check(
            unit_cash_cost=Decimal(payload.unit_cash_cost),
            platform_fee_percent=Decimal(payload.platform_fee_percent),
            tax_rate_percent=Decimal(payload.tax_rate_percent),
            monthly_fixed_cost=Decimal(payload.monthly_fixed_cost),
            declared_monthly_revenue=Decimal(payload.declared_monthly_revenue),
            units=payload.units,
            target_sale_price=Decimal(payload.target_sale_price),
        )
    except (InvalidMarkupInput, InvalidOperation) as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error


@router.get("/dre")
def get_company_dre(
    request: Request,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    repository = getattr(request.app.state, "analysis_repo", None)
    if repository is None:
        raise HTTPException(status_code=503, detail="Repositório de análises indisponível.")
    items = repository.get_all(workspace_id=workspace_id)
    result = build_company_dre(items, _profile(request))
    return mask_payload(result) if masking_enabled(request) else result
