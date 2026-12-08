"""Administração local: auditoria e backup/restore do banco SQLite."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response

from backend.app.api.pagination import PageParams, page_envelope, page_params
from backend.app.core.auth import Principal, require_role
from backend.app.core.backups import scheduled_backup_status
from backend.app.core.local_db import LocalStore

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])

MAX_BACKUP_BYTES = 50 * 1024 * 1024


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


@router.get("/audit")
def list_audit(
    request: Request,
    params: PageParams = Depends(page_params),
    _: Principal = Depends(require_role("admin", "manager")),
) -> dict:
    rows, total = _store(request).page_audit(params.limit, params.offset)
    return page_envelope(rows, params, total=total, sort="created_at:desc", tie_breaker="audit_id")


@router.post("/backup/export")
def export_backup(
    request: Request,
    _: Principal = Depends(require_role("admin")),
) -> Response:
    content = _store(request).backup_bytes()
    stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M")
    return Response(
        content=content,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="dash-analytics-backup-{stamp}.zip"'},
    )


@router.get("/backup/status")
def backup_status(
    request: Request,
    _: Principal = Depends(require_role("admin")),
) -> dict:
    """Backups automáticos no servidor: pasta, retenção e o mais recente (sem expor caminhos completos)."""
    return scheduled_backup_status()


@router.post("/backup/restore")
async def restore_backup(
    request: Request,
    file: UploadFile = File(...),
    confirm: str = Form(...),
    _: Principal = Depends(require_role("admin")),
) -> dict:
    if confirm != "RESTORE":
        raise HTTPException(status_code=422, detail="Confirme escrevendo RESTORE.")
    content = await file.read()
    if not content or len(content) > MAX_BACKUP_BYTES:
        raise HTTPException(status_code=422, detail="Backup vazio ou acima de 50 MB.")
    try:
        safety = _store(request).restore_from_bytes(content)
    except ValueError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
    return {"restored": True, "bytes": len(content), "safety_copy": safety.name}
