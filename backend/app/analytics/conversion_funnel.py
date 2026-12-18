"""Funil de conversao e arvore campanha -> grupo -> anuncio.

Responde duas perguntas do usuario em linguagem de negocio:

1. "Onde estou perdendo vendas?"  -> funil (impressoes -> cliques -> contagem
   atribuida a Ads -> receita), com unidades separadas de pedidos distintos.
2. "Qual campanha/grupo/anuncio merece mais verba?" -> arvore com a economia
   de cada anuncio (ACOS, break-even, contribuicao pos-Ads) e a acao sugerida.

Regras mantidas:
- Nenhum ausente vira zero: cada etapa declara `available`.
- A contagem do Ads nunca e comparada a pedidos distintos sem chave e grao
  compativeis.
- A economia por anuncio vem de `build_ad_profitability`, que exige
  `listing_id` para amarrar anuncio e pedido.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.ad_profitability import build_ad_profitability
from backend.app.analytics.br_text import money as br_money
from backend.app.analytics.order_dre import CANCELLED_STATUSES, RETURNED_STATUSES
from backend.app.analytics.statistics import wilson_interval

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


def _as_decimal(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    if isinstance(value, int):
        return Decimal(value)
    text = str(value).strip()
    if not text:
        return None
    try:
        return Decimal(text)
    except ArithmeticError:
        return None


def _as_int(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    number = _as_decimal(value)
    if number is None:
        return None
    return int(number)


def _money_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _multiple_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _ratio(numerator: Decimal | None, denominator: Decimal | None) -> Decimal | None:
    if numerator is None or denominator in (None, ZERO):
        return None
    return numerator / denominator


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        parsed = json.loads(value)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(value, dict):
        return value
    return row if isinstance(row, dict) else {}


def _classify_status(raw: Any) -> str:
    normalized = str(raw or "").strip().lower()
    if normalized in CANCELLED_STATUSES:
        return "cancelled"
    if normalized in RETURNED_STATUSES:
        return "returned"
    return "recognized"


def _text(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def _paid_totals(ad_facts: list[dict[str, Any]]) -> dict[str, Any]:
    totals: dict[str, Any] = {
        "impressions": 0,
        "clicks": 0,
        "attributed_orders": 0,
        "attributed_units": 0,
        "direct_attributed_units": 0,
        "indirect_attributed_units": 0,
        "direct_units_rows": 0,
        "indirect_units_rows": 0,
        "spend": ZERO,
        "attributed_revenue": ZERO,
        "direct_attributed_revenue": ZERO,
        "indirect_attributed_revenue": ZERO,
        # Receita de linhas em que a origem não separou direta/indireta: fica explícita para o
        # rateio não parecer completo nem sumir sem explicação. direta + indireta + sem rateio = total.
        "unallocated_attributed_revenue": ZERO,
        "direct_revenue_rows": 0,
        "indirect_revenue_rows": 0,
        "impressions_rows": 0,
        "clicks_rows": 0,
        "orders_rows": 0,
        "units_rows": 0,
        "spend_rows": 0,
        "revenue_rows": 0,
        "has_impressions": False,
        "has_clicks": False,
        "has_orders": False,
        "has_units": False,
        "has_spend": False,
        "has_revenue": False,
        "currency": None,
        "currency_codes": set(),
        "currency_rows": 0,
        "rows": 0,
    }
    for fact in ad_facts:
        payload = _payload(fact)
        totals["rows"] += 1
        impressions = _as_int(payload.get("impressions"))
        if impressions is not None:
            totals["impressions"] += impressions
            totals["impressions_rows"] += 1
        clicks = _as_int(payload.get("clicks"))
        if clicks is not None:
            totals["clicks"] += clicks
            totals["clicks_rows"] += 1
        orders = _as_int(
            payload.get("attributed_orders")
        )
        if orders is not None:
            totals["attributed_orders"] += orders
            totals["orders_rows"] += 1
        units = _as_int(
            payload.get("attributed_units")
            if payload.get("attributed_units") is not None
            else payload.get("total_attributed_units")
        )
        if units is not None:
            totals["attributed_units"] += units
            totals["units_rows"] += 1
        for field in ("direct_attributed_units", "indirect_attributed_units"):
            value = _as_int(payload.get(field))
            if value is not None:
                totals[field] += value
                row_key = "direct_units_rows" if field.startswith("direct_") else "indirect_units_rows"
                totals[row_key] += 1
        spend = _as_decimal(payload.get("spend"))
        if spend is not None:
            totals["spend"] += spend
            totals["spend_rows"] += 1
        revenue_value = payload.get("attributed_revenue")
        if revenue_value is None:
            revenue_value = payload.get("total_attributed_revenue")
        revenue = _as_decimal(revenue_value)
        if revenue is not None:
            totals["attributed_revenue"] += revenue
            totals["revenue_rows"] += 1
        direct_value = _as_decimal(payload.get("direct_attributed_revenue"))
        indirect_value = _as_decimal(payload.get("indirect_attributed_revenue"))
        if direct_value is not None and indirect_value is not None:
            totals["direct_attributed_revenue"] += direct_value
            totals["direct_revenue_rows"] += 1
            totals["indirect_attributed_revenue"] += indirect_value
            totals["indirect_revenue_rows"] += 1
        # Linha com receita que a origem não dividiu (ou cuja diferença passou de R$ 1,00): o total
        # entra e a parcela sem rateio sai do residual no fim, em `_split_residual`.
        currency = _text(payload.get("currency") or payload.get("currency_code"))
        if currency:
            totals["currency_codes"].add(currency.upper())
            totals["currency_rows"] += 1
    totals["mixed_currency"] = len(totals["currency_codes"]) > 1
    totals["currency"] = next(iter(totals["currency_codes"])) if len(totals["currency_codes"]) == 1 else None
    totals["currency_coverage_complete"] = (
        bool(totals["rows"])
        and totals["currency_rows"] == totals["rows"]
        and not totals["mixed_currency"]
    )
    totals["has_impressions"] = bool(totals["rows"]) and totals["impressions_rows"] == totals["rows"]
    totals["has_clicks"] = bool(totals["rows"]) and totals["clicks_rows"] == totals["rows"]
    totals["has_orders"] = bool(totals["rows"]) and totals["orders_rows"] == totals["rows"]
    totals["has_units"] = bool(totals["rows"]) and totals["units_rows"] == totals["rows"]
    totals["has_spend"] = bool(totals["rows"]) and totals["spend_rows"] == totals["rows"]
    totals["has_revenue"] = bool(totals["rows"]) and totals["revenue_rows"] == totals["rows"]
    totals["has_direct_revenue"] = (
        bool(totals["rows"])
        and totals["direct_revenue_rows"] == totals["rows"]
        and totals["currency_coverage_complete"]
    )
    totals["has_indirect_revenue"] = (
        bool(totals["rows"])
        and totals["indirect_revenue_rows"] == totals["rows"]
        and totals["currency_coverage_complete"]
    )
    totals["has_direct_units"] = bool(totals["rows"]) and totals["direct_units_rows"] == totals["rows"]
    totals["has_indirect_units"] = bool(totals["rows"]) and totals["indirect_units_rows"] == totals["rows"]
    if not totals["currency_coverage_complete"]:
        totals["has_spend"] = False
        totals["has_revenue"] = False
    _split_residual(totals)
    return totals


def _split_residual(totals: dict[str, Any]) -> None:
    """Fecha a conta do rateio: direta + indireta + sem rateio = total.

    O residual é ``total − direta − indireta``, e não a soma das linhas sem divisão: assim a
    diferença de arredondamento de R$ 1,00 que a origem deixa em algumas linhas também aparece, em
    vez de sumir da conta. Sem total de receita publicável, ou sem nenhuma linha rateada, não há
    residual a declarar (``None``).
    """
    if not totals["has_revenue"] or not (totals["direct_revenue_rows"] or totals["indirect_revenue_rows"]):
        totals["unallocated_attributed_revenue"] = None
        return
    residual = (totals["attributed_revenue"] - totals["direct_attributed_revenue"]
                - totals["indirect_attributed_revenue"])
    totals["unallocated_attributed_revenue"] = residual if residual > ZERO else ZERO


def _revenue_split_status(totals: dict[str, Any]) -> str:
    """Estado do rateio: completo, parcial (sobrou parcela sem rateio) ou indisponível."""
    if (
        not totals["rows"]
        or not totals["has_revenue"]
        or not (totals["direct_revenue_rows"] or totals["indirect_revenue_rows"])
    ):
        return "unavailable"
    complete = (
        totals["direct_revenue_rows"] == totals["rows"]
        and totals["indirect_revenue_rows"] == totals["rows"]
        and totals["unallocated_attributed_revenue"] == ZERO
    )
    return "complete" if complete else "partial"


def _select_non_overlapping_ads_facts(
    ad_facts: list[dict[str, Any]], ads_source: str
) -> tuple[list[dict[str, Any]], str | None, bool]:
    """Use one native grain per query so parent and child metrics never add together."""
    if ads_source != "ads_daily" or not ad_facts:
        return ad_facts, "ad_daily" if ads_source == "imported_product_ads" and ad_facts else None, False

    grain_rows: dict[str, list[dict[str, Any]]] = {}
    for fact in ad_facts:
        grain = _text(_payload(fact).get("metric_grain"))
        if grain:
            grain_rows.setdefault(grain, []).append(fact)
    if not grain_rows:
        return ad_facts, None, False

    preferred = next(
        (grain for grain in ("aggregate_profile", "campaign", "ad_group", "ad") if grain in grain_rows),
        None,
    )
    if preferred is None:
        return ad_facts, None, False
    selected = grain_rows[preferred]
    return selected, preferred, len(selected) != len(ad_facts)


def _source_period(
    facts: list[dict[str, Any]],
    date_keys: tuple[str, ...],
    end_keys: tuple[str, ...] | None = None,
) -> dict[str, str | None]:
    """Período observado na origem (datas presentes), sem preencher lacunas."""
    observed_starts: list[str] = []
    observed_ends: list[str] = []
    for fact in facts:
        payload = _payload(fact)
        raw_start = next((payload.get(key) for key in date_keys if payload.get(key)), None)
        raw_start = raw_start or fact.get("fact_date")
        raw_end = (
            next((payload.get(key) for key in end_keys if payload.get(key)), None)
            if end_keys
            else raw_start
        )
        raw_end = raw_end or raw_start
        start_text = str(raw_start or "")[:10]
        end_text = str(raw_end or "")[:10]
        try:
            date.fromisoformat(start_text)
            date.fromisoformat(end_text)
        except ValueError:
            continue
        observed_starts.append(start_text)
        observed_ends.append(end_text)
    if not observed_starts:
        return {"from": None, "to": None}
    return {"from": min(observed_starts), "to": max(observed_ends)}


def _day(value: Any) -> date | None:
    text = value.isoformat()[:10] if isinstance(value, date) else str(value or "")[:10]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _ads_period_series(ad_facts: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Aggregate Ads facts by week/month without splitting declared periods.

    Um fato com ``period_start``/``period_end`` é uma observação agregada:
    entra apenas na série mensal, quando o intervalo cabe em um mês. Ele nunca
    é rateado entre semanas.
    """
    weekly: dict[date, list[tuple[date, date, dict[str, Any]]]] = {}
    monthly: dict[str, list[tuple[date, date, dict[str, Any]]]] = {}
    for fact in ad_facts:
        payload = _payload(fact)
        fact_date = _day(payload.get("date") or fact.get("fact_date"))
        period_start = _day(payload.get("period_start"))
        period_end = _day(payload.get("period_end"))
        is_period = (
            period_start is not None
            and period_end is not None
            and period_start != period_end
        )
        if is_period:
            if period_start.strftime("%Y-%m") != period_end.strftime("%Y-%m"):
                continue
            monthly.setdefault(period_start.strftime("%Y-%m"), []).append(
                (period_start, period_end, fact)
            )
            continue
        if fact_date is None:
            continue
        week_start = fact_date - timedelta(days=fact_date.weekday())
        month_key = fact_date.strftime("%Y-%m")
        weekly.setdefault(week_start, []).append((fact_date, fact_date, fact))
        monthly.setdefault(month_key, []).append((fact_date, fact_date, fact))

    def rollup(
        entries: list[tuple[date, date, dict[str, Any]]],
        period_start: date,
        period_end: date,
        label: str,
    ) -> dict[str, Any]:
        totals = _paid_totals([fact for _, _, fact in entries])
        spend = totals["spend"] if totals["has_spend"] else None
        revenue = totals["attributed_revenue"] if totals["has_revenue"] else None
        clicks = totals["clicks"] if totals["has_clicks"] else None
        impressions = totals["impressions"] if totals["has_impressions"] else None
        orders = totals["attributed_orders"] if totals["has_orders"] else None
        units = totals["attributed_units"] if totals["has_units"] else None
        acos = _ratio(spend, revenue) if spend is not None and revenue else None
        roas = _ratio(revenue, spend)
        ctr = _ratio(Decimal(clicks), Decimal(impressions)) if clicks is not None and impressions else None
        cvr = _ratio(Decimal(orders), Decimal(clicks)) if orders is not None and clicks else None
        observed_starts = sorted({start for start, _, _ in entries})
        observed_ends = sorted({end for _, end, _ in entries})
        observation_grain = "period" if any(start != end for start, end, _ in entries) else "day"
        return {
            "label": label,
            "period_start": period_start.isoformat(),
            "period_end": period_end.isoformat(),
            "data_from": observed_starts[0].isoformat(),
            "data_to": observed_ends[-1].isoformat(),
            "days_with_data": len(observed_starts),
            "observation_grain": observation_grain,
            "spend": _money_str(spend),
            "attributed_revenue": _money_str(revenue),
            "attributed_units": units,
            "direct_attributed_units": (
                totals["direct_attributed_units"] if totals["has_direct_units"] else None
            ),
            "indirect_attributed_units": (
                totals["indirect_attributed_units"] if totals["has_indirect_units"] else None
            ),
            "direct_attributed_revenue": _money_str(
                totals["direct_attributed_revenue"] if totals["has_direct_revenue"] else None
            ),
            "indirect_attributed_revenue": _money_str(
                totals["indirect_attributed_revenue"] if totals["has_indirect_revenue"] else None
            ),
            "unallocated_attributed_revenue": _money_str(totals["unallocated_attributed_revenue"]),
            "revenue_split_status": _revenue_split_status(totals),
            "acos_percent": _percent_str(acos * HUNDRED) if acos is not None else None,
            "roas_multiple": _multiple_str(roas),
            "ctr_percent": _percent_str(ctr * HUNDRED) if ctr is not None else None,
            "conversion_percent": _percent_str(cvr * HUNDRED) if cvr is not None else None,
        }

    weekly_rows = []
    for index, (week_start, entries) in enumerate(sorted(weekly.items()), start=1):
        week_end = week_start + timedelta(days=6)
        weekly_rows.append(rollup(entries, week_start, week_end, f"S{index} · {week_start.isoformat()}"))

    monthly_rows = []
    for month_key, entries in sorted(monthly.items()):
        year, month = (int(part) for part in month_key.split("-"))
        month_start = date(year, month, 1)
        month_end = date(year, month, 28) + timedelta(days=4)
        month_end = month_end.replace(day=1) - timedelta(days=1)
        monthly_rows.append(rollup(entries, month_start, month_end, month_key))

    return {"weekly": weekly_rows, "monthly": monthly_rows}


