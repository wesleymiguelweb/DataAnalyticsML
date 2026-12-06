"""Skills em Markdown, carregadas sob demanda e restritas a papéis allowlisted.

Uma skill é um playbook de análise: objetivo, sequência de ferramentas,
guardrails e formato de resposta. Ela não contém dados nem calcula métricas.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

SKILLS_DIR = Path(__file__).with_name("skills")
_SKILL_ID = re.compile(r"^[a-z][a-z0-9_]{2,60}$")


@dataclass(frozen=True)
class Skill:
    skill_id: str
    name: str
    roles: tuple[str, ...]
    tools: tuple[str, ...]
    instructions: str


def _split_frontmatter(text: str) -> tuple[dict[str, str], str]:
    if not text.startswith("---"):
        raise ValueError("Skill sem frontmatter.")
    parts = text.split("---", 2)
    if len(parts) != 3:
        raise ValueError("Frontmatter de skill inválido.")
    metadata: dict[str, str] = {}
    for line in parts[1].splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, separator, value = line.partition(":")
        if not separator:
            raise ValueError("Linha de frontmatter inválida.")
        metadata[key.strip()] = value.strip()
    return metadata, parts[2].strip()


def _csv(value: str) -> tuple[str, ...]:
    return tuple(item.strip() for item in value.split(",") if item.strip())


def load_skill(path: Path) -> Skill:
    metadata, instructions = _split_frontmatter(path.read_text(encoding="utf-8"))
    skill_id = metadata.get("id", "").strip()
    if _SKILL_ID.fullmatch(skill_id) is None:
        raise ValueError(f"Skill id inválido: {skill_id!r}")
    return Skill(
        skill_id=skill_id,
        name=metadata.get("name", skill_id),
        roles=_csv(metadata.get("roles", "")),
        tools=_csv(metadata.get("tools", "")),
        instructions=instructions,
    )


def list_skills(base_dir: Path | None = None) -> list[Skill]:
    directory = base_dir or SKILLS_DIR
    if not directory.exists():
        return []
    return [load_skill(path) for path in sorted(directory.glob("*.md"))]


def get_skill(skill_id: str, base_dir: Path | None = None) -> Skill:
    for skill in list_skills(base_dir):
        if skill.skill_id == skill_id:
            return skill
    raise KeyError(f"Skill não encontrada: {skill_id}")
