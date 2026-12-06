"""Testes da autenticação local opt-in e RBAC."""

import pytest
from fastapi.testclient import TestClient

from backend.app.core.auth import hash_password, verify_password
from backend.app.core.local_db import LocalStore
from backend.app.budget.service import BudgetManagementService
from backend.app.main import app


@pytest.fixture
def auth_client(monkeypatch: pytest.MonkeyPatch, tmp_path) -> TestClient:
    store = LocalStore(tmp_path / "auth.db")
    store.initialize()
    monkeypatch.setenv("LOCAL_AUTH_ENABLED", "true")
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_password_hashing() -> None:
    stored = hash_password("senha-longa-123")
    assert stored != "senha-longa-123"
    assert verify_password("senha-longa-123", stored) is True
    assert verify_password("errada", stored) is False


def test_setup_login_and_session_enforcement(auth_client: TestClient) -> None:
    status = auth_client.get("/api/v1/auth/status").json()
    assert status["enabled"] is False  # sem operadores, modo bootstrap

    created = auth_client.post(
        "/api/v1/auth/setup", json={"name": "Administrador", "password": "senha-longa-123"}
    )
    assert created.status_code == 201

    blocked = auth_client.get("/api/v1/analyses")
    assert blocked.status_code == 401

    login = auth_client.post(
        "/api/v1/auth/login",
        json={"operator_id": "admin", "password": "senha-longa-123"},
    )
    assert login.status_code == 200
    assert login.json()["role"] == "admin"

    me = auth_client.get("/api/v1/auth/me").json()
    assert me["authenticated"] is True
    assert me["role"] == "admin"
    assert auth_client.get("/api/v1/analyses").status_code == 200

    auth_client.post("/api/v1/auth/logout")
    assert auth_client.get("/api/v1/analyses").status_code == 401


def test_viewer_cannot_create_analysis(auth_client: TestClient) -> None:
    auth_client.post("/api/v1/auth/setup", json={"name": "Admin", "password": "senha-longa-123"})
    auth_client.post(
        "/api/v1/auth/login", json={"operator_id": "admin", "password": "senha-longa-123"}
    )
    created = auth_client.post(
        "/api/v1/auth/operators",
        json={
            "operator_id": "consulta",
            "name": "Consulta",
            "role": "viewer",
            "password": "senha-longa-456",
        },
    )
    assert created.status_code == 201

    auth_client.post("/api/v1/auth/logout")
    auth_client.post(
        "/api/v1/auth/login",
        json={"operator_id": "consulta", "password": "senha-longa-456"},
    )
    denied = auth_client.post(
        "/api/v1/analyses",
        json={"title": "Teste", "sale_price": 10, "cogs": 5},
    )
    assert denied.status_code == 403


def test_operator_cannot_read_an_unassigned_workspace(auth_client: TestClient) -> None:
    auth_client.post("/api/v1/auth/setup", json={"name": "Admin", "password": "senha-longa-123"})
    auth_client.post(
        "/api/v1/auth/login", json={"operator_id": "admin", "password": "senha-longa-123"}
    )
    created_workspace = auth_client.post(
        "/api/v1/auth/workspaces", json={"workspace_id": "ws_restrito", "name": "Restrito"}
    )
    assert created_workspace.status_code == 201
    created_operator = auth_client.post(
        "/api/v1/auth/operators",
        json={
            "operator_id": "somente-principal", "name": "Analista", "role": "viewer",
            "password": "senha-longa-456", "workspace_ids": ["ws_principal"],
        },
    )
    assert created_operator.status_code == 201

    auth_client.post("/api/v1/auth/logout")
    auth_client.post(
        "/api/v1/auth/login",
        json={"operator_id": "somente-principal", "password": "senha-longa-456"},
    )
    assert auth_client.get("/api/v1/datasets/facts?workspace_id=ws_principal").status_code == 200
    assert auth_client.get("/api/v1/datasets/facts?workspace_id=ws_restrito").status_code == 403


def test_advertising_routes_enforce_workspace_scope(
    auth_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    budget = BudgetManagementService()
    monkeypatch.setattr(app.state, "budget_service", budget, raising=False)
    auth_client.post(
        "/api/v1/auth/setup", json={"name": "Admin", "password": "senha-longa-123"}
    )
    auth_client.post(
        "/api/v1/auth/login", json={"operator_id": "admin", "password": "senha-longa-123"}
    )
    assert auth_client.post(
        "/api/v1/auth/workspaces",
        json={"workspace_id": "ws_ads_restrito", "name": "Ads restrito"},
    ).status_code == 201

    pool = auth_client.post(
        "/api/v1/advertising/budgets/pools",
        json={
            "workspace_id": "ws_ads_restrito",
            "profile_id": "profile-restrito",
            "name": "Plano restrito",
            "total_amount": "1000.00",
            "currency": "BRL",
        },
    )
    assert pool.status_code == 201, pool.text
    ledger = auth_client.get(
        "/api/v1/advertising/budgets/ledger",
        params={"workspace_id": "ws_ads_restrito", "pool_id": pool.json()["id"]},
    )
    assert ledger.status_code == 200, ledger.text
    assert ledger.json()["items"][0]["created_by"] == "admin"
    created = auth_client.post(
        "/api/v1/auth/operators",
        json={
            "operator_id": "gestor-principal",
            "name": "Gestor principal",
            "role": "manager",
            "password": "senha-longa-456",
            "workspace_ids": ["ws_principal"],
        },
    )
    assert created.status_code == 201, created.text

    auth_client.post("/api/v1/auth/logout")
    auth_client.post(
        "/api/v1/auth/login",
        json={"operator_id": "gestor-principal", "password": "senha-longa-456"},
    )
    denied_list = auth_client.get(
        "/api/v1/advertising/budgets/pools?workspace_id=ws_ads_restrito"
    )
    assert denied_list.status_code == 403
    denied_plan = auth_client.post(
        "/api/v1/advertising/budgets/plans",
        json={
            "budget_pool_id": pool.json()["id"],
            "version": 1,
            "period_start": "2026-11-01",
            "period_end": "2026-11-30",
            "total_allocated": "500.00",
            "currency": "BRL",
        },
    )
    assert denied_plan.status_code == 403
