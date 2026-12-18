"""Leitura comum das planilhas do Mercado Livre, como vieram ou tratadas como Tabela do Excel.

O vendedor pode entregar o relatório como o Mercado Livre exportou ou depois de "Formatar como Tabela" (Ctrl+T),
apagar as linhas de título e converter texto em número. A Tabela ajuda: o cabeçalho e o fim dos dados ficam
declarados no próprio arquivo. Ela traz quatro armadilhas, tratadas aqui uma vez para todos os leitores:

- **Linha de totais** da Tabela: é conferência, nunca dado. Fica fora da leitura (uma venda chamada "Total" não existe).
- **Percentual convertido em número:** o Excel guarda 4,16% como 0,0416 com formato "%". A leitura devolve 4.16
  (pontos percentuais), o mesmo que o texto "4,16%" do arquivo original. Formato com ``%`` entre aspas é texto
  literal (o valor já está em pontos) e não é convertido.
- **Filtro aplicado:** o arquivo guarda todas as linhas, inclusive as escondidas pelo filtro. Todas são lidas e o
  aviso diz isso: filtro de tela não é exclusão de dado.
- **Nomes repetidos:** o Excel renomeia a segunda coluna "Unidades" para "Unidades2". Os leitores usam a primeira
  ocorrência de cada nome, então a renomeação não muda o que é lido.

O modo ``read_only`` do openpyxl (usado para ler arquivos grandes em fluxo) não carrega as Tabelas; elas são lidas
do próprio xlsx: as relações de cada aba apontam para ``xl/tables/*.xml``. A aba em si nunca é carregada aqui, e cada
parte lida tem teto de tamanho.

Duas armadilhas do próprio arquivo exportado, também tratadas aqui uma vez (``open_workbook``, ``formula_columns``):

- **Área declarada menor que os dados:** o modo de fluxo lê só até a área que a aba declara (``<dimension>``). A
  exportação de dez/2026 do Desempenho dos produtos declara ``A1:J203`` com dados até a coluna N, e Compradores únicos,
  Unidades vendidas e Vendas brutas sumiam sem erro.
- **Total por fórmula:** a linha de totais vem como ``SUM(...)`` com um valor guardado que não é a soma ("56"). O app não
  recalcula fórmula; uma soma das próprias linhas também não é conferência independente.
"""

from __future__ import annotations

import io
import posixpath
import re
import unicodedata
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any
from xml.etree import ElementTree

from openpyxl import load_workbook
from openpyxl.utils.cell import range_boundaries
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula

MAX_PART_BYTES = 2 * 1024 * 1024  # workbook, rels e definições de Tabela são pequenos; acima disso não é planilha
NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}
_QUOTED = re.compile(r'"[^"]*"|\\.')
HUNDRED = Decimal(100)


@dataclass(frozen=True)
class Region:
    """Uma Tabela do Excel: onde está o cabeçalho e onde terminam os dados (sem a linha de totais)."""

    sheet: str
    name: str
    header_row: int
    first_col: int
    last_col: int
    last_row: int
    totals_rows: int
    filtered: bool


def _read_part(archive: zipfile.ZipFile, name: str) -> ElementTree.Element | None:
    try:
        info = archive.getinfo(name)
    except KeyError:
        return None
    if info.file_size > MAX_PART_BYTES:
        return None
    return ElementTree.fromstring(archive.read(info))


TABLE_REL = "/table"


def _rels(archive: zipfile.ZipFile, part: str) -> dict[str, tuple[str, str]]:
    """Relações de uma parte do xlsx: id → (caminho, tipo)."""
    folder, base = posixpath.split(part)
    tree = _read_part(archive, posixpath.join(folder, "_rels", base + ".rels"))
    if tree is None:
        return {}
    out: dict[str, tuple[str, str]] = {}
    for rel in tree.findall("rel:Relationship", NS):
        target = rel.get("Target") or ""
        path = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(folder, target))
        out[rel.get("Id") or ""] = (path, rel.get("Type") or "")
    return out


