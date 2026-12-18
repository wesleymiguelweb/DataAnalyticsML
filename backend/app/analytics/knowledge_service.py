"""Recuperação documental local (RAG) sobre o corpus aprovado do projeto.

O corpus reúne os catálogos semânticos (``metrics/*.yml``) e os contratos de
dataset/tela (``docs/contracts/*.md``), fatiados por seção. A recuperação é
BM25 determinística, sem rede e sem modelo generativo: o trecho devolvido é
sempre citável por ``source_path`` e esta camada nunca calcula métrica nem
analisa linhas do vendedor. Execuções de análise já salvas podem entrar como
documentos extras **do mesmo workspace/perfil** (ver ``saved_run_documents``),
para responder "o que já foi concluído neste período" apenas com evidência
recuperada; execução sem escopo declarado nunca entra no corpus. O inventário
da base do escopo também entra como documentos extras (``base_documents``):
um por relatório do Mercado Livre, montados na hora da pergunta.

Um adaptador de embeddings/generação local (ex.: PrivateGPT) pode ocupar este
mesmo ponto de recuperação no futuro, atrás da mesma interface; enquanto não
estiver configurado e testado, ele fica desligado e o BM25 local é o
recuperador — nenhum dado sai da máquina em nenhuma das duas formas.
"""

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

from backend.app.analytics.base_inventory import describe_source, months_covered

ROOT = Path(__file__).resolve().parents[3]
CATALOGS = (
    ("metrics/metric_catalog.yml", "metrics"),
    ("metrics/analysis_catalog.yml", "analysis"),
    ("metrics/manual_input_catalog.yml", "manual_fields"),
)
CONTRACTS_DIR = ROOT / "docs" / "contracts"
# Os catálogos semânticos são a definição normativa; contratos e execuções entram
# como contexto. O bônus só ordena a seleção — o score BM25 reportado não muda.
CATALOG_PRIOR = 2.0
CATALOG_PREFIXES = ("metric:", "template:", "manual_field:")
CONTRACT_MAX_BYTES = 200_000
CONTRACT_CHUNK_CHARS = 900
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


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", _normalize(text)).strip("-")
    return slug[:60] or "secao"


def _markdown_documents(relative_path: str, text: str) -> list[KnowledgeDocument]:
    """Fatia um contrato Markdown por seção (##/###) e parágrafo, sem perder a citação."""
    stem = Path(relative_path).stem
    document_title = stem
    sections: list[tuple[str, list[str]]] = []
    heading = ""
    body: list[str] = []
    for line in text.splitlines():
        if line.startswith("# ") and not heading:
            document_title = line[2:].strip() or document_title
        elif line.startswith("##"):
            sections.append((heading, body))
            heading, body = line.lstrip("#").strip(), []
        else:
            body.append(line)
    sections.append((heading, body))

    documents: list[KnowledgeDocument] = []
    for heading_text, lines in sections:
        paragraphs = [re.sub(r"\s+", " ", chunk).strip()
                      for chunk in "\n".join(lines).split("\n\n") if chunk.strip()]
        chunks: list[str] = []
        current = ""
        for paragraph in paragraphs:
            if current and len(current) + len(paragraph) + 1 > CONTRACT_CHUNK_CHARS:
                chunks.append(current)
                current = paragraph
            else:
                current = f"{current}\n{paragraph}".strip()
        if current:
            chunks.append(current)
        for index, chunk in enumerate(chunks, start=1):
            excerpt = chunk[:1600]
            if len(excerpt) < 40:
                continue
            title = heading_text or document_title
            slug = _slug(heading_text or document_title)
            documents.append(KnowledgeDocument(
                source_id=f"contract:{stem}:{slug}:{index}",
                title=title,
                source_path=f"{relative_path}#{slug}",
                excerpt=excerpt,
                tokens=Counter(_tokens(f"{title} {excerpt}")),
            ))
    return documents


def _contract_documents() -> list[KnowledgeDocument]:
    """Contratos de dataset/tela aprovados; arquivo ilegível ou grande demais fica fora, sem derrubar o resto."""
    if not CONTRACTS_DIR.is_dir():
        return []
    documents: list[KnowledgeDocument] = []
    for path in sorted(CONTRACTS_DIR.glob("*.md")):
        try:
            if path.stat().st_size > CONTRACT_MAX_BYTES:
                continue
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        documents.extend(_markdown_documents(f"docs/contracts/{path.name}", text))
    return documents


