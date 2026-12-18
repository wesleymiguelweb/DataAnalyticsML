"""Testes do funil de conversao e da arvore campanha -> grupo -> anuncio."""

from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.analytics.ads_metrics_service import AdsMetricsService
from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.conversion_funnel import build_campaign_tree, build_conversion_funnel
from backend.app.analytics.period_dre import build_period_dre
from backend.app.analytics.sales_completeness import Evidence
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.main import app

client = TestClient(app)


def _seed(store: LocalStore) -> None:
    service = AdsMetricsService(store=store)
    service.build_daily(
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-ads",
        metric_grain="ad",
        entity_id="MLB1",
        fact_date=date(2026, 11, 1),
        impressions=10_000,
        clicks=200,
        spend=Decimal("100.00"),
        total_attributed_revenue=Decimal("400.00"),
        currency="BRL",
        total_attributed_units=1,
        ad_id="MLB1",
        campaign_id="C1",
        ad_group_id="G1",
    )
    store.publish_import_batch(
        batch_id="batch-orders",
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-orders",
        dataset_type="order_items",
        file_hash="hash-orders",
        rows_total=1,
        rows_valid=1,
        rows_quarantined=0,
        committed_at="2026-11-02T00:00:00+00:00",
        manifest={"file_name": "vendas.csv"},
        facts=[
            {
                "fact_id": "fact-1",
                "grain": "order_item",
                "entity_id": "PED1",
                "fact_date": "2026-11-01",
                "source_row": 2,
                "payload": {
                    "order_id": "PED1",
                    "order_date": "2026-11-01",
                    "order_status": "paid",
                    "listing_id": "MLB1",
                    "quantity": "1",
                    "line_amount": "500.00",
                    "sale_fee": "80.00",
                    "shipping_cost": "20.00",
                    "tax_amount": "30.00",
                    "cogs": "100.00",
                    "currency": "BRL",
                    "mapped_fields": [
                        "line_amount",
                        "sale_fee",
                        "shipping_cost",
                        "tax_amount",
                        "cogs",
                    ],
                },
            }
        ],
        quarantine=[],
        audit={
            "audit_id": "audit-1",
            "principal": "local",
            "action": "import.commit",
            "entity_type": "import_batch",
            "entity_id": "batch-orders",
            "after": {"dataset_type": "order_items", "rows_valid": 1},
            "reason": "publicacao_local",
        },
    )


def test_funnel_reports_paid_and_published_stages(tmp_path):
    store = LocalStore(tmp_path / "funnel.db")
    store.initialize()
    _seed(store)
    ad_facts = store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial")
    order_facts = store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial")

    report = build_conversion_funnel(
        ad_facts, order_facts, workspace_id="ws_principal", profile_id="loja_oficial"
    )

    assert report["status"] == "partial_actual"
    assert report["paid"]["impressions"] == 10_000
    assert report["paid"]["clicks"] == 200
    assert report["paid"]["ctr_percent"] == "2.00"
    assert report["paid"]["acos_percent"] == "25.00"
    assert report["published"]["recognized_orders"] == 1
    assert report["published"]["net_revenue"] == "500.00"
    assert report["paid"]["attributed_units"] == 1
    # Fatos nativos não declaram contagem de vendas: CVR fica indisponível.
    assert report["paid"]["attributed_orders"] is None
    assert report["paid"]["conversion_percent"] is None
    assert report["reconciliation"]["consistent"] is None

    stages = {stage["key"]: stage for stage in report["stages"]}
    assert stages["clicks"]["conversion_from_previous_percent"] == "2.00"
    assert stages["clicks"]["drop_off_percent"] == "98.00"
    assert stages["attributed_revenue"]["conversion_from_previous_percent"] is None
    assert stages["attributed_revenue"]["value"] == "400.00"


def test_funnel_marks_unavailable_instead_of_zero():
    report = build_conversion_funnel(
        [], [], workspace_id="ws_principal", profile_id="loja_oficial"
    )

    assert report["status"] == "unavailable"
    assert report["paid"]["impressions"] is None
    assert report["paid"]["spend"] is None
    assert report["published"]["net_revenue"] is None
    assert all(stage["available"] is False for stage in report["stages"])
    assert "ads_spend" in report["unavailable_components"]
    assert "visit_sessions" in report["unavailable_components"]


