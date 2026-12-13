"""Testes de persistência de análises/orçamento, auditoria e backup local."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.diagnostic_service import AnalysisRepository
from backend.app.budget.persistence import PersistentBudgetService
from backend.app.budget.service import budget_actor
from backend.app.core.local_db import LocalStore
from backend.app.domain.analysis import OperationalAnalysis
from backend.app.main import app


def make_analysis() -> OperationalAnalysis:
    return OperationalAnalysis(
        id="an-persist",
        workspace_id="ws",
        profile_id="p",
        title="Análise persistida",
        analysis_type="diagnostic",
        campaign_id="CAMP",
        campaign_name="Campanha",
        ad_id="AD",
        ad_title="Anúncio",
        sku="SKU-1",
        sale_price=Decimal("100.00"),
        organic_units=10,
        organic_revenue=Decimal("1000.00"),
        ads_units=5,
        current_spend=Decimal("100.00"),
        current_revenue=Decimal("500.00"),
    )


def test_analyses_survive_new_repository_and_write_audit(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    first = AnalysisRepository(store)
    item = first.create(make_analysis())

    second = AnalysisRepository(store)
    loaded = second.get_by_id(item.id)
    assert loaded is not None
    assert loaded.sku == "SKU-1"
    assert loaded.current_spend == Decimal("100.00")

    assert second.update(item.id, {"current_spend": 150.0}) is not None
    third = AnalysisRepository(store)
    assert third.get_by_id(item.id).current_spend == Decimal("150.00")
    assert third.delete(item.id) is True
    assert AnalysisRepository(store).get_by_id(item.id) is None

    actions = [row["action"] for row in store.list_audit()]
    assert actions == ["analysis.delete", "analysis.update", "analysis.create"]


def test_audit_trail_keeps_insertion_order_when_events_share_the_same_instant(tmp_path) -> None:
    """Três eventos no mesmo horário (relógio grosso ou máquina sob carga) saem do mais novo para o mais antigo.

    Os IDs são aleatórios e propositalmente fora de ordem: desempatar por ID embaralharia a trilha (o teste acima
    chegou a falhar na suíte completa por isso). A ordem certa é a de gravação.
    """
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    instant = "2026-12-13T12:00:00.000000+00:00"
    for audit_id, action in (("z-primeiro", "evento.1"), ("a-segundo", "evento.2"), ("m-terceiro", "evento.3")):
        store.append_audit({"audit_id": audit_id, "action": action, "entity_type": "teste", "created_at": instant})

    assert [row["action"] for row in store.list_audit()] == ["evento.3", "evento.2", "evento.1"]


def test_budget_survive_new_service(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    first = PersistentBudgetService(store)
    pool = first.create_pool("ws", "p", "Envelope", Decimal("10000.00"))

    second = PersistentBudgetService(store)
    assert second.get_pool(pool.id).total_amount == Decimal("10000.00")
    assert any(row["action"] == "budget.create_pool" for row in store.list_audit())
    assert second.get_ledger(pool.id)[0].created_by == "local"
    assert store.list_audit()[0]["principal"] == "local"


def test_budget_state_and_audit_roll_back_together_on_persistence_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    store = LocalStore(tmp_path / "budget-atomic.db")
    store.initialize()
    service = PersistentBudgetService(store)

    def fail_audit(_connection, _entry) -> None:
        raise OSError("Falha simulada ao registrar auditoria")

    monkeypatch.setattr(store, "_insert_audit", fail_audit)
    with pytest.raises(OSError, match="auditoria"):
        with budget_actor("operador-7"):
            service.create_pool("ws", "p", "Envelope", Decimal("100.00"))

    assert service.list_pools() == []
    assert store.load_budget_state() is None
    assert store.list_audit() == []


def test_budget_mutations_record_the_authenticated_actor(tmp_path) -> None:
    store = LocalStore(tmp_path / "budget-actor.db")
    store.initialize()
    service = PersistentBudgetService(store)

    with budget_actor("operador-7"):
        pool = service.create_pool("ws", "p", "Envelope", Decimal("100.00"))

    assert service.get_ledger(pool.id)[0].created_by == "operador-7"
    assert store.list_audit()[0]["principal"] == "operador-7"


def test_admin_api_audit_backup_and_restore(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    store = LocalStore(tmp_path / "admin.db")
    store.initialize()
    store.append_audit({
        "audit_id": "a1", "principal": "local", "action": "analysis.create",
        "entity_type": "analysis", "entity_id": "an-1", "reason": "teste",
    })
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    client = TestClient(app)

    audit = client.get("/api/v1/admin/audit")
    assert audit.status_code == 200
    assert audit.json()["items"][0]["action"] == "analysis.create"

    exported = client.post("/api/v1/admin/backup/export")
    assert exported.status_code == 200
    assert exported.headers["content-type"] == "application/zip"
    assert exported.content[:2] == b"PK"

    denied = client.post(
        "/api/v1/admin/backup/restore",
        data={"confirm": "ERRADO"},
        files={"file": ("backup.zip", exported.content, "application/zip")},
    )
    assert denied.status_code == 422

    restored = client.post(
        "/api/v1/admin/backup/restore",
        data={"confirm": "RESTORE"},
        files={"file": ("backup.zip", exported.content, "application/zip")},
    )
    assert restored.status_code == 200
    assert restored.json()["restored"] is True
