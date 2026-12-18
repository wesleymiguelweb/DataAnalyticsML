"""Os documentos vivos não podem apontar para arquivo que não existe.

Cobre os ``.md`` que o dia a dia consulta (README, AGENTS, contratos, ADRs, guias). Os planos antigos (``docs/00-*`` a
``docs/08-*``, ``SPEC.md`` e afins) descrevem a arquitetura-alvo e citam arquivos ainda por criar: ficam de fora de
propósito. Verifica dois tipos de referência:

* link relativo de Markdown, ``[texto](caminho)``;
* caminho de arquivo entre crases (``backend/app/x.py``), quando tem pasta e extensão conhecida.

Blocos de código, endereços ``http``, rotas ``/api`` e padrões com ``*``, ``{`` ou ``<`` não contam.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

LIVING = (
    "README.md", "AGENTS.md", "frontend/STACK.md", "docs/DEPLOY.md", "docs/GUIA_PLANILHAS.md", "docs/INTELLIGENCE.md",
    "docs/TREINAMENTO_E_EVOLUCAO.md",
    "docs/ANALYSIS_AND_ACCURACY.md", "docs/DECISION_GUIDE.md", "docs/references/icd-bi-guide.md",
    "docs/references/PRODUCT_DATA_GUIDELINES.md",
)
LIVING_GLOBS = ("docs/contracts/*.md", "docs/adr/*.md")

LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
TICK = re.compile(r"`([^`\n]+)`")
KNOWN_EXTENSIONS = (".py", ".ts", ".tsx", ".md", ".yml", ".yaml", ".json", ".css", ".sql", ".toml", ".dax")
SKIP_PREFIXES = ("http://", "https://", "mailto:", "#", "/api", "~", "$", "<")


def _exists(base: Path, reference: str, root: Path) -> bool:
    reference = reference.split("#")[0].split("?")[0].strip()
    return not reference or (base / reference).exists() or (root / reference).exists()


def broken_references(path: Path, root: Path = ROOT) -> list[str]:
    """Referências do arquivo que não existem, no formato ``L<linha> link|caminho: <alvo>``."""
    broken: list[str] = []
    in_fence = False
    for number, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
        if line.strip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for reference in LINK.findall(line):
            if not reference.startswith(SKIP_PREFIXES) and not _exists(path.parent, reference, root):
                broken.append(f"L{number} link: {reference}")
        for tick in TICK.findall(line):
            token = (tick.strip().split() or [""])[0].rstrip(",.;:)")
            if ("/" in token and token.endswith(KNOWN_EXTENSIONS) and not token.startswith(SKIP_PREFIXES)
                    and not any(mark in token for mark in "*{<") and not _exists(path.parent, token, root)):
                broken.append(f"L{number} caminho: {token}")
    return broken


def living_documents() -> list[Path]:
    found = [ROOT / name for name in LIVING]
    for pattern in LIVING_GLOBS:
        found.extend(sorted(ROOT.glob(pattern)))
    return found


def test_living_documents_only_point_to_files_that_exist() -> None:
    problems = {}
    for path in living_documents():
        assert path.exists(), f"documento vivo ausente: {path.relative_to(ROOT)}"
        broken = broken_references(path)
        if broken:
            problems[str(path.relative_to(ROOT)).replace("\\", "/")] = broken
    assert not problems, "Referências quebradas (corrija o texto ou o caminho):\n" + "\n".join(
        f"{doc}: {item}" for doc, items in problems.items() for item in items)


def test_the_checker_catches_what_it_should_and_ignores_what_it_should(tmp_path: Path) -> None:
    (tmp_path / "real.md").write_text("ok", encoding="utf-8")
    (tmp_path / "pasta").mkdir()
    (tmp_path / "pasta" / "dado.py").write_text("x = 1", encoding="utf-8")
    doc = tmp_path / "doc.md"
    doc.write_text(
        "[bom](real.md) [quebrado](sumiu.md) [site](https://exemplo.com/x.md) [ancora](#topo) [com ancora](real.md#parte)\n"
        "`pasta/dado.py` existe; `pasta/fantasma.py` não; `/api/v1/algo.json` é rota; `pasta/*.py` é padrão; `sem_pasta.py` não tem pasta\n"
        "```\n[dentro](do_bloco.md) `pasta/outro.py`\n```\n"
        "`pasta/dado.py:12` com linha, `pasta/fantasma2.py` de novo\n",
        encoding="utf-8")
    # `pasta/dado.py:12` (arquivo:linha) não termina em extensão conhecida e não é conferido; o resto é como descrito acima.
    assert broken_references(doc, root=tmp_path) == [
        "L1 link: sumiu.md",
        "L2 caminho: pasta/fantasma.py",
        "L6 caminho: pasta/fantasma2.py",
    ]
