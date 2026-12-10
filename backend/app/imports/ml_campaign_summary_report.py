"""Relatório de campanha do Mercado Ads (Mercado Ads › Campanhas › Relatório de campanha).

Totais por campanha e por período (semanas de segunda a domingo; a primeira e a última podem ser parciais), com a
**participação de impressões**: o quanto da audiência possível a campanha ganhou e o quanto perdeu por *orçamento*
(a verba do dia acabou) ou por *classificação* (o lance/meta de ROAS ficou abaixo dos concorrentes). É o único relatório
que separa as duas causas, e elas pedem ações opostas: perdeu por orçamento → mais verba; perdeu por classificação →
verba extra não adianta, o gargalo é a meta de ROAS ou o anúncio.

Não é o relatório de "Campanhas por espaço" (``ml_campaign_report``), que abre a mesma campanha por espaço de
publicidade, mas não traz participação. Aqui não há espaço: um registro por campanha e período.

Regras de leitura (AGENTS.md §5 e §8):

- Número ausente ou "-" é *desconhecido*, nunca zero. Razão sem base (CPC sem cliques) fica ``None``.
- A participação só vale quando existe: sem impressões não há participação; impressões com 0/0/0 significam que o
  Mercado Livre ainda não calculou (acontece no período mais recente); soma longe de 100 também não é confiável.
  Nesses casos as quatro participações ficam ``None`` e o motivo vai em ``shares_note``; gasto e vendas continuam valendo.
- Linha que não fecha as próprias contas (vendas diretas + indiretas ≠ total; receita direta + indireta ≠ receita) vai
  para quarentena com o motivo, sem derrubar o arquivo.
- Se outra aba repete a mesma tabela, só a primeira é lida (senão tudo contaria em dobro) e o aviso diz isso.
"""

from __future__ import annotations

import hashlib
import io
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from backend.app.analytics.campaign_share import summarize_classes
from backend.app.imports import base_profile
from backend.app.imports.ml_dates import parse_ml_date
from backend.app.imports.ml_numbers import parse_ml_decimal

SOURCE_VERSION = "ml_relatorio_campanha/v1"
GRAIN = "campaign_week"
FULL_PERIOD_DAYS = 7
# Participações vêm em percentuais inteiros arredondados: 33 + 33 + 33 = 99 é um relatório correto.
SHARE_TOLERANCE = Decimal(3)
MONEY_TOLERANCE = Decimal("0.05")


class MlCampaignSummaryError(ValueError):
    """Arquivo que não é o relatório de campanha do Mercado Ads."""


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text.lower()).strip()


# Ordem importa: o primeiro nome cujo teste casa leva a coluna ("receita por vendas diretas" antes de "receita").
_COLUMNS: tuple[tuple[str, Callable[[str], bool]], ...] = (
    ("campaign", lambda k: k == "nome"),
    ("status", lambda k: k == "status"),
    ("daily_budget", lambda k: k == "orcamento"),
    ("roas_target", lambda k: k == "roas objetivo"),
    ("week_from", lambda k: k == "desde"),
    ("week_to", lambda k: k == "ate"),
    ("impressions", lambda k: k == "impressoes"),
    ("share_won", lambda k: k == "% de impressoes ganhas"),
    ("share_lost_budget", lambda k: k == "% de impressoes perdidas por orcamento"),
    ("share_lost_rank", lambda k: k == "% de impressoes perdidas por classificacao"),
    ("share_top_search", lambda k: k.startswith("% de impressoes ganhas nos primeiros")),
    ("clicks", lambda k: k == "cliques"),
    ("cpc", lambda k: k.startswith("cpc")),
    ("ctr_percent", lambda k: k.startswith("ctr")),
    ("cvr_percent", lambda k: k.startswith("cvr")),
    ("direct_revenue", lambda k: k.startswith("receita por v") and "diretas" in k),
    ("indirect_revenue", lambda k: k.startswith("receita por v") and "indiretas" in k),
    ("revenue", lambda k: k.startswith("receita")),
    ("spend", lambda k: k.startswith("investimento")),
    ("acos_percent", lambda k: k.startswith("acos")),
    ("roas", lambda k: k.startswith("roas")),
    ("orders", lambda k: k.startswith("vendas atribuidas")),
    ("direct_orders", lambda k: k == "vendas diretas"),
    ("indirect_orders", lambda k: k == "vendas indiretas"),
    ("units", lambda k: k.startswith("unidades vendidas")),
)
_REQUIRED = ("campaign", "week_from", "week_to", "impressions", "share_won", "share_lost_budget", "share_lost_rank",
             "clicks", "revenue", "spend")
