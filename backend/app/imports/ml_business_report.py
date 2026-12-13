"""Relatório "Evolução do negócio" do Mercado Livre (Métricas › Evolução do negócio › Exportar).

Três abas, todas lidas pelo cabeçalho (o nome do arquivo não importa):

- ``Negócio``: um mês por linha, com visitas, compradores únicos, novos × existentes, vendas, ticket, conversão,
  cancelamentos e devoluções;
- ``Vendas por faixa de preço``: compradores, vendas brutas e conversão por faixa, no período todo;
- ``Vendas por tipo de comprador``: novos × frequentes, no período todo.

Só números agregados: o relatório não traz nenhum dado de comprador identificável.

Cuidados que o leitor trata:
- O período vem escrito na terceira linha ("de 1 de janeiro de 2026 até 30 de novembro de 2026"); é dele que sai
  o ano dos meses. Meses depois do fim do período vêm zerados no arquivo (dezembro, num arquivo de novembro): são
  ignorados e avisados, nunca gravados como zero.
- A linha de total da aba ``Negócio`` soma taxas mensais (a de recompra chega a 0,17) e compradores únicos de meses
  diferentes: fica fora. Nas outras duas abas a linha de total (rótulo vazio ou "0") também fica fora.
- ``Taxa de recompra`` vem arredondada a 2 casas (0,01 para 0,67%): a taxa usada é recalculada de compradores
  existentes ÷ compradores únicos; a do arquivo fica guardada como ``repurchase_rate_reported``.
- ``Média de vendas por comprador`` repete ``Valor médio por venda`` em exportações conferidas: quando as duas colunas
  são iguais em todos os meses, a repetida não é gravada e o motivo é avisado.
- Compradores por faixa de preço somam mais que os compradores únicos (o mesmo comprador compra em várias faixas):
  não são partição.
- Célula em branco fica indisponível (None), nunca zero.
"""

from __future__ import annotations

import calendar
import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from openpyxl import load_workbook

from backend.app.imports import base_profile
from backend.app.imports.quarantine import reasons as quarantine_reasons

SOURCE_VERSION = "ml_evolucao_negocio/v1"
MAX_BYTES = 20 * 1024 * 1024
MONTHS = ("janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")
TITLE = "metricas de negocio"
BANDS_SHEET = "vendas por faixa de preco"
TYPES_SHEET = "vendas por tipo de comprador"

MONTH_COLUMNS = {
    "visitas": "visits",
    "compradores unicos": "unique_buyers",
    "media de vendas por comprador": "avg_sales_per_buyer",
    "novos compradores": "new_buyers",
    "compradores existentes": "existing_buyers",
    "taxa de recompra": "repurchase_rate_reported",
    "quantidade de vendas": "sales_count",
    "unidades vendidas": "units",
    "vendas brutas": "gross",
    "conversao": "conversion_pct",
    "valor medio por venda": "avg_ticket",
    "preco medio por unidade": "avg_unit_price",
    "quantidade de vendas canceladas": "canceled_count",
    "valor de vendas canceladas": "canceled_value",
    "quantidade de vendas devolvidas": "returned_count",
    "valor de vendas devolvidas": "returned_value",
}
BAND_COLUMNS = {
    "compradores": "buyers", "% de compradores": "buyers_pct", "vendas brutas": "gross", "conversao": "conversion_pct",
}
TYPE_COLUMNS = {
    "quantidade de compradores": "buyers", "% de compradores": "buyers_pct", "vendas brutas": "gross",
    "% de participacao nas vendas": "sales_share_pct", "conversao": "conversion_pct",
}
# Campos que o arquivo traz em "x,yy%": viram pontos percentuais (3,22% → "3.22").
PERCENT_FIELDS = {"conversion_pct", "buyers_pct", "sales_share_pct"}
CORE_MONTH_COLUMNS = ("visits", "unique_buyers", "sales_count", "gross")


class MlBusinessReportError(ValueError):
    """Arquivo não é o relatório Evolução do negócio ou está ilegível."""


