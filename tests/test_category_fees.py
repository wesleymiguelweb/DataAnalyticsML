"""Taxa efetiva por categoria a partir das planilhas publicadas.

Fixa: razão de somas por moeda/categoria/tipo/faixa; canceladas fora;
sem sale_fee ou sem categoria conta na cobertura (nunca vira zero nem
grupo com taxa inventada); filtro por preço unitário escolhe a faixa.
"""

from __future__ import annotations

import json
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.analytics.category_fees import derive_category_fees, price_band
from backend.app.main import app


def fact(**payload: object) -> dict:
    base = {
        "order_id": "1",
        "order_date": "2026-11-05",
        "quantity": "1",
        "line_amount": "100.00",
        "currency_code": "BRL",
        "order_status": "paid",
        "category_name": "Ferramentas",
        "listing_type": "classic",
    }
    base.update(payload)
    return {"payload": json.dumps(base), "fact_date": "2026-11-05", "source_row": 2}


def test_effective_fee_is_ratio_of_sums_by_category_band() -> None:
    facts = [
        fact(sale_fee="12.00", line_amount="100.00"),
        fact(order_id="2", sale_fee="18.00", line_amount="100.00", listing_type="premium"),
        fact(order_id="3", sale_fee="2.52", line_amount="21.00", category_name="Casa"),
        fact(order_id="4", sale_fee="99.00", line_amount="100.00", order_status="cancelled"),
        fact(order_id="5", sale_fee=None, line_amount="50.00"),
    ]

    result = derive_category_fees(facts)

    assert result["status"] == "partial"
    assert result["coverage"]["excluded_cancelled_or_returned_lines"] == 1
    assert result["coverage"]["lines_without_sale_fee"] == 1
    items = {(i["category_name"], i["listing_type"], i["price_band"]): i for i in result["items"]}
    assert items[("Ferramentas", "classic", "79_to_149_99")]["effective_fee_percent"] == "12.00"
    assert items[("Ferramentas", "premium", "79_to_149_99")]["effective_fee_percent"] == "18.00"
    casa = items[("Casa", "classic", "19_to_48_99")]
    assert casa["effective_fee_percent"] == "12.00"
    assert casa["average_fee_per_unit"] == "2.52"


def test_unit_price_filter_selects_band() -> None:
    facts = [fact(sale_fee="2.52", line_amount="21.00")]

    result = derive_category_fees(facts, unit_price=Decimal("21.00"), listing_type="classic")

    assert len(result["items"]) == 1
    assert result["items"][0]["price_band"] == "19_to_48_99"
    assert price_band(Decimal("8"))[0] == "up_to_12_50"
    assert price_band(Decimal("79"))[0] == "79_to_149_99"


def test_mixed_currencies_are_never_summed() -> None:
    facts = [
        fact(sale_fee="12.00", currency_code="BRL"),
        fact(order_id="2", sale_fee="20.00", currency_code="ARS"),
    ]

    result = derive_category_fees(facts)

    assert {item["currency_code"] for item in result["items"]} == {"ARS", "BRL"}
    assert all(item["effective_fee_percent"] == "12.00" or item["effective_fee_percent"] == "20.00" for item in result["items"])


def test_category_fees_api_paginates(monkeypatch) -> None:  # noqa: ANN001
    from types import SimpleNamespace

    store = SimpleNamespace(
        list_workspaces=lambda: [{"workspace_id": "ws_principal"}],
        list_order_facts_for_analysis=lambda *a, **k: [
            fact(sale_fee="12.00"),
            fact(order_id="2", sale_fee="18.00", listing_type="premium"),
        ]
    )
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    client = TestClient(app)

    response = client.get("/api/v1/company/pricing/category-fees?page=1&page_size=1")
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 2
    assert body["total_pages"] == 2
    assert body["has_more"] is True
    assert len(body["items"]) == 1

    filtered = client.get("/api/v1/company/pricing/category-fees?category=Ferramentas&listing_type=premium&unit_price=100.00")
    assert filtered.status_code == 200
    assert filtered.json()["items"][0]["effective_fee_percent"] == "18.00"
