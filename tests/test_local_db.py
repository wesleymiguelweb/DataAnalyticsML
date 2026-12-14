"""Testes da persistência local (ADR 0002)."""

import sqlite3
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from backend.app.analytics.ads_metrics_service import (
    AdsMetricDuplicateError,
    AdsMetricsService,
)
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import SCHEMA_VERSION, LocalStore
from backend.app.domain.models import AttributionRule


def test_profile_survives_new_store_instance(tmp_path) -> None:
    first = LocalStore(tmp_path / "app.db")
    first.initialize()
    profile = CompanyProfile(
        tax_regime="lucro_real",
        effective_tax_rate_percent=Decimal("25.00"),
        monthly_fixed_cost=Decimal("12000.00"),
        min_margin_guardrail_percent=Decimal("8.00"),
        updated_at=datetime.now(UTC),
    )
    first.save_company_profile(profile)

    second = LocalStore(tmp_path / "app.db")
    second.initialize()
    loaded = second.load_company_profile()

    assert loaded is not None
    assert loaded.tax_regime == "lucro_real"
    assert loaded.effective_tax_rate_percent == Decimal("25.00")
    assert loaded.monthly_fixed_cost == Decimal("12000.00")
    assert loaded.updated_at is not None


def test_analysis_runs_are_append_only(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    payload = {
        "analysis_id": "run-abc",
        "query_fingerprint": "abc123",
        "analysis_type": "descriptive",
        "template_id": "seller_economics_overview",
        "calculated_at": "2026-11-24T12:00:00+00:00",
        "totals": {"net_sales": "100.00"},
    }
    store.save_analysis_run("run-abc", payload)
    store.save_analysis_run("run-abc", {**payload, "totals": {"net_sales": "999.00"}})

    other = LocalStore(tmp_path / "app.db")
    assert other.get_analysis_run("run-abc")["totals"]["net_sales"] == "100.00"
    assert [item["analysis_id"] for item in other.list_analysis_runs()] == ["run-abc"]


def test_schema_version_is_recorded(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    with store._connect() as connection:
        row = connection.execute("SELECT version FROM local_schema_meta").fetchone()
    assert row["version"] == SCHEMA_VERSION


def test_a_new_database_is_not_copied_before_the_first_initialize(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    assert store.schema_version_on_disk() is None  # ainda não existe arquivo
    store.initialize()
    assert store.schema_version_on_disk() == SCHEMA_VERSION
    # Banco recém-criado não tem o que preservar: nenhuma cópia é gravada.
    assert not (tmp_path / "pre-upgrade").exists()


def test_the_database_is_copied_before_a_schema_upgrade(tmp_path) -> None:
    """Quem atualiza o sistema recebe a migração junto; sem a cópia não há volta."""
    db_path = tmp_path / "app.db"
    store = LocalStore(db_path)
    store.initialize()
    store.save_company_profile(CompanyProfile(effective_tax_rate_percent=Decimal("7.50")))

    with sqlite3.connect(db_path) as connection:  # finge um banco gravado por uma versão anterior
        connection.execute("UPDATE local_schema_meta SET version = '1.0.0-antiga'")
    assert store.schema_version_on_disk() == "1.0.0-antiga"

    store.initialize()
    assert store.schema_version_on_disk() == SCHEMA_VERSION

    copies = sorted((tmp_path / "pre-upgrade").glob("*.db"))
    assert len(copies) == 1, copies
    assert "1.0.0-antiga" in copies[0].name

    # A cópia é um banco válido, com a versão antiga e os dados de antes da migração.
    check = sqlite3.connect(f"file:{copies[0]}?mode=ro", uri=True)
    try:
        assert check.execute(
            "SELECT version FROM local_schema_meta ORDER BY applied_at DESC LIMIT 1"
        ).fetchone()[0] == "1.0.0-antiga"
        assert check.execute("SELECT COUNT(*) FROM company_profile").fetchone()[0] == 1
    finally:
        check.close()


def test_the_audit_trail_has_an_index_for_the_newest_first_reading(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    with store._connect() as connection:
        plan = connection.execute(
            "EXPLAIN QUERY PLAN SELECT * FROM audit_log ORDER BY created_at DESC, audit_id DESC LIMIT 50"
        ).fetchall()
    # Com índice o SQLite percorre a ordem já gravada; sem ele, ordena a tabela toda.
    assert any("idx_audit_log_created" in str(tuple(row)) for row in plan), [tuple(r) for r in plan]


def test_pruning_the_audit_trail_is_off_by_default_and_respects_the_cut(tmp_path) -> None:
    store = LocalStore(tmp_path / "app.db")
    store.initialize()
    old = (datetime.now(UTC) - timedelta(days=400)).isoformat()
    recent = (datetime.now(UTC) - timedelta(days=10)).isoformat()
    with store._connection() as connection:
        for index, moment in ((1, old), (2, recent)):
            connection.execute(
                "INSERT INTO audit_log(audit_id, principal, action, entity_type, created_at) "
                "VALUES (?, 'teste', 'acao', 'entidade', ?)",
                (f"evento-{index}", moment),
            )

    assert store.prune_audit_log(0) == 0  # desligado: guarda tudo
    assert store.prune_audit_log(-1) == 0
    with store._connect() as connection:
        assert connection.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0] == 2

    assert store.prune_audit_log(365) == 1  # só o de 400 dias sai
    with store._connect() as connection:
        remaining = [row["audit_id"] for row in connection.execute("SELECT audit_id FROM audit_log")]
    assert remaining == ["evento-2"]


def test_the_copy_goes_to_the_configured_backup_folder(tmp_path, monkeypatch) -> None:
    backups = tmp_path / "fora-do-projeto"
    monkeypatch.setenv("DASH_BACKUP_DIR", str(backups))
    db_path = tmp_path / "app.db"
    store = LocalStore(db_path)
    store.initialize()
    with sqlite3.connect(db_path) as connection:
        connection.execute("UPDATE local_schema_meta SET version = '1.0.0-antiga'")
    store.initialize()
    assert sorted(p.name for p in backups.glob("*.db"))  # ficou junto dos backups automáticos
    assert not (tmp_path / "pre-upgrade").exists()


def test_ads_metrics_survive_new_service_and_store_instance(tmp_path) -> None:
    db_path = tmp_path / "app.db"
    first_store = LocalStore(db_path)
    first_store.initialize()
    first_service = AdsMetricsService(store=first_store)
    first_service.build_daily(
        workspace_id="ws_a",
        profile_id="profile_a",
        data_source_id="ads_export_nov",
        metric_grain="campaign",
        entity_id="campaign_1",
        fact_date=datetime(2026, 11, 23).date(),
        impressions=1250,
        clicks=42,
        spend=Decimal("84.35"),
        total_attributed_revenue=Decimal("901.20"),
        total_attributed_units=9,
        currency="BRL",
        campaign_id="campaign_1",
        attribution_window_days=14,
        attribution_rule=AttributionRule.LAST_CLICK,
    )

    second_store = LocalStore(db_path)
    second_store.initialize()
    second_service = AdsMetricsService(store=second_store)
    facts = second_service.list_daily(
        workspace_id="ws_a", profile_id="profile_a", campaign_id="campaign_1"
    )

    assert len(facts) == 1
    assert facts[0].spend == Decimal("84.35")
    assert facts[0].total_attributed_revenue == Decimal("901.20")
    assert facts[0].attribution_rule is AttributionRule.LAST_CLICK
    assert facts[0].date.isoformat() == "2026-11-23"


def test_ads_metrics_natural_key_is_atomic_and_workspace_scoped(tmp_path) -> None:
    db_path = tmp_path / "app.db"
    store_a = LocalStore(db_path)
    store_a.initialize()
    store_b = LocalStore(db_path)
    store_b.initialize()
    first = AdsMetricsService(store=store_a)
    second = AdsMetricsService(store=store_b)

    def record(workspace_id: str, source_id: str = "source") -> None:
        first_or_second = first if source_id == "source" else second
        first_or_second.build_daily(
            workspace_id=workspace_id,
            profile_id="profile",
            data_source_id=source_id,
            metric_grain="campaign",
            entity_id="campaign_1",
            fact_date=datetime(2026, 11, 23).date(),
            impressions=100,
            clicks=5,
            spend=Decimal("10.00"),
            total_attributed_revenue=Decimal("50.00"),
            campaign_id="campaign_1",
            attribution_window_days=14,
            attribution_rule=AttributionRule.LAST_CLICK,
        )

    record("ws_a")
    record("ws_b")
    try:
        record("ws_a")
    except AdsMetricDuplicateError:
        pass
    else:
        raise AssertionError("A chave natural duplicada deveria ser rejeitada.")

    assert len(second.list_daily(workspace_id="ws_a", profile_id="profile")) == 1
    assert len(second.list_daily(workspace_id="ws_b", profile_id="profile")) == 1
