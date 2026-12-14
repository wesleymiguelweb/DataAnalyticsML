"""Taxas efetivas por categoria derivadas das planilhas importadas.

O Mercado Livre publica a comissão exata por categoria só na conta do
vendedor (simulador de custos); as faixas públicas são Clássico 10–14% e
Premium 15–19%, com custo fixo/operação por logística abaixo de R$ 79
(regra alterada em 02/03/2026). Por isso este serviço **não presume** uma
tabela oficial: ele mede a tarifa efetivamente destacada nas linhas de
pedido publicadas (``sale_fee``), agrupando por moeda, categoria, tipo de
anúncio e faixa de preço unitário.

- Só linhas reconhecidas (canceladas/devolvidas fora).
- Taxa efetiva = razão de somas: ``SUM(|sale_fee|) / SUM(line_amount)``.
- Moedas nunca são somadas entre si.
- Linha sem ``sale_fee`` ou sem categoria é contada na cobertura, nunca
  tratada como zero.
"""

from __future__ import annotations

import unicodedata
from collections.abc import Iterable
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.order_dre import _as_decimal, _classify_status, _payload

ZERO = Decimal("0")
HUNDRED = Decimal("100")
QUANT = Decimal("0.01")

# Faixas de preço unitário alinhadas às referências públicas pesquisadas
# (degraus em 12,50 / 19 / 49 / 79 e tarifa menor em algumas categorias
# selecionadas entre 150 e 700). São faixas de observação, não tarifa oficial.
PRICE_BANDS: tuple[tuple[str, str, Decimal, Decimal | None], ...] = (
    ("up_to_12_50", "Até R$ 12,50", ZERO, Decimal("12.50")),
    ("12_50_to_18_99", "R$ 12,50 a R$ 18,99", Decimal("12.50"), Decimal("19")),
    ("19_to_48_99", "R$ 19 a R$ 48,99", Decimal("19"), Decimal("49")),
    ("49_to_78_99", "R$ 49 a R$ 78,99", Decimal("49"), Decimal("79")),
    ("79_to_149_99", "R$ 79 a R$ 149,99", Decimal("79"), Decimal("150")),
    ("150_to_700", "R$ 150 a R$ 700", Decimal("150"), Decimal("700")),
    ("over_700", "Acima de R$ 700", Decimal("700"), None),
)


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _pct(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(QUANT, rounding=ROUND_HALF_UP))


