"""Motor SQL do Laboratório: uma consulta SELECT por vez, só sobre as tabelas de análise (ADR 0013).

Camadas, da mais fina à mais grossa:

1. texto: não vazio, tamanho limitado, uma instrução só (o DuckDB separa as instruções, então ``;`` dentro de um
   texto entre aspas não atrapalha);
2. árvore sintática (``json_serialize_sql`` do próprio DuckDB, que só serializa SELECT): toda tabela citada precisa
   ser tabela de análise ou CTE da consulta; funções de arquivo, de sistema e ``query*`` são recusadas;
3. banco: em memória, só com as cópias de análise, sem acesso a arquivo, sem extensão e com a configuração travada;
4. limites: linhas devolvidas, memória e tempo (consulta que passa do limite é interrompida).
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import threading
from collections.abc import Mapping
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import duckdb

from backend.app.analytics import lab_tables

MAX_SQL_CHARS = 20_000
DEFAULT_LIMIT = 1_000
MAX_FETCH = 50_000
MAX_CELL_CHARS = 2_000  # texto maior que isso é cortado (…): uma célula não pode transformar a resposta em centenas de MB
TIMEOUT_SECONDS = 10.0
LAB_VERSION = "lab/v2"  # v2: dimensões conformadas (dim_data, dim_anuncio, dim_campanha) e papel de agregação por coluna
_SAFE_INTEGER = 2**53

BLOCKED_FUNCTION = re.compile(
    r"^(read_|write_|glob$|query$|query_table$|sniff_|parquet_|pragma_|duckdb_|current_setting$|getenv$|load_|install_|"
    r"python_|iceberg|delta_|excel|st_read|checkpoint|force_|export_|import_|which_secret)", re.IGNORECASE,
)
ALLOWED_TABLE_FUNCTIONS = {"range", "generate_series", "unnest", "generate_subscripts"}
LOCAL_SCHEMAS = {"", "main"}
LOCAL_CATALOGS = {"", "memory"}


class LabSqlError(ValueError):
    """Consulta recusada ou com erro; a mensagem é para o usuário."""


def _walk(node: Any, found: dict[str, Any], ctes: set[str]) -> None:
    if isinstance(node, dict):
        cte_map = node.get("cte_map")
        if isinstance(cte_map, dict):
            for entry in cte_map.get("map", []):
                ctes.add(str(entry.get("key", "")).lower())
        kind = node.get("type")
        if kind == "SHOW_REF" and node.get("query") is None:
            found["show"] = True  # SHOW TABLES e afins: lista de objetos do banco, não é consulta às tabelas de análise
        if kind == "BASE_TABLE":
            found["tables"].append((str(node.get("catalog_name", "")), str(node.get("schema_name", "")),
                                    str(node.get("table_name", ""))))
        elif kind == "TABLE_FUNCTION":
            function = node.get("function") or {}
            found["table_functions"].append(str(function.get("function_name", "")))
        name = node.get("function_name")
        if isinstance(name, str):
            found["functions"].append(name)
        for value in node.values():
            _walk(value, found, ctes)
    elif isinstance(node, list):
        for item in node:
            _walk(item, found, ctes)


def _clean(message: str) -> str:
    lines = [line for line in message.splitlines() if line.strip() and not line.lstrip().startswith(("LINE ", "^"))]
    return " ".join(lines[:3])[:400]


def _cap(value: Any) -> tuple[Any, int]:
    """Corta texto acima de MAX_CELL_CHARS (inclusive dentro de listas e estruturas); devolve o valor e quantas células cortou."""
    if isinstance(value, str):
        if len(value) > MAX_CELL_CHARS:
            return value[:MAX_CELL_CHARS] + "…", 1
        return value, 0
    if isinstance(value, (list, tuple)):
        parts = [_cap(item) for item in value]
        return type(value)(part for part, _ in parts), sum(count for _, count in parts)
    if isinstance(value, dict):
        parts = {key: _cap(item) for key, item in value.items()}
        return {key: part for key, (part, _) in parts.items()}, sum(count for _, count in parts.values())
    return value, 0


def _json_value(value: Any) -> Any:
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        return value if abs(value) < _SAFE_INTEGER else str(value)
    if isinstance(value, float):
        return None if math.isnan(value) or math.isinf(value) else value
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        return value.replace(microsecond=0).isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    if isinstance(value, dict):
        return {str(k): _json_value(v) for k, v in value.items()}
    if isinstance(value, bytes):
        return "<binário>"
    return str(value)


def _kind(type_name: str) -> str:
    upper = type_name.upper()
    if upper.startswith(("DECIMAL", "INT", "BIGINT", "SMALLINT", "TINYINT", "HUGEINT", "UBIGINT", "UINTEGER", "USMALLINT",
                         "UTINYINT", "UHUGEINT", "DOUBLE", "FLOAT", "REAL")):
        return "number"
    if upper.startswith(("DATE", "TIMESTAMP")):
        return "date"
    if upper.startswith("BOOL"):
        return "bool"
    return "text"


def normalize(sql: str) -> str:
    text = (sql or "").strip()
    while text.endswith(";"):
        text = text[:-1].rstrip()
    return text


class LabDatabase:
    """Banco de análise em memória, montado uma vez por versão dos dados e compartilhado entre as consultas."""

    def __init__(self, tables: Mapping[str, list[dict[str, Any]]], *, data_version: str) -> None:
        self.data_version = data_version
        self.built_at = datetime.now(UTC).isoformat()
        self._connection = lab_tables.build_connection(tables)
        self._lock = threading.Lock()  # o catálogo e a validação usam cursores; a montagem já terminou

    # ------------------------------------------------------------------ validação
    def check(self, sql: str) -> str:
        text = normalize(sql)
        if not text:
            raise LabSqlError("A consulta está vazia.")
        if len(text) > MAX_SQL_CHARS:
            raise LabSqlError(f"Consulta grande demais (limite de {MAX_SQL_CHARS} caracteres).")
        cursor = self._connection.cursor()
        try:
            try:
                statements = duckdb.extract_statements(text)
            except duckdb.Error as error:
                raise LabSqlError(f"Erro no SQL: {_clean(str(error))}") from error
            if len(statements) != 1:
                raise LabSqlError("Envie uma consulta por vez.")
            try:
                raw = cursor.execute("SELECT json_serialize_sql(?)", [text]).fetchone()[0]
            except duckdb.Error as error:
                raise LabSqlError("Só consultas SELECT são aceitas (sem criar, alterar, apagar nem ler arquivos).") from error
            tree = json.loads(raw)
            if tree.get("error"):
                if "SELECT" in str(tree.get("error_message", "")):
                    raise LabSqlError("Só consultas SELECT são aceitas (sem criar, alterar, apagar nem ler arquivos).")
                raise LabSqlError(f"Erro no SQL: {_clean(str(tree.get('error_message', '')))}")
        finally:
            cursor.close()
        found: dict[str, Any] = {"tables": [], "table_functions": [], "functions": [], "show": False}
        ctes: set[str] = set()
        _walk(tree, found, ctes)
        if found["show"]:
            raise LabSqlError("Só consultas SELECT são aceitas (sem criar, alterar, apagar nem ler arquivos).")
        allowed = set(lab_tables.TABLE_NAMES)
        for catalog, schema, table in found["tables"]:
            if catalog.lower() not in LOCAL_CATALOGS or schema.lower() not in LOCAL_SCHEMAS:
                raise LabSqlError(self._unknown_table(f"{schema}.{table}" if schema else table))
            if table.lower() in ctes and not schema:
                continue
            if table.lower() not in allowed:
                raise LabSqlError(self._unknown_table(table))
        for function in found["table_functions"]:
            if function.lower() not in ALLOWED_TABLE_FUNCTIONS:
                raise LabSqlError(f"A função '{function}' não é permitida.")
        for function in found["functions"]:
            if BLOCKED_FUNCTION.match(function):
                raise LabSqlError(f"A função '{function}' não é permitida.")
        return text

    @staticmethod
    def _unknown_table(name: str) -> str:
        shown = name if name else "(sem nome)"
        return f"A tabela '{shown}' não existe. Tabelas disponíveis: {', '.join(lab_tables.TABLE_NAMES)}."

    # ------------------------------------------------------------------ execução
    def _run(self, text: str, fetch: int, timeout: float) -> tuple[list[dict[str, str]], list[tuple[Any, ...]], bool, int]:
        cursor = self._connection.cursor()
        timer = threading.Timer(timeout, cursor.interrupt)
        timer.start()
        try:
            cursor.execute(text)
            description = cursor.description or []
            columns = [{"name": str(item[0]), "type": str(item[1])} for item in description]
            rows = cursor.fetchmany(fetch + 1)
        except duckdb.InterruptException as error:
            raise LabSqlError(
                f"A consulta passou de {timeout:g} s e foi interrompida. Filtre o período ou agregue antes de juntar tabelas."
            ) from error
        except duckdb.Error as error:
            raise LabSqlError(f"Erro no SQL: {_clean(str(error))}") from error
        finally:
            timer.cancel()
            cursor.close()
        truncated = len(rows) > fetch
        capped = [tuple(_cap(value) for value in row) for row in rows[:fetch]]
        cut = sum(count for row in capped for _, count in row)
        return columns, [tuple(value for value, _ in row) for row in capped], truncated, cut

    def _count(self, text: str, timeout: float) -> int | None:
        cursor = self._connection.cursor()
        timer = threading.Timer(timeout, cursor.interrupt)
        timer.start()
        try:
            return int(cursor.execute(f"SELECT count(*) FROM ({text}) AS _q").fetchone()[0])
        except duckdb.Error:
            return None
        finally:
            timer.cancel()
            cursor.close()

    def fingerprint(self, text: str) -> str:
        key = f"{LAB_VERSION}|{self.data_version}|{text}"
        return hashlib.sha256(key.encode()).hexdigest()[:16]

    def query(self, sql: str, *, limit: int = DEFAULT_LIMIT, timeout: float = TIMEOUT_SECONDS) -> dict[str, Any]:
        text = self.check(sql)
        limit = max(1, min(int(limit), MAX_FETCH))
        columns, rows, truncated, cut = self._run(text, limit, timeout)
        total = self._count(text, timeout) if truncated else len(rows)
        return {
            "columns": [{**column, "kind": _kind(column["type"])} for column in columns],
            "rows": [[_json_value(value) for value in row] for row in rows],
            "row_count": len(rows),
            "total_rows": total,
            "truncated": truncated,
            "cells_truncated": cut,
            "limit": limit,
            "fingerprint": self.fingerprint(text),
            "data_version": self.data_version,
            "calculated_at": datetime.now(UTC).isoformat(),
        }

    def fetch_all(self, sql: str, *, limit: int = MAX_FETCH, timeout: float = TIMEOUT_SECONDS) -> dict[str, Any]:
        """Linhas como saem do banco (Decimal, date…), para perfil e exportação."""
        text = self.check(sql)
        columns, rows, truncated, cut = self._run(text, max(1, min(int(limit), MAX_FETCH)), timeout)
        return {
            "columns": [{**column, "kind": _kind(column["type"])} for column in columns],
            "rows": rows, "truncated": truncated, "cells_truncated": cut, "fingerprint": self.fingerprint(text), "sql": text,
        }

    # ------------------------------------------------------------------ catálogo
    def catalog(self) -> dict[str, Any]:
        tables = []
        latest: list[str] = []
        cursor = self._connection.cursor()
        try:
            for spec in lab_tables.SPECS:
                total = int(cursor.execute(f'SELECT count(*) FROM "{spec.name}"').fetchone()[0])
                first = last = None
                if spec.date_col and total:
                    first, last = cursor.execute(f'SELECT min("{spec.date_col}"), max("{spec.date_col}") FROM "{spec.name}"').fetchone()
                types = {row[0]: row[1] for row in cursor.execute('SELECT column_name, data_type FROM duckdb_columns() WHERE table_name = ?', [spec.name]).fetchall()}
                columns = [
                    {"name": col.name, "type": types.get(col.name, lab_tables.KIND_SQL[col.kind]), "kind": _kind(types.get(col.name, "")),
                     "description": col.desc, "aggregation": lab_tables.aggregation(spec, col)}
                    for col in lab_tables.table_columns(spec)
                ]
                if last is not None and spec.role == "fato":  # o calendário deriva dos fatos: não mexe no "dados até"
                    latest.append(last.isoformat())
                tables.append({
                    "name": spec.name, "label": spec.label, "grain": spec.grain, "source": spec.source, "role": spec.role,
                    "description": spec.description, "rows": total, "date_column": spec.date_col,
                    "date_from": None if first is None else first.isoformat(),
                    "date_to": None if last is None else last.isoformat(), "columns": columns,
                })
        finally:
            cursor.close()
        return {
            "tables": tables, "data_as_of": max(latest) if latest else None, "data_version": self.data_version,
            "built_at": self.built_at, "version": LAB_VERSION,
        }