_MONEY_OR_VOLUME = ("impressions", "clicks", "spend", "revenue")
_NON_NEGATIVE = ("impressions", "clicks", "spend", "revenue", "orders", "direct_orders", "indirect_orders",
                 "direct_revenue", "indirect_revenue", "units")
_STORED_NUMBERS = ("daily_budget", "roas_target", "impressions", "clicks", "cpc", "ctr_percent", "cvr_percent",
                   "revenue", "spend", "acos_percent", "roas", "orders", "direct_orders", "indirect_orders",
                   "direct_revenue", "indirect_revenue", "units")
_QUARANTINE_TEXT = {
    "periodo_ilegivel": "Datas Desde/Até ilegíveis ou fim antes do início.",
    "metricas_ausentes": "Impressões, cliques, investimento ou receita ausentes.",
    "valor_negativo": "Valor negativo em impressões, cliques, investimento, receita ou vendas.",
    "vendas_nao_fecham": "Vendas diretas + indiretas diferem do total de vendas atribuídas.",
    "receita_nao_fecha": "Receita direta + indireta difere da receita total.",
    "linha_duplicada": "Mesma campanha e mesmo período já lidos acima; esta linha repetida foi ignorada.",
}


@dataclass
class CampaignSummaryReport:
    file_name: str
    file_hash: str
    sheet: str
    ignored_sheets: list[str] = field(default_factory=list)
    rows: list[dict[str, Any]] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)


def _is_header(keys: set[str]) -> bool:
    needed = {"nome", "roas objetivo", "desde", "ate", "% de impressoes ganhas",
              "% de impressoes perdidas por orcamento", "% de impressoes perdidas por classificacao"}
    # "Espaço de publicidade" é do relatório por espaço: outro arquivo, outro grão.
    return needed <= keys and "espaco de publicidade" not in keys


def _scan(workbook: Any) -> list[tuple[Any, int, list[Any]]]:
    found: list[tuple[Any, int, list[Any]]] = []
    for sheet in workbook.worksheets:
        for number, row in enumerate(sheet.iter_rows(min_row=1, max_row=5, values_only=True), start=1):
            if _is_header({_key(v) for v in row if v is not None}):
                found.append((sheet, number, list(row)))
                break
    return found


def _open(content: bytes) -> Any:
    from openpyxl import load_workbook

    return load_workbook(io.BytesIO(content), read_only=True, data_only=True)


def detect(content: bytes, file_name: str) -> bool:
    if not file_name.lower().endswith((".xlsx", ".xlsm")):
        return False
    try:
        workbook = _open(content)
    except Exception:  # noqa: BLE001 - arquivo de outro tipo não é este relatório
        return False
    try:
        return bool(_scan(workbook))
    except Exception:  # noqa: BLE001
        return False
    finally:
        workbook.close()


def _columns(header: list[Any]) -> dict[str, int]:
    keys = [_key(h) for h in header]
    columns: dict[str, int] = {}
    for index, key in enumerate(keys):
        for name, matches in _COLUMNS:
            if name not in columns and matches(key):
                columns[name] = index
                break
    return columns


def _shares(impressions: Decimal, won: Decimal | None, lost_budget: Decimal | None,
            lost_rank: Decimal | None) -> tuple[tuple[Decimal, Decimal, Decimal] | None, str | None]:
    """Participação só quando existe e fecha ~100%. Devolve (valores, motivo de indisponibilidade)."""
    if impressions == 0:
        return None, "sem_impressoes"
    if won is None or lost_budget is None or lost_rank is None:
        return None, "sem_participacao"
    parts = (won, lost_budget, lost_rank)
    total = sum(parts, Decimal(0))
    if total == 0:
        return None, "sem_participacao"  # o Mercado Livre ainda não calculou: não é "0% perdido"
    if any(p < 0 or p > 100 for p in parts) or abs(total - 100) > SHARE_TOLERANCE:
        return None, "participacao_nao_fecha"
    return parts, None


