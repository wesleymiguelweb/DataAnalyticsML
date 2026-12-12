"""Modelo dimensional do Laboratório: dim_data, dim_anuncio e dim_campanha derivadas das tabelas de fatos.

Conferências do guia (``docs/references/icd-bi-guide.md``, Aula 12 e notebook Olist): uma linha por chave, fato e
dimensão juntam sem multiplicar linhas, atributo é o último visto com desempate fixo e a presença por fonte é a matriz do
merge inner/left/right do notebook Flags. Linhas sintéticas; nenhuma chamada ao banco operacional.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from backend.app.analytics import lab_dimensions, lab_queries, lab_sql, lab_tables


def sale(day: str, order: str, amount: str, *, listing: str = "MLB5892761182", title: str = "Produto",
         sku: str | None = "S1", kind: str = "premium") -> dict[str, Any]:
    return {"order_date": day, "order_id": order, "sku": sku, "listing_id": listing, "product_name": title,
            "status_group": "entregue", "quantity": "1", "line_amount": amount, "listing_type": kind}


def ad(start: str, end: str, listing: str, campaign: str, *, title: str = "Título no Ads", spend: str = "10.00") -> dict[str, Any]:
    return {"period_start": start, "period_end": end, "ad_id": listing, "campaign_name": campaign, "listing_title": title,
            "spend": spend, "total_attributed_revenue": "50.00"}


def perf(start: str, end: str, listing: str, *, title: str = "Título atual", sku: str | None = None,
         active: bool | None = True) -> dict[str, Any]:
    return {"period_start": start, "period_end": end, "listing_id": listing, "title": title, "sku": sku, "active": active,
            "visits_unique": 10, "sales_count": 1}


def week(start: str, end: str, campaign: str, *, status: str = "active", budget: str | None = "50.00",
         roas: str | None = "5", spend: str = "10.00") -> dict[str, Any]:
    return {"week_from": start, "week_to": end, "campaign_name": campaign, "campaign_status": status,
            "daily_budget": budget, "roas_target": roas, "spend": spend, "revenue": "40.00"}


def rows(db: lab_sql.LabDatabase, sql: str) -> list[dict[str, Any]]:
    result = db.query(sql, limit=50_000)
    names = [c["name"] for c in result["columns"]]
    return [dict(zip(names, row, strict=True)) for row in result["rows"]]


def scalar(db: lab_sql.LabDatabase, sql: str) -> Any:
    return db.query(sql)["rows"][0][0]


def by_key(db: lab_sql.LabDatabase, table: str, key: str) -> dict[str, dict[str, Any]]:
    return {row[key]: row for row in rows(db, f"SELECT * FROM {table}")}


# ------------------------------------------------------------------------------------------------- dim_anuncio
def test_listing_dimension_has_one_row_per_listing_and_marks_each_source() -> None:
    """Matriz do merge inner/left/right: quem está nos três relatórios e quem está só em um."""
    db = lab_sql.LabDatabase({
        "vendas_itens": [sale("2026-11-03", "A", "100.00"), sale("2026-11-20", "B", "50.00"),
                         sale("2026-11-05", "C", "30.00", listing="MLB1111111111")],
        "ads_anuncio_periodo": [ad("2026-11-01", "2026-11-30", "5892761182", "Alpha"),
                                ad("2026-11-01", "2026-11-30", "MLB2222222222", "Beta")],
        "anuncios_desempenho": [perf("2026-11-01", "2026-11-30", "5892761182"), perf("2026-11-01", "2026-11-30", "3333333333")],
    }, data_version="v")
    assert [[r["anuncio_num"], r["em_vendas"], r["em_ads"], r["em_desempenho"], r["fontes"]]
            for r in rows(db, "SELECT * FROM dim_anuncio ORDER BY anuncio_num")] == [
        ["1111111111", True, False, False, 1],
        ["2222222222", False, True, False, 1],
        ["3333333333", False, False, True, 1],
        ["5892761182", True, True, True, 3],      # MLB5892761182 nas vendas e 5892761182 no desempenho: o mesmo anúncio
    ]
    matrix = rows(db, lab_queries.BY_ID["modelo_anuncios_por_fonte"]["sql"])
    assert sum(r["anuncios"] for r in matrix) == 4 and len(matrix) == 4
    assert {(r["em_vendas"], r["em_ads"], r["em_desempenho"]): r["anuncios"] for r in matrix}[(True, True, True)] == 1
    assert sum(r["pct_dos_anuncios"] for r in matrix) == 100


def test_attributes_are_the_latest_seen_with_a_fixed_tie_break() -> None:
    tables = {
        "vendas_itens": [sale("2026-11-03", "A", "100.00", title="Título antigo", kind="classic"),
                         sale("2026-11-20", "B", "50.00", title="Título na venda", kind="premium")],
        "ads_anuncio_periodo": [ad("2026-11-01", "2026-11-15", "MLB5892761182", "Alpha", title="Título no Ads"),
                                ad("2026-11-16", "2026-11-30", "MLB5892761182", "Beta", title="Título no Ads")],
        "anuncios_desempenho": [perf("2026-11-01", "2026-11-30", "5892761182", title="Título atual")],
    }
    expected = {
        "titulo": "Título atual",      # 30/11 no Ads e no desempenho: empate resolvido a favor do desempenho
        "tipo_anuncio": "premium", "campanha": "Beta", "campanhas": 2,
        "primeira_venda": "2026-11-03", "ultima_venda": "2026-11-20",
        "ultimo_periodo_ads": "2026-11-30", "ultimo_periodo_desempenho": "2026-11-30",
    }
    for version in (tables, {name: list(reversed(values)) for name, values in tables.items()}):
        listing = by_key(lab_sql.LabDatabase(version, data_version="v"), "dim_anuncio", "anuncio_num")["5892761182"]
        assert {key: listing[key] for key in expected} == expected   # a ordem das linhas não muda a dimensão


def test_sku_is_only_filled_when_the_listing_has_a_single_one() -> None:
    db = lab_sql.LabDatabase({
        "vendas_itens": [sale("2026-11-03", "A", "10.00", listing="MLB1000000001", sku="S1"),
                         sale("2026-11-03", "B", "10.00", listing="MLB1000000002", sku="S9"),
                         sale("2026-11-03", "C", "10.00", listing="MLB1000000003", sku=None)],
        "anuncios_desempenho": [perf("2026-11-01", "2026-11-30", "1000000001", sku="S1-AZUL"),
                                perf("2026-11-01", "2026-11-30", "1000000001", sku="S1-VERDE"),
                                perf("2026-11-01", "2026-11-30", "1000000002", sku="S9")],
    }, data_version="v")
    listings = by_key(db, "dim_anuncio", "anuncio_num")
    assert (listings["1000000001"]["sku"], listings["1000000001"]["skus"]) == (None, 3)   # variações: SKU não é único
    assert (listings["1000000002"]["sku"], listings["1000000002"]["skus"]) == ("S9", 1)
    assert (listings["1000000003"]["sku"], listings["1000000003"]["skus"]) == (None, 0)


def test_active_comes_from_the_latest_performance_period() -> None:
    db = lab_sql.LabDatabase({
        "vendas_itens": [sale("2026-11-03", "A", "10.00", listing="MLB1000000009")],
        "anuncios_desempenho": [perf("2026-10-01", "2026-10-31", "1000000001", active=True),
                                perf("2026-11-01", "2026-11-30", "1000000001", active=False),
                                perf("2026-11-01", "2026-11-30", "1000000001", active=True),    # outra variação ativa
                                perf("2026-10-01", "2026-10-31", "1000000002", active=True),
                                perf("2026-11-01", "2026-11-30", "1000000002", active=False)],
    }, data_version="v")
    listings = by_key(db, "dim_anuncio", "anuncio_num")
    assert listings["1000000001"]["ativo"] is True
    assert listings["1000000002"]["ativo"] is False     # ativo em outubro, inativo no período mais recente
    assert listings["1000000009"]["ativo"] is None      # não aparece no desempenho: desconhecido, não falso


def test_rows_without_a_recognized_listing_code_stay_out_of_the_dimension() -> None:
    db = lab_sql.LabDatabase({"vendas_itens": [sale("2026-11-03", "A", "10.00"),
                                               sale("2026-11-03", "B", "20.00", listing="SKU-123456")]}, data_version="v")
    assert scalar(db, "SELECT count(*) FROM dim_anuncio") == 1
    report = rows(db, lab_queries.BY_ID["modelo_linhas_sem_anuncio"]["sql"])
    assert report == [{"tabela": "vendas_itens", "linhas": 2, "sem_anuncio": 1, "pct_sem_anuncio": 50.0}]


# ------------------------------------------------------------------------------------------------- dim_campanha
CAMPAIGN_TABLES = {
    "ads_campanha_semana": [week("2026-11-02", "2026-11-08", "Alpha", budget="50.00", roas="5"),
                            week("2026-11-09", "2026-11-15", "Alpha", status="paused", budget="80.00", roas="6")],
    "ads_campanha_espaco_semana": [week("2026-11-09", "2026-11-15", "Alpha", status="active", budget="70.00", roas="4")],
    "ads_anuncio_periodo": [ad("2026-11-01", "2026-11-20", "MLB1000000001", "Alpha"),
                            ad("2026-11-01", "2026-11-20", "MLB1000000002", "Alpha"),
                            ad("2026-11-01", "2026-11-20", "MLB1000000003", "Gama")],
}


def test_campaign_dimension_takes_the_latest_configuration() -> None:
    for version in (CAMPAIGN_TABLES, {name: list(reversed(values)) for name, values in CAMPAIGN_TABLES.items()}):
        campaigns = by_key(lab_sql.LabDatabase(version, data_version="v"), "dim_campanha", "campanha")
        alpha, gama = campaigns["Alpha"], campaigns["Gama"]
        # Semana mais nova; no empate, o relatório semanal de campanha vence o relatório por espaço (70,00 e ROAS 4).
        assert (alpha["status"], alpha["orcamento_diario"], alpha["roas_objetivo"]) == ("paused", "80.00", 6.0)
        assert (alpha["semanas"], alpha["anuncios"], alpha["primeira_data"], alpha["ultima_data"]) == (2, 2, "2026-11-01", "2026-11-20")
        assert alpha["em_relatorio_semanal"] and alpha["em_relatorio_espaco"] and alpha["em_relatorio_anuncio"]
        # Só no relatório por anúncio: sem configuração conhecida, nada é inventado.
        assert (gama["status"], gama["orcamento_diario"], gama["roas_objetivo"], gama["semanas"]) == (None, None, None, 0)
        assert gama["anuncios"] == 1 and not gama["em_relatorio_semanal"] and gama["em_relatorio_anuncio"]


# --------------------------------------------------------------------------------------------------- dim_data
def test_calendar_covers_every_day_from_the_first_to_the_last_fact_date() -> None:
    db = lab_sql.LabDatabase({
        "vendas_itens": [sale("2026-11-03", "A", "10.00"), sale("2026-11-05", "B", "20.00")],
        "conta_dia": [{"period_date": "2026-11-04", "partial": False, "visits_unique": 100}],
        "ads_campanha_semana": [week("2026-11-09", "2026-11-15", "Alpha")],
        "negocio_mes": [{"period_date": "2026-12-01", "partial": True, "visits": 10}],   # mês inteiro: até 31/12
    }, data_version="v")
    days = by_key(db, "dim_data", "data")
    assert min(days) == "2026-11-03" and max(days) == "2026-12-31" and len(days) == 59
    assert days["2026-11-03"]["com_venda_importada"] and not days["2026-11-04"]["com_venda_importada"]
    assert days["2026-11-04"]["com_conta_dia"] and not days["2026-11-03"]["com_conta_dia"]
    assert all(days[f"2026-11-{d:02d}"]["coberto_ads_campanha"] for d in range(9, 16))
    assert not days["2026-11-08"]["coberto_ads_campanha"] and not days["2026-11-16"]["coberto_ads_campanha"]
    monday = days["2026-11-30"]
    assert (monday["dia_semana"], monday["nome_dia"], monday["semana"], monday["mes"]) == (1, "segunda-feira", "2026-11-30", "2026-11-01")
    assert (monday["ano"], monday["trimestre"], monday["mes_num"], monday["nome_mes"]) == (2026, 4, 11, "novembro")
    assert (monday["ano_iso"], monday["semana_iso"], monday["fim_de_semana"]) == (2026, 49, False)
    assert (days["2026-12-27"]["dia_semana"], days["2026-12-27"]["fim_de_semana"]) == (7, True)
    # A semana e o mês da dimensão são os mesmos das colunas semana e mes dos fatos.
    assert scalar(db, "SELECT count(*) FROM vendas_itens v JOIN dim_data d USING (data) "
                      "WHERE v.semana <> d.semana OR v.mes <> d.mes") == 0


def test_calendar_is_empty_without_dates_and_capped_for_an_absurd_date() -> None:
    assert scalar(lab_sql.LabDatabase({}, data_version="v"), "SELECT count(*) FROM dim_data") == 0
    calendar = lab_dimensions.calendar_rows({"vendas_itens": {"data": ["1900-01-01", "2026-12-01"]}})
    assert len(calendar) == lab_dimensions.MAX_CALENDAR_DAYS
    assert calendar[-1]["data"] == "2026-12-01"
    assert calendar[0]["data"] == (date(2026, 12, 1) - timedelta(days=lab_dimensions.MAX_CALENDAR_DAYS - 1)).isoformat()


def test_inverted_or_missing_periods_are_not_guessed() -> None:
    calendar = lab_dimensions.calendar_rows({"ads_anuncio_periodo": {"periodo_inicio": ["2026-11-20", None],
                                                                    "periodo_fim": ["2026-11-10", "2026-11-12"]}})
    assert [row["data"] for row in calendar] == ["2026-11-12"]   # 20 → 10 invertido fica fora; início ausente = um dia


# ------------------------------------------------------------------------------------------ fato × dimensão
def test_facts_and_dimensions_join_without_multiplying_rows() -> None:
    tables = {
        "vendas_itens": [sale("2026-11-03", "A", "100.00"), sale("2026-11-04", "B", "50.25"),
                         sale("2026-11-04", "C", "7.00", listing="MLB1000000002"), sale("2026-11-05", "D", "3.00", listing="X")],
        "anuncios_desempenho": [perf("2026-10-01", "2026-10-31", "5892761182"), perf("2026-11-01", "2026-11-30", "5892761182")],
        **CAMPAIGN_TABLES,
    }
    db = lab_sql.LabDatabase(tables, data_version="v")
    keyed = Decimal(scalar(db, "SELECT sum(valor_linha) FROM vendas_itens WHERE anuncio_num IS NOT NULL"))
    assert Decimal(scalar(db, "SELECT sum(v.valor_linha) FROM vendas_itens v JOIN dim_anuncio d USING (anuncio_num)")) == keyed
    assert Decimal(scalar(db, "SELECT sum(v.valor_linha) FROM vendas_itens v JOIN dim_data d USING (data)")) == Decimal("160.25")
    spend = Decimal(scalar(db, "SELECT sum(gasto) FROM ads_campanha_semana"))
    assert Decimal(scalar(db, "SELECT sum(f.gasto) FROM ads_campanha_semana f JOIN dim_campanha d USING (campanha)")) == spend
    check = rows(db, lab_queries.BY_ID["modelo_chaves_unicas"]["sql"])
    assert {r["tabela"] for r in check} == {"dim_data", "dim_anuncio", "dim_campanha"}
    assert all(r["uma_linha_por_chave"] for r in check)


# ------------------------------------------------------------------------------------------------- catálogo
def test_catalog_marks_dimensions_and_how_each_column_aggregates() -> None:
    db = lab_sql.LabDatabase({
        "vendas_itens": [sale("2026-12-05", "A", "10.00")],
        "negocio_mes": [{"period_date": "2026-12-01", "partial": True, "visits": 10}],
    }, data_version="v")
    catalog = db.catalog()
    tables = {t["name"]: t for t in catalog["tables"]}
    assert [t["name"] for t in catalog["tables"]] == list(lab_tables.TABLE_NAMES)
    assert {name for name, t in tables.items() if t["role"] == "dimensao"} == {"dim_data", "dim_anuncio", "dim_campanha"}
    assert all(t["role"] == "fato" for name, t in tables.items() if not name.startswith("dim_"))
    # O calendário vai até 31/12 (mês do relatório de negócio), mas "dados até" continua vindo só dos fatos.
    assert tables["dim_data"]["date_to"] == "2026-12-31" and catalog["data_as_of"] == "2026-12-05"
    agg = {(t, c["name"]): c["aggregation"] for t, table in tables.items() for c in table["columns"]}
    assert set(agg.values()) <= set(lab_tables.AGGREGATIONS)
    assert agg[("vendas_itens", "valor_linha")] == "soma" and agg[("vendas_itens", "quantidade")] == "soma"
    assert agg[("vendas_itens", "pedido")] == "chave" and agg[("vendas_itens", "anuncio_num")] == "chave"
    assert agg[("vendas_itens", "semana")] == "data" and agg[("vendas_itens", "status")] == "atributo"
    assert agg[("ads_campanha_semana", "roas")] == "nao_somar" and agg[("ads_campanha_semana", "orcamento_diario")] == "nao_somar"
    assert agg[("ads_campanha_semana", "dias")] == "atributo"
    assert agg[("conta_dia", "visitas_unicas")] == "nao_somar" and agg[("conta_dia", "visitas_total")] == "soma"
    assert agg[("negocio_mes", "ticket_medio")] == "nao_somar" and agg[("negocio_faixa_preco", "compradores")] == "nao_somar"
    assert agg[("dim_data", "data")] == "chave" and agg[("dim_data", "ano")] == "atributo"
    assert agg[("dim_anuncio", "campanha")] == "atributo" and agg[("dim_campanha", "campanha")] == "chave"
    assert agg[("dim_campanha", "orcamento_diario")] == "nao_somar"
