"""Bounded file profiling and Product Ads staging for the offline import flow."""

from __future__ import annotations

import csv
import hashlib
import io
import re
import zipfile
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import duckdb
import openpyxl

from backend.app.analytics.metric_math import ratio_of_totals
from backend.app.pipeline.bronze import BronzeExtractionResult, RawRecord
from backend.app.pipeline.mapping import CANONICAL_ALIASES, ColumnMapper, ValueNormalizer

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
MAX_ROWS = 50_000
MAX_COLUMNS = 250
PREVIEW_ROWS = 8
PRODUCT_ADS_REQUIRED_FIELDS = (
    "date",
    "clicks",
    "impressions",
    "spend",
    "attributed_revenue",
    "attributed_orders",
)

# Campos financeiros opcionais reconhecidos no relatório de vendas.
# `cogs` em itens de pedido significa custo unitário informado na origem;
# quando ausente, a DRE pode complementar via entradas manuais aprovadas.
ORDER_FINANCIAL_FIELDS: tuple[str, ...] = (
    "sale_fee",
    "shipping_cost",
    "tax_amount",
    "discount_amount",
    "refund_amount",
    "cogs",
)


@dataclass(frozen=True, slots=True)
class StagedOrderItem:
    """Linha de item de pedido normalizada com componentes financeiros opcionais."""

    source_row: int
    order_id: str
    order_date: date
    sku: str | None
    quantity: Decimal
    line_amount: Decimal
    order_status: str | None
    order_item_id: str | None
    listing_id: str | None
    sale_fee: Decimal | None
    shipping_cost: Decimal | None
    tax_amount: Decimal | None
    discount_amount: Decimal | None
    refund_amount: Decimal | None
    cogs: Decimal | None
    mapped_fields: tuple[str, ...]



class ImportFileError(ValueError):
    """A user-correctable file or mapping problem."""


@dataclass(frozen=True, slots=True)
class ParsedFile:
    file_name: str
    file_hash: str
    headers: list[str]
    rows: list[dict[str, Any]]
    worksheet_names: list[str]
    tables_by_sheet: dict[str, list[str]]
    selected_sheet: str | None
    selected_table: str | None
    warnings: list[str]

    def bronze_result(self) -> BronzeExtractionResult:
        sheet_or_table = self.selected_table or self.selected_sheet or "default"
        return BronzeExtractionResult(
            file_path=self.file_name,
            file_hash=self.file_hash,
            dataset_name=Path(self.file_name).stem,
            headers=self.headers,
            records=[
                RawRecord(
                    row_number=index + 2,
                    data={key: "" if value is None else str(value) for key, value in row.items()},
                    sheet_or_page=sheet_or_table,
                    file_hash=self.file_hash,
                )
                for index, row in enumerate(self.rows)
            ],
            total_records=len(self.rows),
            warnings=list(self.warnings),
        )


def _validate_table(headers: list[str], rows: list[dict[str, Any]]) -> None:
    if not headers:
        raise ImportFileError("Não foi possível identificar o cabeçalho da tabela.")
    if len(headers) > MAX_COLUMNS:
        raise ImportFileError(f"O arquivo excede o limite de {MAX_COLUMNS} colunas.")
    cleaned = [header.strip() for header in headers]
    if any(not header for header in cleaned):
        raise ImportFileError("Existem colunas sem nome. Defina um cabeçalho antes de continuar.")
    if len({header.casefold() for header in cleaned}) != len(cleaned):
        raise ImportFileError("Há nomes de coluna duplicados; renomeie-os para evitar mapeamento ambíguo.")
    if len(rows) > MAX_ROWS:
        raise ImportFileError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.".replace(",", "."))
    if any(len(row) > MAX_COLUMNS for row in rows):
        raise ImportFileError(f"O arquivo excede o limite de {MAX_COLUMNS} colunas.")


def _csv_table(content: bytes, file_name: str) -> tuple[list[str], list[dict[str, Any]], list[str]]:
    text: str | None = None
    decode_error: UnicodeDecodeError | None = None
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError as error:
            decode_error = error
    if text is None:
        raise ImportFileError(f"Não foi possível decodificar o CSV: {decode_error}")

    sample = text[:8192]
    try:
        delimiter = csv.Sniffer().sniff(sample, delimiters=";,\t|").delimiter
    except csv.Error:
        delimiter = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)
    rows_raw = [row for row in reader if any(cell.strip() for cell in row)]
    if not rows_raw:
        raise ImportFileError("O arquivo CSV está vazio.")

    headers = [str(value).strip() for value in rows_raw[0]]
    if len(rows_raw) - 1 > MAX_ROWS:
        raise ImportFileError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.".replace(",", "."))
    rows: list[dict[str, Any]] = []
    warnings: list[str] = []
    for line_number, row in enumerate(rows_raw[1:], start=2):
        if len(row) != len(headers):
            warnings.append(f"Linha {line_number}: esperadas {len(headers)} colunas, encontradas {len(row)}.")
        values = row[: len(headers)] + [""] * max(0, len(headers) - len(row))
        rows.append(dict(zip(headers, values)))
    _validate_table(headers, rows)
    return headers, rows, warnings


