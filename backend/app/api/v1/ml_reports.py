"""Rotas da importação direta dos relatórios do Mercado Livre (prévia e publicação)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from starlette.concurrency import run_in_threadpool

from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.core.local_db import LocalStore
from backend.app.core.runtime import inbox_dir
from backend.app.imports import inbox
from backend.app.imports import ml_reports_service as service
from backend.app.imports.report_hints import HintError, ReportHints

router = APIRouter(prefix="/api/v1/ml-reports", tags=["ml-reports"])


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if not isinstance(store, LocalStore):
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _hints(period_start: str, period_end: str, captured_on: str) -> ReportHints:
    """Período ou dia da captura que o vendedor informou porque a planilha tratada não os traz."""
    try:
        return ReportHints.parse(period_start, period_end, captured_on)
    except HintError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


async def _read(file: UploadFile) -> bytes:
    content = await file.read(service.MAX_BYTES + 1)
    if len(content) > service.MAX_BYTES:
        raise HTTPException(status_code=413, detail=f"O arquivo passa de {service.MAX_BYTES // (1024 * 1024)} MB.")
    if not content:
        raise HTTPException(status_code=422, detail="Arquivo vazio.")
    return content


@router.post("/preview")
async def preview_report(
    request: Request,
    file: UploadFile = File(...),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    period_start: str = Form(""),
    period_end: str = Form(""),
    captured_on: str = Form(""),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Reconhece o relatório e mostra o que seria publicado. Não grava nada.

    Se o arquivo não traz o período (ou o dia da captura dos preços), a resposta tem ``needs`` e a tela pergunta;
    a nova prévia vai com ``period_start``/``period_end`` ou ``captured_on`` (AAAA-MM-DD).
    """
    authorize_workspace(request, workspace_id, principal)
    hints = _hints(period_start, period_end, captured_on)
    content = await _read(file)
    try:
        # Leitura do XLSX é CPU: roda fora do loop para não travar as outras requisições.
        return await run_in_threadpool(
            service.preview, content, file.filename or "arquivo.xlsx", _store(request), workspace_id, profile_id,
            hints,
        )
    except service.READ_ERRORS as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.post("/commit", status_code=201)
async def commit_report(
    request: Request,
    file: UploadFile = File(...),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    confirm: bool = Form(False),
    period_start: str = Form(""),
    period_end: str = Form(""),
    captured_on: str = Form(""),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Publica o relatório depois que a pessoa conferiu a prévia (``confirm=true``), com o que ela informou."""
    authorize_workspace(request, workspace_id, principal)
    if not confirm:
        raise HTTPException(status_code=422, detail="Confira a prévia e confirme a publicação.")
    hints = _hints(period_start, period_end, captured_on)
    content = await _read(file)
    try:
        return await run_in_threadpool(
            service.commit, _store(request), content, file.filename or "arquivo.xlsx",
            workspace_id=workspace_id, profile_id=profile_id, principal_id=principal.operator_id, hints=hints,
        )
    except service.READ_ERRORS as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("/inbox")
def inbox_status(principal: Principal = Depends(get_principal)) -> dict[str, Any]:
    """Pasta de entrada: caminho, arquivos esperando e o que aconteceu com os últimos."""
    return inbox.status(inbox_dir())


@router.post("/inbox/sync")
async def inbox_sync(
    request: Request,
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Lê a pasta agora: publica o que reconhece e move cada arquivo para a subpasta do resultado."""
    authorize_workspace(request, workspace_id, principal)
    directory = inbox_dir()
    if directory is None:
        raise HTTPException(status_code=409, detail="Pasta de entrada desligada neste servidor (DASH_INBOX_DIR).")
    # A publicação de cada lote já limpa o cache de consultas.
    return await run_in_threadpool(
        inbox.sync, _store(request), directory, workspace_id=workspace_id, profile_id=profile_id,
        principal_id=principal.operator_id,
    )
