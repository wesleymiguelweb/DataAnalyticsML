"""Local, catalog-grounded retrieval for explaining analytics concepts."""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[3]
CATALOGS = (
    ("metrics/metric_catalog.yml", "metrics"),
    ("metrics/analysis_catalog.yml", "analysis"),
    ("metrics/manual_input_catalog.yml", "manual_fields"),
)
STOP_WORDS = {
    "a", "as", "ao", "aos", "com", "como", "da", "das", "de", "do", "dos",
    "e", "em", "eu", "o", "os", "para", "por", "que", "qual", "quais",
    "se", "um", "uma", "significa", "sobre", "me", "explique",
}


class KnowledgeQueryError(ValueError):
    """A user-correctable knowledge query problem."""


@dataclass(frozen=True, slots=True)
class KnowledgeDocument:
    source_id: str
    title: str
    source_path: str
    excerpt: str
    tokens: Counter[str]


def _normalize(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def _tokens(text: str) -> list[str]:
    return [
        token for token in re.findall(r"[a-z0-9_]+", _normalize(text))
        if token not in STOP_WORDS and len(token) > 1
    ]


def _plain_text(value: Any) -> str:
    if isinstance(value, dict):
        return " ".join(f"{key.replace('_', ' ')} {_plain_text(item)}" for key, item in value.items())
    if isinstance(value, list):
        return " ".join(_plain_text(item) for item in value)
    if value is None:
        return ""
    return str(value)


def _metric_documents(path: str, payload: dict[str, Any]) -> list[KnowledgeDocument]:
    metrics = payload.get("metrics")
    if not isinstance(metrics, dict):
        raise TypeError(f"O catálogo {path} não contém um objeto 'metrics'.")

    documents: list[KnowledgeDocument] = []
    for metric_id, metric in metrics.items():
        if not isinstance(metric, dict):
            continue
        title = str(metric.get("name_pt") or metric_id)
        content_parts = [
            str(metric_id),
            title,
            str(metric.get("description", "")),
            f"unidade {_plain_text(metric.get('unit'))}",
            f"agregação {_plain_text(metric.get('aggregation'))}",
            f"grãos {_plain_text(metric.get('valid_grains'))}",
            f"cálculo {_plain_text(metric.get('calculation'))}",
            f"nulos {_plain_text(metric.get('null_policy'))}",
            f"cobertura {_plain_text(metric.get('coverage_policy'))}",
            f"escopo {_plain_text(metric.get('scope_constraints'))}",
        ]
        excerpt = " ".join(part for part in content_parts if part.strip())
        documents.append(KnowledgeDocument(
            source_id=f"metric:{metric_id}",
            title=title,
            source_path=f"{path}#{metric_id}",
            excerpt=excerpt[:1600],
            tokens=Counter(_tokens(excerpt)),
        ))
    return documents


def _analysis_documents(path: str, payload: dict[str, Any]) -> list[KnowledgeDocument]:
    documents: list[KnowledgeDocument] = []
    for analysis_type, definition in payload.get("analysis_types", {}).items():
        if isinstance(definition, dict):
            title = str(definition.get("label_pt") or analysis_type)
            excerpt = _plain_text(definition)
            documents.append(KnowledgeDocument(
                source_id=f"analysis:{analysis_type}",
                title=title,
                source_path=f"{path}#analysis_types.{analysis_type}",
                excerpt=excerpt[:1600],
                tokens=Counter(_tokens(f"{analysis_type} {title} {excerpt}")),
            ))

    for template_id, definition in payload.get("templates", {}).items():
        if isinstance(definition, dict):
            title = str(definition.get("label_pt") or template_id)
            excerpt = _plain_text(definition)
            documents.append(KnowledgeDocument(
                source_id=f"template:{template_id}",
                title=title,
                source_path=f"{path}#templates.{template_id}",
                excerpt=excerpt[:1600],
                tokens=Counter(_tokens(f"{template_id} {title} {excerpt}")),
            ))
    return documents


def _manual_documents(path: str, payload: dict[str, Any]) -> list[KnowledgeDocument]:
    documents: list[KnowledgeDocument] = []
    for field_id, definition in payload.get("fields", {}).items():
        if isinstance(definition, dict):
            title = str(definition.get("label_pt") or field_id)
            excerpt = _plain_text(definition)
            documents.append(KnowledgeDocument(
                source_id=f"manual_field:{field_id}",
                title=title,
                source_path=f"{path}#fields.{field_id}",
                excerpt=excerpt[:1600],
                tokens=Counter(_tokens(f"{field_id} {title} {excerpt}")),
            ))
    return documents


@lru_cache(maxsize=1)
def _load_documents() -> tuple[KnowledgeDocument, ...]:
    documents: list[KnowledgeDocument] = []
    for relative_path, catalog_type in CATALOGS:
        path = ROOT / relative_path
        try:
            payload = yaml.safe_load(path.read_text(encoding="utf-8"))
        except (OSError, yaml.YAMLError) as error:
            raise RuntimeError(f"Não foi possível carregar o catálogo {relative_path}: {error}") from error
        if not isinstance(payload, dict):
            raise TypeError(f"O catálogo {relative_path} precisa ter um objeto YAML na raiz.")
        if catalog_type == "metrics":
            documents.extend(_metric_documents(relative_path, payload))
        elif catalog_type == "analysis":
            documents.extend(_analysis_documents(relative_path, payload))
        else:
            documents.extend(_manual_documents(relative_path, payload))
    return tuple(documents)


def _bm25_score(
    query_tokens: Counter[str],
    document: KnowledgeDocument,
    document_count: int,
    average_length: float,
    document_frequencies: Counter[str],
) -> float:
    k1 = 1.5
    b = 0.75
    document_length = sum(document.tokens.values())
    score = 0.0
    for token, query_frequency in query_tokens.items():
        frequency = document.tokens.get(token, 0)
        if not frequency:
            continue
        doc_frequency = document_frequencies[token]
        inverse_frequency = math.log(
            1 + (document_count - doc_frequency + 0.5) / (doc_frequency + 0.5)
        )
        denominator = frequency + k1 * (
            1 - b + b * document_length / max(average_length, 1)
        )
        score += query_frequency * inverse_frequency * frequency * (k1 + 1) / denominator
    query_terms = set(query_tokens)
    identifying_terms = set(_tokens(f"{document.title} {document.source_id}"))
    score += 3.5 * len(query_terms.intersection(identifying_terms))
    return score


def retrieve_knowledge(question: str, top_k: int = 3) -> dict[str, Any]:
    """Retrieve cited catalog passages; this function never analyzes seller rows."""
    normalized_question = question.strip()
    if len(normalized_question) < 3 or len(normalized_question) > 500:
        raise KnowledgeQueryError("A pergunta deve ter entre 3 e 500 caracteres.")
    if not 1 <= top_k <= 5:
        raise KnowledgeQueryError("O limite de fontes deve estar entre 1 e 5.")

    query_tokens = Counter(_tokens(normalized_question))
    if not query_tokens:
        return {
            "status": "insufficient_context",
            "answer": "Não encontrei termos de análise para pesquisar nos catálogos locais.",
            "retrieval_method": "bm25_catalog",
            "sources": [],
        }

    documents = _load_documents()
    document_frequencies: Counter[str] = Counter()
    for document in documents:
        document_frequencies.update(document.tokens.keys())
    average_length = sum(sum(doc.tokens.values()) for doc in documents) / max(len(documents), 1)

    ranked = sorted(
        (
            (_bm25_score(query_tokens, document, len(documents), average_length, document_frequencies), document)
            for document in documents
        ),
        key=lambda item: (-item[0], item[1].source_id),
    )
    selected = [(score, document) for score, document in ranked if score > 0][:top_k]
    if not selected:
        return {
            "status": "insufficient_context",
            "answer": (
                "Não encontrei definição suficiente nos catálogos aprovados. "
                "Não vou inferir uma fórmula nem calcular um valor sem dados compatíveis."
            ),
            "retrieval_method": "bm25_catalog",
            "sources": [],
        }

    sources = [
        {
            "source_id": document.source_id,
            "title": document.title,
            "source_path": document.source_path,
            "relevance_score": round(score, 4),
            "excerpt": document.excerpt,
        }
        for score, document in selected
    ]
    answer = "Trechos recuperados dos catálogos do projeto:\n" + "\n\n".join(
        f"{source['title']} ({source['source_path']}): {source['excerpt']}"
        for source in sources
    )
    answer += (
        "\n\nEsta consulta explica definições e limites; não calcula nem substitui "
        "os resultados determinísticos da análise."
    )
    return {
        "status": "grounded",
        "answer": answer,
        "retrieval_method": "bm25_catalog",
        "sources": sources,
    }
