"""Serviço da inteligência de anúncios: lê o que está publicado, calcula uma vez por versão dos dados e pagina a tabela.

O cálculo (``ads_intelligence.build``) leva menos de um segundo para milhares de anúncios, mas a tela faz várias
chamadas (resumo e páginas da tabela). O resultado fica em memória por (workspace, perfil, versão dos dados, período):
importar ou reverter um lote troca a versão e a próxima chamada recalcula. O recorte global de período da tela não vale
aqui: o relatório de Ads é um período fechado, escolhido pelo seletor de relatório da própria tela.
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from backend.app.analytics import ads_intelligence as ai
from backend.app.api.pagination import PageParams, page_envelope
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import reset_period, set_period

MAX_CACHED = 6
SOURCE = "Relatório de Anúncios patrocinados (Mercado Ads › Relatórios), importado das planilhas"
_cache: OrderedDict[tuple[str, str, str, tuple[str | None, str | None] | None], dict[str, Any]] = OrderedDict()
_lock = threading.Lock()

# Ordenações aceitas na tabela de anúncios (nome → coluna da linha). Sempre com desempate por ``key``.
SORTS = ("spend", "revenue", "roas", "roas_shrunk", "clicks", "orders", "cvr_percent", "cpc", "expected_orders",
         "p_value_low", "clicks_missing", "stop_loss_spend", "campaign", "title")
TEXT_SORTS = {"campaign", "title"}
VERDICT_GROUPS = {
    "evidence": ("sem_venda_forte", "sem_venda_provavel"),   # a falta de venda não parece acaso
}
WASTE = "waste"   # gastou e não vendeu, com qualquer nível de evidência ou sem base: o mesmo critério de ``waste.zero_order_rows``
STATUS_GROUPS = {
    "no_ar": (ai.ACTIVE, ai.UNKNOWN),
    "fora": tuple(ai.OUT_OF_AIR),
}


def clear_cache() -> None:
    with _lock:
        _cache.clear()


def parse_period(value: str | None) -> tuple[str, str] | None:
    """``AAAA-MM-DD_AAAA-MM-DD`` → (início, fim). ``None`` = o período mais recente."""
    if not value:
        return None
    start, _, end = value.partition("_")
    return start, end


def campaign_reference(weeks: list[dict[str, Any]], periods: list[tuple[str | None, str | None]]) -> dict[str, tuple[Decimal, Decimal]] | None:
    """Gasto e receita por campanha do relatório de campanha que cobre **exatamente** os mesmos períodos; ``None`` sem ele.

    Com vários períodos (export mensal) a referência soma as linhas do relatório de campanha dos mesmos meses: comparar
    só o último faria o painel agregado parecer certo contra uma base de 11 dias.
    """
    wanted = {tuple(p) for p in periods if p and all(p)}
    if not wanted:
        return None
    totals: dict[str, list[Decimal]] = {}
    for row in weeks:
        if (row.get("week_from"), row.get("week_to")) in wanted:
            entry = totals.setdefault(row["campaign_name"], [Decimal(0), Decimal(0)])
            entry[0] += Decimal(str(row.get("spend") or 0))
            entry[1] += Decimal(str(row.get("revenue") or 0))
    return {name: (spend, revenue) for name, (spend, revenue) in totals.items()} or None


def analysis(store: LocalStore, workspace_id: str, profile_id: str, period: tuple[str, str] | None = None) -> dict[str, Any]:
    """Painel completo (com a tabela de anúncios); sem ``period``, soma todos os períodos do relatório."""
    key = (workspace_id, profile_id, store.data_version(workspace_id, profile_id), period)
    with _lock:
        cached = _cache.get(key)
        if cached is not None:
            _cache.move_to_end(key)
            return cached
        token = set_period(None)
        try:
            facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad")
            weeks = store.list_campaign_summary_weeks(workspace_id, profile_id)
        finally:
            reset_period(token)
        history = len({(w["week_from"], w["week_to"]) for w in weeks if not w.get("partial_week")})
        items = ai.rows_from_facts(facts)
        wanted = [period] if period else [(p["from"], p["to"]) for p in ai.periods_of(items)]
        result = ai.build(items, period=period, history_weeks=history, reference=campaign_reference(weeks, wanted))
        result["workspace_id"], result["profile_id"] = workspace_id, profile_id
        result["data_as_of"] = (result.get("period") or {}).get("to")
        result["calculated_at"] = datetime.now(UTC).isoformat()
        result["source"] = SOURCE
        _cache[key] = result
        _cache.move_to_end(key)
        while len(_cache) > MAX_CACHED:
            _cache.popitem(last=False)
        return result


def summary(store: LocalStore, workspace_id: str, profile_id: str, period: tuple[str, str] | None = None) -> dict[str, Any]:
    """O painel sem a tabela de anúncios (que vem paginada por ``ads_page``)."""
    result = analysis(store, workspace_id, profile_id, period)
    return {**{k: v for k, v in result.items() if k != "ads"}, "ads_total": len(result.get("ads") or [])}


def _sort_value(row: dict[str, Any], column: str) -> Any:
    value = row.get(column)
    if value is None:
        return None
    if column in TEXT_SORTS:
        return ai._fold(value)
    return float(value)


def ads_page(
    store: LocalStore, workspace_id: str, profile_id: str, params: PageParams, *, period: tuple[str, str] | None = None,
    campaign: str | None = None, verdict: str | None = None, status_group: str | None = None, q: str | None = None,
    highlight: bool = False, sort: str = "spend", direction: str = "desc",
) -> dict[str, Any]:
    """Uma página da tabela de anúncios, filtrada e ordenada aqui (nada de milhares de linhas no navegador)."""
    result = analysis(store, workspace_id, profile_id, period)
    rows: list[dict[str, Any]] = result.get("ads") or []
    total = len(rows)
    if campaign:
        rows = [r for r in rows if r["campaign"] == campaign]
    if verdict == WASTE:
        rows = [r for r in rows if r["orders"] == 0 and Decimal(r["spend"]) > 0]
    elif verdict:
        wanted = set(VERDICT_GROUPS.get(verdict, (verdict,)))
        rows = [r for r in rows if r["verdict"] in wanted]
    if status_group:
        wanted_status = set(STATUS_GROUPS.get(status_group, (status_group,)))
        rows = [r for r in rows if r["status_group"] in wanted_status]
    if highlight:
        rows = [r for r in rows if r["highlight"]]
    if q and q.strip():
        needle = ai._fold(q)
        rows = [r for r in rows if needle in ai._fold(f"{r['title'] or ''} {r['ad_id']} {r['campaign']}")]
    # Duas passadas estáveis: primeiro o desempate, depois a coluna; ausente vai sempre para o fim.
    ordered = sorted(rows, key=lambda r: r["key"])
    present = [r for r in ordered if _sort_value(r, sort) is not None]
    missing = [r for r in ordered if _sort_value(r, sort) is None]
    present.sort(key=lambda r: _sort_value(r, sort), reverse=direction == "desc")
    ordered = present + missing
    start = params.offset
    page = ordered[start:start + params.limit]
    envelope = page_envelope(page, params, total=total, filtered_total=len(ordered), sort=f"{sort}:{direction}", tie_breaker="key")
    envelope.update({"period": result.get("period"), "data_as_of": result.get("data_as_of"),
                     "calculated_at": result.get("calculated_at"), "source": SOURCE, "status": result.get("status")})
    return envelope
