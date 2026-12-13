"""Mesa de decisão do administrador.

Transforma fatos já apurados (DRE por pedido e cockpit de Ads) em uma fila de
decisões priorizadas, cobertura de custo por SKU e fluxo operacional por
competência. O objetivo é responder, em uma tela, "o que merece atenção, quanto
está em jogo e qual dado falta" sem inventar valores.

Regras:
- ausente nunca vira zero; o componente entra em ``missing``;
- impacto é sempre declarado com a base (receita exposta, gasto, contribuição);
- caixa realizado só existe com data de liberação/liquidação na origem;
- nenhuma decisão altera campanha, preço, estoque ou orçamento externo.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Iterable

from backend.app.company.profile import CompanyProfile

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")
SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "info": 3}
SEVERITY_LABEL = {
    "critical": "Crítico",
    "high": "Alta prioridade",
    "medium": "Média prioridade",
    "info": "Informativo",
}
DECISION_STATUSES = ("open", "done", "ignored")
# Identificadores que a mesa pode emitir. A fila é derivada dos fatos, então a
# lista é explícita para o endpoint de status recusar um id que não existe.
DECISION_IDS = frozenset(
    {
        "no_sales",
        "mixed_currency",
        "negative_contribution",
        "cmv_missing",
        "channel_costs_missing",
        "ads_above_break_even",
        "ads_above_attributed_revenue",
        "account_revenue_missing",
        "ads_missing",
        "sku_unassigned",
        "company_profile_missing",
        "cash_unavailable",
    }
)


def decision_period_key(period_from: Any, period_to: Any) -> str:
    """Chave estável do período usado para guardar o andamento das decisões."""
    return f"{str(period_from or '')[:10]}|{str(period_to or '')[:10]}"


def _dec(value: Any) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return None


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _pct(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _sum_or_none(values: Iterable[Decimal | None]) -> Decimal | None:
    items = list(values)
    if not items or any(item is None for item in items):
        return None
    return sum(items, ZERO)


def _parse_date(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value or "")[:10])
    except ValueError:
        return None


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _week_label(start: date) -> str:
    end = start + timedelta(days=6)
    return f"{start.strftime('%d/%m')} a {end.strftime('%d/%m')}"


def _action(label: str, view: str) -> dict[str, str]:
    return {"label": label, "view": view}


def _decision(
    *,
    decision_id: str,
    severity: str,
    title: str,
    evidence: str,
    action: dict[str, str],
    impact: Decimal | None = None,
    impact_basis: str | None = None,
    confidence: str = "verified",
    data_needed: list[str] | None = None,
    metric_ids: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "id": decision_id,
        "severity": severity,
        "severity_label": SEVERITY_LABEL.get(severity, severity),
        "title": title,
        "evidence": evidence,
        "impact_amount": _money(impact),
        "impact_basis": impact_basis,
        "confidence": confidence,
        "action": action,
        "data_needed": data_needed or [],
        "metric_ids": metric_ids or [],
        "status": "open",
        "status_note": None,
        "status_updated_at": None,
    }


def _decision_sort_key(item: dict[str, Any]) -> tuple[int, int, Decimal, str]:
    impact = _dec(item.get("impact_amount")) or ZERO
    resolved = 0 if item.get("status", "open") == "open" else 1
    return (
        resolved,
        SEVERITY_ORDER.get(str(item.get("severity")), 9),
        -impact,
        str(item.get("title") or ""),
    )


def _component_coverage(
    orders: list[dict[str, Any]], field: str
) -> dict[str, Any]:
    """Cobertura de um componente do pedido, ponderada pela receita líquida."""
    recognized = [order for order in orders if _int(order.get("recognized_line_count")) > 0]
    total_revenue = ZERO
    covered_revenue = ZERO
    missing_count = 0
    for order in recognized:
        revenue = _dec(order.get("net_revenue"))
        if revenue is None:
            continue
        total_revenue += revenue
        if _dec(order.get(field)) is not None:
            covered_revenue += revenue
        else:
            missing_count += 1
    coverage = (
        covered_revenue / total_revenue * HUNDRED if total_revenue > ZERO else None
    )
    exposed = total_revenue - covered_revenue if total_revenue > ZERO else None
    return {
        "coverage_percent": _pct(coverage),
        "revenue_exposed": _money(exposed),
        "missing_orders": missing_count,
        "recognized_orders": len(recognized),
        "total_revenue": _money(total_revenue) if total_revenue > ZERO else None,
    }


def _build_cost_coverage(order_dre: dict[str, Any]) -> dict[str, Any]:
    metrics = order_dre.get("metrics") or {}
    total = _dec(metrics.get("net_revenue"))
    skus = [
        sku
        for sku in (order_dre.get("skus") or [])
        if _int(sku.get("recognized_line_count")) > 0
    ]

    with_cost = ZERO
    without_cost = ZERO
    skus_with = 0
    skus_without = 0
    gaps: list[dict[str, Any]] = []

    for sku in skus:
        revenue = _dec(sku.get("net_revenue"))
        cost = _dec(sku.get("cogs"))
        if revenue is None:
            continue
        if cost is not None:
            with_cost += revenue
            skus_with += 1
        else:
            without_cost += revenue
            skus_without += 1
            gaps.append(
                {
                    "sku": sku.get("sku"),
                    "label": str(sku.get("sku") or "SKU sem identificação"),
                    "net_revenue": _money(revenue),
                    "quantity": sku.get("quantity"),
                    "line_count": _int(sku.get("line_count")),
                    "reason": "CMV ausente ou incompleto nas linhas reconhecidas.",
                }
            )

    unassigned_revenue = _dec(order_dre.get("unassigned_net_revenue"))
    if unassigned_revenue is not None and unassigned_revenue > ZERO:
        gaps.append(
            {
                "sku": None,
                "label": "Receita sem SKU",
                "net_revenue": _money(unassigned_revenue),
                "quantity": None,
                "line_count": 0,
                "reason": "Receita sem SKU não recebe custo por produto.",
            }
        )

    revenue_without = None
    if total is not None and total >= ZERO:
        revenue_without = total - with_cost
    coverage = with_cost / total * HUNDRED if total is not None and total > ZERO else None

    if total is None or total == ZERO:
        status = "unavailable"
    elif coverage is not None and coverage >= HUNDRED:
        status = "complete_actual"
    elif coverage is not None and coverage > ZERO:
        status = "partial_actual"
    else:
        status = "unavailable"

    gaps.sort(
        key=lambda item: (-(_dec(item.get("net_revenue")) or ZERO), str(item.get("label"))),
    )

    return {
        "status": status,
        "coverage_percent": _pct(coverage),
        "revenue_total": _money(total),
        # Sem receita líquida apurada não existe "receita com custo": ausente, não R$ 0,00.
        "revenue_with_known_cost": _money(with_cost) if total is not None else None,
        "revenue_without_known_cost": _money(revenue_without),
        "skus_total": len(skus),
        "skus_with_known_cost": skus_with,
        "skus_without_known_cost": skus_without,
        "gaps": gaps[:8],
        "note": (
            "Cobertura calculada sobre a receita líquida reconhecida. SKU sem CMV "
            "completo não tem margem confiável; a lacuna permanece visível."
        ),
        "action": _action("Cadastrar custos", "planning"),
    }


def _build_readiness(
    *,
    order_dre: dict[str, Any],
    cockpit: dict[str, Any],
    company_profile: CompanyProfile,
    cost_coverage: dict[str, Any],
    recognized_orders: list[dict[str, Any]],
    spend: Decimal | None,
    account_revenue: Decimal | None,
    ads_source: str | None,
) -> list[dict[str, Any]]:
    metrics = order_dre.get("metrics") or {}
    currency = order_dre.get("currency_code") or cockpit.get("currency_code")
    items: list[dict[str, Any]] = []

    base_status = "complete_actual" if recognized_orders else "unavailable"
    items.append(
        {
            "id": "order_items",
            "label": "Vendas publicadas",
            "status": base_status,
            "coverage_percent": "100.00" if recognized_orders else None,
            "detail": (
                f"{len(recognized_orders)} pedido(s) reconhecido(s) no lote ativo. "
                "A completude financeira é avaliada nos itens abaixo."
                if recognized_orders
                else "Nenhum pedido reconhecido publicado."
            ),
            "missing_reason": None if recognized_orders else "Sem relatório de vendas publicado.",
            "source": "order_items publicados",
            "revenue_exposed": None,
            "action": _action("Importar vendas", "import") if not recognized_orders else None,
        }
    )

    items.append(
        {
            "id": "cogs",
            "label": "CMV por SKU",
            "status": cost_coverage["status"],
            "coverage_percent": cost_coverage["coverage_percent"],
            "detail": (
                f"{cost_coverage['skus_with_known_cost']} de {cost_coverage['skus_total']} SKU(s) "
                "com custo completo."
                if cost_coverage["skus_total"]
                else "Nenhum SKU reconhecido para avaliar custo."
            ),
            "missing_reason": (
                None
                if cost_coverage["status"] == "complete_actual"
                else "CMV ausente ou incompleto em parte da receita."
            ),
            "source": "origem ou entrada manual aprovada (sku_unit_cost)",
            "revenue_exposed": cost_coverage["revenue_without_known_cost"],
            "action": cost_coverage["action"],
        }
    )

    for field, label in (
        ("sale_fee", "Tarifa do marketplace"),
        ("shipping_cost", "Frete do vendedor"),
        ("tax_amount", "Imposto do canal"),
    ):
        coverage = _component_coverage(recognized_orders, field)
        coverage_pct = _dec(coverage["coverage_percent"])
        if not recognized_orders:
            status = "unavailable"
        elif coverage_pct is not None and coverage_pct >= HUNDRED:
            status = "complete_actual"
        elif coverage_pct is not None and coverage_pct > ZERO:
            status = "partial_actual"
        else:
            status = "unavailable"
        items.append(
            {
                "id": field,
                "label": label,
                "status": status,
                "coverage_percent": coverage["coverage_percent"],
                "detail": (
                    f"Cobertura de {coverage['coverage_percent']}% da receita líquida."
                    if coverage["coverage_percent"] is not None
                    else "Sem receita reconhecida para calcular cobertura."
                ),
                "missing_reason": (
                    None
                    if status == "complete_actual"
                    else f"{label} ausente ou incompleto em parte dos pedidos."
                ),
                "source": "order_items publicados",
                "revenue_exposed": coverage["revenue_exposed"],
                "action": _action("Revisar mapeamento", "import")
                if status != "complete_actual"
                else None,
            }
        )

    items.append(
        {
            "id": "ads",
            "label": "Gasto de Ads",
            "status": "partial_actual" if spend is not None else "unavailable",
            "coverage_percent": None,
            "detail": (
                f"Gasto efetivo somado da origem {ads_source or 'de Ads'}; a cobertura "
                "do período é a do relatório importado."
                if spend is not None
                else "Sem fatos de Ads publicados no período."
            ),
            "missing_reason": None if spend is not None else "Sem base de Ads publicada.",
            "source": ads_source or "sem base de Ads",
            "revenue_exposed": None,
            "action": _action("Importar Product Ads", "import") if spend is None else None,
        }
    )

    items.append(
        {
            "id": "settlement",
            "label": "Data de liberação do dinheiro",
            "status": "unavailable",
            "coverage_percent": None,
            "detail": (
                "As origens ativas trazem a data do pedido, não a data em que o valor "
                "ficou disponível. Faturamento por competência não é caixa."
            ),
            "missing_reason": "payment_release_date",
            "source": "nenhuma origem ativa",
            "revenue_exposed": None,
            "action": None,  # este item é exibido na própria tela de caixa e nenhuma planilha importável traz a liberação
        }
    )

    tax_regime = getattr(company_profile, "tax_regime", "not_declared")
    tax_rate = getattr(company_profile, "effective_tax_rate_percent", None)
    fixed_cost = getattr(company_profile, "monthly_fixed_cost", None)
    company_missing: list[str] = []
    if tax_regime == "not_declared":
        company_missing.append("regime tributário")
    if tax_rate is None:
        company_missing.append("alíquota efetiva")
    if fixed_cost is None:
        company_missing.append("custo fixo mensal")
    items.append(
        {
            "id": "company",
            "label": "Premissas da empresa",
            "status": "complete_actual" if not company_missing else "unavailable",
            "coverage_percent": None,
            "detail": (
                "Regime, alíquota e custo fixo declarados."
                if not company_missing
                else f"Falta: {', '.join(company_missing)}."
            ),
            "missing_reason": None if not company_missing else ", ".join(company_missing),
            "source": "Minha empresa",
            "revenue_exposed": None,
            "action": _action("Completar empresa", "company") if company_missing else None,
        }
    )

    unassigned = bool(order_dre.get("unassigned"))
    items.append(
        {
            "id": "sku_link",
            "label": "Vínculo pedido ↔ SKU",
            "status": "partial_actual" if unassigned else "complete_actual",
            "coverage_percent": None,
            "detail": (
                f"Receita sem SKU: {currency or ''} {order_dre.get('unassigned_net_revenue')}."
                if unassigned
                else "Todas as linhas reconhecidas têm SKU."
            ),
            "missing_reason": "Receita sem SKU" if unassigned else None,
            "source": "order_items publicados",
            "revenue_exposed": order_dre.get("unassigned_net_revenue") if unassigned else None,
            "action": _action("Revisar mapeamento", "import") if unassigned else None,
        }
    )

    items.append(
        {
            "id": "account_revenue",
            "label": "Receita total do perfil",
            "status": "complete_actual" if account_revenue is not None else "unavailable",
            "coverage_percent": None,
            "detail": (
                "Receita total aprovada em Planejamento."
                if account_revenue is not None
                else "Sem receita total aprovada; TACOS e participação orgânica ficam indisponíveis."
            ),
            "missing_reason": None if account_revenue is not None else "total_profile_sales",
            "source": "entrada manual aprovada",
            "revenue_exposed": None,
            "action": _action("Declarar receita total", "planning")
            if account_revenue is None
            else None,
        }
    )

    return items


def _build_operational_flow(
    orders: list[dict[str, Any]], cockpit: dict[str, Any]
) -> dict[str, Any]:
    recognized = [order for order in orders if _int(order.get("recognized_line_count")) > 0]
    ads_by_week: dict[str, Decimal | None] = {}
    for row in cockpit.get("series") or []:
        start = str(row.get("period_start") or "")
        if start:
            ads_by_week[start] = _dec(row.get("spend"))

    buckets: dict[str, list[dict[str, Any]]] = {}
    for order in recognized:
        order_date = _parse_date(order.get("order_date"))
        if order_date is None:
            continue
        buckets.setdefault(_week_start(order_date).isoformat(), []).append(order)

    periods: list[dict[str, Any]] = []
    for week_key in sorted(buckets):
        week_orders = buckets[week_key]
        start = date.fromisoformat(week_key)
        end = start + timedelta(days=6)

        net_values = [_dec(order.get("net_revenue")) for order in week_orders]
        cogs_values = [_dec(order.get("cogs")) for order in week_orders]
        fee_values = [_dec(order.get("sale_fee")) for order in week_orders]
        shipping_values = [_dec(order.get("shipping_cost")) for order in week_orders]
        tax_values = [_dec(order.get("tax_amount")) for order in week_orders]
        contribution_values = [
            _dec(order.get("contribution_before_ads")) for order in week_orders
        ]

        inflow = _sum_or_none(net_values)
        cogs = _sum_or_none(cogs_values)
        fees = _sum_or_none(fee_values)
        shipping = _sum_or_none(shipping_values)
        tax = _sum_or_none(tax_values)
        contribution = _sum_or_none(contribution_values)
        outflow = _sum_or_none([cogs, fees, shipping, tax])
        ads_spend = ads_by_week.get(week_key)
        result_after_ads = (
            contribution - ads_spend
            if contribution is not None and ads_spend is not None
            else None
        )

        missing: list[str] = []
        for component, value in (
            ("net_revenue", inflow),
            ("cogs", cogs),
            ("sale_fee", fees),
            ("shipping_cost", shipping),
            ("tax_amount", tax),
            ("ads_spend", ads_spend),
        ):
            if value is None:
                missing.append(component)

        if inflow is None:
            status = "unavailable"
        elif missing:
            status = "partial_actual"
        else:
            status = "complete_actual"

        periods.append(
            {
                "key": week_key,
                "label": _week_label(start),
                "period_start": start.isoformat(),
                "period_end": end.isoformat(),
                "inflow": _money(inflow),
                "cogs": _money(cogs),
                "fees": _money(fees),
                "shipping": _money(shipping),
                "tax": _money(tax),
                "outflow": _money(outflow),
                "contribution_before_ads": _money(contribution),
                "ads_spend": _money(ads_spend),
                "result_after_ads": _money(result_after_ads),
                "orders_count": len(week_orders),
                "complete_orders": sum(
                    1
                    for order in week_orders
                    if str(order.get("coverage_status")) == "complete_actual"
                ),
                "coverage_status": status,
                "missing": missing,
            }
        )

    # Os totais usam a soma dos pedidos e o cockpit. O chamador substitui estes
    # campos pelos totais oficiais do período.
    totals_inflow = _sum_or_none([_dec(order.get("net_revenue")) for order in recognized])
    totals_cogs = _sum_or_none([_dec(order.get("cogs")) for order in recognized])
    totals_fees = _sum_or_none([_dec(order.get("sale_fee")) for order in recognized])
    totals_shipping = _sum_or_none([_dec(order.get("shipping_cost")) for order in recognized])
    totals_tax = _sum_or_none([_dec(order.get("tax_amount")) for order in recognized])
    totals_contribution = _sum_or_none(
        [_dec(order.get("contribution_before_ads")) for order in recognized]
    )
    totals_outflow = _sum_or_none([totals_cogs, totals_fees, totals_shipping, totals_tax])

    return {
        "periods": periods,
        "totals": {
            "inflow": _money(totals_inflow),
            "cogs": _money(totals_cogs),
            "fees": _money(totals_fees),
            "shipping": _money(totals_shipping),
            "tax": _money(totals_tax),
            "outflow": _money(totals_outflow),
            "contribution_before_ads": _money(totals_contribution),
            "ads_spend": None,
            "result_after_ads": None,
            "orders_count": len(recognized),
        },
        "note": (
            "Fluxo operacional por competência: entradas e saídas são reconhecidas "
            "na data do pedido. Não é extrato bancário nem previsão de recebimento."
        ),
    }


def _cash_block() -> dict[str, Any]:
    return {
        "status": "unavailable",
        "reason_code": "missing_settlement_dates",
        "reason": (
            "As origens ativas informam a data do pedido, não a data em que o valor "
            "foi liberado. Sem liquidação, o caixa realizado não pode ser apurado."
        ),
        "what_unlocks": [
            {
                "field": "payment_release_date",
                "label": "Data de liberação",
                "why": "Coloca cada entrada na semana em que o dinheiro ficou disponível.",
            },
            {
                "field": "payment_net_amount",
                "label": "Valor líquido liberado",
                "why": "Separa o que foi creditado do faturamento bruto do pedido.",
            },
            {
                "field": "payment_fee_breakdown",
                "label": "Tarifas e retenções por pagamento",
                "why": "Permite reconciliar tarifa do canal, frete e retenções no caixa.",
            },
            {
                "field": "settlement_status",
                "label": "Status da liquidação",
                "why": "Distingue valor liberado, pendente, estornado e bloqueado.",
            },
            {
                "field": "order_id",
                "label": "Vínculo pedido ↔ pagamento",
                "why": "Liga cada liberação ao pedido e ao SKU que a originou.",
            },
        ],
        "note": (
            "O fluxo operacional abaixo é uma leitura por competência. Use-o para "
            "entender margem e saídas, nunca para decidir se há dinheiro em conta."
        ),
    }


def build_admin_overview(
    order_dre: dict[str, Any],
    cockpit: dict[str, Any],
    *,
    company_profile: CompanyProfile | None = None,
    workspace_id: str,
    profile_id: str,
    decision_statuses: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    profile = company_profile or CompanyProfile()
    metrics = order_dre.get("metrics") or {}
    kpis = cockpit.get("kpis") or {}
    orders = order_dre.get("orders") or []
    recognized_orders = [
        order for order in orders if _int(order.get("recognized_line_count")) > 0
    ]

    gross = _dec(metrics.get("gross_revenue"))
    net = _dec(metrics.get("net_revenue"))
    cogs = _dec(metrics.get("cogs"))
    fees = _dec(metrics.get("sale_fee"))
    shipping = _dec(metrics.get("shipping_cost"))
    tax = _dec(metrics.get("tax_amount"))
    contribution = _dec(metrics.get("contribution_before_ads"))
    spend = _dec(kpis.get("spend"))
    attributed_revenue = _dec(kpis.get("attributed_revenue"))
    account_revenue = _dec(kpis.get("account_revenue"))
    known_costs = _sum_or_none([cogs, fees, shipping, tax])
    result_after_ads = (
        contribution - spend
        if contribution is not None and spend is not None
        else None
    )

    cost_coverage = _build_cost_coverage(order_dre)
    readiness = _build_readiness(
        order_dre=order_dre,
        cockpit=cockpit,
        company_profile=profile,
        cost_coverage=cost_coverage,
        recognized_orders=recognized_orders,
        spend=spend,
        account_revenue=account_revenue,
        ads_source=str(cockpit.get("ads_source") or "") or None,
    )
    flow = _build_operational_flow(orders, cockpit)

    # Totais oficiais do período substituem a soma dos pedidos no fluxo.
    flow["totals"].update(
        {
            "inflow": _money(net),
            "cogs": _money(cogs),
            "fees": _money(fees),
            "shipping": _money(shipping),
            "tax": _money(tax),
            "outflow": _money(known_costs),
            "contribution_before_ads": _money(contribution),
            "ads_spend": _money(spend),
            "result_after_ads": _money(result_after_ads),
        }
    )
    flow_missing = [
        component
        for component, value in (
            ("net_revenue", net),
            ("cogs", cogs),
            ("sale_fee", fees),
            ("shipping_cost", shipping),
            ("tax_amount", tax),
            ("ads_spend", spend),
        )
        if value is None
    ]
    flow["status"] = (
        "complete_actual"
        if net is not None and not flow_missing
        else "partial_actual"
        if net is not None
        else "unavailable"
    )
    flow["missing"] = flow_missing

    decisions: list[dict[str, Any]] = []

    if not recognized_orders:
        decisions.append(
            _decision(
                decision_id="no_sales",
                severity="critical",
                title="Sem vendas publicadas para analisar",
                evidence=(
                    "Nenhum pedido reconhecido no lote ativo. Sem vendas, não há CMV, "
                    "margem, fluxo operacional nem decisão de mídia confiável."
                ),
                action=_action("Importar vendas", "import"),
                confidence="verified",
                data_needed=["order_items"],
                metric_ids=["gross_revenue", "net_revenue"],
            )
        )

    if order_dre.get("mixed_currency"):
        decisions.append(
            _decision(
                decision_id="mixed_currency",
                severity="critical",
                title="Moedas diferentes impedem uma leitura única",
                evidence=(
                    "As vendas publicadas misturam moedas. Totais, margem e comparações "
                    "ficam indisponíveis até separar os fatos por moeda."
                ),
                action=_action("Revisar importação", "import"),
                confidence="verified",
                data_needed=["currency_code"],
            )
        )

    if contribution is not None and contribution < ZERO:
        decisions.append(
            _decision(
                decision_id="negative_contribution",
                severity="critical",
                title="A operação reconhecida não cobre os custos do canal",
                evidence=(
                    "A contribuição antes da mídia está negativa: CMV, tarifa, frete e "
                    "imposto do canal consomem mais do que a receita líquida reconhecida."
                ),
                impact=abs(contribution),
                impact_basis="contribuição antes da mídia",
                action=_action("Ver lucro por pedido", "dre"),
                data_needed=["cogs", "sale_fee", "shipping_cost", "tax_amount"],
                metric_ids=["contribution_before_ads", "net_revenue"],
            )
        )

    revenue_without_cost = _dec(cost_coverage["revenue_without_known_cost"])
    if revenue_without_cost is not None and revenue_without_cost > ZERO:
        severity = "high" if cost_coverage["status"] != "complete_actual" else "medium"
        decisions.append(
            _decision(
                decision_id="cmv_missing",
                severity=severity,
                title="Parte da receita está sem CMV completo",
                evidence=(
                    f"{cost_coverage['skus_without_known_cost']} SKU(s) não têm custo "
                    "completo. A margem desses produtos fica indisponível — o valor "
                    "abaixo é receita exposta, não lucro perdido."
                ),
                impact=revenue_without_cost,
                impact_basis="receita sem CMV completo",
                action=_action("Cadastrar custos", "planning"),
                confidence="verified",
                data_needed=["sku_unit_cost"],
                metric_ids=["cogs", "contribution_before_ads"],
            )
        )

    channel_components = [
        item for item in readiness if item["id"] in ("sale_fee", "shipping_cost", "tax_amount")
    ]
    incomplete_channel = [
        item for item in channel_components if item["status"] != "complete_actual"
    ]
    if incomplete_channel:
        exposures = [
            _dec(item.get("revenue_exposed")) for item in incomplete_channel
        ]
        exposure = max((value for value in exposures if value is not None), default=None)
        labels = ", ".join(str(item["label"]).lower() for item in incomplete_channel)
        decisions.append(
            _decision(
                decision_id="channel_costs_missing",
                severity=(
                    "high"
                    if any(item["status"] == "unavailable" for item in incomplete_channel)
                    else "medium"
                ),
                title="Custos do canal incompletos",
                evidence=(
                    f"{labels} sem cobertura total. A contribuição e o resultado por "
                    "pedido ficam indisponíveis onde o componente falta."
                ),
                impact=exposure,
                impact_basis="receita com margem incompleta",
                action=_action("Revisar mapeamento", "import"),
                confidence="verified",
                data_needed=[str(item["id"]) for item in incomplete_channel],
                metric_ids=["contribution_before_ads"],
            )
        )

    break_even_acos = (
        contribution / attributed_revenue * HUNDRED
        if contribution is not None and attributed_revenue is not None and attributed_revenue > ZERO
        else None
    )
    acos = (
        spend / attributed_revenue * HUNDRED
        if spend is not None and attributed_revenue is not None and attributed_revenue > ZERO
        else None
    )

    if (
        acos is not None
        and break_even_acos is not None
        and acos > break_even_acos
        and acos <= HUNDRED
    ):
        excess = spend - break_even_acos / HUNDRED * attributed_revenue
        decisions.append(
            _decision(
                decision_id="ads_above_break_even",
                severity="high",
                title="A mídia está acima do ponto de equilíbrio",
                evidence=(
                    f"ACOS de {_pct(acos)}% contra teto de {_pct(break_even_acos)}%, "
                    "calculado pela contribuição antes da mídia sobre a receita atribuída. "
                    "Cada venda paga acima do teto consome margem."
                ),
                impact=excess if excess > ZERO else None,
                impact_basis="gasto acima do teto de equilíbrio",
                action=_action("Ver anúncios", "cockpit"),
                data_needed=["ads_spend", "attributed_revenue", "contribution_before_ads"],
                metric_ids=["acos_percent", "contribution_before_ads"],
            )
        )

    if spend is not None and attributed_revenue is not None and attributed_revenue > ZERO:
        if acos is not None and acos > HUNDRED:
            decisions.append(
                _decision(
                    decision_id="ads_above_attributed_revenue",
                    severity="high",
                    title="A mídia gasta mais do que a receita atribuída",
                    evidence=(
                        f"ACOS de {_pct(acos)}% no período. O gasto excede a receita "
                        "atribuída pela origem; confira anúncio e campanha antes de escalar."
                    ),
                    impact=spend - attributed_revenue,
                    impact_basis="gasto acima da receita atribuída",
                    action=_action("Ver anúncios", "cockpit"),
                    data_needed=["ads_spend", "attributed_revenue"],
                    metric_ids=["acos_percent"],
                )
            )

    if spend is not None and account_revenue is None:
        decisions.append(
            _decision(
                decision_id="account_revenue_missing",
                severity="medium",
                title="TACOS sem denominador de receita total",
                evidence=(
                    "Há gasto de Ads, mas nenhuma receita total do perfil aprovada. "
                    "TACOS e participação orgânica ficam indisponíveis; a receita das "
                    "vendas publicadas não substitui o faturamento da conta."
                ),
                impact=spend,
                impact_basis="gasto de mídia sem receita total declarada",
                action=_action("Declarar receita total", "planning"),
                data_needed=["total_profile_sales"],
                metric_ids=["tacos_percent"],
            )
        )

    if spend is None and attributed_revenue is None:
        decisions.append(
            _decision(
                decision_id="ads_missing",
                severity="medium",
                title="Sem base de Ads publicada",
                evidence=(
                    "ACOS, TACOS, dependência de mídia e funil de anúncios ficam "
                    "indisponíveis. Importe o relatório Product Ads ou publique os "
                    "fatos diários de Ads."
                ),
                action=_action("Importar Product Ads", "import"),
                data_needed=["product_ads"],
                metric_ids=["ads_spend", "acos_percent"],
            )
        )

    unassigned_revenue = _dec(order_dre.get("unassigned_net_revenue"))
    if order_dre.get("unassigned") and unassigned_revenue is not None and unassigned_revenue > ZERO:
        decisions.append(
            _decision(
                decision_id="sku_unassigned",
                severity="medium",
                title="Receita sem SKU não entra na análise por produto",
                evidence=(
                    "Há linhas reconhecidas sem SKU. Elas entram no total, mas não "
                    "podem receber custo, margem ou decisão por produto."
                ),
                impact=unassigned_revenue,
                impact_basis="receita sem SKU",
                action=_action("Revisar mapeamento", "import"),
                data_needed=["sku"],
            )
        )

    company_missing: list[str] = []
    if profile.tax_regime == "not_declared":
        company_missing.append("regime tributário")
    if profile.effective_tax_rate_percent is None:
        company_missing.append("alíquota efetiva")
    if profile.monthly_fixed_cost is None:
        company_missing.append("custo fixo mensal")
    if company_missing:
        decisions.append(
            _decision(
                decision_id="company_profile_missing",
                severity="medium",
                title="Resultado da empresa ainda incompleto",
                evidence=(
                    f"Falta declarar {', '.join(company_missing)}. Sem isso, o resultado "
                    "depois de imposto e custo fixo não pode ser apurado."
                ),
                action=_action("Completar empresa", "company"),
                data_needed=company_missing,
                metric_ids=["company_profit"],
            )
        )

    decisions.append(
        _decision(
            decision_id="cash_unavailable",
            severity="info",
            title="Caixa realizado ainda não pode ser apurado",
            evidence=(
                "As origens têm a data do pedido, não a data de liberação. O fluxo "
                "operacional mostra competência; não mostra dinheiro disponível."
            ),
            action=_action("Ver o que falta", "cashflow"),
            data_needed=["payment_release_date", "payment_net_amount"],
            metric_ids=[],
        )
    )

    for item in decisions:
        record = (decision_statuses or {}).get(item["id"])
        if record:
            item["status"] = str(record.get("status") or "open")
            item["status_note"] = record.get("note")
            item["status_updated_at"] = record.get("updated_at")
    decisions.sort(key=_decision_sort_key)

    open_decisions = [item for item in decisions if item["status"] == "open"]
    counts = {
        "critical": sum(1 for item in open_decisions if item["severity"] == "critical"),
        "high": sum(1 for item in open_decisions if item["severity"] == "high"),
        "medium": sum(1 for item in open_decisions if item["severity"] == "medium"),
        "info": sum(1 for item in open_decisions if item["severity"] == "info"),
        "open_total": len(open_decisions),
        "done": sum(1 for item in decisions if item["status"] == "done"),
        "ignored": sum(1 for item in decisions if item["status"] == "ignored"),
        "total": len(decisions),
    }

    if not recognized_orders:
        headline = {
            "status": "unavailable",
            "title": "Importe vendas para transformar fatos em decisões",
            "detail": (
                "A mesa de decisão precisa de pedidos reconhecidos. Enquanto não houver "
                "base, nenhum valor é estimado."
            ),
        }
    elif counts["critical"]:
        headline = {
            "status": "critical",
            "title": "Há decisões que não podem esperar",
            "detail": (
                f"{counts['critical']} decisão(ões) crítica(s) e {counts['high']} de alta "
                "prioridade. Resolva a primeira antes de ampliar mídia ou preço."
            ),
        }
    elif counts["high"]:
        headline = {
            "status": "attention",
            "title": "A operação tem pendências que afetam a margem",
            "detail": (
                f"{counts['high']} decisão(ões) de alta prioridade. O resultado pode "
                "melhorar quando os dados faltantes forem completados."
            ),
        }
    elif counts["medium"]:
        headline = {
            "status": "partial",
            "title": "Dados suficientes para decidir, com lacunas",
            "detail": (
                "Nenhuma pendência crítica. As lacunas restantes limitam a leitura de "
                "margem, caixa ou TACOS — confira a cobertura antes de concluir."
            ),
        }
    else:
        headline = {
            "status": "healthy",
            "title": "Operação sem pendências críticas",
            "detail": (
                "Custos, mídia e premissas essenciais estão declarados. Ainda assim, "
                "confira período, moeda e cobertura antes de decidir."
            ),
        }

    bottom_missing = [
        component
        for component, value in (
            ("net_revenue", net),
            ("cogs", cogs),
            ("sale_fee", fees),
            ("shipping_cost", shipping),
            ("tax_amount", tax),
            ("ads_spend", spend),
        )
        if value is None
    ]
    bottom_status = (
        "complete_actual"
        if net is not None and not bottom_missing
        else "partial_actual"
        if net is not None
        else "unavailable"
    )

    period_from = (order_dre.get("period") or {}).get("from") or (
        cockpit.get("period") or {}
    ).get("from")
    period_to = (order_dre.get("period") or {}).get("to") or (
        cockpit.get("period") or {}
    ).get("to")

    return {
        "status": headline["status"],
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period": {"from": period_from, "to": period_to},
        "currency_code": order_dre.get("currency_code") or cockpit.get("currency_code"),
        "data_as_of": order_dre.get("data_as_of") or cockpit.get("data_as_of"),
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "sales_source": "order_items publicados",
        "ads_source": cockpit.get("ads_source"),
        "headline": headline,
        "decision_count": counts,
        "decisions": decisions,
        "bottom_line": {
            "status": bottom_status,
            "gross_revenue": _money(gross),
            "net_revenue": _money(net),
            "known_costs": _money(known_costs),
            "contribution_before_ads": _money(contribution),
            "ads_spend": _money(spend),
            "result_after_ads": _money(result_after_ads),
            "currency_code": order_dre.get("currency_code") or cockpit.get("currency_code"),
            "missing": bottom_missing,
            "formula": "receita líquida − CMV − tarifa − frete − imposto − Ads",
            "note": (
                "Resultado operacional depois da mídia, antes de imposto efetivo da "
                "empresa e custo fixo. Não é lucro líquido contábil."
            ),
        },
        "cost_coverage": cost_coverage,
        "media": {
            "status": (
                "complete_actual"
                if spend is not None and attributed_revenue is not None and break_even_acos is not None
                else "partial_actual"
                if spend is not None
                else "unavailable"
            ),
            "spend": _money(spend),
            "attributed_revenue": _money(attributed_revenue),
            "acos_percent": _pct(acos),
            "break_even_acos_percent": _pct(break_even_acos),
            "above_break_even": (
                acos > break_even_acos
                if acos is not None and break_even_acos is not None
                else None
            ),
            "note": (
                "Teto de equilíbrio = contribuição antes da mídia ÷ receita atribuída. "
                "ACOS acima do teto consome margem; abaixo dele, a mídia ainda deixa "
                "contribuição. Receita atribuída não é incremento causal."
            ),
        },
        "cash": _cash_block(),
        "operational_flow": flow,
        "data_readiness": readiness,
        "warnings": [
            "A mesa de decisão não altera campanhas, preços, estoque ou orçamentos.",
            "Impacto é a base declarada (receita exposta, gasto ou contribuição), não uma promessa de ganho.",
            "Fluxo operacional é por competência; caixa realizado exige data de liberação/liquidação.",
            "Toda decisão aponta o dado que falta e a tela onde completá-lo.",
        ],
    }
