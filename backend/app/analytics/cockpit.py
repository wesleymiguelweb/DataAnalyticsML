"""Cockpit de Product Ads — visão descritiva centrada no usuário.

Espelha a leitura de um dashboard operacional: KPIs do período, série
semanal/mensal com deltas, quatro gráficos (Ads x orgânico, ACOS x TACOS,
vendas diretas x indiretas, investimento x participação orgânica), destaques
e a árvore campanha -> grupo -> anúncio.

Nenhum valor ausente é preenchido com zero. TACOS e receita orgânica só
existem quando há receita total do perfil (manual aprovada ou vendas
publicadas completas) na mesma moeda e período.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.account_health import build_account_health
from backend.app.analytics.conversion_funnel import (
    _classify_status,
    _payload,
)
from backend.app.analytics.conversion_funnel import (
    build_campaign_tree as _build_tree,
)
from backend.app.analytics.conversion_funnel import build_conversion_funnel as _build_funnel

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


def _dec(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    if isinstance(value, int):
        return Decimal(value)
    try:
        return Decimal(str(value).strip())
    except ArithmeticError:
        return None


def _int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    number = _dec(value)
    return None if number is None else int(number)


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _pct(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _ratio(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den in (None, ZERO):
        return None
    return num / den


def _bucket_key(raw: str | None, granularity: str) -> str | None:
    if not raw:
        return None
    try:
        day = date.fromisoformat(raw[:10])
    except ValueError:
        return None
    if granularity == "month":
        return f"{day.year:04d}-{day.month:02d}"
    monday = day - timedelta(days=day.weekday())
    return monday.isoformat()


def _bucket_label(key: str, granularity: str) -> str:
    if granularity == "month":
        year, month = key.split("-")
        return f"M{int(month)}/{year}"
    start = date.fromisoformat(key)
    end = start + timedelta(days=6)
    return f"{start.strftime('%d/%m')}–{end.strftime('%d/%m')}"


def _bucket_range(key: str, granularity: str) -> tuple[str, str]:
    if granularity == "month":
        year, month = key.split("-")
        start = date(int(year), int(month), 1)
        end = (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
        return start.isoformat(), end.isoformat()
    start = date.fromisoformat(key)
    return start.isoformat(), (start + timedelta(days=6)).isoformat()


def _iso_day(value: Any) -> str | None:
    """Normaliza uma data de payload (date ou ISO) sem inventar valor."""
    if isinstance(value, date):
        return value.isoformat()
    text = str(value or "").strip()[:10]
    if not text:
        return None
    try:
        date.fromisoformat(text)
    except ValueError:
        return None
    return text


def _declared_period(payload: dict[str, Any]) -> tuple[str | None, str | None]:
    start = _iso_day(payload.get("period_start"))
    end = _iso_day(payload.get("period_end"))
    if start is None or end is None or start > end:
        return None, None
    return start, end


def _coverage_end(ads_facts: list[dict[str, Any]], order_facts: list[dict[str, Any]]) -> str | None:
    """Último dia coberto pelos fatos, não o fim do balde.

    Um relatório de 01–11/12 tem `period_end` 11/12: usar o fim do mês (31/12) declararia como
    observado um dia que a fonte ainda não cobre.
    """
    dates: list[str] = []
    for fact in ads_facts:
        payload = _payload(fact)
        _, end = _declared_period(payload)
        value = end or payload.get("date") or fact.get("fact_date")
        if value:
            dates.append(str(value))
    for fact in order_facts:
        payload = _payload(fact)
        value = payload.get("order_date") or fact.get("fact_date")
        if value:
            dates.append(str(value))
    return max(dates) if dates else None


def _new_bucket() -> dict[str, Any]:
    return {
        "impressions": 0,
        "clicks": 0,
        "spend": ZERO,
        "attributed_revenue": ZERO,
        "attributed_orders": 0,
        "direct_orders": 0,
        "indirect_orders": 0,
        "recognized_orders": 0,
        "sales_revenue": ZERO,
        "has_spend": False,
        "has_attributed_revenue": False,
        "has_orders": False,
        "has_sales_revenue": False,
        "account_revenue": None,
        "account_revenue_origin": None,
        "currency": None,
    }


def _accumulate_ads(bucket: dict[str, Any], payload: dict[str, Any]) -> None:
    impressions = _int(payload.get("impressions"))
    if impressions is not None:
        bucket["impressions"] += impressions
    clicks = _int(payload.get("clicks"))
    if clicks is not None:
        bucket["clicks"] += clicks
    spend = _dec(payload.get("spend"))
    if spend is not None:
        bucket["spend"] += spend
        bucket["has_spend"] = True
    revenue = _dec(
        payload.get("total_attributed_revenue")
        if payload.get("total_attributed_revenue") is not None
        else payload.get("attributed_revenue")
    )
    if revenue is not None:
        bucket["attributed_revenue"] += revenue
        bucket["has_attributed_revenue"] = True
    # Preferência pela contagem de vendas/pedidos quando a fonte a declara;
    # unidades são um conceito diferente e não substituem pedidos.
    orders = _int(payload.get("attributed_orders"))
    if orders is None:
        orders = _int(payload.get("total_attributed_units"))
    if orders is not None:
        bucket["attributed_orders"] += orders
        bucket["has_orders"] = True
    direct = _int(payload.get("direct_attributed_orders"))
    if direct is None:
        direct = _int(payload.get("direct_attributed_units"))
    if direct is not None:
        bucket["direct_orders"] += direct
    indirect = _int(payload.get("indirect_attributed_orders"))
    if indirect is None:
        indirect = _int(payload.get("indirect_attributed_units"))
    if indirect is not None:
        bucket["indirect_orders"] += indirect
    currency = str(payload.get("currency") or payload.get("currency_code") or "").strip()
    if currency and not bucket["currency"]:
        bucket["currency"] = currency


def _accumulate_sales(bucket: dict[str, Any], payload: dict[str, Any]) -> None:
    amount = _dec(payload.get("line_amount"))
    if amount is not None:
        bucket["sales_revenue"] += amount
        bucket["has_sales_revenue"] = True
    status = _classify_status(payload.get("order_status"))
    if status == "recognized":
        bucket["recognized_orders"] += 1


def _manual_revenue(
    manual_entries: list[dict[str, Any]], *, profile_id: str, granularity: str
) -> dict[str, Decimal]:
    values: dict[str, Decimal] = {}
    for row in manual_entries:
        payload = _payload(row)
        if payload.get("field_code") != "total_profile_sales":
            continue
        if payload.get("status") != "approved":
            continue
        if payload.get("entity_type") not in ("profile", "marketplace_account"):
            continue
        if str(payload.get("entity_id") or "") not in (profile_id, "", "account"):
            continue
        key = _bucket_key(str(payload.get("period_start") or payload.get("valid_from") or ""), granularity)
        value = _dec(payload.get("value"))
        if key and value is not None:
            values[key] = values.get(key, ZERO) + value
    return values


def _series_row(
    key: str, bucket: dict[str, Any], granularity: str, manual: dict[str, Decimal]
) -> dict[str, Any]:
    spend = bucket["spend"] if bucket["has_spend"] else None
    revenue = bucket["attributed_revenue"] if bucket["has_attributed_revenue"] else None
    orders = bucket["attributed_orders"] if bucket["has_orders"] else None
    # TACOS e orgânica exigem receita TOTAL do perfil. Vendas publicadas
    # podem ser parciais: ficam em `published_sales_revenue`, nunca viram
    # denominador de TACOS sem declaração manual aprovada.
    account = manual.get(key)
    account_origin = "manual_approved" if account is not None else None
    published_revenue = bucket["sales_revenue"] if bucket["has_sales_revenue"] else None
    if account is None and bucket.get("published_as_account") and published_revenue is not None:
        account, account_origin = published_revenue, "published_sales"

    organic = account - revenue if account is not None and revenue is not None else None
    ctr = _ratio(Decimal(bucket["clicks"]), Decimal(bucket["impressions"])) if bucket["impressions"] else None
    cvr = _ratio(Decimal(orders), Decimal(bucket["clicks"])) if orders is not None and bucket["clicks"] else None
    cpc = _ratio(spend, Decimal(bucket["clicks"])) if spend is not None and bucket["clicks"] else None
    acos = _ratio(spend, revenue) if spend is not None and revenue else None
    roas = _ratio(revenue, spend) if revenue is not None and spend else None
    tacos = _ratio(spend, account) if spend is not None and account else None
    organic_share = _ratio(organic, account) if organic is not None and account else None

    start, end = _bucket_range(key, granularity)
    return {
        "key": key,
        "label": _bucket_label(key, granularity),
        "period_start": start,
        "period_end": end,
        "impressions": bucket["impressions"],
        "clicks": bucket["clicks"],
        "spend": _money(spend),
        "attributed_revenue": _money(revenue),
        "attributed_orders": orders,
        "direct_orders": bucket["direct_orders"],
        "indirect_orders": bucket["indirect_orders"],
        "recognized_orders": bucket["recognized_orders"],
        "published_sales_revenue": _money(published_revenue),
        "ctr_percent": _pct(ctr * HUNDRED) if ctr is not None else None,
        "cvr_percent": _pct(cvr * HUNDRED) if cvr is not None else None,
        "cpc": _money(cpc),
        "acos_percent": _pct(acos * HUNDRED) if acos is not None else None,
        "roas": _money(roas),
        "tacos_percent": _pct(tacos * HUNDRED) if tacos is not None else None,
        "account_revenue": _money(account),
        "account_revenue_origin": account_origin,
        "organic_revenue": _money(organic),
        "organic_share_percent": _pct(organic_share * HUNDRED) if organic_share is not None else None,
        "currency": bucket["currency"],
        "deltas": {},
    }


def _delta(current: str | None, previous: str | None, *, points: bool = False) -> str | None:
    a, b = _dec(current), _dec(previous)
    if a is None or b is None:
        return None
    value = a - b if points else ((a - b) / b * HUNDRED if b else None)
    return _pct(value) if value is not None else None


def _number_of(value: str | None) -> Decimal | None:
    return _dec(value)


_COMPARISON_FIELDS = (
    ("spend", "Investimento", "currency", "volume", False),
    ("attributed_revenue", "Receita Ads", "currency", "growth", False),
    ("attributed_orders", "Vendas atribuídas", "count", "growth", False),
    ("clicks", "Cliques", "count", "volume", False),
    ("ctr_percent", "CTR", "percent", "growth", True),
    ("cvr_percent", "CVR", "percent", "growth", True),
    ("cpc", "CPC", "currency", "cost", False),
    ("acos_percent", "ACOS", "percent", "cost", True),
    ("roas", "ROAS", "multiple", "growth", False),
    ("tacos_percent", "TACOS", "percent", "cost", True),
)


def _period_comparison(series: list[dict[str, Any]], granularity: str) -> dict[str, Any]:
    """Compara os dois últimos períodos apurados, sem misturar grãos ou moedas."""
    if len(series) < 2:
        return {
            "status": "unavailable",
            "basis": granularity,
            "current": None,
            "previous": None,
            "currency_code": series[-1].get("currency") if series else None,
            "rows": [],
            "unavailable_components": ["historico_comparavel"],
            "note": "São necessários pelo menos dois períodos apurados para comparar.",
        }

    current, previous = series[-1], series[-2]
    currency = current.get("currency") or previous.get("currency")
    rows: list[dict[str, Any]] = []
    for field, label, unit, direction, points in _COMPARISON_FIELDS:
        actual = current.get(field)
        prior = previous.get(field)
        comparable = actual is not None and prior is not None
        delta = (
            _delta(str(actual), str(prior), points=points)
            if comparable and (points or _number_of(str(prior)) not in (None, ZERO))
            else None
        )
        rows.append(
            {
                "metric_id": field,
                "label": label,
                "unit": unit,
                "direction": direction,
                "delta_unit": "points" if points else "percent",
                "previous": str(prior) if prior is not None else None,
                "current": str(actual) if actual is not None else None,
                "delta": delta,
                "status": "available" if delta is not None else (
                    "partial_actual" if comparable else "unavailable"
                ),
            }
        )

    available = [row for row in rows if row["status"] == "available"]
    status = (
        "unavailable" if not available
        else "partial_actual" if len(available) < len(rows)
        else "complete_actual"
    )
    return {
        "status": status,
        "basis": granularity,
        "current": {
            "key": current["key"],
            "label": current["label"],
            "period_start": current["period_start"],
            "period_end": current["period_end"],
        },
        "previous": {
            "key": previous["key"],
            "label": previous["label"],
            "period_start": previous["period_start"],
            "period_end": previous["period_end"],
        },
        "currency_code": currency,
        "rows": rows,
        "unavailable_components": [row["metric_id"] for row in rows if row["status"] == "unavailable"],
        "note": (
            "Variação percentual para valores e pontos percentuais para razões, sempre entre somas "
            "do mesmo grão, período e moeda. Não é causalidade nem promessa de repetição."
        ),
    }


def build_cockpit(
    ad_facts: list[dict[str, Any]],
    order_facts: list[dict[str, Any]],
    manual_entries: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
    granularity: str = "week",
    date_from: str | None = None,
    date_to: str | None = None,
    ads_source: str = "ads_daily",
    profit_report: dict[str, Any] | None = None,
    sales_coverage: dict[str, str] | None = None,
) -> dict[str, Any]:
    if granularity not in ("week", "month"):
        granularity = "week"

    warnings: list[str] = []
    period_facts = 0
    period_facts_included = 0
    period_facts_excluded = 0
    ads_for_series: list[dict[str, Any]] = []
    for fact in ad_facts:
        payload = _payload(fact)
        period_start, period_end = _declared_period(payload)
        if period_start is None or period_end is None or period_start == period_end:
            ads_for_series.append(fact)
            continue
        period_facts += 1
        # Um total de período só entra na série quando o bucket mensal contém
        # o intervalo inteiro. Ele nunca é rateado entre dias ou semanas.
        if granularity == "month" and period_start[:7] == period_end[:7]:
            ads_for_series.append(fact)
            period_facts_included += 1
        else:
            period_facts_excluded += 1

    if period_facts_included:
        warnings.append(
            "A fonte entrega totais por período; a série mensal preserva o intervalo "
            "declarado e não distribui o total em dias ou semanas."
        )
    if period_facts_excluded:
        warnings.append(
            f"{period_facts_excluded} fato(s) de Ads agregado(s) por período não entram "
            f"na granularidade {granularity}; consulte em granularidade mensal."
        )

    buckets: dict[str, dict[str, Any]] = {}
    for fact in ads_for_series:
        payload = _payload(fact)
        period_start, _ = _declared_period(payload)
        key = _bucket_key(
            str(period_start or payload.get("date") or fact.get("fact_date") or ""),
            granularity,
        )
        if not key:
            continue
        bucket = buckets.setdefault(key, _new_bucket())
        _accumulate_ads(bucket, payload)
    for fact in order_facts:
        payload = _payload(fact)
        key = _bucket_key(
            str(payload.get("order_date") or fact.get("fact_date") or ""), granularity
        )
        if not key:
            continue
        bucket = buckets.setdefault(key, _new_bucket())
        _accumulate_sales(bucket, payload)

    manual = _manual_revenue(manual_entries, profile_id=profile_id, granularity=granularity)
    for key in manual:
        buckets.setdefault(key, _new_bucket())

    ordered_keys = sorted(buckets)
    if date_from:
        ordered_keys = [key for key in ordered_keys if _bucket_range(key, granularity)[1] >= date_from]
    if date_to:
        ordered_keys = [key for key in ordered_keys if _bucket_range(key, granularity)[0] <= date_to]

    # Receita da conta: a declaração manual aprovada vence; sem ela, as vendas publicadas valem como
    # receita total quando a base de vendas cobre o período inteiro (o relatório de vendas do ML traz
    # todas as vendas da conta). Período coberto em parte continua sem TACOS e sem orgânico.
    covered_from = (sales_coverage or {}).get("from")
    covered_to = (sales_coverage or {}).get("to")
    for key in ordered_keys:
        if key in manual or not covered_from or not covered_to:
            continue
        start, end = _bucket_range(key, granularity)
        # Balde cortado pelo período escolhido tem só parte das vendas: fica de fora.
        inside_period = (not date_from or start >= date_from) and (not date_to or end <= date_to)
        if inside_period and start >= covered_from and end <= covered_to and buckets[key]["has_sales_revenue"]:
            buckets[key]["published_as_account"] = True
    series = [_series_row(key, buckets[key], granularity, manual) for key in ordered_keys]
    for index, row in enumerate(series):
        previous = series[index - 1] if index else None
        if previous is None:
            continue
        row["deltas"] = {
            "attributed_revenue_percent": _delta(row["attributed_revenue"], previous["attributed_revenue"]),
            "spend_percent": _delta(row["spend"], previous["spend"]),
            "acos_points": _delta(row["acos_percent"], previous["acos_percent"], points=True),
            "tacos_points": _delta(row["tacos_percent"], previous["tacos_percent"], points=True),
            "organic_revenue_percent": _delta(row["organic_revenue"], previous["organic_revenue"]),
        }

    def _sum_field(name: str) -> Decimal | None:
        values = [_number_of(row[name]) for row in series if row[name] is not None]
        return sum(values, ZERO) if values else None

    total_spend = _sum_field("spend")
    total_revenue = _sum_field("attributed_revenue")
    # Receita da conta só soma quando todos os baldes a têm: soma de parte dos baldes não é o período.
    complete_account = bool(series) and all(row["account_revenue"] is not None for row in series)
    total_account = _sum_field("account_revenue") if complete_account else None
    total_organic = _sum_field("organic_revenue") if complete_account else None
    total_impressions = sum(row["impressions"] for row in series)
    total_clicks = sum(row["clicks"] for row in series)
    total_orders = sum(row["attributed_orders"] or 0 for row in series)
    total_direct = sum(row["direct_orders"] for row in series)
    total_indirect = sum(row["indirect_orders"] for row in series)

    kpis = {
        "impressions": total_impressions,
        "clicks": total_clicks,
        "spend": _money(total_spend),
        "attributed_revenue": _money(total_revenue),
        "attributed_orders": total_orders,
        "direct_orders": total_direct,
        "indirect_orders": total_indirect,
        "ctr_percent": _pct(Decimal(total_clicks) / Decimal(total_impressions) * HUNDRED) if total_impressions else None,
        "cvr_percent": _pct(Decimal(total_orders) / Decimal(total_clicks) * HUNDRED) if total_clicks else None,
        "cpc": _money(_ratio(total_spend, Decimal(total_clicks))) if total_clicks else None,
        "acos_percent": _pct(_ratio(total_spend, total_revenue) * HUNDRED) if total_spend is not None and total_revenue else None,
        "roas": _money(_ratio(total_revenue, total_spend)) if total_revenue is not None and total_spend else None,
        "account_revenue": _money(total_account),
        "organic_revenue": _money(total_organic),
        "organic_share_percent": _pct(_ratio(total_organic, total_account) * HUNDRED) if total_organic is not None and total_account else None,
        "tacos_percent": _pct(_ratio(total_spend, total_account) * HUNDRED) if total_spend is not None and total_account else None,
    }

    funnel = _build_funnel(
        ads_for_series,
        order_facts,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
        ads_source=ads_source,
    )
    tree = _build_tree(
        ads_for_series,
        order_facts,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
        ads_source=ads_source,
    )
    _trim_campaign_tree(tree)

    highlights: list[dict[str, Any]] = list(funnel["decision_highlights"])
    if total_account is None:
        highlights.append(
            {
                "severity": "attention",
                "title": "Falta a receita total da conta",
                "observation": (
                    "TACOS e participação orgânica ficam indisponíveis: a base de vendas não cobre "
                    "inteiro cada mês ou semana do período (ou a semana foi cortada pelo período escolhido)."
                ),
                "decision_support": (
                    "Veja por mês com o mês inteiro escolhido no topo, ou importe a planilha de vendas que cubra "
                    "o período inteiro. A receita também pode ser informada em Custos e despesas (total_profile_sales)."
                ),
            }
        )
    ads = [
        item
        for campaign in tree["campaigns"]
        for group in campaign["ad_groups"]
        for item in group["ads"]
    ]
    if ads:
        def _top(
            field: str, reverse: bool, *, min_spend: Decimal | None = None
        ) -> dict[str, Any] | None:
            candidates = [
                item for item in ads if _dec(item.get(field)) is not None
            ]
            if min_spend is not None:
                candidates = [
                    item
                    for item in candidates
                    if (_dec(item.get("spend")) or ZERO) >= min_spend
                ]
            if not candidates:
                return None
            return sorted(
                candidates,
                key=lambda item: _dec(item.get(field)) or ZERO,
                reverse=reverse,
            )[0]

        # Evita destacar ROAS/ACOS de anúncios com gasto irrisório, que não
        # sustentam decisão de verba.
        currency_code = next((row["currency"] for row in series if row["currency"]), None)

        def _money_label(value: Decimal | None) -> str:
            text = _money(value)
            return f"{currency_code} {text}" if currency_code else text

        spend_floor = max(Decimal("10.00"), (total_spend or ZERO) * Decimal("0.01"))
        top_revenue = _top("attributed_revenue", True)
        if top_revenue:
            highlights.append(
                {
                    "severity": "info",
                    "title": "Maior receita via Ads",
                    "observation": f"{top_revenue['listing_title'] or top_revenue['ad_id']}: {_money_label(_dec(top_revenue['attributed_revenue']))}.",
                    "decision_support": "Prioridade de estoque e criativo; não escalar se a margem pós-Ads for negativa.",
                }
            )
        best_roas = _top("roas", True, min_spend=spend_floor)
        if best_roas:
            highlights.append(
                {
                    "severity": "info",
                    "title": "Melhor ROAS",
                    "observation": f"{best_roas['listing_title'] or best_roas['ad_id']}: {best_roas['roas']}x (gasto ≥ {_money_label(spend_floor)}).",
                    "decision_support": "Candidato a escalar verba, desde que ACOS < break-even.",
                }
            )
        worst_acos = _top("acos_percent", True, min_spend=spend_floor)
        if worst_acos:
            highlights.append(
                {
                    "severity": "attention",
                    "title": "Maior ACOS do período",
                    "observation": f"{worst_acos['listing_title'] or worst_acos['ad_id']}: {worst_acos['acos_percent']}%.",
                    "decision_support": "Comparar com o ACOS de equilíbrio antes de reduzir; margem baixa pode ser a causa.",
                }
            )

    if len(series) >= 2:
        first, last = series[0], series[-1]
        for field, label, points in (
            ("acos_percent", "ACOS", True),
            ("tacos_percent", "TACOS", True),
            ("organic_share_percent", "participação orgânica", True),
        ):
            delta = _delta(last[field], first[field], points=points)
            if delta is not None:
                highlights.append(
                    {
                        "severity": "info",
                        "title": f"{label}: {first['label']} → {last['label']}",
                        "observation": f"{first[field] or 'Indisponível'}% → {last[field] or 'Indisponível'}% ({delta} p.p.).",
                        "decision_support": (
                            "ACOS/TACOS caindo com receita crescendo sinaliza eficiência; "
                            "participação orgânica caindo sinaliza dependência de mídia."
                        ),
                    }
                )

    unavailable = list(funnel["unavailable_components"])
    if total_account is None:
        unavailable.extend(["total_profile_sales", "tacos", "organic_revenue"])
    if not any(row["direct_orders"] for row in series) and not any(row["indirect_orders"] for row in series):
        unavailable.append("direct_indirect_order_split")

    # Divisão de vendas para o donut: somente com receita total do perfil.
    paid_revenue = _dec(kpis.get("attributed_revenue"))
    total_account_revenue = _dec(kpis.get("account_revenue"))
    organic_revenue = _dec(kpis.get("organic_revenue"))
    revenue_split: dict[str, Any] = {
        "status": (
            "complete_actual"
            if paid_revenue is not None and total_account_revenue not in (None, ZERO)
            else "unavailable"
        ),
        "paid_revenue": _money(paid_revenue),
        "organic_revenue": _money(organic_revenue),
        "paid_share_percent": (
            _pct(paid_revenue / total_account_revenue * HUNDRED)
            if paid_revenue is not None and total_account_revenue not in (None, ZERO)
            else None
        ),
        "organic_share_percent": (
            _pct(organic_revenue / total_account_revenue * HUNDRED)
            if organic_revenue is not None and total_account_revenue not in (None, ZERO)
            else None
        ),
        "basis": "manual_approved" if any(row["account_revenue_origin"] == "manual_approved" for row in series) else None,
        "note": "Orgânica é residual (conta − Ads), não origem classificada por canal.",
    }

    # Score de saúde com dimensões: só o que tem origem é calculado.
    health_base = build_account_health(order_facts, workspace_id=workspace_id, profile_id=profile_id)
    dimensions: list[dict[str, Any]] = []
    if len(series) >= 2:
        last, previous = series[-1], series[-2]
        trend = _delta(last.get("account_revenue") or last.get("attributed_revenue"),
                       previous.get("account_revenue") or previous.get("attributed_revenue"))
        dimensions.append(
            {
                "key": "revenue_trend",
                "label": "Tendência de faturamento",
                "status": "available" if trend is not None else "unavailable",
                "value": trend,
                "unit": "percent",
                "reason": None if trend is not None else "Sem dois períodos comparáveis.",
            }
        )
    else:
        dimensions.append(
            {
                "key": "revenue_trend",
                "label": "Tendência de faturamento",
                "status": "unavailable",
                "value": None,
                "unit": "percent",
                "reason": "Sem dois períodos comparáveis.",
            }
        )
    last_row = series[-1] if series else None
    if last_row and last_row.get("recognized_orders") not in (None, 0):
        try:
            days = (
                date.fromisoformat(last_row["period_end"]) - date.fromisoformat(last_row["period_start"])
            ).days + 1
        except ValueError:
            days = 0
        rhythm = (
            HUNDRED * Decimal(last_row["recognized_orders"]) / Decimal(days)
            if days > 0
            else None
        )
        dimensions.append(
            {
                "key": "sales_rhythm",
                "label": "Ritmo de vendas",
                "status": "available" if rhythm is not None else "unavailable",
                "value": _pct(rhythm) if rhythm is not None else None,
                "unit": "orders_per_day_x100",
                "reason": None if rhythm is not None else "Período inválido.",
            }
        )
    else:
        dimensions.append(
            {
                "key": "sales_rhythm",
                "label": "Ritmo de vendas",
                "status": "unavailable",
                "value": None,
                "unit": "orders_per_day_x100",
                "reason": "Sem pedidos reconhecidos publicados.",
            }
        )
    dimensions.extend(
        [
            {
                "key": "available_stock",
                "label": "Estoque disponível",
                "status": "unavailable",
                "value": None,
                "unit": "units",
                "reason": "Nenhum snapshot de estoque foi importado.",
            },
            {
                "key": "stock_turnover",
                "label": "Giro de estoque",
                "status": "unavailable",
                "value": None,
                "unit": "ratio",
                "reason": "Sem estoque e sem janela de vendas declarada.",
            },
        ]
    )
    health: dict[str, Any] = {
        "score": health_base.get("score"),
        "label": health_base.get("label"),
        "status": health_base.get("status", "unavailable"),
        "dimensions": dimensions,
        "unavailable_components": list(health_base.get("unavailable_components", [])),
        "note": "Score apurado com cancelamento e devolução publicados; estoque e giro ficam indisponíveis sem base própria.",
    }

    if profit_report:
        profit_series = [
            {"label": row.get("label"), "lucro_liquido": row.get("lucro_liquido")}
            for row in profit_report.get("series", [])
        ]
        profit = {
            "status": profit_report.get("status", "unavailable"),
            "label": "Lucro depois da mídia",
            "last": profit_report.get("kpis", {}).get("lucro_liquido"),
            "cumulative": profit_series[-1].get("lucro_liquido") if profit_series else None,
            "series": profit_series,
            "unavailable_components": list(profit_report.get("unavailable_components", [])),
            "note": "Lucro líquido apurado na DRE da empresa: imposto efetivo, Ads e custo fixo deduzidos.",
        }
    else:
        profit = {
            "status": "unavailable",
            "label": "Lucro depois da mídia",
            "last": None,
            "cumulative": None,
            "series": [],
            "unavailable_components": ["company_dre"],
            "note": "Sem apuração da DRE da empresa para o período.",
        }

    comparison = _period_comparison(series, granularity)
    if comparison["status"] == "unavailable":
        unavailable.extend(comparison["unavailable_components"])

    return {
        "status": "partial_actual" if series else "unavailable",
        "coverage_status": "partial_actual" if series else "unavailable",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "granularity": granularity,
        "period": {"from": date_from, "to": date_to},
        "currency_code": next((row["currency"] for row in series if row["currency"]), None),
        "data_as_of": _coverage_end(ads_for_series, order_facts),
        "calculated_at": datetime.now(UTC).isoformat(),
        "ads_source": ads_source,
        "sales_source": "published_order_items",
        "account_revenue_source": (
            "manual_approved" if any(row["account_revenue_origin"] == "manual_approved" for row in series)
            else "published_sales" if any(row["account_revenue_origin"] == "published_sales" for row in series)
            else None
        ),
        "kpis": kpis,
        "series": series,
        "period_comparison": comparison,
        "revenue_split": revenue_split,
        "health": health,
        "profit": profit,
        "highlights": highlights,
        "funnel": funnel,
        "campaign_tree": tree,
        "ads_observation": {
            "period_facts_declared": period_facts,
            "period_facts_included": period_facts_included,
            "period_facts_excluded": period_facts_excluded,
            "daily_facts": len(ads_for_series) - period_facts_included,
        },
        "unavailable_components": sorted(set(unavailable)),
        "warnings": warnings
        + [
            "A receita orgânica é um residual (receita total − receita atribuída), não uma classificação de canal.",
            "TACOS usa receita total do perfil e do mesmo período/moeda; sem ela fica indisponível.",
            "Δ compara períodos adjacentes; sem causalidade ou incrementality.",
            "Nenhuma recomendação altera campanhas ou orçamentos externos.",
        ],
    }


TREE_ADS_PER_GROUP = 30


def _trim_campaign_tree(tree: dict[str, Any]) -> None:
    """Mantém na tela os anúncios de maior gasto de cada grupo; os totais continuam com todos.

    Com milhares de anúncios a resposta passava de 1,5 MB e a tela filtrava tudo no navegador. A lista
    completa, com filtro e paginação no servidor, fica em Consultas (base Ads, agrupar por anúncio).
    """
    hidden_total = 0
    for campaign in tree.get("campaigns") or []:
        for group in campaign.get("ad_groups") or []:
            ads = list(group.get("ads") or [])
            ads.sort(key=lambda ad: Decimal(str(ad.get("spend") or "0")), reverse=True)
            group["ads_total"] = len(ads)
            group["ads_hidden"] = max(0, len(ads) - TREE_ADS_PER_GROUP)
            hidden_total += group["ads_hidden"]
            group["ads"] = ads[:TREE_ADS_PER_GROUP]
    if hidden_total:
        tree.setdefault("warnings", []).append(
            f"Mostrando até {TREE_ADS_PER_GROUP} anúncios de maior gasto por campanha ({hidden_total} ocultos). "
            "Totais das campanhas incluem todos. Lista completa em Consultas → Ads, agrupar por anúncio."
        )
