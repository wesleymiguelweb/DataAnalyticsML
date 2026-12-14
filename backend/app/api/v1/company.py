"""Rotas do perfil financeiro da empresa (tributação e custos internos)."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from backend.app.analytics.category_fees import derive_category_fees
from backend.app.analytics.company_dre import build_company_dre
from backend.app.analytics.pricing import (
    InvalidMarkupInput,
    calculate_profit_check,
    price_from_profile,
)
from backend.app.analytics.product_calculator import (
    InvalidCalculatorInput,
    calculate_product_scenario,
)
from backend.app.company.profile import CompanyProfile, InvalidCompanyProfile, apply_update
from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.core.masking import mask_payload
from backend.app.core.security import masking_enabled

router = APIRouter(prefix="/api/v1/company", tags=["company"])


class CompanyProfileUpdate(BaseModel):
    tax_regime: Literal["not_declared", "mei", "simples_nacional", "lucro_presumido", "lucro_real"] | None = None
    effective_tax_rate_percent: str | None = Field(default=None, max_length=20)
    monthly_fixed_cost: str | None = Field(default=None, max_length=20)
    min_margin_guardrail_percent: str | None = Field(default=None, max_length=20)
    dre_competence: Literal["not_declared", "invoice_issuance", "order_approval"] | None = None
    packaging_cost: str | None = Field(default=None, max_length=20)
    distribute_ads_cost_to_orders: bool | None = None
    separate_advertising_from_profit: bool | None = None
    deduct_ads_from_dashboard_profit: bool | None = None
    full_outsourced_distribution: bool | None = None
    full_collection_cost_per_m3: str | None = Field(default=None, max_length=20)
    full_items_per_m3: str | None = Field(default=None, max_length=20)
    full_pay_collection_to_warehouse: bool | None = None
    flex_outsourced_distribution: bool | None = None
    flex_carrier_cost: str | None = Field(default=None, max_length=20)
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


class ProductCalculatorRequest(BaseModel):
    sale_price: str | None = Field(default=None, max_length=20)
    product_cost: str | None = Field(default=None, max_length=20)
    platform_fee_percent: str | None = Field(default=None, max_length=20)
    tax_rate_percent: str | None = Field(default=None, max_length=20)
    marketplace_shipping_cost: str | None = Field(default=None, max_length=20)
    storage_cost: str | None = Field(default=None, max_length=20)
    collection_cost: str | None = Field(default=None, max_length=20)
    packaging_cost: str | None = Field(default=None, max_length=20)
    roas_target: str | None = Field(default=None, max_length=20)
    ads_sales_share_percent: str | None = Field(default=None, max_length=20)
    monthly_visits: str | None = Field(default=None, max_length=20)
    visit_to_sale_percent: str | None = Field(default=None, max_length=20)
    listing_type: Literal["classic", "premium"] = "classic"
    shipping_mode: Literal["full", "flex", "coleta"] = "full"
    free_fast_shipping: bool = False
    flex_bonus_amount: str | None = Field(default=None, max_length=20)
    shipping_subsidy_amount: str | None = Field(default=None, max_length=20)
    fixed_fee_amount: str | None = Field(default=None, max_length=20)
    currency_code: str = Field(default="BRL", min_length=3, max_length=3)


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


@router.get("/pricing/category-fees")
def list_category_fees(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    currency_code: str | None = None,
    category: str | None = None,
    listing_type: str | None = None,
    unit_price: str | None = None,
    page: int = 1,
    page_size: int = 25,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Taxa efetiva por categoria observada nas planilhas de pedidos publicadas."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    if page < 1 or page_size < 1 or page_size > 100:
        raise HTTPException(status_code=422, detail={"message": "page deve ser >= 1 e page_size entre 1 e 100."})
    try:
        unit_price_value = Decimal(unit_price) if unit_price else None
    except InvalidOperation as error:
        raise HTTPException(status_code=422, detail={"message": "unit_price deve ser um decimal válido."}) from error

    facts = store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id)
    result = derive_category_fees(
        facts,
        currency_code=currency_code,
        category=category,
        listing_type=listing_type,
        unit_price=unit_price_value,
    )
    items = result.pop("items")
    total = len(items)
    start = (page - 1) * page_size
    result.update(
        {
            "items": items[start : start + page_size],
            "page": page,
            "page_size": page_size,
            "total": total,
            "total_pages": (total + page_size - 1) // page_size if total else 0,
            "has_more": start + page_size < total,
        }
    )
    return result


@router.post("/pricing/product-calculator")
def calculate_product(
    request: Request,
    payload: ProductCalculatorRequest,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Cenário unitário estilo Cargoos, calculado no servidor com Decimal.

    Todos os valores monetários e percentuais chegam como string decimal
    (ou ``null`` quando não informados). Componente vazio nunca vira zero.
    """
    authorize_workspace(request, workspace_id, principal)

    def dec(value: str | None) -> Decimal | None:
        if value is None or value.strip() == "":
            return None
        return Decimal(value.strip())

    try:
        return calculate_product_scenario(
            sale_price=dec(payload.sale_price),
            product_cost=dec(payload.product_cost),
            platform_fee_percent=dec(payload.platform_fee_percent),
            tax_rate_percent=dec(payload.tax_rate_percent),
            marketplace_shipping_cost=dec(payload.marketplace_shipping_cost),
            storage_cost=dec(payload.storage_cost),
            collection_cost=dec(payload.collection_cost),
            packaging_cost=dec(payload.packaging_cost),
            roas_target=dec(payload.roas_target),
            ads_sales_share_percent=dec(payload.ads_sales_share_percent),
            monthly_visits=dec(payload.monthly_visits),
            visit_to_sale_percent=dec(payload.visit_to_sale_percent),
            listing_type=payload.listing_type,
            shipping_mode=payload.shipping_mode,
            free_fast_shipping=payload.free_fast_shipping,
            flex_bonus_amount=dec(payload.flex_bonus_amount),
            shipping_subsidy_amount=dec(payload.shipping_subsidy_amount),
            fixed_fee_amount=dec(payload.fixed_fee_amount),
            currency_code=payload.currency_code.upper(),
        )
    except (InvalidCalculatorInput, InvalidOperation) as error:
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
    if not items:
        # Sem análises de produto, as somas saíam 0,00: zero não é "não há dado". As linhas ficam
        # indisponíveis e a tela aponta para o DRE do mês, que lê as vendas importadas.
        for line in result.get("lines") or []:
            if isinstance(line, dict):
                for key in ("value", "amount"):
                    if key in line:
                        line[key] = None
                line["status"] = "unavailable"
        result["totals"] = {key: None for key in (result.get("totals") or {})}
        result["status"] = "unavailable"
        result.setdefault("warnings", []).insert(
            0, "Este DRE usa as análises de produto, e não há nenhuma neste workspace. Para as vendas importadas, "
               "use Resultado › DRE do mês.")
    return mask_payload(result) if masking_enabled(request) else result
