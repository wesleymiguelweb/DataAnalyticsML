"""ADR 0019: o banco não guarda informação obsoleta (versão superada, lote revertido, mesmo arquivo republicado)."""

from __future__ import annotations

import json
import sqlite3
from datetime import date
from pathlib import Path

import pytest

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_reports_service as service
from backend.app.imports.report_hints import ReportHints
from backend.app.main import app
from tests.test_listing_performance import SAMPLE
from tests.test_listing_performance import xlsx as listing_xlsx
from tests.test_listing_prices import line
from tests.test_listing_prices import sheet as prices_sheet
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_traffic_report import daily_xlsx
from tests.test_treated_tables import treat

WS, PROFILE = "ws_principal", "loja_oficial"


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    s = LocalStore(tmp_path / "obsoleto.db")
    s.initialize()
    monkeypatch.setattr(app.state, "local_store", s, raising=False)
    return s


def commit(store: LocalStore, content: bytes, name: str, hints: ReportHints | None = None) -> dict:
    return service.commit(store, content, name, workspace_id=WS, profile_id=PROFILE, principal_id="t", hints=hints)


def count(store: LocalStore, sql: str, *params: object) -> int:
    with sqlite3.connect(store.db_path) as db:
        return int(db.execute(sql, params).fetchone()[0])


def batch(store: LocalStore, batch_id: str) -> dict:
    found = store.get_import_batch(batch_id, WS) or {}
    return {**found, "manifest": json.loads(found.get("manifest") or "{}")}


def test_newer_export_of_the_same_days_leaves_one_version_per_day(store: LocalStore) -> None:
    first = commit(store, daily_xlsx(date(2026, 11, 1), date(2026, 11, 10)), "Relatorio_desempenho_do_produt.xlsx")
    second = commit(store, daily_xlsx(date(2026, 11, 5), date(2026, 11, 12), visits=2000),
                    "Relatorio_desempenho_do_produt_2.xlsx")
    # 1–10 e 5–12: guardados 12 dias, não 18 linhas. O dia 10 do primeiro (dia da exportação, parcial) também saiu.
    assert count(store, "SELECT count(*) FROM silver_facts WHERE dataset_type = 'ml_traffic'") == 12
    days = {r["period_date"]: r for r in store.list_traffic(WS, PROFILE, "day", "2026-11-01", "2026-11-12")}
    assert len(days) == 12 and days["2026-11-06"]["visits_unique"] == "2000"
    old = batch(store, first["batch_id"])
    assert old["status"] == "active" and old["manifest"]["facts_replaced"] == 6
    assert old["manifest"]["replaced_by"] == second["batch_id"]


def test_same_file_with_corrected_period_retires_the_wrong_batch_entirely(store: LocalStore) -> None:
    content = treat(listing_xlsx(SAMPLE), "Relatório", 6)  # base tratada: sem título, sem data no nome
    wrong = commit(store, content, "minha_base.xlsx",
                   ReportHints(period_start=date(2026, 9, 30), period_end=date(2026, 10, 30)))
    right = commit(store, content, "minha_base.xlsx",
                   ReportHints(period_start=date(2026, 10, 31), period_end=date(2026, 11, 30)))
    assert right["batch_id"] != wrong["batch_id"]
    retired = batch(store, wrong["batch_id"])
    assert retired["status"] == "superseded" and retired["manifest"]["superseded_by"] == right["batch_id"]
    assert retired["manifest"]["purged"]["fatos"] > 0
    # Do período errado não sobra nada; só o certo está guardado.
    assert count(store, "SELECT count(*) FROM silver_facts WHERE batch_id = ?", wrong["batch_id"]) == 0
    periods = {json.loads(p)["period_start"] for (p,) in sqlite3.connect(store.db_path).execute(
        "SELECT payload FROM silver_facts WHERE dataset_type = 'ml_listing_performance'")}
    assert periods == {"2026-10-31"}


def test_rollback_deletes_the_batch_data_and_keeps_only_the_record(store: LocalStore) -> None:
    published = commit(store, daily_xlsx(date(2026, 11, 1), date(2026, 11, 10)), "Relatorio_desempenho_do_produt.xlsx")
    assert count(store, "SELECT count(*) FROM silver_facts WHERE batch_id = ?", published["batch_id"]) == 10
    assert store.rollback_import_batch(published["batch_id"], WS, "arquivo errado")
    assert count(store, "SELECT count(*) FROM silver_facts WHERE batch_id = ?", published["batch_id"]) == 0
    record = batch(store, published["batch_id"])
    assert record["status"] == "rolled_back" and record["manifest"]["rollback_reason"] == "arquivo errado"
    assert record["manifest"]["purged"]["fatos"] == 10


