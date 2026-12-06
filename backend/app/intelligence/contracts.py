"""Contratos da camada de inteligência (read-only, com evidências).

Inspirada em arquiteturas de agentes pessoais (memória persistente, ReAct,
ferramentas, skills e subagentes), mas adaptada às regras deste projeto:

- nenhum número é inventado: todo valor vem de uma observação de ferramenta;
- nenhuma ferramenta aceita SQL, shell, caminho de arquivo ou URL;
- toda execução é isolada por workspace/perfil e registrada com evidências;
- ausência de dado é `unavailable`, nunca zero.
"""

from __future__ import annotations

from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field

AgentRole = Literal["analista", "diagnostico_ads", "qualidade_dados", "previsao"]
RunStatus = Literal["ok", "partial", "unavailable"]


class AskRequest(BaseModel):
    """Pergunta do vendedor sobre dados já processados."""

    question: str = Field(min_length=3, max_length=1000)
    workspace_id: str = Field(default="ws_principal", min_length=1, max_length=120)
    profile_id: str = Field(default="perfil_principal", min_length=1, max_length=120)
    role: AgentRole = "analista"
    date_from: date | None = None
    date_to: date | None = None
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    persist_memory: bool = True


class Evidence(BaseModel):
    """Resultado resumido de uma ferramenta, com origem e status."""

    evidence_id: str
    tool: str
    status: RunStatus
    summary: str
    source: str
    data: dict[str, Any] = Field(default_factory=dict)


class TraceStep(BaseModel):
    """Passo visível do ciclo pensamento -> ferramenta -> observação."""

    index: int
    rationale: str
    tool: str | None = None
    arguments: dict[str, Any] = Field(default_factory=dict)
    observation_status: RunStatus | None = None
    observation_summary: str | None = None


class AgentAnswer(BaseModel):
    """Resposta auditável entregue ao usuário ou a outro agente."""

    run_id: str
    status: RunStatus
    role: AgentRole
    question: str
    answer: str
    workspace_id: str
    profile_id: str
    evidence: list[Evidence] = Field(default_factory=list)
    trace: list[TraceStep] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    coverage: str = "unavailable"
    data_as_of: str | None = None
    calculated_at: str
    metric_catalog_version: str = "unknown"
    memory_ref: str | None = None
