"""Bounded file profiling and Product Ads staging for the offline import flow."""

from __future__ import annotations

import csv
import hashlib
import io
import re
import unicodedata
import zipfile
from dataclasses import dataclass, field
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
    category_name: str | None = None
    listing_type: str | None = None
    mapped_fields: tuple[str, ...] = ()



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
    header_row_number: int = 1
    period_from: date | None = None
    period_to: date | None = None
    period_source: str | None = None
    source_rows: list[int] = field(default_factory=list)

    def bronze_result(self) -> BronzeExtractionResult:
        sheet_or_table = self.selected_table or self.selected_sheet or "default"
        return BronzeExtractionResult(
            file_path=self.file_name,
            file_hash=self.file_hash,
            dataset_name=Path(self.file_name).stem,
            headers=self.headers,
            records=[
                RawRecord(
                    row_number=(
                        self.source_rows[index]
                        if index < len(self.source_rows)
                        else index + self.header_row_number + 1
                    ),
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


MONTHS: dict[str, int] = {
    "janeiro": 1, "jan": 1, "january": 1,
    "fevereiro": 2, "fev": 2, "february": 2, "feb": 2,
    "marco": 3, "mar": 3, "march": 3,
    "abril": 4, "abr": 4, "april": 4, "apr": 4,
    "maio": 5, "mai": 5, "may": 5,
    "junho": 6, "jun": 6, "june": 6,
    "julho": 7, "jul": 7, "july": 7,
    "agosto": 8, "ago": 8, "august": 8, "aug": 8,
    "setembro": 9, "set": 9, "september": 9, "sep": 9,
    "outubro": 10, "out": 10, "october": 10, "oct": 10,
    "novembro": 11, "nov": 11, "november": 11,
    "dezembro": 12, "dez": 12, "december": 12, "dec": 12,
}


def _header_key(value: Any) -> str:
    text = str(value or "").strip().casefold()
    text = "".join(
        character
        for character in unicodedata.normalize("NFKD", text)
        if not unicodedata.combining(character)
    )
    return re.sub(r"[^a-z0-9]+", "_", text).strip("_")


_ALIAS_KEYS = {
    _header_key(canonical) for canonical in CANONICAL_ALIASES
} | {
    _header_key(alias)
    for aliases in CANONICAL_ALIASES.values()
    for alias in aliases
}


def _looks_like_number(value: Any) -> bool:
    text = str(value or "").strip().replace(" ", "")
    if not text or not any(character.isdigit() for character in text):
        return False
    return bool(re.fullmatch(r"[R$%+\-.,\d]+", text, flags=re.IGNORECASE))


def _looks_like_date(value: Any) -> bool:
    text = str(value or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return True
    if re.fullmatch(r"\d{1,2}[/.]\d{1,2}[/.]\d{2,4}", text):
        return True
    if re.fullmatch(r"\d{4,6}", text) and 20000 <= int(text) <= 80000:
        return True
    return bool(re.fullmatch(r"\d{1,2}\s+(?:de\s+)?[A-Za-zÀ-ÿ]{3,9}\.?\s+(?:de\s+)?\d{4}", text))


def detect_header_row(rows: list[list[Any]], *, max_scan: int = 40) -> int:
    """Escolhe a linha de cabeçalho nas primeiras 40 linhas não vazias.

    Relatórios do Mercado Livre costumam trazer título, período e instruções
    antes da tabela. A escolha combina largura, proporção de rótulos textuais,
    nomes conhecidos pelo mapeamento canônico e existência de dados abaixo.
    Devolve ``-1`` quando nenhuma linha parece um cabeçalho; o chamador decide
    como avisar o usuário, nunca adivinha silenciosamente.
    """

    best_index = -1
    best_score = -1.0
    for index, row in enumerate(rows[:max_scan]):
        cells = [str(value).strip() for value in row if value is not None and str(value).strip()]
        if len(cells) < 2:
            continue
        keys = [_header_key(cell) for cell in cells]
        if any(not key for key in keys):
            continue
        if len(set(keys)) / len(keys) < 0.8:
            continue
        textual = sum(
            1
            for cell in cells
            if not (len(cell) <= 40 and (_looks_like_number(cell) or _looks_like_date(cell)))
        )
        text_ratio = textual / len(cells)
        if text_ratio < 0.6:
            continue
        alias_hits = sum(1 for key in keys if key in _ALIAS_KEYS)
        score = len(cells) + alias_hits * 2.5 + text_ratio * 4
        if index + 1 < len(rows):
            following = [
                value for value in rows[index + 1] if value is not None and str(value).strip()
            ]
            if len(following) >= max(2, len(cells) // 2):
                score += 3
        if score > best_score:
            best_index = index
            best_score = score
    return best_index


def _valid_date(year: int, month: int, day: int) -> date | None:
    if not 1990 <= year <= 2100:
        return None
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _extract_period(text: str) -> tuple[date, date] | None:
    """Extrai o primeiro par de datas do texto, em ordem de aparição."""

    if not text:
        return None
    normalized = "".join(
        character
        for character in unicodedata.normalize("NFKD", text)
        if not unicodedata.combining(character)
    )
    found: list[tuple[int, date]] = []
    pattern = re.compile(
        r"(?P<iso>\d{4}-\d{2}-\d{2})"
        r"|(?P<numeric>\d{1,2}[/.]\d{1,2}[/.]\d{2,4})"
        r"|(?P<long>(?P<lday>\d{1,2})\s*(?:de\s+)?(?P<month>[A-Za-z]{3,9})\.?\s*(?:de\s+)?(?P<year>\d{4}))"
        r"|(?P<english>(?P<emonth>[A-Za-z]{3,9})\.?\s+(?P<eday>\d{1,2}),?\s+(?P<eyear>\d{4}))",
        flags=re.IGNORECASE,
    )
    for match in pattern.finditer(normalized):
        parsed: date | None = None
        if match.group("iso"):
            year, month, day = (int(part) for part in match.group("iso").split("-"))
            parsed = _valid_date(year, month, day)
        elif match.group("numeric"):
            first, second, raw_year = re.split(r"[/.]", match.group("numeric"))
            year = int(raw_year) + (2000 if len(raw_year) == 2 else 0)
            day, month = int(first), int(second)
            if day <= 12 and month > 12:
                day, month = month, day
            parsed = _valid_date(year, month, day)
        elif match.group("long"):
            month = MONTHS.get(match.group("month").casefold())
            if month:
                parsed = _valid_date(int(match.group("year")), month, int(match.group("lday")))
        elif match.group("english"):
            month = MONTHS.get(match.group("emonth").casefold())
            if month:
                parsed = _valid_date(int(match.group("eyear")), month, int(match.group("eday")))
        if parsed is not None:
            found.append((match.start(), parsed))
    unique: list[date] = []
    for _, value in sorted(found):
        if not unique or unique[-1] != value:
            unique.append(value)
    if len(unique) < 2:
        return None
    start, end = unique[0], unique[1]
    return (start, end) if start <= end else (end, start)


def period_from_filename(file_name: str) -> tuple[date, date] | None:
    match = re.search(
        r"(20\d{2})[_-]?(\d{2})[_-]?(\d{2})\D+(20\d{2})[_-]?(\d{2})[_-]?(\d{2})",
        file_name or "",
    )
    if match:
        start = _valid_date(int(match[1]), int(match[2]), int(match[3]))
        end = _valid_date(int(match[4]), int(match[5]), int(match[6]))
        if start and end:
            return (start, end) if start <= end else (end, start)
    return _extract_period(file_name)


def period_from_text(text: str) -> tuple[date, date] | None:
    return _extract_period(text)


def _preamble_text(rows: list[list[Any]], header_index: int) -> str:
    return " | ".join(
        str(value)
        for row in rows[: header_index + 1]
        for value in row
        if value is not None and str(value).strip()
    )


def _csv_table(content: bytes, file_name: str) -> tuple[list[str], list[dict[str, Any]], list[str], int, str, list[int]]:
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
    numbered_rows = [
        (line_number, row)
        for line_number, row in enumerate(reader, start=1)
        if any(cell.strip() for cell in row)
    ]
    if not numbered_rows:
        raise ImportFileError("O arquivo CSV está vazio.")
    rows_raw = [row for _, row in numbered_rows]

    detected = detect_header_row(rows_raw)
    header_index = detected if detected >= 0 else 0
    header_row_number = numbered_rows[header_index][0]
    headers = [str(value).strip() for value in rows_raw[header_index]]
    preamble = _preamble_text(rows_raw, header_index)
    if len(rows_raw) - header_index - 1 > MAX_ROWS:
        raise ImportFileError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.".replace(",", "."))
    rows: list[dict[str, Any]] = []
    source_rows: list[int] = []
    warnings: list[str] = []
    if detected < 0:
        warnings.append(
            "Cabeçalho não reconhecido automaticamente; a primeira linha não vazia foi "
            "usada. Confirme os nomes das colunas no preview."
        )
    elif header_index > 0:
        warnings.append(
            f"Cabeçalho identificado na linha {header_row_number}; {header_index} "
            "linha(s) de título/instrução foram ignoradas."
        )
    for offset, row in enumerate(rows_raw[header_index + 1 :], start=header_index + 1):
        line_number = numbered_rows[offset][0]
        if len(row) != len(headers):
            warnings.append(f"Linha {line_number}: esperadas {len(headers)} colunas, encontradas {len(row)}.")
        values = row[: len(headers)] + [""] * max(0, len(headers) - len(row))
        rows.append(dict(zip(headers, values, strict=True)))
        source_rows.append(line_number)
    _validate_table(headers, rows)
    return headers, rows, warnings, header_row_number, preamble, source_rows


def _excel_table(
    content: bytes,
    sheet_name: str | None,
    table_name: str | None,
) -> tuple[
    list[str],
    list[dict[str, Any]],
    list[str],
    dict[str, list[str]],
    str,
    str | None,
    list[str],
    int,
    str,
    list[int],
]:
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
        numbered_raw: list[tuple[int, list[Any]]] = []
        if table_name:
            if table_name not in worksheet.tables:
                raise ImportFileError(f"A tabela estruturada '{table_name}' não existe na aba '{selected_sheet}'.")
            bounds = worksheet.tables[table_name].ref
            for row in worksheet[bounds]:
                cells = list(row)
                values = [cell.value for cell in cells]
                if any(value is not None and str(value).strip() for value in values):
                    numbered_raw.append((cells[0].row, values))
        else:
            for row in worksheet.iter_rows():
                values = [cell.value for cell in row]
                if any(value is not None and str(value).strip() for value in values):
                    numbered_raw.append((row[0].row, values))
        if not numbered_raw:
            raise ImportFileError(f"A aba '{selected_sheet}' não contém dados.")
        rows_raw = [values for _, values in numbered_raw]

        detected = detect_header_row(rows_raw)
        header_index = detected if detected >= 0 else 0
        header_row_number = numbered_raw[header_index][0]
        headers = [
            str(value).strip() if value is not None else ""
            for value in rows_raw[header_index]
        ]
        preamble = _preamble_text(rows_raw, header_index)
        if table_name:
            above = [
                str(cell.value)
                for row in worksheet.iter_rows(
                    min_row=1, max_row=max(1, header_row_number - 1)
                )
                for cell in row
                if cell.value is not None and str(cell.value).strip()
            ]
            if above:
                preamble = " | ".join(above + ([preamble] if preamble else []))
        if len(rows_raw) - header_index - 1 > MAX_ROWS:
            raise ImportFileError(f"O arquivo excede o limite de {MAX_ROWS:,} linhas.".replace(",", "."))
        rows: list[dict[str, Any]] = []
        source_rows: list[int] = []
        warnings: list[str] = [
            "Fórmulas não são executadas; somente valores salvos em cache podem ser importados."
        ]
        if detected < 0:
            warnings.append(
                "Cabeçalho não reconhecido automaticamente; a primeira linha não vazia foi "
                "usada. Confirme os nomes das colunas no preview."
            )
        elif header_index > 0:
            warnings.append(
                f"Cabeçalho identificado na linha {header_row_number}; {header_index} "
                "linha(s) de título/instrução foram ignoradas."
            )
        for offset, row in enumerate(rows_raw[header_index + 1 :], start=header_index + 1):
            line_number = numbered_raw[offset][0]
            if len(row) != len(headers):
                warnings.append(f"Linha {line_number}: quantidade de células diferente do cabeçalho.")
            values = list(row[: len(headers)]) + [None] * max(0, len(headers) - len(row))
            rows.append(dict(zip(headers, values, strict=True)))
            source_rows.append(line_number)
        _validate_table(headers, rows)
        return (
            headers,
            rows,
            worksheet_names,
            tables_by_sheet,
            selected_sheet,
            selected_table,
            warnings,
            header_row_number,
            preamble,
            source_rows,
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
    preamble: str
    source_rows: list[int]
    if extension == ".csv":
        if sheet_name or table_name:
            raise ImportFileError("CSV não possui abas nem Tabelas nomeadas.")
        headers, rows, warnings, header_row_number, preamble, source_rows = _csv_table(content, file_name)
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
            header_row_number,
            preamble,
            source_rows,
        ) = _excel_table(content, sheet_name, table_name)
    else:
        raise ImportFileError("Formato não suportado. Envie um arquivo CSV ou XLSX.")

    period_from: date | None = None
    period_to: date | None = None
    period_source: str | None = None
    text_period = period_from_text(preamble)
    if text_period:
        period_from, period_to = text_period
        period_source = "conteúdo do arquivo"
    else:
        file_period = period_from_filename(Path(file_name).name)
        if file_period:
            period_from, period_to = file_period
            period_source = "nome do arquivo"
    if period_from and period_to:
        warnings.append(
            f"Período {period_from.isoformat()} a {period_to.isoformat()} identificado no "
            f"{period_source}. Confirme antes de importar."
        )
    else:
        warnings.append(
            "Período não identificado no conteúdo nem no nome do arquivo; declare o "
            "período do lote antes de importar."
        )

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
        header_row_number=header_row_number,
        period_from=period_from,
        period_to=period_to,
        period_source=period_source,
        source_rows=source_rows,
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
        "header_row_number": parsed.header_row_number,
        "period": {
            "from": parsed.period_from.isoformat() if parsed.period_from else None,
            "to": parsed.period_to.isoformat() if parsed.period_to else None,
            "source": parsed.period_source,
        },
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
            category_name = str(record.get("category_name") or "").strip() or None
            raw_listing_type = str(record.get("listing_type") or "").strip().lower()
            if "premium" in raw_listing_type:
                listing_type_value: str | None = "premium"
            elif "classic" in raw_listing_type or "clássico" in raw_listing_type or "classico" in raw_listing_type:
                listing_type_value = "classic"
            else:
                listing_type_value = raw_listing_type or None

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
                category_name=category_name,
                listing_type=listing_type_value,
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
                cogs DECIMAL(38, 10),
                category_name VARCHAR,
                listing_type VARCHAR
            )
            """
        )
        connection.executemany(
            "INSERT INTO staging_order_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    row.order_id, row.order_date, row.sku, row.quantity, row.line_amount,
                    row.order_status, row.order_item_id, row.listing_id, row.sale_fee, row.shipping_cost,
                    row.tax_amount, row.discount_amount, row.refund_amount, row.cogs,
                    row.category_name, row.listing_type,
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
                "category_name": row.category_name,
                "listing_type": row.listing_type,
                "mapped_fields": list(row.mapped_fields),
            }
            for row in staged
        ]
    return result
