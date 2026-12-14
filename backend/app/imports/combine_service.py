"""Safe, temporary DuckDB joins for two user-confirmed exports."""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime
from typing import Any

import duckdb

from backend.app.imports.service import (
    ImportFileError,
    ParsedFile,
    _infer_column_type,
    _is_identifier,
    _is_sensitive_column,
    _json_safe,
)
from backend.app.pipeline.mapping import ValueNormalizer

CARDINALITIES = {"one_to_one", "many_to_one", "one_to_many"}
NUMBER_FORMATS = {"pt-BR", "en-US"}
PREVIEW_LIMIT = 20
DATA_TYPE_MAP = {
    "date": "DATE",
    "decimal": "DECIMAL(38, 10)",
    "integer": "BIGINT",
    "text": "VARCHAR",
    "unknown": "VARCHAR",
}


def _column_profile(parsed: ParsedFile, header: str) -> dict[str, Any]:
    return _infer_column_type(header, [row.get(header) for row in parsed.rows])


def _normalize_key(value: Any) -> str | None:
    if value is None:
        return None
    normalized = value.isoformat() if isinstance(value, (date, datetime)) else str(value)
    normalized = normalized.strip()
    return normalized or None


def _normalize_cell(
    value: Any,
    data_type: str,
    number_format: str,
    *,
    file_name: str,
    header: str,
    row_number: int,
) -> Any:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if data_type == "integer":
        parsed = ValueNormalizer.parse_decimal(value, number_format)
        if parsed is None or parsed != parsed.to_integral_value():
            raise ImportFileError(
                f"{file_name}, linha {row_number}, coluna '{header}': "
                "o valor não corresponde ao tipo inteiro inferido."
            )
        try:
            integer_value = int(parsed)
        except (OverflowError, ValueError) as error:
            raise ImportFileError(
                f"{file_name}, linha {row_number}, coluna '{header}': inteiro fora do limite."
            ) from error
        if not -(2**63) <= integer_value <= 2**63 - 1:
            raise ImportFileError(
                f"{file_name}, linha {row_number}, coluna '{header}': inteiro fora do limite BIGINT."
            )
        return integer_value
    if data_type == "decimal":
        parsed = ValueNormalizer.parse_decimal(value, number_format)
        if parsed is None:
            raise ImportFileError(
                f"{file_name}, linha {row_number}, coluna '{header}': "
                "o valor não corresponde ao tipo decimal inferido."
            )
        integer_digits = max(parsed.adjusted() + 1, 0) if parsed else 0
        scale = max(-parsed.as_tuple().exponent, 0)
        if integer_digits > 28 or scale > 10:
            raise ImportFileError(
                f"{file_name}, linha {row_number}, coluna '{header}': "
                "o valor excede a precisão DECIMAL(38, 10) do staging."
            )
        return parsed
    if data_type == "date":
        parsed_date = ValueNormalizer.parse_date(value)
        if parsed_date is None:
            raise ImportFileError(
                f"{file_name}, linha {row_number}, coluna '{header}': "
                "o valor não corresponde ao tipo data inferido."
            )
        return parsed_date
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return str(value)


def _duplicate_counts(parsed: ParsedFile, key_header: str) -> tuple[int, int, int]:
    counts = Counter(
        key for row in parsed.rows if (key := _normalize_key(row.get(key_header))) is not None
    )
    duplicate_keys = sum(count > 1 for count in counts.values())
    duplicate_rows = sum(count - 1 for count in counts.values() if count > 1)
    return len(counts), duplicate_keys, duplicate_rows


def _validate_source_key(parsed: ParsedFile, key_header: str, side: str) -> dict[str, Any]:
    if key_header not in parsed.headers:
        raise ImportFileError(f"A coluna-chave '{key_header}' não existe na base {side}.")
    if not _is_identifier(key_header):
        raise ImportFileError(
            f"A chave da base {side} precisa ser um identificador estável "
            "(por exemplo, ID de pedido, anúncio ou SKU); título/nome não é aceito."
        )
    if _is_sensitive_column(key_header):
        raise ImportFileError(f"A coluna-chave da base {side} contém dados pessoais e não pode ser usada.")
    profile = _column_profile(parsed, key_header)
    if profile["inferred_type"] != "text":
        raise ImportFileError(
            f"A chave da base {side} foi inferida como {profile['inferred_type']}; "
            "converta os dois identificadores para texto no Excel e confira zeros à esquerda."
        )
    return profile


