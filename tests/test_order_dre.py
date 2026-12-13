"""Testes do DRE gerencial por pedido e por SKU sobre fatos importados."""

import json

from fastapi.testclient import TestClient

from backend.app.analytics.order_dre import build_order_dre
from backend.app.core.local_db import LocalStore
from backend.app.main import app


def _fact(
    order_id: str,
    order_date: str,
    sku: str | None,
    quantity: int,
    line_amount: str,
    status: str | None,
    *,
    sale_fee: str | None = None,
    shipping_cost: str | None = None,
    tax_amount: str | None = None,
    discount_amount: str | None = None,
    refund_amount: str | None = None,
    cogs: str | None = None,
    mapped: list[str] | None = None,
    currency: str = "BRL",
) -> dict:
    return {
        "grain": "order_item",
        "entity_id": order_id,
        "fact_date": order_date,
        "source_row": 2,
        "payload": {
            "order_id": order_id,
            "order_date": order_date,
            "sku": sku,
            "quantity": str(quantity),
            "line_amount": line_amount,
            "order_status": status,
            "sale_fee": sale_fee,
            "shipping_cost": shipping_cost,
            "tax_amount": tax_amount,
            "discount_amount": discount_amount,
            "refund_amount": refund_amount,
            "cogs": cogs,
            "mapped_fields": sorted(mapped or []),
            "currency_code": currency,
        },
    }


def _manual(sku: str, value: str, valid_from: str = "2026-11-01") -> dict:
    return {
        "entry_id": f"entry-{sku}",
        "workspace_id": "ws_principal",
        "profile_id": "loja_oficial",
        "entity_type": "sku",
        "entity_id": sku,
        "field_code": "sku_unit_cost",
        "status": "approved",
        "valid_from": valid_from,
        "payload": {
            "entry_id": f"entry-{sku}",
            "field_code": "sku_unit_cost",
            "entity_id": sku,
            "value": value,
            "currency_code": "BRL",
            "valid_from": valid_from,
        },
        "created_at": "2026-11-24T10:00:00+00:00",
    }


def test_order_dre_without_facts_is_unavailable() -> None:
    result = build_order_dre([], [], workspace_id="ws_principal", profile_id="loja_oficial")
    assert result["status"] == "unavailable"
    assert result["metrics"]["net_revenue"] is None


def test_order_dre_without_facts_has_no_zero_totals() -> None:
    # Soma de conjunto vazio não é R$ 0,00: sem venda nenhuma, todo agregado é ausente. Antes, o faturamento bruto
    # saía "0.00" e a tela mostrava "Faturamento Bruto R$ 0,00" (e "pós Ads" = −gasto) sem nenhuma venda importada.
    result = build_order_dre([], [], workspace_id="ws_principal", profile_id="loja_oficial")
    for field in (
        "gross_revenue", "net_revenue", "discounts", "sale_fee", "shipping_cost", "tax_amount",
        "refund_amount", "cogs", "contribution_before_ads", "contribution_margin_before_ads", "average_order_value",
    ):
        assert result["metrics"][field] is None, field


def test_order_dre_with_only_cancelled_lines_keeps_the_real_zero_gross() -> None:
    # Houve venda no período, só que toda cancelada: o reconhecido é zero de verdade, diferente de "sem dado".
    result = build_order_dre(
        [_fact("P1", "2026-11-01", "SKU-A", 1, "100", "cancelled", mapped=["sale_fee", "shipping_cost", "tax_amount"])],
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )
    assert result["metrics"]["gross_revenue"] == "0.00"
    assert result["metrics"]["net_revenue"] is None
    assert result["status"] == "unavailable"


