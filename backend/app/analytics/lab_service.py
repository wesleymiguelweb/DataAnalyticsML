"""Serviço do Laboratório: monta o banco de análise por versão dos dados e executa consulta, perfil e exportação.

O banco em memória é reconstruído só quando o conteúdo publicado muda (``LocalStore.data_version``): importar um
arquivo ou reverter um lote troca a versão e a próxima consulta enxerga o dado novo. O recorte global de período da tela
não vale aqui; o filtro de data é escrito na consulta.
"""

from __future__ import annotations

import csv
import io
import threading
from collections import OrderedDict
from datetime import UTC, datetime
from typing import Any

from backend.app.analytics import lab_profile, lab_queries, lab_sql, lab_tables
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import reset_period, set_period

MAX_CACHED = 4
PROFILE_ROWS = 50_000
EXPORT_ROWS = lab_sql.MAX_FETCH
_cache: OrderedDict[tuple[str, str], lab_sql.LabDatabase] = OrderedDict()
_lock = threading.Lock()


def clear_cache() -> None:
    with _lock:
        _cache.clear()


def database(store: LocalStore, workspace_id: str, profile_id: str) -> lab_sql.LabDatabase:
    """Banco de análise da versão atual dos dados do perfil (reaproveitado enquanto nada novo for publicado)."""
    version = store.data_version(workspace_id, profile_id)
    key = (workspace_id, profile_id)
    with _lock:
        cached = _cache.get(key)
        if cached is not None and cached.data_version == version:
            _cache.move_to_end(key)
            return cached
        token = set_period(None)
        try:
            tables = lab_tables.load_rows(store, workspace_id, profile_id)
        finally:
            reset_period(token)
        built = lab_sql.LabDatabase(tables, data_version=version)
        _cache[key] = built
        _cache.move_to_end(key)
        while len(_cache) > MAX_CACHED:
            _cache.popitem(last=False)
        return built


def catalog(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    body = database(store, workspace_id, profile_id).catalog()
    body["templates"] = list(lab_queries.TEMPLATES)
    body["limits"] = {"default_rows": lab_sql.DEFAULT_LIMIT, "max_rows": lab_sql.MAX_FETCH,
                      "max_chars": lab_sql.MAX_SQL_CHARS, "timeout_seconds": lab_sql.TIMEOUT_SECONDS,
                      "profile_rows": PROFILE_ROWS}
    return body


def _persist(store: LocalStore, kind: str, workspace_id: str, profile_id: str, fingerprint: str, payload: dict[str, Any]) -> str:
    run_id = f"lab_{kind}_{fingerprint}"
    store.save_analysis_run(run_id, {**payload, "analysis_type": f"lab_{'sql' if kind == 'query' else kind}",
                                     "template_id": "", "query_fingerprint": fingerprint, "workspace_id": workspace_id,
                                     "profile_id": profile_id, "lab_version": lab_sql.LAB_VERSION, "exploratory": True})
    return run_id


def run_query(store: LocalStore, workspace_id: str, profile_id: str, sql: str, limit: int) -> dict[str, Any]:
    db = database(store, workspace_id, profile_id)
    result = db.query(sql, limit=limit)
    result["run_id"] = _persist(store, "query", workspace_id, profile_id, result["fingerprint"], {
        "sql": lab_sql.normalize(sql), "row_count": result["row_count"], "total_rows": result["total_rows"],
        "truncated": result["truncated"], "cells_truncated": result["cells_truncated"],
        "data_version": result["data_version"], "calculated_at": result["calculated_at"]})
    return result


def run_profile(store: LocalStore, workspace_id: str, profile_id: str, sql: str) -> dict[str, Any]:
    db = database(store, workspace_id, profile_id)
    fetched = db.fetch_all(sql, limit=PROFILE_ROWS)
    result = lab_profile.profile(fetched["columns"], fetched["rows"], truncated=fetched["truncated"])
    result.update({"fingerprint": fetched["fingerprint"], "data_version": db.data_version, "sql": fetched["sql"]})
    result["calculated_at"] = datetime.now(UTC).isoformat()
    result["run_id"] = _persist(store, "profile", workspace_id, profile_id, fetched["fingerprint"], {
        "sql": fetched["sql"], "row_count": result["rows"], "truncated": fetched["truncated"],
        "data_version": db.data_version, "calculated_at": result["calculated_at"]})
    return result


def _safe(value: Any) -> Any:
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value


def _cell(value: Any, kind: str) -> Any:
    if value is None:
        return ""
    if kind == "number":
        return str(value).replace(".", ",")
    if isinstance(value, bool):
        return "sim" if value else "não"
    return _safe(str(value) if not isinstance(value, str) else value)


def export_csv(store: LocalStore, workspace_id: str, profile_id: str, sql: str) -> tuple[bytes, str]:
    """CSV pt-BR (; e vírgula decimal) com manifesto no topo e proteção contra fórmula. Devolve (conteúdo, impressão digital)."""
    db = database(store, workspace_id, profile_id)
    fetched = db.fetch_all(sql, limit=EXPORT_ROWS)
    catalog_data = db.catalog()
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(["# Laboratório SQL (consulta exploratória sobre as bases publicadas)"])
    writer.writerow([_safe("# Consulta: " + " ".join(fetched["sql"].split()))])
    writer.writerow([f"# Dados até: {catalog_data['data_as_of'] or 'sem dados'} | versão dos dados {db.data_version}"])
    writer.writerow([f"# Impressão digital: {fetched['fingerprint']} | {lab_sql.LAB_VERSION} | moeda BRL"])
    if fetched["truncated"]:
        writer.writerow([f"# Aviso: exportadas só as primeiras {EXPORT_ROWS} linhas."])
    if fetched["cells_truncated"]:
        writer.writerow([f"# Aviso: {fetched['cells_truncated']} célula(s) de texto longo cortada(s) em {lab_sql.MAX_CELL_CHARS} caracteres (…)."])
    writer.writerow([c["name"] for c in fetched["columns"]])
    kinds = [c["kind"] for c in fetched["columns"]]
    for row in fetched["rows"]:
        writer.writerow([_cell(value, kind) for value, kind in zip(row, kinds, strict=True)])
    return ("﻿" + out.getvalue()).encode("utf-8"), fetched["fingerprint"]
