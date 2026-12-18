"""Relatório "Métricas do desempenho dos seus produtos" do Mercado Livre (visitas, intenção de compra e vendas da conta).

Onde exportar: Métricas › Desempenho dos produtos › Exportar. O arquivo vem em duas formas, reconhecidas pelo
cabeçalho (o nome do arquivo não importa):

- por dia: primeira coluna ``Data`` (08/11/26), com unidades e vendas brutas;
- por mês: primeira coluna ``Mês`` (Janeiro, Fevereiro...). Exportações antigas vêm sem unidades nem vendas
  brutas; as atuais trazem as duas.

O período vem escrito na terceira linha ("de 8 de novembro de 2026 até 8 de dezembro de 2026"); é dele que sai o
ano dos meses. A linha "Valores totais do período" não vira dado (o total sai da soma das linhas): ela é o controle
de reconciliação. Cada coluna somável preenchida nela é conferida contra a soma das linhas, e diferença vira aviso.

Cuidados que o leitor trata:
- O último dia do período é o dia da exportação: visitas e vendas param na hora em que o arquivo foi gerado (o
  Mercado Livre avisa das visitas; as vendas também vêm menores, conferido contra o relatório de Vendas). Esse dia (ou
  o mês que o contém) fica marcado como incompleto, não entra na conversão e não substitui uma versão completa já
  publicada; uma exportação mais nova o completa.
- A coluna "Vendas brutas" vem rotulada como ARS em contas brasileiras; os valores são em reais (a prévia confere
  dia a dia contra o relatório de Vendas quando ele está publicado).
- Coluna ausente fica indisponível (None), nunca zero.
- No relatório por mês, visitantes com intenção de compra abaixo dos compradores únicos não tem como ser
  comportamento (todo comprador clica em "Comprar agora" ou "Adicionar ao carrinho"): a medida de intenção mudou ou
  deixou de contar parte dos cliques. Os meses assim são avisados; a conversão em vendas não depende dessa medida.
- O Mercado Livre conta cada produto de um pacote como uma venda: "Quantidade de vendas" é maior que o número de
  pedidos do relatório de Vendas. A conversão usada aqui é a dele (vendas ÷ visitas únicas).

Base tratada como Tabela do Excel: o cabeçalho é reconhecido com ou sem o título, a linha de totais da Tabela fica
fora (a linha "Valores totais do período" do Mercado Livre continua sendo o controle de reconciliação) e o período
vem do topo, do que o vendedor informar ou do nome do arquivo. No relatório por dia, sem nenhum deles, o período sai
das datas das linhas; no relatório por mês o ano só existe no período, então a prévia pede o período.
"""

from __future__ import annotations

import calendar
import hashlib
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from backend.app.imports import base_profile, xlsx_tables
from backend.app.imports.quarantine import reasons as quarantine_reasons
from backend.app.imports.report_hints import InputNeeded, ReportHints, fmt, resolve_period

SOURCE_VERSION = "ml_desempenho_produtos/v1"
TITLE = "metricas do desempenho dos seus produtos"
MONTHS = ("janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")
#: Os mesmos meses, para mostrar ao usuário (``MONTHS`` é a chave sem acento usada para ler o arquivo).
MONTH_NAMES = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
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
REPORT_LABEL = "Desempenho dos produtos"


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
    # Linha "Valores totais do período" contra a soma das linhas: {campo: {"report": str, "rows": str}}.
    totals_checked: list[str] = field(default_factory=list)
    totals_mismatch: dict[str, dict[str, str]] = field(default_factory=dict)
    # Campos cujo total é fórmula (SUM das próprias linhas): não é conferência e não é comparado.
    totals_formula: list[str] = field(default_factory=list)
    intent_below_buyers: list[str] = field(default_factory=list)  # meses (AAAA-MM-01)
    period_source: str = "file"  # "file" | "informed" | "file_name" | "data" (datas das linhas, relatório por dia)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)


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
    if isinstance(value, Decimal):
        return value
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
    """Aba, linha do cabeçalho (1-based) e período escrito acima dele.

    Reconhece pelo cabeçalho (primeira coluna Data ou Mês, com visitas únicas e quantidade de vendas), com o título
    do Mercado Livre ou sem ele (base tratada como Tabela).
    """
    workbook = xlsx_tables.open_workbook(content)
    for sheet in workbook.worksheets:
        top = list(sheet.iter_rows(max_row=12, values_only=True))
        for index, row in enumerate(top, start=1):
            keys = [_key(v) for v in row or ()]
            if keys and keys[0] in ("data", "mes") and "visitas unicas" in keys and "quantidade de vendas" in keys:
                period = None
                for above in top[: index - 1]:
                    for value in above or ():
                        if isinstance(value, str) and period is None:
                            period = _period(value)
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


