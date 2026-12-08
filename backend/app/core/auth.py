"""Autenticação local e RBAC.

Modo local: ativar com `LOCAL_AUTH_ENABLED=true`. Sem operadores cadastrados o
sistema permanece em modo bootstrap (sem login), para não travar o uso na
própria máquina.

Produção (`APP_ENV=production`): o login é sempre exigido, inclusive antes do
primeiro operador — a API fica fechada até o administrador ser criado por
`DASH_ADMIN_PASSWORD` (na inicialização) ou por `/auth/setup` com
`DASH_SETUP_TOKEN`. Nunca há janela em que um visitante anônimo vira admin.

A sessão é um token HMAC assinado em cookie HttpOnly; o segredo fica no SQLite.
Cada requisição confere no banco se o operador continua ativo e se a senha não
mudou desde a emissão: desativar o operador ou trocar a senha encerra as
sessões abertas.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Literal, cast

from fastapi import HTTPException, Request

from backend.app.core.local_db import LocalStore
from backend.app.core.runtime import is_production, session_ttl_seconds

logger = logging.getLogger(__name__)

Role = Literal["admin", "manager", "analyst", "viewer"]
ROLES: tuple[Role, ...] = ("admin", "manager", "analyst", "viewer")
SESSION_COOKIE = "dash_session"
LOGIN_WINDOW_SECONDS = 15 * 60
LOGIN_MAX_FAILURES_PER_OPERATOR = 5
LOGIN_MAX_FAILURES_PER_CLIENT = 20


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


def password_version(password_hash: str) -> str:
    """Impressão curta do hash da senha: muda quando a senha muda e invalida sessões antigas."""
    return hashlib.sha256(password_hash.encode()).hexdigest()[:16]


def issue_session(operator_id: str, role: Role, secret: str, pwv: str = "") -> str:
    payload = _b64encode(json.dumps({
        "operator_id": operator_id,
        "role": role,
        "pwv": pwv,
        "exp": int(time.time()) + session_ttl_seconds(),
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
    if not auth_requested() or store is None:
        return False
    # Em produção não existe modo bootstrap aberto: sem operador a API fica fechada.
    return is_production() or bool(store.list_operators())


def auth_requested() -> bool:
    if is_production():
        return True
    return os.getenv("LOCAL_AUTH_ENABLED", "").strip().lower() in {"1", "true", "yes"}


def bootstrap_admin(store: LocalStore) -> bool:
    """Cria o administrador inicial a partir de `DASH_ADMIN_PASSWORD`, só se não houver operador.

    Depois do primeiro acesso a variável deve ser removida do servidor; a senha
    passa a ser trocada pela própria interface.
    """
    password = os.getenv("DASH_ADMIN_PASSWORD", "")
    if not password or store.list_operators():
        return False
    try:
        hashed = hash_password(password)
    except ValueError:
        logger.error("DASH_ADMIN_PASSWORD ignorada: a senha precisa ter ao menos 8 caracteres.")
        return False
    operator_id = os.getenv("DASH_ADMIN_USER", "admin").strip() or "admin"
    name = os.getenv("DASH_ADMIN_NAME", "Administrador").strip() or "Administrador"
    store.add_operator(operator_id, name, "admin", hashed)
    store.assign_operator_workspaces(
        operator_id, [item["workspace_id"] for item in store.list_workspaces()]
    )
    store.append_audit({
        "audit_id": secrets.token_hex(16),
        "principal": "system",
        "action": "auth.bootstrap_admin",
        "entity_type": "auth",
        "entity_id": operator_id,
        "reason": "DASH_ADMIN_PASSWORD",
    })
    logger.warning("Administrador inicial '%s' criado a partir de DASH_ADMIN_PASSWORD.", operator_id)
    return True


class LoginThrottle:
    """Limite de tentativas erradas por operador e por cliente, em memória do processo.

    Suficiente para um processo único (o deploy roda um worker). Não substitui
    um WAF, mas impede força bruta trivial contra a senha.
    """

    def __init__(self) -> None:
        self._failures: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _recent(self, key: str, now: float) -> deque[float]:
        entries = self._failures.setdefault(key, deque())
        while entries and now - entries[0] > LOGIN_WINDOW_SECONDS:
            entries.popleft()
        return entries

    def retry_after(self, client: str, operator_id: str) -> int:
        now = time.time()
        with self._lock:
            checks = (
                (self._recent(f"op:{operator_id.lower()}", now), LOGIN_MAX_FAILURES_PER_OPERATOR),
                (self._recent(f"ip:{client}", now), LOGIN_MAX_FAILURES_PER_CLIENT),
            )
            waits = [
                int(LOGIN_WINDOW_SECONDS - (now - entries[0])) + 1
                for entries, limit in checks
                if len(entries) >= limit
            ]
        return max(waits) if waits else 0

    def failure(self, client: str, operator_id: str) -> None:
        now = time.time()
        with self._lock:
            self._recent(f"op:{operator_id.lower()}", now).append(now)
            self._recent(f"ip:{client}", now).append(now)

    def success(self, operator_id: str) -> None:
        with self._lock:
            self._failures.pop(f"op:{operator_id.lower()}", None)

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()


login_throttle = LoginThrottle()


def get_principal(request: Request) -> Principal:
    store = getattr(request.app.state, "local_store", None)
    if store is None or not auth_active(store):
        if auth_requested():
            return Principal("anonymous", "visitante", "viewer", authenticated=False)
        return Principal("local", "admin", "admin", authenticated=False, workspace_ids=("ws_principal",))

    anonymous = Principal("anonymous", "visitante", "viewer", authenticated=False)
    token = request.cookies.get(SESSION_COOKIE, "")
    data = decode_session(token, store.session_secret()) if token else None
    if data is None:
        return anonymous
    operator_id = str(data["operator_id"])
    operator = store.get_operator(operator_id)
    # Sessão vale só enquanto o operador existe, está ativo e não trocou a senha.
    if operator is None or not operator["active"]:
        return anonymous
    if str(data.get("pwv", "")) != password_version(str(operator["password_hash"])):
        return anonymous
    role: Role = cast(Role, operator["role"]) if operator["role"] in ROLES else "viewer"
    return Principal(
        operator_id,
        str(operator["name"] or operator_id),
        role,
        authenticated=True,
        workspace_ids=store.operator_workspace_ids(operator_id),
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