def _read_every_column(sheet: Any) -> None:
    """Faz o modo de fluxo ler cada linha até a última célula que existe, e não até a área que a aba declara."""
    reset = getattr(sheet, "reset_dimensions", None)
    if callable(reset):
        reset()


def open_workbook(content: bytes) -> Any:
    """Planilha aberta em fluxo (somente leitura, valores guardados no arquivo, sem executar fórmula nem macro).

    Cada aba é lida até a última célula real. Com isso a linha tem a largura do que traz: coluna além do fim da linha é
    vazia, e os leitores já tratam assim (``row[i] if i < len(row) else None``).
    """
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        _read_every_column(sheet)
    return workbook


def formula_columns(content: bytes, sheet: str, row: int) -> set[int]:
    """Posições (a partir de 0) das células da linha ``row`` da aba ``sheet`` que são fórmulas.

    Com valores guardados (``data_only``) uma fórmula aparece como o último resultado gravado no arquivo, que pode não
    ser o resultado dela. Para saber se a célula é fórmula a aba é relida em fluxo sem ``data_only``, até a linha pedida.
    Serve para linhas de controle de planilhas pequenas (linha de totais); não lê a aba inteira de novo para dados.
    """
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=False)
    try:
        if sheet not in workbook.sheetnames:
            return set()
        worksheet = workbook[sheet]
        _read_every_column(worksheet)
        for values in worksheet.iter_rows(min_row=row, max_row=row, values_only=True):
            return {
                index for index, value in enumerate(values)
                if isinstance(value, (ArrayFormula, DataTableFormula))
                or (isinstance(value, str) and value.startswith("="))
            }
        return set()
    finally:
        workbook.close()


