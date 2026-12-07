"""Leitura financeira de cinco blocos para a tela inicial.

Os valores são derivados de payloads já apurados pelo backend (cockpit, DRE por
pedido). Nenhum componente ausente vira zero: cada bloco declara status, fórmula,
origem e o que falta. A relação custo/receita usa somatórios de mesmo grão e nunca
soma gasto de campanha com gasto de anúncio.
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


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


def _card(
    *,
    card_id: str,
    label: str,
    value: str | None,
    unit: str,
    status: str,
    formula: str,
    source: str,
    note: str,
    missing: list[str] | None = None,
    **extra: Any,
) -> dict[str, Any]:
    card: dict[str, Any] = {
        "id": card_id,
        "label": label,
        "value": value,
        "unit": unit,
        "status": status,
        "formula": formula,
        "source": source,
        "note": note,
        "missing": missing or [],
    }
    card.update(extra)
    return card


def build_financial_overview(
    cockpit: dict[str, Any],
    order_dre: dict[str, Any],
    *,
    workspace_id: str,
    profile_id: str,
) -> dict[str, Any]:
    """Deriva os cinco blocos a partir de payloads apurados no backend."""
    kpis = cockpit.get("kpis") or {}
    split = cockpit.get("revenue_split") or {}
    dre_metrics = order_dre.get("metrics") or {}

    currency_cockpit = cockpit.get("currency_code")
    currency_orders = order_dre.get("currency_code")
    currency = currency_cockpit or currency_orders
    currency_conflict = bool(currency_cockpit and currency_orders and currency_cockpit != currency_orders)
    order_period = order_dre.get("period") or {}
    cockpit_period = cockpit.get("period") or {}
    period_conflict = any(
        left and right and left != right
        for left, right in (
            (order_period.get("from"), cockpit_period.get("from")),
            (order_period.get("to"), cockpit_period.get("to")),
        )
    )

    gross = _dec(dre_metrics.get("gross_revenue"))
    net = _dec(dre_metrics.get("net_revenue"))
    spend = _dec(kpis.get("spend"))
    paid_share = _dec(split.get("paid_share_percent"))
    orders_coverage = str(order_dre.get("coverage_status") or "partial_actual")

    contribution_before_ads = _dec(dre_metrics.get("contribution_before_ads"))
    margin_missing_fields = [
        field
        for field in ("net_revenue", "sale_fee", "shipping_cost", "tax_amount", "cogs")
        if _dec(dre_metrics.get(field)) is None
    ]
    if contribution_before_ads is None and not margin_missing_fields:
        margin_missing_fields = ["contribution_before_ads"]

    margin_after_ads = (
        contribution_before_ads - spend
        if contribution_before_ads is not None
        and spend is not None
        and not margin_missing_fields
        and not currency_conflict
        and not period_conflict
        else None
    )
    margin_after_ads_missing = list(margin_missing_fields)
    if spend is None:
        margin_after_ads_missing.append("ads_spend")
    if currency_conflict:
        margin_after_ads_missing.append("same_currency")
    if period_conflict:
        margin_after_ads_missing.append("same_period")

    simple_summary = {
        "gross_revenue": _money(gross),
        "margin_before_ads": _money(contribution_before_ads),
        "margin_after_ads": _money(margin_after_ads),
        "margin_before_ads_missing": margin_missing_fields,
        "margin_after_ads_missing": margin_after_ads_missing,
    }

    cards: list[dict[str, Any]] = []

    # 1. Faturamento bruto: linhas reconhecidas; canceladas/devolvidas fora.
    gross_status = (
        "complete_actual" if gross is not None and orders_coverage == "complete_actual"
        else "partial_actual" if gross is not None else "unavailable"
    )
    cards.append(
        _card(
            card_id="gross_revenue",
            label="Receita reconhecida",
            value=_money(gross),
            unit="currency",
            status=gross_status,
            formula="soma das linhas reconhecidas (canceladas e devolvidas excluídas)",
            source="order_items publicados",
            note=("Vendas publicadas sem as canceladas e devolvidas. O faturamento bruto do Resumo inclui todas as "
                  "vendas (definição do Mercado Livre). Não é caixa nem liquidação."),
            missing=[] if gross is not None else ["gross_revenue"],
        )
    )

    # 2. Faturamento pós Ads: bruto menos gasto efetivo, mesma moeda/período.
    after = gross - spend if (gross is not None and spend is not None and not currency_conflict) else None
    after_missing: list[str] = []
    if gross is None:
        after_missing.append("gross_revenue")
    if spend is None:
        after_missing.append("ads_spend")
    after_status = (
        "unavailable" if after is None else
        "partial_actual" if orders_coverage != "complete_actual" or not currency else
        "complete_actual"
    )
    after_note = (
        "Moedas diferentes entre pedidos e Ads; não é permitido subtrair sem conversão registrada."
        if currency_conflict else
        "Não é lucro: não desconta CMV, tarifa, frete nem imposto."
    )
    cards.append(
        _card(
            card_id="after_ads_revenue",
            label="Receita reconhecida pós Ads",
            value=_money(after),
            unit="currency",
            status=after_status,
            formula="faturamento bruto − gasto efetivo de Ads (mesmo período e moeda)",
            source="order_items publicados + fatos de Ads",
            note=after_note,
            missing=after_missing,
        )
    )

    # 3. Participação dos anúncios: exige receita total aprovada do perfil.
    ads_share_status = str(split.get("status") or "unavailable")
    cards.append(
        _card(
            card_id="ads_participation",
            label="Participação dos anúncios",
            value=_pct(paid_share) if ads_share_status != "unavailable" else None,
            unit="percent",
            status=ads_share_status,
            formula="receita atribuída a Ads ÷ receita total do perfil (mesmo período e moeda)",
            source=str(cockpit.get("account_revenue_source") or "sem receita total declarada"),
            note=str(split.get("note") or "Sem receita total aprovada, a participação fica indisponível — a receita das vendas publicadas não é o faturamento da conta."),
            missing=[] if paid_share is not None else ["total_profile_sales"],
            basis=split.get("basis"),
        )
    )

    # 4. Funil de conversão: passos publicados, com atribuição declarada.
    steps = [
        {"id": "impressions", "label": "Impressões", "value": kpis.get("impressions"), "unit": "count"},
        {"id": "clicks", "label": "Cliques", "value": kpis.get("clicks"), "unit": "count"},
        {"id": "attributed_orders", "label": "Vendas atribuídas", "value": kpis.get("attributed_orders"), "unit": "count"},
        {"id": "attributed_revenue", "label": "Receita atribuída", "value": kpis.get("attributed_revenue"), "unit": "currency"},
    ]
    funnel_missing = [step["id"] for step in steps if step["value"] is None]
    conversion = _dec(kpis.get("cvr_percent"))
    funnel_status = "unavailable" if len(funnel_missing) == len(steps) else (
        "partial_actual" if funnel_missing else "complete_actual"
    )
    cards.append(
        _card(
            card_id="conversion_funnel",
            label="Funil de conversão",
            value=_pct(conversion),
            unit="percent",
            status=funnel_status,
            formula="cliques ÷ impressões (CTR) e vendas atribuídas ÷ cliques (CVR)",
            source=str(cockpit.get("ads_source") or "fatos de Ads"),
            note="Vendas atribuídas seguem a janela e a regra da origem; não são pedidos distintos reconciliados.",
            missing=funnel_missing,
            steps=steps,
            ctr_percent=kpis.get("ctr_percent"),
            conversion_percent=kpis.get("cvr_percent"),
        )
    )

    # 5. Relação custo/receita: somatórios de mesmo grão, sem copiar gasto de campanha.
    cost_items = [
        {"id": "cogs", "label": "CMV", "value": _dec(dre_metrics.get("cogs"))},
        {"id": "sale_fee", "label": "Tarifa", "value": _dec(dre_metrics.get("sale_fee"))},
        {"id": "shipping_cost", "label": "Frete", "value": _dec(dre_metrics.get("shipping_cost"))},
        {"id": "tax_amount", "label": "Imposto do canal", "value": _dec(dre_metrics.get("tax_amount"))},
        {"id": "ads_spend", "label": "Ads efetivo", "value": spend},
    ]
    cost_missing = [item["id"] for item in cost_items if item["value"] is None]
    ratio = (
        sum((item["value"] for item in cost_items), ZERO) / net * HUNDRED
        if not cost_missing and net not in (None, ZERO) and not currency_conflict
        else None
    )
    cost_status = (
        "unavailable" if ratio is None else
        "partial_actual" if orders_coverage != "complete_actual" else
        "complete_actual"
    )
    cards.append(
        _card(
            card_id="cost_revenue_ratio",
            label="Relação custo e receita",
            value=_pct(ratio),
            unit="percent",
            status=cost_status,
            formula="(CMV + tarifa + frete + imposto do canal + Ads efetivo) ÷ receita líquida reconhecida",
            source="order_items publicados + fatos de Ads",
            note="Razão entre somas compatíveis. Não é margem contábil; imposto efetivo da empresa aparece na DRE Mensal.",
            missing=cost_missing + ([] if net not in (None, ZERO) else ["net_revenue"]),
            components=[
                {"id": item["id"], "label": item["label"], "value": _money(item["value"]), "status": "available" if item["value"] is not None else "unavailable"}
                for item in cost_items
            ],
            revenue_base=_money(net),
            cost_total=_money(sum((item["value"] for item in cost_items), ZERO)) if not cost_missing else None,
        )
    )

    unavailable = sorted({component for card in cards for component in card["missing"]})
    statuses = {card["status"] for card in cards}
    overall_status = (
        "complete_actual" if statuses == {"complete_actual"}
        else "partial_actual" if any(card["value"] is not None for card in cards)
        else "unavailable"
    )

    return {
        "status": overall_status,
        "coverage_status": overall_status if overall_status != "complete_actual" else "complete_actual",
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period": {
            "from": cockpit.get("period", {}).get("from"),
            "to": cockpit.get("period", {}).get("to"),
            "sales_from": order_dre.get("period", {}).get("from"),
            "sales_to": order_dre.get("period", {}).get("to"),
        },
        "currency_code": currency,
        "data_as_of": cockpit.get("data_as_of"),
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "ads_source": cockpit.get("ads_source"),
        "sales_source": cockpit.get("sales_source"),
        "account_revenue_source": cockpit.get("account_revenue_source"),
        "cards": cards,
        "simple": simple_summary,
        "unavailable_components": unavailable,
        "warnings": [
            "Faturamento bruto, pós Ads e custo/receita usam vendas publicadas; não são caixa ou liquidação.",
            "Participação dos anúncios depende da receita total do perfil aprovada em Planejamento.",
            "Funil usa atribuição da origem; não afirma causalidade ou incremento.",
            "Nenhum bloco altera campanhas, preços, estoque ou orçamentos externos.",
        ],
    }
