"""Rotas de sessão local e administração de operadores."""

from __future__ import annotations

import hmac
import os
import uuid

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
    login_throttle,
    password_version,
    require_role,
    verify_password,
)
from backend.app.core.local_db import LocalStore
from backend.app.core.runtime import cookie_secure, is_production, session_ttl_seconds

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class SetupRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=8, max_length=200)
    setup_token: str | None = Field(default=None, max_length=200)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=200)


class PasswordResetRequest(BaseModel):
    new_password: str = Field(min_length=8, max_length=200)


class OperatorActiveRequest(BaseModel):
    active: bool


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


def _audit(store: LocalStore, principal: str, action: str, entity_id: str, reason: str) -> None:
    store.append_audit({
        "audit_id": uuid.uuid4().hex,
        "principal": principal,
        "action": action,
        "entity_type": "auth",
        "entity_id": entity_id,
        "reason": reason,
    })


def _client(request: Request) -> str:
    return request.client.host if request.client else "desconhecido"


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        httponly=True,
        secure=cookie_secure(),
        samesite="lax",
        max_age=session_ttl_seconds(),
        path="/",
    )


@router.get("/status")
def status(request: Request) -> dict:
    store = getattr(request.app.state, "local_store", None)
    principal = get_principal(request)
    operators = store.list_operators() if store else []
    return {
        "enabled": auth_active(store),
        "authenticated": principal.authenticated,
        "operators": len(operators),
        "production": is_production(),
        "admin_missing": is_production() and not operators,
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
    if is_production():
        # Na web, quem chega primeiro não pode virar admin: exige o token do servidor.
        expected = os.getenv("DASH_SETUP_TOKEN", "")
        if not expected or not hmac.compare_digest((payload.setup_token or "").encode(), expected.encode()):
            raise HTTPException(
                status_code=403,
                detail="Cadastro inicial bloqueado na web. Defina DASH_ADMIN_PASSWORD no servidor "
                       "ou informe o DASH_SETUP_TOKEN configurado.",
            )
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
    client = _client(request)
    wait = login_throttle.retry_after(client, payload.operator_id)
    if wait:
        raise HTTPException(
            status_code=429,
            detail=f"Muitas tentativas. Tente de novo em {max(1, wait // 60)} min.",
            headers={"Retry-After": str(wait)},
        )
    operator = store.get_operator(payload.operator_id)
    if operator is None or not operator["active"] or not verify_password(payload.password, operator["password_hash"]):
        login_throttle.failure(client, payload.operator_id)
        _audit(store, payload.operator_id[:120], "auth.login_failed", payload.operator_id[:120], f"cliente={client}")
        raise HTTPException(status_code=401, detail="Operador ou senha inválidos.")
    login_throttle.success(payload.operator_id)
    role = operator["role"]
    token = issue_session(
        operator["operator_id"], role, store.session_secret(), password_version(operator["password_hash"])
    )
    _set_session_cookie(response, token)
    _audit(store, operator["operator_id"], "auth.login", operator["operator_id"], "sessao_local")
    return {"operator_id": operator["operator_id"], "name": operator["name"], "role": role}


@router.post("/logout")
def logout(response: Response) -> dict:
    response.delete_cookie(SESSION_COOKIE, path="/", secure=cookie_secure(), httponly=True, samesite="lax")
    return {"logged_out": True}


@router.post("/password")
def change_own_password(
    request: Request,
    payload: PasswordChangeRequest,
    response: Response,
    principal: Principal = Depends(get_principal),
) -> dict:
    store = _store(request)
    if not principal.authenticated:
        raise HTTPException(status_code=401, detail="Entre para trocar a senha.")
    operator = store.get_operator(principal.operator_id)
    if operator is None or not verify_password(payload.current_password, operator["password_hash"]):
        raise HTTPException(status_code=403, detail="Senha atual incorreta.")
    if payload.current_password == payload.new_password:
        raise HTTPException(status_code=422, detail="A nova senha deve ser diferente da atual.")
    hashed = hash_password(payload.new_password)
    store.set_operator_password(principal.operator_id, hashed)
    # A troca encerra as outras sessões; esta recebe um cookie novo.
    _set_session_cookie(response, issue_session(
        principal.operator_id, principal.role, store.session_secret(), password_version(hashed)
    ))
    _audit(store, principal.operator_id, "auth.password_changed", principal.operator_id, "propria_senha")
    return {"changed": True}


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
        "audit_id": uuid.uuid4().hex,
        "principal": principal.operator_id,
        "action": "auth.operator_created",
        "entity_type": "auth",
        "entity_id": payload.operator_id,
        "reason": f"role={payload.role}; workspaces={','.join(sorted(workspace_ids))}",
    })
    return {"operator_id": payload.operator_id, "role": payload.role}


@router.post("/operators/{operator_id}/active")
def set_operator_active(
    operator_id: str,
    request: Request,
    payload: OperatorActiveRequest,
    principal: Principal = Depends(require_role("admin")),
) -> dict:
    store = _store(request)
    if operator_id == principal.operator_id and not payload.active:
        raise HTTPException(status_code=422, detail="Você não pode desativar o próprio acesso.")
    operator = store.get_operator(operator_id)
    if operator is None:
        raise HTTPException(status_code=404, detail="Operador não encontrado.")
    if not payload.active and operator["role"] == "admin":
        active_admins = [
            item for item in store.list_operators()
            if item["role"] == "admin" and item["active"] and item["operator_id"] != operator_id
        ]
        if not active_admins:
            raise HTTPException(status_code=422, detail="É preciso manter ao menos um administrador ativo.")
    store.set_operator_active(operator_id, payload.active)
    _audit(store, principal.operator_id, "auth.operator_active", operator_id, f"active={payload.active}")
    return {"operator_id": operator_id, "active": payload.active}


@router.post("/operators/{operator_id}/password")
def reset_operator_password(
    operator_id: str,
    request: Request,
    payload: PasswordResetRequest,
    principal: Principal = Depends(require_role("admin")),
) -> dict:
    store = _store(request)
    if store.get_operator(operator_id) is None:
        raise HTTPException(status_code=404, detail="Operador não encontrado.")
    store.set_operator_password(operator_id, hash_password(payload.new_password))
    _audit(store, principal.operator_id, "auth.password_reset", operator_id, "redefinida_pelo_admin")
    return {"operator_id": operator_id, "reset": True}