def regions(content: bytes) -> list[Region]:
    """Tabelas do Excel no arquivo, por aba. Arquivo sem Tabela (ou que não é xlsx) devolve lista vazia."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile:
        return []
    found: list[Region] = []
    with archive:
        try:
            workbook = _read_part(archive, "xl/workbook.xml")
            if workbook is None:
                return []
            sheet_paths = _rels(archive, "xl/workbook.xml")
            for sheet in workbook.findall("m:sheets/m:sheet", NS):
                title = sheet.get("name") or ""
                path, _ = sheet_paths.get(sheet.get(f"{{{NS['r']}}}id") or "", ("", ""))
                if not path:
                    continue
                # As Tabelas da aba estão nas relações dela: a aba em si (que pode ter dezenas de MB) não é lida.
                table_paths = [target for target, kind in _rels(archive, path).values() if kind.endswith(TABLE_REL)]
                for table_path in sorted(table_paths):
                    table = _read_part(archive, table_path)
                    if table is None or not table.get("ref"):
                        continue
                    min_col, min_row, max_col, max_row = range_boundaries(table.get("ref") or "")
                    header_rows = int(table.get("headerRowCount", "1") or 1)
                    totals = int(table.get("totalsRowCount", "0") or 0)
                    auto_filter = table.find("m:autoFilter", NS)
                    filtered = auto_filter is not None and auto_filter.find("m:filterColumn", NS) is not None
                    if header_rows < 1 or min_row is None or max_row is None:
                        continue  # Tabela sem linha de cabeçalho: o leitor segue pelo cabeçalho que encontrar
                    found.append(Region(
                        sheet=title, name=table.get("displayName") or table.get("name") or "",
                        header_row=min_row, first_col=min_col or 1, last_col=max_col or 1,
                        last_row=max_row - totals, totals_rows=totals, filtered=filtered,
                    ))
        except (ElementTree.ParseError, KeyError, ValueError, TypeError):
            return []  # xml fora do padrão: lê como planilha comum, sem a ajuda da Tabela
    return found


def find(found: list[Region], sheet: str, header_row: int) -> Region | None:
    """A Tabela que contém o cabeçalho que o leitor achou (o cabeçalho dela ou uma linha dentro dela)."""
    for region in found:
        if region.sheet == sheet and region.header_row <= header_row <= max(region.last_row, region.header_row):
            return region
    return None


TOTAL_LABELS = ("total", "totais", "subtotal", "soma", "grand total")


def is_total_label(value: Any) -> bool:
    """Rótulo de linha de total digitada à mão abaixo dos dados ("Total", "Total geral", "Soma").

    Usado só em colunas de identificador (ID do anúncio, número da venda), onde um dado de verdade nunca é uma palavra
    dessas. Em coluna de texto livre (nome de campanha) não serve: "Total Ofertas" pode ser nome de campanha.
    """
    if not isinstance(value, str):
        return False
    key = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().lower().strip()
    return any(key == label or key.startswith((label + " ", label + ":")) for label in TOTAL_LABELS)


def total_rows_note(count: int) -> str:
    return (f"{count} linha(s) de total abaixo dos dados ficaram fora: total é conferência, não dado "
            "(somar contaria tudo em dobro).")


def is_percent_format(number_format: str | None) -> bool:
    """Formato de percentual de verdade: ``%`` fora de aspas e sem barra de escape (``0.00"%"`` é texto)."""
    if not number_format or "%" not in number_format:
        return False
    return "%" in _QUOTED.sub("", number_format)


def plain(number: Decimal) -> Decimal:
    """Sem zeros à direita e sem notação científica: 4.1600 → 4.16, 100 → 100 (e não 1E+2)."""
    number = number.normalize()
    return number.quantize(Decimal(1)) if number.as_tuple().exponent > 0 else number  # type: ignore[operator]


@dataclass
class SheetReader:
    """Lê as linhas de uma aba com os valores normalizados e conta o que foi convertido, para o aviso."""

    sheet: Any
    region: Region | None = None
    percent_cells: int = 0
    _notes: list[str] = field(default_factory=list)

    def value(self, cell: Any) -> Any:
        value = getattr(cell, "value", None)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return value
        if is_percent_format(getattr(cell, "number_format", None)):
            self.percent_cells += 1
            return plain(Decimal(str(value)) * HUNDRED)  # 0,0416 com formato % → 4,16 pontos percentuais
        return value

    def rows(self, min_row: int, max_row: int | None = None) -> Iterator[tuple[Any, ...]]:
        """Linhas a partir de ``min_row``, parando no fim da Tabela (sem a linha de totais), se houver Tabela."""
        stop = max_row
        if self.region is not None:
            stop = self.region.last_row if stop is None else min(stop, self.region.last_row)
        if stop is not None and stop < min_row:
            return
        for row in self.sheet.iter_rows(min_row=min_row, max_row=stop):
            yield tuple(self.value(cell) for cell in row)

    def notes(self) -> list[str]:
        """Avisos para a prévia: só o que a leitura da Tabela mudou em relação ao arquivo como está na tela."""
        out: list[str] = []
        region = self.region
        if region is not None and region.totals_rows:
            out.append(f"Tabela do Excel “{region.name}”: a linha de totais ficou fora (é conferência, não dado); "
                       f"os dados vão até a linha {region.last_row}.")
        if region is not None and region.filtered:
            out.append("A Tabela está com filtro no Excel. O arquivo guarda todas as linhas, e todas foram lidas: "
                       "filtro de tela não apaga dado. Para tirar linhas, apague-as antes de exportar.")
        if self.percent_cells:
            out.append(f"{self.percent_cells} células de percentual vieram como número (0,0416 = 4,16%) e foram lidas "
                       "em pontos percentuais, como no arquivo original.")
        return out


def reader(content: bytes, sheet: Any, header_row: int, found: list[Region] | None = None) -> SheetReader:
    """Leitor da aba com a Tabela que contém o cabeçalho (se houver)."""
    tables = regions(content) if found is None else found
    return SheetReader(sheet=sheet, region=find(tables, sheet.title, header_row))
