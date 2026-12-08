"""Testes das decisões do ADR 0006: isolamento, mascaramento e fronteira única."""

from types import SimpleNamespace

from fastapi import Request
from fastapi.testclient import TestClient

from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.diagnostic_service import AnalysisRepository
from backend.app.core.local_db import LocalStore
from backend.app.core.security import masking_enabled
from backend.app.main import app

client = TestClient(app)


def test_root_no_longer_serves_legacy_html():
    """A raiz serve só o build do app React (quando existe) ou um aviso JSON — nunca o protótipo antigo."""
    response = client.get("/", headers={"accept": "text/html"})
    assert response.status_code == 200
    if response.headers["content-type"].startswith("application/json"):
        assert "5173" in response.json()["message"]
    else:
        assert '<div id="root">' in response.text
        assert "parseFloat" not in response.text


def test_sku_and_company_reject_workspace_outside_scope(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "scope.db")
    store.initialize()
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    monkeypatch.setattr(app.state, "analysis_repo", AnalysisRepository(store), raising=False)

    assert client.get("/api/v1/skus/portfolio?workspace_id=ws_principal").status_code == 200
    assert client.get("/api/v1/skus/portfolio?workspace_id=ws_outro").status_code == 403
    assert client.get("/api/v1/company/profile?workspace_id=ws_principal").status_code == 200
    assert client.get("/api/v1/company/profile?workspace_id=ws_outro").status_code == 403


def test_masking_comes_from_principal_not_client_header():
    request = Request({"type": "http", "headers": [], "query_string": b""})
    viewer = SimpleNamespace(role="viewer")
    admin = SimpleNamespace(role="admin")

    assert masking_enabled(request, viewer) is True
    assert masking_enabled(request, admin) is False

    masked_request = Request({
        "type": "http",
        "headers": [(b"x-mask-sensitive", b"true")],
        "query_string": b"",
    })
    assert masking_enabled(masked_request, admin) is True


def test_cockpit_declares_calculated_at():
    report = build_cockpit(
        [], [], [], workspace_id="ws_principal", profile_id="loja_oficial"
    )
    assert report["calculated_at"]
    assert report["calculated_at"].endswith("+00:00")