def _text(value: Decimal | None) -> str | None:
    return None if value is None else str(value)


def parse(content: bytes, file_name: str) -> CampaignSummaryReport:
    try:
        workbook = _open(content)
    except Exception as error:
        raise MlCampaignSummaryError("Não consegui abrir o arquivo como planilha .xlsx.") from error
    try:
        found = _scan(workbook)
        if not found:
            raise MlCampaignSummaryError("Não é o relatório de campanha do Mercado Ads (Campanhas › Relatório de campanha).")
        sheet, header_row, header = found[0]
        columns = _columns(header)
        missing = [name for name in _REQUIRED if name not in columns]
        if missing:
            raise MlCampaignSummaryError("Colunas ausentes no relatório de campanha: " + ", ".join(missing) + ".")
        report = CampaignSummaryReport(
            file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
            ignored_sheets=[other.title for other, _, _ in found[1:]],
        )
        renamed = {"campaign": "campaign_name", "status": "campaign_status"}
        report.columns_read, report.file_columns = base_profile.file_columns(
            header, {renamed.get(name, name): index for name, index in columns.items()})
        seen: set[str] = set()
        for number, row in enumerate(sheet.iter_rows(min_row=header_row + 1, values_only=True), start=header_row + 1):
            def raw(name: str, r: tuple[Any, ...] = row) -> Any:
                index = columns.get(name)
                return r[index] if index is not None and index < len(r) else None

            campaign = str(raw("campaign") or "").strip()
            if not campaign:
                continue

            def reject(reason: str, number: int = number) -> None:
                report.quarantine.append({"source_row": number, "reason_code": reason, "message": _QUARANTINE_TEXT[reason]})

            start, end = parse_ml_date(raw("week_from")), parse_ml_date(raw("week_to"))
            if start is None or end is None or end < start:
                reject("periodo_ilegivel")
                continue
            values = {name: parse_ml_decimal(raw(name)) for name in _STORED_NUMBERS}
            if any(values[name] is None for name in _MONEY_OR_VOLUME):
                reject("metricas_ausentes")
                continue
            if any(values[name] is not None and values[name] < 0 for name in _NON_NEGATIVE):  # type: ignore[operator]
                reject("valor_negativo")
                continue
            orders, direct, indirect = values["orders"], values["direct_orders"], values["indirect_orders"]
            if None not in (orders, direct, indirect) and direct + indirect != orders:  # type: ignore[operator]
                reject("vendas_nao_fecham")
                continue
            direct_revenue, indirect_revenue = values["direct_revenue"], values["indirect_revenue"]
            if (direct_revenue is not None and indirect_revenue is not None
                    and abs(direct_revenue + indirect_revenue - values["revenue"]) > MONEY_TOLERANCE):  # type: ignore[operator]
                reject("receita_nao_fecha")
                continue
            natural_key = f"{campaign}|{start.isoformat()}|{end.isoformat()}"
            if natural_key in seen:
                reject("linha_duplicada")
                continue
            seen.add(natural_key)

            impressions = values["impressions"]
            assert impressions is not None
            parts, note = _shares(impressions, parse_ml_decimal(raw("share_won")),
                                  parse_ml_decimal(raw("share_lost_budget")), parse_ml_decimal(raw("share_lost_rank")))
            top = parse_ml_decimal(raw("share_top_search")) if parts is not None else None
            period_days = (end - start).days + 1
            report.rows.append({
                "source_row": number,
                "campaign_name": campaign,
                "campaign_status": str(raw("status") or "").strip() or None,
                "week_from": start.isoformat(),
                "week_to": end.isoformat(),
                "period_days": period_days,
                "partial_week": period_days < FULL_PERIOD_DAYS,
                **{name: _text(values[name]) for name in _STORED_NUMBERS},
                "share_won": _text(parts[0]) if parts else None,
                "share_lost_budget": _text(parts[1]) if parts else None,
                "share_lost_rank": _text(parts[2]) if parts else None,
                "share_top_search": _text(top),
                "shares_available": parts is not None,
                "shares_note": note,
                "natural_key": natural_key,
                "source_version": SOURCE_VERSION,
            })
        return report
    finally:
        workbook.close()


