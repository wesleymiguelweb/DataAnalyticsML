"""Fila local de jobs em threadpool para tarefas demoradas de ingestão."""

from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from backend.app.core.events import publish

_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="dash-job")
_jobs: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def submit(
    job_type: str, fn: Callable[..., Any], *args: Any,
    scope_workspace_id: str = "ws_principal", **kwargs: Any,
) -> str:
    job_id = str(uuid.uuid4())
    with _lock:
        _jobs[job_id] = {
            "job_id": job_id, "type": job_type, "status": "queued",
            "result": None, "error": None, "workspace_id": scope_workspace_id,
        }
    publish("job.queued", {"job_id": job_id, "job_type": job_type})

    def runner() -> None:
        with _lock:
            _jobs[job_id]["status"] = "running"
        publish("job.started", {"job_id": job_id, "job_type": job_type})
        try:
            result = fn(*args, **kwargs)
        # Captura ampla de propósito: a thread do job não pode morrer sem registrar
        # a falha, senão o solicitante fica esperando para sempre.
        except Exception as error:  # noqa: BLE001
            with _lock:
                _jobs[job_id].update(status="failed", error=str(error))
            publish("job.failed", {"job_id": job_id, "job_type": job_type, "error": str(error)})
        else:
            with _lock:
                _jobs[job_id].update(status="done", result=result)
            publish("job.finished", {"job_id": job_id, "job_type": job_type})

    _executor.submit(runner)
    return job_id


def get_job(job_id: str, *, workspace_id: str) -> dict[str, Any] | None:
    with _lock:
        job = _jobs.get(job_id)
        if job is not None and job.get("workspace_id") != workspace_id:
            return None
        return dict(job) if job else None
