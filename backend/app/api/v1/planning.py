"""Rotas de planejamento e governança de dados manuais."""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.core.local_db import LocalStore
from backend.app.planning.service import (
    PlanningValidationError,
    add_quarantine,
    allowed_metric_ids,
    approve_manual_entry,
    create_guardrail,
    create_manual_entry,
    create_target,
    manual_field_catalog,
    resolve_quarantine,
)

router = APIRouter(prefix="/api/v1/planning", tags=["planning"])


class TargetCreate(BaseModel):
    workspace_id: str = Field(default="ws_principal")
    profile_id: str = Field(default="loja_oficial")
    metric_id: str
    grain: str = "account"
    entity_id: str | None = None
    period_start: date
    period_end: date
    target_value: str


class GuardrailCreate(BaseModel):
    workspace_id: str = Field(default="ws_principal")
    profile_id: str = Field(default="loja_oficial")
    metric_id: str
    grain: str = "account"
    entity_id: str | None = None
    min_value: str
    max_value: str | None = None
    effective_from: date


class ManualEntryCreate(BaseModel):
    workspace_id: str = Field(default="ws_principal")
    profile_id: str = Field(default="loja_oficial")
    entity_type: str
    entity_id: str
    field_code: str
    value: str
    currency_code: str | None = None
    valid_from: date
    period_start: date | None = None
    period_end: date | None = None
    revenue_definition: str | None = None
    scope_complete: bool = False
    justification: str = Field(min_length=1)
    entry_kind: str = "supplement"
    supersedes: str | None = None


class QuarantineCreate(BaseModel):
    batch_id: str
    workspace_id: str = "ws_principal"
    source_row: int
    reason_code: str
    payload: dict[str, Any] = Field(default_factory=dict)


class QuarantineResolve(BaseModel):
    note: str = Field(min_length=1, max_length=500)


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _handle(error: PlanningValidationError) -> HTTPException:
    return HTTPException(status_code=422, detail={"message": str(error)})


@router.get("/catalogs")
def catalogs() -> dict[str, Any]:
    fields = manual_field_catalog()
    return {
        "metric_ids": sorted(allowed_metric_ids()),
        "manual_fields": [
            {
                "field_code": key,
                "label_pt": value.get("label_pt", key),
                "unit": value.get("unit"),
                "entity_types": value.get("entity_types", []),
                "required": value.get("required", []),
            }
            for key, value in sorted(fields.items())
        ],
    }


@router.get("/targets")
def list_targets(
    request: Request, workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return {"items": [_row(row) for row in _store(request).list_records(
        "targets", "workspace_id = ?", (workspace_id,)
    )]}


@router.post("/targets", status_code=201)
def add_target(
    request: Request,
    payload: TargetCreate,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    try:
        return create_target(
            _store(request),
            workspace_id=payload.workspace_id,
            profile_id=payload.profile_id,
            metric_id=payload.metric_id,
            grain=payload.grain,
            entity_id=payload.entity_id,
            period_start=payload.period_start,
            period_end=payload.period_end,
            target_value=payload.target_value,
            created_by=principal.operator_id,
        )
    except PlanningValidationError as error:
        raise _handle(error) from error


@router.get("/guardrails")
def list_guardrails(
    request: Request, workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return {"items": [_row(row) for row in _store(request).list_records(
        "guardrails", "workspace_id = ?", (workspace_id,)
    )]}


@router.post("/guardrails", status_code=201)
def add_guardrail(
    request: Request,
    payload: GuardrailCreate,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    try:
        return create_guardrail(
            _store(request),
            workspace_id=payload.workspace_id,
            profile_id=payload.profile_id,
            metric_id=payload.metric_id,
            grain=payload.grain,
            entity_id=payload.entity_id,
            min_value=payload.min_value,
            max_value=payload.max_value,
            effective_from=payload.effective_from,
            created_by=principal.operator_id,
        )
    except PlanningValidationError as error:
        raise _handle(error) from error


@router.get("/manual-entries")
def list_manual_entries(
    request: Request, workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return {"items": [_row(row) for row in _store(request).list_records(
        "manual_entries", "workspace_id = ?", (workspace_id,)
    )]}


@router.post("/manual-entries", status_code=201)
def add_manual_entry(
    request: Request,
    payload: ManualEntryCreate,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    try:
        return create_manual_entry(
            _store(request),
            workspace_id=payload.workspace_id,
            profile_id=payload.profile_id,
            entity_type=payload.entity_type,
            entity_id=payload.entity_id,
            field_code=payload.field_code,
            value=payload.value,
            currency_code=payload.currency_code,
            valid_from=payload.valid_from,
            period_start=payload.period_start,
            period_end=payload.period_end,
            revenue_definition=payload.revenue_definition,
            scope_complete=payload.scope_complete,
            justification=payload.justification,
            entry_kind=payload.entry_kind,
            created_by=principal.operator_id,
            supersedes=payload.supersedes,
        )
    except PlanningValidationError as error:
        raise _handle(error) from error


@router.post("/manual-entries/{entry_id}/approve")
def approve_entry(
    request: Request,
    entry_id: str,
    principal: Principal = Depends(require_role("admin")),
) -> dict[str, Any]:
    try:
        store = _store(request)
        row = store.list_records("manual_entries", "entry_id = ?", (entry_id,))
        if not row:
            raise HTTPException(status_code=404, detail="Entrada manual não encontrada.")
        authorize_workspace(request, str(row[0]["workspace_id"]), principal)
        return _row(approve_manual_entry(store, entry_id, principal.operator_id))
    except PlanningValidationError as error:
        raise _handle(error) from error


@router.get("/quarantine")
def list_quarantine(
    request: Request, workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return {"items": [_row(row) for row in _store(request).list_records(
        "quarantine_records", "workspace_id = ?", (workspace_id,)
    )]}


@router.post("/quarantine", status_code=201)
def add_quarantine_record(
    request: Request,
    payload: QuarantineCreate,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, payload.workspace_id, principal)
    if _store(request).get_import_batch(payload.batch_id, payload.workspace_id) is None:
        raise HTTPException(status_code=404, detail="Lote não encontrado neste workspace.")
    return add_quarantine(
        _store(request),
        batch_id=payload.batch_id,
        workspace_id=payload.workspace_id,
        source_row=payload.source_row,
        reason_code=payload.reason_code,
        payload=payload.payload,
    )


@router.post("/quarantine/{quarantine_id}/resolve")
def resolve_quarantine_record(
    request: Request,
    quarantine_id: str,
    payload: QuarantineResolve,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    try:
        store = _store(request)
        rows = store.list_records("quarantine_records", "quarantine_id = ?", (quarantine_id,))
        if not rows:
            raise HTTPException(status_code=404, detail="Registro de quarentena não encontrado.")
        authorize_workspace(request, str(rows[0]["workspace_id"]), principal)
        return _row(resolve_quarantine(store, quarantine_id, payload.note))
    except PlanningValidationError as error:
        raise _handle(error) from error


def _row(row: dict[str, Any]) -> dict[str, Any]:
    import json
    payload = row.get("payload")
    parsed = json.loads(payload) if isinstance(payload, str) else payload
    return {key: value for key, value in row.items() if key != "payload"} | parsed
