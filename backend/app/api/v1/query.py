"""Consultas, filtros e cruzamentos sobre as bases publicadas (vendas e Ads)."""

from __future__ import annotations

from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from backend.app.analytics import query_engine as engine
from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.core.local_db import LocalStore

router = APIRouter(prefix="/api/v1/query", tags=["query"])


class QueryFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sku: list[str] = Field(default_factory=list, max_length=200)
    anuncio: list[str] = Field(default_factory=list, max_length=200)
    status: list[str] = Field(default_factory=list, max_length=10)
    tipo_anuncio: list[str] = Field(default_factory=list, max_length=10)
    venda_por_ads: Literal["sim", "nao"] | None = None
    campanha: list[str] = Field(default_factory=list, max_length=100)
    busca: str | None = Field(default=None, max_length=80)


class QueryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: Literal["vendas", "ads", "vendas_x_ads"]
    dimensions: list[str] = Field(default_factory=list, max_length=3)
    metrics: list[str] = Field(min_length=1, max_length=20)
    filters: QueryFilters = Field(default_factory=QueryFilters)
    date_from: date | None = None
    date_to: date | None = None
    sort: str | None = None
    sort_dir: Literal["asc", "desc"] = "desc"
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=50, ge=1, le=500)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if not isinstance(store, LocalStore):
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _run(request: Request, body: QueryRequest, principal: Principal, *, paginate: bool) -> dict[str, Any]:
    authorize_workspace(request, body.workspace_id, principal)
    if body.date_from and body.date_to and body.date_from > body.date_to:
        raise HTTPException(status_code=422, detail="A data inicial é posterior à final.")
    spec = engine.spec_from_request(body.model_dump())
    try:
        return engine.run(_store(request), spec, paginate=paginate)
    except engine.QueryError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("/catalog")
def query_catalog(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Agrupamentos, métricas e filtros permitidos, e as datas que existem nas bases publicadas."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    return {
        **engine.catalog(),
        "data_range": {
            "vendas": store.get_order_lines_date_range(workspace_id, profile_id),
            "ads": [
                {"from": p["period_start"], "to": p["period_end"]}
                for p in store.list_ads_report_periods(workspace_id, profile_id)
            ],
        },
    }


@router.post("")
def run_query(
    request: Request, body: QueryRequest, principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    return _run(request, body, principal, paginate=True)


@router.post("/export")
def export_query(
    request: Request, body: QueryRequest, principal: Principal = Depends(get_principal),
) -> Response:
    result = _run(request, body, principal, paginate=False)
    period = result["period"]
    name = f"consulta_{body.dataset}_{period.get('from') or 'inicio'}_{period.get('to') or 'fim'}.csv"
    return Response(
        content=engine.to_csv(result), media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )
