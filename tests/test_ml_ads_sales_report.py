"""Relatório de vendas por publicidade do Mercado Ads: anúncio patrocinado × anúncio vendido, por campanha e período.

Planilhas sintéticas no mesmo layout do export real (aba Ajuda e Glossário, título na linha 1, cabeçalho na 2, datas como
texto "11-set-2026", código do anúncio como "MLB…"). Nada aqui usa o arquivo real.
"""

from __future__ import annotations

import io
from decimal import Decimal
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient
from openpyxl.worksheet.table import Table

from backend.app.analytics import lab_queries, lab_service, lab_sql
from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_ads_report, ml_campaign_report, ml_campaign_summary_report
from backend.app.imports import ml_ads_sales_report as mod
from backend.app.imports import ml_reports_service as service
from backend.app.main import app
from tests.test_ml_campaign_summary_report import _row as summary_row
from tests.test_ml_campaign_summary_report import _workbook as summary_workbook

HEADER = (
    "Desde", "Até", "Campanha", "Título do anúncio patrocinado", "Número do anúncio patrocinado",
    "Status do anúncio patrocinado", "Título do anúncio vendido", "Número do anúncio vendido",
    "Vendas por \npublicidade", "Receita",
)
START, END = "02-nov-2026", "08-nov-2026"
WS, PROFILE = "ws_principal", "loja_oficial"


def pair(campaign: str = "Camp A", sponsored: str = "MLB1000000001", sold: str = "MLB1000000001", orders: object = 3,
         revenue: object = 150.0, start: str = START, end: str = END, status: str = "Ativo") -> tuple[object, ...]:
    return (start, end, campaign, f"Título {sponsored}", sponsored, status, f"Título {sold}", sold, orders, revenue)


def workbook(rows: list[tuple[object, ...]], *, table: bool = False, totals_row: bool = False) -> bytes:
    wb = openpyxl.Workbook()
    help_sheet = wb.active
    help_sheet.title = "Ajuda"
    help_sheet.append(("Como ler este relatório",))
    wb.create_sheet("Glossário").append(("Vendas por publicidade", "Vendas atribuídas aos anúncios."))
    sheet = wb.create_sheet("Relatório de vendas")
    sheet.append(("Relatório de vendas por publicidade gerado em 11-dez-2026",))
    sheet.append(HEADER)
    for row in rows:
        sheet.append(row)
    if totals_row:
        sheet.append(("Total", None, None, None, None, None, None, None, 999, 99999.0))
    if table:
        last = len(rows) + 2 + (1 if totals_row else 0)
        grid = Table(displayName="vendaspublicidade", ref=f"A2:J{last}")
        grid.totalsRowCount = 1 if totals_row else 0
        sheet.add_table(grid)
    buffer = io.BytesIO()
    wb.save(buffer)
    wb.close()
    return buffer.getvalue()


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    local = LocalStore(tmp_path / "vendas_publicidade.db")
    local.initialize()
    return local


def commit(store: LocalStore, content: bytes, name: str = "vendas.xlsx") -> dict:
    return service.commit(store, content, name, workspace_id=WS, profile_id=PROFILE, principal_id="teste")


def preview(store: LocalStore, content: bytes, name: str = "vendas.xlsx") -> dict:
    return service.preview(content, name, store, WS, PROFILE)


# --------------------------------------------------------------------------- reconhecimento

def test_detected_as_its_own_report_and_never_as_another() -> None:
    content = workbook([pair()])
    assert mod.detect(content, "x.xlsx") is True
    assert service.detect(content, "x.xlsx") == "ml_ads_sales"
    assert mod.detect(content, "x.csv") is False
    # Os outros leitores não podem reclamar este arquivo (o gasto ou a receita seriam contados duas vezes).
    assert ml_campaign_summary_report.detect(content, "x.xlsx") is False
    assert ml_campaign_report.detect(content, "x.xlsx") is False
    assert ml_ads_report.parse_ml_ads_workbook.__name__  # o leitor de Ads por anúncio exige impressões e cliques
    with pytest.raises(ml_ads_report.MlAdsReportError):
        ml_ads_report.parse_ml_ads_workbook(content, file_name="x.xlsx")