def _excel_table(
    content: bytes,
    sheet_name: str | None,
    table_name: str | None,
) -> tuple[list[str], list[dict[str, Any]], list[str], dict[str, list[str]], str, str | None, list[str]]:
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            members = archive.infolist()
            expanded_size = sum(member.file_size for member in members)
            if expanded_size > MAX_UNCOMPRESSED_BYTES:
                raise ImportFileError("O XLSX excede o limite de 50 MB após descompactação.")
            if any(member.file_size > 0 and member.file_size / max(member.compress_size, 1) > 100 for member in members):
                raise ImportFileError("O XLSX contém um componente com taxa de compressão não permitida.")
    except zipfile.BadZipFile as error:
        raise ImportFileError("O arquivo não é um XLSX válido.") from error

    try:
        workbook = openpyxl.load_workbook(
            io.BytesIO(content),
            data_only=True,
            read_only=False,
            keep_links=False,
        )
    except (
        OSError,
        ValueError,
        KeyError,
        zipfile.BadZipFile,
        openpyxl.utils.exceptions.InvalidFileException,
    ) as error:
        raise ImportFileError(f"Não foi possível abrir o XLSX: {error}") from error

    try:
        worksheet_names = list(workbook.sheetnames)
        if sheet_name and sheet_name not in worksheet_names:
            raise ImportFileError(f"A aba '{sheet_name}' não existe no arquivo.")
        selected_sheet = sheet_name or worksheet_names[0]
        worksheet = workbook[selected_sheet]
        if worksheet.max_row > MAX_ROWS + 1 or worksheet.max_column > MAX_COLUMNS:
            raise ImportFileError(
                f"A aba excede os limites de {MAX_ROWS:,} linhas e {MAX_COLUMNS} colunas.".replace(",", ".")
            )
        tables_by_sheet = {
            name: list(workbook[name].tables.keys())
            for name in worksheet_names
        }
        selected_table = table_name
        if table_name:
            if table_name not in worksheet.tables:
                raise ImportFileError(f"A tabela estruturada '{table_name}' não existe na aba '{selected_sheet}'.")
            bounds = worksheet.tables[table_name].ref
            values = list(worksheet[bounds])
            rows_raw = [[cell.value for cell in row] for row in values]
        else:
            rows_raw = [
                list(row)
                for row in worksheet.iter_rows(values_only=True)
                if any(value is not None for value in row)
            ]
        if not rows_raw:
            raise ImportFileError(f"A aba '{selected_sheet}' não contém dados.")

        headers = [str(value).strip() if value is not None else "" for value in rows_raw[0]]
        if len(rows_raw) - 1 > MAX_ROWS:
            raise ImportFileError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.".replace(",", "."))
        rows: list[dict[str, Any]] = []
        warnings: list[str] = [
            "Fórmulas não são executadas; somente valores salvos em cache podem ser importados."
        ]
        for line_number, row in enumerate(rows_raw[1:], start=2):
            if len(row) != len(headers):
                warnings.append(f"Linha {line_number}: quantidade de células diferente do cabeçalho.")
            values = list(row[: len(headers)]) + [None] * max(0, len(headers) - len(row))
            rows.append(dict(zip(headers, values)))
        _validate_table(headers, rows)
        return (
            headers,
            rows,
            worksheet_names,
            tables_by_sheet,
            selected_sheet,
            selected_table,
            warnings,
        )
    finally:
        workbook.close()


def parse_file(
    file_name: str,
    content: bytes,
    *,
    sheet_name: str | None = None,
    table_name: str | None = None,
) -> ParsedFile:
    if not content:
        raise ImportFileError("O arquivo está vazio.")
    if len(content) > MAX_FILE_BYTES:
        raise ImportFileError("O arquivo excede o limite de 10 MB.")

    extension = Path(file_name).suffix.casefold()
    file_hash = hashlib.sha256(content).hexdigest()
    warnings: list[str]
    if extension == ".csv":
        if sheet_name or table_name:
            raise ImportFileError("CSV não possui abas nem Tabelas nomeadas.")
        headers, rows, warnings = _csv_table(content, file_name)
        worksheet_names: list[str] = []
        tables_by_sheet: dict[str, list[str]] = {}
        selected_sheet = None
        selected_table = None
    elif extension == ".xlsx":
        (
            headers,
            rows,
            worksheet_names,
            tables_by_sheet,
            selected_sheet,
            selected_table,
            warnings,
        ) = _excel_table(content, sheet_name, table_name)
    else:
        raise ImportFileError("Formato não suportado. Envie um arquivo CSV ou XLSX.")

    return ParsedFile(
        file_name=Path(file_name).name,
        file_hash=file_hash,
        headers=headers,
        rows=rows,
        worksheet_names=worksheet_names,
        tables_by_sheet=tables_by_sheet,
        selected_sheet=selected_sheet,
        selected_table=selected_table,
        warnings=warnings,
    )