def _normalize_text(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(char for char in text if not unicodedata.combining(char))
    return text.strip().lower()


def _normalize_listing_type(value: Any) -> str:
    normalized = _normalize_text(value)
    if "premium" in normalized:
        return "premium"
    if "classic" in normalized or "classico" in normalized:
        return "classic"
    return normalized or "unassigned"


def price_band(unit_price: Decimal) -> tuple[str, str, Decimal, Decimal | None]:
    for band_id, label, minimum, maximum in PRICE_BANDS:
        if unit_price >= minimum and (maximum is None or unit_price < maximum or (band_id == "150_to_700" and unit_price <= maximum)):
            return band_id, label, minimum, maximum
    return PRICE_BANDS[-1]


def derive_category_fees(
    facts: Iterable[dict[str, Any]],
    *,
    currency_code: str | None = None,
    category: str | None = None,
    listing_type: str | None = None,
    unit_price: Decimal | None = None,
) -> dict[str, Any]:
    """Agrupa a tarifa efetiva observada por categoria/tipo/faixa de preço."""
    wanted_currency = currency_code.upper() if currency_code else None
    wanted_category = _normalize_text(category) if category else None
    wanted_listing = _normalize_listing_type(listing_type) if listing_type else None
    wanted_band = price_band(unit_price)[0] if unit_price is not None else None

    groups: dict[tuple[str, str, str, str], dict[str, Any]] = {}
    recognized_lines = 0
    lines_with_fee = 0
    lines_without_fee = 0
    lines_without_category = 0
    excluded_status_lines = 0
    periods: list[str] = []

    for fact in facts:
        payload = _payload(fact)
        status_kind = _classify_status(payload.get("order_status"))
        if status_kind in ("cancelled", "returned"):
            excluded_status_lines += 1
            continue
        recognized_lines += 1
        order_date = str(payload.get("order_date") or fact.get("fact_date") or "").strip()
        if order_date:
            periods.append(order_date[:10])

        fee = _as_decimal(payload.get("sale_fee"))
        line_amount = _as_decimal(payload.get("line_amount"))
        quantity = _as_decimal(payload.get("quantity"))
        currency = str(payload.get("currency_code") or "BRL").strip().upper() or "BRL"
        category_name = str(payload.get("category_name") or "").strip() or None
        if category_name is None:
            lines_without_category += 1
        if fee is None or line_amount is None or quantity is None or quantity <= ZERO or line_amount <= ZERO:
            lines_without_fee += 1
            continue
        if wanted_currency and currency != wanted_currency:
            continue

        group_category = category_name or "unassigned"
        group_listing = _normalize_listing_type(payload.get("listing_type"))
        if wanted_category and wanted_category not in _normalize_text(group_category):
            continue
        if wanted_listing and group_listing != wanted_listing:
            continue

        unit_price_value = line_amount / quantity
        band_id, band_label, band_min, band_max = price_band(unit_price_value)
        if wanted_band and band_id != wanted_band:
            continue

        lines_with_fee += 1
        key = (currency, group_category, group_listing, band_id)
        group = groups.setdefault(
            key,
            {
                "currency_code": currency,
                "category_name": group_category,
                "listing_type": group_listing,
                "price_band": band_id,
                "price_band_label": band_label,
                "price_band_min": _money(band_min),
                "price_band_max": _money(band_max),
                "lines": 0,
                "quantity": ZERO,
                "line_amount_total": ZERO,
                "sale_fee_total": ZERO,
                "min_unit_price": None,
                "max_unit_price": None,
                "first_date": None,
                "last_date": None,
            },
        )
        fee_magnitude = abs(fee)
        group["lines"] += 1
        group["quantity"] += quantity
        group["line_amount_total"] += line_amount
        group["sale_fee_total"] += fee_magnitude
        group["min_unit_price"] = unit_price_value if group["min_unit_price"] is None else min(group["min_unit_price"], unit_price_value)
        group["max_unit_price"] = unit_price_value if group["max_unit_price"] is None else max(group["max_unit_price"], unit_price_value)
        if order_date:
            group["first_date"] = order_date if group["first_date"] is None else min(group["first_date"], order_date)
            group["last_date"] = order_date if group["last_date"] is None else max(group["last_date"], order_date)

    items: list[dict[str, Any]] = []
    for group in sorted(groups.values(), key=lambda g: (g["currency_code"], g["category_name"].lower(), g["listing_type"], g["price_band"])):
        line_total = group["line_amount_total"]
        quantity_total = group["quantity"]
        items.append(
            {
                "currency_code": group["currency_code"],
                "category_name": group["category_name"],
                "listing_type": group["listing_type"],
                "price_band": group["price_band"],
                "price_band_label": group["price_band_label"],
                "price_band_min": group["price_band_min"],
                "price_band_max": group["price_band_max"],
                "lines": group["lines"],
                "quantity": _money(quantity_total),
                "line_amount_total": _money(line_total),
                "sale_fee_total": _money(group["sale_fee_total"]),
                "effective_fee_percent": _pct(group["sale_fee_total"] / line_total * HUNDRED if line_total > ZERO else None),
                "average_fee_per_unit": _money(group["sale_fee_total"] / quantity_total if quantity_total > ZERO else None),
                "observed_min_unit_price": _money(group["min_unit_price"]),
                "observed_max_unit_price": _money(group["max_unit_price"]),
                "first_date": group["first_date"],
                "last_date": group["last_date"],
                "source": "sale_fee das linhas de pedido publicadas (planilhas importadas)",
                "status": "estimated" if group["category_name"] != "unassigned" else "partial",
            }
        )

    status = "unavailable" if lines_with_fee == 0 else "partial" if lines_without_fee or lines_without_category else "estimated"
    return {
        "status": status,
        "value_origin": "imported_order_items",
        "calculated_at": datetime.now(UTC).isoformat(),
        "period": {
            "from": min(periods) if periods else None,
            "to": max(periods) if periods else None,
        },
        "filters": {
            "currency_code": wanted_currency,
            "category": category,
            "listing_type": listing_type,
            "unit_price": _money(unit_price),
            "price_band": wanted_band,
        },
        "coverage": {
            "recognized_lines": recognized_lines,
            "lines_with_sale_fee": lines_with_fee,
            "lines_without_sale_fee": lines_without_fee,
            "lines_without_category": lines_without_category,
            "excluded_cancelled_or_returned_lines": excluded_status_lines,
            "groups": len(items),
        },
        "warnings": [
            "Taxa efetiva observada nas planilhas importadas (sale_fee ÷ valor da linha); não é a tabela oficial do Mercado Livre.",
            "A tarifa exata por categoria muda por tipo de anúncio, faixa de preço e logística; confira no simulador da sua conta antes de precificar.",
            "Abaixo de R$ 79, a cobrança depende da logística (custo dos Envios ou custo fixo por unidade); a taxa efetiva mistura os dois quando a planilha não separa.",
        ],
        "items": items,
    }