def test_the_other_ads_reports_are_not_taken_for_this_one() -> None:
    summary = summary_workbook([summary_row()])
    assert mod.detect(summary, "campanha.xlsx") is False
    assert service.detect(summary, "campanha.xlsx") == "ml_campaign_summary"


def test_it_is_no_longer_listed_as_a_report_the_app_does_not_read() -> None:
    from backend.app.imports import report_catalog

    assert report_catalog.identify(workbook([pair()]), "vendas.xlsx") is None
    assert any(item["kind"] == "ml_ads_sales" and item["name"] == "Vendas por publicidade" for item in report_catalog.SUPPORTED)


# --------------------------------------------------------------------------- leitura

def test_reads_every_pair_and_flags_when_the_sold_ad_is_the_sponsored_one() -> None:
    report = mod.parse(workbook([
        pair("Camp A", "MLB1000000001", "MLB1000000001", 3, 150.5),
        pair("Camp A", "MLB1000000001", "MLB1000000002", 1, 40.0),
        pair("Camp B", "1000000003", "MLB1000000003", 2, 99.9),     # só dígitos de um lado e MLB do outro: o mesmo anúncio
    ]), "vendas.xlsx")
    assert (report.period_start.isoformat(), report.period_end.isoformat()) == ("2026-11-02", "2026-11-08")
    assert [(r["campaign_name"], r["same_listing"], r["orders"], r["revenue"]) for r in report.rows] == [
        ("Camp A", True, "3", "150.50"), ("Camp A", False, "1", "40.00"), ("Camp B", True, "2", "99.90")]
    first = report.rows[0]
    assert first["sponsored_status"] == "Ativo" and first["sold_title"] == "Título MLB1000000001"
    assert first["natural_key"] == "Camp A|MLB1000000001|MLB1000000001|2026-11-02|2026-11-08"
    assert report.rows_read == 3 and report.quarantine == []


def test_summary_splits_revenue_between_the_same_ad_and_other_ads() -> None:
    report = mod.parse(workbook([pair(revenue=600.0), pair(sold="MLB1000000002", revenue=400.0, orders=2)]), "v.xlsx")
    summary = mod.summary(report)
    assert summary["detected"] == "ml_ads_sales" and summary["period"] == {"from": "2026-11-02", "to": "2026-11-08"}
    assert (summary["rows_valid"], summary["campaigns"], summary["sponsored_ads"], summary["sold_ads"]) == (2, 1, 1, 2)
    assert (summary["orders"], summary["attributed_revenue"]) == (5, "1000.00")
    assert (summary["same_listing_revenue"], summary["other_listing_revenue"], summary["same_listing_share_pct"]) == ("600.00", "400.00", "60.0")
    assert any("não é lucro" in w for w in summary["warnings"])


def test_bad_rows_go_to_quarantine_with_a_reason_and_do_not_move_the_totals() -> None:
    report = mod.parse(workbook([
        pair(revenue=100.0),
        pair(sponsored=""),                                          # sem o número do anúncio patrocinado
        pair(sold=None),
        pair(sponsored="MLB1000000009", orders=-1),                  # vendas negativas
        pair(sponsored="MLB1000000008", revenue="n/d"),              # receita que não é número
        pair(sponsored="MLB1000000007", orders=1.5),                 # vendas fracionadas
        pair(sponsored="MLB1000000006", start="31-nov-2026"),        # data que não existe
    ]), "v.xlsx")
    assert [r["revenue"] for r in report.rows] == ["100.00"]
    assert [q["reason_code"] for q in report.quarantine] == [
        "anuncio_ausente", "anuncio_ausente", "valor_invalido", "valor_invalido", "valor_invalido",
        "periodo_ilegivel"]
    assert all(q["message"] for q in report.quarantine)
    summary = mod.summary(report)
    assert summary["rows_read"] == 7 and summary["rows_valid"] == 1 and summary["rows_quarantined"] == 6
    assert summary["attributed_revenue"] == "100.00" and any("6 linha(s) em quarentena" in w for w in summary["warnings"])


