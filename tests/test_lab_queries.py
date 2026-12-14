"""Consultas prontas do Laboratório: rodam no banco vazio, rodam com dados e seguem as regras das telas."""

from __future__ import annotations

from decimal import Decimal

import pytest

from backend.app.analytics import campaign_share, lab_queries, lab_sql, lab_tables


def sale(day: str, order: str, amount: str, *, listing: str = "MLB1000000001", status: str = "entregue") -> dict:
    return {"order_date": day, "order_id": order, "sku": "S1", "listing_id": listing, "product_name": "Produto",
            "status_group": status, "quantity": "1", "line_amount": amount, "sale_fee": "10.00", "shipping_cost": "5.00",
            "refund_amount": "0", "bonus_amount": "0", "ml_total": "5.00", "ad_sale": False, "listing_type": "premium"}


def campaign(week: str, name: str, spend: str, revenue: str, *, lost_budget: str | None, lost_rank: str | None,
             partial: bool = False, clicks: int = 100, impressions: int = 10_000) -> dict:
    return {"week_from": week, "week_to": week, "period_days": 7, "partial_week": partial, "campaign_name": name,
            "campaign_status": "active", "roas_target": "5", "impressions": impressions, "clicks": clicks, "orders": 3,
            "spend": spend, "revenue": revenue, "share_lost_budget": lost_budget, "share_lost_rank": lost_rank}


TABLES = {
    "vendas_itens": [sale("2026-12-01", "A", "100.00"), sale("2026-12-02", "B", "50.00", listing="MLB1000000002"),
                     sale("2026-12-08", "C", "30.00", status="cancelada")],
    "ads_campanha_semana": [
        campaign("2026-11-30", "Alpha", "10.00", "100.00", lost_budget="20", lost_rank="10"),
        campaign("2026-11-30", "Beta", "30.00", "60.00", lost_budget="5", lost_rank="60"),
        campaign("2026-11-30", "Gama", "5.00", "10.00", lost_budget="1", lost_rank="2"),
        campaign("2026-12-07", "Alpha", "99.00", "1.00", lost_budget=None, lost_rank=None, partial=True),
    ],
    "ads_anuncio_periodo": [
        {"period_start": "2026-12-01", "period_end": "2026-12-09", "campaign_name": "Alpha", "ad_id": "MLB1000000001",
         "spend": "10.00", "total_attributed_revenue": "100.00"},
        {"period_start": "2026-12-01", "period_end": "2026-12-09", "campaign_name": "Beta", "ad_id": "MLB1000000001",
         "spend": "5.00", "total_attributed_revenue": "20.00"},   # mesmo anúncio em outra campanha: não pode duplicar as vendas
    ],
    "anuncios_desempenho": [
        {"period_start": "2026-11-01", "period_end": "2026-11-30", "listing_id": "MLB1000000001", "title": "Com venda",
         "quality": "Profissional", "visits_unique": 100, "sales_count": 5},
        {"period_start": "2026-11-01", "period_end": "2026-11-30", "listing_id": "MLB1000000009", "title": "Sem venda",
         "quality": "Básica", "visits_unique": 80, "sales_count": 0},
        {"period_start": "2026-11-01", "period_end": "2026-11-30", "listing_id": "MLB1000000008", "title": "Pouca visita",
         "quality": "Básica", "visits_unique": 5, "sales_count": 0},
    ],
    "conta_dia": [{"period_date": f"2026-11-{day:02d}", "partial": False, "visits_unique": 100, "sales_count": 2}
                  for day in range(2, 9)] + [{"period_date": "2026-11-09", "partial": False, "visits_unique": 100, "sales_count": 2}],
    "negocio_mes": [
        {"period_date": "2026-10-01", "partial": False, "visits": 1000, "unique_buyers": 100, "new_buyers": 98,
         "existing_buyers": 2, "repurchase_pct": 2.0, "sales_count": 100, "gross": "5000.00", "conversion_pct": 10.0},
        {"period_date": "2026-11-01", "partial": True, "visits": 500, "unique_buyers": 40, "new_buyers": 40,
         "existing_buyers": 0, "repurchase_pct": 0.0, "sales_count": 40, "gross": "2000.00", "conversion_pct": 8.0},
    ],
    "negocio_faixa_preco": [
        {"period_start": "2026-01-01", "period_end": "2026-11-30", "band": "0 - 29", "buyers": 50, "buyers_pct": 50.0,
         "gross": "1000.00", "conversion_pct": 0.9},
        {"period_start": "2026-01-01", "period_end": "2026-11-30", "band": "30 - 59", "buyers": 50, "buyers_pct": 50.0,
         "gross": "3000.00", "conversion_pct": 0.5},
    ],
}


