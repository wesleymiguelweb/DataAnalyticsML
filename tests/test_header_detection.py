"""Leitura robusta de planilhas: cabeçalho deslocado, origem e período declarado."""

from __future__ import annotations

from io import BytesIO
from datetime import date

from openpyxl import Workbook
from openpyxl.worksheet.table import Table, TableStyleInfo

from backend.app.imports.service import (
    parse_file,
    period_from_filename,
    period_from_text,
    profile_file,
)


def _csv_bytes(text: str) -> bytes:
    return text.encode("utf-8")


def test_csv_with_title_rows_finds_header_and_period() -> None:
    content = _csv_bytes(
        "Relatório de vendas\n"
        "Período: 01/11/2026 a 30/11/2026\n"
        "\n"
        "Data;Pedido;SKU;Quantidade;Valor\n"
        "01/11/2026;P1;SKU-A;2;40,00\n"
        "\n"
        "02/11/2026;P2;SKU-B;1;20,00\n"
    )

    parsed = parse_file("vendas_2026_11_01-2026_11_30.csv", content)

    assert parsed.header_row_number == 4
    assert parsed.headers == ["Data", "Pedido", "SKU", "Quantidade", "Valor"]
    assert len(parsed.rows) == 2
    assert parsed.source_rows == [5, 7]
    assert parsed.period_from.isoformat() == "2026-11-01"
    assert parsed.period_to.isoformat() == "2026-11-30"
    assert parsed.period_source == "conteúdo do arquivo"
    assert any("Cabeçalho identificado na linha 4" in note for note in parsed.warnings)
    assert any("Período 2026-11-01 a 2026-11-30" in note for note in parsed.warnings)
    assert [record.row_number for record in parsed.bronze_result().records] == [5, 7]


def test_csv_first_row_header_is_kept_and_period_comes_from_filename() -> None:
    content = _csv_bytes(
        "Data;Pedido;SKU;Valor\n"
        "01/11/2026;P1;SKU-A;40,00\n"
    )

    parsed = parse_file("relatorio_2026-11-01_2026-11-30.csv", content)

    assert parsed.header_row_number == 1
    assert parsed.source_rows == [2]
    assert parsed.period_from.isoformat() == "2026-11-01"
    assert parsed.period_to.isoformat() == "2026-11-30"
    assert parsed.period_source == "nome do arquivo"
    assert not any("Cabeçalho identificado" in note for note in parsed.warnings)


def test_xlsx_named_table_keeps_original_row_numbers() -> None:
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Vendas"
    worksheet.append(["Relatório de vendas"])
    worksheet.append(["01 de novembro de 2026 a 30 de novembro de 2026"])
    worksheet.append(["Data", "Pedido", "SKU", "Valor"])
    worksheet.append(["01/11/2026", "P1", "SKU-A", "40,00"])
    worksheet.append(["02/11/2026", "P2", "SKU-B", "20,00"])
    table = Table(displayName="TabelaVendas", ref="A3:D5")
    table.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=False)
    worksheet.add_table(table)
    buffer = BytesIO()
    workbook.save(buffer)

    parsed = parse_file("relatorio.xlsx", buffer.getvalue(), sheet_name="Vendas", table_name="TabelaVendas")

    assert parsed.header_row_number == 3
    assert parsed.headers == ["Data", "Pedido", "SKU", "Valor"]
    assert parsed.source_rows == [4, 5]
    assert parsed.period_from.isoformat() == "2026-11-01"
    assert parsed.period_to.isoformat() == "2026-11-30"
    assert parsed.period_source == "conteúdo do arquivo"
    assert parsed.selected_table == "TabelaVendas"
    assert any("valores salvos em cache" in note for note in parsed.warnings)


def test_profile_file_exposes_header_and_period_metadata() -> None:
    content = _csv_bytes(
        "Título\n"
        "Período 01/11/2026 a 30/11/2026\n"
        "Data;Pedido;SKU;Valor\n"
        "01/11/2026;P1;SKU-A;40,00\n"
    )
    parsed = parse_file("vendas.csv", content)

    profile = profile_file(parsed)

    assert profile["header_row_number"] == 3
    assert profile["period"] == {
        "from": "2026-11-01",
        "to": "2026-11-30",
        "source": "conteúdo do arquivo",
    }
    assert profile["row_count"] == 1


def test_period_parsers_cover_common_report_formats() -> None:
    assert period_from_text("De 28 agosto 2026 até 26 novembro 2026") == (
        date(2026, 8, 28),
        date(2026, 11, 26),
    )
    assert period_from_text("01/11/2026 - 30/11/2026") == (
        date(2026, 11, 1),
        date(2026, 11, 30),
    )
    assert period_from_text("November 1, 2026 to November 30, 2026") == (
        date(2026, 11, 1),
        date(2026, 11, 30),
    )
    assert period_from_filename("relatorio_2026_11_01-2026_11_30.xlsx") == (
        date(2026, 11, 1),
        date(2026, 11, 30),
    )
    assert period_from_filename("sem_periodo.xlsx") is None
    assert period_from_text("apenas uma data 01/11/2026") is None
