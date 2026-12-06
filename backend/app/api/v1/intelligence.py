"""API read-only da camada de inteligência.

Expõe o agente determinístico com as mesmas regras da aplicação: principal
autenticado, workspace autorizado, ferramentas sem SQL/escrita e resposta com
evidências. A memória fica em arquivo local, fora do banco financeiro.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.intelligence.contracts import AgentAnswer, AskRequest
from backend.app.intelligence.memory import MemoryStore
from backend.app.intelligence.react import run_agent
from backend.app.intelligence.skills import list_skills

router = APIRouter(prefix="/api/v1/intelligence", tags=["intelligence"])


def _store(request: Request) -> Any:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _memory(request: Request) -> MemoryStore:
    existing = getattr(request.app.state, "intelligence_memory", None)
    if existing is not None:
        return existing
    store = _store(request)
    default_root = Path(store.db_path).resolve().parent / "intelligence"
    root = Path(os.getenv("INTELLIGENCE_MEMORY_DIR", str(default_root)))
    memory = MemoryStore(root)
    request.app.state.intelligence_memory = memory
    return memory


def _fingerprint(store: Any, payload: AskRequest) -> str:
    data_fingerprint = store.data_fingerprint() if hasattr(store, "data_fingerprint") else "unknown"
    raw = (
        f"{payload.workspace_id}|{payload.profile_id}|{payload.question}|"
        f"{payload.role}|{data_fingerprint}"
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


@router.post("/ask", response_model=AgentAnswer)
def ask(
    payload: AskRequest,
    request: Request,
    principal: Principal = Depends(get_principal),
) -> AgentAnswer:
    authorize_workspace(request, payload.workspace_id, principal)
    store = _store(request)
    answer = run_agent(payload, store=store, memory=_memory(request))
    persisted = answer.model_dump()
    persisted["analysis_type"] = "agent"
    persisted["template_id"] = payload.role
    persisted["query_fingerprint"] = _fingerprint(store, payload)
    store.save_analysis_run(answer.run_id, persisted)
    return answer


@router.get("/runs/{run_id}", response_model=AgentAnswer)
def get_run(
    run_id: str,
    request: Request,
    principal: Principal = Depends(get_principal),
) -> AgentAnswer:
    store = _store(request)
    payload = store.get_analysis_run(run_id)
    if not payload or payload.get("analysis_type") != "agent":
        raise HTTPException(status_code=404, detail="Execução de inteligência não encontrada.")
    workspace_id = str(payload.get("workspace_id") or "")
    authorize_workspace(request, workspace_id, principal)
    return AgentAnswer.model_validate(payload)


@router.get("/skills")
def skills(
    request: Request,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    return {
        "skills": [
            {
                "skill_id": skill.skill_id,
                "name": skill.name,
                "roles": list(skill.roles),
                "tools": list(skill.tools),
                "instructions": skill.instructions,
            }
            for skill in list_skills()
        ]
    }


@router.get("/memory")
def memory_recent(
    request: Request,
    workspace_id: str = Query(min_length=1, max_length=120),
    profile_id: str = Query(min_length=1, max_length=120),
    q: str = Query(default="", max_length=300),
    limit: int = Query(default=5, ge=1, le=20),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    entries = _memory(request).recall(
        workspace_id=workspace_id,
        profile_id=profile_id,
        query=q,
        limit=limit,
    )
    return {"entries": entries}
