"""Glossário: o nome curto e a explicação de cada fonte, dimensão e medida que aparece na tela.

Fonte única em ``metrics/glossary.yml``. O backend usa este módulo para rotular o que devolve (rotina, prévia da
importação, lista de relatórios aceitos); o frontend usa a cópia gerada em ``frontend/contracts/glossary.ts``
(``python -m scripts.build_glossary``). Fórmulas e políticas de nulos ficam no catálogo de métricas: o glossário só
aponta para a métrica (``metric_id``) quando ela existe lá.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[3]
GLOSSARY_PATH = ROOT / "metrics" / "glossary.yml"
METRIC_CATALOG_PATH = ROOT / "metrics" / "metric_catalog.yml"
SECTIONS = ("fontes", "dimensoes", "medidas")
UNITS = {"money", "count", "percent", "multiple"}
MAX_NAME = 32


class GlossaryError(ValueError):
    """Glossário fora das regras (nome longo, sem descrição, métrica inexistente, nome repetido)."""


@dataclass(frozen=True)
class Term:
    key: str
    nome: str
    descricao: str
    unidade: str | None = None
    metric_id: str | None = None
    kind: str | None = None
    onde_exportar: str | None = None
    #: Nomes antigos ou sinônimos que a tela não deve usar para este termo (ver ``legacy_uses``).
    evitar: tuple[str, ...] = ()

    def as_dict(self) -> dict[str, str]:
        out = {"nome": self.nome, "descricao": self.descricao}
        for name in ("unidade", "metric_id", "kind", "onde_exportar"):
            value = getattr(self, name)
            if value:
                out[name] = value
        return out


@dataclass(frozen=True)
class Glossary:
    version: str
    fontes: dict[str, Term]
    dimensoes: dict[str, Term]
    medidas: dict[str, Term]

    def source_for_kind(self, kind: str) -> Term:
        for term in self.fontes.values():
            if term.kind == kind:
                return term
        raise KeyError(kind)

    def medida(self, key: str) -> Term:
        return self.medidas[key]

    def fonte(self, key: str) -> Term:
        return self.fontes[key]


def problems(payload: Any, metric_ids: set[str] | frozenset[str]) -> list[str]:
    """Regras do glossário. Lista vazia quando está tudo certo."""
    if not isinstance(payload, dict):
        return ["glossário vazio ou inválido"]
    errors: list[str] = []
    if not payload.get("glossary_version"):
        errors.append("falta glossary_version")
    kinds: set[str] = set()
    all_names: set[str] = set()
    avoided: dict[str, str] = {}
    for section in SECTIONS:
        entries = payload.get(section)
        if not isinstance(entries, dict) or not entries:
            errors.append(f"seção {section} vazia")
            continue
        names: dict[str, str] = {}
        for key, entry in entries.items():
            where = f"{section}.{key}"
            if not isinstance(entry, dict):
                errors.append(f"{where}: entrada inválida")
                continue
            name = str(entry.get("nome") or "").strip()
            if not name:
                errors.append(f"{where}: falta nome")
            elif len(name) > MAX_NAME:
                errors.append(f"{where}: nome com mais de {MAX_NAME} caracteres")
            elif "(" in name or ")" in name:
                errors.append(f"{where}: nome com parênteses (a explicação vai na descrição)")
            if not str(entry.get("descricao") or "").strip():
                errors.append(f"{where}: falta descrição")
            if name and name.lower() in names:
                errors.append(f"{where}: nome repetido com {section}.{names[name.lower()]}")
            names[name.lower()] = key
            all_names.add(name.lower())
            avoid = entry.get("evitar") or []
            if not isinstance(avoid, list) or not all(isinstance(item, str) and item.strip() for item in avoid):
                errors.append(f"{where}: evitar deve ser uma lista de textos")
            else:
                for item in avoid:
                    if item.lower() in avoided:
                        errors.append(f"{where}: {item!r} já é evitado em {avoided[item.lower()]}")
                    avoided[item.lower()] = where
            metric = entry.get("metric_id")
            if metric and metric not in metric_ids:
                errors.append(f"{where}: metric_id {metric} não existe no catálogo de métricas")
            unit = entry.get("unidade")
            if section == "medidas" and unit not in UNITS:
                errors.append(f"{where}: unidade deve ser uma de {sorted(UNITS)}")
            if section == "fontes":
                kind = entry.get("kind")
                if not kind or not entry.get("onde_exportar"):
                    errors.append(f"{where}: fonte precisa de kind e onde_exportar")
                elif kind in kinds:
                    errors.append(f"{where}: kind {kind} repetido")
                kinds.add(str(kind))
    for item, where in avoided.items():
        if item in all_names:
            errors.append(f"{where}: {item!r} é evitado mas é o nome de outro termo")
    return errors


def _metric_ids() -> frozenset[str]:
    payload = yaml.safe_load(METRIC_CATALOG_PATH.read_text(encoding="utf-8")) or {}
    return frozenset(str(key) for key in (payload.get("metrics") or {}))


def parse(payload: Any, metric_ids: set[str] | frozenset[str]) -> Glossary:
    errors = problems(payload, metric_ids)
    if errors:
        raise GlossaryError("; ".join(errors))

    def section(name: str) -> dict[str, Term]:
        return {
            key: Term(key=key, nome=str(entry["nome"]).strip(), descricao=str(entry["descricao"]).strip(),
                      unidade=entry.get("unidade"), metric_id=entry.get("metric_id"), kind=entry.get("kind"),
                      onde_exportar=entry.get("onde_exportar"), evitar=tuple(entry.get("evitar") or ()))
            for key, entry in payload[name].items()
        }

    return Glossary(version=str(payload["glossary_version"]), fontes=section("fontes"),
                    dimensoes=section("dimensoes"), medidas=section("medidas"))


@lru_cache(maxsize=1)
def load() -> Glossary:
    payload = yaml.safe_load(GLOSSARY_PATH.read_text(encoding="utf-8"))
    return parse(payload, _metric_ids())


def source_name(kind: str) -> str:
    return load().source_for_kind(kind).nome


def measure(key: str) -> Term:
    return load().medida(key)


#: Onde a tela fala com o usuário: componentes React e o backend que monta rótulos e avisos.
SCANNED = (("src", (".ts", ".tsx")), ("backend/app", (".py",)))


def _scanned_files() -> list[Path]:
    files: list[Path] = []
    for folder, suffixes in SCANNED:
        for path in sorted((ROOT / folder).rglob("*")):
            if path.suffix not in suffixes or ".test." in path.name or "__fixtures__" in path.parts:
                continue
            files.append(path)
    return files


def legacy_uses(data: Glossary | None = None) -> dict[str, dict[str, int]]:
    """Quantas vezes cada nome evitado ainda abre um texto de tela, por arquivo.

    Conta o sinônimo logo depois de aspas, crase ou ``>`` (rótulo, título de coluna, texto JSX). É a dívida de
    nomes: o teste ``tests/test_glossary.py`` só deixa esse número cair, nunca subir.
    """
    import re

    data = data or load()
    patterns = {
        item: re.compile(r"(?<=['\"`>])" + re.escape(item))
        for section in (data.fontes, data.dimensoes, data.medidas)
        for term in section.values()
        for item in term.evitar
    }
    found: dict[str, dict[str, int]] = {}
    for path in _scanned_files():
        text = path.read_text(encoding="utf-8")
        for item, pattern in patterns.items():
            count = len(pattern.findall(text))
            if count:
                # Sempre com "/": o baseline (glossary_debt.json) é versionado e o mesmo em Windows e Linux.
                found.setdefault(path.relative_to(ROOT).as_posix(), {})[item] = count
    return found