def test_order_dre_rejects_mixed_currencies() -> None:
    result = build_order_dre(
        [
            _fact("P1", "2026-11-01", "SKU-A", 1, "100", "paid", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount", "cogs"]),
            _fact("P2", "2026-11-02", "SKU-A", 1, "100", "paid", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount", "cogs"], currency="USD"),
        ],
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )
    assert result["mixed_currency"] is True
    assert result["status"] == "unavailable"


def test_order_dre_computes_contribution_with_financial_components_and_costs() -> None:
    result = build_order_dre(
        [
            _fact("P1", "2026-11-01", "SKU-A", 2, "200", "paid", sale_fee="20", shipping_cost="10", tax_amount="5", discount_amount="0", cogs="40", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount", "cogs"]),
            _fact("P1", "2026-11-01", "SKU-B", 1, "50", "paid", sale_fee="7.5", shipping_cost="5", tax_amount="2.5", discount_amount="0", cogs="20", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount", "cogs"]),
            _fact("P2", "2026-11-02", "SKU-A", 1, "100", "cancelled", sale_fee="20", shipping_cost="10", tax_amount="5", discount_amount="0", cogs="40", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount", "cogs"]),
        ],
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    assert result["status"] == "complete_actual"
    assert result["metrics"]["net_revenue"] == "250.00"
    assert result["metrics"]["gross_revenue"] == "250.00"
    assert result["metrics"]["cogs"] == "100.00"
    assert result["metrics"]["contribution_before_ads"] == "100.00"
    assert result["metrics"]["contribution_margin_before_ads"] == "40.00"
    assert result["metrics"]["contribution_after_ads"] is None
    assert result["metrics"]["attributed_ads_spend"] is None

    cancelled = [order for order in result["orders"] if order["order_id"] == "P2"]
    assert cancelled[0]["net_revenue"] == "0.00"
    assert cancelled[0]["excluded_cancelled_revenue"] == "100.00"


def test_order_dre_keeps_missing_components_unavailable() -> None:
    result = build_order_dre(
        [
            _fact("P1", "2026-11-01", "SKU-A", 1, "100", "paid", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount"]),
        ],
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )
    assert result["status"] == "unavailable"
    assert "cogs" in result["unavailable_components"]
    assert result["metrics"]["contribution_before_ads"] is None


def test_order_dre_with_revenue_but_no_cogs_is_partial_not_unavailable() -> None:
    # Como no relatório de Vendas: receita, tarifa e frete presentes; custo do produto ausente.
    mapped = ["sale_fee", "shipping_cost", "discount_amount", "refund_amount"]
    result = build_order_dre(
        [_fact(
            "P1", "2026-11-01", "SKU-A", 1, "100", "paid",
            sale_fee="10", shipping_cost="5", discount_amount="0", refund_amount="0", mapped=mapped,
        )],
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )
    assert result["metrics"]["net_revenue"] == "100.00"
    assert result["status"] == "partial_actual"
    assert "cogs" in result["unavailable_components"]
    assert result["metrics"]["contribution_before_ads"] is None


def test_order_dre_resolves_manual_cost_for_sku() -> None:
    result = build_order_dre(
        [
            _fact("P1", "2026-11-01", "SKU-A", 2, "200", "paid", sale_fee="20", shipping_cost="10", tax_amount="5", discount_amount="0", mapped=["sale_fee", "shipping_cost", "tax_amount", "discount_amount"]),
        ],
        [_manual("SKU-A", "40")],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )
    assert result["status"] == "complete_actual"
    assert result["metrics"]["cogs"] == "80.00"
    assert result["metrics"]["contribution_before_ads"] is not None


SOURCE = (
    "order_id;order_date;sku;quantity;unit_price;order_item_id;status;tarifa;frete;imposto;desconto\n"
    "P1;01/11/2026;SKU-A;2;100,00;I1;paid;20,00;10,00;5,00;0,00\n"
    "P1;01/11/2026;SKU-B;1;50,00;I2;paid;7,50;5,00;2,50;0,00\n"
    "P2;02/11/2026;SKU-A;1;100,00;I3;cancelled;20,00;10,00;5,00;0,00\n"
).encode()
MAPPING = {
    "order_id": "order_id",
    "order_date": "order_date",
    "sku": "sku",
    "quantity": "quantity",
    "unit_price": "unit_price",
    "order_status": "status",
    "sale_fee": "tarifa",
    "shipping_cost": "frete",
    "tax_amount": "imposto",
    "discount_amount": "desconto",
}


def _client(monkeypatch, tmp_path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "order_dre.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def _commit(client: TestClient) -> dict:
    response = client.post(
        "/api/v1/datasets/commit",
        data={
            "dataset_type": "order_items",
            "mapping_json": json.dumps(MAPPING),
            "number_format": "pt-BR",
            "currency_code": "BRL",
            "workspace_id": "ws_principal",
        },
        files={"file": ("orders.csv", SOURCE, "text/csv")},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_published_orders_feed_order_dre_endpoint(monkeypatch, tmp_path) -> None:
    client = _client(monkeypatch, tmp_path)
    _commit(client)

    created = client.post(
        "/api/v1/planning/manual-entries",
        json={
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "entity_type": "sku",
            "entity_id": "SKU-A",
            "field_code": "sku_unit_cost",
            "value": "40",
            "currency_code": "BRL",
            "valid_from": "2026-11-01",
            "justification": "Custo homologado para homologacao.",
            "entry_kind": "supplement",
        },
    )
    assert created.status_code == 201, created.text
    entry_id = created.json()["entry_id"]
    approved = client.post(f"/api/v1/planning/manual-entries/{entry_id}/approve")
    assert approved.status_code == 200, approved.text
    created_b = client.post(
        "/api/v1/planning/manual-entries",
        json={
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "entity_type": "sku",
            "entity_id": "SKU-B",
            "field_code": "sku_unit_cost",
            "value": "20",
            "currency_code": "BRL",
            "valid_from": "2026-11-01",
            "justification": "Custo homologado para homologacao.",
            "entry_kind": "supplement",
        },
    )
    assert created_b.status_code == 201, created_b.text
    approved_b = client.post(f"/api/v1/planning/manual-entries/{created_b.json()['entry_id']}/approve")
    assert approved_b.status_code == 200, approved_b.text

    response = client.get(
        "/api/v1/analytics/order-dre",
        params={"workspace_id": "ws_principal", "profile_id": "loja_oficial"},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    print(json.dumps(result, indent=2, default=str))
    assert result["status"] == "complete_actual"
    assert result["metrics"]["net_revenue"] == "250.00"
    assert result["metrics"]["cogs"] == "100.00"
    assert result["metrics"]["contribution_before_ads"] == "100.00"
    assert result["metrics"]["contribution_margin_before_ads"] == "40.00"
    assert len(result["orders"]) == 2


def test_order_dre_endpoint_is_scoped_to_workspace(monkeypatch, tmp_path) -> None:
    client = _client(monkeypatch, tmp_path)
    _commit(client)
    store = app.state.local_store
    store.create_workspace("ws_outro", "Outro workspace", "local")
    response = client.get(
        "/api/v1/analytics/order-dre",
        params={"workspace_id": "ws_outro", "profile_id": "loja_oficial"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "unavailable"


def test_trim_for_screen_keeps_top_rows_and_reports_totals() -> None:
    from backend.app.analytics.order_dre import trim_for_screen

    result = {
        "metrics": {"net_revenue": "999.00"},
        "orders": [{"key": f"o{i}", "order_date": f"2026-11-{(i % 28) + 1:02d}"} for i in range(40)],
        "skus": [{"key": f"s{i}", "net_revenue": str(i * 10)} for i in range(25)] + [{"key": "sem-receita", "net_revenue": None}],
    }
    out = trim_for_screen(result, orders_limit=10, skus_limit=5)
    assert (out["orders_total"], len(out["orders"])) == (40, 10)
    assert (out["skus_total"], len(out["skus"])) == (26, 5)
    assert [row["key"] for row in out["skus"]] == ["s24", "s23", "s22", "s21", "s20"]  # maior receita primeiro
    dates = [row["order_date"] for row in out["orders"]]
    assert dates == sorted(dates, reverse=True)                                        # pedidos mais recentes primeiro
    assert out["metrics"] == {"net_revenue": "999.00"}                                 # totais intactos


def test_trim_for_screen_handles_empty_result() -> None:
    from backend.app.analytics.order_dre import trim_for_screen

    out = trim_for_screen({}, orders_limit=10, skus_limit=5)
    assert (out["orders"], out["skus"], out["orders_total"], out["skus_total"]) == ([], [], 0, 0)
