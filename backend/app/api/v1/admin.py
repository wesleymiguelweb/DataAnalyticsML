"""Administração local: auditoria e backup/restore do banco SQLite."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response

from backend.app.core.auth import Principal, require_role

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
    limit: int = 100,
    _: Principal = Depends(require_role("admin", "manager")),
) -> dict:
    return {"items": _store(request).list_audit(limit)}


@router.post("/backup/export")
def export_backup(
    request: Request,
    _: Principal = Depends(require_role("admin")),
) -> Response:
    content = _store(request).backup_bytes()
    return Response(
        content=content,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="dash-analytics-backup.zip"'},
    )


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
        _store(request).restore_from_bytes(content)
    except ValueError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
    return {"restored": True, "bytes": len(content)}
