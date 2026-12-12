"""Inteligência de anúncios de Ads: painel (descritivo, diagnóstico, inferência, prescrição, perfis e termos) e tabela.

Só leitura. O painel vem inteiro numa chamada (sem a tabela); a tabela de anúncios é paginada, filtrada e ordenada no
servidor. Nada aqui altera campanha, anúncio ou orçamento no Mercado Livre. Contrato: docs/contracts/ads_intelligence.md.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from backend.app.analytics import ads_intelligence_service as service
from backend.app.api.pagination import PageParams, page_params
from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.core.local_db import LocalStore

router = APIRouter(prefix="/api/v1/management/ads-intelligence", tags=["ads-intelligence"])
PERIOD = r"^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$"


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if not isinstance(store, LocalStore):
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


@router.get("")
def ads_intelligence(
    request: Request,
    report: str | None = Query(default=None, pattern=PERIOD, description="Período do relatório de Ads, AAAA-MM-DD_AAAA-MM-DD; padrão: o mais recente."),
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return service.summary(_store(request), workspace_id, profile_id, service.parse_period(report))


@router.get("/ads")
def ads_table(
    request: Request,
    params: PageParams = Depends(page_params),
    report: str | None = Query(default=None, pattern=PERIOD),
    campaign: str | None = Query(default=None, max_length=160),
    verdict: str | None = Query(default=None, max_length=40, description="Código do veredito, ou 'waste' (gastou e não vendeu) ou 'evidence'."),
    status_group: Literal["ativo", "pausado", "desativado", "movido", "desconhecido", "no_ar", "fora"] | None = None,
    q: str | None = Query(default=None, max_length=80, description="Busca por título, código do anúncio ou campanha."),
    highlight: bool = False,
    sort: Literal[*service.SORTS] = "spend",  # type: ignore[valid-type]
    direction: Literal["asc", "desc"] = "desc",
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    return service.ads_page(
        _store(request), workspace_id, profile_id, params, period=service.parse_period(report), campaign=campaign,
        verdict=verdict, status_group=status_group, q=q, highlight=highlight, sort=sort, direction=direction,
    )
