"""Monta a tela de indicadores semanais: relatório semanal de campanha publicado + faturamento da loja por semana."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from backend.app.analytics import ads_weeks, management, sales_completeness, weekly_indicators
from backend.app.analytics.projection_service import complete_sales_window
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period

SOURCE = ("Relatório de campanha (Mercado Ads › Campanhas), completado pelo relatório Campanhas por espaço para campanhas "
          "encerradas, e vendas publicadas (relatório de vendas do Mercado Livre)")

HOW_TO_READ = [
    ("Cada coluna é um período completo do relatório de campanha: o ideal é a semana (segunda a domingo), mas o relatório "
     "também pode vir por mês. Períodos de menos de 7 dias aparecem à parte e ficam fora das contas."),
    ("Quando o relatório não vem em semanas, cada coluna mostra os dias do período e o gráfico usa a média por dia: um "
     "período de 31 dias soma mais gasto que um de 11, e comparar totais seria enganoso."),
    ("Gasto, receita atribuída, impressões, cliques e pedidos são somados entre as campanhas. CTR, CPC, ACOS, ROAS e conversão "
     "saem da razão dessas somas, nunca da média das taxas de cada campanha."),
    "Valor ausente ou denominador zero aparece como \"indisponível\", nunca como zero.",
    ("Variação é contra o período anterior: percentual para valores e ROAS, pontos percentuais para as taxas. Gasto, receita, "
     "pedidos, impressões e cliques só variam entre períodos da mesma duração (ou entre dois meses inteiros); ROAS, ACOS, "
     "CTR, CPC e conversão são razões e comparam sempre."),
    ("Faturamento bruto da loja só aparece nas semanas com todos os 7 dias de vendas importados. A razão gasto ÷ faturamento "
     "bruto aproxima o TACOS (que usa receita líquida)."),
    "A receita atribuída é bruta e é a que o Mercado Livre atribui aos anúncios: não é lucro nem prova de causa.",
    ("O relatório de campanha só lista campanhas que existem na hora da exportação: uma campanha encerrada some de todas as "
     "semanas. Quando o relatório Campanhas por espaço traz essa campanha na semana, ela entra com o gasto de lá e é "
     "listada à parte."),
]


def _complete_sales_weeks(store: LocalStore, workspace_id: str, profile_id: str, today: date) -> dict[str, Decimal]:
    window = complete_sales_window(store, workspace_id, profile_id, today)
    if window is None:
        return {}
    first, as_of, _stale, _notes = window
    result = management._run(store, Period(first, as_of), "vendas", ["faturamento_bruto"], ["semana"],
                             workspace_id=workspace_id, profile_id=profile_id)
    # Semana completa = 7 dias dentro dos lotes de vendas e sem reprovação na conferência com o relatório de
    # desempenho do ML. Semana de um recorte de vendas daria "gasto ÷ faturamento" absurdo.
    evidence = sales_completeness.evidence(store, workspace_id, profile_id)
    gross: dict[str, Decimal] = {}
    for row in result["rows"]:
        key, value = row["keys"].get("semana"), management._d(row["values"].get("faturamento_bruto"))
        if not key or value is None:
            continue
        start = date.fromisoformat(key)
        end = start + timedelta(days=6)
        if start >= first and end <= as_of and evidence.covers(start, end):
            gross[start.isoformat()] = value
    return gross


def build(store: LocalStore, *, workspace_id: str, profile_id: str, today: date, weeks: int) -> dict[str, Any]:
    rows, filled = ads_weeks.merge(
        store.list_campaign_summary_weeks(workspace_id, profile_id),
        store.list_campaign_weeks(workspace_id, profile_id, date_from="0001-01-01", date_to="9999-12-31"),
    )
    sales = _complete_sales_weeks(store, workspace_id, profile_id, today)
    result = weekly_indicators.weekly_indicators(rows, weeks=weeks, sales_gross=sales)
    shown = {week["from"] for week in result["weeks"]}
    result["filled_from_placement"] = [{"week_from": start, **week}
                                       for start, week in sorted(filled.items()) if start in shown]
    result["data_as_of"] = result["weeks"][-1]["to"] if result["weeks"] else None
    result["calculated_at"] = datetime.now(UTC).isoformat()
    result["source"] = SOURCE
    result["how_to_read"] = HOW_TO_READ
    return result
