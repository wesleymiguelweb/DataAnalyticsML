"""Exact-SKU order and effective-dated cost analysis for offline testing."""

from __future__ import annotations

import re
from bisect import bisect_right
from datetime import date
from decimal import Decimal
from typing import Any

import duckdb

from backend.app.imports.service import ImportFileError, ParsedFile, validate_order_items
from backend.app.pipeline.mapping import ValueNormalizer

_COST_FIELDS = {"sku", "cogs", "valid_from", "product_name", "currency_code"}
_REQUIRED_COST_FIELDS = {"sku", "cogs", "valid_from"}


def _validate_mapping(
    mapping: dict[str, str],
    allowed_fields: set[str],
    required_fields: set[str],
    parsed: ParsedFile,
    description: str,
) -> None:
    unknown = set(mapping) - allowed_fields
    if unknown:
        raise ImportFileError(
            f"Campos não suportados no mapeamento de {description}: {', '.join(sorted(unknown))}."
        )
    missing = required_fields - set(mapping)
    if missing:
        raise ImportFileError(
            f"Mapeie os campos obrigatórios de {description}: {', '.join(sorted(missing))}."
        )
    if len(set(mapping.values())) != len(mapping):
        raise ImportFileError(f"Uma coluna de {description} não pode representar vários campos.")
    missing_columns = set(mapping.values()) - set(parsed.headers)
    if missing_columns:
        raise ImportFileError(
            f"Colunas inexistentes em {description}: {', '.join(sorted(missing_columns))}."
        )


def _cost_history(
    parsed: ParsedFile,
    mapping: dict[str, str],
    number_format: str,
) -> tuple[dict[str, list[tuple[date, Decimal]]], list[dict[str, Any]]]:
    history: dict[str, list[tuple[date, Decimal]]] = {}
    seen: set[tuple[str, date]] = set()
    errors: list[dict[str, Any]] = []

    for row_number, row in enumerate(parsed.rows, start=2):
        sku = str(row.get(mapping["sku"]) or "").strip()
        cost_date = ValueNormalizer.parse_date(row.get(mapping["valid_from"]))
        cogs = ValueNormalizer.parse_decimal(row.get(mapping["cogs"]), number_format)
        if not sku:
            errors.append({"row_number": row_number, "field": "sku", "message": "SKU ausente."})
            continue
        if cost_date is None:
            errors.append({
                "row_number": row_number,
                "field": "valid_from",
                "message": "Data de vigência inválida ou ausente.",
            })
            continue
        if cogs is None or cogs < 0:
            errors.append({
                "row_number": row_number,
                "field": "cogs",
                "message": "COGS deve ser um valor numérico maior ou igual a zero.",
            })
            continue
        key = (sku, cost_date)
        if key in seen:
            errors.append({
                "row_number": row_number,
                "field": "valid_from",
                "message": "Há mais de um COGS para o mesmo SKU na mesma data de vigência.",
            })
            continue
        seen.add(key)
        history.setdefault(sku, []).append((cost_date, cogs))

    for values in history.values():
        values.sort(key=lambda entry: entry[0])
    return history, errors


def _currency_errors(
    parsed: ParsedFile,
    mapping: dict[str, str],
    currency_code: str,
    dataset_label: str,
) -> list[dict[str, Any]]:
    source_column = mapping.get("currency_code")
    if not source_column:
        return []
    errors = []
    for row_number, row in enumerate(parsed.rows, start=2):
        value = str(row.get(source_column) or "").strip().upper()
        if value != currency_code:
            errors.append({
                "row_number": row_number,
                "field": "currency_code",
                "message": (
                    f"Moeda de {dataset_label} '{value or 'ausente'}' difere da moeda declarada "
                    f"{currency_code}."
                ),
            })
    return errors


