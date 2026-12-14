"""Camada Bronze: Ingestão de arquivos brutos sem modificação da fonte.

Lê CSV, XLSX (com detecção de tabelas e abas) e PDF tabular digital,
calcula SHA-256 e preserva linhagem linha a linha.
"""

from __future__ import annotations

import csv
import hashlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import openpyxl
import pdfplumber


@dataclass(frozen=True, slots=True)
class RawRecord:
    row_number: int
    data: dict[str, Any]
    sheet_or_page: str
    file_hash: str


@dataclass(frozen=True, slots=True)
class BronzeExtractionResult:
    file_path: str
    file_hash: str
    dataset_name: str
    headers: list[str]
    records: list[RawRecord]
    total_records: int
    warnings: list[str] = field(default_factory=list)


def compute_sha256(file_path: Path) -> str:
    hasher = hashlib.sha256()
    with file_path.open("rb") as f:
        while chunk := f.read(65536):
            hasher.update(chunk)
    return hasher.hexdigest()


class BronzeIngestionEngine:
    """Ingere fontes brutas e gera lote Bronze imutável."""

    @classmethod
    def read_csv(
        cls,
        file_path: str | Path,
        delimiter: str | None = None,
        encoding: str = "utf-8-sig",
    ) -> BronzeExtractionResult:
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"Arquivo não encontrado: {path}")

        file_hash = compute_sha256(path)
        warnings: list[str] = []

        # Auto-detect delimiter if not specified
        if delimiter is None:
            with path.open("r", encoding=encoding, errors="replace") as f:
                sample = f.read(4096)
                try:
                    dialect = csv.Sniffer().sniff(sample, delimiters=";,|\t")
                    delimiter = dialect.delimiter
                except csv.Error:  # amostra sem delimitador reconhecível
                    delimiter = ";" if ";" in sample else ","

        records: list[RawRecord] = []
        with path.open("r", encoding=encoding, errors="replace", newline="") as f:
            reader = csv.DictReader(f, delimiter=delimiter)
            headers = [h.strip() for h in (reader.fieldnames or [])]
            for idx, row in enumerate(reader, start=2):
                cleaned_row = {k.strip(): (v.strip() if v is not None else "") for k, v in row.items()}
                records.append(
                    RawRecord(
                        row_number=idx,
                        data=cleaned_row,
                        sheet_or_page="default",
                        file_hash=file_hash,
                    )
                )

        return BronzeExtractionResult(
            file_path=str(path),
            file_hash=file_hash,
            dataset_name=path.stem,
            headers=headers,
            records=records,
            total_records=len(records),
            warnings=warnings,
        )

    @classmethod
    def read_excel(
        cls,
        file_path: str | Path,
        sheet_name: str | None = None,
    ) -> BronzeExtractionResult:
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"Arquivo não encontrado: {path}")

        file_hash = compute_sha256(path)
        wb = openpyxl.load_workbook(path, data_only=True, read_only=False)
        warnings: list[str] = []

        active_sheet_name = sheet_name or wb.sheetnames[0]
        sheet = wb[active_sheet_name]

        # Verificar se existem ListObjects / Tabelas Nomeadas no Excel
        named_tables = sheet.tables
        rows_data: list[list[Any]] = []

        if named_tables:
            # Pega a primeira tabela estruturada
            table = next(iter(named_tables.values()))
            ref = table.ref  # ex: "A1:G50"
            for row in sheet[ref]:
                rows_data.append([cell.value for cell in row])
        else:
            for row in sheet.iter_rows(values_only=True):
                if any(cell is not None for cell in row):
                    rows_data.append(list(row))

        wb.close()

        if not rows_data:
            return BronzeExtractionResult(
                file_path=str(path),
                file_hash=file_hash,
                dataset_name=path.stem,
                headers=[],
                records=[],
                total_records=0,
                warnings=["Planilha vazia"],
            )

        raw_headers = [str(c).strip() if c is not None else f"col_{i}" for i, c in enumerate(rows_data[0])]
        records: list[RawRecord] = []
        for row_idx, row in enumerate(rows_data[1:], start=2):
            row_dict = {
                raw_headers[i]: (str(val).strip() if val is not None else "")
                for i, val in enumerate(row)
                if i < len(raw_headers)
            }
            records.append(
                RawRecord(
                    row_number=row_idx,
                    data=row_dict,
                    sheet_or_page=active_sheet_name,
                    file_hash=file_hash,
                )
            )

        return BronzeExtractionResult(
            file_path=str(path),
            file_hash=file_hash,
            dataset_name=path.stem,
            headers=raw_headers,
            records=records,
            total_records=len(records),
            warnings=warnings,
        )

    @classmethod
    def read_pdf(
        cls,
        file_path: str | Path,
    ) -> BronzeExtractionResult:
        """Extração de tabelas em PDFs digitais via pdfplumber com preview e linhagem."""
        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"Arquivo não encontrado: {path}")

        file_hash = compute_sha256(path)
        records: list[RawRecord] = []
        headers: list[str] = []
        warnings: list[str] = []

        with pdfplumber.open(path) as pdf:
            row_counter = 1
            for page_idx, page in enumerate(pdf.pages, start=1):
                extracted_tables = page.extract_tables()
                for table in extracted_tables:
                    if not table or len(table) < 2:
                        continue
                    if not headers:
                        headers = [str(c).strip() if c else f"col_{i}" for i, c in enumerate(table[0])]
                    for row in table[1:]:
                        if not any(cell for cell in row):
                            continue
                        row_dict = {
                            headers[i]: (str(cell).strip() if cell else "")
                            for i, cell in enumerate(row)
                            if i < len(headers)
                        }
                        records.append(
                            RawRecord(
                                row_number=row_counter,
                                data=row_dict,
                                sheet_or_page=f"page_{page_idx}",
                                file_hash=file_hash,
                            )
                        )
                        row_counter += 1

        if not records:
            warnings.append("Nenhuma tabela estruturada identificada automaticamente no PDF.")

        return BronzeExtractionResult(
            file_path=str(path),
            file_hash=file_hash,
            dataset_name=path.stem,
            headers=headers,
            records=records,
            total_records=len(records),
            warnings=warnings,
        )
