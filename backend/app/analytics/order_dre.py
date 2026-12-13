"""DRE gerencial por pedido e por SKU sobre os fatos de vendas publicados.

Consome somente fatos `order_items` publicados (Silver) e entradas manuais
aprovadas (`sku_unit_cost`). Componentes ausentes permanecem ausentes: a DRE nao
converte lacunas em zero e nao soma analises manuais com fatos importados.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Iterable

from backend.app.domain.models import CoverageStatus

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")

CANCELLED_STATUSES = frozenset(
    {"cancelled", "canceled", "cancelado", "cancelada", "order_cancelled"}
)
RETURNED_STATUSES = frozenset(
    {
        "returned",
        "refunded",
        "devolvido",
        "devolvida",
        "reembolsado",
        "reembolsada",
        "charged_back",
        "chargeback",
    }
)

FINANCIAL_COMPONENTS = (
    "sale_fee",
    "shipping_cost",
    "tax_amount",
    "discount_amount",
    "refund_amount",
    "cogs",
)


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
    return Decimal(text)


def _money_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _percent_str(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _div(numerator: Decimal, denominator: Decimal) -> Decimal | None:
    return numerator / denominator if denominator != ZERO else None


def _sum(values: Iterable[Decimal | None]) -> Decimal | None:
    items = list(values)
    if any(value is None for value in items):
        return None
    total = ZERO
    for value in items:
        total += value or ZERO
    return total


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        parsed = json.loads(value)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(value, dict):
        return value
    return {}


def _classify_status(raw: Any) -> str:
    normalized = str(raw or "").strip().lower()
    if normalized in CANCELLED_STATUSES:
        return "cancelled"
    if normalized in RETURNED_STATUSES:
        return "returned"
    if normalized:
        return "recognized"
    return "unclassified"


@dataclass(slots=True)
class DreLine:
    order_id: str
    order_date: date
    source_row: int
    sku: str | None
    listing_id: str | None
    quantity: Decimal
    line_amount: Decimal
    status_kind: str
    sale_fee: Decimal | None
    shipping_cost: Decimal | None
    tax_amount: Decimal | None
    discount_amount: Decimal | None
    refund_amount: Decimal | None
    cogs_unit: Decimal | None
    mapped_fields: frozenset[str]

    @property
    def recognized(self) -> bool:
        return self.status_kind in ("recognized", "unclassified")

    @property
    def net(self) -> Decimal | None:
        if not self.recognized:
            return None
        if "discount_amount" in self.mapped_fields:
            if self.discount_amount is None:
                return None
            return self.line_amount - self.discount_amount
        return self.line_amount


def _with_cogs(line: DreLine, cogs_unit: Decimal | None, source: str) -> DreLine:
    mapped = line.mapped_fields | {"cogs"} if source == "manual_approved" or cogs_unit is not None else line.mapped_fields
    return replace(line, cogs_unit=cogs_unit, mapped_fields=mapped)


def _line_from_fact(fact: dict[str, Any], index: int) -> DreLine | None:
    payload = _payload(fact)
    order_id = str(payload.get("order_id") or "").strip()
    raw_date = str(payload.get("order_date") or "").strip()
    if not order_id or not raw_date:
        return None
    try:
        order_date = date.fromisoformat(raw_date[:10])
    except ValueError:
        return None
    return DreLine(
        order_id=order_id,
        order_date=order_date,
        source_row=int(fact.get("source_row") or index + 2),
        sku=str(payload.get("sku") or "").strip() or None,
        listing_id=str(payload.get("listing_id") or "").strip() or None,
        quantity=_as_decimal(payload.get("quantity")) or ZERO,
        line_amount=_as_decimal(payload.get("line_amount")) or ZERO,
        status_kind=_classify_status(payload.get("order_status")),
        sale_fee=_as_decimal(payload.get("sale_fee")),
        shipping_cost=_as_decimal(payload.get("shipping_cost")),
        tax_amount=_as_decimal(payload.get("tax_amount")),
        discount_amount=_as_decimal(payload.get("discount_amount")),
        refund_amount=_as_decimal(payload.get("refund_amount")),
        cogs_unit=_as_decimal(payload.get("cogs")),
        mapped_fields=frozenset(str(field) for field in (payload.get("mapped_fields") or []) if str(field)),
    )


def _build_group(key: str, lines: list[DreLine], grain: str) -> dict[str, Any]:
    recognized = [line for line in lines if line.recognized]
    cancelled = [line for line in lines if line.status_kind == "cancelled"]
    returned = [line for line in lines if line.status_kind == "returned"]

    gross = _sum(line.line_amount for line in recognized)
    net = _sum(line.net for line in recognized)
    sale_fee = _sum(line.sale_fee for line in recognized)
    shipping_cost = _sum(line.shipping_cost for line in recognized)
    tax_amount = _sum(line.tax_amount for line in recognized)
    cogs = _sum(line.cogs_unit * line.quantity if line.cogs_unit is not None else None for line in recognized)
    discounts = _sum(line.discount_amount for line in recognized)

    contribution: Decimal | None = None
    if net is not None and sale_fee is not None and shipping_cost is not None and tax_amount is not None and cogs is not None:
        contribution = net - sale_fee - shipping_cost - tax_amount - cogs
    margin: Decimal | None = None
    if contribution is not None and net is not None and net != ZERO:
        margin = contribution / net * HUNDRED

    complete = net is not None and contribution is not None
    return {
        "grain": grain,
        "entity_type": "order" if grain == "order" else "sku",
        "key": key,
        "entity_id": key,
        "label": key,
        "line_count": len(lines),
        "recognized_line_count": len(recognized),
        "quantity": _sum(line.quantity for line in recognized),
        "gross_revenue": gross,
        "excluded_cancelled_revenue": _sum(line.line_amount for line in cancelled),
        "excluded_returned_revenue": _sum(line.line_amount for line in returned),
        "discounts": discounts,
        "net_revenue": net,
        "sale_fee": sale_fee,
        "shipping_cost": shipping_cost,
        "tax_amount": tax_amount,
        "refund_amount": _sum(line.refund_amount for line in lines),
        "cogs": cogs,
        "contribution_before_ads": contribution,
        "contribution_margin_before_ads": margin,
        "coverage_status": "complete_actual" if complete else "partial_actual",
        "incomplete": not complete,
    }


def _manual_cost_timeline(
    entries: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
) -> dict[str, list[tuple[date, Decimal]]]:
    timeline: dict[str, list[tuple[date, Decimal]]] = {}
    # Correção aprovada substitui a entrada apontada em ``supersedes``: a substituída sai do cálculo
    # (continua no histórico). Na mesma vigência, vale a aprovada mais recente.
    superseded = {
        str(_payload(entry).get("supersedes"))
        for entry in entries
        if str(entry.get("status") or "") == "approved" and _payload(entry).get("supersedes")
    }
    ordered = sorted(entries, key=lambda entry: str(_payload(entry).get("created_at") or entry.get("created_at") or ""))
    for entry in ordered:
        if str(entry.get("status") or "") != "approved":
            continue
        payload = _payload(entry)
        if str(payload.get("field_code") or "") != "sku_unit_cost":
            continue
        if str(payload.get("entry_id") or entry.get("entry_id") or "") in superseded:
            continue
        if str(entry.get("workspace_id") or "") != workspace_id:
            continue
        if str(entry.get("profile_id") or "") != profile_id:
            continue
        valid_from = date.fromisoformat(str(payload.get("valid_from") or "")[:10])
        value = _as_decimal(payload.get("value"))
        sku = str(payload.get("entity_id") or "").strip()
        if value is None or not sku:
            continue
        timeline.setdefault(sku, []).append((valid_from, value))
    for costs in timeline.values():
        costs.sort(key=lambda item: item[0])  # ordenação estável: na mesma vigência fica a mais recente por último
    return timeline


def build_order_dre(
    fact_rows: list[dict[str, Any]],
    manual_cost_entries: list[dict[str, Any]],
    *,
    workspace_id: str,
    profile_id: str,
    include_manual_cogs: bool = True,
    date_from: date | None = None,
    date_to: date | None = None,
) -> dict[str, Any]:
    prepared: list[DreLine] = []
    for index, fact in enumerate(fact_rows):
        line = _line_from_fact(fact, index)
        if line is None:
            continue
        if date_from is not None and line.order_date < date_from:
            continue
        if date_to is not None and line.order_date > date_to:
            continue
        prepared.append(line)

    timeline = (
        _manual_cost_timeline(manual_cost_entries, workspace_id=workspace_id, profile_id=profile_id)
        if include_manual_cogs
        else {}
    )

    resolved: list[DreLine] = []
    for line in prepared:
        cogs_unit = line.cogs_unit
        source = "line"
        if (cogs_unit is None or "cogs" not in line.mapped_fields) and line.sku is not None:
            eligible = [item for item in timeline.get(line.sku, []) if item[0] <= line.order_date]
            if eligible:
                cogs_unit = eligible[-1][1]
                source = "manual_approved"
        resolved.append(_with_cogs(line, cogs_unit, source))

    grouped_orders: dict[str, list[DreLine]] = {}
    grouped_skus: dict[str, list[DreLine]] = {}
    recognized_lines: list[DreLine] = []
    for line in resolved:
        grouped_orders.setdefault(line.order_id, []).append(line)
        if line.sku:
            grouped_skus.setdefault(line.sku, []).append(line)
        if line.recognized:
            recognized_lines.append(line)

    orders = [
        _build_group(order_id, grouped_orders[order_id], "order")
        for order_id in sorted(grouped_orders)
    ]
    skus: list[dict[str, Any]] = []
    for sku in sorted(grouped_skus):
        group = _build_group(sku, grouped_skus[sku], "sku")
        group["unassigned"] = False
        skus.append(group)
    unassigned_lines = [line for line in recognized_lines if not line.sku]
    unassigned = (
        _build_group("sku:unassigned", unassigned_lines, "sku") if unassigned_lines else None
    )
    totals = _build_group("__totals__", recognized_lines, "total")
    if not recognized_lines:
        totals["net_revenue"] = None
        totals["contribution_before_ads"] = None
        totals["cogs"] = None
    if not resolved:
        # Nenhuma linha de venda, nem cancelada: soma de conjunto vazio não é R$ 0,00, é ausência. Com vendas todas
        # canceladas/devolvidas o reconhecido é zero de verdade e permanece zero.
        for field in ("gross_revenue", "discounts", "sale_fee", "shipping_cost", "tax_amount", "refund_amount"):
            totals[field] = None

    currencies = sorted(
        {
            str(_payload(fact).get("currency_code") or "").upper()
            for fact in fact_rows
            if str(_payload(fact).get("currency_code") or "").strip()
        }
    )
    mixed_currency = len(currencies) > 1
    currency_code = currencies[0] if len(currencies) == 1 else None

    complete = (
        not mixed_currency
        and bool(recognized_lines)
        and totals["net_revenue"] is not None
        and totals["cogs"] is not None
        and totals["contribution_before_ads"] is not None
        and all(group["coverage_status"] == "complete_actual" for group in orders)
    )
    # Receita, tarifa e frete apurados valem mesmo sem custo do produto: o resultado é parcial,
    # não indisponível. Indisponível só sem venda reconhecida ou com moedas misturadas.
    if complete:
        status = "complete_actual"
    elif not mixed_currency and recognized_lines and totals["net_revenue"] is not None:
        status = "partial_actual"
    else:
        status = "unavailable"

    return {
        "status": status,
        "coverage_status": "complete_actual" if complete else "partial_actual",
        "dataset_type": "order_items",
        "data_origin": "imported",
        "currency_code": currency_code,
        "period": {
            "from": min((line.order_date.isoformat() for line in recognized_lines), default=None),
            "to": max((line.order_date.isoformat() for line in recognized_lines), default=None),
        },
        "metrics": {
            "gross_revenue": _money_str(totals["gross_revenue"]),
            "net_revenue": _money_str(totals["net_revenue"]),
            "discounts": _money_str(totals["discounts"]),
            "sale_fee": _money_str(totals["sale_fee"]),
            "shipping_cost": _money_str(totals["shipping_cost"]),
            "tax_amount": _money_str(totals["tax_amount"]),
            "refund_amount": _money_str(totals["refund_amount"]),
            "cogs": _money_str(totals["cogs"]),
            "contribution_before_ads": _money_str(totals["contribution_before_ads"]),
            "contribution_after_ads": None,
            "attributed_ads_spend": None,
            "contribution_margin_before_ads": _percent_str(totals["contribution_margin_before_ads"]),
            "average_order_value": _money_str(
                (totals["net_revenue"] / Decimal(len({line.order_id for line in recognized_lines})))
                if (totals["net_revenue"] is not None and recognized_lines)
                else None
            ),
        },
        "orders": [
            {
                "key": group["key"],
                "order_id": group["key"],
                "entity_id": group["key"],
                "entity_type": "order",
                "order_date": min(
                    line.order_date for line in grouped_orders[group["key"]]
                ).isoformat(),
                "line_count": group["line_count"],
                "recognized_line_count": group["recognized_line_count"],
                "quantity": _money_str(group["quantity"]),
                "gross_revenue": _money_str(group["gross_revenue"]),
                "net_revenue": _money_str(group["net_revenue"]),
                "excluded_cancelled_revenue": _money_str(group["excluded_cancelled_revenue"]),
                "excluded_returned_revenue": _money_str(group["excluded_returned_revenue"]),
                "sale_fee": _money_str(group["sale_fee"]),
                "shipping_cost": _money_str(group["shipping_cost"]),
                "tax_amount": _money_str(group["tax_amount"]),
                "cogs": _money_str(group["cogs"]),
                "contribution_before_ads": _money_str(group["contribution_before_ads"]),
                "contribution_margin_before_ads": _percent_str(group["contribution_margin_before_ads"]),
                "coverage_status": group["coverage_status"],
                "incomplete": group["incomplete"],
            }
            for group in orders
        ],
        "skus": [
            {
                "key": group["key"],
                "sku": group["key"],
                "entity_id": group["key"],
                "entity_type": "sku",
                "line_count": group["line_count"],
                "recognized_line_count": group["recognized_line_count"],
                "quantity": _money_str(group["quantity"]),
                "gross_revenue": _money_str(group["gross_revenue"]),
                "net_revenue": _money_str(group["net_revenue"]),
                "sale_fee": _money_str(group["sale_fee"]),
                "shipping_cost": _money_str(group["shipping_cost"]),
                "tax_amount": _money_str(group["tax_amount"]),
                "cogs": _money_str(group["cogs"]),
                "contribution_before_ads": _money_str(group["contribution_before_ads"]),
                "contribution_margin_before_ads": _percent_str(group["contribution_margin_before_ads"]),
                "coverage_status": group["coverage_status"],
                "incomplete": group["incomplete"],
                "unassigned": group.get("unassigned", False),
            }
            for group in skus
        ],
        "unassigned": bool(unassigned is not None and unassigned["line_count"]),
        "unassigned_net_revenue": _money_str(unassigned["net_revenue"]) if unassigned is not None else None,
        "mixed_currency": mixed_currency,
        "unavailable_components": (
            ["mixed_currency"] if mixed_currency else ["net_revenue", "cogs", "contribution_before_ads"]
        ),
        "warnings": [],
        "calculated_at": datetime.now(timezone.utc).isoformat(),
        "data_as_of": None,
    }


def trim_for_screen(result: dict[str, Any], *, orders_limit: int, skus_limit: int) -> dict[str, Any]:
    """Corta as listas de detalhe do DRE para a tela, mantendo os totais.

    Os totais (`metrics`) já foram calculados com todos os pedidos do período; aqui só se reduz o que viaja
    para o navegador: os pedidos mais recentes e os SKUs de maior receita líquida. `orders_total` e
    `skus_total` dizem quantos existiam, para a tela avisar que mostra o topo. A lista completa, com filtro
    e CSV, é a tela Consultas, paginada no servidor.
    """
    orders = sorted(
        result.get("orders") or [],
        key=lambda item: (item.get("order_date") or "", item.get("key") or ""),
        reverse=True,
    )
    skus = sorted(
        result.get("skus") or [],
        key=lambda item: (_as_decimal(item.get("net_revenue")) or Decimal("0"), item.get("key") or ""),
        reverse=True,
    )
    result["orders_total"] = len(orders)
    result["orders"] = orders[:orders_limit]
    result["skus_total"] = len(skus)
    result["skus"] = skus[:skus_limit]
    return result
