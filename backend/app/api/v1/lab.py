"""Laboratório: consultas SQL somente leitura, perfil de dados (EDA) e exportação sobre as bases publicadas (ADR 0013)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from backend.app.analytics import lab_service, lab_sql
from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.core.local_db import LocalStore

router = APIRouter(prefix="/api/v1/lab", tags=["lab"])


class LabRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sql: str = Field(max_length=lab_sql.MAX_SQL_CHARS * 2)
    limit: int = Field(default=lab_sql.DEFAULT_LIMIT, ge=1, le=lab_sql.MAX_FETCH)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if not isinstance(store, LocalStore):
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _guarded(request: Request, body: LabRequest, principal: Principal) -> LocalStore:
    authorize_workspace(request, body.workspace_id, principal)
    return _store(request)


@router.get("/catalog")
def lab_catalog(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Tabelas de análise (colunas, descrição, linhas, datas), consultas prontas e limites."""
    authorize_workspace(request, workspace_id, principal)
    return lab_service.catalog(_store(request), workspace_id, profile_id)


@router.post("/query")
def lab_query(request: Request, body: LabRequest, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
    store = _guarded(request, body, principal)
    try:
        return lab_service.run_query(store, body.workspace_id, body.profile_id, body.sql, body.limit)
    except lab_sql.LabSqlError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.post("/profile")
def lab_profile_route(request: Request, body: LabRequest, principal: Principal = Depends(get_principal)) -> dict[str, Any]:
    store = _guarded(request, body, principal)
    try:
        return lab_service.run_profile(store, body.workspace_id, body.profile_id, body.sql)
    except lab_sql.LabSqlError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.post("/export")
def lab_export(request: Request, body: LabRequest, principal: Principal = Depends(get_principal)) -> Response:
    store = _guarded(request, body, principal)
    try:
        content, fingerprint = lab_service.export_csv(store, body.workspace_id, body.profile_id, body.sql)
    except lab_sql.LabSqlError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return Response(
        content=content, media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="laboratorio_{fingerprint}.csv"'},
    )