def _recognized_line_revenue(payload: dict[str, Any]) -> Decimal | None:
    """Receita líquida de um item reconhecido, pela mesma regra da DRE por pedido.

    Com desconto mapeado no lote, líquido = valor do item − desconto; desconto mapeado e vazio deixa o item sem
    valor (não vira desconto zero). Sem desconto mapeado, o valor do item já é o líquido declarado.
    """
    amount = _as_decimal(payload.get("line_amount"))
    if amount is None:
        return None
    mapped = {str(field) for field in (payload.get("mapped_fields") or []) if str(field)}
    if "discount_amount" in mapped:
        discount = _as_decimal(payload.get("discount_amount"))
        return None if discount is None else amount - discount
    return amount


def _order_status(statuses: set[str]) -> str:
    """Status do pedido a partir dos itens, sem depender da ordem das linhas: cancelado > devolvido > reconhecido."""
    if "cancelled" in statuses:
        return "cancelled"
    if "returned" in statuses:
        return "returned"
    return "recognized"


def _published_totals(order_facts: list[dict[str, Any]]) -> dict[str, Any]:
    """Pedidos e receita reconhecida das vendas publicadas.

    A receita é reconhecida item a item, como na DRE por pedido: num pedido com um item entregue e outro
    devolvido, o entregue é receita e o devolvido não. A contagem é por pedido, com prioridade fixa (a mesma
    da saúde da conta), para cancelados + devolvidos + reconhecidos = pedidos. O pedido misto conta como
    cancelado/devolvido, e a receita dos itens reconhecidos dele fica visível em ``mixed_status_revenue``.
    """
    orders: dict[str, dict[str, Any]] = {}
    currency_codes: set[str] = set()
    currency_rows = 0
    for index, fact in enumerate(order_facts):
        payload = _payload(fact)
        order_id = _text(payload.get("order_id"))
        key = order_id or f"row:{fact.get('fact_id') or fact.get('source_row') or index}"
        entry = orders.setdefault(
            key,
            {"statuses": set(), "revenue": ZERO, "recognized_lines": 0, "missing_revenue": False},
        )
        status = _classify_status(payload.get("order_status"))
        entry["statuses"].add(status)
        if status == "recognized":
            entry["recognized_lines"] += 1
            revenue = _recognized_line_revenue(payload)
            if revenue is None:
                entry["missing_revenue"] = True
            else:
                entry["revenue"] += revenue
        currency = _text(payload.get("currency") or payload.get("currency_code"))
        if currency:
            currency_codes.add(currency.upper())
            currency_rows += 1

    status_of = {key: _order_status(entry["statuses"]) for key, entry in orders.items()}
    counts = {kind: sum(1 for value in status_of.values() if value == kind) for kind in ("recognized", "cancelled", "returned")}
    # Pedidos com ao menos um item reconhecido: é o denominador do ticket médio da DRE por pedido.
    with_revenue = [entry for entry in orders.values() if entry["recognized_lines"]]
    mixed = [entry for key, entry in orders.items() if entry["recognized_lines"] and status_of[key] != "recognized"]
    net_revenue = sum((entry["revenue"] for entry in with_revenue), ZERO)
    mixed_currency = len(currency_codes) > 1
    currency_coverage_complete = bool(order_facts) and currency_rows == len(order_facts) and not mixed_currency
    currency = next(iter(currency_codes)) if len(currency_codes) == 1 else None
    return {
        "orders": len(orders),
        "recognized_orders": counts["recognized"],
        "cancelled_orders": counts["cancelled"],
        "returned_orders": counts["returned"],
        "revenue_orders": len(with_revenue),
        "mixed_status_orders": len(mixed),
        "mixed_status_revenue": sum((entry["revenue"] for entry in mixed), ZERO),
        "net_revenue": net_revenue,
        "has_revenue": (
            bool(with_revenue)
            and not any(entry["missing_revenue"] for entry in with_revenue)
            and currency_coverage_complete
        ),
        "currency": currency,
        "mixed_currency": mixed_currency,
        "currency_coverage_complete": currency_coverage_complete,
    }