def _day_month(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}"


def _share_summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Causa da perda de impressões por linha, sem tirar média de percentuais.

    A participação é nativa de cada campanha-semana e não é aditiva (catálogo de métricas: ``native_period_only``).
    Cada linha é classificada pelos próprios valores; o que se soma é contagem e gasto. Linha sem impressão não tem
    participação por natureza e não conta como lacuna.
    """
    return summarize_classes(r for r in rows if r["shares_available"] or Decimal(r["impressions"]) > 0)


def summary(report: CampaignSummaryReport) -> dict[str, Any]:
    rows = report.rows
    spend = sum((Decimal(r["spend"]) for r in rows), Decimal(0))
    revenue = sum((Decimal(r["revenue"]) for r in rows), Decimal(0))
    clicks = sum((Decimal(r["clicks"]) for r in rows), Decimal(0))
    impressions = sum((Decimal(r["impressions"]) for r in rows), Decimal(0))
    latest: dict[str, dict[str, Any]] = {}
    for r in sorted(rows, key=lambda x: x["week_to"]):
        latest[r["campaign_name"]] = r  # status, orçamento e meta de ROAS são os da data da exportação
    period = (min(r["week_from"] for r in rows), max(r["week_to"] for r in rows)) if rows else None
    partial = sorted({(r["week_from"], r["week_to"], r["period_days"]) for r in rows if r["partial_week"]})
    share = _share_summary(rows)

    warnings = ["Orçamento diário, ROAS objetivo e status são os da data da exportação e valem para a campanha inteira."]
    for week_from, week_to, days in partial:
        warnings.append(f"Período de {_day_month(week_from)} a {_day_month(week_to)}: {days} de {FULL_PERIOD_DAYS} dias. "
                        "Fica marcado como incompleto e não entra em comparações semana a semana.")
    if share["rows_without_share"]:
        warnings.append(
            f"{share['rows_without_share']} linha(s) com impressões sem participação calculada pelo Mercado Livre "
            "(em geral o período mais recente). A participação fica indisponível nelas; gasto e vendas valem.")
    if report.ignored_sheets:
        names = ", ".join(f"'{n}'" for n in report.ignored_sheets)
        warnings.append(f"A aba {names} repete o mesmo cabeçalho e foi ignorada; só '{report.sheet}' foi lida, para não contar em dobro.")
    reasons: dict[str, int] = {}
    for q in report.quarantine:
        reasons[q["reason_code"]] = reasons.get(q["reason_code"], 0) + 1
    if reasons:
        detail = "; ".join(f"{n} × {_QUARANTINE_TEXT[code].rstrip('.').lower()}" for code, n in sorted(reasons.items()))
        warnings.append(f"{len(report.quarantine)} linha(s) em quarentena e fora dos totais: {detail}.")

    return {
        "detected": "ml_campaign_summary",
        "label": "Relatório de campanha (Mercado Ads › Campanhas)",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "period": {"from": period[0], "to": period[1]} if period else None,
        "rows_read": len(rows) + len(report.quarantine),
        "rows_valid": len(rows),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": [{"message": _QUARANTINE_TEXT[code], "rows": n}
                               for code, n in sorted(reasons.items(), key=lambda item: -item[1])],
        "campaigns": len(latest),
        "weeks": len({(r["week_from"], r["week_to"]) for r in rows}),
        "impressions": str(impressions),
        "spend": str(spend.quantize(Decimal("0.01"))),
        "attributed_revenue": str(revenue.quantize(Decimal("0.01"))),
        "cpc": str((spend / clicks).quantize(Decimal("0.01"))) if clicks else None,
        "acos_percent": str((spend / revenue * 100).quantize(Decimal("0.01"))) if revenue else None,
        "roas": str((revenue / spend).quantize(Decimal("0.01"))) if spend else None,
        "impression_share": share,
        "campaign_settings": [
            {"campaign": name, "status": r["campaign_status"], "daily_budget": r["daily_budget"], "roas_target": r["roas_target"]}
            for name, r in sorted(latest.items())
        ],
        "partial_weeks": [{"from": a, "to": b, "days": d} for a, b, d in partial],
        "warnings": warnings,
    }