def ids() -> list[str]:
    return [t["id"] for t in lab_queries.TEMPLATES]


def test_catalog_of_templates_is_well_formed() -> None:
    assert len(set(ids())) == len(ids()) >= 10
    for template in lab_queries.TEMPLATES:
        assert {"id", "group", "title", "question", "sql", "grain", "note"} <= set(template)
        assert template["sql"].lstrip().upper().startswith(("SELECT", "WITH"))


@pytest.mark.parametrize("template_id", ids())
def test_every_template_runs_on_empty_tables(template_id: str) -> None:
    result = lab_sql.LabDatabase({}, data_version="empty").query(lab_queries.BY_ID[template_id]["sql"])
    assert result["rows"] == [] and result["columns"]


@pytest.mark.parametrize("template_id", ids())
def test_every_template_runs_with_data_and_only_reads_analysis_tables(template_id: str) -> None:
    db = lab_sql.LabDatabase(TABLES, data_version="v1")
    result = db.query(lab_queries.BY_ID[template_id]["sql"])
    assert result["columns"] and result["fingerprint"]


def run(template_id: str) -> list[dict]:
    result = lab_sql.LabDatabase(TABLES, data_version="v1").query(lab_queries.BY_ID[template_id]["sql"])
    names = [c["name"] for c in result["columns"]]
    return [dict(zip(names, row, strict=True)) for row in result["rows"]]


def test_weekly_sales_sum_matches_the_item_table() -> None:
    rows = run("vendas_semana")
    assert [r["semana"] for r in rows] == ["2026-11-30", "2026-12-07"]
    assert [r["faturamento_bruto"] for r in rows] == ["150.00", "30.00"]
    assert (rows[0]["pedidos"] == 2 and rows[0]["ticket"] == "75.00") or float(rows[0]["ticket"]) == 75.0


def test_ads_week_skips_partial_weeks_and_uses_ratio_of_sums() -> None:
    rows = run("ads_semana")
    assert [r["semana_inicio"] for r in rows] == ["2026-11-30"]          # a semana parcial (gasto 99) não entra
    week = rows[0]
    assert Decimal(week["gasto"]) == Decimal("45.00") and Decimal(week["receita_atribuida"]) == Decimal("170.00")
    assert week["roas"] == pytest.approx(170 / 45, abs=0.01)             # razão das somas, não média dos ROAS (10, 2, 2)
    assert week["acos_pct"] == pytest.approx(45 / 170 * 100, abs=0.01)


def test_bottleneck_classes_follow_the_campaign_share_rule() -> None:
    expected = {"Alpha": "orcamento", "Beta": "classificacao", "Gama": "sem_gargalo"}
    assert {name: campaign_share.classify_share(Decimal(b), Decimal(r)) for name, (b, r) in
            {"Alpha": ("20", "10"), "Beta": ("5", "60"), "Gama": ("1", "2")}.items()} == expected
    labels = {"orcamento": "limitada por orçamento", "classificacao": "limitada por classificação",
              "sem_gargalo": "sem gargalo claro"}
    rows = {r["gargalo"]: r for r in run("ads_gargalo")}
    assert set(rows) == {labels[v] for v in expected.values()}            # linha sem participação (parcial) fica de fora
    assert Decimal(rows[labels["classificacao"]]["gasto"]) == Decimal("30.00")
    assert sum(r["pct_do_gasto"] for r in rows.values()) == pytest.approx(100, abs=0.2)


def test_listings_with_visits_and_no_sales_ignore_small_traffic() -> None:
    assert [r["anuncio"] for r in run("anuncios_visita_sem_venda")] == ["MLB1000000009"]


def test_conversion_by_quality_uses_sums() -> None:
    rows = {r["qualidade"]: r for r in run("anuncios_conversao")}
    assert rows["Profissional"]["conversao_pct"] == pytest.approx(5.0)
    assert rows["Básica"]["conversao_pct"] == pytest.approx(0.0)


def test_ads_against_sales_joins_after_aggregating_each_side() -> None:
    rows = run("ads_x_vendas_anuncio")
    assert len(rows) == 1 and rows[0]["anuncio"] == "MLB1000000001"
    assert Decimal(rows[0]["gasto"]) == Decimal("15.00") and Decimal(rows[0]["receita_atribuida"]) == Decimal("120.00")
    # vendas do MLB1 no período: 100 (entregue) + 30 (cancelada); o bruto conta todos os status e não é multiplicado pelo join
    assert Decimal(rows[0]["faturamento_bruto"]) == Decimal("130.00")
    assert rows[0]["gasto_sobre_faturamento_pct"] == pytest.approx(15 / 130 * 100, abs=0.01)