def _period_from_days(table: xlsx_tables.SheetReader, header_row: int) -> tuple[date, date] | None:
    days = [day for row in table.rows(header_row + 1) if row and (day := _day(row[0])) is not None]
    return (min(days), max(days)) if days else None


def parse(content: bytes, file_name: str, hints: ReportHints | None = None) -> TrafficReport:
    if len(content) > MAX_BYTES:
        raise MlTrafficReportError("Arquivo grande demais para o relatório de desempenho dos produtos.")
    found = _find(content)
    if found is None:
        raise MlTrafficReportError("Não é o relatório Métricas do desempenho dos seus produtos do Mercado Livre.")
    workbook, sheet, header_row, header, written = found
    try:
        keys = [_key(v) for v in header]
        grain = "day" if keys[0] == "data" else "month"
        table = xlsx_tables.reader(content, sheet, header_row)
        warnings: list[str] = []
        try:
            period, period_source = resolve_period(written, file_name, hints, warnings, report_label=REPORT_LABEL)
        except InputNeeded:
            from_days = _period_from_days(table, header_row) if grain == "day" else None
            if from_days is None:
                raise  # por mês, o ano dos meses só existe no período: o vendedor informa
            period, period_source = from_days, "data"
            warnings.append(
                f"O arquivo não traz o período escrito; ele saiu das datas das linhas: {fmt(period[0])} a "
                f"{fmt(period[1])}. Se a exportação foi até outro dia, informe o período."
            )
        if period[1] < period[0]:
            raise MlTrafficReportError("O período do relatório é inválido.")
        cols = {name: keys.index(key) for key, name in COLUMNS.items() if key in keys}
        if "visits_unique" not in cols or "sales_count" not in cols:
            raise MlTrafficReportError("Faltam as colunas Visitas únicas ou Quantidade de vendas.")
        report = TrafficReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
                               grain=grain, period_start=period[0], period_end=period[1], warnings=warnings,
                               period_source=period_source)
        report.columns_missing = [name for name in METRICS if name not in cols]
        report.columns_read, report.file_columns = base_profile.file_columns(header, {**cols, "period_date": 0})
        raw_gross = next((str(v) for v in header if _key(v) == "vendas brutas"), "")
        if "ARS" in raw_gross.upper():
            report.warnings.append(
                "O Mercado Livre rotula a coluna Vendas brutas como ARS; os valores são em reais e foram lidos como R$."
            )
        start, end = period
        year, previous_month = start.year, start.month
        totals_row: tuple[Any, ...] | None = None
        totals_number = 0
        out_of_period: list[dict[str, Decimal | None]] = []
        typed_totals = 0
        for number, row in enumerate(table.rows(header_row + 1), start=header_row + 1):
            first = row[0] if row else None
            if first not in (None, "") and _key(first).startswith("valores totais"):
                totals_row, totals_number = tuple(row), number
                continue
            if first in (None, ""):
                continue
            if xlsx_tables.is_total_label(first):
                typed_totals += 1  # "Total" digitado abaixo dos dados: conferência, não dia nem mês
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
            values = {name: _number(row[index]) if index < len(row) else None for name, index in cols.items()}
            if day < start or day > end:
                if grain == "month" and day < start <= last:
                    # O primeiro mês começa antes do relatório (ex.: relatório de 12/09, linha de setembro): a linha do mês
                    # mistura dias de dentro e de fora, e o arquivo não diz se conta só os de dentro.
                    message = (f"{MONTH_NAMES[month - 1].capitalize()} de {day.year} ficou de fora: o relatório começa em "
                               f"{start:%d/%m/%Y}, no meio do mês, e o arquivo não diz se a linha do mês conta só os dias dentro "
                               "do período. Exporte a partir do dia 1º para ter o mês inteiro.")
                else:
                    message = f"{day:%d/%m/%Y} fora do período do relatório ({start:%d/%m/%Y} a {end:%d/%m/%Y})."
                report.quarantine.append({"source_row": number, "reason_code": "fora_do_periodo", "message": message})
                out_of_period.append(values)
                continue
            if grain == "month":
                intent, buyers = values.get("intent_visitors"), values.get("buyers")
                if intent is not None and buyers is not None and buyers > 0 and intent < buyers:
                    report.intent_below_buyers.append(day.isoformat())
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
        report.warnings.extend(table.notes())
        if typed_totals:
            report.warnings.append(xlsx_tables.total_rows_note(typed_totals))
        if any(r["partial"] for r in report.rows):
            when = end.strftime("%d/%m/%Y")
            report.warnings.append(
                f"{when} é o dia da exportação: visitas e vendas desse dia param na hora em que o arquivo foi gerado. "
                + ("Esse dia" if grain == "day" else "O mês que o contém")
                + " fica marcado como incompleto, fora da conversão, e não substitui uma versão completa já publicada."
            )
        missing_money = [label for name, label in (("units", "unidades vendidas"), ("gross", "vendas brutas"))
                         if name in report.columns_missing]
        if missing_money:
            report.warnings.append(
                f"Esta exportação não traz {' nem '.join(missing_money)}: "
                + ("ficam indisponíveis." if len(missing_money) > 1 else "fica indisponível.")
            )
        if totals_row is not None:
            formulas = xlsx_tables.formula_columns(content, sheet.title, totals_number)
            _reconcile(report, totals_row, cols, out_of_period, formulas)
        if report.intent_below_buyers:
            labels = [_month_label(m) for m in report.intent_below_buyers]
            months = labels[0] if len(labels) == 1 else ", ".join(labels[:-1]) + " e " + labels[-1]
            report.warnings.append(
                f"Em {months} há menos visitantes com intenção de compra do que compradores únicos. Todo comprador "
                "clica em Comprar agora ou Adicionar ao carrinho, então a medida de intenção mudou ou deixou de contar "
                "parte dos cliques nesses meses: a conversão em intenção deles não é comparável. A conversão em vendas "
                "não usa essa medida."
            )
        return report
    finally:
        workbook.close()


