"""Publicação, consulta e rollback de lotes importados."""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from backend.app.api.pagination import PageParams, page_envelope, page_params
from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.core.local_db import LocalStore
from backend.app.imports.commit_service import (
    DATASETS,
    ImportCommitError,
    commit_dataset,
    rollback_dataset,
)
from backend.app.workers.jobs import get_job, submit

router = APIRouter(prefix="/api/v1/datasets", tags=["datasets"])


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _parse_manifest(row: dict[str, Any]) -> dict[str, Any]:
    payload = row.get("manifest")
    if isinstance(payload, str):
        row["manifest"] = json.loads(payload)
    return row


@router.post("/commit", status_code=201)
async def commit_batch(
    request: Request,
    file: UploadFile = File(...),
    dataset_type: str = Form(...),
    mapping_json: str = Form(...),
    number_format: str = Form("pt-BR"),
    currency_code: str = Form("BRL"),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    sheet_name: str | None = Form(None),
    table_name: str | None = Form(None),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    if dataset_type not in DATASETS:
        raise HTTPException(status_code=422, detail="Tipo de base inválido.")
    try:
        mapping = json.loads(mapping_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="mapping_json inválido.") from error
    if not isinstance(mapping, dict):
        raise HTTPException(status_code=422, detail="mapping_json deve ser um objeto.")
    authorize_workspace(request, workspace_id, principal)
    content = await file.read()
    try:
        return commit_dataset(
            _store(request),
            file_name=file.filename or "upload.csv",
            content=content,
            dataset_type=dataset_type,
            mapping=mapping,
            number_format=number_format,
            currency_code=currency_code,
            workspace_id=workspace_id,
            profile_id=profile_id,
            sheet_name=sheet_name,
            table_name=table_name,
            principal_id=principal.operator_id,
        )
    except ImportCommitError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error


@router.post("/commit-async", status_code=202)
async def commit_batch_async(
    request: Request,
    file: UploadFile = File(...),
    dataset_type: str = Form(...),
    mapping_json: str = Form(...),
    number_format: str = Form("pt-BR"),
    currency_code: str = Form("BRL"),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    sheet_name: str | None = Form(None),
    table_name: str | None = Form(None),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    if dataset_type not in DATASETS:
        raise HTTPException(status_code=422, detail="Tipo de base inválido.")
    try:
        mapping = json.loads(mapping_json)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=422, detail="mapping_json inválido.") from error
    if not isinstance(mapping, dict):
        raise HTTPException(status_code=422, detail="mapping_json deve ser um objeto.")
    authorize_workspace(request, workspace_id, principal)
    content = await file.read()
    job_id = submit(
        "import.commit",
        commit_dataset,
        _store(request),
        scope_workspace_id=workspace_id,
        file_name=file.filename or "upload.csv",
        content=content,
        dataset_type=dataset_type,
        mapping=mapping,
        number_format=number_format,
        currency_code=currency_code,
        workspace_id=workspace_id,
        profile_id=profile_id,
        sheet_name=sheet_name,
        table_name=table_name,
        principal_id=principal.operator_id,
    )
    return {"job_id": job_id, "status": "queued"}


@router.get("/jobs/{job_id}")
def job_status(
    request: Request,
    job_id: str,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    job = get_job(job_id, workspace_id=workspace_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job não encontrado.")
    return job


@router.get("/batches")
def list_batches(
    request: Request,
    workspace_id: str = "ws_principal",
    dataset_type: str | None = None,
    params: PageParams = Depends(page_params),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    rows, total = _store(request).page_import_batches(workspace_id, dataset_type, params.limit, params.offset)
    return page_envelope(
        [_parse_manifest(row) for row in rows], params, total=total, sort="committed_at:desc", tie_breaker="batch_id"
    )


@router.get("/facts")
def list_facts(
    request: Request,
    workspace_id: str = "ws_principal",
    dataset_type: str | None = None,
    limit: int = 200,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return {
        "items": _store(request).list_silver_facts(
            workspace_id, dataset_type, max(1, min(limit, 1000))
        )
    }


@router.post("/batches/{batch_id}/rollback")
def rollback_batch(
    request: Request,
    batch_id: str,
    reason: str = Form(...),
    workspace_id: str = Form("ws_principal"),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    try:
        return rollback_dataset(
            _store(request), batch_id, reason, workspace_id, principal.operator_id
        )
    except ImportCommitError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