@dataclass
class BusinessReport:
    file_name: str
    file_hash: str
    sheet: str
    period_start: date
    period_end: date
    rows: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    columns_missing: list[str] = field(default_factory=list)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\(.*?\)", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _period(text: str) -> tuple[date, date] | None:
    found = re.search(r"de (\d{1,2}) de ([a-z]+) de (\d{4}) (?:ate|a) (\d{1,2}) de ([a-z]+) de (\d{4})", _key(text))
    if not found:
        return None
    d1, m1, y1, d2, m2, y2 = found.groups()
    if m1 not in MONTHS or m2 not in MONTHS:
        return None
    try:
        return date(int(y1), MONTHS.index(m1) + 1, int(d1)), date(int(y2), MONTHS.index(m2) + 1, int(d2))
    except ValueError:
        return None


def _number(value: Any) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    text = str(value).strip().replace("R$", "").replace("%", "").replace(" ", "")
    if not text or text in ("-", "—"):
        return None
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def _text(value: Decimal | None) -> str | None:
    return None if value is None else str(value)


def _first_text_period(sheet: Any) -> tuple[date, date] | None:
    for row in sheet.iter_rows(max_row=6, values_only=True):
        for value in row or ():
            if isinstance(value, str):
                found = _period(value)
                if found:
                    return found
    return None


def _find_header(sheet: Any, first_key: str, must_have: str | None = None) -> tuple[int, list[Any]] | None:
    for index, row in enumerate(sheet.iter_rows(max_row=15, values_only=True), start=1):
        keys = [_key(v) for v in row or ()]
        if keys and keys[0] == first_key and (must_have is None or must_have in keys):
            return index, list(row)
    return None


def _find(content: bytes) -> tuple[Any, Any, int, list[Any]] | None:
    """Aba ``Negócio`` (título "Métricas de negócio" e cabeçalho que começa em Mês)."""
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        top = list(sheet.iter_rows(max_row=1, values_only=True))
        if not top or _key((top[0] or (None,))[0]) != TITLE:
            continue
        header = _find_header(sheet, "mes", "compradores unicos")
        if header is not None:
            return workbook, sheet, header[0], header[1]
    workbook.close()
    return None


def detect(content: bytes, file_name: str) -> bool:
    if not file_name.lower().endswith((".xlsx", ".xlsm")):
        return False
    try:
        found = _find(content)
    except Exception:  # noqa: BLE001 - arquivo de outro tipo não é este relatório
        return False
    if found is None:
        return False
    found[0].close()
    return True


