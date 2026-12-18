"""DRE gerencial por período — mensal, trimestral e anual.

Reaproveita `build_order_dre` para os componentes financeiros e o perfil da
empresa para imposto efetivo e custo fixo. A visão Empresa substitui o imposto
do canal pelo imposto efetivo (nunca soma os dois) e rateia o custo fixo
mensal pelo número de meses do período — premissa explícita no resultado.

Nenhum componente ausente vira zero. O gasto de Ads entra como investimento,
separado da margem de contribuição, e só é deduzido quando a base de Ads
cobre todos os fatos do período.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.general_costs import month_total as general_month_total
from backend.app.analytics.order_dre import build_order_dre
from backend.app.company.profile import CompanyProfile

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _dec(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value).strip())
    except ArithmeticError:
        return None


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    """Fatos Silver vêm em `payload`; fatos diários de Ads já são o próprio dicionário."""
    value = row.get("payload")
    if isinstance(value, str):
        import json

        parsed = json.loads(value)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(value, dict):
        return value
    return row if isinstance(row, dict) else {}


def _period_key(raw: str | None, granularity: str) -> str | None:
    if not raw:
        return None
    try:
        day = date.fromisoformat(str(raw)[:10])
    except ValueError:
        return None
    if granularity == "year":
        return f"{day.year:04d}"
    if granularity == "quarter":
        return f"{day.year:04d}-Q{(day.month - 1) // 3 + 1}"
    return f"{day.year:04d}-{day.month:02d}"


def _month_end(year: int, month: int) -> date:
    return (date(year, month, 28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def _period_bounds(key: str, granularity: str) -> tuple[str, str]:
    if granularity == "year":
        year = int(key)
        return f"{year:04d}-01-01", f"{year:04d}-12-31"
    if granularity == "quarter":
        year_text, quarter = key.split("-")
        year = int(year_text)
        first_month = 3 * (int(quarter[1]) - 1) + 1
        # Último dia real do trimestre (31/03, 30/06, 30/09, 31/12): terminar no dia 28 deixava de fora o gasto
        # de Ads dos últimos dias e dava o trimestre como completo com vendas só até o dia 28.
        return date(year, first_month, 1).isoformat(), _month_end(year, first_month + 2).isoformat()
    year, month = (int(part) for part in key.split("-"))
    return date(year, month, 1).isoformat(), _month_end(year, month).isoformat()


def _period_label(key: str, granularity: str) -> str:
    if granularity == "year":
        return key
    if granularity == "quarter":
        year, quarter = key.split("-")
        return f"{quarter}/{year}"
    year, month = (int(part) for part in key.split("-"))
    return f"{month:02d}/{str(year)[2:]}"


def _month_keys(start: str, end: str) -> list[str]:
    """Meses (AAAA-MM) entre duas datas ISO, inclusive."""
    year, month = int(start[:4]), int(start[5:7])
    last = (int(end[:4]), int(end[5:7]))
    keys = []
    while (year, month) <= last:
        keys.append(f"{year:04d}-{month:02d}")
        month += 1
        if month > 12:
            year, month = year + 1, 1
    return keys


def _months_in_period(granularity: str) -> int:
    return {"month": 1, "quarter": 3, "year": 12}[granularity]


def _ads_spend_for_period(
    ad_facts: list[dict[str, Any]], start: str, end: str
) -> Decimal | None:
    values: list[Decimal] = []
    rows = 0
    for fact in ad_facts:
        payload = _payload(fact)
        raw = str(payload.get("date") or fact.get("fact_date") or "")[:10]
        if not raw or raw < start or raw > end:
            continue
        rows += 1
        spend = _dec(
            payload.get("spend")
            if payload.get("spend") is not None
            else payload.get("total_spend")
        )
        if spend is None:
            return None
        values.append(spend)
    if not rows:
        return None
    return sum(values, ZERO)


def _delta(current: Decimal | None, previous: Decimal | None) -> str | None:
    if current is None or previous in (None, ZERO):
        return None
    return _percent((current - previous) / previous * HUNDRED)


def build_period_dre(
    order_facts: list[dict[str, Any]],
    manual_entries: list[dict[str, Any]],
    ad_facts: list[dict[str, Any]],
    profile: CompanyProfile,
    *,
    workspace_id: str,
    profile_id: str,
    granularity: str = "month",
    general_costs: list[dict[str, Any]] | None = None,
    sales_evidence: Any = None,
) -> dict[str, Any]:
    """DRE por mês, trimestre ou ano.

    ``sales_evidence`` (``sales_completeness.Evidence``): com ela, período completo = todos os dias dentro dos
    lotes de vendas e sem reprovação na conferência com o relatório de desempenho do Mercado Livre. Sem ela,
    vale a primeira e a última data de venda recebidas.

    Custo fixo do período: com custos gerais cadastrados (Custos e despesas › Custos gerais), soma dos
    custos que valem em cada mês do período, pela vigência de cada um; sem eles, o custo fixo mensal do
    perfil da empresa × meses. Os dois nunca se somam.
    """
    if granularity not in ("month", "quarter", "year"):
        granularity = "month"

    buckets: dict[str, list[dict[str, Any]]] = {}
    sale_dates: list[str] = []
    for fact in order_facts:
        payload = _payload(fact)
        raw = str(payload.get("order_date") or fact.get("fact_date") or "")
        key = _period_key(raw, granularity)
        if key:
            buckets.setdefault(key, []).append(fact)
            sale_dates.append(raw[:10])
    # Janela coberta pelas vendas publicadas: um período só é "fechado" se ela o cobre inteiro.
    data_from = min(sale_dates) if sale_dates else None
    data_to = max(sale_dates) if sale_dates else None

    months = _months_in_period(granularity)
    tax_rate = profile.effective_tax_rate_percent
    fixed_monthly = profile.monthly_fixed_cost
    fixed_period = fixed_monthly * months if fixed_monthly is not None else None

    periods: list[dict[str, Any]] = []
    use_general = bool(general_costs)
    for key in sorted(buckets):
        start, end = _period_bounds(key, granularity)
        if use_general:
            months_in = _month_keys(start, end)
            bucket_fixed: Decimal | None = sum(
                (general_month_total(general_costs or [], m) or ZERO for m in months_in), ZERO)
        else:
            bucket_fixed = fixed_period
        dre = build_order_dre(
            buckets[key],
            manual_entries,
            workspace_id=workspace_id,
            profile_id=profile_id,
        )
        metrics = dre.get("metrics", {})
        revenue = _dec(metrics.get("net_revenue"))
        cogs = _dec(metrics.get("cogs"))
        fees = _dec(metrics.get("sale_fee"))
        shipping = _dec(metrics.get("shipping_cost"))
        contribution = _dec(metrics.get("contribution_before_ads"))
        margin = _dec(metrics.get("contribution_margin_before_ads"))
        ads = _ads_spend_for_period(ad_facts, start, end)
        if sales_evidence is not None:
            incomplete = not sales_evidence.covers(start, end)
        else:
            incomplete = not (data_from is not None and data_to is not None and data_from <= start and data_to >= end)

        company_tax = revenue * tax_rate / HUNDRED if (revenue is not None and tax_rate is not None) else None
        company_before = (
            revenue - cogs - fees - shipping - company_tax
            if None not in (revenue, cogs, fees, shipping, company_tax)
            else None
        )
        # Vendas de parte do período − Ads e custo fixo do período inteiro = prejuízo que não existe.
        profit = (
            company_before - ads - bucket_fixed
            if None not in (company_before, ads, bucket_fixed) and not incomplete
            else None
        )
        profit_margin = (
            profit / revenue * HUNDRED if (profit is not None and revenue not in (None, ZERO)) else None
        )

        periods.append(
            {
                "key": key,
                "label": _period_label(key, granularity),
                "period_start": start,
                "period_end": end,
                "faturamento": _money(revenue),
                "margem_contribuicao": _money(contribution),
                "margem_contribuicao_percent": _percent(margin),
                "cogs": _money(cogs),
                "tarifas": _money(fees),
                "frete": _money(shipping),
                "imposto_empresa": _money(company_tax),
                "contribuicao_antes_ads": _money(company_before),
                "gasto_ads": _money(ads),
                "custo_fixo": _money(bucket_fixed),
                "lucro_liquido": _money(profit),
                "lucro_liquido_percent": _percent(profit_margin),
                "coverage_status": dre.get("coverage_status", "partial_actual"),
                "incomplete": incomplete,
                "data_from": max(start, data_from) if data_from else None,
                "data_to": min(end, data_to) if data_to else None,
                "order_lines": dre.get("metrics", {}).get("line_count"),
                "deltas": {},
            }
        )

    # Acumulados sobre os períodos disponíveis, em ordem cronológica.
    running_revenue = ZERO
    running_profit = ZERO
    running_fixed = ZERO
    has_revenue = False
    has_profit = True
    has_fixed = use_general or fixed_period is not None
    for row in periods:
        revenue = _dec(row["faturamento"])
        profit = _dec(row["lucro_liquido"])
        fixed = _dec(row["custo_fixo"])
        if revenue is not None:
            running_revenue += revenue
            has_revenue = True
        if profit is None:
            has_profit = False
        else:
            running_profit += profit
        if fixed is not None:
            running_fixed += fixed
        row["acumulado"] = {
            "faturamento": _money(running_revenue) if has_revenue else None,
            "lucro_liquido": _money(running_profit) if has_profit else None,
            "custo_fixo": _money(running_fixed) if has_fixed else None,
        }

    skipped_comparisons: list[str] = []
    for index, row in enumerate(periods):
        previous = periods[index - 1] if index else None
        if previous is None:
            continue
        if row["incomplete"] or previous["incomplete"]:
            # Mês com 1 dia de venda contra mês com 9 dava "+6.188%": variação sem base comparável.
            row["deltas"] = {"faturamento_percent": None, "lucro_percent": None, "margem_contribuicao_points": None}
            skipped_comparisons.append(f"{previous['label']} → {row['label']}")
            continue
        current_revenue = _dec(row["faturamento"])
        prior_revenue = _dec(previous["faturamento"])
        current_profit = _dec(row["lucro_liquido"])
        prior_profit = _dec(previous["lucro_liquido"])
        current_margin = _dec(row["margem_contribuicao_percent"])
        prior_margin = _dec(previous["margem_contribuicao_percent"])
        row["deltas"] = {
            "faturamento_percent": _delta(current_revenue, prior_revenue),
            "lucro_percent": _delta(current_profit, prior_profit),
            "margem_contribuicao_points": (
                _percent(current_margin - prior_margin)
                if current_margin is not None and prior_margin is not None
                else None
            ),
        }

    kpis = {
        "faturamento_acumulado": _money(running_revenue) if has_revenue else None,
        "margem_contribuicao": _money(_dec(periods[-1]["margem_contribuicao"])) if periods else None,
        "margem_contribuicao_percent": _percent(_dec(periods[-1]["margem_contribuicao_percent"])) if periods else None,
        "custo_fixo_acumulado": _money(running_fixed) if has_fixed else None,
        "lucro_liquido": _money(_dec(periods[-1]["lucro_liquido"])) if periods else None,
        "lucro_liquido_percent": _percent(_dec(periods[-1]["lucro_liquido_percent"])) if periods else None,
        "comparacao": dict(periods[-1]["deltas"]) if len(periods) >= 2 else {},
        "comparacao_disponivel": len(periods) >= 2 and not periods[-1]["incomplete"] and not periods[-2]["incomplete"],
        "periodo_comparado": (
            f"{periods[-2]['label']} → {periods[-1]['label']}" if len(periods) >= 2 else None
        ),
    }

    unavailable: list[str] = []
    if tax_rate is None or profile.tax_regime == "not_declared":
        unavailable.append("company_tax")
    if fixed_monthly is None and not use_general:
        unavailable.append("fixed_cost")
    if not any(_dec(row["gasto_ads"]) is not None for row in periods):
        unavailable.append("ads_spend")
    if not any(_dec(row["lucro_liquido"]) is not None for row in periods):
        unavailable.append("net_profit")

    def _br(iso: str | None) -> str:
        return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}" if iso else "—"

    incomplete_labels = [
        (f"{row['label']} (vendas de {_br(row['data_from'])} a {_br(row['data_to'])})" if row["data_from"] else f"{row['label']} (sem vendas)")
        for row in periods if row["incomplete"]
    ]
    warnings = [
        *([(f"Período(s) incompleto(s) nas vendas publicadas: {', '.join(incomplete_labels)}. "
            "Valores do período parcial não representam o mês inteiro.")] if incomplete_labels else []),
        *([f"Comparação omitida em {', '.join(skipped_comparisons)}: ao menos um dos períodos está incompleto."]
          if skipped_comparisons else []),
        "O imposto da empresa substitui o imposto do canal; nenhum imposto é contado duas vezes.",
        ("Custo fixo = soma dos custos gerais que valem em cada mês do período (vigência de cada custo)."
         if use_general else f"Custo fixo mensal do perfil × {months} mês(es) no período; premissa explícita."),
        "Faturamento é receita líquida reconhecida das vendas publicadas, não caixa ou liquidação.",
        "Gasto de Ads é investimento separado da margem de contribuição; não altera o preço do produto.",
    ]

    return {
        "status": "partial_actual" if periods else "unavailable",
        "coverage_status": "partial_actual" if periods else "unavailable",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "granularity": granularity,
        "currency_code": profile.currency_code,
        "tax_regime": profile.tax_regime,
        "effective_tax_rate_percent": _percent(tax_rate),
        "fixed_cost_monthly": _money(fixed_monthly),
        "fixed_cost_source": "custos_gerais" if use_general else ("perfil" if fixed_monthly is not None else None),
        "period": {
            "from": periods[0]["period_start"] if periods else None,
            "to": periods[-1]["period_end"] if periods else None,
        },
        "data_coverage": {"from": data_from, "to": data_to},
        # Último dia com venda publicada, não o fim do período de calendário: dezembro com vendas até 16/12 não
        # declara dados até 31/12.
        "data_as_of": data_to,
        "kpis": kpis,
        "series": periods,
        "unavailable_components": unavailable,
        "warnings": warnings,
    }
