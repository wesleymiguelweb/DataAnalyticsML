"""Relatório de campanhas por espaço de publicidade do Mercado Ads ("report-placement_report_campaign").

Uma linha por campanha × semana × espaço (Busca/Página de produto × Primeiros resultados, Carrossel…).
É a única exportação que traz a configuração da campanha — orçamento diário e ROAS objetivo — além
de impressões, cliques, vendas, investimento e receita por semana. O controle de CPC usa as duas
coisas: o ROAS objetivo é a alavanca que o vendedor tem sobre o CPC (o Mercado Livre não aceita
lance manual em Product Ads), e as semanas mostram a tendência do CPC.

Datas vêm como "24-ago-2026". A configuração (orçamento, ROAS objetivo, status) é a do momento da
exportação e se repete em todas as linhas da campanha.
"""

from __future__ import annotations

import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from backend.app.imports import base_profile
from backend.app.imports.quarantine import reasons as quarantine_reasons

# v2: dias cobertos pela aba Ajuda. v3: linhas com a mesma campanha × semana × espaço são somadas (antes a última
# linha do arquivo, quase sempre zerada, escondia a que tinha gasto).
SOURCE_VERSION = "ml_campanhas_por_espaco/v3"
_ADDITIVE = ("impressions", "clicks", "orders", "spend", "revenue")
_MONTHS = {"jan": 1, "fev": 2, "mar": 3, "abr": 4, "mai": 5, "jun": 6, "jul": 7, "ago": 8, "set": 9, "out": 10,
           "nov": 11, "dez": 12}
_DATE = re.compile(r"^(\d{1,2})-([a-zç]{3})-(\d{4})$")
# Aba "Ajuda": "28 agosto 2026 - 26 novembro 2026" (dias que o relatório cobre de fato).
_COVERAGE = re.compile(r"(\d{1,2}) ([a-z]+) (\d{4}) ?- ?(\d{1,2}) ([a-z]+) (\d{4})")


class MlCampaignReportError(ValueError):
    """Arquivo que não é o relatório de campanhas por espaço."""


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text.lower()).strip()


COLUMNS = {
    "campaign": ("nome",),
    "status": ("status",),
    "daily_budget": ("orcamento",),
    "roas_target": ("roas objetivo",),
    "page": ("pagina do espaco de publicidade",),
    "placement": ("espaco de publicidade",),
    "week_from": ("desde",),
    "week_to": ("ate",),
    "impressions": ("impressoes",),
    "clicks": ("cliques",),
    "orders": ("vendas por publicidade",),
    "spend": ("investimento",),
    "revenue": ("receita",),
}


def _parse_date(raw: Any) -> date | None:
    # Data do Excel chega como ``datetime`` (que também é ``date``): guarda só o dia, senão a conta com a cobertura
    # da aba Ajuda (``date``) quebra com "can't compare datetime.datetime to datetime.date".
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    match = _DATE.match(_key(raw))
    if not match or match.group(2) not in _MONTHS:
        return None
    try:
        return date(int(match.group(3)), _MONTHS[match.group(2)], int(match.group(1)))
    except ValueError:
        return None


def _num(raw: Any) -> Decimal | None:
    if raw is None or raw == "" or raw == "-":
        return None
    if isinstance(raw, (int, float, Decimal)):
        return Decimal(str(raw))
    try:
        return Decimal(str(raw).strip().replace(",", "."))
    except InvalidOperation:
        return None


@dataclass
class CampaignReport:
    file_name: str
    file_hash: str
    sheet: str
    rows: list[dict[str, Any]] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    coverage: tuple[date, date] | None = None
    #: Linhas do arquivo somadas a outra de mesma chave: {linha absorvida: linha que ficou}.
    merged: dict[int, int] = field(default_factory=dict)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)

    @property
    def weeks_span(self) -> tuple[date, date] | None:
        if not self.rows:
            return None
        return (min(date.fromisoformat(r["week_from"]) for r in self.rows),
                max(date.fromisoformat(r["week_to"]) for r in self.rows))

    @property
    def period(self) -> tuple[date, date] | None:
        """Dias com dado: o período declarado na aba Ajuda; sem ela, as semanas inteiras."""
        span = self.weeks_span
        if span is None:
            return None
        if self.coverage is None:
            return span
        return (max(span[0], self.coverage[0]), min(span[1], self.coverage[1]))


