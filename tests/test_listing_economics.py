"""Cascata de resultado por anúncio: bruto com e sem Ads, custos da plataforma, contribuição antes e após Ads.

Todos os números abaixo foram conferidos à mão (comentários mostram a conta). O custo do produto é opcional.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

from fastapi.testclient import TestClient

from backend.app.analytics import listing_economics
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.core.masking import MASKED
from backend.app.main import app
from tests.test_listing_costs import PROFILE, WS, save, seed_sales
from tests.test_listing_performance import SAMPLE, commit, store, view, xlsx  # noqa: F401  (store é fixture)


def declare(store: LocalStore, *, tax: str | None = "10", packaging: str | None = None) -> None:
    store.save_company_profile(CompanyProfile(
        tax_regime="simples_nacional" if tax else "not_declared",
        effective_tax_rate_percent=Decimal(tax) if tax else None,
        packaging_cost=Decimal(packaging) if packaging else None,
    ))


def seed_ads(store: LocalStore, rows: list[dict], *, start: str = "2026-11-01", end: str = "2026-11-30",
             source: str = "src-ads-teste") -> None:
    """Relatório de anúncios patrocinados: um fato por anúncio para o período inteiro."""
    for row in rows:
        entity = f"{row['ad_id']}-{start}"
        assert store.insert_ads_metric({
            "id": str(uuid.uuid4()), "workspace_id": WS, "profile_id": PROFILE, "data_source_id": source,
            "metric_grain": "ad", "entity_id": entity, "date": end, "period_start": start, "period_end": end,
            "campaign_id": "C1", "campaign_name": "Campanha", "ad_id": row["ad_id"], "currency": "BRL",
            "spend": row["spend"], "total_attributed_revenue": row.get("revenue", "0"),
            "attributed_orders": 1, "clicks": 10, "impressions": 100,
        })


#: Anúncio 1001 (SKU TAP-1). Vendas: uma por Ads, uma orgânica com R$ 2 de ajuste sem coluna, uma cancelada.
LINES_1001 = [
    {"listing_id": "MLB1001", "sku": "TAP-1", "quantity": "10", "line_amount": "1000", "sale_fee": "150", "shipping_cost": "80",
     "refund_amount": "0", "bonus_amount": "20", "ml_total": "790", "ad_sale": True},        # 1000-150-80+20 = 790
    {"listing_id": "MLB1001", "sku": "TAP-1", "quantity": "6", "line_amount": "600", "sale_fee": "90", "shipping_cost": "48",
     "refund_amount": "0", "bonus_amount": "0", "ml_total": "460", "ad_sale": False},       # 600-90-48 = 462; Total 460 → -2
    {"listing_id": "MLB1001", "sku": "TAP-1", "quantity": "4", "line_amount": "400", "sale_fee": "0", "shipping_cost": "0",
     "refund_amount": "400", "bonus_amount": "0", "ml_total": "0", "ad_sale": False, "status_group": "cancelada"},
]


def economics(store: LocalStore, listing: str = "1001", **kwargs) -> dict:
    found = [i for i in view(store, **kwargs)["items"] if i["listing_id"] == listing]
    assert found, listing
    return found[0]["economics"]


def prepare(store: LocalStore, *, lines: list[dict] | None = None, ads: bool = True, tax: str | None = "10") -> None:
    commit(store, xlsx(SAMPLE))
    declare(store, tax=tax)
    seed_sales(store, LINES_1001 if lines is None else lines)
    if ads:
        seed_ads(store, [{"ad_id": "MLB1001", "spend": "100", "revenue": "800"}])


# ---------------------------------------------------------------------------------------------------------------
# A cascata de um anúncio
# ---------------------------------------------------------------------------------------------------------------

def test_cascade_reaches_after_ads_without_any_product_cost(store: LocalStore) -> None:
    prepare(store)
    e = economics(store)
    # bruto 2000 = 1000 com Ads + 1000 sem; cancelado 400 → vendas reconhecidas 1600 e 16 unidades
    assert (e["gross"], e["gross_ads"], e["gross_organic"], e["cancelled"], e["units"]) == ("2000.00", "1000.00", "1000.00", "400.00", "16.00")
    # custos que a plataforma traz: tarifa 240, frete 128, cancelamentos 400, bônus +20; Total do ML (repasse) 1250
    assert (e["fee"], e["shipping"], e["refunds"], e["bonus"], e["repasse"]) == ("240.00", "128.00", "400.00", "20.00", "1250.00")
    assert e["other_deductions"] == "-2.00"                         # 1250 − (2000 − 400 − 240 − 128 + 20) = 1250 − 1252
    assert e["tax"] == "160.00" and e["tax_included"] is True        # 10% de 1600 reconhecidos
    assert e["before_cost_before_ads"] == "1090.00"                  # 1250 − 160
    assert (e["spend"], e["ads_revenue"], e["acos"], e["tacos"]) == ("100.00", "800.00", "12.50", "5.00")
    assert e["after_ads_before_cost"] == "990.00"                    # 1090 − 100
    # sem custo do produto: nada com custo aparece, e nada vira zero
    assert e["product_cost"] is None and e["contribution_before_ads"] is None and e["contribution_after_ads"] is None
    assert "unit_cost" in e["missing"]


def test_cost_is_optional_and_when_given_adds_one_more_step(store: LocalStore) -> None:
    prepare(store)
    before = economics(store)
    save(store, "1001", "unit_cost", "20")
    e = economics(store)
    assert e["product_cost"] == "320.00"                             # 20 × 16 unidades reconhecidas
    assert e["contribution_before_ads"] == "770.00"                  # 1090 − 320
    assert e["contribution_after_ads"] == "670.00"                   # 770 − 100
    assert "unit_cost" not in e["missing"]
    # o que vem antes do custo não muda quando o custo é informado
    for name in ("gross", "fee", "shipping", "repasse", "before_cost_before_ads", "after_ads_before_cost"):
        assert e[name] == before[name]


def test_percentages_are_of_gross_sales(store: LocalStore) -> None:
    prepare(store)
    save(store, "1001", "unit_cost", "20")
    pct = economics(store)["pct_of_gross"]
    assert (pct["fee"], pct["shipping"], pct["refunds"], pct["repasse"], pct["gross_ads"]) == ("12.00", "6.40", "20.00", "62.50", "50.00")
    assert (pct["before_cost_before_ads"], pct["spend"], pct["after_ads_before_cost"], pct["contribution_after_ads"]) == (
        "54.50", "5.00", "49.50", "33.50")


def test_undeclared_tax_is_left_out_and_said_so(store: LocalStore) -> None:
    prepare(store, tax=None)
    e = economics(store)
    assert e["tax"] is None and e["tax_included"] is False and "tax_rate" in e["missing"]
    assert e["before_cost_before_ads"] == "1250.00"                  # sem imposto: nada é subtraído às escondidas


def test_declared_packaging_is_charged_per_recognized_unit(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    declare(store, tax="10", packaging="1.50")
    seed_sales(store, LINES_1001)
    e = economics(store)
    assert e["packaging"] == "24.00" and e["packaging_included"] is True        # 1,50 × 16
    assert e["before_cost_before_ads"] == "1066.00"                              # 1250 − 160 − 24


# ---------------------------------------------------------------------------------------------------------------
# Ads: gasto só quando o relatório cobre o período
# ---------------------------------------------------------------------------------------------------------------

def test_listing_missing_from_a_covering_ads_report_spent_zero(store: LocalStore) -> None:
    prepare(store, ads=False)
    seed_ads(store, [{"ad_id": "MLB9999", "spend": "50", "revenue": "10"}])      # só outro anúncio no relatório
    e = economics(store)
    assert e["spend"] == "0.00" and e["after_ads_before_cost"] == e["before_cost_before_ads"] == "1090.00"
    assert e["ads_known"] is True


def test_no_ads_report_means_spend_unavailable_not_zero(store: LocalStore) -> None:
    prepare(store, ads=False)
    e = economics(store)
    assert e["spend"] is None and e["after_ads_before_cost"] is None and e["ads_known"] is False
    assert "ads_spend" in e["missing"] and e["before_cost_before_ads"] == "1090.00"   # o resto continua


def test_ads_report_covering_only_part_of_the_period_is_not_used(store: LocalStore) -> None:
    prepare(store, ads=False)
    seed_ads(store, [{"ad_id": "MLB1001", "spend": "100", "revenue": "800"}], start="2026-11-20", end="2026-11-30")
    page = view(store)
    e = next(i for i in page["items"] if i["listing_id"] == "1001")["economics"]
    assert e["spend"] is None and e["ads_known"] is False
    ads = page["economics"]["ads"]
    assert ads["known"] is False and ads["covered_days"] == 11 and ads["period_days"] == 31


def test_ads_report_wider_than_the_period_is_listed_as_left_out(store: LocalStore) -> None:
    prepare(store, ads=False)
    seed_ads(store, [{"ad_id": "MLB1001", "spend": "100", "revenue": "800"}], start="2026-10-03", end="2026-12-03")
    ads = view(store)["economics"]["ads"]
    assert ads["known"] is False and ads["excluded"] == [{"from": "2026-10-03", "to": "2026-12-03"}]


# ---------------------------------------------------------------------------------------------------------------
# Sem vendas no relatório de Vendas / dado incompleto
# ---------------------------------------------------------------------------------------------------------------

def test_listing_without_sales_lines_has_no_cascade_but_keeps_the_rough_estimate(store: LocalStore) -> None:
    commit(store, xlsx(SAMPLE))
    for field, value in (("unit_cost", "10"), ("fee_rate", "14.5"), ("fixed_fee", "6.25")):
        save(store, "1001", field, value)
    found = next(i for i in view(store)["items"] if i["listing_id"] == "1001")
    assert found["economics"] is None and found["estimated_result"] == "1385.00"
    assert view(store)["economics"]["listings"] == 0


def test_platform_cost_missing_in_a_line_leaves_the_result_unavailable(store: LocalStore) -> None:
    prepare(store, lines=[{"listing_id": "MLB1001", "sku": "TAP-1", "quantity": "1", "line_amount": "100"}])  # sem tarifa, frete, Total
    e = economics(store)
    assert e["fee"] is None and e["before_cost_before_ads"] is None and "platform_costs" in e["missing"]


def test_pack_allocated_lines_are_counted_as_estimates(store: LocalStore) -> None:
    prepare(store, lines=[{**LINES_1001[0], "allocated_from_pack": True}, LINES_1001[1]])
    assert economics(store)["allocated_lines"] == 1


# ---------------------------------------------------------------------------------------------------------------
# Resumo do período
# ---------------------------------------------------------------------------------------------------------------

def test_summary_adds_up_listings_and_reports_what_the_report_does_not_know(store: LocalStore) -> None:
    other = {"listing_id": "MLB1002", "sku": "CAN-1", "quantity": "2", "line_amount": "40", "sale_fee": "6", "shipping_cost": "4",
             "refund_amount": "0", "bonus_amount": "0", "ml_total": "30", "ad_sale": False}
    stray = {"listing_id": "MLB7777", "sku": "X", "quantity": "1", "line_amount": "50", "sale_fee": "5", "shipping_cost": "5",
             "refund_amount": "0", "bonus_amount": "0", "ml_total": "40", "ad_sale": False}   # anúncio fora do relatório de desempenho
    prepare(store, lines=[*LINES_1001, other, stray])
    save(store, "1001", "unit_cost", "20")                                # só o 1001 tem custo
    s = view(store)["economics"]
    assert s["listings"] == 2 and s["unmatched_gross"] == "50.00"
    assert (s["gross"], s["gross_ads"], s["gross_organic"]) == ("2040.00", "1000.00", "1040.00")
    assert (s["fee"], s["shipping"], s["refunds"], s["repasse"]) == ("246.00", "132.00", "400.00", "1280.00")   # 1250 + 30
    assert s["tax"] == "164.00"                                           # 10% de (1600 + 40)
    assert s["before_cost_before_ads"] == "1116.00"                       # 1280 − 164
    assert (s["spend"], s["after_ads_before_cost"]) == ("100.00", "1016.00")
    # a parte com custo do produto soma só os anúncios que têm custo (1001) e diz quanto da venda cobre
    wc = s["with_cost"]
    assert wc["listings"] == 1 and wc["gross"] == "2000.00" and wc["share_of_gross_pct"] == "98.04"
    assert (wc["product_cost"], wc["contribution_before_ads"], wc["contribution_after_ads"]) == ("320.00", "770.00", "670.00")
    assert wc["before_cost_before_ads"] == "1090.00" and wc["spend"] == "100.00"
    # percentuais da parte com custo são sobre a venda desses anúncios (2000), não sobre a venda total (2040)
    assert (wc["pct_of_gross"]["product_cost"], wc["pct_of_gross"]["contribution_after_ads"]) == ("16.00", "33.50")


def test_summary_checks_that_sales_cover_the_same_period_as_the_performance_report(store: LocalStore) -> None:
    other = {"listing_id": "MLB1002", "sku": "CAN-1", "quantity": "2", "line_amount": "40", "sale_fee": "6", "shipping_cost": "4",
             "refund_amount": "0", "bonus_amount": "0", "ml_total": "30", "ad_sale": False}
    # relatório de desempenho: 2000 + 40 + 10 = 2050. Vendas com os dois maiores anúncios: 2040 → 99,51%, dentro da folga de 2%
    prepare(store, lines=[*LINES_1001, other])
    check = view(store)["economics"]["sales_vs_report"]
    assert (check["report_gross"], check["sales_gross"], check["ratio_pct"], check["matches"]) == ("2050.00", "2040.00", "99.51", True)
    assert check["direction"] == "ok"


def test_summary_warns_when_sales_report_covers_only_part_of_the_period(store: LocalStore) -> None:
    prepare(store, lines=LINES_1001[:1])                                  # só a primeira venda (1000 de 2050)
    check = view(store)["economics"]["sales_vs_report"]
    assert (check["sales_gross"], check["ratio_pct"], check["matches"], check["direction"]) == ("1000.00", "48.78", False, "below")


def test_summary_flags_sales_that_exceed_the_performance_report_as_a_different_problem(store: LocalStore) -> None:
    extra = {**LINES_1001[0], "order_id": "X"}
    prepare(store, lines=[*LINES_1001, {**extra, "line_amount": "1500", "ml_total": "1200"}])   # 3500 contra 2050
    check = view(store)["economics"]["sales_vs_report"]
    assert (check["sales_gross"], check["ratio_pct"], check["matches"], check["direction"]) == ("3500.00", "170.73", False, "above")


def test_summary_without_any_cost_has_an_empty_cost_block(store: LocalStore) -> None:
    prepare(store)
    wc = view(store)["economics"]["with_cost"]
    assert wc["listings"] == 0 and wc["contribution_after_ads"] == "0.00" and wc["share_of_gross_pct"] == "0.00"


# ---------------------------------------------------------------------------------------------------------------
# Ordem, modo privado e rota
# ---------------------------------------------------------------------------------------------------------------

def test_sort_by_result_uses_after_ads_before_cost_and_puts_missing_last(store: LocalStore) -> None:
    second = {"listing_id": "MLB1002", "sku": "CAN-1", "quantity": "2", "line_amount": "40", "sale_fee": "6", "shipping_cost": "4",
              "refund_amount": "0", "bonus_amount": "0", "ml_total": "30", "ad_sale": False}
    prepare(store, lines=[*LINES_1001, second])
    order = [i["listing_id"] for i in view(store, sort="result", direction="desc")["items"]][:3]
    assert order[:2] == ["1001", "1002"]                                  # 990 antes de 30 − 10% × 40 = 26
    asc = [i["listing_id"] for i in view(store, sort="result", direction="asc")["items"]][:2]
    assert asc == ["1002", "1001"]
    for direction in ("asc", "desc"):                                      # os sem vendas ficam por último, nos dois sentidos
        has = [i["economics"] is not None for i in view(store, sort="result", direction=direction)["items"]]
        assert has == [True, True, False, False, False, False, False]


def test_private_mode_hides_what_reveals_the_product_cost_and_nothing_else(store: LocalStore) -> None:
    prepare(store)
    save(store, "1001", "unit_cost", "20")
    client = TestClient(app)
    plain = client.get("/api/v1/listings/performance").json()
    hidden = client.get("/api/v1/listings/performance", headers={"X-Mask-Sensitive": "true"}).json()
    real = next(i for i in plain["items"] if i["listing_id"] == "1001")["economics"]
    e = next(i for i in hidden["items"] if i["listing_id"] == "1001")["economics"]
    assert real["contribution_after_ads"] == "670.00" and real["product_cost"] == "320.00"
    for name in ("unit_cost", "product_cost", "contribution_before_ads", "contribution_after_ads"):
        assert e[name] == MASKED
    assert e["pct_of_gross"]["contribution_after_ads"] == MASKED and e["masked"] is True
    # antes do custo do produto, nada se esconde
    for name in ("gross", "fee", "shipping", "repasse", "tax", "before_cost_before_ads", "spend", "after_ads_before_cost"):
        assert e[name] == real[name]
    wc = hidden["economics"]["with_cost"]
    assert wc["product_cost"] == MASKED and wc["contribution_after_ads"] == MASKED and wc["gross"] == "2000.00"
    assert wc["pct_of_gross"]["product_cost"] == MASKED and wc["pct_of_gross"]["contribution_after_ads"] == MASKED
    assert wc["pct_of_gross"]["before_cost_before_ads"] == "54.50"          # antes do custo, nada se esconde
    for leaked in ("320.00", "770.00", "670.00"):
        assert leaked not in str(hidden)


def test_route_returns_the_cascade_and_the_period_summary(store: LocalStore) -> None:
    prepare(store)
    body = TestClient(app).get("/api/v1/listings/performance?segment=vendem&sort=result").json()
    assert body["sort"] == "result:desc" and body["economics"]["gross"] == "2000.00"
    first = body["items"][0]
    assert first["listing_id"] == "1001" and first["economics"]["after_ads_before_cost"] == "990.00"


# ---------------------------------------------------------------------------------------------------------------
# Funções puras
# ---------------------------------------------------------------------------------------------------------------

def test_aggregate_sales_ignores_lines_without_amount_and_flags_missing_components() -> None:
    agg = listing_economics.aggregate_sales([
        {"listing_id": "MLB5", "line_amount": "10", "quantity": "1", "sale_fee": "1", "shipping_cost": None},
        {"listing_id": "MLB5", "line_amount": None, "quantity": "1", "sale_fee": "9"},       # sem valor: fora
        {"listing_id": "", "line_amount": "5"},                                              # sem anúncio: fora
    ])
    assert list(agg) == ["5"]
    five = agg["5"]
    assert five["lines"] == 1 and five["sale_fee_known"] is True and five["shipping_cost_known"] is False


def test_ads_context_coverage_threshold() -> None:
    fact = {"ad_id": "MLB1", "spend": "5", "total_attributed_revenue": "50", "period_start": "2026-11-01", "period_end": "2026-11-30"}
    ctx = listing_economics.ads_context([fact], "2026-10-31", "2026-11-30")
    assert ctx["known"] is True and ctx["covered_days"] == 30 and ctx["by_listing"]["1"]["spend"] == Decimal("5")
    assert listing_economics.ads_context([fact], "2026-10-01", "2026-11-30")["known"] is False   # 30 de 61 dias