def test_campaign_tree_groups_campaign_group_and_ad(tmp_path):
    store = LocalStore(tmp_path / "tree.db")
    store.initialize()
    _seed(store)
    ad_facts = store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial")
    order_facts = store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial")

    tree = build_campaign_tree(
        ad_facts, order_facts, workspace_id="ws_principal", profile_id="loja_oficial"
    )

    assert tree["campaign_count"] == 1
    campaign = tree["campaigns"][0]
    assert campaign["campaign_id"] == "C1"
    assert campaign["ad_group_count"] == 1
    group = campaign["ad_groups"][0]
    assert group["ad_group_id"] == "G1"
    ad = group["ads"][0]
    assert ad["ad_id"] == "MLB1"
    assert ad["status"] == "profitable"
    assert ad["contribution_after_ads"] == "170.00"
    assert ad["decision"]["action"] == "increase"
    assert campaign["totals"]["spend"] == "100.00"


def test_campaign_tree_flags_indeterminate_without_listing_match(tmp_path):
    store = LocalStore(tmp_path / "indeterminate.db")
    store.initialize()
    service = AdsMetricsService(store=store)
    service.build_daily(
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        data_source_id="src-ads",
        metric_grain="ad",
        entity_id="MLB9",
        fact_date=date(2026, 11, 1),
        impressions=1_000,
        clicks=10,
        spend=Decimal("10.00"),
        total_attributed_revenue=Decimal("50.00"),
        currency="BRL",
        ad_id="MLB9",
        campaign_id="C2",
    )

    tree = build_campaign_tree(
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    ad = tree["campaigns"][0]["ad_groups"][0]["ads"][0]
    assert ad["status"] == "indeterminate"
    assert ad["decision"]["action"] == "indeterminate"
    assert ad["contribution_after_ads"] is None
    assert ad["break_even_acos_percent"] is None


def test_routes_expose_funnel_and_tree(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "routes.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    funnel = client.get("/api/v1/analytics/conversion-funnel")
    assert funnel.status_code == 200
    body = funnel.json()
    assert body["paid"]["clicks"] == 200
    assert len(body["stages"]) == 6

    tree = client.get("/api/v1/analytics/campaign-tree")
    assert tree.status_code == 200
    assert tree.json()["campaigns"][0]["campaign_id"] == "C1"


def test_date_filter_narrows_facts(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "dates.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    filtered = client.get(
        "/api/v1/analytics/conversion-funnel?date_from=2026-12-01&date_to=2026-12-31"
    )
    assert filtered.status_code == 200
    assert filtered.json()["paid"]["impressions"] is None


def test_cockpit_uses_approved_manual_revenue_for_tacos(tmp_path):
    store = LocalStore(tmp_path / "cockpit.db")
    store.initialize()
    _seed(store)
    store.insert_record(
        "manual_entries",
        {
            "entry_id": "entry-1",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "entity_type": "profile",
            "entity_id": "loja_oficial",
            "field_code": "total_profile_sales",
            "status": "approved",
            "valid_from": "2026-11-01",
            "created_at": "2026-11-03T00:00:00+00:00",
        },
        {
            "entry_id": "entry-1",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "entity_type": "profile",
            "entity_id": "loja_oficial",
            "field_code": "total_profile_sales",
            "value": "1000.00",
            "currency_code": "BRL",
            "period_start": "2026-11-01",
            "status": "approved",
            "justification": "Receita total informada pelo vendedor",
        },
    )

    report = build_cockpit(
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial"),
        store.list_records("manual_entries", "workspace_id = ?", ("ws_principal",)),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    assert report["status"] == "partial_actual"
    assert len(report["series"]) == 1
    row = report["series"][0]
    assert row["account_revenue"] == "1000.00"
    assert row["account_revenue_origin"] == "manual_approved"
    assert row["tacos_percent"] == "10.00"
    assert row["organic_revenue"] == "600.00"
    assert report["kpis"]["organic_share_percent"] == "60.00"
    assert report["funnel"]["paid"]["clicks"] == 200
    assert report["campaign_tree"]["campaigns"][0]["campaign_id"] == "C1"


def test_cockpit_without_account_revenue_marks_tacos_unavailable(tmp_path):
    store = LocalStore(tmp_path / "cockpit-no-manual.db")
    store.initialize()
    _seed(store)

    report = build_cockpit(
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial"),
        [],
        workspace_id="ws_principal",
        profile_id="loja_oficial",
    )

    assert report["kpis"]["tacos_percent"] is None
    assert report["kpis"]["organic_revenue"] is None
    assert "tacos" in report["unavailable_components"]


def test_cockpit_revenue_split_health_and_profit(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "cockpit-extras.db")
    store.initialize()
    _seed(store)
    store.insert_record(
        "manual_entries",
        {
            "entry_id": "entry-extra",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "entity_type": "profile",
            "entity_id": "loja_oficial",
            "field_code": "total_profile_sales",
            "status": "approved",
            "valid_from": "2026-11-01",
            "created_at": "2026-11-03T00:00:00+00:00",
        },
        {
            "entry_id": "entry-extra",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
            "entity_type": "profile",
            "entity_id": "loja_oficial",
            "field_code": "total_profile_sales",
            "value": "1000.00",
            "currency_code": "BRL",
            "period_start": "2026-11-01",
            "valid_from": "2026-11-01",
            "status": "approved",
            "justification": "Receita total informada",
        },
    )
    profit = build_period_dre(
        store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial"),
        [],
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        CompanyProfile(
            tax_regime="simples_nacional",
            effective_tax_rate_percent=Decimal("6"),
            monthly_fixed_cost=Decimal("100"),
        ),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        # A venda de 01/11 representa o mês inteiro neste cenário; sem cobertura declarada, o lucro do mês
        # ficaria indisponível (vendas de 1 dia − custo fixo do mês não é lucro).
        sales_evidence=Evidence(spans=((date(2026, 11, 1), date(2026, 11, 30)),), reference=None),
    )
    report = build_cockpit(
        store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial"),
        store.list_order_facts_for_analysis("ws_principal", profile_id="loja_oficial"),
        store.list_records("manual_entries", "workspace_id = ?", ("ws_principal",)),
        workspace_id="ws_principal",
        profile_id="loja_oficial",
        profit_report=profit,
    )

    split = report["revenue_split"]
    assert split["status"] == "complete_actual"
    assert split["paid_share_percent"] == "40.00"
    assert split["organic_share_percent"] == "60.00"
    assert split["basis"] == "manual_approved"

    health = report["health"]
    assert len(health["dimensions"]) == 4
    assert [item["key"] for item in health["dimensions"]] == [
        "revenue_trend", "sales_rhythm", "available_stock", "stock_turnover"
    ]
    assert all(item["status"] == "unavailable" for item in health["dimensions"][2:])

    assert report["profit"]["status"] == "partial_actual"
    assert report["profit"]["last"] == "70.00"
    assert report["profit"]["series"][0]["label"] == "11/26"


def test_tree_exposes_conversion_and_ads_dependency():
    ad_facts = [
        {
            "payload": {
                "date": "2026-11-01",
                "ad_id": "MLB1",
                "campaign_id": "C1",
                "ad_group_id": "G1",
                "impressions": 1000,
                "clicks": 20,
                "attributed_orders": 4,
                "attributed_revenue": "400.00",
                "spend": "100.00",
                "currency": "BRL",
            }
        }
    ]
    order_facts = [
        {
            "payload": {
                "order_id": "PED1",
                "order_date": "2026-11-01",
                "order_status": "paid",
                "listing_id": "MLB1",
                "quantity": "1",
                "line_amount": "500.00",
                "sale_fee": "0.00",
                "shipping_cost": "0.00",
                "tax_amount": "0.00",
                "cogs": "0.00",
                "currency": "BRL",
                "mapped_fields": ["line_amount", "sale_fee", "shipping_cost", "tax_amount", "cogs"],
            }
        }
    ]
    tree = build_campaign_tree(
        ad_facts, order_facts,
        workspace_id="ws_principal", profile_id="loja_oficial",
        ads_source="imported_product_ads",
    )
    ad = tree["campaigns"][0]["ad_groups"][0]["ads"][0]
    assert ad["conversion_percent"] == "20.00"
    assert ad["ads_dependency_percent"] == "80.00"
    assert ad["recognized_revenue"] == "500.00"


def test_cockpit_route(monkeypatch, tmp_path):
    store = LocalStore(tmp_path / "cockpit-route.db")
    store.initialize()
    _seed(store)
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)

    response = client.get("/api/v1/analytics/cockpit?granularity=month")
    assert response.status_code == 200
    body = response.json()
    assert body["granularity"] == "month"
    assert body["series"][0]["label"] == "M11/2026"
    assert body["kpis"]["spend"] == "100.00"
    assert "revenue_split" in body and "health" in body and "profit" in body


# --------------------------------------------------------------- rateio direta/indireta sem perda

def _ads_fact(payload: dict, *, grain: str = "ad", entity: str = "MLB1") -> dict:
    return {
        "fact_id": f"f-{entity}-{payload.get('date', 'x')}-{payload.get('attributed_revenue')}",
        "metric_grain": grain,
        "entity_id": entity,
        "fact_date": payload.get("date", "2026-11-01"),
        "payload": payload,
    }


def test_revenue_without_a_split_stays_visible_instead_of_disappearing():
    """O total é preservado; a parcela que a origem não rateou aparece em vez de sumir sem explicação."""
    ad_facts = [
        _ads_fact({"date": "2026-11-01", "campaign_id": "C1", "ad_id": "MLB1",
                   "impressions": "1000", "clicks": "10", "spend": "10.00",
                   "attributed_revenue": "100.00", "attributed_orders": "1",
                   "direct_attributed_revenue": "60.00", "indirect_attributed_revenue": "40.00",
                   "currency": "BRL"}),
        # Linha com receita e sem divisão: a origem não separou (ou o gap passou de R$ 1,00).
        _ads_fact({"date": "2026-11-02", "campaign_id": "C1", "ad_id": "MLB2",
                   "impressions": "1000", "clicks": "10", "spend": "10.00",
                   "attributed_revenue": "50.00", "attributed_orders": "1",
                   "currency": "BRL"}, entity="MLB2"),
    ]
    funnel = build_conversion_funnel(ad_facts, [], workspace_id="ws_principal", profile_id="loja_oficial")
    paid = funnel["paid"]
    assert paid["attributed_revenue"] == "150.00"
    # A divisão continua indisponível como número: publicar 60/40 como "a" divisão esconderia os 50.
    assert paid["direct_attributed_revenue"] is None
    assert paid["indirect_attributed_revenue"] is None
    assert paid["unallocated_attributed_revenue"] == "50.00"
    assert paid["revenue_split_status"] == "partial"


def test_a_complete_split_says_complete_and_has_nothing_unallocated():
    ad_facts = [
        _ads_fact({"date": "2026-11-01", "campaign_id": "C1", "ad_id": "MLB1",
                   "impressions": "1000", "clicks": "10", "spend": "10.00",
                   "attributed_revenue": "100.00", "attributed_orders": "1",
                   "direct_attributed_revenue": "60.00", "indirect_attributed_revenue": "40.00",
                   "currency": "BRL"}),
    ]
    paid = build_conversion_funnel(ad_facts, [], workspace_id="ws_principal", profile_id="loja_oficial")["paid"]
    assert paid["revenue_split_status"] == "complete"
    assert paid["unallocated_attributed_revenue"] == "0.00"
    # Com a divisão completa, direta + indireta = total: nenhum real fica fora do rateio.
    assert (Decimal(paid["direct_attributed_revenue"]) + Decimal(paid["indirect_attributed_revenue"])
            == Decimal(paid["attributed_revenue"]))


def test_the_split_classes_do_not_depend_on_the_paid_stage_being_available():
    """Sem nenhuma linha de Ads não há rateio nem parcela sem rateio — zero seria um número inventado."""
    paid = build_conversion_funnel([], [], workspace_id="ws_principal", profile_id="loja_oficial")["paid"]
    assert paid["revenue_split_status"] == "unavailable"
    assert paid["unallocated_attributed_revenue"] is None


def test_a_rounding_gap_inside_a_split_row_still_closes_the_account():
    """direta + indireta + sem rateio = total, inclusive quando a origem arredonda a linha."""
    ad_facts = [
        _ads_fact({"date": "2026-11-01", "campaign_id": "C1", "ad_id": "MLB1",
                   "impressions": "1000", "clicks": "10", "spend": "10.00",
                   "attributed_revenue": "50.00", "attributed_orders": "1",
                   "direct_attributed_revenue": "14.00", "indirect_attributed_revenue": "35.00",
                   "currency": "BRL"}),
    ]
    paid = build_conversion_funnel(ad_facts, [], workspace_id="ws_principal", profile_id="loja_oficial")["paid"]
    assert paid["revenue_split_status"] == "partial"
    assert paid["unallocated_attributed_revenue"] == "1.00"
    assert (Decimal(paid["direct_attributed_revenue"]) + Decimal(paid["indirect_attributed_revenue"])
            + Decimal(paid["unallocated_attributed_revenue"]) == Decimal(paid["attributed_revenue"]))


# --------------------------------------------------------------- data_as_of é o último dia coberto

def test_cockpit_data_as_of_is_the_last_covered_day_not_the_end_of_the_bucket(tmp_path):
    """Um relatório de 01–11/12 não declara 31/12 como observado."""
    ad_facts = [
        _ads_fact({"period_start": "2026-12-01", "period_end": "2026-12-11", "campaign_id": "C1",
                   "ad_id": "MLB1", "impressions": "1000", "clicks": "10", "spend": "10.00",
                   "attributed_revenue": "100.00", "attributed_orders": "1", "currency": "BRL"}),
    ]
    cockpit = build_cockpit(ad_facts, [], [], workspace_id="ws_principal", profile_id="loja_oficial",
                            granularity="month")
    assert cockpit["data_as_of"] == "2026-12-11"


# --------------------------------------------------------------- pedido misto: receita item a item

def _order_line(order_id: str, status: str, amount: str, *, day: str, row: int) -> dict:
    return {"fact_id": f"{order_id}-{row}", "source_row": row, "fact_date": day, "payload": {
        "order_id": order_id, "order_date": day, "order_status": status, "line_amount": amount,
        "quantity": "1", "currency": "BRL",
    }}


MIXED_ORDERS = [
    _order_line("P1", "Entregue", "100.00", day="2026-11-02", row=2),
    _order_line("P2", "Entregue", "40.00", day="2026-11-03", row=3),    # pedido misto: item entregue...
    _order_line("P2", "Devolvida", "60.00", day="2026-11-03", row=4),   # ...e item devolvido
    _order_line("P3", "Cancelada", "30.00", day="2026-11-04", row=5),
    _order_line("P4", "Cancelada", "20.00", day="2026-11-05", row=6),   # cancelado antes do reconhecido:
    _order_line("P4", "Entregue", "10.00", day="2026-11-05", row=7),    # a ordem das linhas não muda o status
]


def test_published_revenue_is_recognized_item_by_item_like_the_order_dre():
    """O item entregue de um pedido com item devolvido é receita; antes o pedido inteiro saía da receita."""
    from backend.app.analytics.order_dre import build_order_dre

    funnel = build_conversion_funnel([], MIXED_ORDERS, workspace_id="ws_principal", profile_id="loja_oficial",
                                     date_from="2026-11-01", date_to="2026-11-30")
    published = funnel["published"]
    # Contagem por pedido, com prioridade fixa: cancelados + devolvidos + reconhecidos = pedidos.
    assert (published["orders"], published["recognized_orders"], published["cancelled_orders"],
            published["returned_orders"]) == (4, 1, 2, 1)
    # Receita item a item: 100 (P1) + 40 (P2 entregue) + 10 (P4 entregue).
    assert published["net_revenue"] == "150.00"
    assert (published["mixed_status_orders"], published["mixed_status_revenue"]) == (2, "50.00")
    assert published["revenue_orders"] == 3 and published["average_order_value"] == "50.00"
    assert any("2 pedido(s)" in w and "R$ 50,00" in w for w in funnel["warnings"])

    dre = build_order_dre(MIXED_ORDERS, [], workspace_id="ws_principal", profile_id="loja_oficial")
    assert dre["metrics"]["net_revenue"] == published["net_revenue"]
    assert dre["metrics"]["average_order_value"] == published["average_order_value"]

    stages = {stage["key"]: stage for stage in funnel["stages"]}
    assert stages["net_revenue"]["value"] == "150.00"

    reversed_funnel = build_conversion_funnel([], list(reversed(MIXED_ORDERS)), workspace_id="ws_principal",
                                              profile_id="loja_oficial")
    assert reversed_funnel["published"] == published


def test_funnel_data_as_of_is_the_last_observed_day_not_the_requested_end():
    funnel = build_conversion_funnel([], MIXED_ORDERS, workspace_id="ws_principal", profile_id="loja_oficial",
                                     date_from="2026-11-01", date_to="2026-11-30")
    assert funnel["period"] == {"from": "2026-11-01", "to": "2026-11-30"}
    assert funnel["data_as_of"] == "2026-11-05"

    ads_only = build_conversion_funnel(
        [_ads_fact({"date": "2026-11-09", "campaign_id": "C1", "ad_id": "MLB1", "impressions": "100",
                    "clicks": "5", "spend": "5.00", "attributed_revenue": "50.00", "currency": "BRL"})],
        MIXED_ORDERS, workspace_id="ws_principal", profile_id="loja_oficial",
    )
    assert ads_only["data_as_of"] == "2026-11-09"

    empty = build_conversion_funnel([], [], workspace_id="ws_principal", profile_id="loja_oficial")
    assert empty["data_as_of"] is None


def test_a_recognized_item_without_value_leaves_revenue_unavailable_not_partial():
    lines = [
        _order_line("P1", "Entregue", "100.00", day="2026-11-02", row=2),
        {**_order_line("P2", "Entregue", "0", day="2026-11-02", row=3),
         "payload": {"order_id": "P2", "order_date": "2026-11-02", "order_status": "Entregue", "currency": "BRL"}},
    ]
    published = build_conversion_funnel([], lines, workspace_id="ws_principal", profile_id="loja_oficial")["published"]
    assert published["net_revenue"] is None and published["average_order_value"] is None
    assert published["recognized_orders"] == 2