def test_monthly_blocks_are_all_read_and_overlaps_are_refused() -> None:
    """O export mensal repete os pares mês a mês: cada bloco entra no seu período, sem quarentena."""
    report = mod.parse(workbook([
        pair(revenue=100.0),
        pair(start="01-out-2026", end="31-out-2026", revenue=50.0),
    ]), "v.xlsx")
    assert [(r["period_start"], r["period_end"]) for r in report.rows] == [
        ("2026-11-02", "2026-11-08"), ("2026-10-01", "2026-10-31")]
    assert (report.period_start.isoformat(), report.period_end.isoformat()) == ("2026-10-01", "2026-11-08")
    assert mod.summary(report)["periods"] == [
        {"from": "2026-10-01", "to": "2026-10-31"}, {"from": "2026-11-02", "to": "2026-11-08"}]
    assert mod.summary(report)["attributed_revenue"] == "150.00"
    with pytest.raises(mod.MlAdsSalesError, match="sobrepõem"):
        mod.parse(workbook([pair(), pair(start="05-nov-2026", end="10-nov-2026")]), "v.xlsx")


def test_a_repeated_pair_is_summed_so_no_revenue_is_lost() -> None:
    report = mod.parse(workbook([pair(orders=2, revenue=100.0), pair(orders=1, revenue=50.25), pair(sold="MLB1000000002")]), "v.xlsx")
    assert len(report.rows) == 2
    merged = report.rows[0]
    assert (merged["orders"], merged["revenue"], merged["duplicate_rows"]) == ("3", "150.25", 1)
    summary = mod.summary(report)
    assert summary["attributed_revenue"] == "300.25" and any("somadas" in w for w in summary["warnings"])
    assert service._profile(report)["rows"]["merged"] == 1


def test_a_typed_total_row_is_a_check_not_data() -> None:
    report = mod.parse(workbook([pair(revenue=100.0)], totals_row=True), "v.xlsx")
    assert [r["revenue"] for r in report.rows] == ["100.00"] and report.quarantine == [] and report.total_rows == 1
    assert any("total" in note.lower() for note in report.notes)


def test_the_totals_row_of_an_excel_table_stays_out() -> None:
    report = mod.parse(workbook([pair(revenue=100.0), pair(sold="MLB1000000002", revenue=50.0)], table=True, totals_row=True), "v.xlsx")
    assert [r["revenue"] for r in report.rows] == ["100.00", "50.00"]
    assert any("linha de totais" in note for note in report.notes)


def test_missing_columns_and_empty_reports_are_explained() -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Relatório de vendas"
    ws.append(HEADER[:8])   # sem vendas e receita
    buffer = io.BytesIO()
    wb.save(buffer)
    with pytest.raises(mod.MlAdsSalesError, match="Colunas ausentes"):
        mod.parse(buffer.getvalue(), "v.xlsx")
    with pytest.raises(mod.MlAdsSalesError, match="período válido"):
        mod.parse(workbook([pair(start="31-nov-2026")]), "v.xlsx")
    with pytest.raises(mod.MlAdsSalesError, match="Não é o relatório"):
        mod.parse(summary_workbook([summary_row()]), "campanha.xlsx")


# --------------------------------------------------------------------------- publicação

