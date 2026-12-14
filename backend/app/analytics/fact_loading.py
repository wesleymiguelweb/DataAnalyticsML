"""Qual fonte de fatos vale, e em que grão — a regra, em um lugar só.

Estava dentro do router de analytics (`_load_ads_facts`, `_filter_facts_by_date`, `_has_period_facts`),
onde seis endpoints a usavam. A história do período precisa da mesma escolha para narrar os mesmos
números que as telas mostram, e duas cópias da regra divergiriam na primeira mudança — por isso ela
mora aqui, na camada de análise, e o router passou a importar.

Nada aqui calcula métrica: só escolhe linhas e declara de onde vieram.
"""

from __future__ import annotations

from typing import Any


def filter_facts_by_date(
    facts: list[dict[str, Any]], date_from: str | None, date_to: str | None
) -> list[dict[str, Any]]:
    """Filtra fatos publicados pela coluna `fact_date` (ISO), sem ler o payload."""
    selected: list[dict[str, Any]] = []
    for fact in facts:
        fact_date = str(fact.get("fact_date") or "")
        if (date_from or date_to) and not fact_date:
            continue
        if date_from and fact_date and fact_date < date_from:
            continue
        if date_to and fact_date and fact_date > date_to:
            continue
        selected.append(fact)
    return selected


def has_period_facts(facts: list[dict[str, Any]]) -> bool:
    """Alguma linha cobre mais de um dia? Então é total de período, não observação diária."""
    for fact in facts:
        start = fact.get("period_start")
        end = fact.get("period_end")
        if start and end and str(start)[:10] != str(end)[:10]:
            return True
    return False


def load_ads_facts(
    store: Any,
    *,
    workspace_id: str,
    profile_id: str,
    date_from: str | None = None,
    date_to: str | None = None,
) -> tuple[list[dict[str, Any]], str]:
    """Fatos de Ads com fonte declarada.

    Preferência para os fatos nativos persistidos. A origem escolhida é devolvida para ser exibida ao
    usuário e distingue observação diária de total agregado por período — um total nunca é
    apresentado como dia.
    """
    native_period = store.get_ads_metric_date_range(workspace_id, profile_id)
    if native_period:
        native = store.list_ads_metrics(
            workspace_id=workspace_id,
            profile_id=profile_id,
            start_date=date_from,
            end_date=date_to,
        )
        return native, "ads_period" if has_period_facts(native) else "ads_daily"
    imported = filter_facts_by_date(
        store.list_silver_facts(workspace_id, "product_ads", limit=50000, profile_id=profile_id),
        date_from,
        date_to,
    )
    return imported, "imported_product_ads"
