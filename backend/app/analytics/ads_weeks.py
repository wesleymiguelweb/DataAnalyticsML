"""Gasto semanal de Ads por campanha, completo: relatório de campanha + campanhas que só o relatório por espaço traz.

Achado nas exportações reais (dez/2026): o relatório de campanha (Mercado Ads › Campanhas) lista só as campanhas que
existem na hora da exportação. Uma campanha encerrada some de todas as semanas, inclusive das antigas: na semana de
02 a 08/11/2026 a campanha "11.11" gastou R$ 177,40 e só aparece no relatório por espaço (Campanhas por espaço), que
guarda o histórico. Somar só o relatório de campanha subestimava o gasto da semana em 16%.

Regra, por semana completa (segunda a domingo, 7 dias cobertos):
- campanha presente no relatório de campanha: vale ele (traz receita direta/indireta, unidades e participação);
- campanha ausente dele e presente no relatório por espaço: entra a soma dos espaços dessa campanha, marcada
  ``source = "placement"``;
- os dois nunca são somados para a mesma campanha. Nomes são comparados sem acento, caixa e espaços repetidos.

Os dois relatórios diferem até ~3% no gasto da mesma campanha (ex.: R$ 307,35 × R$ 304,03), por isso nenhum substitui
o outro onde os dois existem.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Mapping
from decimal import Decimal
from typing import Any

FIELDS = ("spend", "revenue", "clicks", "impressions", "orders")
WEEK_DAYS = 7


def campaign_key(name: Any) -> str:
    text = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().casefold()
    return re.sub(r"\s+", " ", text).strip()


def _dec(raw: Any) -> Decimal | None:
    if raw is None or raw == "":
        return None
    return Decimal(str(raw))


def _complete_placement(row: Mapping[str, Any]) -> bool:
    days = row.get("days_covered")
    return not row.get("partial_week") and (days is None or int(days) == WEEK_DAYS)


def placement_by_campaign(rows: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Linhas campanha × semana a partir do relatório por espaço (soma dos espaços), só semanas completas."""
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for row in rows:
        if not _complete_placement(row):
            continue
        key = (str(row["week_from"]), str(row["week_to"]), campaign_key(row.get("campaign_name")))
        target = grouped.setdefault(key, {
            "week_from": key[0], "week_to": key[1], "campaign_name": row.get("campaign_name"),
            "partial_week": False, "period_days": WEEK_DAYS, "source": "placement",
            **{name: Decimal(0) for name in FIELDS},
        })
        for name in FIELDS:
            value = _dec(row.get(name))
            # ausente em algum espaço deixa a campanha sem o valor (nunca vira zero)
            target[name] = None if value is None or target[name] is None else target[name] + value
    return [{**r, **{n: None if r[n] is None else str(r[n]) for n in FIELDS}} for r in grouped.values()]


def merge(campaign_rows: Iterable[Mapping[str, Any]],
          placement_rows: Iterable[Mapping[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Linhas do relatório de campanha + campanhas que só o relatório por espaço tem, por semana completa.

    Devolve as linhas (formato do relatório de campanha) e, por semana completada, ``whole_week`` (a semana inteira
    veio do relatório por espaço, porque o de campanha não a cobre) e as campanhas completadas com o gasto de cada uma.
    """
    rows = [dict(r) for r in campaign_rows]
    complete = [r for r in rows if not r.get("partial_week")]
    present = {(str(r["week_from"]), campaign_key(r.get("campaign_name"))) for r in complete}
    covered_weeks = {str(r["week_from"]) for r in complete}
    filled: dict[str, dict[str, Any]] = {}
    for row in placement_by_campaign(placement_rows):
        if (row["week_from"], campaign_key(row["campaign_name"])) in present:
            continue
        rows.append(row)
        week = filled.setdefault(row["week_from"], {"whole_week": row["week_from"] not in covered_weeks, "campaigns": []})
        week["campaigns"].append({"campaign": row["campaign_name"], "spend": row["spend"]})
    return rows, filled
