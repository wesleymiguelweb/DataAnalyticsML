"""Progresso da migração para Tailwind e regras de estilo do frontend (ADR 0022).

Uso:
    python scripts/tailwind_progress.py            # relatório: CSS legado que resta e fila de migração
    python scripts/tailwind_progress.py --check    # só as regras; sai com 1 se alguma for violada
    python scripts/tailwind_progress.py --json     # mesmo relatório, legível por máquina

Regras (valem para todo código novo e já estão cumpridas; `tests/test_style_rules.py` as executa):
  R1  nenhuma cor `#hex` em CSS fora de design-system/tokens.css e styles/tailwind.css (a cor mora no token), nem em
      TS/TSX fora de lib/chartTheme.ts (canvas do ECharts não lê variável CSS: o tema espelha os tokens);
  R2  nenhum `rgba()` em TS/TSX fora do tema: para transparência use `alpha(C.cor, n)`;
  R3  nenhuma fonte abaixo de 12 px (`font-size` em CSS, `fontSize` em opção de gráfico);
  R4  nenhuma sombra com cor literal (`box-shadow` usa os tokens `--ds-shadow-*`);
  R5  todo CSS de tela fica dentro de `@layer legacy`: fora da camada ele vence os utilitários Tailwind.
O que ainda usa classe de CSS legado aparece como fila de migração: tela migrada perde o `.css` próprio.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"

HEX = re.compile(r"(?<![\w#&-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![\w-])")
RGBA = re.compile(r"\brgba?\(")
CSS_FONT = re.compile(r"font-size:\s*(\d+(?:\.\d+)?)(px|rem)")
TS_FONT = re.compile(r"fontSize\s*[:=]\s*\{?\s*(\d+)\b")
RAW_SHADOW = re.compile(r"box-shadow:\s*(?!var\(|none)[^;{}]*(?:\brgba?\(|#[0-9a-fA-F]{3,8}\b)")
MIN_FONT_PX = 12

CSS_HEX_ALLOWED = {"design-system/tokens.css", "styles/tailwind.css"}
TS_COLOR_ALLOWED = {"lib/chartTheme.ts"}
# Fora da camada `legacy` por desenho: variáveis, reset, tema e as classes refinadas com @apply.
LAYER_EXEMPT = {"design-system/tokens.css", "index.css", "styles/tailwind.css", "styles/premium.css"}
NON_LEGACY_CSS = LAYER_EXEMPT


@dataclass(frozen=True)
class Violation:
    rule: str
    file: str
    line: int
    text: str

    def __str__(self) -> str:
        return f"{self.rule} {self.file}:{self.line}: {self.text}"


def _blank(match: re.Match[str]) -> str:
    """Troca o trecho por espaços, preservando as quebras de linha (os números de linha continuam certos)."""
    return re.sub(r"[^\n]", " ", match.group(0))


def strip_css_comments(text: str) -> str:
    return re.sub(r"/\*.*?\*/", _blank, text, flags=re.DOTALL)


def strip_ts_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", _blank, text, flags=re.DOTALL)
    return re.sub(r"(?<![:\w])//[^\n]*", _blank, text)


def _hits(rule: str, rel: str, text: str, pattern: re.Pattern[str], *,
          keep: Callable[[re.Match[str]], bool] = lambda m: True) -> list[Violation]:
    found = []
    for number, line in enumerate(text.splitlines(), start=1):
        for match in pattern.finditer(line):
            if keep(match):
                found.append(Violation(rule, rel, number, line.strip()[:120]))
    return found


def css_violations(rel: str, text: str) -> list[Violation]:
    code = strip_css_comments(text)
    found: list[Violation] = []
    if rel not in CSS_HEX_ALLOWED:
        found += _hits("R1", rel, code, HEX)
        found += _hits("R4", rel, code, RAW_SHADOW)
    found += _hits(
        "R3", rel, code, CSS_FONT,
        keep=lambda m: float(m.group(1)) * (16 if m.group(2) == "rem" else 1) < MIN_FONT_PX,
    )
    if rel not in LAYER_EXEMPT and not re.search(r"@layer\s+legacy\s*\{", code):
        found.append(Violation("R5", rel, 1, "CSS de tela fora de `@layer legacy` (vence os utilitários Tailwind)"))
    return found


def ts_violations(rel: str, text: str) -> list[Violation]:
    code = strip_ts_comments(text)
    found: list[Violation] = []
    if rel not in TS_COLOR_ALLOWED:
        found += _hits("R1", rel, code, HEX)
        found += _hits("R2", rel, code, RGBA)
    found += _hits("R3", rel, code, TS_FONT, keep=lambda m: int(m.group(1)) < MIN_FONT_PX)
    return found


def _source_files() -> list[tuple[str, Path]]:
    files = [(p.relative_to(SRC).as_posix(), p) for p in sorted(SRC.rglob("*")) if p.suffix in {".css", ".ts", ".tsx"}]
    return [(rel, p) for rel, p in files if ".test." not in rel]


def collect_violations() -> list[Violation]:
    found: list[Violation] = []
    for rel, path in _source_files():
        text = path.read_text(encoding="utf-8")
        found += css_violations(rel, text) if path.suffix == ".css" else ts_violations(rel, text)
    return found


def migration_report() -> dict[str, Any]:
    css = [(rel, p.read_text(encoding="utf-8")) for rel, p in _source_files() if p.suffix == ".css"]
    legacy_css = [(rel, text) for rel, text in css if rel not in NON_LEGACY_CSS]
    defined: dict[str, set[str]] = defaultdict(set)
    for rel, text in legacy_css:
        selectors = re.sub(r"\{[^{}]*\}", "{}", strip_css_comments(text))
        for selector in re.findall(r"([^{}]+)\{", selectors):
            if selector.strip().startswith("@"):
                continue
            for name in re.findall(r"\.(-?[_a-zA-Z][\w-]*)", selector):
                defined[name].add(rel)

    string = re.compile(r"""(?:"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`)""")
    components: list[dict[str, Any]] = []
    for rel, path in _source_files():
        if path.suffix != ".tsx":
            continue
        used = Counter(
            token
            for match in string.finditer(path.read_text(encoding="utf-8"))
            for token in re.split(r"\s+", next(g for g in match.groups() if g is not None))
            if token in defined
        )
        components.append({"file": rel, "legacy_uses": sum(used.values()), "legacy_classes": len(used)})

    with_legacy = [c for c in components if c["legacy_uses"]]
    lines = {rel: text.count("\n") + 1 for rel, text in css}
    return {
        "css_files": len(css),
        "css_lines": sum(lines.values()),
        "legacy_css_files": len(legacy_css),
        "legacy_css_lines": sum(lines[rel] for rel, _ in legacy_css),
        "legacy_classes_defined": len(defined),
        "components": len(components),
        "components_with_legacy_classes": len(with_legacy),
        "components_without_legacy_classes": len(components) - len(with_legacy),
        "legacy_class_uses": sum(c["legacy_uses"] for c in with_legacy),
        "queue": sorted(with_legacy, key=lambda c: -c["legacy_uses"])[:15],
    }


