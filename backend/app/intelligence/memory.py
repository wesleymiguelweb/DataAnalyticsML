"""Memória persistente por workspace/perfil, append-only e legível por humanos.

Cada execução gera duas representações:

- uma linha JSONL em `events.jsonl` (fonte de verdade para recuperação);
- uma nota Markdown em `runs/<run_id>.md` (leitura humana e futura exposição
  como resource read-only).

A memória guarda a pergunta, a resposta, o status e as referências de evidência.
Nunca guarda tokens, payloads brutos de pedidos ou dados pessoais de compradores.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

_SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$")
_TOKEN = re.compile(r"[a-z0-9]{3,}")
_MAX_QUESTION = 1000
_MAX_ANSWER = 8000
_MAX_LINE_LENGTH = 64_000


def _safe_segment(value: str, field: str) -> str:
    text = str(value or "").strip()
    if _SAFE_SEGMENT.fullmatch(text) is None:
        raise ValueError(f"{field} inválido para memória: use letras, números, ponto, hífen ou _.")
    return text


def _one_line(value: str, limit: int) -> str:
    text = " ".join(str(value).split())
    return text[:limit]


@dataclass(frozen=True)
class MemoryEntry:
    run_id: str
    workspace_id: str
    profile_id: str
    question: str
    answer: str
    role: str
    status: str
    coverage: str
    evidence_tools: tuple[str, ...]
    evidence_ids: tuple[str, ...]
    created_at: str

    def as_dict(self) -> dict[str, object]:
        return asdict(self)


class MemoryStore:
    """Armazenamento local append-only, isolado por workspace e perfil."""

    def __init__(self, root: Path) -> None:
        self.root = Path(root)

    def _directory(self, workspace_id: str, profile_id: str) -> Path:
        workspace = _safe_segment(workspace_id, "workspace_id")
        profile = _safe_segment(profile_id, "profile_id")
        return self.root / workspace / profile

    def append(
        self,
        *,
        run_id: str,
        workspace_id: str,
        profile_id: str,
        question: str,
        answer: str,
        role: str,
        status: str,
        coverage: str,
        evidence_tools: list[str],
        evidence_ids: list[str],
        created_at: datetime | None = None,
    ) -> str:
        run = _safe_segment(run_id, "run_id")
        directory = self._directory(workspace_id, profile_id)
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "runs").mkdir(exist_ok=True)

        stamp = (created_at or datetime.now(UTC)).astimezone(UTC)
        entry = MemoryEntry(
            run_id=run,
            workspace_id=workspace_id,
            profile_id=profile_id,
            question=_one_line(question, _MAX_QUESTION),
            answer=str(answer).strip()[:_MAX_ANSWER],
            role=role,
            status=status,
            coverage=coverage,
            evidence_tools=tuple(dict.fromkeys(evidence_tools)),
            evidence_ids=tuple(evidence_ids),
            created_at=stamp.isoformat(),
        )
        line = json.dumps(entry.as_dict(), ensure_ascii=False, sort_keys=True)
        if len(line) > _MAX_LINE_LENGTH:
            raise ValueError("Entrada de memória excede o tamanho máximo permitido.")
        with (directory / "events.jsonl").open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(line + "\n")

        note = self._render_note(entry)
        note_path = directory / "runs" / f"{run}.md"
        note_path.write_text(note, encoding="utf-8", newline="\n")
        return note_path.relative_to(self.root).as_posix()

    def recall(
        self,
        *,
        workspace_id: str,
        profile_id: str,
        query: str = "",
        limit: int = 5,
    ) -> list[dict[str, object]]:
        directory = self._directory(workspace_id, profile_id)
        path = directory / "events.jsonl"
        if not path.exists():
            return []
        entries = self._read_entries(path)
        tokens = set(_TOKEN.findall(query.lower()))
        scored: list[tuple[int, dict[str, object]]] = []
        for entry in entries:
            text = f"{entry.get('question', '')} {entry.get('answer', '')}".lower()
            score = len(tokens & set(_TOKEN.findall(text))) if tokens else 0
            scored.append((score, entry))
        scored.sort(key=lambda item: (item[0], str(item[1].get("created_at", ""))), reverse=True)
        selected = [entry for score, entry in scored if not tokens or score > 0]
        return selected[: max(1, min(int(limit), 20))]

    def _read_entries(self, path: Path) -> list[dict[str, object]]:
        lines = path.read_text(encoding="utf-8").splitlines()
        entries: list[dict[str, object]] = []
        for line in lines[-500:]:
            try:
                payload = json.loads(line)
            except ValueError:
                continue
            if isinstance(payload, dict):
                entries.append(payload)
        return entries

    @staticmethod
    def _render_note(entry: MemoryEntry) -> str:
        tools = ", ".join(f"`{tool}`" for tool in entry.evidence_tools) or "nenhuma"
        evidence = ", ".join(entry.evidence_ids) or "nenhuma"
        return (
            "---\n"
            f"run_id: {entry.run_id}\n"
            f"workspace_id: {entry.workspace_id}\n"
            f"profile_id: {entry.profile_id}\n"
            f"role: {entry.role}\n"
            f"status: {entry.status}\n"
            f"coverage: {entry.coverage}\n"
            f"created_at: {entry.created_at}\n"
            "---\n\n"
            "# Pergunta\n\n"
            f"{entry.question}\n\n"
            "## Resposta\n\n"
            f"{entry.answer}\n\n"
            "## Evidências\n\n"
            f"- Ferramentas: {tools}\n"
            f"- Evidências: {evidence}\n"
        )
