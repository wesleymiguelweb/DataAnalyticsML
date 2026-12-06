"""Rotas de sessão local e administração de operadores."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from backend.app.core.auth import (
    ROLES,
    SESSION_COOKIE,
    Principal,
    auth_active,
    get_principal,
    hash_password,
    issue_session,
    require_role,
    verify_password,
)
from backend.app.core.local_db import LocalStore

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class SetupRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=8, max_length=200)


class LoginRequest(BaseModel):
    operator_id: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=200)


class OperatorCreateRequest(BaseModel):
    operator_id: str = Field(min_length=1, max_length=120)
    name: str = Field(min_length=1, max_length=80)
    role: str = Field(default="viewer")
    password: str = Field(min_length=8, max_length=200)
    workspace_ids: list[str] = Field(default_factory=list)


class WorkspaceCreateRequest(BaseModel):
    workspace_id: str = Field(pattern=r"^[A-Za-z0-9_-]{2,64}$")
    name: str = Field(min_length=1, max_length=100)


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


@router.get("/status")
def status(request: Request) -> dict:
    store = getattr(request.app.state, "local_store", None)
    principal = get_principal(request)
    return {
        "enabled": auth_active(store),
        "authenticated": principal.authenticated,
        "operators": len(store.list_operators()) if store else 0,
        "principal": {
            "operator_id": principal.operator_id,
            "name": principal.name,
            "role": principal.role,
        },
    }


@router.post("/setup", status_code=201)
def setup(request: Request, payload: SetupRequest) -> dict:
    store = _store(request)
    if store.list_operators():
        raise HTTPException(status_code=409, detail="Operador inicial já cadastrado.")
    try:
        hashed = hash_password(payload.password)
    except ValueError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
    store.add_operator("admin", payload.name, "admin", hashed)
    store.assign_operator_workspaces(
        "admin", [item["workspace_id"] for item in store.list_workspaces()]
    )
    return {"operator_id": "admin", "role": "admin"}


@router.post("/login")
def login(request: Request, payload: LoginRequest, response: Response) -> dict:
    store = _store(request)
    operator = store.get_operator(payload.operator_id)
    if operator is None or not operator["active"] or not verify_password(payload.password, operator["password_hash"]):
        raise HTTPException(status_code=401, detail="Operador ou senha inválidos.")
    role = operator["role"]
    token = issue_session(operator["operator_id"], role, store.session_secret())
    response.set_cookie(
        SESSION_COOKIE,
        token,
        httponly=True,
        samesite="lax",
        max_age=8 * 60 * 60,
        path="/",
    )
    store.append_audit({
        "audit_id": __import__("uuid").uuid4().hex,
        "principal": operator["operator_id"],
        "action": "auth.login",
        "entity_type": "auth",
        "entity_id": operator["operator_id"],
        "reason": "sessao_local",
    })
    return {"operator_id": operator["operator_id"], "name": operator["name"], "role": role}


@router.post("/logout")
def logout(response: Response) -> dict:
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"logged_out": True}


@router.get("/me")
def me(principal: Principal = Depends(get_principal)) -> dict:
    return {
        "operator_id": principal.operator_id,
        "name": principal.name,
        "role": principal.role,
        "authenticated": principal.authenticated,
        "workspace_ids": list(principal.workspace_ids),
    }


@router.get("/workspaces")
def list_accessible_workspaces(
    request: Request,
    principal: Principal = Depends(get_principal),
) -> dict:
    store = _store(request)
    allowed = set(principal.workspace_ids if auth_active(store) else
                  (item["workspace_id"] for item in store.list_workspaces()))
    return {"items": [item for item in store.list_workspaces() if item["workspace_id"] in allowed]}


@router.post("/workspaces", status_code=201)
def create_workspace(
    request: Request,
    payload: WorkspaceCreateRequest,
    principal: Principal = Depends(require_role("admin")),
) -> dict:
    store = _store(request)
    if any(item["workspace_id"] == payload.workspace_id for item in store.list_workspaces()):
        raise HTTPException(status_code=409, detail="Workspace já existe.")
    store.create_workspace(payload.workspace_id, payload.name, principal.operator_id)
    return {"workspace_id": payload.workspace_id, "name": payload.name}


@router.get("/operators")
def list_operators(
    request: Request,
    _: Principal = Depends(require_role("admin")),
) -> dict:
    return {"items": _store(request).list_operators()}


@router.post("/operators", status_code=201)
def create_operator(
    request: Request,
    payload: OperatorCreateRequest,
    principal: Principal = Depends(require_role("admin")),
) -> dict:
    if payload.role not in ROLES:
        raise HTTPException(status_code=422, detail="Papel inválido.")
    store = _store(request)
    accessible = set(principal.workspace_ids if auth_active(store) else
                     (item["workspace_id"] for item in store.list_workspaces()))
    workspace_ids = payload.workspace_ids or list(accessible)
    if not workspace_ids or not set(workspace_ids).issubset(accessible):
        raise HTTPException(status_code=403, detail="Só é possível conceder workspaces do próprio escopo.")
    if store.get_operator(payload.operator_id):
        raise HTTPException(status_code=409, detail="Operador já existe.")
    try:
        hashed = hash_password(payload.password)
    except ValueError as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error
    store.add_operator(payload.operator_id, payload.name, payload.role, hashed)
    store.assign_operator_workspaces(payload.operator_id, workspace_ids)
    store.append_audit({
        "audit_id": __import__("uuid").uuid4().hex,
        "principal": principal.operator_id,
        "action": "auth.operator_created",
        "entity_type": "auth",
        "entity_id": payload.operator_id,
        "reason": f"role={payload.role}; workspaces={','.join(sorted(workspace_ids))}",
    })
    return {"operator_id": payload.operator_id, "role": payload.role}