def analyze_sku_cost_coverage(
    sales_file: ParsedFile,
    costs_file: ParsedFile,
    sales_mapping: dict[str, str],
    costs_mapping: dict[str, str],
    *,
    sales_number_format: str = "pt-BR",
    costs_number_format: str = "pt-BR",
    currency_code: str = "BRL",
) -> dict[str, Any]:
    """Join order items to the latest cost valid on each sale date, without persisting."""
    if sales_number_format not in {"pt-BR", "en-US"}:
        raise ImportFileError("Escolha um formato numérico suportado para as vendas.")
    if costs_number_format not in {"pt-BR", "en-US"}:
        raise ImportFileError("Escolha um formato numérico suportado para os custos.")
    if not re.fullmatch(r"[A-Z]{3}", currency_code):
        raise ImportFileError("Informe uma moeda ISO de três letras, por exemplo BRL.")
    if not sales_mapping.get("sku"):
        raise ImportFileError("Mapeie SKU nos itens de pedidos para relacionar os custos.")

    _validate_mapping(
        costs_mapping,
        _COST_FIELDS,
        _REQUIRED_COST_FIELDS,
        costs_file,
        "custos",
    )
    currency_errors = [
        *_currency_errors(sales_file, sales_mapping, currency_code, "vendas"),
        *_currency_errors(costs_file, costs_mapping, currency_code, "custos"),
    ]
    history, cost_errors = _cost_history(costs_file, costs_mapping, costs_number_format)
    history_dates = {
        sku: [effective_date for effective_date, _ in timeline]
        for sku, timeline in history.items()
    }
    if cost_errors or currency_errors:
        errors = [*cost_errors, *currency_errors]
        return {
            "status": "invalid",
            "publishable": False,
            "persistence_status": "preview_only",
            "row_count": len(costs_file.rows),
            "invalid_rows": len(errors),
            "errors": errors[:200],
            "errors_truncated": len(errors) > 200,
            "lineage": {
                "sales_file_name": sales_file.file_name,
                "sales_file_hash": sales_file.file_hash,
                "costs_file_name": costs_file.file_name,
                "costs_file_hash": costs_file.file_hash,
            },
            "warnings": ["Nenhum resultado foi calculado porque o histórico de custos é inválido."],
        }

    sales = validate_order_items(
        sales_file,
        sales_mapping,
        sales_number_format,
        currency_code,
        include_records=True,
    )
    if sales["status"] != "validated":
        return {
            **sales,
            "status": "invalid",
            "publishable": False,
            "persistence_status": "preview_only",
            "warnings": sales.get("warnings", []),
            "lineage": {
                "sales": sales.get("lineage", {}),
                "costs": {
                    "file_name": costs_file.file_name,
                    "file_hash": costs_file.file_hash,
                    "sheet_or_table": costs_file.selected_table or costs_file.selected_sheet,
                },
            },
        }

    staged_rows: list[tuple[Any, ...]] = []
    matched_rows = 0
    unmatched_sku_rows = 0
    cost_not_yet_valid_rows = 0
    for order in sales["records"]:
        sku = str(order["sku"] or "").strip() or None
        if sku is None:
            unmatched_sku_rows += 1
            cogs_unit = None
            cogs_amount = None
            after_cogs = None
            cost_status = "missing_sku"
        else:
            timeline = history.get(sku, [])
            order_date = date.fromisoformat(order["order_date"])
            valid_dates = history_dates.get(sku, [])
            cost_index = bisect_right(valid_dates, order_date) - 1
            if cost_index < 0:
                cost_not_yet_valid_rows += 1
                cogs_unit = None
                cogs_amount = None
                after_cogs = None
                cost_status = "no_effective_cost"
            else:
                cogs_unit = timeline[cost_index][1]
                quantity = Decimal(order["quantity"])
                line_amount = Decimal(order["line_amount"])
                cogs_amount = cogs_unit * quantity
                after_cogs = line_amount - cogs_amount
                matched_rows += 1
                cost_status = "matched"
        staged_rows.append((
            sku,
            order["order_id"],
            order["order_date"],
            Decimal(order["quantity"]),
            Decimal(order["line_amount"]),
            order["order_status"] or "not_provided",
            cogs_unit,
            cogs_amount,
            after_cogs,
            cost_status,
        ))

    connection = duckdb.connect(":memory:")
    try:
        connection.execute("""
            CREATE TABLE sku_order_costs (
                sku VARCHAR,
                order_id VARCHAR NOT NULL,
                order_date DATE NOT NULL,
                quantity DECIMAL(38, 10) NOT NULL,
                line_amount DECIMAL(38, 10) NOT NULL,
                order_status VARCHAR NOT NULL,
                cogs_unit DECIMAL(38, 10),
                cogs_amount DECIMAL(38, 10),
                line_amount_after_cogs DECIMAL(38, 10),
                cost_status VARCHAR NOT NULL
            )
        """)
        connection.executemany(
            "INSERT INTO sku_order_costs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            staged_rows,
        )
        totals = connection.execute("""
            SELECT COUNT(*),
                   COUNT(DISTINCT order_id),
                   SUM(quantity),
                   SUM(line_amount),
                   COUNT(*) FILTER (WHERE cost_status = 'matched'),
                   SUM(cogs_amount),
                   SUM(line_amount_after_cogs),
                   COUNT(DISTINCT sku) FILTER (WHERE sku IS NOT NULL)
            FROM sku_order_costs
        """).fetchone()
        sku_rows = connection.execute("""
            SELECT sku,
                   COUNT(*) AS line_count,
                   COUNT(DISTINCT order_id) AS order_count,
                   SUM(quantity) AS quantity,
                   SUM(line_amount) AS gross_line_amount,
                   COUNT(*) FILTER (WHERE cost_status = 'matched') AS costed_line_count,
                   SUM(cogs_amount) AS cogs_amount,
                   SUM(line_amount_after_cogs) AS line_amount_after_cogs
            FROM sku_order_costs
            GROUP BY sku
            ORDER BY gross_line_amount DESC NULLS LAST, sku
            LIMIT 100
        """).fetchall()
        status_rows = connection.execute("""
            SELECT order_status,
                   COUNT(*) AS line_count,
                   COUNT(DISTINCT order_id) AS order_count,
                   SUM(line_amount) AS gross_line_amount
            FROM sku_order_costs
            GROUP BY order_status
            ORDER BY order_status
        """).fetchall()
    finally:
        connection.close()

    (
        line_count,
        order_count,
        quantity,
        gross_line_amount,
        costed_line_count,
        cogs_amount,
        line_amount_after_cogs,
        sku_count,
    ) = totals
    missing_cost_rows = len(staged_rows) - matched_rows - unmatched_sku_rows
    warnings = [
        "O cruzamento usa SKU exato, com espaços externos removidos e diferencia maiúsculas de minúsculas.",
        "Todos os status do arquivo de vendas foram mantidos; cancelamentos, devoluções e reembolsos não foram filtrados.",
        "O subtotal após COGS não é margem nem lucro: não inclui tarifas, frete, impostos, devoluções ou Ads.",
        "O COGS aplicado é o último valor com vigência na data do pedido; revise a origem e a cobertura do histórico.",
        "Prévia temporária em DuckDB; os arquivos originais não são alterados e nenhum dado é persistido.",
    ]
    if unmatched_sku_rows:
        warnings.append(f"{unmatched_sku_rows} linhas de venda não têm SKU e ficaram sem custo associado.")
    if missing_cost_rows:
        warnings.append(
            f"{missing_cost_rows} linhas não encontraram custo válido na data do pedido; não foram tratadas como custo zero."
        )

    cost_coverage = (
        "unavailable"
        if matched_rows == 0
        else "complete_actual"
        if matched_rows == len(staged_rows)
        else "partial_actual"
    )
    decision_highlights = [
        {
            "severity": "info" if cost_coverage == "complete_actual" else "attention",
            "title": "Cobertura de COGS",
            "observation": (
                f"COGS com vigência válida em {matched_rows} de {len(staged_rows)} linhas."
            ),
            "decision_support": (
                "A cobertura se refere somente à associação temporal entre SKU, data do pedido e custo importado."
            ),
        },
        {
            "severity": "limitation",
            "title": "Subtotal não representa margem",
            "observation": "O cálculo subtrai apenas COGS das linhas de venda com custo associado.",
            "decision_support": (
                "Não use este subtotal como lucro; tarifas, frete, impostos, devoluções e Ads ainda não foram deduzidos."
            ),
        },
        {
            "severity": "attention",
            "title": "Status de vendas preservados",
            "observation": "A análise mantém todos os status encontrados no arquivo.",
            "decision_support": (
                "Revise cancelamentos, devoluções e reembolsos antes de interpretar os valores como vendas líquidas."
            ),
        },
    ]

    def decimal_text(value: Any) -> str | None:
        return str(value) if value is not None else None

    return {
        "status": "validated",
        "publishable": False,
        "persistence_status": "preview_only",
        "coverage_status": "partial_actual",
        "cost_coverage_status": cost_coverage,
        "currency_code": currency_code,
        "period": sales["period"],
        "metrics": {
            "line_count": line_count,
            "order_count": order_count,
            "sku_count": sku_count,
            "quantity": decimal_text(quantity),
            "gross_line_amount": decimal_text(gross_line_amount),
            "costed_line_count": costed_line_count,
            "unmatched_sku_rows": unmatched_sku_rows,
            "missing_effective_cost_rows": missing_cost_rows,
            "cogs_amount_on_costed_lines": decimal_text(cogs_amount),
            "line_amount_after_cogs_on_costed_lines": decimal_text(line_amount_after_cogs),
        },
        "top_skus": [
            {
                "sku": row[0],
                "line_count": row[1],
                "order_count": row[2],
                "quantity": decimal_text(row[3]),
                "gross_line_amount": decimal_text(row[4]),
                "costed_line_count": row[5],
                "cogs_amount": decimal_text(row[6]),
                "line_amount_after_cogs": decimal_text(row[7]),
            }
            for row in sku_rows
        ],
        "status_breakdown": [
            {
                "order_status": row[0],
                "line_count": row[1],
                "order_count": row[2],
                "gross_line_amount": decimal_text(row[3]),
            }
            for row in status_rows
        ],
        "decision_highlights": decision_highlights,
        "lineage": {
            "sales_file_name": sales_file.file_name,
            "sales_file_hash": sales_file.file_hash,
            "sales_sheet_or_table": sales_file.selected_table or sales_file.selected_sheet,
            "sales_mapping": sales_mapping,
            "sales_rows": sales["row_count"],
            "costs_file_name": costs_file.file_name,
            "costs_file_hash": costs_file.file_hash,
            "costs_sheet_or_table": costs_file.selected_table or costs_file.selected_sheet,
            "costs_mapping": costs_mapping,
            "costs_rows": len(costs_file.rows),
            "cost_selection": "latest_valid_from_on_or_before_order_date",
            "join_key": "exact_sku",
            "sql_engine": "DuckDB",
        },
        "warnings": warnings,
    }
