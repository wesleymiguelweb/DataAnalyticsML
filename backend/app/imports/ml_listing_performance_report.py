"""Relatório "Métricas de desempenho dos seus anúncios" do Mercado Livre (visitas e vendas por anúncio).

Onde exportar: Métricas › Desempenho das publicações. O arquivo é reconhecido pelo cabeçalho (o nome do arquivo
não importa para reconhecer). O período vem escrito na terceira linha ("de 31 de outubro de 2026 até 30 de novembro de
2026") e vale para o arquivo inteiro: é um retrato do período, não uma série por dia.

Formato de dez/2026: o título e a linha do período vêm como fórmulas sem valor (``=PRODUCT_PERFORMANCE_REPORT_TITLE``,
que o Excel mostra como ``#NAME?``) e a coluna do título chama-se "Publicação". Só nesse caso o período é lido do nome
do arquivo que o Mercado Livre gera (``Relatorio_desempenho_publicacoes_2026_11_27-2026_12_04``), com aviso para
conferir. Essa exportação também pode trazer só os anúncios que venderam: a conversão somada fica acima da real.

Grão: anúncio × variação × período. Contrato completo em ``docs/contracts/ml_listing_performance.md``.

Cuidados que o leitor trata (todos conferidos contra a exportação real de 31/10 a 30/11/2026):
- Todas as células vêm como texto, inclusive números ("1.646", "R$ 1.646", "9,9%"). O ponto é separador de milhar.
- Célula vazia é indisponível (None), nunca zero. "0" escrito no arquivo é zero de verdade.
- "Vendas brutas" vinha em reais inteiros até nov/2026 (o ML arredondava; o aviso só aparece quando todos os valores
  são inteiros): serve para comparar e ordenar anúncios, não para
  fechar o faturamento. O faturamento exato sai do relatório de Vendas.
- O mesmo anúncio e variação pode aparecer em mais de uma linha, repetindo as visitas e dividindo as vendas. Somar
  contaria as visitas em dobro: vale o maior valor de cada métrica, e o aviso diz quantos casos houve.
- Visitas únicas são por anúncio. A soma dos anúncios é maior que as visitas únicas da conta (o mesmo comprador em
  dois anúncios conta duas vezes), então a soma só serve para comparar anúncios entre si.
- A conversão do relatório é arredondada; a conversão da tela é recalculada: soma das vendas ÷ soma das visitas.
- Percentuais ficam em pontos percentuais ("7,2%" vira 7.2) e podem passar de 100 (venda de visita de dias antes).
- Colunas de nome, documento, endereço ou rastreio de comprador não existem neste relatório e nunca são lidas.
"""

from __future__ import annotations

import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

from openpyxl import load_workbook

SOURCE_VERSION = "ml_desempenho_anuncios/v1"
TITLE = "metricas de desempenho dos seus anuncios"
MONTHS = ("janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")
MAX_BYTES = 30 * 1024 * 1024
MAX_ROWS = 200_000
MAX_PERIOD_DAYS = 400
MIN_VISITS_FOR_RATE = 30  # abaixo disso a conversão de um anúncio é ruído (1 venda em 10 visitas = 10%)

# chave normalizada do cabeçalho (sem acento, minúsculas, sem o "(BRL)") → campo
TEXT_COLUMNS = {
    "id do anuncio": "listing_id",
    "anuncio": "title",
    "publicacao": "title",  # nome da coluna na exportação de dez/2026
    "status atual": "status",
    "variacao": "variation",
    "sku": "sku",
    "qualidade do anuncio": "quality",
    "experiencia de compra": "experience",
}
COUNT_COLUMNS = {
    "visitas unicas": "visits_unique",
    "quantidade de vendas": "sales_count",
    "compradores unicos": "buyers",
    "unidades vendidas": "units",
    "total de opinioes": "reviews_total",
    "opinioes ruins": "reviews_bad",
    "opinioes boas": "reviews_good",
}
MONEY_COLUMNS = {"vendas brutas": "gross"}
PERCENT_COLUMNS = {
    "% de participacao": "share_pct",
    "conversao de visitas em vendas": "conversion_sales_pct",
    "conversao de visitas em compradores": "conversion_buyers_pct",
}
NUMERIC_FIELDS = (*COUNT_COLUMNS.values(), *MONEY_COLUMNS.values(), *PERCENT_COLUMNS.values())
REQUIRED = ("id do anuncio", "visitas unicas", "quantidade de vendas")
DETECT_HEADER = {"id do anuncio", "visitas unicas", "quantidade de vendas", "vendas brutas"}
TITLE_COLUMNS = ("anuncio", "publicacao")
FILE_NAME_PERIOD = re.compile(r"desempenho_publicacoes_(\d{4})_(\d{2})_(\d{2})-(\d{4})_(\d{2})_(\d{2})", re.IGNORECASE)


