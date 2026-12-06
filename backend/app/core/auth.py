"""Autenticação local opt-in e RBAC.

Ativar com `LOCAL_AUTH_ENABLED=true`. Sem operadores cadastrados o sistema
permanece em modo bootstrap (sem login), para não travar o uso diário. Com
operadores cadastrados e auth ativada, toda rota `/api/v1` exige sessão válida.
A sessão é um token HMAC assinado em cookie HttpOnly; o segredo fica no SQLite.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from dataclasses import dataclass
from typing import Literal

from fastapi import HTTPException, Request

from backend.app.core.local_db import LocalStore

Role = Literal["admin", "manager", "analyst", "viewer"]
ROLES: tuple[Role, ...] = ("admin", "manager", "analyst", "viewer")
SESSION_COOKIE = "dash_session"
SESSION_TTL_SECONDS = 8 * 60 * 60


@dataclass(frozen=True, slots=True)
class Principal:
    operator_id: str
    name: str
    role: Role
    authenticated: bool
    workspace_ids: tuple[str, ...] = ()


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise ValueError("A senha deve ter ao menos 8 caracteres.")
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 120_000)
    return f"{salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, expected = stored.split("$", 1)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), 120_000)
        return hmac.compare_digest(digest.hex(), expected)
    except (ValueError, TypeError):
        return False


def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def issue_session(operator_id: str, role: Role, secret: str) -> str:
    payload = _b64encode(json.dumps({
        "operator_id": operator_id,
        "role": role,
        "exp": int(time.time()) + SESSION_TTL_SECONDS,
    }, sort_keys=True).encode())
    signature = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{signature}"


def decode_session(token: str, secret: str) -> dict | None:
    try:
        payload, signature = token.rsplit(".", 1)
        expected = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            return None
        data = json.loads(_b64decode(payload))
        if int(data.get("exp", 0)) <= int(time.time()):
            return None
        if data.get("role") not in ROLES:
            return None
        return data
    except (ValueError, TypeError, json.JSONDecodeError):
        return None


def auth_active(store: LocalStore | None) -> bool:
    return auth_requested() and store is not None and bool(store.list_operators())


def auth_requested() -> bool:
    return os.getenv("LOCAL_AUTH_ENABLED", "").strip().lower() in {"1", "true", "yes"}


def get_principal(request: Request) -> Principal:
    store = getattr(request.app.state, "local_store", None)
    if not auth_active(store):
        if auth_requested():
            return Principal("anonymous", "visitante", "viewer", authenticated=False)
        return Principal("local", "admin", "admin", authenticated=False, workspace_ids=("ws_principal",))

    token = request.cookies.get(SESSION_COOKIE, "")
    data = decode_session(token, store.session_secret()) if token else None
    if data is None:
        return Principal("anonymous", "visitante", "viewer", authenticated=False)
    return Principal(
        str(data["operator_id"]),
        str(data.get("name", data["operator_id"])),
        data["role"],
        authenticated=True,
        workspace_ids=store.operator_workspace_ids(str(data["operator_id"])),
    )


def authorize_workspace(request: Request, workspace_id: str, principal: Principal | None = None) -> str:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        if auth_requested():
            raise HTTPException(status_code=503, detail="Autenticação habilitada, mas a persistência local está indisponível.")
        if workspace_id == "ws_principal":
            return workspace_id
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    resolved = principal or get_principal(request)
    if auth_active(store):
        allowed = resolved.workspace_ids
    else:
        # No modo local sem login há um único operador da máquina; ainda exigimos
        # que o workspace exista para evitar gravar IDs arbitrários por engano.
        allowed = tuple(item["workspace_id"] for item in store.list_workspaces())
    if workspace_id not in allowed:
        raise HTTPException(status_code=403, detail="Workspace fora do escopo autorizado.")
    return workspace_id


def require_role(*roles: Role):
    def dependency(request: Request) -> Principal:
        principal = get_principal(request)
        store = getattr(request.app.state, "local_store", None)
        if auth_requested() and store is None:
            raise HTTPException(status_code=503, detail="Autenticação habilitada, mas a persistência local está indisponível.")
        if auth_active(store) and not principal.authenticated:
            raise HTTPException(status_code=401, detail="Sessão local necessária.")
        if roles and principal.role not in roles:
            raise HTTPException(status_code=403, detail="Perfil sem permissão para esta operação.")
        return principal
    return dependency
