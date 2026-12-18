"""Inventário da base: o que cada relatório do Mercado Livre já tem publicado num perfil.

Pergunta: quais relatórios do Mercado Livre (as fontes de ``metrics/glossary.yml``) estão na base, de que períodos,
desde quando e com quantas linhas — e quais ainda não foram exportados?

O copiloto consulta este inventário a cada pergunta, a partir dos lotes ativos (``import_batches``). Por isso um período
novo de um relatório já conhecido aparece na próxima pergunta sem configurar nada: o relatório é reconhecido pelo
``kind`` do manifesto, o mesmo das fontes do glossário (ADR 0031).

Regras:
- Só lotes ativos do workspace e do perfil pedidos; nada de outro escopo.
- Períodos de arquivos diferentes da mesma fonte são unidos (intervalos que se tocam viram um) e os dias entre eles são
  lacunas. Nos relatórios que são retrato de um período (desempenho das publicações, planilha de preços), cada período
  aparece separado e não há lacuna: retratos nunca se somam.
- O mesmo período publicado em mais de um lote aparece como tal: vale a versão mais recente de cada linha, nada se soma.
- Nome de arquivo, hash e caminho nunca entram (o nome do arquivo pode ser pessoal). Avisos entram como o importador os
  escreveu, até três por lote.
- Fonte sem lote aparece como não publicada, com onde exportar.
"""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from itertools import pairwise
from typing import Any
from zoneinfo import ZoneInfo

from backend.app.semantic import glossary

PAGE_SIZE = 200
MAX_WARNINGS_PER_BATCH = 3
MAX_WARNING_CHARS = 280
MAX_SNAPSHOTS_IN_TEXT = 6
LOCAL_TZ = ZoneInfo("America/Sao_Paulo")
#: Relatórios que são retrato de um período: cada período fica separado e não existe lacuna entre retratos.
SNAPSHOT_KINDS = frozenset({"ml_listing_performance", "ml_listing_prices"})
MONTH_NAMES = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
               "novembro", "dezembro")
RULES = {
    "escopo": "Só lotes ativos do workspace e do perfil consultados.",
    "periodos": ("Períodos de arquivos diferentes da mesma fonte são unidos; os dias entre eles são lacunas. Retratos "
                 "(desempenho das publicações, planilha de preços) ficam separados e nunca se somam."),
    "versoes": "O mesmo período em mais de um lote não soma: vale a versão mais recente de cada linha.",
    "privacidade": "Nome de arquivo, hash e caminho não entram no inventário.",
}

Span = tuple[date, date]


def _day(value: Any) -> date | None:
    if not isinstance(value, str) or len(value) < 10:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def _local_day(stamp: str | None) -> date | None:
    """Dia da publicação no fuso do vendedor: o carimbo do lote é gravado em UTC."""
    if not stamp:
        return None
    try:
        moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return _day(stamp)
    if moment.tzinfo is None:
        return moment.date()
    return moment.astimezone(LOCAL_TZ).date()


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _manifest(row: dict[str, Any]) -> dict[str, Any]:
    raw = row.get("manifest")
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str) or not raw:
        return {}
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}


def _periods(manifest: dict[str, Any]) -> list[Span]:
    """Períodos do arquivo: os blocos (``periods``) quando ele traz vários, senão o período único."""
    blocks = manifest.get("periods")
    candidates: list[Any] = list(blocks) if isinstance(blocks, list) and blocks else [manifest.get("period")]
    found: set[Span] = set()
    for item in candidates:
        if not isinstance(item, dict):
            continue
        start, end = _day(item.get("from")), _day(item.get("to"))
        if start is not None and end is not None and start <= end:
            found.add((start, end))
    return sorted(found)


def merge_intervals(intervals: list[Span]) -> list[Span]:
    """Une intervalos que se sobrepõem ou se tocam (dias corridos)."""
    merged: list[Span] = []
    for start, end in sorted(intervals):
        if merged and start <= merged[-1][1] + timedelta(days=1):
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _gaps(merged: list[Span]) -> list[Span]:
    return [(left[1] + timedelta(days=1), right[0] - timedelta(days=1)) for left, right in pairwise(merged)]


def _span(start: date, end: date) -> dict[str, str]:
    return {"from": start.isoformat(), "to": end.isoformat()}


def _warnings(manifest: dict[str, Any]) -> tuple[list[str], int]:
    raw = manifest.get("warnings")
    items = [str(item).strip() for item in raw if str(item).strip()] if isinstance(raw, list) else []
    shown = [item if len(item) <= MAX_WARNING_CHARS else item[: MAX_WARNING_CHARS - 1] + "…"
             for item in items[:MAX_WARNINGS_PER_BATCH]]
    return shown, len(items)