def saved_run_documents(
    runs: list[dict[str, Any]], *, workspace_id: str, profile_id: str
) -> tuple[KnowledgeDocument, ...]:
    """Execuções salvas do **mesmo** workspace/perfil viram documentos recuperáveis.

    Sem escopo declarado no payload, a execução fica fora (fail closed): a lista
    global de execuções não pode vazar contexto entre contas.
    """
    documents: list[KnowledgeDocument] = []
    for payload in runs:
        if str(payload.get("workspace_id") or "") != workspace_id:
            continue
        if str(payload.get("profile_id") or "") != profile_id:
            continue
        parts: list[str] = []
        for key in ("question", "answer", "summary"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                parts.append(value.strip())
        result = payload.get("result")
        if isinstance(result, dict) and isinstance(result.get("interpretation"), str):
            parts.append(result["interpretation"].strip())
        excerpt = " ".join(parts)[:1600]
        if len(excerpt) < 40:
            continue
        question = str(payload.get("question") or payload.get("template_id") or "análise anterior")
        run_id = str(payload.get("run_id") or payload.get("analysis_id") or "sem-id")
        documents.append(KnowledgeDocument(
            source_id=f"analysis_run:{run_id}",
            title=f"Análise anterior: {question[:90]}",
            source_path=f"analysis_runs#{run_id}",
            excerpt=excerpt,
            tokens=Counter(_tokens(f"{question} {excerpt}")),
        ))
    return tuple(documents)


def base_documents(inventory: dict[str, Any]) -> tuple[KnowledgeDocument, ...]:
    """Inventário da base do escopo (``base_inventory``) como documentos recuperáveis: um por relatório do Mercado Livre.

    São montados na hora da pergunta a partir do inventário atual: um período novo publicado entra na busca seguinte
    sem reindexar nada. Quem chama passa o inventário do próprio workspace/perfil; nada de outro escopo entra.
    """
    documents: list[KnowledgeDocument] = []
    for entry in inventory.get("sources") or []:
        if not isinstance(entry, dict) or not entry.get("id"):
            continue
        key = str(entry["id"])
        label = str(entry.get("label") or key)
        published = entry.get("status") == "published"
        title = f"{'Base publicada' if published else 'Base não publicada'}: {label}"
        parts = [describe_source(entry), str(entry.get("description") or "")]
        months = months_covered(entry) if published else []
        if months:
            parts.append("Meses com algum dia publicado: " + ", ".join(months) + ".")
        parts.append(f"Onde exportar: {entry.get('where_to_export')}.")
        excerpt = " ".join(part for part in parts if part)[:1600]
        documents.append(KnowledgeDocument(
            source_id=f"base:{key}",
            title=title,
            source_path=f"base_inventory#{key}",
            excerpt=excerpt,
            tokens=Counter(_tokens(f"{title} {key} {entry.get('kind') or ''} {excerpt}")),
        ))
    return tuple(documents)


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
    documents.extend(_contract_documents())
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


def retrieve_knowledge(
    question: str,
    top_k: int = 3,
    *,
    extra_documents: tuple[KnowledgeDocument, ...] = (),
) -> dict[str, Any]:
    """Recupera trechos citáveis do corpus aprovado; nunca analisa linhas do vendedor."""
    normalized_question = question.strip()
    if len(normalized_question) < 3 or len(normalized_question) > 500:
        raise KnowledgeQueryError("A pergunta deve ter entre 3 e 500 caracteres.")
    if not 1 <= top_k <= 5:
        raise KnowledgeQueryError("O limite de fontes deve estar entre 1 e 5.")

    query_tokens = Counter(_tokens(normalized_question))
    query_terms = set(query_tokens)
    if not query_tokens:
        return {
            "status": "insufficient_context",
            "answer": "Não encontrei termos de análise para pesquisar nos catálogos locais.",
            "retrieval_method": "bm25_catalog",
            "sources": [],
        }

    documents = _load_documents() + tuple(extra_documents)
    document_frequencies: Counter[str] = Counter()
    for document in documents:
        document_frequencies.update(document.tokens.keys())
    average_length = sum(sum(doc.tokens.values()) for doc in documents) / max(len(documents), 1)

    def _prior(document: KnowledgeDocument) -> float:
        return CATALOG_PRIOR if document.source_id.startswith(CATALOG_PREFIXES) else 0.0

    ranked = sorted(
        (
            (_bm25_score(query_tokens, document, len(documents), average_length, document_frequencies), document)
            for document in documents
        ),
        key=lambda item: (-(item[0] + _prior(item[1])), item[1].source_id),
    )
    def _relevant(document: KnowledgeDocument) -> bool:
        # Com o corpus maior (contratos), um único termo genérico ("calcular") não basta:
        # exige ao menos dois termos da pergunta ou um termo de identificação do documento.
        matched = query_terms.intersection(document.tokens.keys())
        identifying = matched.intersection(_tokens(f"{document.title} {document.source_id}"))
        return len(matched) >= 2 or bool(identifying)

    selected = [(score, document) for score, document in ranked if score > 0 and _relevant(document)][:top_k]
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
    answer = "Trechos recuperados dos catálogos e contratos aprovados do projeto:\n" + "\n\n".join(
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
