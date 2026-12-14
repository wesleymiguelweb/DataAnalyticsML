"""Rotas de publicidade: orçamento interno, ledger, gasto efetivo e métricas.

Regras aplicadas nestas rotas:

- Alocação não é despesa. Apenas ``/budgets/spend`` registra consumo de verba.
- Nenhum valor de campanha é copiado para anúncios; cada nível tem seu fato.
- Gasto interno e gasto nativo da fonte são comparados, nunca somados.
- Moeda, janela e regra de atribuição precisam ser compatíveis para agregar.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Literal, NoReturn

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.app.analytics.ads_metrics_service import (
    AdsMetricDuplicateError,
    AdsMetricsService,
)
from backend.app.analytics.attribution import (
    AttributionConsistencyError,
    policies_as_dicts,
)
from backend.app.analytics.engine import AttributionScopeError
from backend.app.budget.allocation import recommend_allocation
from backend.app.budget.service import (
    BudgetExceededError,
    BudgetManagementService,
    SpendValidationError,
    SuballocationExceededError,
    budget_actor,
)
from backend.app.core.auth import (
    Principal,
    authorize_workspace,
    get_principal,
    require_role,
)
from backend.app.domain.models import (
    AdBudgetAllocation,
    AttributionRule,
    BudgetPlan,
    BudgetPool,
    CampaignBudgetAllocation,
    CoverageStatus,
    SpendScope,
)

router = APIRouter(prefix="/api/v1/advertising", tags=["advertising"])

ZERO = Decimal("0")

_budget_service = BudgetManagementService()
_ads_metrics_service = AdsMetricsService()


def get_budget_service(request: Request) -> BudgetManagementService:
    """Dependência substituível em testes; em produção usa o serviço persistido."""
    service = getattr(request.app.state, "budget_service", None)
    return service if service is not None else _budget_service


def get_ads_metrics_service(request: Request) -> AdsMetricsService:
    """Dependência substituível em testes."""
    return getattr(request.app.state, "ads_metrics_service", _ads_metrics_service)


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value)


def _pool_in_scope(
    service: BudgetManagementService,
    pool_id: str,
    request: Request,
    principal: Principal,
) -> BudgetPool:
    try:
        pool = service.get_pool(pool_id)
    except KeyError as error:
        _raise_http(error)
    authorize_workspace(request, pool.workspace_id, principal)
    return pool


def _plan_in_scope(
    service: BudgetManagementService,
    plan_id: str,
    request: Request,
    principal: Principal,
) -> BudgetPlan:
    try:
        plan = service.get_plan(plan_id)
    except KeyError as error:
        _raise_http(error)
    _pool_in_scope(service, plan.budget_pool_id, request, principal)
    return plan


def _campaign_allocation_in_scope(
    service: BudgetManagementService,
    allocation_id: str,
    request: Request,
    principal: Principal,
) -> CampaignBudgetAllocation:
    try:
        allocation = service.get_campaign_allocation(allocation_id)
    except KeyError as error:
        _raise_http(error)
    _plan_in_scope(service, allocation.budget_plan_id, request, principal)
    return allocation


def _ad_allocation_in_scope(
    service: BudgetManagementService,
    allocation_id: str,
    request: Request,
    principal: Principal,
) -> AdBudgetAllocation:
    try:
        allocation = service.get_ad_allocation(allocation_id)
    except KeyError as error:
        _raise_http(error)
    _campaign_allocation_in_scope(
        service, allocation.campaign_allocation_id, request, principal
    )
    return allocation


def _raise_http(error: Exception) -> NoReturn:
    if isinstance(error, KeyError):
        raise HTTPException(status_code=404, detail=str(error).strip("'\"")) from error
    if isinstance(
        error,
        (
            BudgetExceededError,
            SuballocationExceededError,
            SpendValidationError,
            AdsMetricDuplicateError,
        ),
    ):
        raise HTTPException(status_code=409, detail=str(error)) from error
    if isinstance(error, (AttributionConsistencyError, AttributionScopeError)):
        raise HTTPException(status_code=409, detail=str(error)) from error
    if isinstance(error, ValueError):
        raise HTTPException(status_code=422, detail=str(error)) from error
    raise error


# ----------------------------------------------------------------------
# Schemas
# ----------------------------------------------------------------------


class PoolCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workspace_id: str = Field(min_length=1)
    profile_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    total_amount: Decimal = Field(gt=0)
    currency: str = Field(default="BRL", min_length=3, max_length=3)
    period_start: date | None = None
    period_end: date | None = None
    funding_label: str = "Recursos Próprios"
    idempotency_key: str | None = None


class PlanCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    budget_pool_id: str = Field(min_length=1)
    version: int = Field(ge=1)
    period_start: date
    period_end: date
    total_allocated: Decimal = Field(gt=0)
    currency: str = Field(default="BRL", min_length=3, max_length=3)
    idempotency_key: str | None = None


class AllocationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    allocation_type: Literal["campaign", "ad"]
    amount: Decimal = Field(gt=0)
    currency: str = Field(default="BRL", min_length=3, max_length=3)
    idempotency_key: str | None = None
    budget_plan_id: str | None = None
    campaign_id: str | None = None
    campaign_allocation_id: str | None = None
    listing_id: str | None = None
    ad_group_id: str | None = None


class TransferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_campaign_id: str = Field(min_length=1)
    amount: Decimal = Field(gt=0)
    reason: str = "Remanejamento de verba"
    idempotency_key: str | None = None


class ReleaseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: Decimal = Field(gt=0)
    reason: str = "Liberação de verba não consumida"
    idempotency_key: str | None = None


class SpendCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign_allocation_id: str | None = None
    ad_allocation_id: str | None = None
    scope: Literal["ad", "campaign_unallocated"] | None = None
    amount: Decimal = Field(gt=0)
    spend_date: date
    currency: str | None = None
    idempotency_key: str | None = None
    notes: str = ""


class MetricFactCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    workspace_id: str = Field(min_length=1)
    profile_id: str = Field(min_length=1)
    data_source_id: str = Field(min_length=1)
    metric_grain: Literal["campaign", "ad_group", "ad", "aggregate_profile"]
    entity_id: str = Field(min_length=1)
    fact_date: date = Field(alias="date")
    impressions: int = Field(ge=0)
    clicks: int = Field(ge=0)
    spend: Decimal = Field(ge=0)
    total_attributed_revenue: Decimal = Field(ge=0)
    currency: str = Field(default="BRL", min_length=3, max_length=3)
    direct_attributed_units: int | None = Field(default=None, ge=0)
    direct_attributed_revenue: Decimal | None = Field(default=None, ge=0)
    indirect_attributed_units: int | None = Field(default=None, ge=0)
    indirect_attributed_revenue: Decimal | None = Field(default=None, ge=0)
    total_attributed_units: int = Field(default=0, ge=0)
    halo_attributed_units: int | None = Field(default=None, ge=0)
    halo_attributed_revenue: Decimal | None = Field(default=None, ge=0)
    attribution_window_days: int | None = Field(default=None, ge=1, le=90)
    attribution_rule: Literal["last_click", "last_click_or_view", "platform_default"] | None = None
    impressions_earned_share_percent: Decimal | None = Field(default=None, ge=0, le=100)
    impressions_lost_to_budget_share_percent: Decimal | None = Field(default=None, ge=0, le=100)
    impressions_lost_to_rank_share_percent: Decimal | None = Field(default=None, ge=0, le=100)
    campaign_id: str | None = None
    ad_group_id: str | None = None
    ad_id: str | None = None
    import_batch_id: str | None = None
    source_metric_version: str | None = None


# ----------------------------------------------------------------------
# Envelopes e planos
# ----------------------------------------------------------------------


@router.post("/budgets/pools", status_code=201)
def create_budget_pool(
    payload: PoolCreateRequest,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    if payload.period_start and payload.period_end and payload.period_end < payload.period_start:
        raise HTTPException(status_code=422, detail="period_end não pode ser anterior a period_start.")
    try:
        with budget_actor(principal.operator_id):
            pool = service.create_pool(
                workspace_id=payload.workspace_id,
                profile_id=payload.profile_id,
                name=payload.name,
                total_amount=payload.total_amount,
                currency=payload.currency,
                period_start=payload.period_start,
                period_end=payload.period_end,
                funding_label=payload.funding_label,
                idempotency_key=payload.idempotency_key,
            )
    except (BudgetExceededError, ValueError) as error:
        _raise_http(error)
    return {
        "id": pool.id,
        "workspace_id": pool.workspace_id,
        "profile_id": pool.profile_id,
        "name": pool.name,
        "total_amount": _money(pool.total_amount),
        "currency": pool.currency,
        "period_start": pool.period_start,
        "period_end": pool.period_end,
        "funding_label": pool.funding_label,
        "status": pool.status,
    }


@router.get("/budgets/pools")
def list_budget_pools(
    request: Request,
    workspace_id: str = Query(min_length=1),
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    pools = service.list_pools(workspace_id=workspace_id)
    return {
        "count": len(pools),
        "items": [
            {
                "id": pool.id,
                "workspace_id": pool.workspace_id,
                "profile_id": pool.profile_id,
                "name": pool.name,
                "total_amount": _money(pool.total_amount),
                "currency": pool.currency,
                "period_start": pool.period_start,
                "period_end": pool.period_end,
                "status": pool.status,
            }
            for pool in pools
        ],
    }


@router.post("/budgets/plans", status_code=201)
def create_budget_plan(
    payload: PlanCreateRequest,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    try:
        _pool_in_scope(service, payload.budget_pool_id, request, principal)
        with budget_actor(principal.operator_id):
            plan = service.create_plan(
                budget_pool_id=payload.budget_pool_id,
                version=payload.version,
                period_start=payload.period_start,
                period_end=payload.period_end,
                total_allocated=payload.total_allocated,
                currency=payload.currency,
                approved_by=principal.operator_id,
                idempotency_key=payload.idempotency_key,
            )
    except (BudgetExceededError, ValueError) as error:
        _raise_http(error)
    return {
        "id": plan.id,
        "budget_pool_id": plan.budget_pool_id,
        "version": plan.version,
        "total_allocated": _money(plan.total_allocated),
        "period_start": plan.period_start,
        "period_end": plan.period_end,
        "currency": plan.currency,
        "status": plan.status,
        "approved_by": plan.approved_by,
    }


@router.get("/budgets/plans")
def list_budget_plans(
    request: Request,
    workspace_id: str = Query(min_length=1),
    budget_pool_id: str | None = None,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    if budget_pool_id is not None:
        pool = _pool_in_scope(service, budget_pool_id, request, principal)
        if pool.workspace_id != workspace_id:
            raise HTTPException(status_code=404, detail="Envelope não encontrado.")
        plans = service.list_plans(budget_pool_id=budget_pool_id)
    else:
        plans = [
            plan
            for pool in service.list_pools(workspace_id=workspace_id)
            for plan in service.list_plans(budget_pool_id=pool.id)
        ]
    return {
        "count": len(plans),
        "items": [
            {
                "id": plan.id,
                "budget_pool_id": plan.budget_pool_id,
                "version": plan.version,
                "total_allocated": _money(plan.total_allocated),
                "period_start": plan.period_start,
                "period_end": plan.period_end,
                "currency": plan.currency,
                "status": plan.status,
            }
            for plan in plans
        ],
    }


@router.post("/budgets/plans/{plan_id}/approve")
def approve_budget_plan(
    plan_id: str,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    try:
        _plan_in_scope(service, plan_id, request, principal)
        with budget_actor(principal.operator_id):
            plan = service.approve_plan(plan_id, approved_by=principal.operator_id)
    except KeyError as error:
        _raise_http(error)
    return {
        "id": plan.id,
        "status": plan.status,
        "approved_by": plan.approved_by,
        "approved_at": plan.approved_at,
    }


# ----------------------------------------------------------------------
# Alocações, transferências e liberações
# ----------------------------------------------------------------------


@router.post("/budgets/allocations", status_code=201)
def create_allocation(
    payload: AllocationCreateRequest,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    try:
        if payload.allocation_type == "campaign":
            if not payload.budget_plan_id or not payload.campaign_id:
                raise ValueError("Alocação de campanha exige budget_plan_id e campaign_id.")
            _plan_in_scope(service, payload.budget_plan_id, request, principal)
            with budget_actor(principal.operator_id):
                allocation = service.allocate_to_campaign(
                    budget_plan_id=payload.budget_plan_id,
                    campaign_id=payload.campaign_id,
                    amount=payload.amount,
                    currency=payload.currency,
                    idempotency_key=payload.idempotency_key,
                )
            return {
                "allocation_type": "campaign",
                "id": allocation.id,
                "budget_plan_id": allocation.budget_plan_id,
                "campaign_id": allocation.campaign_id,
                "allocated_amount": _money(allocation.allocated_amount),
                "reserved_amount": _money(allocation.reserved_amount),
                "currency": allocation.currency,
                "status": allocation.status,
            }

        if not payload.campaign_allocation_id or not payload.listing_id:
            raise ValueError("Subalocação de anúncio exige campaign_allocation_id e listing_id.")
        _campaign_allocation_in_scope(
            service, payload.campaign_allocation_id, request, principal
        )
        with budget_actor(principal.operator_id):
            suballocation = service.suballocate_to_ad(
                campaign_allocation_id=payload.campaign_allocation_id,
                listing_id=payload.listing_id,
                amount=payload.amount,
                currency=payload.currency,
                idempotency_key=payload.idempotency_key,
                ad_group_id=payload.ad_group_id,
            )
        return {
            "allocation_type": "ad",
            "id": suballocation.id,
            "campaign_allocation_id": suballocation.campaign_allocation_id,
            "listing_id": suballocation.listing_id,
            "ad_group_id": suballocation.ad_group_id,
            "allocated_amount": _money(suballocation.allocated_amount),
            "currency": suballocation.currency,
            "status": suballocation.status,
        }
    except KeyError as error:
        _raise_http(error)
    except (BudgetExceededError, SuballocationExceededError, ValueError) as error:
        _raise_http(error)


@router.get("/budgets/allocations")
def list_allocations(
    request: Request,
    workspace_id: str = Query(min_length=1),
    budget_plan_id: str | None = None,
    campaign_allocation_id: str | None = None,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    if campaign_allocation_id is not None:
        parent = _campaign_allocation_in_scope(
            service, campaign_allocation_id, request, principal
        )
        plan = service.get_plan(parent.budget_plan_id)
        pool = service.get_pool(plan.budget_pool_id)
        if pool.workspace_id != workspace_id:
            raise HTTPException(status_code=404, detail="Alocação não encontrada.")
        ads = service.list_ad_allocations(campaign_allocation_id=campaign_allocation_id)
        return {
            "count": len(ads),
            "items": [
                {
                    "allocation_type": "ad",
                    "id": ad.id,
                    "campaign_allocation_id": ad.campaign_allocation_id,
                    "listing_id": ad.listing_id,
                    "ad_group_id": ad.ad_group_id,
                    "allocated_amount": _money(ad.allocated_amount),
                    "currency": ad.currency,
                    "status": ad.status,
                }
                for ad in ads
            ],
        }

    if budget_plan_id is not None:
        plan = _plan_in_scope(service, budget_plan_id, request, principal)
        pool = service.get_pool(plan.budget_pool_id)
        if pool.workspace_id != workspace_id:
            raise HTTPException(status_code=404, detail="Plano não encontrado.")
        campaigns = service.list_campaign_allocations(budget_plan_id=budget_plan_id)
    else:
        plans = [
            plan
            for pool in service.list_pools(workspace_id=workspace_id)
            for plan in service.list_plans(budget_pool_id=pool.id)
        ]
        campaigns = [
            allocation
            for plan in plans
            for allocation in service.list_campaign_allocations(budget_plan_id=plan.id)
        ]
    return {
        "count": len(campaigns),
        "items": [
            {
                "allocation_type": "campaign",
                "id": allocation.id,
                "budget_plan_id": allocation.budget_plan_id,
                "campaign_id": allocation.campaign_id,
                "allocated_amount": _money(allocation.allocated_amount),
                "reserved_amount": _money(allocation.reserved_amount),
                "currency": allocation.currency,
                "status": allocation.status,
            }
            for allocation in campaigns
        ],
    }


@router.post("/budgets/allocations/{allocation_id}/transfer")
def transfer_allocation(
    allocation_id: str,
    payload: TransferRequest,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    try:
        source = _campaign_allocation_in_scope(service, allocation_id, request, principal)
        with budget_actor(principal.operator_id):
            service.transfer_between_campaigns(
                budget_plan_id=source.budget_plan_id,
                source_campaign_id=source.campaign_id,
                target_campaign_id=payload.target_campaign_id,
                amount=payload.amount,
                currency=source.currency,
                reason=payload.reason,
                idempotency_key=payload.idempotency_key,
            )
        updated_source = service.get_campaign_allocation(allocation_id)
    except (KeyError, BudgetExceededError, ValueError) as error:
        _raise_http(error)
    return {
        "source_allocation_id": allocation_id,
        "source_campaign_id": updated_source.campaign_id,
        "source_allocated_amount": _money(updated_source.allocated_amount),
        "target_campaign_id": payload.target_campaign_id,
        "transferred_amount": _money(payload.amount),
        "currency": updated_source.currency,
    }


@router.post("/budgets/allocations/{allocation_id}/release")
def release_allocation(
    allocation_id: str,
    payload: ReleaseRequest,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    try:
        _campaign_allocation_in_scope(service, allocation_id, request, principal)
        with budget_actor(principal.operator_id):
            allocation = service.release_campaign_allocation(
                campaign_allocation_id=allocation_id,
                amount=payload.amount,
                reason=payload.reason,
                idempotency_key=payload.idempotency_key,
            )
    except (KeyError, BudgetExceededError, ValueError) as error:
        _raise_http(error)
    return {
        "id": allocation.id,
        "campaign_id": allocation.campaign_id,
        "allocated_amount": _money(allocation.allocated_amount),
        "released_amount": _money(payload.amount),
        "currency": allocation.currency,
    }


# ----------------------------------------------------------------------
# Gasto efetivo
# ----------------------------------------------------------------------


@router.post("/budgets/spend", status_code=201)
def record_effective_spend(
    payload: SpendCreateRequest,
    request: Request,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    campaign_allocation_id = payload.campaign_allocation_id
    if payload.ad_allocation_id is not None and campaign_allocation_id is None:
        try:
            ad_allocation = _ad_allocation_in_scope(
                service, payload.ad_allocation_id, request, principal
            )
        except KeyError as error:
            _raise_http(error)
        campaign_allocation_id = ad_allocation.campaign_allocation_id

    if campaign_allocation_id is None:
        raise HTTPException(
            status_code=422,
            detail="Informe campaign_allocation_id ou ad_allocation_id.",
        )

    _campaign_allocation_in_scope(service, campaign_allocation_id, request, principal)

    try:
        with budget_actor(principal.operator_id):
            record = service.record_spend(
                campaign_allocation_id=campaign_allocation_id,
                amount=payload.amount,
                spend_date=payload.spend_date,
                currency=payload.currency,
                scope=SpendScope(payload.scope) if payload.scope else None,
                ad_allocation_id=payload.ad_allocation_id,
                idempotency_key=payload.idempotency_key,
                notes=payload.notes,
            )
    except (KeyError, SpendValidationError, ValueError) as error:
        _raise_http(error)

    return {
        "id": record.id,
        "campaign_allocation_id": record.campaign_allocation_id,
        "ad_allocation_id": record.ad_allocation_id,
        "scope": record.scope.value,
        "listing_id": record.listing_id,
        "amount": _money(record.amount),
        "currency": record.currency,
        "spend_date": record.spend_date,
        "idempotency_key": record.idempotency_key,
        "recorded_by": record.recorded_by,
        "notes": record.notes,
    }


@router.get("/budgets/spend")
def list_effective_spend(
    request: Request,
    workspace_id: str = Query(min_length=1),
    campaign_allocation_id: str | None = None,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    if campaign_allocation_id is not None:
        allocation = _campaign_allocation_in_scope(
            service, campaign_allocation_id, request, principal
        )
        plan = service.get_plan(allocation.budget_plan_id)
        if service.get_pool(plan.budget_pool_id).workspace_id != workspace_id:
            raise HTTPException(status_code=404, detail="Alocação não encontrada.")
        records = service.list_spend_records(campaign_allocation_id=campaign_allocation_id)
    else:
        records = [
            record
            for pool in service.list_pools(workspace_id=workspace_id)
            for plan in service.list_plans(budget_pool_id=pool.id)
            for allocation in service.list_campaign_allocations(budget_plan_id=plan.id)
            for record in service.list_spend_records(campaign_allocation_id=allocation.id)
        ]
    return {
        "count": len(records),
        "items": [
            {
                "id": record.id,
                "campaign_allocation_id": record.campaign_allocation_id,
                "ad_allocation_id": record.ad_allocation_id,
                "scope": record.scope.value,
                "listing_id": record.listing_id,
                "amount": _money(record.amount),
                "currency": record.currency,
                "spend_date": record.spend_date,
                "recorded_by": record.recorded_by,
                "notes": record.notes,
            }
            for record in records
        ],
    }


# ----------------------------------------------------------------------
# Resumos, ledger e reconciliação
# ----------------------------------------------------------------------


def _serialize_pacing(pacing: Any) -> dict[str, Any] | None:
    if pacing is None:
        return None
    return {
        "status": pacing.status,
        "elapsed_days": pacing.elapsed_days,
        "total_days": pacing.total_days,
        "expected_spend_to_date": _money(pacing.expected_spend_to_date),
        "pacing_percent": _money(pacing.pacing_percent),
        "projected_spend": _money(pacing.projected_spend),
        "projected_over_allocation": pacing.projected_over_allocation,
    }


def _serialize_campaign_summary(summary: Any) -> dict[str, Any]:
    return {
        "campaign_id": summary.campaign_id,
        "campaign_name": summary.campaign_name,
        "allocated_amount": _money(summary.allocated_amount),
        "suballocated_amount": _money(summary.suballocated_amount),
        "unsuballocated_amount": _money(summary.unsuballocated_amount),
        "reserved_amount": _money(summary.reserved_amount),
        "effective_spend": _money(summary.effective_spend),
        "remaining_balance": _money(summary.remaining_balance),
        "percent_consumed": _money(summary.percent_consumed),
        "currency": summary.currency,
        "over_allocation": summary.over_allocation,
        "pacing": _serialize_pacing(summary.pacing),
    }


@router.get("/budgets/summary")
def budget_summary(
    request: Request,
    workspace_id: str = Query(min_length=1),
    pool_id: str | None = None,
    as_of: date | None = None,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    try:
        authorize_workspace(request, workspace_id, principal)
        if pool_id:
            pool = _pool_in_scope(service, pool_id, request, principal)
            if pool.workspace_id != workspace_id:
                raise HTTPException(status_code=404, detail="Envelope não encontrado.")
            pools = [pool]
        else:
            pools = service.list_pools(workspace_id=workspace_id)
        summaries = [
            service.get_pool_financial_summary(pool.id, as_of=as_of) for pool in pools
        ]
    except KeyError as error:
        _raise_http(error)

    return {
        "as_of": as_of or date.today(),
        "pools": [
            {
                "pool_id": summary.pool_id,
                "name": summary.name,
                "currency": summary.currency,
                "funded_amount": _money(summary.funded_amount),
                "planned_amount": _money(summary.planned_amount),
                "allocated_amount": _money(summary.allocated_amount),
                "reserved_amount": _money(summary.reserved_amount),
                "unplanned_amount": _money(summary.unplanned_amount),
                "unallocated_plan_amount": _money(summary.unallocated_plan_amount),
                "effective_spend": _money(summary.effective_spend),
                "current_plan_effective_spend": _money(summary.current_plan_effective_spend),
                "remaining_balance": _money(summary.remaining_balance),
                "has_approved_plan": summary.has_approved_plan,
                "over_allocation_campaigns": summary.over_allocation_campaigns,
                "pacing": _serialize_pacing(summary.pacing),
                "campaigns": [_serialize_campaign_summary(c) for c in summary.campaigns],
            }
            for summary in summaries
        ],
    }


@router.get("/budgets/recommendation")
def budget_recommendation(
    request: Request,
    workspace_id: str = Query(min_length=1),
    profile_id: str = "loja_oficial",
    envelope_amount: str = "3000.00",
    currency_code: str = "BRL",
    test_reserve_percent: str = "10",
    pool_id: str | None = None,
    budget: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Sugestão de alocação do envelope a partir dos dados disponíveis.

    Fontes: fatos de Ads publicados (grão campanha) e análises operacionais
    (contribuição antes/depois de Ads). Nenhuma campanha externa é alterada.
    """
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    try:
        envelope = Decimal(envelope_amount)
        reserve = Decimal(test_reserve_percent)
    except Exception as error:
        raise HTTPException(status_code=422, detail={"message": "Envelope e reserva devem ser decimais válidos."}) from error

    import json as _json

    def _fact_payload(fact: Any) -> dict[str, Any]:
        if isinstance(fact, dict) and isinstance(fact.get("payload"), str):
            try:
                parsed = _json.loads(fact["payload"])
                return parsed if isinstance(parsed, dict) else {}
            except ValueError:
                return {}
        if isinstance(fact, dict) and isinstance(fact.get("payload"), dict):
            return fact["payload"]
        return fact if isinstance(fact, dict) else {}

    def _dec(value: Any) -> Decimal | None:
        if value is None:
            return None
        try:
            return Decimal(str(value))
        except (InvalidOperation, ValueError, TypeError):
            return None

    campaigns: dict[str, dict[str, Any]] = {}

    def _bucket(campaign_id: str, campaign_name: str | None) -> dict[str, Any]:
        return campaigns.setdefault(
            campaign_id,
            {
                "campaign_id": campaign_id,
                "campaign_name": campaign_name or campaign_id,
                "origin": None,
                "spend": None,
                "attributed_revenue": None,
                "orders_attributed": None,
                "contribution_before_ads": None,
                "contribution_after_ads": None,
                "current_allocated": None,
                "effective_spend_recorded": None,
                "_spend": Decimal("0"),
                "_revenue": Decimal("0"),
                "_orders": 0,
                "_has_imported": False,
            },
        )

    # 1) Fatos de Ads publicados: preferir o grão campanha (nunca somar pai+filho).
    raw_facts: list[Any] = []
    try:
        from backend.app.api.v1.analytics import _load_ads_facts

        loaded, ads_source = _load_ads_facts(
            store, workspace_id=workspace_id, profile_id=profile_id, date_from=None, date_to=None
        )
        raw_facts = [(_fact_payload(fact)) for fact in loaded]
    # Sem fato de Ads legível, a tela mostra "indisponível" em vez de erro ou zero.
    except Exception:  # noqa: BLE001
        ads_source = "unavailable"
        raw_facts = []
    campaign_payloads = [p for p in raw_facts if str(p.get("metric_grain") or "") == "campaign"]
    usable = campaign_payloads or [
        p for p in raw_facts if p.get("campaign_id") or p.get("campaign_name")
    ]
    excluded_currency = 0
    for payload in usable:
        currency = str(payload.get("currency") or payload.get("currency_code") or currency_code).upper()
        if currency != currency_code.upper():
            excluded_currency += 1
            continue
        campaign_id = str(payload.get("campaign_id") or payload.get("entity_id") or "").strip()
        campaign_name = payload.get("campaign_name")
        if not campaign_id:
            continue
        bucket = _bucket(campaign_id, str(campaign_name) if campaign_name else None)
        bucket["origin"] = ads_source
        bucket["_has_imported"] = True
        spend = _dec(payload.get("spend"))
        revenue = _dec(
            payload.get("attributed_revenue")
            or payload.get("total_attributed_revenue")
            or payload.get("current_revenue")
        )
        if spend is not None:
            bucket["_spend"] += spend
        if revenue is not None:
            bucket["_revenue"] += revenue
        orders = payload.get("attributed_orders") or payload.get("total_attributed_orders")
        if isinstance(orders, int):
            bucket["_orders"] += orders

    # 2) Análises operacionais: contribuição por campanha (origem declarada na linha).
    repository = getattr(request.app.state, "analysis_repo", None)
    unassigned_analyses = 0
    if repository is not None:
        for item in repository.get_all(workspace_id=workspace_id):
            if str(getattr(item, "currency_code", currency_code)).upper() != currency_code.upper():
                continue
            campaign_id = str(getattr(item, "campaign_id", "") or "").strip()
            if not campaign_id:
                unassigned_analyses += 1
                continue
            bucket = _bucket(campaign_id, getattr(item, "campaign_name", None))
            if not bucket["_has_imported"]:
                bucket["origin"] = str(getattr(item, "data_origin", "manual_entry"))
                bucket["_spend"] += _dec(getattr(item, "current_spend", None)) or ZERO
                bucket["_revenue"] += _dec(getattr(item, "current_revenue", None)) or ZERO
            before = _dec(getattr(item, "contribution_before_ads", None))
            after = _dec(getattr(item, "contribution_after_ads", None))
            bucket["contribution_before_ads"] = (bucket["contribution_before_ads"] or ZERO) + (before or ZERO) if before is not None else bucket["contribution_before_ads"]
            bucket["contribution_after_ads"] = (bucket["contribution_after_ads"] or ZERO) + (after or ZERO) if after is not None else bucket["contribution_after_ads"]

    # 3) Alocações do envelope interno (se informado) para comparar sugerido × atual.
    if pool_id:
        try:
            pool = _pool_in_scope(budget, pool_id, request, principal)
            if pool.workspace_id != workspace_id:
                raise HTTPException(status_code=404, detail="Envelope não encontrado.")
            summary = budget.get_pool_financial_summary(pool.id)
            for campaign_summary in summary.campaigns:
                bucket = _bucket(str(campaign_summary.campaign_id), campaign_summary.campaign_name)
                bucket["current_allocated"] = campaign_summary.allocated_amount
                bucket["effective_spend_recorded"] = campaign_summary.effective_spend
        except KeyError as error:
            _raise_http(error)

    ZERO_LOCAL = Decimal("0")
    campaign_inputs: list[dict[str, Any]] = []
    for bucket in campaigns.values():
        campaign_inputs.append(
            {
                "campaign_id": bucket["campaign_id"],
                "campaign_name": bucket["campaign_name"],
                "origin": bucket["origin"],
                "spend": bucket["_spend"] if bucket["_has_imported"] or bucket["_spend"] != ZERO_LOCAL else None,
                "attributed_revenue": bucket["_revenue"] if bucket["_has_imported"] or bucket["_revenue"] != ZERO_LOCAL else None,
                "orders_attributed": bucket["_orders"] or None,
                "contribution_before_ads": bucket["contribution_before_ads"],
                "contribution_after_ads": bucket["contribution_after_ads"],
                "current_allocated": bucket["current_allocated"],
                "effective_spend_recorded": bucket["effective_spend_recorded"],
            }
        )

    try:
        result = recommend_allocation(
            envelope_amount=envelope,
            campaigns=campaign_inputs,
            currency_code=currency_code.upper(),
            test_reserve_percent=reserve,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
    result["sources"] = {
        "ads_facts": ads_source,
        "operational_analyses": "analysis_repo" if repository is not None else "unavailable",
        "excluded_other_currency_facts": excluded_currency,
        "unassigned_analyses_excluded": unassigned_analyses,
        "pool_id": pool_id,
    }
    return result


@router.get("/budgets/ledger")
def budget_ledger(
    request: Request,
    workspace_id: str = Query(min_length=1),
    pool_id: str | None = None,
    service: BudgetManagementService = Depends(get_budget_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    if pool_id is not None:
        pool = _pool_in_scope(service, pool_id, request, principal)
        if pool.workspace_id != workspace_id:
            raise HTTPException(status_code=404, detail="Envelope não encontrado.")
        entries = service.get_ledger(budget_pool_id=pool_id)
    else:
        pool_ids = {pool.id for pool in service.list_pools(workspace_id=workspace_id)}
        entries = [entry for entry in service.get_ledger() if entry.budget_pool_id in pool_ids]
    return {
        "count": len(entries),
        "append_only": True,
        "items": [
            {
                "id": entry.id,
                "budget_pool_id": entry.budget_pool_id,
                "entry_type": entry.entry_type.value,
                "amount": _money(entry.amount),
                "currency": entry.currency,
                "occurred_at": entry.occurred_at,
                "created_by": entry.created_by,
                "campaign_id": entry.campaign_id,
                "campaign_allocation_id": entry.campaign_allocation_id,
                "ad_allocation_id": entry.ad_allocation_id,
                "listing_id": entry.listing_id,
                "idempotency_key": entry.idempotency_key,
                "notes": entry.notes,
            }
            for entry in entries
        ],
    }


@router.get("/campaigns/{campaign_id}/budget-performance")
def campaign_budget_performance(
    campaign_id: str,
    request: Request,
    workspace_id: str = Query(min_length=1),
    profile_id: str = Query(min_length=1),
    start_date: date | None = None,
    end_date: date | None = None,
    grain: Literal["campaign", "ad_group", "ad", "aggregate_profile"] = "campaign",
    as_of: date | None = None,
    roas_target: Decimal | None = Query(default=None, gt=0),
    budget: BudgetManagementService = Depends(get_budget_service),
    metrics: AdsMetricsService = Depends(get_ads_metrics_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    allocations = [
        allocation
        for allocation in budget.list_campaign_allocations(campaign_id=campaign_id)
        if allocation.status == "active"
        and budget.get_pool(
            budget.get_plan(allocation.budget_plan_id).budget_pool_id
        ).workspace_id == workspace_id
    ]
    if not allocations:
        raise HTTPException(
            status_code=404,
            detail=f"Nenhuma alocação ativa para a campanha {campaign_id}.",
        )

    allocation = max(
        allocations,
        key=lambda item: budget.get_plan(item.budget_plan_id).version,
    )
    campaign_pool = budget.get_pool(
        budget.get_plan(allocation.budget_plan_id).budget_pool_id
    )
    if campaign_pool.profile_id != profile_id:
        raise HTTPException(status_code=404, detail="Campanha não encontrada no perfil.")

    try:
        summary = budget.get_campaign_financial_summary(allocation.id, as_of=as_of)
        revenue = metrics.revenue_summary(
            workspace_id=workspace_id,
            profile_id=profile_id,
            campaign_id=campaign_id,
            grain=grain,
            start_date=start_date,
            end_date=end_date,
        )
        reconciliation = budget.reconcile_campaign_spend(
            allocation.id, source_spend=revenue.spend
        )
    except (KeyError, AttributionScopeError, AttributionConsistencyError, ValueError) as error:
        _raise_http(error)

    warnings: list[str] = []
    if summary.over_allocation:
        warnings.append("Gasto efetivo interno excede a verba alocada para a campanha.")
    if revenue.coverage_status == CoverageStatus.UNAVAILABLE:
        warnings.append(
            f"Sem fatos de Ads no grão '{grain}' para o período; receita atribuída indisponível."
        )
    if reconciliation["unallocated_campaign_spend"] != Decimal("0"):
        warnings.append(
            "Existe gasto de campanha sem subalocação correspondente por anúncio; "
            "o resíduo permanece visível e não é rateado."
        )
    if (
        revenue.spend is not None
        and revenue.spend != summary.effective_spend
    ):
        warnings.append(
            "Gasto nativo da fonte difere do gasto interno registrado; "
            "os valores são comparados, nunca somados."
        )

    roas_gap: Decimal | None = None
    roas_target_met: bool | None = None
    if roas_target is not None:
        if revenue.roas_multiple is None:
            warnings.append(
                "ROAS Objetivo informado, mas o ROAS realizado está indisponível no período/grão."
            )
        else:
            roas_gap = revenue.roas_multiple - roas_target
            roas_target_met = revenue.roas_multiple >= roas_target
            if not roas_target_met:
                warnings.append(
                    f"ROAS realizado ({revenue.roas_multiple}) abaixo do ROAS Objetivo "
                    f"({roas_target}) declarado para a consulta."
                )

    return {
        "campaign_id": campaign_id,
        "profile_id": profile_id,
        "currency": summary.currency,
        "period": {"start": start_date, "end": end_date},
        "grain": grain,
        "budget": _serialize_campaign_summary(summary),
        "source_metrics": {
            "grain": revenue.grain,
            "facts_count": revenue.facts_count,
            "currency": revenue.currency,
            "spend": _money(revenue.spend),
            "attributed_revenue": _money(revenue.attributed_revenue),
            "roas_multiple": _money(revenue.roas_multiple),
            "acos_percent": _money(revenue.acos_percent),
            "attribution_window_days": revenue.attribution_window_days,
            "attribution_rule": revenue.attribution_rule,
            "coverage_status": revenue.coverage_status.value,
        },
        "targets": {
            "roas_target": _money(roas_target),
            "roas_gap": _money(roas_gap),
            "roas_target_met": roas_target_met,
        },
        "reconciliation": {
            "internal_campaign_spend": _money(reconciliation["internal_campaign_spend"]),
            "internal_ads_spend": _money(reconciliation["internal_ads_spend"]),
            "unallocated_campaign_spend": _money(
                reconciliation["unallocated_campaign_spend"]
            ),
            "source_spend": _money(reconciliation["source_spend"]),
            "source_variance": _money(reconciliation["source_variance"]),
            "status": reconciliation["status"],
            "is_reconciled": reconciliation["is_reconciled"],
        },
        "warnings": warnings,
    }


@router.get("/ads/{ad_allocation_id}/performance")
def ad_budget_performance(
    ad_allocation_id: str,
    request: Request,
    workspace_id: str = Query(min_length=1),
    profile_id: str = Query(min_length=1),
    start_date: date | None = None,
    end_date: date | None = None,
    metrics_ad_id: str | None = Query(default=None, min_length=1),
    budget: BudgetManagementService = Depends(get_budget_service),
    metrics: AdsMetricsService = Depends(get_ads_metrics_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Resumo do anúncio: verba subalocada, gasto e receita do próprio anúncio.

    ``metrics_ad_id`` permite declarar o identificador usado pela fonte quando
    ele difere do ``listing_id`` da subalocação. Sem essa declaração, usa-se o
    próprio ``listing_id``; nenhum valor é herdado da campanha.
    """

    try:
        authorize_workspace(request, workspace_id, principal)
        ad_allocation = _ad_allocation_in_scope(
            budget, ad_allocation_id, request, principal
        )
        campaign_allocation = budget.get_campaign_allocation(ad_allocation.campaign_allocation_id)
        plan = budget.get_plan(campaign_allocation.budget_plan_id)
        pool = budget.get_pool(plan.budget_pool_id)
        if pool.workspace_id != workspace_id or pool.profile_id != profile_id:
            raise HTTPException(status_code=404, detail="Anúncio não encontrado no perfil.")
        revenue = metrics.revenue_summary(
            workspace_id=workspace_id,
            profile_id=profile_id,
            campaign_id=campaign_allocation.campaign_id,
            grain="ad",
            start_date=start_date,
            end_date=end_date,
            ad_id=metrics_ad_id or ad_allocation.listing_id,
        )
        summary = budget.get_ad_financial_summary(
            ad_allocation_id,
            attributed_revenue=revenue.attributed_revenue,
        )
    except (
        KeyError,
        AttributionScopeError,
        AttributionConsistencyError,
        ValueError,
    ) as error:
        _raise_http(error)

    warnings: list[str] = []
    if summary.over_allocation:
        warnings.append("Gasto efetivo do anúncio excede a verba subalocada.")
    if revenue.coverage_status == CoverageStatus.UNAVAILABLE:
        warnings.append(
            "Sem fatos de Ads no grão 'ad' para este anúncio/período; "
            "receita atribuída indisponível."
        )
    if revenue.spend is not None and revenue.spend != summary.effective_spend:
        warnings.append(
            "Gasto nativo do anúncio difere do gasto interno registrado; "
            "os valores são comparados, nunca somados."
        )

    return {
        "ad_allocation_id": ad_allocation_id,
        "listing_id": ad_allocation.listing_id,
        "campaign_allocation_id": ad_allocation.campaign_allocation_id,
        "campaign_id": campaign_allocation.campaign_id,
        "profile_id": profile_id,
        "currency": summary.currency,
        "period": {"start": start_date, "end": end_date},
        "budget": {
            "suballocated_amount": _money(summary.suballocated_amount),
            "effective_spend": _money(summary.effective_spend),
            "remaining_balance": _money(summary.remaining_balance),
            "over_allocation": summary.over_allocation,
        },
        "source_metrics": {
            "grain": revenue.grain,
            "facts_count": revenue.facts_count,
            "currency": revenue.currency,
            "spend": _money(revenue.spend),
            "attributed_revenue": _money(revenue.attributed_revenue),
            "roas_multiple": _money(revenue.roas_multiple),
            "acos_percent": _money(revenue.acos_percent),
            "attribution_window_days": revenue.attribution_window_days,
            "attribution_rule": revenue.attribution_rule,
            "coverage_status": revenue.coverage_status.value,
        },
        "warnings": warnings,
    }


# ----------------------------------------------------------------------
# Métricas de Ads e política de atribuição
# ----------------------------------------------------------------------


@router.post("/metrics", status_code=201)
def record_ads_metric(
    payload: MetricFactCreateRequest,
    request: Request,
    service: AdsMetricsService = Depends(get_ads_metrics_service),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    if payload.import_batch_id is not None:
        store = getattr(request.app.state, "local_store", None)
        if store is None or store.get_import_batch(
            payload.import_batch_id, workspace_id=payload.workspace_id
        ) is None:
            raise HTTPException(status_code=404, detail="Lote de importação não encontrado.")
    rule = AttributionRule(payload.attribution_rule) if payload.attribution_rule else None
    try:
        fact = service.build_daily(
            workspace_id=payload.workspace_id,
            profile_id=payload.profile_id,
            data_source_id=payload.data_source_id,
            metric_grain=payload.metric_grain,
            entity_id=payload.entity_id,
            fact_date=payload.fact_date,
            impressions=payload.impressions,
            clicks=payload.clicks,
            spend=payload.spend,
            total_attributed_revenue=payload.total_attributed_revenue,
            currency=payload.currency,
            direct_attributed_units=payload.direct_attributed_units,
            direct_attributed_revenue=payload.direct_attributed_revenue,
            indirect_attributed_units=payload.indirect_attributed_units,
            indirect_attributed_revenue=payload.indirect_attributed_revenue,
            total_attributed_units=payload.total_attributed_units,
            halo_attributed_units=payload.halo_attributed_units,
            halo_attributed_revenue=payload.halo_attributed_revenue,
            attribution_window_days=payload.attribution_window_days,
            attribution_rule=rule,
            impressions_earned_share_percent=payload.impressions_earned_share_percent,
            impressions_lost_to_budget_share_percent=payload.impressions_lost_to_budget_share_percent,
            impressions_lost_to_rank_share_percent=payload.impressions_lost_to_rank_share_percent,
            campaign_id=payload.campaign_id,
            ad_group_id=payload.ad_group_id,
            ad_id=payload.ad_id,
            import_batch_id=payload.import_batch_id,
            source_metric_version=payload.source_metric_version,
        )
    except (AttributionConsistencyError, AdsMetricDuplicateError, ValueError) as error:
        _raise_http(error)

    return {
        "id": fact.id,
        "metric_grain": fact.metric_grain,
        "entity_id": fact.entity_id,
        "date": fact.date,
        "spend": _money(fact.spend),
        "total_attributed_revenue": _money(fact.total_attributed_revenue),
        "currency": fact.currency,
        "attribution_window_days": fact.attribution_window_days,
        "attribution_rule": fact.attribution_rule.value if fact.attribution_rule else None,
    }


@router.get("/metrics")
def query_ads_metrics(
    request: Request,
    workspace_id: str = Query(min_length=1),
    profile_id: str = Query(min_length=1),
    campaign_id: str | None = None,
    ad_group_id: str | None = None,
    ad_id: str | None = None,
    grain: Literal["campaign", "ad_group", "ad", "aggregate_profile"] | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    attribution_window_days: int | None = Query(default=None, ge=1, le=90),
    service: AdsMetricsService = Depends(get_ads_metrics_service),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    try:
        aggregates = service.query_aggregates(
            workspace_id=workspace_id,
            profile_id=profile_id,
            campaign_id=campaign_id,
            ad_group_id=ad_group_id,
            ad_id=ad_id,
            grain=grain,
            start_date=start_date,
            end_date=end_date,
            attribution_window_days=attribution_window_days,
        )
    except AttributionScopeError as error:
        _raise_http(error)

    return {
        "count": len(aggregates),
        "items": [
            {
                "grain": aggregate.grain,
                "entity_id": aggregate.entity_id,
                "period_start": aggregate.period_start,
                "period_end": aggregate.period_end,
                "days_count": aggregate.days_count,
                "impressions": aggregate.impressions,
                "clicks": aggregate.clicks,
                "spend": _money(aggregate.spend),
                "attributed_revenue": _money(aggregate.total_attributed_revenue),
                "attributed_units": aggregate.total_attributed_orders,
                "ctr_percent": _money(aggregate.ctr_percent),
                "cpc": _money(aggregate.cpc_amount),
                "acos_percent": _money(aggregate.acos_percent),
                "roas_multiple": _money(aggregate.roas_multiple),
                "gross_media_roi_percent": _money(aggregate.gross_media_roi_percent),
                "halo_attributed_revenue": _money(aggregate.halo_attributed_revenue),
                "attribution_window_days": aggregate.attribution_window_days,
                "attribution_rule": (
                    aggregate.attribution_rule.value if aggregate.attribution_rule else None
                ),
                "impressions_earned_share_percent": _money(
                    aggregate.impressions_earned_share_percent
                ),
                "impressions_lost_to_budget_share_percent": _money(
                    aggregate.impressions_lost_to_budget_share_percent
                ),
                "impressions_lost_to_rank_share_percent": _money(
                    aggregate.impressions_lost_to_rank_share_percent
                ),
                "coverage_status": aggregate.coverage_status.value,
            }
            for aggregate in aggregates
        ],
    }


@router.get("/attribution-policy")
def attribution_policy() -> dict[str, Any]:
    return {
        "percentage_representation": "percentage_points",
        "attribution_window_days_required_per_fact": True,
        "halo_is_separate_from_attributed_revenue": True,
        "notes": [
            "A janela e a regra de atribuição são declaradas pela fonte e nunca inferidas.",
            "Consulta que mistura janelas, regras ou moedas incompatíveis é rejeitada.",
            "Vendas halo só existem quando a fonte as reporta; não são derivadas do total.",
        ],
        "policies": policies_as_dicts(),
    }