ADDITIVE = ("visits_unique", "visits_total", "likes", "intent_visitors", "intent_units", "intent_count",
            "intent_value", "sales_count", "buyers", "units", "gross")
MONTH_ABBR = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")


def _month_label(iso: str) -> str:
    return f"{MONTH_ABBR[int(iso[5:7]) - 1]}/{iso[2:4]}"


def _reconcile(report: TrafficReport, totals_row: tuple[Any, ...], cols: dict[str, int],
               out_of_period: list[dict[str, Decimal | None]], formulas: set[int] | frozenset[int] = frozenset()) -> None:
    """Linha de totais do relatório contra a soma das linhas lidas (as fora do período também, que ela inclui).

    Total que é fórmula (``SUM`` das próprias linhas) não é conferência: calculado, ele é a soma por construção; sem
    cálculo, o valor guardado no arquivo não é o resultado (a exportação de dez/2026 grava "56" em todas as colunas). O
    app não recalcula fórmula, então essas colunas ficam fora da comparação, com um aviso neutro.
    """
    for name in ADDITIVE:
        index = cols.get(name)
        if index is None or index >= len(totals_row):
            continue
        if index in formulas:
            report.totals_formula.append(name)
            continue
        reported = _number(totals_row[index])
        if reported is None:
            continue
        values = [Decimal(r[name]) for r in report.rows if r.get(name) is not None]
        values += [v[name] for v in out_of_period if v.get(name) is not None]  # type: ignore[misc]
        rows_sum = sum(values, Decimal(0))
        report.totals_checked.append(name)
        if rows_sum != reported:
            report.totals_mismatch[name] = {"report": str(reported), "rows": str(rows_sum)}
    if report.totals_mismatch:
        fields = ", ".join(report.totals_mismatch)
        report.warnings.append(
            f"A soma das linhas difere da linha \"Valores totais do período\" em: {fields}. Os dados usados são os das "
            "linhas; confira se o arquivo foi editado depois da exportação."
        )
    if report.totals_formula:
        report.warnings.append(
            "A linha \"Valores totais do período\" vem com fórmulas de soma das próprias linhas, e o valor guardado no "
            "arquivo não é o resultado delas. O app não recalcula fórmulas e uma soma das linhas não confere nada: "
            "essa linha ficou fora da conferência. Os dados usados são os das linhas."
        )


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
        "period_source": report.period_source,
        "rows_read": len(report.rows) + len(report.quarantine),
        "rows_valid": len(report.rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": quarantine_reasons(report.quarantine),
        "visits_unique": str(visits),
        "sales_count": str(sales),
        "gross": str(sum(gross_values, Decimal(0))) if gross_values else None,
        "conversion_pct": None if not full_visits else str((full_sales * 100 / full_visits).quantize(Decimal("0.01"))),
        "columns_missing": report.columns_missing,
        "reconciliation": {
            "checked": list(report.totals_checked),
            "mismatch": dict(report.totals_mismatch),
            "ok": bool(report.totals_checked) and not report.totals_mismatch,
            "formula": list(report.totals_formula),
        },
        "intent_below_buyers": list(report.intent_below_buyers),
        "warnings": list(report.warnings),
    }
