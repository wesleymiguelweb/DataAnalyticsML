"""Camada de inteligência read-only sobre os fatos processados.

Ponto de entrada: `run_agent(AskRequest, store=..., memory=...)`. A camada não
acessa o Mercado Livre e não escreve dados financeiros.
"""

from backend.app.intelligence.contracts import AgentAnswer, AskRequest, Evidence, TraceStep
from backend.app.intelligence.memory import MemoryStore
from backend.app.intelligence.react import run_agent

__all__ = [
    "AgentAnswer",
    "AskRequest",
    "Evidence",
    "MemoryStore",
    "TraceStep",
    "run_agent",
]