def _coverage(workbook: Any, data_sheet: Any) -> tuple[date, date] | None:
    for sheet in workbook.worksheets:
        if sheet.title == data_sheet.title:
            continue
        for row in sheet.iter_rows(min_row=1, max_row=25, values_only=True):
            for value in row:
                match = _COVERAGE.search(_key(value))
                if not match:
                    continue
                months = {"janeiro": 1, "fevereiro": 2, "marco": 3, "abril": 4, "maio": 5, "junho": 6, "julho": 7,
                          "agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12}
                m1, m2 = months.get(match.group(2)), months.get(match.group(5))
                if m1 is None or m2 is None:
                    continue
                try:
                    start = date(int(match.group(3)), m1, int(match.group(1)))
                    end = date(int(match.group(6)), m2, int(match.group(4)))
                except ValueError:
                    continue
                if start <= end:
                    return start, end
    return None


def _find(content: bytes) -> tuple[Any, Any, list[Any]] | None:
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        for row in sheet.iter_rows(min_row=1, max_row=5, values_only=True):
            keys = {_key(v) for v in row if v is not None}
            if {"nome", "roas objetivo", "espaco de publicidade", "desde", "ate"} <= keys:
                return workbook, sheet, list(row)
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


def parse(content: bytes, file_name: str) -> CampaignReport:
    found = _find(content)
    if found is None:
        raise MlCampaignReportError("Não é o relatório de campanhas por espaço de publicidade do Mercado Ads.")
    workbook, sheet, header = found
    try:
        keys = [_key(h) for h in header]
        cols: dict[str, int] = {}
        for name, prefixes in COLUMNS.items():
            for index, key in enumerate(keys):
                if any(key == p or key.startswith(p + " ") or (name in ("orders", "spend", "revenue") and key.startswith(p))
                       for p in prefixes):
                    cols.setdefault(name, index)
                    break
        missing = [c for c in ("campaign", "week_from", "week_to", "clicks", "spend") if c not in cols]
        if missing:
            raise MlCampaignReportError("Colunas ausentes no relatório de campanhas: " + ", ".join(missing) + ".")
        report = CampaignReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
                                coverage=_coverage(workbook, sheet))
        renamed = {"campaign": "campaign_name", "status": "campaign_status"}
        report.columns_read, report.file_columns = base_profile.file_columns(
            header, {renamed.get(name, name): index for name, index in cols.items()})
        header_row = next(i for i, row in enumerate(sheet.iter_rows(min_row=1, max_row=5, values_only=True), start=1)
                          if list(row) == header)
        position: dict[str, int] = {}
        for number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
            def get(name: str, r: tuple[Any, ...] = row) -> Any:
                index = cols.get(name)
                return r[index] if index is not None and index < len(r) else None

            campaign = str(get("campaign") or "").strip()
            if not campaign:
                continue
            start, end = _parse_date(get("week_from")), _parse_date(get("week_to"))
            if start is None or end is None or end < start:
                report.quarantine.append({"source_row": number, "reason_code": "periodo_ilegivel",
                                          "message": "Datas Desde/Até ilegíveis."})
                continue
            values = {name: _num(get(name)) for name in ("daily_budget", "roas_target", "impressions", "clicks",
                                                          "orders", "spend", "revenue")}
            if values["clicks"] is None or values["spend"] is None:
                report.quarantine.append({"source_row": number, "reason_code": "metricas_ausentes",
                                          "message": "Cliques ou investimento ausentes."})
                continue
            week_days = (end - start).days + 1
            if report.coverage is not None:
                first, last = max(start, report.coverage[0]), min(end, report.coverage[1])
                days_covered = max((last - first).days + 1, 0)
            else:
                days_covered = week_days
            page = str(get("page") or "").strip() or None
            placement = str(get("placement") or "").strip() or None
            natural_key = f"{campaign}|{start.isoformat()}|{end.isoformat()}|{page}|{placement}"
            if natural_key in position:
                # O Mercado Livre às vezes lista a mesma campanha × semana × espaço em duas linhas seguidas, uma com
                # atividade e outra zerada, sem coluna que as diferencie. São parcelas do mesmo total: somar preserva
                # o total do arquivo; ficar com uma delas jogava fora o gasto da outra.
                kept = report.rows[position[natural_key]]
                for name in _ADDITIVE:
                    if values[name] is None:
                        continue
                    kept[name] = str(values[name] if kept[name] is None else Decimal(kept[name]) + values[name])
                kept.setdefault("merged_rows", [kept["source_row"]]).append(number)
                report.merged[number] = kept["source_row"]
                continue
            position[natural_key] = len(report.rows)
            report.rows.append({
                "source_row": number,
                "campaign_name": campaign,
                "campaign_status": str(get("status") or "").strip() or None,
                "daily_budget": None if values["daily_budget"] is None else str(values["daily_budget"]),
                "roas_target": None if values["roas_target"] is None else str(values["roas_target"]),
                "page": page,
                "placement": placement,
                "week_from": start.isoformat(),
                "week_to": end.isoformat(),
                **{name: None if values[name] is None else str(values[name])
                   for name in ("impressions", "clicks", "orders", "spend", "revenue")},
                "days_covered": days_covered,
                "week_days": week_days,
                "partial_week": days_covered < week_days,
                "natural_key": natural_key,
                "source_version": SOURCE_VERSION,
            })
        return report
    finally:
        workbook.close()