def test_account_week_only_returns_complete_weeks() -> None:
    rows = run("conta_semana")
    assert [r["semana"] for r in rows] == ["2026-11-02"]                   # 2–8/nov completa; o dia 9 abre outra semana
    assert rows[0]["dias"] == 7 and rows[0]["conversao_pct"] == pytest.approx(2.0)


def test_business_templates_leave_partial_months_out() -> None:
    assert [r["mes"] for r in run("negocio_funil_mes")] == ["2026-10-01"]
    assert [r["mes"] for r in run("negocio_recompra")] == ["2026-10-01"]
    bands = run("negocio_faixa_preco")
    assert sum(r["pct_das_vendas"] for r in bands) == pytest.approx(100)


def test_table_names_used_by_templates_exist() -> None:
    names = set(lab_tables.TABLE_NAMES)
    for template in lab_queries.TEMPLATES:
        used = {name for name in names if name in template["sql"]}
        assert used, template["id"]


def test_listing_number_is_the_common_key_across_the_three_reports() -> None:
    """Cada relatório escreve o código do anúncio de um jeito (MLB5892761182 ou só 5892761182): anuncio_num une os três."""
    tables = {
        "vendas_itens": [sale("2026-12-01", "A", "100.00", listing="MLB5892761182"), sale("2026-12-02", "B", "50.00", listing="MLB5892761182")],
        "anuncios_desempenho": [{"period_start": "2026-11-01", "period_end": "2026-11-30", "listing_id": "5892761182",
                                 "title": "x", "visits_unique": 50, "sales_count": 1}],
        "ads_anuncio_periodo": [{"period_start": "2026-12-01", "period_end": "2026-12-09", "ad_id": "MLB5892761182",
                                 "spend": "10.00", "total_attributed_revenue": "100.00"}],
    }
    db = lab_sql.LabDatabase(tables, data_version="v")
    rows = db.query("""WITH v AS (SELECT anuncio_num, any_value(anuncio) AS anuncio, sum(valor_linha) AS bruto FROM vendas_itens GROUP BY 1)
                       SELECT v.anuncio_num, v.anuncio, d.anuncio, a.anuncio, v.bruto
                       FROM v JOIN anuncios_desempenho d USING (anuncio_num) JOIN ads_anuncio_periodo a USING (anuncio_num)""")["rows"]
    assert rows == [["5892761182", "MLB5892761182", "5892761182", "MLB5892761182", "150.00"]]


@pytest.mark.parametrize("raw,expected", [
    ("MLB5892761182", "5892761182"), ("5892761182", "5892761182"), ("mlb-5892761182", "5892761182"), (" MLBU3852485795 ", "3852485795"),
    ("MLB_ANUNCIO_01", None), ("SKU-123456", None), ("12", None), ("", None), (None, None),
])
def test_listing_number_never_invents_a_match(raw: str | None, expected: str | None) -> None:
    """Só vira número o que parece código de anúncio; texto qualquer fica sem chave em vez de casar por acaso."""
    row = sale("2026-12-01", "A", "1.00", listing=raw) if raw is not None else {**sale("2026-12-01", "A", "1.00"), "listing_id": None}
    db = lab_sql.LabDatabase({"vendas_itens": [row]}, data_version="v")
    assert db.query("SELECT anuncio_num FROM vendas_itens")["rows"] == [[expected]]


def test_ads_spend_without_any_sale_in_the_period() -> None:
    tables = {
        "vendas_itens": [sale("2026-12-01", "A", "100.00", listing="MLB5892761182")],
        "ads_anuncio_periodo": [
            {"period_start": "2026-12-01", "period_end": "2026-12-09", "ad_id": "MLB5892761182", "listing_title": "Vendeu",
             "spend": "10.00", "clicks": 5, "impressions": 500},
            {"period_start": "2026-12-01", "period_end": "2026-12-09", "ad_id": "MLB1111111111", "listing_title": "Não vendeu",
             "spend": "30.00", "clicks": 9, "impressions": 900},
            {"period_start": "2026-12-01", "period_end": "2026-12-09", "ad_id": "MLB2222222222", "listing_title": "Sem gasto",
             "spend": "0.00", "clicks": 0, "impressions": 10},
        ],
    }
    result = lab_sql.LabDatabase(tables, data_version="v").query(lab_queries.BY_ID["ads_gasto_sem_venda"]["sql"])
    assert [(r[0], r[1], r[2]) for r in result["rows"]] == [("MLB1111111111", "Não vendeu", "30.00")]