def _label(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _is_total_label(label: str) -> bool:
    return label in ("", "0")


def _remember_columns(report: BusinessReport, header: list[Any], read: dict[str, int]) -> None:
    """Cada aba tem o próprio cabeçalho; o perfil junta as colunas lidas e as do arquivo."""
    columns_read, every = base_profile.file_columns(header, read)
    for name, label in columns_read.items():
        report.columns_read.setdefault(name, label)
    report.file_columns.extend(name for name in every if name not in report.file_columns)


def _parse_months(report: BusinessReport, sheet: Any, header_row: int, header: list[Any]) -> None:
    keys = [_key(v) for v in header]
    cols = {name: keys.index(key) for key, name in MONTH_COLUMNS.items() if key in keys}
    report.columns_missing = [name for name in MONTH_COLUMNS.values() if name not in cols]
    _remember_columns(report, header, {**cols, "period_date": 0})
    missing_core = [name for name in CORE_MONTH_COLUMNS if name not in cols]
    if missing_core:
        raise MlBusinessReportError("Faltam colunas essenciais na aba Negócio: " + ", ".join(missing_core) + ".")
    start, end = report.period_start, report.period_end
    year, previous = start.year, start.month
    ignored: list[str] = []
    months: list[dict[str, Any]] = []
    for number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
        first = row[0] if row else None
        if _is_total_label(_label(first)):
            continue  # linha de total: soma taxas e compradores de meses diferentes
        month_key = _key(first)
        if month_key not in MONTHS:
            report.quarantine.append({"source_row": number, "reason_code": "mes_ilegivel",
                                      "message": f"Mês ilegível: {_label(first)[:20]}"})
            continue
        month = MONTHS.index(month_key) + 1
        if month < previous:
            year += 1
        previous = month
        first_day = date(year, month, 1)
        days_in_month = calendar.monthrange(year, month)[1]
        last_day = date(year, month, days_in_month)
        values = {name: _number(row[index]) if index < len(row) else None for name, index in cols.items()}
        if first_day > end:
            if any(v not in (None, 0) for v in values.values()):
                report.quarantine.append({"source_row": number, "reason_code": "fora_do_periodo",
                                          "message": f"{_label(first)} fica depois do fim do período e traz valores."})
            else:
                ignored.append(_label(first))
            continue
        covered = (min(last_day, end) - max(first_day, start)).days + 1
        record: dict[str, Any] = {
            "grain": "month", "period_date": first_day.isoformat(), "days_covered": covered,
            "days_in_month": days_in_month, "partial": covered < days_in_month, "source_row": number,
            "natural_key": f"negocio|month|{first_day.isoformat()}", "label": _label(first),
        }
        for name in MONTH_COLUMNS.values():
            record[name] = _text(values.get(name))
        unique, existing = values.get("unique_buyers"), values.get("existing_buyers")
        record["repurchase_pct"] = (
            str((existing * 100 / unique).quantize(Decimal("0.0001"))) if unique and existing is not None else None
        )
        months.append(record)
    if not months:
        raise MlBusinessReportError("Nenhuma linha de mês legível na aba Negócio.")
    if ignored:
        report.warnings.append(
            f"{', '.join(ignored)} vem zerado no arquivo (o período termina em {end.strftime('%d/%m/%Y')}) e foi "
            "ignorado: não é gravado como zero."
        )
    if any(m["partial"] for m in months):
        report.warnings.append(
            "Há mês incompleto no período: ele fica marcado como incompleto e não substitui uma versão completa já publicada."
        )
    _check_months(report, months)
    report.rows.extend(months)


def _check_months(report: BusinessReport, months: list[dict[str, Any]]) -> None:
    repeated = [m for m in months if m["avg_sales_per_buyer"] is not None and m["avg_ticket"] is not None]
    if repeated and len(repeated) == len(months) and all(Decimal(m["avg_sales_per_buyer"]) == Decimal(m["avg_ticket"]) for m in repeated):
        for month in months:
            month.pop("avg_sales_per_buyer", None)
        report.warnings.append(
            "A coluna Média de vendas por comprador repete o Valor médio por venda em todos os meses deste arquivo e não "
            "foi gravada. Valor por comprador = vendas brutas ÷ compradores únicos (calcule na consulta)."
        )
    for month in months:
        unique, new, existing = month["unique_buyers"], month["new_buyers"], month["existing_buyers"]
        if unique is not None and new is not None and existing is not None and Decimal(new) + Decimal(existing) != Decimal(unique):
            report.warnings.append(
                f"{month['label']}: novos + existentes ({Decimal(new) + Decimal(existing)}) não fecham com compradores "
                f"únicos ({unique})."
            )
        visits, sales, conversion = month["visits"], month["sales_count"], month["conversion_pct"]
        if visits and sales is not None and conversion is not None and Decimal(visits) > 0:
            computed = Decimal(sales) * 100 / Decimal(visits)
            if abs(computed - Decimal(conversion)) > Decimal("0.05"):
                report.warnings.append(
                    f"{month['label']}: conversão do arquivo ({conversion}%) difere de vendas ÷ visitas ({computed.quantize(Decimal('0.01'))}%)."
                )


def _parse_composition(
    report: BusinessReport, sheet: Any, *, grain: str, first_key: str, columns: dict[str, str], label_field: str,
) -> None:
    header = _find_header(sheet, first_key)
    if header is None:
        return
    header_row, cells = header
    keys = [_key(v) for v in cells]
    cols = {name: keys.index(key) for key, name in columns.items() if key in keys}
    _remember_columns(report, cells, {**cols, label_field: 0})
    period = _first_text_period(sheet) or (report.period_start, report.period_end)
    start, end = period
    for number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
        label = _label(row[0] if row else None)
        if _is_total_label(label):
            continue
        record: dict[str, Any] = {
            "grain": grain, label_field: label, "period_start": start.isoformat(), "period_end": end.isoformat(),
            "period_date": end.isoformat(), "source_row": number,
            "natural_key": f"negocio|{grain}|{start.isoformat()}|{end.isoformat()}|{label}",
        }
        for name in columns.values():
            index = cols.get(name)
            record[name] = _text(_number(row[index])) if index is not None and index < len(row) else None
        report.rows.append(record)


def parse(content: bytes, file_name: str) -> BusinessReport:
    if len(content) > MAX_BYTES:
        raise MlBusinessReportError("Arquivo grande demais para o relatório Evolução do negócio.")
    found = _find(content)
    if found is None:
        raise MlBusinessReportError("Não é o relatório Evolução do negócio do Mercado Livre.")
    workbook, sheet, header_row, header = found
    try:
        period = _first_text_period(sheet)
        if period is None:
            raise MlBusinessReportError(
                "O período escrito no topo do relatório (\"de ... até ...\") não foi encontrado: exporte de novo "
                "sem editar o arquivo."
            )
        report = BusinessReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
                                period_start=period[0], period_end=period[1])
        _parse_months(report, sheet, header_row, header)
        for other in workbook.worksheets:
            title = _key(other.title)
            if title == BANDS_SHEET:
                _parse_composition(report, other, grain="price_band", first_key="faixa de precos",
                                   columns=BAND_COLUMNS, label_field="band")
            elif title == TYPES_SHEET:
                _parse_composition(report, other, grain="buyer_type", first_key="tipo de compradores",
                                   columns=TYPE_COLUMNS, label_field="buyer_type")
        bands = [Decimal(r["buyers"]) for r in report.rows if r["grain"] == "price_band" and r.get("buyers")]
        kinds = [Decimal(r["buyers"]) for r in report.rows if r["grain"] == "buyer_type" and r.get("buyers")]
        if bands and kinds and sum(bands) > sum(kinds):
            report.warnings.append(
                f"Compradores por faixa de preço somam {sum(bands)} e os compradores únicos do período são {sum(kinds)}: "
                "o mesmo comprador aparece em mais de uma faixa. Não use a soma das faixas como total de compradores."
            )
        return report
    finally:
        workbook.close()


