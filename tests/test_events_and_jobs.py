"""Testes de barramento SSE, cache local e jobs assíncronos."""

import time

from fastapi.testclient import TestClient

from backend.app.core.events import latest_id, list_since, publish
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from backend.app.workers.jobs import get_job, submit


def test_event_log_is_ordered_and_resumable() -> None:
    before = publish("test.before", {"step": 1})
    after = publish("test.after", {"step": 2})
    events = list_since(before.id - 1)
    assert [event.type for event in events] == ["test.before", "test.after"]
    assert list_since(after.id) == []


def test_sse_stream_emits_events() -> None:
    start = latest_id()
    publish("test.sse", {"value": 42})
    client = TestClient(app)
    received: dict[str, str] = {}
    with client.stream("GET", "/api/v1/events/stream", params={"last_id": start}) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        for line in response.iter_lines():
            if line.startswith("event:"):
                received["event"] = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                received["data"] = line.split(":", 1)[1].strip()
                break
    assert received["event"] == "test.sse"
    assert "42" in received["data"]


def test_cache_uses_data_fingerprint(tmp_path) -> None:
    store = LocalStore(tmp_path / "cache.db")
    store.initialize()
    store.set_cache("analytics:deviations:sku:abc", {"ok": True})
    assert store.get_cache("analytics:deviations:sku:abc") == {"ok": True}

    first = store.data_fingerprint()
    store.append_audit({
        "audit_id": "a1", "principal": "local", "action": "x", "entity_type": "x",
    })
    store.set_cache("analytics:deviations:sku:abc", {"ok": False})
    assert store.data_fingerprint() == first  # auditoria não altera fatos analíticos
    assert store.get_cache("analytics:deviations:sku:abc") == {"ok": False}
    store.invalidate_cache("analytics:")
    assert store.get_cache("analytics:deviations:sku:abc") is None


def test_job_runs_in_background() -> None:
    job_id = submit("test.job", lambda value: value * 2, 21)
    for _ in range(50):
        job = get_job(job_id, workspace_id="ws_principal")
        if job and job["status"] in {"done", "failed"}:
            break
        time.sleep(0.01)
    assert job["status"] == "done"
    assert job["result"] == 42
