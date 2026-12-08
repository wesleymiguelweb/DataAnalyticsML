"""Modo produção (APP_ENV=production): API fechada sem admin, sessão revogável e endurecimento web."""

from __future__ import annotations

import sqlite3
import zipfile
from io import BytesIO

import pytest
from fastapi.testclient import TestClient

from backend.app.core.auth import bootstrap_admin, login_throttle
from backend.app.core.backups import run_backup
from backend.app.core.local_db import LocalStore
from backend.app.main import app

PASSWORD = "senha-forte-123"


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path) -> LocalStore:
    local = LocalStore(tmp_path / "prod.db")
    local.initialize()
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.delenv("DASH_SETUP_TOKEN", raising=False)
    monkeypatch.delenv("DASH_ADMIN_PASSWORD", raising=False)
    monkeypatch.setattr(app.state, "local_store", local, raising=False)
    login_throttle.reset()
    return local


def _client() -> TestClient:
    # https: o cookie de sessão é Secure em produção e o cliente só o reenvia em HTTPS.
    return TestClient(app, base_url="https://testserver")


def _with_admin(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DASH_ADMIN_PASSWORD", PASSWORD)
    assert bootstrap_admin(store) is True


def _login(client: TestClient, operator: str = "admin", password: str = PASSWORD):
    return client.post("/api/v1/auth/login", json={"operator_id": operator, "password": password})


def test_api_is_closed_before_any_admin_exists(store: LocalStore) -> None:
    client = _client()
    assert client.get("/api/v1/analyses").status_code == 401
    status = client.get("/api/v1/auth/status").json()
    assert status["enabled"] is True
    assert status["admin_missing"] is True
    # Sem token do servidor, ninguém se cadastra como admin pela web.
    denied = client.post("/api/v1/auth/setup", json={"name": "Intruso", "password": "qualquer-senha"})
    assert denied.status_code == 403
    assert store.list_operators() == []


def test_setup_token_allows_first_admin(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DASH_SETUP_TOKEN", "token-do-servidor")
    client = _client()
    wrong = client.post(
        "/api/v1/auth/setup", json={"name": "Admin", "password": PASSWORD, "setup_token": "outro"}
    )
    assert wrong.status_code == 403
    created = client.post(
        "/api/v1/auth/setup",
        json={"name": "Admin", "password": PASSWORD, "setup_token": "token-do-servidor"},
    )
    assert created.status_code == 201
    assert _login(client).status_code == 200


def test_bootstrap_admin_runs_once_and_login_sets_secure_cookie(
    store: LocalStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    _with_admin(store, monkeypatch)
    assert bootstrap_admin(store) is False  # já existe operador: variável é ignorada
    client = _client()
    response = _login(client)
    assert response.status_code == 200
    cookie = response.headers["set-cookie"].lower()
    assert "secure" in cookie and "httponly" in cookie and "samesite=lax" in cookie
    assert client.get("/api/v1/analyses").status_code == 200


def test_password_change_revokes_other_sessions(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    _with_admin(store, monkeypatch)
    laptop, phone = _client(), _client()
    assert _login(laptop).status_code == 200
    assert _login(phone).status_code == 200
    changed = laptop.post(
        "/api/v1/auth/password",
        json={"current_password": PASSWORD, "new_password": "outra-senha-456"},
    )
    assert changed.status_code == 200
    assert laptop.get("/api/v1/analyses").status_code == 200  # recebeu cookie novo
    assert phone.get("/api/v1/analyses").status_code == 401  # sessão antiga encerrada
    assert _login(phone, password=PASSWORD).status_code == 401
    assert _login(phone, password="outra-senha-456").status_code == 200


def test_deactivated_operator_loses_session(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    _with_admin(store, monkeypatch)
    admin, analyst = _client(), _client()
    _login(admin)
    created = admin.post("/api/v1/auth/operators", json={
        "operator_id": "analista", "name": "Analista", "role": "analyst", "password": "senha-analista-1",
    })
    assert created.status_code == 201
    assert _login(analyst, "analista", "senha-analista-1").status_code == 200
    assert analyst.get("/api/v1/analyses").status_code == 200
    assert admin.post("/api/v1/auth/operators/analista/active", json={"active": False}).status_code == 200
    assert analyst.get("/api/v1/analyses").status_code == 401
    assert _login(analyst, "analista", "senha-analista-1").status_code == 401
    # O último admin ativo não pode ser desativado (nem por si mesmo).
    assert admin.post("/api/v1/auth/operators/admin/active", json={"active": False}).status_code == 422


def test_repeated_wrong_passwords_are_throttled(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    _with_admin(store, monkeypatch)
    client = _client()
    for _ in range(5):
        assert _login(client, password="errada-123").status_code == 401
    blocked = _login(client)  # até a senha certa espera a janela
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0


def test_cross_origin_writes_are_rejected(store: LocalStore, monkeypatch: pytest.MonkeyPatch) -> None:
    _with_admin(store, monkeypatch)
    client = _client()
    _login(client)
    evil = client.post(
        "/api/v1/auth/logout", headers={"origin": "https://site-malicioso.example"}
    )
    assert evil.status_code == 403
    same = client.post("/api/v1/auth/logout", headers={"origin": "https://testserver"})
    assert same.status_code == 200


def test_security_headers_and_health(store: LocalStore) -> None:
    client = _client()
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["database"] == "ok"
    response = client.get("/api/v1/auth/status")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
    assert "max-age" in response.headers["strict-transport-security"]


def test_backup_roundtrip_validates_and_keeps_safety_copy(tmp_path) -> None:
    store = LocalStore(tmp_path / "live.db")
    store.initialize()
    store.add_operator("antes", "Antes", "viewer", "x$y")
    archive = store.backup_bytes()
    store.add_operator("depois", "Depois", "viewer", "x$y")
    safety = store.restore_from_bytes(archive)
    ids = {item["operator_id"] for item in store.list_operators()}
    assert "antes" in ids and "depois" not in ids
    assert safety.exists()  # o estado anterior à restauração ficou guardado

    with pytest.raises(ValueError, match="zip"):
        store.restore_from_bytes(b"isto nao e um zip")
    foreign = tmp_path / "foreign.db"
    connection = sqlite3.connect(foreign)
    connection.execute("CREATE TABLE qualquer (id INTEGER)")
    connection.commit()
    connection.close()
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.write(foreign, arcname="app.db")
    with pytest.raises(ValueError, match="Dash Analytics"):
        store.restore_from_bytes(buffer.getvalue())


def test_scheduled_backup_keeps_only_the_latest(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = LocalStore(tmp_path / "live.db")
    store.initialize()
    directory = tmp_path / "backups"
    stamps = iter(["20261201-010000", "20261202-010000", "20261203-010000"])

    class Stamp:
        def astimezone(self) -> "Stamp":
            return self

        def strftime(self, _: str) -> str:
            return next(stamps)

    class FakeNow:
        @staticmethod
        def now() -> Stamp:
            return Stamp()

    monkeypatch.setattr("backend.app.core.backups.datetime", FakeNow)
    for _ in range(3):
        run_backup(store, directory, keep=2)
    names = sorted(path.name for path in directory.glob("app-*.db"))
    assert names == ["app-20261202-010000.db", "app-20261203-010000.db"]
    check = sqlite3.connect(directory / names[-1])
    assert check.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    check.close()


def test_restoring_a_local_backup_keeps_the_web_admin(tmp_path) -> None:
    """Levar o banco do uso local (sem operadores) para a web não pode trancar o admin do lado de fora."""
    local = LocalStore(tmp_path / "local.db")
    local.initialize()
    local.create_workspace("ws_loja2", "Loja 2", "local")
    local_backup = local.backup_bytes()

    web = LocalStore(tmp_path / "web.db")
    web.initialize()
    web.add_operator("admin", "Administrador", "admin", "salt$hash")
    secret_before = web.session_secret()
    web.restore_from_bytes(local_backup)

    operators = {item["operator_id"]: item for item in web.list_operators()}
    assert set(operators) == {"admin"} and operators["admin"]["role"] == "admin"
    assert web.get_operator("admin")["password_hash"] == "salt$hash"
    assert set(web.operator_workspace_ids("admin")) >= {"ws_principal", "ws_loja2"}
    assert web.session_secret() == secret_before  # quem restaurou continua conectado


def test_restoring_a_backup_with_operators_uses_the_backup_operators(tmp_path) -> None:
    source = LocalStore(tmp_path / "source.db")
    source.initialize()
    source.add_operator("gerente", "Gerente", "admin", "a$b")
    archive = source.backup_bytes()
    target = LocalStore(tmp_path / "target.db")
    target.initialize()
    target.add_operator("admin", "Administrador", "admin", "c$d")
    target.restore_from_bytes(archive)
    assert {item["operator_id"] for item in target.list_operators()} == {"gerente"}
