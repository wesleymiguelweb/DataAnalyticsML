"""Stream SSE de progresso e mudanças locais."""

from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from backend.app.core.events import list_since

router = APIRouter(prefix="/api/v1/events", tags=["events"])


@router.get("/stream")
async def stream(request: Request, last_id: int = 0) -> StreamingResponse:
    header = request.headers.get("last-event-id")
    cursor = last_id or (int(header) if header and header.isdigit() else 0)

    async def generate():
        nonlocal cursor
        while True:
            for event in list_since(cursor):
                cursor = event.id
                yield (
                    f"id: {event.id}\n"
                    f"event: {event.type}\n"
                    f"data: {json.dumps(event.payload, sort_keys=True, default=str)}\n\n"
                )
            await asyncio.sleep(0.5)

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