def _is_identifier(header: str) -> bool:
    if re.search(r"(^|[_\s-])(date|data)([_\s-]|$)", header, re.IGNORECASE):
        return False
    return bool(re.search(r"(^|[_\s-])(id|sku|codigo|code|pedido|order)([_\s-]|$)", header, re.IGNORECASE))


def _is_sensitive_column(header: str) -> bool:
    normalized = header.casefold().replace("-", "_").replace(" ", "_")
    sensitive_terms = (
        "buyer",
        "customer",
        "comprador",
        "cliente",
        "email",
        "e_mail",
        "telefone",
        "phone",
        "cpf",
        "cnpj",
        "documento",
        "address",
        "endereco",
        "logradouro",
        "bairro",
        "cidade",
        "cep",
        "postal",
        "destinatario",
        "recipient",
        "nome_cliente",
        "buyer_name",
        "recipient_name",
    )
    return any(term in normalized for term in sensitive_terms)


def _json_safe(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    return value


def _infer_column_type(header: str, values: list[Any]) -> dict[str, Any]:
    non_empty = [value for value in values if value is not None and str(value).strip() != ""]
    missing_count = len(values) - len(non_empty)
    if not non_empty:
        return {"inferred_type": "unknown", "confidence": 0.0, "missing_count": missing_count, "distinct_count": 0, "examples": []}

    if _is_identifier(header):
        selected_type = "text"
        matches = len(non_empty)
    else:
        date_matches = sum(
            isinstance(value, (date, datetime)) or ValueNormalizer.parse_date(value) is not None
            for value in non_empty
        )
        integer_matches = sum(
            isinstance(value, int) or (
                ValueNormalizer.parse_decimal(value) is not None
                and ValueNormalizer.parse_decimal(value) == ValueNormalizer.parse_decimal(value).to_integral_value()
            )
            for value in non_empty
        )
        decimal_matches = sum(ValueNormalizer.parse_decimal(value) is not None for value in non_empty)
        if date_matches == len(non_empty):
            selected_type, matches = "date", date_matches
        elif integer_matches == len(non_empty):
            selected_type, matches = "integer", integer_matches
        elif decimal_matches == len(non_empty):
            selected_type, matches = "decimal", decimal_matches
        else:
            selected_type, matches = "text", len(non_empty) - max(date_matches, integer_matches, decimal_matches)
            matches = max(matches, len(non_empty) - max(date_matches, integer_matches, decimal_matches))

    examples = []
    for value in non_empty[:3]:
        if isinstance(value, (date, datetime)):
            examples.append(value.isoformat())
        else:
            examples.append(str(value)[:80])
    return {
        "inferred_type": selected_type,
        "confidence": round(matches / len(non_empty), 3),
        "missing_count": missing_count,
        "distinct_count": len({str(value) for value in non_empty}),
        "examples": examples,
    }


def profile_file(parsed: ParsedFile) -> dict[str, Any]:
    mapper = ColumnMapper()
    suggestions = mapper.suggest_mapping(parsed.headers)
    columns = []
    for header in parsed.headers:
        values = [row.get(header) for row in parsed.rows]
        profile = _infer_column_type(header, values)
        canonical = suggestions.get(header)
        if _is_sensitive_column(header):
            profile["examples"] = ["[redigido]"] if profile["examples"] else []
        columns.append({
            "name": header,
            **profile,
            "suggested_field": canonical if canonical in CANONICAL_ALIASES else None,
            "is_identifier": _is_identifier(header),
            "sensitive": _is_sensitive_column(header),
        })
    return {
        "file_name": parsed.file_name,
        "file_hash": parsed.file_hash,
        "row_count": len(parsed.rows),
        "column_count": len(parsed.headers),
        "headers": parsed.headers,
        "columns": columns,
        "preview": [
            {
                header: "[redigido]" if _is_sensitive_column(header) else row.get(header)
                for header in parsed.headers
            }
            for row in parsed.rows[:PREVIEW_ROWS]
        ],
        "worksheets": parsed.worksheet_names,
        "tables_by_sheet": parsed.tables_by_sheet,
        "selected_sheet": parsed.selected_sheet,
        "selected_table": parsed.selected_table,
        "warnings": parsed.warnings,
        "supported_dataset": "product_ads",
        "required_fields": list(PRODUCT_ADS_REQUIRED_FIELDS),
    }


def validate_product_ads(
    parsed: ParsedFile,
    mapping: dict[str, str],
    number_format: str = "pt-BR",
    currency_code: str = "BRL",
    *,
    include_records: bool = False,
) -> dict[str, Any]:
    if number_format not in {"pt-BR", "en-US"}:
        raise ImportFileError("Escolha um formato numérico suportado: pt-BR ou en-US.")
    if not re.fullmatch(r"[A-Z]{3}", currency_code):
        raise ImportFileError("Informe uma moeda ISO de três letras, por exemplo BRL.")
    unknown_fields = set(mapping) - set(CANONICAL_ALIASES) - {"report_row_type"}
    if unknown_fields:
        raise ImportFileError(f"Campos canônicos não suportados: {', '.join(sorted(unknown_fields))}.")
    missing_fields = [field for field in PRODUCT_ADS_REQUIRED_FIELDS if not mapping.get(field)]
    if missing_fields:
        raise ImportFileError(f"Mapeie os campos obrigatórios: {', '.join(missing_fields)}.")
    missing_columns = [column for column in mapping.values() if column not in parsed.headers]
    if missing_columns:
        raise ImportFileError(f"Colunas selecionadas não existem no arquivo: {', '.join(missing_columns)}.")
    if len(set(mapping.values())) != len(mapping.values()):
        raise ImportFileError("Cada campo semântico deve usar uma coluna de origem diferente.")

    def canonical_record(row: dict[str, Any]) -> dict[str, Any]:
        result = {field: row.get(column) for field, column in mapping.items()}
        if mapping.get("currency_code"):
            row_currency = str(result.get("currency_code") or "").strip().upper()
            if row_currency != currency_code:
                raise ValueError(
                    f"currency_code: moeda da linha '{row_currency or 'ausente'}' "
                    f"difere da moeda declarada {currency_code}"
                )
        is_control = any(
            "total" in str(result.get(field, "")).casefold()
            or "controle" in str(result.get(field, "")).casefold()
            for field in ("report_row_type", "date")
        )
        if not is_control:
            for field in PRODUCT_ADS_REQUIRED_FIELDS:
                value = result.get(field)
                if value is None or str(value).strip() == "":
                    raise ValueError(f"{field}: valor obrigatório ausente")
                if field == "date":
                    if ValueNormalizer.parse_date(value) is None:
                        raise ValueError("date: data inválida ou formato não reconhecido")
                else:
                    number = ValueNormalizer.parse_decimal(value, number_format)
                    if number is None:
                        raise ValueError(f"{field}: valor numérico inválido")
                    if field in {"clicks", "impressions", "attributed_orders"} and number != number.to_integral_value():
                        raise ValueError(f"{field}: valor deve ser inteiro")
        numeric_fields = (
            "clicks",
            "impressions",
            "spend",
            "attributed_revenue",
            "attributed_orders",
            "direct_attributed_revenue",
            "direct_attributed_orders",
            "indirect_attributed_revenue",
            "indirect_attributed_orders",
        )
        for field in numeric_fields:
            if result.get(field) not in (None, ""):
                value = ValueNormalizer.parse_decimal(result[field], number_format)
                if value is not None and value < 0:
                    raise ValueError(f"{field}: valor negativo não permitido")
                if field.endswith("_orders") and value is not None and value != value.to_integral_value():
                    raise ValueError(f"{field}: valor deve ser inteiro")
        return result

    row_errors: list[dict[str, Any]] = []
    for index, row in enumerate(parsed.rows, start=2):
        try:
            canonical_record(row)
        except ValueError as error:
            row_errors.append({"row_number": index, "message": str(error)})

    if row_errors:
        return {
            "status": "invalid",
            "publishable": False,
            "row_count": len(parsed.rows),
            "valid_rows": len(parsed.rows) - len(row_errors),
            "invalid_rows": len(row_errors),
            "errors": row_errors[:200],
            "errors_truncated": len(row_errors) > 200,
            "file_hash": parsed.file_hash,
            "warnings": parsed.warnings,
        }

    custom_mapping = {column: field for field, column in mapping.items()}
    bronze = parsed.bronze_result()
    bronze_rows = [
        RawRecord(
            row_number=index + 2,
            data={str(key): "" if value is None else str(value) for key, value in row.items()},
            sheet_or_page=parsed.selected_table or parsed.selected_sheet or "default",
            file_hash=parsed.file_hash,
        )
        for index, row in enumerate(parsed.rows)
    ]
    bronze = BronzeExtractionResult(
        file_path=bronze.file_path,
        file_hash=bronze.file_hash,
        dataset_name=bronze.dataset_name,
        headers=bronze.headers,
        records=bronze_rows,
        total_records=len(bronze_rows),
        warnings=bronze.warnings,
    )
    from backend.app.pipeline.gold import GoldTransformationEngine
    from backend.app.pipeline.silver import SilverTransformationEngine

    silver_rows, validation = SilverTransformationEngine(
        column_mapper=ColumnMapper(custom_mapping=custom_mapping),
        number_format=number_format,
    ).process_product_ads(bronze)
    daily_rows = [row for row in silver_rows if row.row_type == "daily"]
    errors = [
        {"row_number": error.row_number, "field": error.field_name, "code": error.error_code, "message": error.message}
        for error in validation.errors
    ]
    if errors or not validation.reconciliation_passed:
        return {
            "status": "invalid",
            "publishable": False,
            "row_count": len(parsed.rows),
            "valid_rows": validation.valid_rows_count,
            "invalid_rows": max(validation.invalid_rows_count, len(errors)),
            "errors": errors[:200],
            "errors_truncated": len(errors) > 200,
            "reconciliation": _json_safe(validation.reconciliation_details),
            "reconciliation_passed": validation.reconciliation_passed,
            "file_hash": parsed.file_hash,
            "warnings": parsed.warnings,
        }

    gold = GoldTransformationEngine.build_ads_marts(
        workspace_id="offline-preview",
        profile_id="offline-preview",
        data_source_id=parsed.file_hash,
        silver_rows=silver_rows,
        import_batch_id=parsed.file_hash,
    )
    spend = sum((row.spend for row in daily_rows), Decimal(0))
    revenue = sum((row.attributed_revenue for row in daily_rows), Decimal(0))
    clicks = sum(row.clicks for row in daily_rows)
    impressions = sum(row.impressions for row in daily_rows)
    orders = sum(row.attributed_orders for row in daily_rows)
    acos = spend / revenue * 100 if revenue else None
    roas = revenue / spend if spend else None
    has_control = validation.control_rows_count > 0
    result_warnings = list(parsed.warnings)
    if not has_control:
        result_warnings.append(
            "A fonte não contém uma linha de controle; não foi possível reconciliar os totais do período."
        )
    result = {
        "status": "validated",
        "publishable": False,
        "persistence_status": "preview_only",
        "row_count": len(parsed.rows),
        "daily_rows": len(daily_rows),
        "control_rows": validation.control_rows_count,
        "invalid_rows": 0,
        "reconciliation_passed": validation.reconciliation_passed if has_control else None,
        "reconciliation_status": "passed" if has_control else "not_applicable",
        "reconciliation": _json_safe(validation.reconciliation_details),
        "file_hash": parsed.file_hash,
        "dataset_type": "product_ads",
        "currency_code": currency_code,
        "grain": gold.grain_identified,
        "coverage": gold.coverage_status.value,
        "metrics": {
            "clicks": clicks,
            "impressions": impressions,
            "spend": str(spend),
            "attributed_revenue": str(revenue),
            "attributed_orders": orders,
            "acos_percent": str(acos) if acos is not None else None,
            "roas": str(roas) if roas is not None else None,
        },
        "lineage": {
            "file_name": parsed.file_name,
            "file_hash": parsed.file_hash,
            "sheet_or_table": parsed.selected_table or parsed.selected_sheet,
            "mapping": mapping,
            "mapped_columns": len(mapping),
            "fact_daily_rows": len(gold.fact_ads_daily),
            "fact_period_rows": len(gold.fact_ads_period),
        },
        "warnings": result_warnings + [
            "Este resultado é uma prévia validada e não foi salvo em armazenamento persistente."
        ],
    }
    if include_records:
        result["records"] = [
            {
                "source_row": row.row_number,
                "date": row.date_val.isoformat() if row.date_val else None,
                "clicks": row.clicks,
                "impressions": row.impressions,
                "spend": str(row.spend),
                "attributed_revenue": str(row.attributed_revenue),
                "attributed_orders": row.attributed_orders,
                "direct_attributed_revenue": (
                    str(row.direct_attributed_revenue)
                    if row.direct_attributed_revenue is not None
                    else None
                ),
                "direct_attributed_orders": row.direct_attributed_orders,
                "indirect_attributed_revenue": (
                    str(row.indirect_attributed_revenue)
                    if row.indirect_attributed_revenue is not None
                    else None
                ),
                "indirect_attributed_orders": row.indirect_attributed_orders,
                "campaign_id": row.campaign_id,
                "ad_group_id": row.ad_group_id,
                "ad_id": row.ad_id,
                "campaign_name": row.campaign_name,
                "ad_group_name": row.ad_group_name,
                "listing_title": row.listing_title,
                "currency_code": currency_code,
            }
            for row in daily_rows
        ]
    return result


def _optional_money(
    mapping: dict[str, str],
    record: dict[str, Any],
    field: str,
    number_format: str,
) -> Decimal | None:
    """Lê um componente financeiro opcional; ausente não vira zero."""
    if not mapping.get(field):
        return None
    raw = record.get(field)
    text = str(raw).strip() if raw is not None else ""
    if not text:
        return None
    value = ValueNormalizer.parse_decimal(text, number_format)
    if value is None:
        raise ValueError(f"{field}: valor numérico inválido")
    if value < 0:
        raise ValueError(f"{field}: informe um valor não negativo")
    return value


def validate_order_items(
    parsed: ParsedFile,
    mapping: dict[str, str],
    number_format: str = "pt-BR",
    currency_code: str = "BRL",
    *,
    include_records: bool = False,
) -> dict[str, Any]:
    if number_format not in {"pt-BR", "en-US"}:
        raise ImportFileError("Escolha um formato numérico suportado: pt-BR ou en-US.")
    if not re.fullmatch(r"[A-Z]{3}", currency_code):
        raise ImportFileError("Informe uma moeda ISO de três letras, por exemplo BRL.")
    unknown_fields = set(mapping) - set(CANONICAL_ALIASES)
    if unknown_fields:
        raise ImportFileError(f"Campos canônicos não suportados: {', '.join(sorted(unknown_fields))}.")
    missing_fields = [field for field in ("order_id", "order_date", "quantity") if not mapping.get(field)]
    if not mapping.get("unit_price") and not mapping.get("total_amount"):
        missing_fields.append("unit_price ou total_amount (valor por item, não total do pedido)")
    if missing_fields:
        raise ImportFileError(f"Mapeie os campos obrigatórios: {', '.join(missing_fields)}.")
    missing_columns = [column for column in mapping.values() if column not in parsed.headers]
    if missing_columns:
        raise ImportFileError(f"Colunas selecionadas não existem no arquivo: {', '.join(missing_columns)}.")
    if len(set(mapping.values())) != len(mapping.values()):
        raise ImportFileError("Cada campo semântico deve usar uma coluna de origem diferente.")

    staged: list[StagedOrderItem] = []
    errors: list[dict[str, Any]] = []
    seen_item_keys: set[tuple[str, str]] = set()
    for row_number, row in enumerate(parsed.rows, start=2):
        record = {field: row.get(column) for field, column in mapping.items()}
        try:
            if mapping.get("currency_code"):
                row_currency = str(record.get("currency_code") or "").strip().upper()
                if row_currency != currency_code:
                    raise ValueError(
                        f"currency_code: moeda da linha '{row_currency or 'ausente'}' "
                        f"difere da moeda declarada {currency_code}"
                    )
            order_id = str(record.get("order_id") or "").strip()
            if not order_id:
                raise ValueError("order_id: identificador do pedido ausente")
            order_date = ValueNormalizer.parse_date(record.get("order_date"))
            if order_date is None:
                raise ValueError("order_date: data inválida ou ausente")
            quantity = ValueNormalizer.parse_decimal(record.get("quantity"), number_format)
            if quantity is None or quantity <= 0:
                raise ValueError("quantity: informe uma quantidade numérica maior que zero")

            if mapping.get("total_amount"):
                line_amount = ValueNormalizer.parse_decimal(record.get("total_amount"), number_format)
                if line_amount is None:
                    raise ValueError("total_amount: valor da linha inválido ou ausente")
            else:
                unit_price = ValueNormalizer.parse_decimal(record.get("unit_price"), number_format)
                if unit_price is None:
                    raise ValueError("unit_price: valor unitário inválido ou ausente")
                line_amount = quantity * unit_price

            sale_fee = _optional_money(mapping, record, "sale_fee", number_format)
            shipping_cost = _optional_money(mapping, record, "shipping_cost", number_format)
            tax_amount = _optional_money(mapping, record, "tax_amount", number_format)
            discount_amount = _optional_money(mapping, record, "discount_amount", number_format)
            refund_amount = _optional_money(mapping, record, "refund_amount", number_format)
            cogs = _optional_money(mapping, record, "cogs", number_format)

            raw_item_id = str(record.get("order_item_id") or "").strip() or None
            if raw_item_id:
                item_key = (order_id, raw_item_id)
                if item_key in seen_item_keys:
                    raise ValueError("order_item_id: item duplicado dentro do pedido")
                seen_item_keys.add(item_key)

            sku = str(record.get("sku") or "").strip() or None
            status = str(record.get("order_status") or "").strip() or None
            listing_id = str(record.get("listing_id") or "").strip() or None

            mapped_financial_fields = tuple(
                sorted(field for field in ORDER_FINANCIAL_FIELDS if mapping.get(field))
            )
            staged.append(StagedOrderItem(
                source_row=row_number,
                order_id=order_id,
                order_date=order_date,
                sku=sku,
                quantity=quantity,
                line_amount=line_amount,
                order_status=status,
                order_item_id=raw_item_id,
                listing_id=listing_id,
                sale_fee=sale_fee,
                shipping_cost=shipping_cost,
                tax_amount=tax_amount,
                discount_amount=discount_amount,
                refund_amount=refund_amount,
                cogs=cogs,
                mapped_fields=mapped_financial_fields,
            ))
        except ValueError as error:
            errors.append({"row_number": row_number, "message": str(error)})

    if errors:
        return {
            "status": "invalid",
            "publishable": False,
            "row_count": len(parsed.rows),
            "valid_rows": len(parsed.rows) - len(errors),
            "invalid_rows": len(errors),
            "errors": errors[:200],
            "errors_truncated": len(errors) > 200,
            "file_hash": parsed.file_hash,
            "warnings": parsed.warnings,
        }

    connection = duckdb.connect(":memory:")
    try:
        connection.execute(
            """
            CREATE TABLE staging_order_items (
                order_id VARCHAR NOT NULL,
                order_date DATE NOT NULL,
                sku VARCHAR,
                quantity DECIMAL(38, 10) NOT NULL,
                line_amount DECIMAL(38, 10) NOT NULL,
                order_status VARCHAR,
                order_item_id VARCHAR,
                listing_id VARCHAR,
                sale_fee DECIMAL(38, 10),
                shipping_cost DECIMAL(38, 10),
                tax_amount DECIMAL(38, 10),
                discount_amount DECIMAL(38, 10),
                refund_amount DECIMAL(38, 10),
                cogs DECIMAL(38, 10)
            )
            """
        )
        connection.executemany(
            "INSERT INTO staging_order_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    row.order_id, row.order_date, row.sku, row.quantity, row.line_amount,
                    row.order_status, row.order_item_id, row.listing_id, row.sale_fee, row.shipping_cost,
                    row.tax_amount, row.discount_amount, row.refund_amount, row.cogs,
                )
                for row in staged
            ],
        )
        summary = connection.execute(
            """
            SELECT COUNT(*) AS line_count,
                   COUNT(DISTINCT order_id) AS order_count,
                   SUM(quantity) AS quantity,
                   SUM(line_amount) AS line_revenue,
                   MIN(order_date) AS date_from,
                   MAX(order_date) AS date_to,
                   COUNT(*) FILTER (WHERE sku IS NULL) AS missing_sku_rows
            FROM staging_order_items
            """
        ).fetchone()
        sku_rows = connection.execute(
            """
            SELECT sku, COUNT(*) AS line_count, COUNT(DISTINCT order_id) AS order_count,
                   SUM(quantity) AS quantity, SUM(line_amount) AS line_revenue
            FROM staging_order_items
            GROUP BY sku
            ORDER BY line_revenue DESC NULLS LAST
            LIMIT 20
            """
        ).fetchall()
        daily_rows = connection.execute(
            """
            SELECT order_date, COUNT(DISTINCT order_id) AS order_count,
                   SUM(quantity) AS quantity, SUM(line_amount) AS line_revenue
            FROM staging_order_items
            GROUP BY order_date
            ORDER BY order_date
            """
        ).fetchall()
        status_rows = connection.execute(
            """
            SELECT COALESCE(order_status, 'not_provided') AS order_status,
                   COUNT(DISTINCT order_id) AS order_count,
                   SUM(line_amount) AS line_revenue
            FROM staging_order_items
            GROUP BY COALESCE(order_status, 'not_provided')
            ORDER BY order_status
            """
        ).fetchall()
        financial_summary = connection.execute(
            """
            SELECT COUNT(*) FILTER (WHERE sale_fee IS NOT NULL) AS sale_fee_lines,
                   SUM(sale_fee) AS sale_fee,
                   COUNT(*) FILTER (WHERE shipping_cost IS NOT NULL) AS shipping_cost_lines,
                   SUM(shipping_cost) AS shipping_cost,
                   COUNT(*) FILTER (WHERE tax_amount IS NOT NULL) AS tax_amount_lines,
                   SUM(tax_amount) AS tax_amount,
                   COUNT(*) FILTER (WHERE discount_amount IS NOT NULL) AS discount_amount_lines,
                   SUM(discount_amount) AS discount_amount,
                   COUNT(*) FILTER (WHERE refund_amount IS NOT NULL) AS refund_amount_lines,
                   SUM(refund_amount) AS refund_amount,
                   COUNT(*) FILTER (WHERE cogs IS NOT NULL) AS cogs_lines,
                   SUM(cogs) AS cogs
            FROM staging_order_items
            """
        ).fetchone()
    finally:
        connection.close()

    line_count, order_count, quantity, line_revenue, date_from, date_to, missing_sku_rows = summary
    (
        sale_fee_lines, sale_fee_total, shipping_cost_lines, shipping_cost_total,
        tax_amount_lines, tax_amount_total, discount_amount_lines, discount_amount_total,
        refund_amount_lines, refund_amount_total, cogs_lines, cogs_total,
    ) = financial_summary
    average_item_price = ratio_of_totals(line_revenue, quantity)
    result_warnings = list(parsed.warnings)
    if not mapping.get("order_item_id"):
        result_warnings.append("A origem não fornece ID estável do item; não foi aplicada deduplicação aproximada.")
    if not mapping.get("order_status"):
        result_warnings.append("Status de pedido não mapeado; cancelamentos/devoluções não foram removidos.")
    else:
        result_warnings.append("Status foi preservado para análise; linhas canceladas/devolvidas não foram excluídas automaticamente.")
    if missing_sku_rows:
        result_warnings.append(f"{missing_sku_rows} linhas não possuem SKU e não podem ser atribuídas a produto.")
    result_warnings.append("Valores representam os itens fornecidos pelo arquivo, não liquidação financeira.")
    result_warnings.append("Esta é uma prévia em staging DuckDB; os dados não foram persistidos.")

    mapped_financial_fields = set(staged[0].mapped_fields) if staged else set()
    net_after_discount = line_revenue if "discount_amount" not in mapped_financial_fields else None
    if "discount_amount" in mapped_financial_fields and discount_amount_lines == line_count and discount_amount_total is not None:
        net_after_discount = line_revenue - discount_amount_total

    def component(mapped: bool, total: Any, known_lines: int, tracked_lines: int) -> dict[str, Any]:
        status_value = "unavailable" if not mapped else ("complete" if known_lines == tracked_lines else "incomplete")
        return {
            "mapped": bool(mapped),
            "status": status_value,
            "total": str(total) if total is not None else None,
            "known_lines": int(known_lines),
            "line_count": int(tracked_lines),
            "missing_lines": int(tracked_lines - known_lines),
        }

    def decimal_text(value: Any) -> str:
        return str(value) if value is not None else "0"

    component_statuses = {
        "sale_fee": component("sale_fee" in mapped_financial_fields, sale_fee_total, sale_fee_lines, line_count),
        "shipping_cost": component("shipping_cost" in mapped_financial_fields, shipping_cost_total, shipping_cost_lines, line_count),
        "tax_amount": component("tax_amount" in mapped_financial_fields, tax_amount_total, tax_amount_lines, line_count),
        "discount_amount": component("discount_amount" in mapped_financial_fields, discount_amount_total, discount_amount_lines, line_count),
        "refund_amount": component("refund_amount" in mapped_financial_fields, refund_amount_total, refund_amount_lines, line_count),
        "cogs": component("cogs" in mapped_financial_fields, cogs_total, cogs_lines, line_count),
    }
    component_coverage = {
        "mapped": [field for field in ORDER_FINANCIAL_FIELDS if component_statuses[field]["mapped"]],
        "complete": [
            field for field in ORDER_FINANCIAL_FIELDS
            if component_statuses[field]["mapped"] and component_statuses[field]["status"] == "complete"
        ],
        "incomplete": [
            field for field in ORDER_FINANCIAL_FIELDS
            if component_statuses[field]["mapped"] and component_statuses[field]["status"] == "incomplete"
        ],
        "unavailable": [
            field for field in ORDER_FINANCIAL_FIELDS
            if not component_statuses[field]["mapped"]
        ],
    }

    result = {
        "status": "validated",
        "publishable": False,
        "persistence_status": "preview_only",
        "row_count": len(parsed.rows),
        "invalid_rows": 0,
        "reconciliation_status": "not_applicable",
        "file_hash": parsed.file_hash,
        "dataset_type": "order_items",
        "currency_code": currency_code,
        "metrics": {
            "line_count": line_count,
            "order_count": order_count,
            "quantity": decimal_text(quantity),
            "line_revenue": decimal_text(line_revenue),
            "average_line_revenue_per_order": (
                str(line_revenue / order_count) if order_count else None
            ),
            "average_item_price": (
                str(average_item_price) if average_item_price is not None else None
            ),
            "missing_sku_rows": missing_sku_rows,
            "gross_revenue": decimal_text(line_revenue),
            "net_revenue_after_discounts": str(net_after_discount) if net_after_discount is not None else None,
            "refund_amount": str(refund_amount_total) if refund_amount_lines else None,
        },
        "financial_components": component_statuses,
        "component_coverage": component_coverage,
        "period": {
            "from": date_from.isoformat() if date_from else None,
            "to": date_to.isoformat() if date_to else None,
        },
        "top_skus": [
            {
                "sku": row[0],
                "line_count": row[1],
                "order_count": row[2],
                "quantity": decimal_text(row[3]),
                "line_revenue": decimal_text(row[4]),
            }
            for row in sku_rows
        ],
        "daily": [
            {
                "date": row[0].isoformat(),
                "order_count": row[1],
                "quantity": decimal_text(row[2]),
                "line_revenue": decimal_text(row[3]),
            }
            for row in daily_rows
        ],
        "status_breakdown": [
            {
                "order_status": row[0],
                "order_count": row[1],
                "line_revenue": decimal_text(row[2]),
            }
            for row in status_rows
        ],
        "lineage": {
            "file_name": parsed.file_name,
            "file_hash": parsed.file_hash,
            "sheet_or_table": parsed.selected_table or parsed.selected_sheet,
            "mapping": mapping,
            "sql_engine": "DuckDB",
            "line_number_start": 2,
        },
        "warnings": result_warnings,
    }
    if include_records:
        result["records"] = [
            {
                "source_row": row.source_row,
                "order_id": row.order_id,
                "order_date": row.order_date.isoformat(),
                "sku": row.sku,
                "quantity": str(row.quantity),
                "line_amount": str(row.line_amount),
                "currency_code": currency_code,
                "order_status": row.order_status,
                "order_item_id": row.order_item_id,
                "listing_id": row.listing_id,
                "sale_fee": str(row.sale_fee) if row.sale_fee is not None else None,
                "shipping_cost": str(row.shipping_cost) if row.shipping_cost is not None else None,
                "tax_amount": str(row.tax_amount) if row.tax_amount is not None else None,
                "discount_amount": str(row.discount_amount) if row.discount_amount is not None else None,
                "refund_amount": str(row.refund_amount) if row.refund_amount is not None else None,
                "cogs": str(row.cogs) if row.cogs is not None else None,
                "mapped_fields": list(row.mapped_fields),
            }
            for row in staged
        ]
    return result