def test_commit_publishes_the_pairs_once_and_reads_them_back(store: LocalStore) -> None:
    content = workbook([pair(revenue=600.0), pair(sold="MLB1000000002", revenue=400.0, orders=2)])
    first = commit(store, content)
    assert first["kind"] == "ml_ads_sales" and first["rows_valid"] == 2 and first["idempotent"] is False
    assert commit(store, content)["idempotent"] is True                      # o mesmo arquivo de novo não duplica
    rows = store.list_ads_sales(WS, PROFILE)
    assert sorted(r["revenue"] for r in rows) == ["400.00", "600.00"]
    batch = store.get_import_batch(first["batch_id"], WS)
    assert batch and batch["dataset_type"] == "ml_ads_sales" and batch["status"] == "active"
    assert store.list_fact_periods(WS, PROFILE, "ml_ads_sales")[0]["period_start"] == "2026-11-02"


def test_preview_checks_the_revenue_against_the_campaign_report(store: LocalStore) -> None:
    content = workbook([pair("Camp A", revenue=250.0), pair("Camp A", sold="MLB1000000002", revenue=150.0, orders=1)])
    none_yet = preview(store, content)["check_against_campaigns"]
    assert none_yet["status"] == "sem_base" and "relatório de campanha" in none_yet["message"]

    service.commit(store, summary_workbook([summary_row("Camp A", "2026-11-02", "2026-11-08", revenue="400.00")]),
                   "campanha.xlsx", workspace_id=WS, profile_id=PROFILE, principal_id="teste")
    match = preview(store, content)["check_against_campaigns"]
    assert (match["status"], match["campaigns_compared"], match["campaigns_matching"], match["difference"]) == ("confere", 1, 1, "0.00")

    off = preview(store, workbook([pair("Camp A", revenue=250.0), pair("Camp A", sold="MLB1000000002", revenue=100.0)]))["check_against_campaigns"]
    assert off["status"] == "diverge" and Decimal(off["difference"]) == Decimal("-50.00")
    assert off["worst"] == {"campaign": "Camp A", "difference": "-50.00"}

    other = preview(store, workbook([pair("Camp Z", revenue=400.0)]))["check_against_campaigns"]
    assert other["status"] == "diverge" and other["campaigns_only_in_file"] == ["Camp Z"]
    assert other["campaigns_only_in_campaign_report"] == ["Camp A"]


def test_overlapping_periods_are_blocked_so_the_revenue_is_not_counted_twice(store: LocalStore) -> None:
    commit(store, workbook([pair(start="01-nov-2026", end="14-nov-2026", revenue=100.0)]))
    clash = workbook([pair(start="10-nov-2026", end="20-nov-2026", revenue=60.0)])
    shown = preview(store, clash)
    assert "contaria a receita em dobro" in shown["blocking"]
    assert shown["changes"]["conflicting_periods"][0]["from"] == "2026-11-01"
    with pytest.raises(service.MlReportError, match="em dobro"):
        commit(store, clash, "outro.xlsx")
    assert [r["revenue"] for r in store.list_ads_sales(WS, PROFILE)] == ["100.00"]


def test_a_month_to_date_export_replaces_the_shorter_one(store: LocalStore) -> None:
    commit(store, workbook([pair(start="01-nov-2026", end="07-nov-2026", revenue=100.0)]), "semana1.xlsx")
    longer = workbook([pair(start="01-nov-2026", end="14-nov-2026", revenue=260.0)])
    assert preview(store, longer)["changes"]["replaces_periods"] == [{"from": "2026-11-01", "to": "2026-11-07"}]
    result = commit(store, longer, "semana2.xlsx")
    assert result["replaced"] == [{"from": "2026-11-01", "to": "2026-11-07"}]
    assert [(r["period_end"], r["revenue"]) for r in store.list_ads_sales(WS, PROFILE)] == [("2026-11-14", "260.00")]