def main(argv: list[str]) -> int:
    violations = collect_violations()
    if "--check" in argv:
        for violation in violations:
            print(violation)
        print(f"regras de estilo: {'OK' if not violations else str(len(violations)) + ' violação(ões)'}")
        return 1 if violations else 0

    report = migration_report()
    if "--json" in argv:
        print(json.dumps({**report, "violations": [asdict(v) for v in violations]}, ensure_ascii=False, indent=2))
        return 1 if violations else 0

    share = report["legacy_css_lines"] / report["css_lines"] * 100
    print(f"CSS legado (@layer legacy): {report['legacy_css_files']} arquivos, {report['legacy_css_lines']:,} de "
          f"{report['css_lines']:,} linhas ({share:.0f}%), {report['legacy_classes_defined']} classes")
    print(f"componentes .tsx: {report['components']} | com classe legada: {report['components_with_legacy_classes']} "
          f"({report['legacy_class_uses']:,} usos) | só utilitários/primitivos: {report['components_without_legacy_classes']}")
    print("\nfila de migração (mais classes legadas primeiro):")
    for item in report["queue"]:
        print(f"  {item['legacy_uses']:4d} usos  {item['legacy_classes']:3d} classes  {item['file']}")
    print(f"\nregras de estilo (R1-R5): {'OK' if not violations else str(len(violations)) + ' violação(ões)'}")
    for violation in violations[:30]:
        print(f"  {violation}")
    return 1 if violations else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
