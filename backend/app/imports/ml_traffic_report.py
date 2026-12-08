"""Relatório "Métricas do desempenho dos seus produtos" do Mercado Livre (visitas, intenção de compra e vendas da conta).

Onde exportar: Métricas › Desempenho dos produtos › Exportar. O arquivo vem em duas formas, reconhecidas pelo
cabeçalho (o nome do arquivo não importa):

- por dia: primeira coluna ``Data`` (08/11/26), com unidades e vendas brutas;
- por mês: primeira coluna ``Mês`` (Janeiro, Fevereiro...), sem unidades nem vendas brutas.

O período vem escrito na terceira linha ("de 8 de novembro de 2026 até 8 de dezembro de 2026"); é dele que sai o
ano dos meses. A linha "Valores totais do período" é ignorada (o total sai da soma das linhas).

Cuidados que o leitor trata:
- O último dia do período é o dia da exportação: visitas e vendas param na hora em que o arquivo foi gerado (o
  Mercado Livre avisa das visitas; as vendas também vêm menores, conferido contra o relatório de Vendas). Esse dia (ou
  o mês que o contém) fica marcado como incompleto, não entra na conversão e não substitui uma versão completa já
  publicada; uma exportação mais nova o completa.
- A coluna "Vendas brutas" vem rotulada como ARS em contas brasileiras; os valores são em reais (a prévia confere
  dia a dia contra o relatório de Vendas quando ele está publicado).
- Coluna ausente fica indisponível (None), nunca zero. O relatório mensal não traz unidades nem vendas brutas.
- O Mercado Livre conta cada produto de um pacote como uma venda: "Quantidade de vendas" é maior que o número de
  pedidos do relatório de Vendas. A conversão usada aqui é a dele (vendas ÷ visitas únicas).
"""

from __future__ import annotations

import calendar
import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from openpyxl import load_workbook

SOURCE_VERSION = "ml_desempenho_produtos/v1"
TITLE = "metricas do desempenho dos seus produtos"
MONTHS = ("janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")
MAX_BYTES = 20 * 1024 * 1024

# chave normalizada do cabeçalho (sem acento, minúsculas, sem o "(BRL)"/"(ARS)") → campo
COLUMNS = {
    "visitas unicas": "visits_unique",
    "total de visitas": "visits_total",
    "curtir": "likes",
    "visitas unicas com intencao de compra": "intent_visitors",
    "unidades com intencao de compra": "intent_units",
    "quantidade de intencoes de compra": "intent_count",
    "valor bruto de intencao de compra": "intent_value",
    "quantidade de vendas": "sales_count",
    "compradores unicos": "buyers",
    "unidades vendidas": "units",
    "vendas brutas": "gross",
}
METRICS = tuple(COLUMNS.values())
MONEY = ("intent_value", "gross")


class MlTrafficReportError(ValueError):
    """Arquivo não é o relatório de desempenho dos produtos ou está ilegível."""


@dataclass
class TrafficReport:
    file_name: str
    file_hash: str
    sheet: str
    grain: str  # "day" | "month"
    period_start: date
    period_end: date
    rows: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    columns_missing: list[str] = field(default_factory=list)


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\(.*?\)", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _period(text: str) -> tuple[date, date] | None:
    found = re.search(r"de (\d{1,2}) de ([a-z]+) de (\d{4}) ate (\d{1,2}) de ([a-z]+) de (\d{4})", _key(text))
    if not found:
        return None
    d1, m1, y1, d2, m2, y2 = found.groups()
    if m1 not in MONTHS or m2 not in MONTHS:
        return None
    return date(int(y1), MONTHS.index(m1) + 1, int(d1)), date(int(y2), MONTHS.index(m2) + 1, int(d2))


def _number(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    text = str(value).strip().replace("R$", "").replace(" ", "")
    if not text or text in ("-", "—"):
        return None
    if "%" in text:
        return None
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def _day(value: Any) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    found = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})", str(value or "").strip())
    if not found:
        return None
    d, m, y = (int(x) for x in found.groups())
    try:
        return date(2000 + y if y < 100 else y, m, d)
    except ValueError:
        return None


def _find(content: bytes) -> tuple[Any, Any, int, list[Any], tuple[date, date] | None] | None:
    """Aba, linha do cabeçalho (1-based) e período escrito no topo."""
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        top = list(sheet.iter_rows(max_row=12, values_only=True))
        if not top or not any(_key(v) == TITLE for v in (top[0] or ()) if v is not None):
            continue
        period = None
        for row in top[:6]:
            for value in row or ():
                if isinstance(value, str) and period is None:
                    period = _period(value)
        for index, row in enumerate(top, start=1):
            keys = [_key(v) for v in row or ()]
            if keys and keys[0] in ("data", "mes") and "visitas unicas" in keys:
                return workbook, sheet, index, list(row), period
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