class MlListingPerformanceError(ValueError):
    """Arquivo não é o relatório de desempenho dos anúncios ou está ilegível."""


@dataclass
class ListingPerformanceReport:
    file_name: str
    file_hash: str
    sheet: str
    period_start: date
    period_end: date
    rows: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    columns_missing: list[str] = field(default_factory=list)
    duplicates: list[dict[str, Any]] = field(default_factory=list)
    period_source: str = "file"  # "file" (escrito no topo) | "file_name" (topo sem valor, lido do nome do arquivo)
    sold_only: bool = False  # toda linha tem venda: a exportação deixou de fora os anúncios sem venda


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
    try:
        return date(int(y1), MONTHS.index(m1) + 1, int(d1)), date(int(y2), MONTHS.index(m2) + 1, int(d2))
    except ValueError:
        return None


class _Unreadable(ValueError):
    pass


def _decimal(value: Any, *, percent: bool = False) -> Decimal | None:
    """Número do arquivo; None se vazio ou traço; _Unreadable se há texto que não é número."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return Decimal(str(value))
    text = str(value).strip().replace("R$", "").replace(" ", "").replace(" ", "")
    if percent:
        text = text.removesuffix("%")
    if not text or text in ("-", "—"):
        return None
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3})+", text):
        text = text.replace(".", "")  # "1.646" é mil seiscentos e quarenta e seis
    try:
        number = Decimal(text)
    except InvalidOperation as error:
        raise _Unreadable(str(value)[:30]) from error
    if not number.is_finite():
        raise _Unreadable(str(value)[:30])
    return number


def _text(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _unresolved(value: Any) -> bool:
    """Célula de título sem valor: vazia, erro de fórmula (#NAME?) ou o nome da variável que o ML não preencheu."""
    if value is None:
        return True
    text = str(value).strip()
    return not text or text.startswith("#") or bool(re.fullmatch(r"=?[A-Z_]+", text))


def _period_from_name(file_name: str) -> tuple[date, date] | None:
    found = FILE_NAME_PERIOD.search(file_name or "")
    if not found:
        return None
    y1, m1, d1, y2, m2, d2 = (int(x) for x in found.groups())
    try:
        return date(y1, m1, d1), date(y2, m2, d2)
    except ValueError:
        return None


def _find(content: bytes) -> tuple[Any, Any, int, list[Any], tuple[date, date] | None, bool] | None:
    """Pasta aberta, aba, linha do cabeçalho (1-based), cabeçalho, período escrito no topo e se o topo veio sem valor.

    Aba com o título reconhecido, ou com título e subtítulo sem valor (formato de dez/2026), e o cabeçalho do relatório
    (ID do anúncio, título "Anúncio" ou "Publicação", visitas, vendas e vendas brutas).
    """
    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        top = list(sheet.iter_rows(max_row=15, values_only=True))
        if not top:
            continue
        titled = any(_key(v) == TITLE for v in (top[0] or ()) if v is not None)
        blank_top = all(_unresolved(row[0] if row else None) for row in (top[0], top[2] if len(top) > 2 else None))
        if not titled and not blank_top:
            continue
        period = None
        for row in top[:6]:
            for value in row or ():
                if isinstance(value, str) and period is None:
                    period = _period(value)
        for index, row in enumerate(top, start=1):
            keys = {_key(v) for v in row or ()}
            if DETECT_HEADER <= keys and any(t in keys for t in TITLE_COLUMNS):
                return workbook, sheet, index, list(row), period, not titled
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


def _merge(kept: dict[str, Any], other: dict[str, Any]) -> None:
    """Mesma linha repetida: maior valor de cada métrica (visitas repetem, vendas se dividem), texto do primeiro."""
    for name in NUMERIC_FIELDS:
        a, b = kept.get(name), other.get(name)
        if b is not None and (a is None or Decimal(b) > Decimal(a)):
            kept[name] = b
    for name in TEXT_COLUMNS.values():
        if kept.get(name) is None and other.get(name) is not None:
            kept[name] = other[name]
    kept["duplicate_rows"] = kept.get("duplicate_rows", 0) + 1
    kept.setdefault("duplicate_source_rows", []).append(other["source_row"])


def parse(content: bytes, file_name: str) -> ListingPerformanceReport:
    if len(content) > MAX_BYTES:
        raise MlListingPerformanceError("Arquivo grande demais para o relatório de desempenho dos anúncios.")
    found = _find(content)
    if found is None:
        raise MlListingPerformanceError("Não é o relatório Métricas de desempenho dos seus anúncios do Mercado Livre.")
    workbook, sheet, header_row, header, period, blank_top = found
    try:
        period_source = "file"
        if period is None and blank_top:
            period = _period_from_name(file_name)
            period_source = "file_name"
            if period is None:
                raise MlListingPerformanceError(
                    "O Mercado Livre exportou o relatório sem o título e sem o período (as células do topo vêm como "
                    "#NAME?), e o nome do arquivo não traz as datas. Exporte de novo e publique sem renomear o arquivo."
                )
        if period is None:
            raise MlListingPerformanceError(
                "O período escrito no topo do relatório (\"de ... até ...\") não foi encontrado: exporte de novo "
                "sem editar o arquivo."
            )
        start, end = period
        if end < start or (end - start).days + 1 > MAX_PERIOD_DAYS:
            raise MlListingPerformanceError("O período escrito no topo do relatório é inválido.")
        keys = [_key(v) for v in header]
        missing_required = [key for key in REQUIRED if key not in keys]
        if missing_required:
            raise MlListingPerformanceError("Faltam as colunas: " + ", ".join(missing_required) + ".")

        def column(mapping: dict[str, str]) -> dict[str, int]:
            return {name: keys.index(key) for key, name in mapping.items() if key in keys}

        text_cols, count_cols = column(TEXT_COLUMNS), column(COUNT_COLUMNS)
        money_cols, percent_cols = column(MONEY_COLUMNS), column(PERCENT_COLUMNS)
        report = ListingPerformanceReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(),
                                          sheet=sheet.title, period_start=start, period_end=end,
                                          period_source=period_source)
        if period_source == "file_name":
            report.warnings.append(
                f"O Mercado Livre exportou o arquivo sem o título e sem o período (células do topo com #NAME?). O "
                f"período foi lido do nome do arquivo: {start.strftime('%d/%m/%Y')} a {end.strftime('%d/%m/%Y')}. "
                "Confira antes de publicar; se o arquivo foi renomeado, exporte de novo."
            )
        every = {**TEXT_COLUMNS, **COUNT_COLUMNS, **MONEY_COLUMNS, **PERCENT_COLUMNS}
        report.columns_missing = [name for key, name in every.items() if key not in keys]
        days = (end - start).days + 1
        raw_gross = next((str(v) for v in header if _key(v) == "vendas brutas"), "")
        if "ARS" in raw_gross.upper():
            report.warnings.append(
                "O Mercado Livre rotula a coluna Vendas brutas como ARS; os valores são em reais e foram lidos como R$."
            )

        by_key: dict[tuple[str, str], dict[str, Any]] = {}
        read = 0
        for number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
            if not row or all(v in (None, "") or not str(v).strip() for v in row):
                continue  # linha em branco (a exportação termina com uma)
            read += 1
            if read > MAX_ROWS:
                raise MlListingPerformanceError("Linhas demais para o relatório de desempenho dos anúncios.")

            def cell(index: int) -> Any:
                return row[index] if index < len(row) else None

            listing_id = _text(cell(text_cols["listing_id"]))
            if listing_id is None:
                report.quarantine.append({"source_row": number, "reason_code": "sem_id_anuncio",
                                          "message": "Linha sem ID do anúncio."})
                continue
            record: dict[str, Any] = {name: _text(cell(index)) for name, index in text_cols.items()}
            record["listing_id"] = listing_id
            bad_column: str | None = None
            for name, index in {**count_cols, **money_cols, **percent_cols}.items():
                try:
                    value = _decimal(cell(index), percent=name in percent_cols)
                except _Unreadable:
                    bad_column = name
                    break
                if value is not None and value < 0:
                    bad_column = name
                    break
                record[name] = None if value is None else str(value)
            if bad_column is not None:
                report.quarantine.append({"source_row": number, "reason_code": "metrica_ilegivel",
                                          "message": f"Valor inválido na coluna {bad_column}."})
                continue
            for name in NUMERIC_FIELDS:
                record.setdefault(name, None)
            variation = record.get("variation") or ""
            record.update({
                "listing_key": re.sub(r"\D", "", listing_id) or listing_id,
                "active": None if record.get("status") is None else record["status"].lower().startswith("ativ"),
                "period_start": start.isoformat(), "period_end": end.isoformat(), "days_in_period": days,
                "source_row": number, "duplicate_rows": 0,
                "natural_key": f"desempenho_anuncio|{start.isoformat()}|{end.isoformat()}|{listing_id}|{variation}",
            })
            existing = by_key.get((listing_id, variation))
            if existing is None:
                by_key[(listing_id, variation)] = record
            else:
                _merge(existing, record)
        report.rows = list(by_key.values())
        if not report.rows:
            raise MlListingPerformanceError("Nenhuma linha de anúncio legível no relatório.")
        report.sold_only = all(r.get("sales_count") is not None and Decimal(r["sales_count"]) > 0 for r in report.rows)
        for record in report.rows:
            record["sold_only_export"] = report.sold_only
        if report.sold_only:
            report.warnings.append(
                f"Os {len(report.rows)} anúncios do arquivo têm venda no período: esta exportação não trouxe os "
                "anúncios sem venda. A conversão somada fica acima da real da conta (faltam as visitas que não viraram "
                "venda) e \"visitas sem venda\" não aparece por falta de dado. Compare só anúncios entre si."
            )
        repeated = [r for r in report.rows if r["duplicate_rows"]]
        report.duplicates = [{"listing_id": r["listing_id"], "variation": r.get("variation"),
                              "rows": r["duplicate_rows"] + 1} for r in repeated]
        if repeated:
            report.warnings.append(
                f"{len(repeated)} anúncio(s) apareciam em mais de uma linha com a mesma variação (as visitas se "
                "repetem e as vendas se dividem). Valeu o maior valor de cada métrica, sem somar as visitas em dobro."
            )
        gross_values = [Decimal(r["gross"]) for r in report.rows if r.get("gross") is not None]
        if gross_values and all(v == v.to_integral_value() for v in gross_values):
            report.warnings.append(
                "Vendas brutas vêm arredondadas em reais inteiros pelo Mercado Livre: use para comparar anúncios; "
                "o faturamento exato sai do relatório de Vendas."
            )
        return report
    finally:
        workbook.close()