def _stage_source(
    connection: duckdb.DuckDBPyConnection,
    table_name: str,
    parsed: ParsedFile,
    key_header: str,
    number_format: str,
    key_profile: dict[str, Any],
) -> list[dict[str, Any]]:
    profiles = {
        header: key_profile if header == key_header else _column_profile(parsed, header)
        for header in parsed.headers
    }
    definitions = ["_source_row BIGINT NOT NULL", "_join_key VARCHAR"]
    for index, header in enumerate(parsed.headers):
        data_type = str(profiles[header]["inferred_type"])
        sql_type = DATA_TYPE_MAP.get(data_type, "VARCHAR")
        definitions.append(f"column_{index:03d} {sql_type}")
    connection.execute(f"CREATE TABLE {table_name} ({', '.join(definitions)})")

    placeholders = ", ".join("?" for _ in range(len(parsed.headers) + 2))
    insert_sql = f"INSERT INTO {table_name} VALUES ({placeholders})"
    values: list[tuple[Any, ...]] = []
    for row_number, row in enumerate(parsed.rows, start=2):
        cells = tuple(
            _normalize_cell(
                row.get(header),
                str(profiles[header]["inferred_type"]),
                number_format,
                file_name=parsed.file_name,
                header=header,
                row_number=row_number,
            )
            for header in parsed.headers
        )
        values.append((row_number, _normalize_key(row.get(key_header)), *cells))
    if values:
        connection.executemany(insert_sql, values)

    return [
        {
            "name": f"{table_name.removeprefix('staging_')}__{header}",
            "source": table_name.removeprefix("staging_"),
            "original_name": header,
            "data_type": str(profiles[header]["inferred_type"]),
            "redacted": _is_sensitive_column(header),
            "column_alias": f"column_{index:03d}",
        }
        for index, header in enumerate(parsed.headers)
    ]