def parse(content: bytes, file_name: str) -> TrafficReport:
    if len(content) > MAX_BYTES:
        raise MlTrafficReportError("Arquivo grande demais para o relatório de desempenho dos produtos.")
    found = _find(content)
    if found is None:
        raise MlTrafficReportError("Não é o relatório Métricas do desempenho dos seus produtos do Mercado Livre.")
    workbook, sheet, header_row, header, period = found
    try:
        if period is None:
            raise MlTrafficReportError(
                "O período escrito no topo do relatório (\"de ... até ...\") não foi encontrado: exporte de novo "
                "sem editar o arquivo."
            )
        keys = [_key(v) for v in header]
        grain = "day" if keys[0] == "data" else "month"
        cols = {name: keys.index(key) for key, name in COLUMNS.items() if key in keys}
        if "visits_unique" not in cols or "sales_count" not in cols:
            raise MlTrafficReportError("Faltam as colunas Visitas únicas ou Quantidade de vendas.")
        report = TrafficReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
                               grain=grain, period_start=period[0], period_end=period[1])
        report.columns_missing = [name for name in METRICS if name not in cols]
        raw_gross = next((str(v) for v in header if _key(v) == "vendas brutas"), "")
        if "ARS" in raw_gross.upper():
            report.warnings.append(
                "O Mercado Livre rotula a coluna Vendas brutas como ARS; os valores são em reais e foram lidos como R$."
            )
        start, end = period
        year, previous_month = start.year, start.month
        for number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
            first = row[0] if row else None
            if first in (None, "") or _key(first).startswith("valores totais"):
                continue
            if grain == "day":
                day = _day(first)
                if day is None:
                    report.quarantine.append({"source_row": number, "reason_code": "data_ilegivel",
                                              "message": f"Data ilegível: {str(first)[:20]}"})
                    continue
                days_covered = 1
                partial = day >= end  # dia da exportação
            else:
                month_key = _key(first)
                if month_key not in MONTHS:
                    report.quarantine.append({"source_row": number, "reason_code": "mes_ilegivel",
                                              "message": f"Mês ilegível: {str(first)[:20]}"})
                    continue
                month = MONTHS.index(month_key) + 1
                if month < previous_month:
                    year += 1
                previous_month = month
                day = date(year, month, 1)
                last = date(year, month, calendar.monthrange(year, month)[1])
                first_day, last_day = max(day, start), min(last, end)
                days_covered = (last_day - first_day).days + 1
                partial = last >= end  # o mês que contém o dia da exportação fica incompleto
            if day < start or day > end:
                report.quarantine.append({"source_row": number, "reason_code": "fora_do_periodo",
                                          "message": f"{day.isoformat()} fora do período do relatório."})
                continue
            values = {name: _number(row[index]) if index < len(row) else None for name, index in cols.items()}
            record: dict[str, Any] = {
                "grain": grain, "period_date": day.isoformat(), "days_covered": days_covered,
                "days_in_period": 1 if grain == "day" else calendar.monthrange(day.year, day.month)[1],
                "partial": partial, "source_row": number, "natural_key": f"trafego|{grain}|{day.isoformat()}",
            }
            for name in METRICS:
                value = values.get(name)
                record[name] = None if value is None else str(value)
            report.rows.append(record)
        if not report.rows:
            raise MlTrafficReportError("Nenhuma linha de dia ou mês legível no relatório.")
        if any(r["partial"] for r in report.rows):
            when = end.strftime("%d/%m/%Y")
            report.warnings.append(
                f"{when} é o dia da exportação: visitas e vendas desse dia param na hora em que o arquivo foi gerado. "
                + ("Esse dia" if grain == "day" else "O mês que o contém")
                + " fica marcado como incompleto, fora da conversão, e não substitui uma versão completa já publicada."
            )
        if grain == "month":
            report.warnings.append("O relatório por mês não traz unidades nem vendas brutas: elas ficam indisponíveis.")
        return report
    finally:
        workbook.close()


def summary(report: TrafficReport) -> dict[str, Any]:
    visits = sum((Decimal(r["visits_unique"]) for r in report.rows if r["visits_unique"]), Decimal(0))
    sales = sum((Decimal(r["sales_count"]) for r in report.rows if r["sales_count"]), Decimal(0))
    full = [r for r in report.rows if not r["partial"] and r["visits_unique"] and r["sales_count"]]
    full_visits = sum((Decimal(r["visits_unique"]) for r in full), Decimal(0))
    full_sales = sum((Decimal(r["sales_count"]) for r in full), Decimal(0))
    gross_values = [Decimal(r["gross"]) for r in report.rows if r.get("gross") is not None]
    return {
        "detected": "ml_traffic",
        "label": "Desempenho dos produtos — visitas e conversão da conta (" + ("por dia" if report.grain == "day" else "por mês") + ")",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "grain": report.grain,
        "currency_code": "BRL",
        "period": {"from": report.period_start.isoformat(), "to": report.period_end.isoformat()},
        "rows_read": len(report.rows) + len(report.quarantine),
        "rows_valid": len(report.rows),
        "rows_quarantined": len(report.quarantine),
        "visits_unique": str(visits),
        "sales_count": str(sales),
        "gross": str(sum(gross_values, Decimal(0))) if gross_values else None,
        "conversion_pct": None if not full_visits else str((full_sales * 100 / full_visits).quantize(Decimal("0.01"))),
        "columns_missing": report.columns_missing,
        "warnings": list(report.warnings),
    }