def _sum(rows: list[dict[str, Any]], name: str) -> Decimal:
    return sum((Decimal(r[name]) for r in rows if r.get(name) is not None), Decimal(0))


def summary(report: ListingPerformanceReport, today: date | None = None) -> dict[str, Any]:
    rows = report.rows
    visits, sales = _sum(rows, "visits_unique"), _sum(rows, "sales_count")
    gross_values = [r for r in rows if r.get("gross") is not None]
    comparable = [r for r in rows if r.get("visits_unique") is not None and r.get("sales_count") is not None]
    comparable_visits = _sum(comparable, "visits_unique")
    warnings = list(report.warnings)
    if today is not None and report.period_end >= today:
        warnings.append(
            f"{report.period_end.strftime('%d/%m/%Y')} é hoje ou ainda não terminou: visitas e vendas desse dia "
            "param na hora da exportação. Uma exportação mais nova do mesmo período substitui esta."
        )
    reasons: dict[str, int] = {}
    for item in report.quarantine:
        reasons[item["message"]] = reasons.get(item["message"], 0) + 1
    return {
        "detected": "ml_listing_performance",
        "label": "Desempenho dos anúncios — visitas e vendas por anúncio",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "currency_code": "BRL",
        "period": {"from": report.period_start.isoformat(), "to": report.period_end.isoformat()},
        "period_source": report.period_source,
        "sold_only": report.sold_only,
        "rows_read": len(report.rows) + len(report.quarantine) + sum(r["duplicate_rows"] for r in report.rows),
        "rows_valid": len(report.rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": [{"message": m, "rows": n} for m, n in reasons.items()],
        "listings": len({r["listing_id"] for r in rows}),
        "listings_active": len({r["listing_id"] for r in rows if r.get("active")}),
        "listings_with_sales": len({r["listing_id"] for r in rows if r.get("sales_count") not in (None, "0")}),
        "visits_unique": str(visits),
        "sales_count": str(sales),
        "units": str(_sum(rows, "units")),
        "gross": str(_sum(gross_values, "gross")) if gross_values else None,
        "conversion_pct": None if not comparable_visits else str(
            (_sum(comparable, "sales_count") * 100 / comparable_visits).quantize(Decimal("0.01"))
        ),
        "duplicates": report.duplicates[:20],
        "columns_missing": report.columns_missing,
        "warnings": warnings,
    }
