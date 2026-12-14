"""Monta a tela de Projeção: série diária de vendas, fechamento do mês, ritmo para a meta e cenário de Ads.

A matemática fica em ``projection`` e ``ads_scenario`` (funções puras). Aqui só se lê o que está publicado, se descarta
o dia que ainda não terminou e se junta a meta e a margem mínima digitadas.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from backend.app.analytics import ads_scenario, management, projection, sales_completeness
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period

GOAL_SETTING = "meta_faturamento"
MARGIN_SETTING = "margem_minima_contribuicao"
MARGIN_KEY = "__conta__"
DEFAULT_MIN_MARGIN = Decimal(3)
MAX_HISTORY_DAYS = 400

SOURCE = "Vendas publicadas (relatório de vendas do Mercado Livre) e relatório de campanha (Mercado Ads)"

HOW_TO_READ = [
    ("A projeção soma o faturamento bruto já realizado no mês com a média de cada dia da semana nas últimas 8 semanas "
     "para os dias que faltam. Ela só é usada se, nos meses anteriores, errou menos que o simples ritmo do mês."),
    ("A faixa é o erro médio medido nesse teste com meses anteriores, não um intervalo de confiança: o pior erro "
     "medido aparece junto e o mês real pode ficar fora da faixa."),
    ("A meta é o valor que você digita para o mês; o app não inventa meta. O ritmo semanal mostra quanto cada semana "
     "precisa render para fechar a meta, na proporção do que o método projeta para a semana."),
    "A margem mínima de contribuição só pode ser conferida com o custo do produto informado; sem custo, ela fica indisponível.",
    "O cenário de Ads é o melhor cenário estimado (limite superior otimista) de quanto mais verba poderia render, não uma previsão.",
]


def _decimal(raw: Any) -> Decimal | None:
    if raw in (None, ""):
        return None
    try:
        return Decimal(str(raw))
    except InvalidOperation:
        return None


def daily_gross_sales(store: LocalStore, workspace_id: str, profile_id: str, first: date, last: date) -> dict[date, Decimal]:
    result = management._run(store, Period(first, last), "vendas", ["faturamento_bruto"], ["dia"],
                             workspace_id=workspace_id, profile_id=profile_id)
    daily: dict[date, Decimal] = {}
    for row in result["rows"]:
        key, value = row["keys"].get("dia"), management._d(row["values"].get("faturamento_bruto"))
        if key and value is not None:
            daily[date.fromisoformat(key)] = value
    return daily


def complete_sales_window(
    store: LocalStore, workspace_id: str, profile_id: str, today: date,
) -> tuple[date, date, int, list[str]] | None:
    """Primeiro dia de venda e último dia **completo**: o dia em curso fica de fora, porque a planilha costuma ser
    exportada antes de ele terminar. Devolve também os dias sem importação até ontem e os avisos."""
    sales_range = store.get_order_lines_date_range(workspace_id, profile_id)
    if not sales_range:
        return None
    first, last_sale = date.fromisoformat(sales_range["from"]), date.fromisoformat(sales_range["to"])
    yesterday = today - timedelta(days=1)
    as_of = min(last_sale, yesterday)
    stale_days = max((yesterday - as_of).days, 0)
    notes: list[str] = []
    if last_sale > as_of and last_sale >= today:
        notes.append(f"O dia {last_sale.strftime('%d/%m/%Y')} ficou de fora: a planilha foi exportada antes de ele terminar.")
    if stale_days:
        notes.append(f"Última venda importada em {as_of.strftime('%d/%m/%Y')}: {stale_days} dia(s) sem importar vendas até ontem. "
                     "A projeção parte do último dia importado.")
    return first, as_of, stale_days, notes


def build(store: LocalStore, *, workspace_id: str, profile_id: str, today: date) -> dict[str, Any]:
    window_info = complete_sales_window(store, workspace_id, profile_id, today)
    if window_info is None:
        return {"status": "empty", "message": "Nenhuma venda publicada. Importe a planilha de vendas para ver a projeção."}
    first, as_of, stale_days, notes = window_info

    history_from = max(first, as_of - timedelta(days=MAX_HISTORY_DAYS))
    daily = daily_gross_sales(store, workspace_id, profile_id, history_from, as_of)
    result = projection.month_end_projection(daily, as_of=as_of)
    # Planilha de vendas reprovada na conferência com o relatório de desempenho do ML: projetar um recorte daria
    # um fechamento de mês que não existe. O ritmo também não vale.
    evidence = sales_completeness.evidence(store, workspace_id, profile_id)
    if result.get("status") == "ok" and evidence.reference_fails(history_from, as_of):
        reasons = evidence.period(history_from, as_of)["reasons"]
        result = {**projection._insufficient(result, "Vendas incompletas: " + " ".join(r for r in reasons if "Mercado Livre" in r), None),
                  "run_rate": None}

    month = result["month"]
    goals = store.list_ads_settings(workspace_id, profile_id, GOAL_SETTING)
    margins = store.list_ads_settings(workspace_id, profile_id, MARGIN_SETTING)
    target = _decimal((goals.get(month) or {}).get("value"))
    margin = _decimal((margins.get(MARGIN_KEY) or {}).get("value"))
    min_margin = DEFAULT_MIN_MARGIN if margin is None else margin

    month_start = date.fromisoformat(f"{month}-01")
    coverage = None
    if as_of >= month_start:
        window = management.Window(month_start, as_of, "mês em andamento")
        coverage = _decimal(management._cost_coverage(store, window, workspace_id, profile_id).get("coverage_pct"))
    goal = projection.goal_pace(result, target=target, cost_coverage_pct=coverage, min_margin_pct=min_margin)

    campaigns = store.list_campaign_summary_weeks(workspace_id, profile_id)
    scenario = ads_scenario.ads_scenario(campaigns)

    return {
        **result,
        "goal": {**goal, "month": month},
        "ads_scenario": scenario,
        "data_notes": notes,
        "stale_days": stale_days,
        "data_as_of": as_of.isoformat(),
        "calculated_at": datetime.now(UTC).isoformat(),
        "source": SOURCE,
        "how_to_read": HOW_TO_READ,
    }
