"""Barramento de eventos local para progresso SSE.

Fila em memória com ID monotônico e lock de thread: endpoints síncronos publicam
em threadpool e o stream SSE consome por polling curto. Não há dependência de
servidor de filas e nenhum dado sensível entra no payload.
"""

from __future__ import annotations

import itertools
import threading
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

MAX_EVENTS = 500


@dataclass(frozen=True, slots=True)
class Event:
    id: int
    type: str
    payload: dict[str, Any]
    created_at: str


_lock = threading.Lock()
_events: deque[Event] = deque(maxlen=MAX_EVENTS)
_counter = itertools.count(1)


def publish(event_type: str, payload: dict[str, Any] | None = None) -> Event:
    with _lock:
        event = Event(
            id=next(_counter),
            type=event_type,
            payload=payload or {},
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        _events.append(event)
        return event


def list_since(last_id: int = 0, limit: int = 100) -> list[Event]:
    with _lock:
        return [event for event in _events if event.id > last_id][: max(1, min(limit, 200))]


def latest_id() -> int:
    with _lock:
        return _events[-1].id if _events else 0
