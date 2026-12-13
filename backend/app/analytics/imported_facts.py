"""Resumo de fatos importados publicados.

As métricas aqui usam somente colunas efetivamente presentes na base. CMV,
imposto, frete e margem permanecem `unavailable` quando a origem não os traz.
Nunca somamos estes fatos com as análises manuais: são visões distintas.
"""

from __future__ import annotations

from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _ratio(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _div(numerator: Decimal, denominator: Decimal) -> Decimal | None:
    return numerator / denominator if denominator != ZERO else None


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    import json
    value = row.get("payload")
    if isinstance(value, str):
        return json.loads(value)
    return dict(value or {})


# Nome de cada base genérica, para a tela dizer o que faltou em vez de "nenhum lote publicado".
# Relatório do Mercado Livre publicado em Dados › Importar planilhas entra em bases próprias
# (`ml_ads`, `ml_campaign_week`, `ml_traffic`, `ml_business`…), não nestas duas: sem o nome, a tela
# afirmava que nada havia sido importado para um vendedor com vários lotes ativos.
DATASET_LABELS = {
    "order_items": "itens de pedido (planilha de vendas)",
    "product_ads": "Product Ads em planilha genérica",
}
OTHER_SOURCES = ("Relatórios do Mercado Livre importados aparecem em Dados › Importar planilhas e nas telas "
                 "de Publicidade e Inteligência comercial.")


def summarize_imported_facts(rows: list[dict[str, Any]], dataset_type: str) -> dict[str, Any]:
    records = [_payload(row) for row in rows]
    if not records:
        label = DATASET_LABELS.get(dataset_type, dataset_type)
        return {
            "status": "unavailable",
            "dataset_type": dataset_type,
            "reason": f"Nenhum lote de {label} publicado nesta base. {OTHER_SOURCES}",
            "metrics": {},
        }

    if dataset_type == "order_items":
        line_amount = sum((Decimal(str(r.get("line_amount") or "0")) for r in records), ZERO)
        quantity = sum((Decimal(str(r.get("quantity") or "0")) for r in records), ZERO)
        orders = {str(r.get("order_id")) for r in records if r.get("order_id")}
        statuses = Counter(
            str(r.get("order_status") or "not_provided").lower() for r in records
        )
        missing_sku = sum(1 for r in records if not str(r.get("sku") or "").strip())
        dates = sorted(str(r.get("order_date")) for r in records if r.get("order_date"))
        metrics = {
            "line_amount": _money(line_amount),
            "units": _money(quantity),
            "order_count": len(orders),
            "average_item_price": _money(_div(line_amount, quantity)),
            "missing_sku_rows": missing_sku,
            "status_breakdown": [
                {"status": key, "rows": count} for key, count in statuses.most_common()
            ],
        }
        mapped_fields = {str(field) for record in records for field in (record.get("mapped_fields") or [])}
        unavailable = [
            field
            for field in ("sale_fee", "shipping_cost", "tax_amount", "discount_amount", "refund_amount", "cogs")
            if field not in mapped_fields
        ]
        unavailable.append("contribution_after_ads")
    elif dataset_type == "product_ads":
        impressions = sum((Decimal(str(r.get("impressions") or "0")) for r in records), ZERO)
        clicks = sum((Decimal(str(r.get("clicks") or "0")) for r in records), ZERO)
        spend = sum((Decimal(str(r.get("spend") or "0")) for r in records), ZERO)
        revenue = sum((Decimal(str(r.get("attributed_revenue") or "0")) for r in records), ZERO)
        metrics = {
            "impressions": int(impressions),
            "clicks": int(clicks),
            "spend": _money(spend),
            "attributed_revenue": _money(revenue),
            "ctr_percent": _percent(_div(clicks, impressions) * HUNDRED if impressions else None),
            "cpc": _money(_div(spend, clicks)),
            "acos_percent": _percent(_div(spend, revenue) * HUNDRED if revenue else None),
            "roas": _ratio(_div(revenue, spend)),
        }
        unavailable = ["cogs", "tax", "shipping", "net_profit"]
    else:
        return {"status": "unavailable", "reason": "Tipo de base desconhecido.", "metrics": {}}

    period_dates = sorted(
        str(r.get("date") or r.get("order_date"))
        for r in records
        if r.get("date") or r.get("order_date")
    )
    period = (
        {"from": period_dates[0], "to": period_dates[-1]}
        if period_dates
        else {"from": None, "to": None}
    )

    return {
        "status": "partial_actual",
        "dataset_type": dataset_type,
        "data_origin": "imported",
        "records": len(records),
        "period": period,
        "metrics": metrics,
        "unavailable_components": unavailable,
        "note": "Visão da base publicada. Não é somada às análises manuais; origens diferentes permanecem separadas.",
    }