def test_longer_ads_report_deletes_the_shorter_one_it_replaces(store: LocalStore) -> None:
    week = commit(store, ads_period(date(2026, 11, 1), date(2026, 11, 7), ads_row(
        "Campanha A", "MLB1", spend="70.00", revenue="200.00", direct_revenue="200.00", indirect_revenue="0")),
        "ads_semana.xlsx")
    ads_rows = "SELECT count(*) FROM ads_metrics_daily WHERE json_extract(payload, '$.import_batch_id') = ?"
    assert count(store, ads_rows, week["batch_id"]) == 1
    month = commit(store, ads_period(date(2026, 11, 1), date(2026, 11, 30), ads_row(
        "Campanha A", "MLB1", spend="300.00", revenue="900.00", direct_revenue="900.00", indirect_revenue="0")),
        "ads_mes.xlsx")
    assert month["replaced"] == [{"from": "2026-11-01", "to": "2026-11-07"}]
    assert count(store, ads_rows, week["batch_id"]) == 0 and count(store, ads_rows, month["batch_id"]) == 1


def test_price_history_is_not_obsolete_but_a_same_day_recapture_is(store: LocalStore) -> None:
    commit(store, prices_sheet([line("MLB1000001", "24.9", "19.92")]), "Anuncios-2026_12_01-09_00.xlsx")
    commit(store, prices_sheet([line("MLB1000001", "25.9", "19.92")]), "Anuncios-2026_12_05-09_00.xlsx")
    commit(store, prices_sheet([line("MLB1000001", "26.9", "19.92")]), "Anuncios-2026_12_05-18_00.xlsx")
    rows = [json.loads(p) for (p,) in sqlite3.connect(store.db_path).execute(
        "SELECT payload FROM silver_facts WHERE dataset_type = 'ml_listing_prices'")]
    # dias diferentes são histórico (o retrato de cada janela); a recaptura do mesmo dia substitui
    assert sorted((r["captured_at"][:10], r["price"]) for r in rows) == [("2026-12-01", "24.9"), ("2026-12-05", "26.9")]


def test_space_of_deleted_data_goes_back_to_disk(store: LocalStore) -> None:
    published = commit(store, daily_xlsx(date(2025, 12, 1), date(2026, 11, 30)), "Relatorio_desempenho_do_produt.xlsx")
    with sqlite3.connect(store.db_path) as db:  # engorda o lote para o arquivo ter o que devolver
        db.execute("UPDATE silver_facts SET payload = json_set(payload, '$.lastro', ?) WHERE batch_id = ?",
                   ("x" * 20_000, published["batch_id"]))
    before = store.db_path.stat().st_size
    assert store.rollback_import_batch(published["batch_id"], WS, "teste")  # já compacta quando compensa
    assert store.db_path.stat().st_size < before / 2
    assert store.compact_if_worth() is False  # nada mais a devolver


def test_repeated_key_inside_one_file_is_not_an_old_version(store: LocalStore) -> None:
    # Duas linhas de mesma chave no mesmo lote não são versões uma da outra: a limpeza não apaga nenhuma, e o
    # manifesto registra a repetição (o leitor do arquivo deveria ter juntado ou recusado).
    def fact(row: int, spend: str) -> dict:
        return {"fact_id": f"f{row}", "grain": "campaign_week_placement", "entity_id": "C", "fact_date": "2026-11-08",
                "source_row": row, "payload": {"natural_key": "C|2026-11-02|2026-11-08|Busca|Topo", "spend": spend}}

    store.publish_import_batch(
        batch_id="b1", workspace_id=WS, profile_id=PROFILE, data_source_id="s", dataset_type="ml_campaign_placement",
        file_hash="h1", rows_total=2, rows_valid=2, rows_quarantined=0, committed_at="2026-12-01T00:00:00+00:00",
        manifest={}, facts=[fact(2, "42.31"), fact(3, "0")], quarantine=[],
        audit={"audit_id": "a1", "principal": "t", "action": "x", "entity_type": "batch", "entity_id": "b1",
               "after": {}, "reason": "t"},
    )
    assert count(store, "SELECT count(*) FROM silver_facts WHERE batch_id = 'b1'") == 2
    assert batch(store, "b1")["manifest"]["duplicate_keys_in_batch"] == 1
    assert "facts_replaced" not in batch(store, "b1")["manifest"]


def test_corrected_export_day_is_not_lost_when_the_same_file_is_republished(store: LocalStore) -> None:
    # Base de tráfego tratada (sem título): o período é informado. Com o fim errado (11/11), o dia 10 parece completo;
    # com o fim certo (10/11), ele é o dia da exportação, incompleto. A versão "completa" era do mesmo arquivo e sai
    # na publicação: o dia 10 tem de ficar, marcado como incompleto, e não sumir.
    from tests.test_ml_traffic_report import daily_xlsx as traffic_xlsx

    content = treat(traffic_xlsx(date(2026, 11, 1), date(2026, 11, 10)), "Produto", 6)
    commit(store, content, "minha_base.xlsx", ReportHints(period_start=date(2026, 11, 1), period_end=date(2026, 11, 11)))
    commit(store, content, "minha_base.xlsx", ReportHints(period_start=date(2026, 11, 1), period_end=date(2026, 11, 10)))
    days = {r["period_date"]: r for r in store.list_traffic(WS, PROFILE, "day", "2026-11-01", "2026-11-30")}
    assert len(days) == 10 and days["2026-11-10"]["partial"] is True