def test_exporting_the_same_period_again_replaces_the_previous_version_whole(store: LocalStore) -> None:
    """O Mercado Livre revisa a atribuição de período fechado; a versão nova vale e nenhuma linha fica em dobro."""
    commit(store, workbook([pair(revenue=100.0), pair(sold="MLB1000000002", revenue=40.0)]), "a.xlsx")
    new = workbook([pair(revenue=120.0), pair(sold="MLB1000000002", revenue=40.0)])
    assert preview(store, new)["changes"]["replaces_periods"] == [{"from": "2026-11-02", "to": "2026-11-08"}]
    result = commit(store, new, "b.xlsx")
    assert result["replaced"] == [{"from": "2026-11-02", "to": "2026-11-08"}]
    assert sorted(r["revenue"] for r in store.list_ads_sales(WS, PROFILE)) == ["120.00", "40.00"]


def test_a_campaign_renamed_between_exports_does_not_double_the_revenue(store: LocalStore) -> None:
    """Outro nome é outra chave: sem substituir o período inteiro, as duas versões somariam a mesma receita."""
    commit(store, workbook([pair("Camp Antiga", revenue=100.0), pair("Camp Antiga", sold="MLB1000000002", revenue=40.0)]), "a.xlsx")
    commit(store, workbook([pair("Camp Nova", revenue=100.0), pair("Camp Nova", sold="MLB1000000002", revenue=40.0)]), "b.xlsx")
    rows = store.list_ads_sales(WS, PROFILE)
    assert len(rows) == 2 and {r["campaign_name"] for r in rows} == {"Camp Nova"}
    assert sum(Decimal(r["revenue"]) for r in rows) == Decimal("140.00")


def test_two_different_periods_stay_side_by_side(store: LocalStore) -> None:
    commit(store, workbook([pair(start="01-out-2026", end="07-out-2026", revenue=10.0)]), "a.xlsx")
    commit(store, workbook([pair(start="01-nov-2026", end="07-nov-2026", revenue=20.0)]), "b.xlsx")
    assert sorted((r["period_end"], r["revenue"]) for r in store.list_ads_sales(WS, PROFILE)) == [("2026-10-07", "10.00"), ("2026-11-07", "20.00")]


def test_a_monthly_file_publishes_every_block_and_checks_all_of_them(store: LocalStore) -> None:
    """Um arquivo com outubro e novembro publica os dois blocos e confere a receita contra os dois meses do relatório."""
    service.commit(store, summary_workbook([
        summary_row("Camp A", "2026-10-01", "2026-10-31", revenue="60.00", drev="60.00", irev="0.00"),
        summary_row("Camp A", "2026-11-02", "2026-11-08", revenue="40.00", drev="40.00", irev="0.00"),
    ]), "campanha.xlsx", workspace_id=WS, profile_id=PROFILE, principal_id="teste")
    content = workbook([pair(start="01-out-2026", end="31-out-2026", revenue=60.0), pair(revenue=40.0)])

    shown = preview(store, content)
    assert shown["check_against_campaigns"]["status"] == "confere"
    assert shown["periods"] == [{"from": "2026-10-01", "to": "2026-10-31"}, {"from": "2026-11-02", "to": "2026-11-08"}]

    result = commit(store, content)
    assert result["rows_valid"] == 2
    assert sorted((r["period_start"], r["period_end"], r["revenue"]) for r in store.list_ads_sales(WS, PROFILE)) == [
        ("2026-10-01", "2026-10-31", "60.00"), ("2026-11-02", "2026-11-08", "40.00")]
    assert [p["period_start"] for p in store.list_fact_periods(WS, PROFILE, "ml_ads_sales")] == ["2026-10-01", "2026-11-02"]



    """Campanha renomeada no Mercado Ads (nome antigo → atual): a leitura e a conferência usam o nome atual nos dois lados."""
    store.save_ads_settings(workspace_id=WS, profile_id=PROFILE, name=store.CAMPAIGN_PREVIOUS,
                            items=[{"scope_key": "Camp Antiga", "value": "Camp A"}], author="teste")
    service.commit(store, summary_workbook([summary_row("Camp A", "2026-11-02", "2026-11-08", revenue="400.00")]),
                   "campanha.xlsx", workspace_id=WS, profile_id=PROFILE, principal_id="teste")
    content = workbook([pair("Camp Antiga", revenue=400.0, orders=2)])
    assert preview(store, content)["check_against_campaigns"]["status"] == "confere"
    commit(store, content)
    rows = store.list_ads_sales(WS, PROFILE)
    assert [(r["campaign_name"], r["campaign_name_original"]) for r in rows] == [("Camp A", "Camp Antiga")]