def _stage(
    key: str,
    label: str,
    value: Decimal | int | None,
    unit: str,
    previous: Decimal | int | None,
    reading: str,
    action: str,
) -> dict[str, Any]:
    available = value is not None
    conversion: Decimal | None = None
    drop_off: Decimal | None = None
    # Apenas etapas de contagem geram taxa de conversão; etapa monetária
    # usa ticket médio, nunca percentual sobre quantidade.
    if available and unit == "count" and previous not in (None, 0) and value is not None:
        current = Decimal(value)
        base = Decimal(previous)
        if base != ZERO:
            conversion = current / base * HUNDRED
            drop_off = (base - current) / base * HUNDRED
    return {
        "key": key,
        "label": label,
        # Dinheiro trafega como string decimal; nunca como float.
        "value": _money_str(value) if (unit == "money" and isinstance(value, Decimal)) else value,
        "unit": unit,
        "available": available,
        "conversion_from_previous_percent": _percent_str(conversion),
        "drop_off_percent": _percent_str(drop_off),
        "reading": reading if available else "Indisponível: a origem não forneceu esta etapa.",
        "action": action,
    }


def build_conversion_funnel(
    ad_facts: list[dict[str, Any]],
    order_facts: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
    date_from: str | None = None,
    date_to: str | None = None,
    ads_source: str = "ads_daily",
) -> dict[str, Any]:
    reporting_ad_facts, selected_ads_grain, multiple_ads_grains = _select_non_overlapping_ads_facts(
        ad_facts, ads_source
    )
    paid = _paid_totals(reporting_ad_facts)
    ads_time_series = _ads_period_series(reporting_ad_facts)
    published = _published_totals(order_facts)

    paid_impressions = paid["impressions"] if paid["has_impressions"] else None
    paid_clicks = paid["clicks"] if paid["has_clicks"] else None
    paid_orders = paid["attributed_orders"] if paid["has_orders"] else None
    paid_revenue = paid["attributed_revenue"] if paid["has_revenue"] else None
    paid_spend = paid["spend"] if paid["has_spend"] else None

    ctr = _ratio(Decimal(paid_clicks), Decimal(paid_impressions)) if paid_clicks is not None and paid_impressions is not None else None
    cvr = _ratio(Decimal(paid_orders), Decimal(paid_clicks)) if paid_orders is not None and paid_clicks is not None else None
    orders_per_impression = _ratio(Decimal(paid_orders), Decimal(paid_impressions)) if paid_orders is not None and paid_impressions is not None else None

    def _wilson(successes: int | None, trials: int | None) -> dict[str, str | None] | None:
        if successes is None or trials is None or trials <= 0 or successes < 0:
            return None
        interval = wilson_interval(successes, trials)
        if interval is None:
            return None
        return {
            "low_percent": _percent_str(interval[0] * 100),
            "high_percent": _percent_str(interval[1] * 100),
        }

    rate_intervals = {
        "method": "wilson_95",
        "ctr": _wilson(paid_clicks, paid_impressions),
        "conversion": _wilson(paid_orders, paid_clicks),
        "note": (
            "Intervalo descritivo de 95% para a taxa observada. Ele mostra a incerteza "
            "amostral; não prova causalidade nem garante o resultado do próximo período."
        ),
    }
    cpc = _ratio(paid_spend, Decimal(paid_clicks)) if paid_spend is not None and paid_clicks else None
    acos = _ratio(paid_spend, paid_revenue) if paid_spend is not None and paid_revenue else None
    roas = _ratio(paid_revenue, paid_spend)
    aov_paid = _ratio(paid_revenue, Decimal(paid_orders)) if paid_revenue is not None and paid_orders else None
    # Mesmo denominador da DRE por pedido: pedidos com ao menos um item reconhecido (inclui o pedido misto,
    # cuja receita reconhecida está no numerador).
    aov_published = (
        _ratio(published["net_revenue"], Decimal(published["revenue_orders"]))
        if published["has_revenue"] and published["revenue_orders"]
        else None
    )

    stages = [
        _stage(
            "impressions",
            "Impressões pagas",
            paid_impressions,
            "count",
            None,
            "Volume de exposição comprada no período.",
            "Sem impressões suficientes, o funil não sustenta decisão de mídia.",
        ),
        _stage(
            "clicks",
            "Cliques pagos",
            paid_clicks,
            "count",
            paid_impressions,
            "Atratividade do anúncio (título, imagem, preço).",
            "CTR baixo: testar criativo, título e preço antes de mexer no lance.",
        ),
        _stage(
            "attributed_orders",
            "Vendas atribuídas a Ads (contagem da fonte)",
            paid_orders,
            "count",
            paid_clicks,
            "Contagem atribuída dividida por cliques; a unidade segue a definição da fonte.",
            "Taxa baixa: revisar preço, frete, reputação e página do anúncio.",
        ),
        _stage(
            "attributed_revenue",
            "Receita atribuída a Ads",
            paid_revenue,
            "money",
            None,
            "Receita reconhecida pela regra de atribuição da fonte.",
            "Receita atribuída não é lucro: cruze com contribuição pré-Ads.",
        ),
        _stage(
            "recognized_orders",
            "Pedidos reconhecidos (todos)",
            published["recognized_orders"] if order_facts else None,
            "count",
            None,
            "Pedidos publicados sem cancelamento ou devolução, somando todos os canais.",
            "Não subtrair da contagem de Ads; são grãos diferentes sem chave compatível.",
        ),
        _stage(
            "net_revenue",
            "Receita líquida reconhecida",
            published["net_revenue"] if (order_facts and published["has_revenue"]) else None,
            "money",
            None,
            "Receita das linhas reconhecidas, antes de custos.",
            "Base do TACOS e da margem; não é recebimento nem liquidação.",
        ),
    ]

    reconciliation: dict[str, Any] = {
        "attributed_orders": paid_orders,
        "recognized_orders": published["recognized_orders"] if order_facts else None,
        "unattributed_orders": None,
        "attributed_share_percent": None,
        "consistent": None,
        "note": (
            "Não calculada: a contagem atribuída do Ads pode representar unidades ou vendas conforme a origem, "
            "enquanto a base de vendas é deduplicada por pedido. A comparação exige uma chave e um grão compatíveis."
        ),
    }

    highlights: list[dict[str, Any]] = []
    if paid_impressions and paid_clicks is not None and ctr is not None and ctr < Decimal("0.01"):
        highlights.append(
            {
                "severity": "attention",
                "title": "CTR abaixo de 1%",
                "observation": f"{paid_clicks} cliques em {paid_impressions} impressões ({_percent_str(ctr * HUNDRED)}%).",
                "decision_support": "Revisar título, imagem e preço antes de aumentar verba.",
            }
        )
    if cvr is not None and cvr < Decimal("0.01"):
        highlights.append(
            {
                "severity": "attention",
                "title": "Contagem atribuída por clique abaixo de 1%",
                "observation": f"{paid_orders} contagens atribuídas para {paid_clicks} cliques ({_percent_str(cvr * HUNDRED)}%).",
                "decision_support": "Corrigir preço, frete, prazo e reputação; mídia não compensa página fraca.",
            }
        )
    if acos is not None and acos > Decimal("1"):
        highlights.append(
            {
                "severity": "negative",
                "title": "ACOS acima de 100%",
                "observation": f"Gasto de {_money_str(paid_spend)} para receita atribuída de {_money_str(paid_revenue)}.",
                "decision_support": "Reduzir ou pausar; comparar com o break-even ACOS por anúncio.",
            }
        )
    if not ad_facts:
        highlights.append(
            {
                "severity": "limitation",
                "title": "Sem base de Ads publicada",
                "observation": "Nenhum fato de Product Ads ativo no escopo.",
                "decision_support": "Importe o relatório de Ads para calcular funil e ACOS.",
            }
        )
    if not order_facts:
        highlights.append(
            {
                "severity": "limitation",
                "title": "Sem base de vendas publicada",
                "observation": "Nenhum item de pedido ativo no escopo.",
                "decision_support": "Importe o Relatório de Vendas para confrontar mídia e pedidos.",
            }
        )

    unavailable: list[str] = []
    if paid_spend is None:
        unavailable.append("ads_spend")
    if paid_revenue is None:
        unavailable.append("ads_attributed_revenue")
    if paid_orders is None:
        unavailable.append("ads_attributed_orders")
    if not published["has_revenue"]:
        unavailable.append("recognized_net_revenue")
    if not paid["has_direct_revenue"]:
        unavailable.append("ads_attributed_revenue_direct")
    if not paid["has_indirect_revenue"]:
        unavailable.append("ads_attributed_revenue_indirect")
    unavailable.append("organic_orders_split")
    unavailable.append("visit_sessions")
    unavailable.append("causal_incrementality")

    currency_codes = {
        value for value in (paid["currency"], published["currency"]) if value
    }
    mixed_currency = (
        paid["mixed_currency"]
        or published["mixed_currency"]
        or len(currency_codes) > 1
    )
    currency = next(iter(currency_codes)) if len(currency_codes) == 1 and not mixed_currency else None
    status = "partial_actual" if (ad_facts or order_facts) else "unavailable"

    ads_period = _source_period(
        reporting_ad_facts,
        ("period_start", "date"),
        ("period_end", "date"),
    )
    sales_period = _source_period(order_facts, ("order_date",))
    available_from = next(
        (value for value in (ads_period["from"], sales_period["from"]) if value), None
    )
    available_to = next(
        (value for value in (ads_period["to"], sales_period["to"]) if value), None
    )
    # Último dia observado nos fatos desta leitura (Ads ou vendas), não o fim do recorte pedido: um
    # recorte até 31/12 com vendas até 16/12 não declara 31/12 como dado existente.
    data_as_of = max((value for value in (ads_period["to"], sales_period["to"]) if value), default=None)
    mixed_value = published["mixed_status_revenue"]
    mixed_text = (
        br_money(mixed_value, compact=False)
        if published["currency"] == "BRL"
        else f"{_money_str(mixed_value)} {published['currency'] or ''}".strip()
    )
    mixed_warning = (
        [(
            f"{published['mixed_status_orders']} pedido(s) têm item reconhecido e item cancelado ou devolvido: "
            "contam como cancelado/devolvido na contagem de pedidos, mas os itens reconhecidos "
            f"({mixed_text}) entram na receita reconhecida, como na DRE por pedido."
        )]
        if order_facts and published["mixed_status_orders"]
        else []
    )

    return {
        "status": status,
        "coverage_status": "partial_actual" if status != "unavailable" else "unavailable",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period": {"from": date_from, "to": date_to},
        "available_period": {"from": available_from, "to": available_to},
        "ads_source_period": ads_period,
        "sales_source_period": sales_period,
        "currency_code": currency,
        "mixed_currency": mixed_currency,
        "data_as_of": data_as_of,
        "ads_source": ads_source,
        "ads_metric_grain": selected_ads_grain,
        "ads_time_series": ads_time_series,
        "paid": {
            "impressions": paid_impressions,
            "clicks": paid_clicks,
            "attributed_orders": paid_orders,
            "attributed_units": paid["attributed_units"] if paid["has_units"] else None,
            "direct_attributed_units": (
                paid["direct_attributed_units"] if paid["has_direct_units"] else None
            ),
            "indirect_attributed_units": (
                paid["indirect_attributed_units"] if paid["has_indirect_units"] else None
            ),
            "attributed_revenue": _money_str(paid_revenue),
            "direct_attributed_revenue": _money_str(
                paid["direct_attributed_revenue"] if paid["has_direct_revenue"] else None
            ),
            "indirect_attributed_revenue": _money_str(
                paid["indirect_attributed_revenue"] if paid["has_indirect_revenue"] else None
            ),
            "unallocated_attributed_revenue": _money_str(paid["unallocated_attributed_revenue"]),
            "revenue_split_status": _revenue_split_status(paid),
            "spend": _money_str(paid_spend),
            "ctr_percent": _percent_str(ctr * HUNDRED) if ctr is not None else None,
            "conversion_percent": _percent_str(cvr * HUNDRED) if cvr is not None else None,
            "orders_per_impression_percent": _percent_str(orders_per_impression * HUNDRED) if orders_per_impression is not None else None,
            "cpc": _money_str(cpc),
            "acos_percent": _percent_str(acos * HUNDRED) if acos is not None else None,
            "roas_multiple": _multiple_str(roas),
            "average_order_value": _money_str(aov_paid),
            "rows": paid["rows"],
            "currency_code": paid["currency"],
            "mixed_currency": paid["mixed_currency"],
            "currency_coverage_complete": paid["currency_coverage_complete"],
        },
        "published": {
            "orders": published["orders"] if order_facts else None,
            "recognized_orders": published["recognized_orders"] if order_facts else None,
            "cancelled_orders": published["cancelled_orders"] if order_facts else None,
            "returned_orders": published["returned_orders"] if order_facts else None,
            "revenue_orders": published["revenue_orders"] if order_facts else None,
            "mixed_status_orders": published["mixed_status_orders"] if order_facts else None,
            "mixed_status_revenue": (
                _money_str(published["mixed_status_revenue"]) if published["has_revenue"] else None
            ),
            "net_revenue": _money_str(published["net_revenue"]) if published["has_revenue"] else None,
            "average_order_value": _money_str(aov_published),
            "currency_code": published["currency"],
            "mixed_currency": published["mixed_currency"],
            "currency_coverage_complete": published["currency_coverage_complete"],
        },
        "reconciliation": reconciliation,
        "rate_intervals": rate_intervals,
        "stages": stages,
        "decision_highlights": highlights,
        "unavailable_components": unavailable,
        "warnings": [
            "Impressões, cliques e contagens atribuídas vêm da base de Ads; pedidos reconhecidos vêm da base de vendas.",
            "Unidades atribuídas, contagem de vendas e pedidos distintos são métricas diferentes; a reconciliação entre Ads e pedidos permanece indisponível.",
            "Sem sessões/visitas na origem, a etapa 'visita' não existe e não é estimada.",
            "Atribuição de Ads não prova incrementabilidade causal da mídia.",
        ] + ([
            f"Há fatos nativos em mais de um grão; os totais usam somente o grão {selected_ads_grain} para evitar dupla contagem. A cobertura pode ser parcial."
        ] if multiple_ads_grains and selected_ads_grain else []) + mixed_warning,
    }