def _brl(value: Decimal) -> str:
    """1234.5 → "1.234,50" (texto de aviso; o valor numérico segue em Decimal no resto do resumo)."""
    return f"{value.quantize(Decimal('0.01')):,}".replace(",", "_").replace(".", ",").replace("_", ".")


def summary(report: CampaignReport) -> dict[str, Any]:
    spend = sum((Decimal(r["spend"]) for r in report.rows), Decimal(0))
    revenue = sum((Decimal(r["revenue"]) for r in report.rows if r["revenue"]), Decimal(0))
    clicks = sum((Decimal(r["clicks"]) for r in report.rows), Decimal(0))
    campaigns: dict[str, dict[str, Any]] = {}
    for r in report.rows:
        campaigns.setdefault(r["campaign_name"], {"status": r["campaign_status"], "daily_budget": r["daily_budget"],
                                                  "roas_target": r["roas_target"]})
    period = report.period
    partial = sorted({(r["week_from"], r["week_to"], r["days_covered"]) for r in report.rows if r["partial_week"]})
    warnings = [
        "Orçamento diário, ROAS objetivo e status são os da data da exportação e valem para a campanha inteira.",
        "Semanas que cruzam a virada do mês não entram em telas de um mês só.",
    ]
    if report.merged:
        kept = sorted(set(report.merged.values()))
        sample = ", ".join(f"{k}+{'+'.join(str(n) for n, into in sorted(report.merged.items()) if into == k)}"
                           for k in kept[:5])
        merged_spend = sum((Decimal(r["spend"]) for r in report.rows if r.get("merged_rows")), Decimal(0))
        warnings.append(
            f"{len(kept)} campanha(s) × semana × espaço apareceram em mais de uma linha do arquivo (linhas {sample}"
            f"{'…' if len(kept) > 5 else ''}). As linhas foram somadas: nada do investimento se perde "
            f"(R$ {_brl(merged_spend)} nessas combinações)."
        )
    for week_from, week_to, days in partial:
        label = f"Semana de {week_from[8:10]}/{week_from[5:7]} a {week_to[8:10]}/{week_to[5:7]}: {days} de 7 dias no relatório"
        at_end = report.coverage is not None and report.coverage[1].isoformat() < week_to
        warnings.append(label + (f" (dados até {report.coverage[1]:%d/%m}). Fica marcada como incompleta; exporte de novo depois que ela fechar."
                                 if at_end and report.coverage else ". Fica marcada como incompleta."))
    return {
        "detected": "ml_campaigns",
        "label": "Campanhas por espaço de publicidade (Mercado Ads)",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "period": {"from": period[0].isoformat(), "to": period[1].isoformat()} if period else None,
        "rows_read": len(report.rows) + len(report.quarantine) + len(report.merged),
        "rows_merged": len(report.merged),
        "rows_valid": len(report.rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": quarantine_reasons(report.quarantine),
        "campaigns": len(campaigns),
        "weeks": len({(r["week_from"], r["week_to"]) for r in report.rows}),
        "spend": str(spend.quantize(Decimal("0.01"))),
        "attributed_revenue": str(revenue.quantize(Decimal("0.01"))),
        "cpc": str((spend / clicks).quantize(Decimal("0.01"))) if clicks else None,
        "campaign_settings": [{"campaign": name, **cfg} for name, cfg in sorted(campaigns.items())],
        "coverage_declared": report.coverage is not None,
        "partial_weeks": [{"from": a, "to": b, "days": d} for a, b, d in partial],
        "warnings": warnings,
    }