# --------------------------------------------------------------------------- API

@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, store: LocalStore) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_api_previews_and_publishes_the_report(client: TestClient) -> None:
    content = workbook([pair(revenue=600.0), pair(sold="MLB1000000002", revenue=400.0, orders=2)])
    shown = client.post("/api/v1/ml-reports/preview", files={"file": ("vendas.xlsx", content)}).json()
    assert shown["detected"] == "ml_ads_sales" and shown["label"] == "Vendas por publicidade"
    assert shown["export_path"] == "Mercado Ads › Relatórios › Vendas por publicidade"
    assert shown["profile"]["rows"] == {"read": 2, "valid": 2, "quarantined": 0, "merged": 0}
    done = client.post("/api/v1/ml-reports/commit", files={"file": ("vendas.xlsx", content)}, data={"confirm": "true"})
    assert done.status_code == 201 and done.json()["kind"] == "ml_ads_sales"
    refused = client.post("/api/v1/ml-reports/commit", files={"file": ("vendas.xlsx", content)}, data={"confirm": "false"})
    assert refused.status_code == 422


# --------------------------------------------------------------------------- Laboratório SQL

def test_lab_table_and_ready_queries_see_the_published_pairs(store: LocalStore) -> None:
    commit(store, workbook([
        pair("Camp A", "MLB1000000001", "MLB1000000001", 3, 600.0),
        pair("Camp A", "MLB1000000001", "MLB1000000002", 2, 400.0),
        pair("Camp B", "MLB1000000005", "MLB1000000005", 1, 100.0),
    ]))
    lab_service.clear_cache()
    by_campaign = lab_service.run_query(store, WS, PROFILE, lab_queries.BY_ID["ads_receita_propria_vs_outros"]["sql"], 100)
    names = [c["name"] for c in by_campaign["columns"]]
    rows = {r[0]: dict(zip(names, r, strict=True)) for r in by_campaign["rows"]}
    assert (rows["Camp A"]["receita_atribuida"], rows["Camp A"]["receita_do_proprio_anuncio"],
            rows["Camp A"]["receita_de_outros_anuncios"], rows["Camp A"]["pct_de_outros_anuncios"]) == ("1000.00", "600.00", "400.00", 40.0)
    assert rows["Camp B"]["receita_de_outros_anuncios"] is None            # sem venda de outro anúncio: ausente, não zero
    pulls = lab_service.run_query(store, WS, PROFILE, lab_queries.BY_ID["ads_anuncios_que_vendem_outros"]["sql"], 100)
    assert [(r[0], r[2], r[3]) for r in pulls["rows"]] == [("MLB1000000001", 1, "400.00")]
    catalog = lab_service.catalog(store, WS, PROFILE)
    table = next(t for t in catalog["tables"] if t["name"] == "ads_vendas_publicidade")
    columns = {c["name"]: c["aggregation"] for c in table["columns"]}
    assert table["rows"] == 3 and columns["receita"] == "soma" and columns["pedidos"] == "soma"
    assert columns["anuncio_patrocinado_num"] == "chave" and columns["anuncio_vendido"] == "chave"


def test_the_ready_queries_run_on_an_empty_table() -> None:
    db = lab_sql.LabDatabase({}, data_version="vazio")
    for name in ("ads_receita_propria_vs_outros", "ads_anuncios_que_vendem_outros"):
        assert db.query(lab_queries.BY_ID[name]["sql"])["rows"] == []