def _active_batches(store: Any, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
    """Todos os lotes ativos do perfil, página a página (o banco não tem teto de lotes)."""
    batches: list[dict[str, Any]] = []
    offset = 0
    while True:
        rows, total = store.page_import_batches(workspace_id, None, PAGE_SIZE, offset)
        if not rows:
            break
        batches.extend(row for row in rows if row.get("status") == "active" and row.get("profile_id") == profile_id)
        offset += len(rows)
        if offset >= int(total):
            break
    return batches


def _source_entry(term: glossary.Term, batches: list[tuple[dict[str, Any], dict[str, Any]]]) -> dict[str, Any]:
    kind = str(term.kind or "")
    base: dict[str, Any] = {
        "id": term.key, "kind": kind, "label": term.nome, "description": term.descricao,
        "where_to_export": term.onde_exportar, "shape": "retrato" if kind in SNAPSHOT_KINDS else "serie",
    }
    if not batches:
        return {**base, "status": "not_published", "coverage": [], "gaps": [], "periods": [], "batches": [],
                "batch_count": 0, "latest_batch": None, "last_published_at": None, "last_published_on": None,
                "data_as_of": None}
    ordered = sorted(batches, key=lambda item: (str(item[0].get("committed_at") or ""),
                                                str(item[0].get("batch_id") or "")), reverse=True)
    per_period: dict[Span, int] = {}
    items: list[dict[str, Any]] = []
    for row, manifest in ordered:
        spans = _periods(manifest)
        for span in spans:
            per_period[span] = per_period.get(span, 0) + 1
        shown, total_warnings = _warnings(manifest)
        duplicates = manifest.get("duplicate_keys_in_batch")
        items.append({
            "batch_id": str(row.get("batch_id") or ""),
            "periods": [_span(start, end) for start, end in spans],
            "rows_valid": _int(row.get("rows_valid")),
            "rows_quarantined": _int(row.get("rows_quarantined")),
            "published_at": str(row.get("committed_at") or "") or None,
            "warnings": shown,
            "warnings_count": total_warnings,
            "duplicate_keys": None if duplicates is None else _int(duplicates),
        })
    intervals = list(per_period)
    merged = merge_intervals(intervals)
    snapshot = base["shape"] == "retrato"
    latest_at = items[0]["published_at"]
    latest_on = _local_day(latest_at)
    return {
        **base,
        "status": "published",
        "coverage": [] if snapshot else [_span(start, end) for start, end in merged],
        "gaps": [] if snapshot else [_span(start, end) for start, end in _gaps(merged)],
        "periods": [{**_span(start, end), "batches": count}
                    for (start, end), count in sorted(per_period.items(), key=lambda item: (item[0][1], item[0][0]),
                                                      reverse=True)],
        "batches": items,
        "batch_count": len(items),
        "latest_batch": items[0],
        "last_published_at": latest_at,
        "last_published_on": latest_on.isoformat() if latest_on else None,
        "data_as_of": max(end for _start, end in intervals).isoformat() if intervals else None,
    }


def build_base_inventory(
    store: Any, *, workspace_id: str, profile_id: str, source: str | None = None,
) -> dict[str, Any]:
    """Inventário das fontes do glossário no escopo; ``source`` restringe a uma fonte (chave do glossário)."""
    terms = glossary.load().fontes
    known = {str(term.kind) for term in terms.values() if term.kind}
    by_kind: dict[str, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    other: dict[str, int] = {}
    for row in _active_batches(store, workspace_id, profile_id):
        manifest = _manifest(row)
        kind = str(manifest.get("kind") or "")
        if kind in known:
            by_kind.setdefault(kind, []).append((row, manifest))
        else:
            dataset = str(row.get("dataset_type") or "desconhecido")
            other[dataset] = other.get(dataset, 0) + 1
    sources = [_source_entry(term, by_kind.get(str(term.kind), []))
               for key, term in terms.items() if source is None or key == source]
    published = [entry for entry in sources if entry["status"] == "published"]
    ends = [str(entry["data_as_of"]) for entry in published if entry["data_as_of"]]
    version = getattr(store, "data_version", None)
    return {
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "calculated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "data_as_of": max(ends) if ends else None,
        "data_version": version(workspace_id, profile_id) if callable(version) else None,
        "published": len(published),
        "not_published": len(sources) - len(published),
        "sources": sources,
        "other_imports": [{"dataset_type": name, "batches": count} for name, count in sorted(other.items())],
        "rules": dict(RULES),
    }


# --------------------------------------------------------------------------------------------
# Texto para o copiloto e para a busca (mesma fonte, nenhum número além dos do inventário)
# --------------------------------------------------------------------------------------------

def _br(iso: Any) -> str:
    day = _day(iso)
    return day.strftime("%d/%m/%Y") if day else "data desconhecida"


def _span_text(span: dict[str, Any]) -> str:
    start, end = span.get("from"), span.get("to")
    return _br(start) if start == end else f"{_br(start)} a {_br(end)}"


def _count(value: int) -> str:
    return f"{value:,}".replace(",", ".")


def months_covered(entry: dict[str, Any]) -> list[str]:
    """Meses com algum dia publicado ("outubro/2026"), para a busca achar perguntas que citam o mês."""
    labels: list[str] = []
    for span in entry.get("periods") or []:
        start, end = _day(span.get("from")), _day(span.get("to"))
        if start is None or end is None:
            continue
        cursor = date(start.year, start.month, 1)
        while cursor <= end:
            label = f"{MONTH_NAMES[cursor.month - 1]}/{cursor.year}"
            if label not in labels:
                labels.append(label)
            cursor = date(cursor.year + cursor.month // 12, cursor.month % 12 + 1, 1)
    return labels


def describe_source(entry: dict[str, Any]) -> str:
    """Uma frase por fonte: períodos, lotes e o que ainda falta, sem nome de arquivo."""
    label = str(entry.get("label") or entry.get("id") or "fonte")
    if entry.get("status") != "published":
        return f"{label}: não publicado. Exporte em {entry.get('where_to_export')}."
    periods: list[dict[str, Any]] = list(entry.get("periods") or [])
    if entry.get("shape") == "retrato":
        shown = "; ".join(_span_text(span) for span in periods[:MAX_SNAPSHOTS_IN_TEXT])
        more = f" e mais {len(periods) - MAX_SNAPSHOTS_IN_TEXT}" if len(periods) > MAX_SNAPSHOTS_IN_TEXT else ""
        text = f"{label} (retratos de período, nunca somados): {shown}{more}."
    else:
        coverage = "; ".join(_span_text(span) for span in entry.get("coverage") or [])
        text = f"{label}: {coverage}."
        if len(periods) > 1:
            text += f" São {len(periods)} períodos publicados."
    latest = entry.get("latest_batch") or {}
    count = _int(entry.get("batch_count"))
    rows = _int(latest.get("rows_valid"))
    quarantined = _int(latest.get("rows_quarantined"))
    rows_text = f"{_count(rows)} {'linha válida' if rows == 1 else 'linhas válidas'}"
    if quarantined:
        rows_text += f" e {_count(quarantined)} em quarentena"
    published_on = _br(entry.get("last_published_on"))
    if count == 1:
        text += f" 1 lote, publicado em {published_on}, com {rows_text}."
    else:
        text += f" {count} lotes; o mais recente, publicado em {published_on}, tem {rows_text}."
    if any(_int(span.get("batches")) > 1 for span in periods):
        text += " Há período publicado em mais de um lote: vale a versão mais recente de cada linha, nada se soma."
    return text


def inventory_lines(inventory: dict[str, Any]) -> list[str]:
    """Resposta do copiloto para "o que tem na base": uma linha por fonte publicada, lacunas e o que falta."""
    sources = [entry for entry in inventory.get("sources") or [] if isinstance(entry, dict)]
    published = [entry for entry in sources if entry.get("status") == "published"]
    missing = [entry for entry in sources if entry.get("status") != "published"]
    lines = [f"Relatórios do Mercado Livre neste perfil: {len(published)} de {len(sources)} publicados."]
    lines.extend(f"- {describe_source(entry)}" for entry in published)
    gaps = [f"{entry.get('label')} sem {_span_text(span)}" for entry in published for span in entry.get("gaps") or []]
    if gaps:
        lines.append("Lacunas entre os períodos publicados: " + "; ".join(gaps) + ".")
    if missing:
        lines.append("Ainda não publicados: " + "; ".join(
            f"{entry.get('label')} (exporte em {entry.get('where_to_export')})" for entry in missing) + ".")
    if not published:
        lines.append("Sem relatório publicado, as leituras ficam indisponíveis, nunca zero.")
    others = [item for item in inventory.get("other_imports") or [] if isinstance(item, dict)]
    if others:
        lines.append("Outras importações neste perfil: " + ", ".join(
            f"{item.get('dataset_type')} ({_int(item.get('batches'))} "
            f"{'lote' if _int(item.get('batches')) == 1 else 'lotes'})" for item in others) + ".")
    lines.append("Um relatório novo, de qualquer período, entra nesta lista na próxima pergunta.")
    return lines