def _ad_economics(
    ad_facts: list[dict[str, Any]],
    order_facts: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
    date_from: str | None,
    date_to: str | None,
) -> dict[str, dict[str, Any]]:
    report = build_ad_profitability(
        ad_facts,
        order_facts,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )
    return {item["entity_id"]: item for item in report.get("items", [])}


def _ad_action(item: dict[str, Any] | None) -> dict[str, Any]:
    if item is None:
        return {
            "action": "indeterminate",
            "label": "Indeterminado",
            "reason": "Sem anúncio correspondente na base de Ads.",
        }
    status = item.get("status")
    if status == "loss":
        return {
            "action": "decrease",
            "label": "Reduzir verba",
            "reason": "Contribuição pós-Ads negativa ou ACOS acima do equilíbrio.",
        }
    if status == "profitable":
        return {
            "action": "increase",
            "label": "Avaliar aumento",
            "reason": "Contribuição pós-Ads positiva e ACOS abaixo do equilíbrio.",
        }
    return {
        "action": "indeterminate",
        "label": "Completar dados",
        "reason": "Falta amarrar anúncio e pedido por listing_id (MLB) ou faltam custos.",
    }


def build_campaign_tree(
    ad_facts: list[dict[str, Any]],
    order_facts: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
    date_from: str | None = None,
    date_to: str | None = None,
    ads_source: str = "ads_daily",
) -> dict[str, Any]:
    economics = _ad_economics(
        ad_facts,
        order_facts,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )

    campaigns: dict[str, dict[str, Any]] = {}
    ungrouped: list[dict[str, Any]] = []

    for fact in ad_facts:
        payload = _payload(fact)
        ad_id = _text(payload.get("ad_id") or payload.get("entity_id"))
        if not ad_id:
            continue
        entity_id = _text(payload.get("entity_id")) or ad_id
        campaign_id = _text(payload.get("campaign_id"))
        campaign_name = _text(payload.get("campaign_name"))
        ad_group_id = _text(payload.get("ad_group_id"))
        ad_group_name = _text(payload.get("ad_group_name"))
        listing_title = _text(payload.get("listing_title") or payload.get("ad_title"))

        economics_item = economics.get(entity_id)
        attributed_revenue = _as_decimal(
            payload.get("attributed_revenue") or payload.get("total_attributed_revenue")
        )
        recognized_revenue = (
            _as_decimal(economics_item.get("order_recognized_revenue"))
            if economics_item
            else None
        )
        clicks = _as_int(payload.get("clicks"))
        attributed_orders = _as_int(payload.get("attributed_orders"))
        conversion = (
            _ratio(Decimal(attributed_orders), Decimal(clicks))
            if attributed_orders is not None and clicks not in (None, 0)
            else None
        )
        dependency = (
            _ratio(attributed_revenue, recognized_revenue)
            if recognized_revenue not in (None, ZERO) and attributed_revenue is not None
            else None
        )
        node = {
            "entity_id": entity_id,
            "ad_id": ad_id,
            "listing_title": listing_title,
            "ad_group_id": ad_group_id,
            "impressions": _as_int(payload.get("impressions")),
            "clicks": clicks,
            "spend": _money_str(_as_decimal(payload.get("spend"))),
            "attributed_revenue": _money_str(attributed_revenue),
            "attributed_orders": attributed_orders,
            "attributed_units": _as_int(
                payload.get("attributed_units")
                if payload.get("attributed_units") is not None
                else payload.get("total_attributed_units")
            ),
            "acos_percent": economics_item.get("acos_percent") if economics_item else None,
            "roas": economics_item.get("roas") if economics_item else None,
            "break_even_acos_percent": economics_item.get("break_even_acos_percent") if economics_item else None,
            "contribution_after_ads": economics_item.get("order_contribution_after_ads") if economics_item else None,
            "recognized_revenue": _money_str(recognized_revenue),
            "conversion_percent": _percent_str(conversion * HUNDRED) if conversion is not None else None,
            "ads_dependency_percent": _percent_str(dependency * HUNDRED) if dependency is not None else None,
            "status": economics_item.get("status") if economics_item else "indeterminate",
            "has_listing_match": economics_item.get("has_listing_match", False) if economics_item else False,
            "decision": _ad_action(economics_item),
        }

        if not campaign_id:
            ungrouped.append({**node, "campaign_id": None, "campaign_name": None})
            continue

        campaign = campaigns.setdefault(
            campaign_id,
            {
                "campaign_id": campaign_id,
                "campaign_name": campaign_name,
                "ad_groups": {},
                "totals": {"spend": ZERO, "attributed_revenue": ZERO, "has_spend": False, "has_revenue": False},
            },
        )
        if campaign_name and not campaign["campaign_name"]:
            campaign["campaign_name"] = campaign_name

        group_key = ad_group_id or "__ungrouped__"
        group = campaign["ad_groups"].setdefault(
            group_key,
            {
                "ad_group_id": ad_group_id,
                "ad_group_name": ad_group_name,
                "ads": [],
                "totals": {"spend": ZERO, "attributed_revenue": ZERO, "has_spend": False, "has_revenue": False},
            },
        )
        if ad_group_name and not group["ad_group_name"]:
            group["ad_group_name"] = ad_group_name
        group["ads"].append(node)

        for bucket in (campaign["totals"], group["totals"]):
            spend = _as_decimal(node["spend"])
            if spend is not None:
                bucket["spend"] += spend
                bucket["has_spend"] = True
            revenue = _as_decimal(node["attributed_revenue"])
            if revenue is not None:
                bucket["attributed_revenue"] += revenue
                bucket["has_revenue"] = True

    def _rollup(bucket: dict[str, Any]) -> dict[str, Any]:
        spend = bucket["spend"] if bucket["has_spend"] else None
        revenue = bucket["attributed_revenue"] if bucket["has_revenue"] else None
        acos = _ratio(spend, revenue) if spend is not None and revenue else None
        roas = _ratio(revenue, spend) if revenue is not None and spend else None
        return {
            "spend": _money_str(spend),
            "attributed_revenue": _money_str(revenue),
            "acos_percent": _percent_str(acos * HUNDRED) if acos is not None else None,
            "roas": str(roas.quantize(QUANT, rounding=ROUND_HALF_UP)) if roas is not None else None,
        }

    campaign_list: list[dict[str, Any]] = []
    for campaign in campaigns.values():
        groups = list(campaign["ad_groups"].values())
        for group in groups:
            group["totals"] = _rollup(group["totals"])
            group["ads"].sort(key=lambda item: (_as_decimal(item["spend"]) or ZERO), reverse=True)
        campaign_list.append(
            {
                "campaign_id": campaign["campaign_id"],
                "campaign_name": campaign["campaign_name"],
                "ad_group_count": len(groups),
                "ad_count": sum(len(group["ads"]) for group in groups),
                "totals": _rollup(campaign["totals"]),
                "ad_groups": sorted(
                    groups,
                    key=lambda group: (_as_decimal(group["totals"]["spend"]) or ZERO),
                    reverse=True,
                ),
            }
        )
    campaign_list.sort(
        key=lambda campaign: (_as_decimal(campaign["totals"]["spend"]) or ZERO), reverse=True
    )

    total_spend = sum(
        (_as_decimal(campaign["totals"]["spend"]) or ZERO for campaign in campaign_list), ZERO
    )
    total_revenue = sum(
        (_as_decimal(campaign["totals"]["attributed_revenue"]) or ZERO for campaign in campaign_list),
        ZERO,
    )

    recommendations: list[dict[str, Any]] = []
    ranked = sorted(
        (item for campaign in campaign_list for group in campaign["ad_groups"] for item in group["ads"]),
        key=lambda item: (_as_decimal(item["contribution_after_ads"]) or ZERO),
    )
    losers = [item for item in ranked if item["status"] == "loss"]
    winners = [item for item in ranked if item["status"] == "profitable"]
    for loser in losers[:5]:
        spend = _as_decimal(loser["spend"]) or ZERO
        recommendations.append(
            {
                "entity_id": loser.get("entity_id"),
                "ad_id": loser["ad_id"],
                "campaign_id": loser.get("campaign_id"),
                "action": "decrease",
                "label": "Reduzir verba",
                "reason": "Contribuição pós-Ads negativa ou ACOS acima do equilíbrio.",
                "suggested_shift": _money_str((spend * Decimal("0.5")).quantize(QUANT, rounding=ROUND_HALF_UP)),
            }
        )
    for winner in winners[:5]:
        recommendations.append(
            {
                "entity_id": winner.get("entity_id"),
                "ad_id": winner["ad_id"],
                "campaign_id": winner.get("campaign_id"),
                "action": "increase",
                "label": "Avaliar aumento",
                "reason": "Contribuição pós-Ads positiva e ACOS abaixo do equilíbrio.",
                "suggested_shift": None,
            }
        )

    unavailable: list[str] = ["campaign_daily_budget", "causal_incrementality"]
    if any(item["status"] == "indeterminate" for campaign in campaign_list for group in campaign["ad_groups"] for item in group["ads"]):
        unavailable.append("contribution_after_ads_for_unmatched_ads")

    return {
        "status": "partial_actual" if campaign_list or ungrouped else "unavailable",
        "coverage_status": "partial_actual" if campaign_list or ungrouped else "unavailable",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period": {"from": date_from, "to": date_to},
        "ads_source": ads_source,
        "currency_code": next(
            (
                _text(_payload(fact).get("currency") or _payload(fact).get("currency_code"))
                for fact in ad_facts
                if _text(_payload(fact).get("currency") or _payload(fact).get("currency_code"))
            ),
            None,
        ),
        "campaign_count": len(campaign_list),
        "ad_count": sum(campaign["ad_count"] for campaign in campaign_list) + len(ungrouped),
        "totals": {
            "spend": _money_str(total_spend),
            "attributed_revenue": _money_str(total_revenue),
            "acos_percent": _percent_str(total_spend / total_revenue * HUNDRED) if total_revenue else None,
        },
        "campaigns": campaign_list,
        "ungrouped_ads": sorted(
            ungrouped, key=lambda item: (_as_decimal(item["spend"]) or ZERO), reverse=True
        ),
        "allocation_recommendations": recommendations,
        "unavailable_components": unavailable,
        "warnings": [
            "Orçamento planejado, reservado e gasto efetivo são coisas diferentes; aqui só entra gasto efetivo.",
            "Contribuição pós-Ads exige listing_id (MLB) no anúncio e no pedido.",
            "Dependência de Ads = receita atribuída ÷ receita reconhecida do mesmo listing; janelas de atribuição diferentes podem divergir.",
            "Nenhuma recomendação altera campanhas reais; a aplicação é manual.",
        ],
    }