def summary(report: BusinessReport) -> dict[str, Any]:
    months = [r for r in report.rows if r["grain"] == "month"]
    full = [m for m in months if not m["partial"] and m.get("unique_buyers") is not None]
    last = full[-1] if full else None
    return {
        "detected": "ml_business_evolution",
        "label": "Evolução do negócio — compradores, recompra e vendas por mês",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "currency_code": "BRL",
        "period": {"from": report.period_start.isoformat(), "to": report.period_end.isoformat()},
        "rows_read": len(report.rows) + len(report.quarantine),
        "rows_valid": len(report.rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": quarantine_reasons(report.quarantine),
        "months": len(months),
        "price_bands": sum(1 for r in report.rows if r["grain"] == "price_band"),
        "buyer_types": sum(1 for r in report.rows if r["grain"] == "buyer_type"),
        "partial_months": [m["period_date"] for m in months if m["partial"]],
        "last_complete_month": None if last is None else last["period_date"],
        "unique_buyers_last_month": None if last is None else last["unique_buyers"],
        "repurchase_pct_last_month": (
            None if last is None or last["repurchase_pct"] is None
            else str(Decimal(last["repurchase_pct"]).quantize(Decimal("0.01")))
        ),
        "columns_missing": report.columns_missing,
        "warnings": list(report.warnings),
    }
