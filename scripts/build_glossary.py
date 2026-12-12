"""Gera ``frontend/contracts/glossary.ts`` a partir de ``metrics/glossary.yml`` e confere as regras do glossário.

Uso:
    python -m scripts.build_glossary          # valida e escreve a cópia do frontend
    python -m scripts.build_glossary --check  # valida e falha se a cópia estiver diferente (CI e testes)
    python -m scripts.build_glossary --debt   # regrava metrics/glossary_debt.json (só depois de reduzir a dívida)
"""

from __future__ import annotations

import json
import sys

from backend.app.semantic import glossary

TARGET = glossary.ROOT / "frontend" / "contracts" / "glossary.ts"
DEBT = glossary.ROOT / "metrics" / "glossary_debt.json"
HEADER = (
    "// Gerado por scripts/build_glossary.py a partir de metrics/glossary.yml. Não edite à mão:\n"
    "// mude o YAML e rode `python -m scripts.build_glossary`.\n"
)


def render(data: glossary.Glossary) -> str:
    def block(name: str, terms: dict[str, glossary.Term]) -> str:
        body = json.dumps({key: term.as_dict() for key, term in terms.items()}, ensure_ascii=False, indent=2)
        return f"export const {name} = {body} as const satisfies Record<string, GlossaryTerm>\n"

    by_kind = {term.kind: key for key, term in data.fontes.items() if term.kind}
    return "".join([
        HEADER, "\n",
        ("export type GlossaryTerm = {\n  nome: string\n  descricao: string\n  unidade?: 'money' | 'count' | 'percent' | 'multiple'\n"
         "  metric_id?: string\n  kind?: string\n  onde_exportar?: string\n}\n\n"),
        f"export const GLOSSARY_VERSION = {json.dumps(data.version)}\n\n",
        block("FONTES", data.fontes), "\n",
        block("DIMENSOES", data.dimensoes), "\n",
        block("MEDIDAS", data.medidas), "\n",
        "/** Relatório importado (``detected`` da prévia) → fonte do glossário. */\n",
        f"export const FONTE_POR_KIND = {json.dumps(by_kind, ensure_ascii=False, indent=2)} as const\n\n",
        ("export type MedidaId = keyof typeof MEDIDAS\nexport type FonteId = keyof typeof FONTES\n"
         "export type DimensaoId = keyof typeof DIMENSOES\n"),
    ])


def main(argv: list[str]) -> int:
    data = glossary.load()
    text = render(data)
    if "--debt" in argv:
        uses = glossary.legacy_uses(data)
        DEBT.write_text(json.dumps(uses, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
        total = sum(sum(per_file.values()) for per_file in uses.values())
        print(f"Dívida de nomes: {total} usos de nomes evitados em {len(uses)} arquivos ({DEBT.relative_to(glossary.ROOT)}).")
        return 0
    if "--check" in argv:
        current = TARGET.read_text(encoding="utf-8") if TARGET.exists() else ""
        if current != text:
            print(f"{TARGET.relative_to(glossary.ROOT)} está desatualizado: rode python -m scripts.build_glossary")
            return 1
        print(f"Glossário {data.version} válido: {len(data.fontes)} fontes, {len(data.dimensoes)} dimensões, "
              f"{len(data.medidas)} medidas; cópia do frontend em dia.")
        return 0
    TARGET.write_text(text, encoding="utf-8")
    print(f"Escrito {TARGET.relative_to(glossary.ROOT)} (glossário {data.version}).")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