def combine_preview(
    left: ParsedFile,
    right: ParsedFile,
    *,
    left_key: str,
    right_key: str,
    cardinality: str,
    left_number_format: str,
    right_number_format: str,
    same_source_confirmed: bool,
    relationship_confirmed: bool,
) -> dict[str, Any]:
    """Build and inspect a bounded full-outer join without persisting either file."""
    if not same_source_confirmed:
        raise ImportFileError("Confirme que as duas bases pertencem à mesma origem/perfil operacional.")
    if not relationship_confirmed:
        raise ImportFileError("Confirme que as colunas escolhidas identificam a mesma entidade.")
    if cardinality not in CARDINALITIES:
        raise ImportFileError("Escolha uma cardinalidade 1:1, N:1 ou 1:N; relações N:N não são aceitas.")
    if left_number_format not in NUMBER_FORMATS or right_number_format not in NUMBER_FORMATS:
        raise ImportFileError("Selecione pt-BR ou en-US para o formato numérico de cada base.")

    left_key_profile = _validate_source_key(left, left_key, "A")
    right_key_profile = _validate_source_key(right, right_key, "B")
    left_distinct, left_duplicate_keys, left_duplicate_rows = _duplicate_counts(left, left_key)
    right_distinct, right_duplicate_keys, right_duplicate_rows = _duplicate_counts(right, right_key)

    if cardinality == "one_to_one" and (left_duplicate_keys or right_duplicate_keys):
        raise ImportFileError("A relação 1:1 não confere: há chaves duplicadas em uma ou nas duas bases.")
    if cardinality == "many_to_one" and right_duplicate_keys:
        raise ImportFileError("A relação N:1 exige chave única na base B; use outra chave ou corrija duplicidades.")
    if cardinality == "one_to_many" and left_duplicate_keys:
        raise ImportFileError("A relação 1:N exige chave única na base A; use outra chave ou corrija duplicidades.")

    connection = duckdb.connect(":memory:")
    try:
        left_columns = _stage_source(
            connection, "staging_left", left, left_key, left_number_format, left_key_profile
        )
        right_columns = _stage_source(
            connection, "staging_right", right, right_key, right_number_format, right_key_profile
        )
        join_from = """
            FROM staging_left AS l
            FULL OUTER JOIN staging_right AS r
              ON l._join_key = r._join_key
        """
        output_count = connection.execute(f"SELECT COUNT(*) {join_from}").fetchone()[0]
        matched_rows = connection.execute(
            """
            SELECT COUNT(*)
            FROM staging_left AS l
            INNER JOIN staging_right AS r ON l._join_key = r._join_key
            WHERE l._join_key IS NOT NULL
            """
        ).fetchone()[0]
        unmatched_left_rows = connection.execute(
            """
            SELECT COUNT(*) FROM staging_left AS l
            WHERE l._join_key IS NULL OR NOT EXISTS (
                SELECT 1 FROM staging_right AS r WHERE r._join_key = l._join_key
            )
            """
        ).fetchone()[0]
        unmatched_right_rows = connection.execute(
            """
            SELECT COUNT(*) FROM staging_right AS r
            WHERE r._join_key IS NULL OR NOT EXISTS (
                SELECT 1 FROM staging_left AS l WHERE l._join_key = r._join_key
            )
            """
        ).fetchone()[0]
        null_left_keys = connection.execute(
            "SELECT COUNT(*) FROM staging_left WHERE _join_key IS NULL"
        ).fetchone()[0]
        null_right_keys = connection.execute(
            "SELECT COUNT(*) FROM staging_right WHERE _join_key IS NULL"
        ).fetchone()[0]

        output_columns = [
            {"name": "join_key", "source": "derived", "data_type": "text", "redacted": False}
        ]
        select_parts = ["COALESCE(l._join_key, r._join_key) AS join_key"]
        result_index = 0
        for side_alias, columns in (("l", left_columns), ("r", right_columns)):
            for column in columns:
                output_columns.append({key: value for key, value in column.items() if key != "column_alias"})
                select_parts.append(
                    f"{side_alias}.{column['column_alias']} AS result_{result_index:03d}"
                )
                result_index += 1
        preview_rows = connection.execute(
            f"""
            SELECT {', '.join(select_parts)}
            {join_from}
            ORDER BY COALESCE(l._join_key, r._join_key) NULLS LAST,
                     l._source_row NULLS LAST, r._source_row NULLS LAST
            LIMIT {PREVIEW_LIMIT}
            """
        ).fetchall()
        names = [column["name"] for column in output_columns]
        rows = []
        for row in preview_rows:
            cells = {}
            # strict=False de propósito: linha de prévia mais curta que o cabeçalho é truncada,
            # não é erro — a validação por linha acontece no commit.
            for name, value, column in zip(names, row, output_columns, strict=False):
                cells[name] = "[redigido]" if column["redacted"] else _json_safe(value)
            rows.append(cells)
    finally:
        connection.close()

    duplicated_side = {
        "one_to_one": None,
        "many_to_one": "right_dimension",
        "one_to_many": "left_dimension",
    }[cardinality]
    warnings = [
        "Junção FULL OUTER por chave exata após remover espaços externos; comparação diferencia maiúsculas/minúsculas.",
        "Linhas sem chave e sem correspondência foram preservadas e contabilizadas.",
        "A prévia não persiste dados e não calcula métricas de negócio.",
    ]
    if duplicated_side:
        warnings.append(
            "Atributos da base do lado 1 podem se repetir no grão do lado N; "
            "não some esses valores sem uma regra de agregação compatível."
        )
    if null_left_keys or null_right_keys:
        warnings.append("Existem chaves ausentes; essas linhas não foram relacionadas entre si.")
    if any(column["redacted"] for column in output_columns):
        warnings.append("Colunas potencialmente pessoais foram redigidas na amostra de saída.")

    reconciliation_passed = output_count == matched_rows + unmatched_left_rows + unmatched_right_rows
    return {
        "status": "prepared_preview",
        "publishable": False,
        "persistence_status": "preview_only",
        "query_engine": "DuckDB",
        "dataframe": {
            "row_count": output_count,
            "preview_limit": PREVIEW_LIMIT,
            "columns": output_columns,
            "preview_rows": rows,
        },
        "relationship": {
            "left_key": left_key,
            "right_key": right_key,
            "cardinality": cardinality,
            "grain": {
                "one_to_one": "uma linha por chave correspondente; não correspondências mantidas",
                "many_to_one": "grão da base A; atributos da base B podem se repetir",
                "one_to_many": "grão da base B; atributos da base A podem se repetir",
            }[cardinality],
            "duplicate_key_counts": {
                "left": {"keys": left_duplicate_keys, "extra_rows": left_duplicate_rows},
                "right": {"keys": right_duplicate_keys, "extra_rows": right_duplicate_rows},
            },
            "distinct_non_null_keys": {"left": left_distinct, "right": right_distinct},
            "repeated_side": duplicated_side,
        },
        "reconciliation": {
            "left_rows": len(left.rows),
            "right_rows": len(right.rows),
            "matched_rows": matched_rows,
            "unmatched_left_rows": unmatched_left_rows,
            "unmatched_right_rows": unmatched_right_rows,
            "null_left_keys": null_left_keys,
            "null_right_keys": null_right_keys,
            "output_rows": output_count,
            "passed": reconciliation_passed,
        },
        "lineage": {
            "source_system": "user_declared_same_source",
            "join_method": "exact_key_after_trim",
            "sources": [
                {
                    "side": "left",
                    "file_name": left.file_name,
                    "file_hash": left.file_hash,
                    "sheet_or_table": left.selected_table or left.selected_sheet,
                    "row_count": len(left.rows),
                    "key_column": left_key,
                    "number_format": left_number_format,
                },
                {
                    "side": "right",
                    "file_name": right.file_name,
                    "file_hash": right.file_hash,
                    "sheet_or_table": right.selected_table or right.selected_sheet,
                    "row_count": len(right.rows),
                    "key_column": right_key,
                    "number_format": right_number_format,
                },
            ],
        },
        "warnings": warnings,
    }
