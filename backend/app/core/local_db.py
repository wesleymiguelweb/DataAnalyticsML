"""Persistência local-first em SQLite (perfil local, não produção).

Uso restrito ao modo local descrito na ADR 0002. O perfil hosteado continua com
PostgreSQL + Alembic. Nenhuma linha financeira é apagada: correções geram nova
versão e execuções são append-only.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import secrets
import sqlite3
import zipfile
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any, ClassVar

from backend.app.company.profile import CompanyProfile
from backend.app.core.request_scope import cache_suffix, current_period, flag_truncated
from backend.app.core.runtime import backup_dir

logger = logging.getLogger(__name__)

SCHEMA_VERSION = "1.15.0"
DEFAULT_DB_PATH = Path(__file__).resolve().parents[3] / "data" / "sqlite" / "app.db"
#: Retenção do cache analítico. A chave já carrega a versão dos dados; a retenção só impede que
#: leituras de versões antigas fiquem no arquivo para sempre.
CACHE_RETENTION_DAYS = 3

#: Tabelas que mudam o resultado de uma leitura analítica, com o carimbo a consultar quando a linha
#: é editada no lugar e se vale contar linhas (só onde apagar é permitido, para detectar exclusão).
_FINGERPRINT_TABLES: tuple[tuple[str, str | None, bool], ...] = (
    ("analyses", "updated_at", True),
    ("analysis_runs", None, True),
    ("import_batches", "committed_at", True),
    ("targets", None, True),
    ("guardrails", None, True),
    ("manual_entries", "created_at", True),
    ("ads_metrics_daily", "created_at", False),
    ("ads_daily_facts", "created_at", False),
    ("organic_daily_facts", "created_at", False),
    ("silver_facts", "created_at", False),
    ("ads_budget_plan", None, True),
    ("ads_action", None, True),
    ("ads_efficiency_target", None, True),
    ("ads_setting", None, True),
    ("budget_state", "updated_at", True),
    ("brand_budget_rule", None, True),
    ("brand_plan", None, True),
    ("brand_plan_line", None, True),
    ("brand_mapping", None, True),
    ("brand_alias", None, True),
    ("decision_status", "updated_at", True),
    ("general_cost", "created_at", True),
    ("weekly_notes", None, True),
    ("company_profile", "updated_at", True),
)


def _table_stamp(
    connection: sqlite3.Connection, table: str, stamp: str | None, count_rows: bool,
) -> str:
    """Carimbo de uma tabela na impressão digital dos dados; tabela ausente conta como vazia.

    O nome da tabela vem da constante `_FINGERPRINT_TABLES`, nunca de entrada do usuário.
    """
    selected = ["COALESCE(MAX(rowid), 0)"]
    if stamp:
        selected.append(f"COALESCE(MAX({stamp}), '')")
    if count_rows:
        selected.append("COUNT(*)")
    try:
        row = connection.execute(f"SELECT {', '.join(selected)} FROM {table}").fetchone()
    except sqlite3.OperationalError:
        return f"{table}:"
    return f"{table}:" + ",".join(str(value) for value in row)


def _resolve_db_path(db_path: Path | None) -> Path:
    if db_path is not None:
        return db_path
    override = os.getenv("LOCAL_DB_PATH")
    return Path(override) if override else DEFAULT_DB_PATH


class LocalStore:
    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = _resolve_db_path(db_path)

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.db_path, timeout=5)
        connection.row_factory = sqlite3.Row
        return connection

    @contextmanager
    def _connection(self):
        connection = self._connect()
        try:
            yield connection
            connection.commit()
        finally:
            connection.close()

    def schema_version_on_disk(self) -> str | None:
        """Versão de schema gravada no arquivo, ou ``None`` se o banco ainda não existe."""
        if not self.db_path.exists():
            return None
        try:
            connection = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True)
        except sqlite3.Error:
            return None
        try:
            has_meta = connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_schema_meta'"
            ).fetchone()
            if not has_meta:
                return None
            row = connection.execute(
                "SELECT version FROM local_schema_meta ORDER BY applied_at DESC LIMIT 1"
            ).fetchone()
            return str(row[0]) if row else None
        except sqlite3.Error:
            return None
        finally:
            connection.close()

    def _snapshot_before_upgrade(self) -> Path | None:
        """Cópia do banco antes de aplicar uma versão de schema diferente da que está no arquivo.

        Quem atualiza o sistema (``git pull`` e abrir de novo) recebe a migração junto; sem
        isto, não existe ponto de retorno se a estrutura nova não servir. Banco novo não gera
        cópia — não há o que preservar. Falha ao copiar não impede o app de subir: as mudanças
        de estrutura são aditivas (``CREATE TABLE IF NOT EXISTS`` e ``ADD COLUMN``), mas fica
        registrada no log.
        """
        previous = self.schema_version_on_disk()
        if previous is None or previous == SCHEMA_VERSION:
            return None
        destination = backup_dir() or self.db_path.parent / "pre-upgrade"
        stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")
        target = destination / f"pre-upgrade-{previous}-{stamp}.db"
        try:
            destination.mkdir(parents=True, exist_ok=True)
            temp = target.with_name(target.name + ".tmp")
            temp.unlink(missing_ok=True)
            source = sqlite3.connect(self.db_path, timeout=5)
            copy = sqlite3.connect(temp)
            try:
                source.backup(copy)
            finally:
                copy.close()
                source.close()
            temp.replace(target)
        except (sqlite3.Error, OSError) as error:
            logger.warning(
                "Não foi possível copiar o banco antes de migrar de %s para %s: %s",
                previous, SCHEMA_VERSION, error,
            )
            return None
        logger.info("Banco copiado antes de migrar de %s para %s: %s", previous, SCHEMA_VERSION, target)
        return target

    def initialize(self) -> None:
        self._snapshot_before_upgrade()
        with self._connection() as connection:
            connection.execute("PRAGMA busy_timeout = 5000")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS local_schema_meta (
                       version TEXT PRIMARY KEY,
                       applied_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS company_profile (
                       id INTEGER PRIMARY KEY CHECK (id = 1),
                       payload TEXT NOT NULL,
                       updated_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS analysis_runs (
                       run_id TEXT PRIMARY KEY,
                       fingerprint TEXT NOT NULL,
                       analysis_type TEXT NOT NULL,
                       template_id TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       payload TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS analyses (
                       analysis_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       updated_at TEXT NOT NULL,
                       payload TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS budget_state (
                       id INTEGER PRIMARY KEY CHECK (id = 1),
                       payload TEXT NOT NULL,
                       updated_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS audit_log (
                       audit_id TEXT PRIMARY KEY,
                       principal TEXT NOT NULL,
                       action TEXT NOT NULL,
                       entity_type TEXT NOT NULL,
                       entity_id TEXT,
                       before_json TEXT,
                       after_json TEXT,
                       reason TEXT,
                       correlation_id TEXT,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS local_operators (
                       operator_id TEXT PRIMARY KEY,
                       name TEXT NOT NULL,
                       role TEXT NOT NULL,
                       password_hash TEXT NOT NULL,
                       active INTEGER NOT NULL DEFAULT 1,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS workspaces (
                       workspace_id TEXT PRIMARY KEY,
                       name TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS operator_workspaces (
                       operator_id TEXT NOT NULL,
                       workspace_id TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       PRIMARY KEY (operator_id, workspace_id)
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS auth_secret (
                       id INTEGER PRIMARY KEY CHECK (id = 1),
                       secret TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS targets (
                       target_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       metric_id TEXT NOT NULL,
                       grain TEXT NOT NULL,
                       entity_id TEXT,
                       period_start TEXT,
                       period_end TEXT,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS guardrails (
                       guardrail_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       metric_id TEXT NOT NULL,
                       grain TEXT NOT NULL,
                       entity_id TEXT,
                       effective_from TEXT,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS manual_entries (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       entity_type TEXT NOT NULL,
                       entity_id TEXT NOT NULL,
                       field_code TEXT NOT NULL,
                       status TEXT NOT NULL,
                       valid_from TEXT NOT NULL,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       supersedes TEXT
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS decision_status (
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       period_key TEXT NOT NULL,
                       decision_id TEXT NOT NULL,
                       status TEXT NOT NULL CHECK (status IN ('open', 'done', 'ignored')),
                       note TEXT,
                       updated_by TEXT NOT NULL,
                       updated_at TEXT NOT NULL,
                       PRIMARY KEY (workspace_id, profile_id, period_key, decision_id)
                    )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS weekly_notes (
                       id INTEGER PRIMARY KEY AUTOINCREMENT,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       week_start TEXT NOT NULL,
                       week_end TEXT NOT NULL,
                       campaign TEXT,
                       note TEXT NOT NULL,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL
                    )"""
            )
            connection.execute(
                """CREATE INDEX IF NOT EXISTS idx_weekly_notes_scope
                       ON weekly_notes (workspace_id, profile_id, week_start, created_at)"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS quarantine_records (
                       quarantine_id TEXT PRIMARY KEY,
                       batch_id TEXT NOT NULL,
                       workspace_id TEXT NOT NULL DEFAULT 'ws_principal',
                       source_row INTEGER,
                       reason_code TEXT NOT NULL,
                       status TEXT NOT NULL,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       resolved_at TEXT
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS import_batches (
                       batch_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL DEFAULT 'ws_principal',
                       profile_id TEXT NOT NULL DEFAULT 'loja_oficial',
                       data_source_id TEXT NOT NULL DEFAULT '',
                       dataset_type TEXT NOT NULL,
                       file_hash TEXT NOT NULL,
                       status TEXT NOT NULL,
                       rows_total INTEGER NOT NULL,
                       rows_valid INTEGER NOT NULL,
                       rows_quarantined INTEGER NOT NULL,
                       committed_at TEXT NOT NULL,
                       manifest TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS silver_facts (
                       fact_id TEXT PRIMARY KEY,
                       batch_id TEXT NOT NULL,
                       workspace_id TEXT NOT NULL DEFAULT 'ws_principal',
                       dataset_type TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       data_source_id TEXT NOT NULL DEFAULT '',
                       grain TEXT NOT NULL,
                       entity_id TEXT,
                       fact_date TEXT,
                       source_row INTEGER,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS ads_metrics_daily (
                       metric_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       data_source_id TEXT NOT NULL,
                       metric_grain TEXT NOT NULL,
                       entity_id TEXT NOT NULL,
                       fact_date TEXT NOT NULL,
                       campaign_id TEXT,
                       ad_group_id TEXT,
                       ad_id TEXT,
                       attribution_window_key INTEGER NOT NULL,
                       attribution_rule_key TEXT NOT NULL,
                       currency TEXT NOT NULL,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       UNIQUE (workspace_id, profile_id, data_source_id, metric_grain,
                               entity_id, fact_date, attribution_window_key, attribution_rule_key)
                   )"""
            )
            self._ensure_column(connection, "import_batches", "workspace_id", "TEXT NOT NULL DEFAULT 'ws_principal'")
            self._ensure_column(connection, "import_batches", "profile_id", "TEXT NOT NULL DEFAULT 'loja_oficial'")
            self._ensure_column(connection, "import_batches", "data_source_id", "TEXT NOT NULL DEFAULT ''")
            self._ensure_column(connection, "quarantine_records", "workspace_id", "TEXT NOT NULL DEFAULT 'ws_principal'")
            self._ensure_column(connection, "silver_facts", "workspace_id", "TEXT NOT NULL DEFAULT 'ws_principal'")
            self._ensure_column(connection, "silver_facts", "data_source_id", "TEXT NOT NULL DEFAULT ''")
            connection.execute(
                "INSERT OR IGNORE INTO workspaces(workspace_id, name, created_at) VALUES (?, ?, ?)",
                ("ws_principal", "Workspace principal", datetime.now(UTC).isoformat()),
            )
            # Migra lotes legados a partir do manifesto antes de exigir escopo explícito.
            for batch in connection.execute("SELECT batch_id, manifest FROM import_batches").fetchall():
                try:
                    manifest = json.loads(batch["manifest"])
                except (TypeError, json.JSONDecodeError):
                    manifest = {}
                workspace_id = str(manifest.get("workspace_id") or "ws_principal")
                profile_id = str(manifest.get("profile_id") or "loja_oficial")
                data_source_id = str(manifest.get("data_source_id") or batch["batch_id"])
                connection.execute(
                    "INSERT OR IGNORE INTO workspaces(workspace_id, name, created_at) VALUES (?, ?, ?)",
                    (workspace_id, workspace_id, datetime.now(UTC).isoformat()),
                )
                connection.execute(
                    "UPDATE import_batches SET workspace_id = ?, profile_id = ?, data_source_id = ? WHERE batch_id = ?",
                    (workspace_id, profile_id, data_source_id, batch["batch_id"]),
                )
                connection.execute(
                    "UPDATE silver_facts SET workspace_id = ?, data_source_id = ? WHERE batch_id = ?",
                    (workspace_id, data_source_id, batch["batch_id"]),
                )
                connection.execute(
                    "UPDATE quarantine_records SET workspace_id = ? WHERE batch_id = ?",
                    (workspace_id, batch["batch_id"]),
                )
            # Operadores já existentes mantêm o acesso local que tinham antes da migração.
            for operator in connection.execute("SELECT operator_id FROM local_operators").fetchall():
                connection.execute(
                    "INSERT OR IGNORE INTO operator_workspaces(operator_id, workspace_id, created_at) "
                    "SELECT ?, workspace_id, ? FROM workspaces",
                    (operator["operator_id"], datetime.now(UTC).isoformat()),
                )
            connection.execute(
                # A trilha de auditoria é lida sempre do mais novo para o mais antigo e só cresce;
                # sem este índice a tela de Administração ordena a tabela inteira a cada consulta.
                "CREATE INDEX IF NOT EXISTS idx_audit_log_created "
                "ON audit_log(created_at DESC, audit_id DESC)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_silver_facts_batch ON silver_facts(batch_id)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ads_metrics_scope_date "
                "ON ads_metrics_daily(workspace_id, profile_id, fact_date, metric_grain)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ads_metrics_campaign "
                "ON ads_metrics_daily(workspace_id, profile_id, campaign_id, fact_date)"
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS query_cache (
                       cache_key TEXT PRIMARY KEY,
                       payload TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            # Tabelas para importação de Ads e orgânicos via planilha
            connection.execute(
                """CREATE TABLE IF NOT EXISTS ads_daily_facts (
                       fact_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       data_source_id TEXT NOT NULL DEFAULT '',
                       import_batch_id TEXT,
                       -- Grão nativo da métrica (campaign/ad_group/ad) e a entidade dele: sem
                       -- isto não dá para impedir a soma de níveis diferentes.
                       metric_grain TEXT,
                       entity_id TEXT,
                       fact_date TEXT NOT NULL,
                       campaign_id TEXT,
                       campaign_name TEXT,
                       ad_group_id TEXT,
                       ad_group_name TEXT,
                       ad_id TEXT,
                       listing_id TEXT,
                       listing_title TEXT,
                       sku TEXT,
                       listing_type TEXT,
                       impressions INTEGER,
                       clicks INTEGER,
                       attributed_orders INTEGER,
                       attributed_units INTEGER,
                       attributed_revenue TEXT,
                       spend TEXT NOT NULL,
                       attribution_window_days INTEGER,
                       attribution_rule TEXT,
                       currency TEXT NOT NULL DEFAULT 'BRL',
                       value_origin TEXT NOT NULL DEFAULT 'imported',
                       created_at TEXT NOT NULL
                   )"""
            )
            # Banco criado antes de 1.15.0: a importação de Ads por planilha gravava estas
            # duas colunas e a tabela não as tinha — toda linha era rejeitada.
            self._ensure_column(connection, "ads_daily_facts", "metric_grain", "TEXT")
            self._ensure_column(connection, "ads_daily_facts", "entity_id", "TEXT")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS organic_daily_facts (
                       fact_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       data_source_id TEXT NOT NULL DEFAULT '',
                       import_batch_id TEXT,
                       fact_date TEXT NOT NULL,
                       listing_id TEXT NOT NULL,
                       listing_title TEXT,
                       sku TEXT,
                       listing_type TEXT,
                       organic_impressions INTEGER,
                       organic_clicks INTEGER,
                       organic_orders INTEGER,
                       organic_units INTEGER,
                       organic_revenue TEXT,
                       sale_fee TEXT,
                       seller_shipping TEXT,
                       packaging TEXT,
                       cogs TEXT,
                       taxes TEXT,
                       cancellations TEXT,
                       returns TEXT,
                       currency TEXT NOT NULL DEFAULT 'BRL',
                       value_origin TEXT NOT NULL DEFAULT 'imported',
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ads_daily_facts_scope "
                "ON ads_daily_facts(workspace_id, profile_id, fact_date)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ads_daily_facts_listing "
                "ON ads_daily_facts(workspace_id, profile_id, listing_id)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_organic_daily_facts_scope "
                "ON organic_daily_facts(workspace_id, profile_id, fact_date)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_organic_daily_facts_listing "
                "ON organic_daily_facts(workspace_id, profile_id, listing_id)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_analysis_runs_fingerprint ON analysis_runs(fingerprint)"
            )
            # Verba mensal de Ads por campanha. Append-only: cada gravação é uma versão nova com autor e
            # horário; a leitura usa a última versão de cada campanha no mês. Verba não é despesa.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS ads_budget_plan (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       month TEXT NOT NULL,
                       campaign TEXT NOT NULL,
                       amount TEXT,
                       currency TEXT NOT NULL DEFAULT 'BRL',
                       author TEXT NOT NULL,
                       note TEXT,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ads_budget_plan_scope "
                "ON ads_budget_plan(workspace_id, profile_id, month, campaign, created_at)"
            )
            # Marca informada pelo usuário para anúncio, SKU ou campanha. Append-only: vale a última
            # versão de cada chave; marca vazia desfaz a ligação sem apagar o histórico.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS brand_mapping (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       key_type TEXT NOT NULL CHECK (key_type IN ('listing', 'sku', 'campaign')),
                       key TEXT NOT NULL,
                       brand TEXT,
                       author TEXT NOT NULL,
                       source TEXT NOT NULL DEFAULT 'tela',
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_brand_mapping_scope "
                "ON brand_mapping(workspace_id, profile_id, key_type, key, created_at)"
            )
            # Agrupamento de marcas: um nome de origem (ex.: marca do ERP "LAGUIOLE LA TOUR") conta como outra
            # marca de verba ("Rofer"). Append-only; destino vazio desfaz o agrupamento.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS brand_alias (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       source_key TEXT NOT NULL,
                       source_name TEXT NOT NULL,
                       target_brand TEXT,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            # Custos gerais da empresa (aluguel, assinaturas, pessoal...). Cada linha é um trecho de vigência
            # de um custo: vale de valid_from até valid_to (NULL = sem fim). Para um mês, vale o trecho mais
            # recente que o cobre; trecho com active = 0 desativa o custo dali em diante. Nada é apagado.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS general_cost (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       cost_id TEXT NOT NULL,
                       name TEXT NOT NULL,
                       kind TEXT NOT NULL CHECK (kind IN ('fixo', 'variavel', 'pontual')),
                       category TEXT NOT NULL,
                       amount TEXT,
                       valid_from TEXT NOT NULL,
                       valid_to TEXT,
                       active INTEGER NOT NULL DEFAULT 1,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            # Premissas e marcações de Ads informadas pelo vendedor: tipo de cada campanha (rentabilidade,
            # crescimento, visibilidade) e a parcela da receita atribuída que é venda nova. Append-only.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS ads_setting (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       name TEXT NOT NULL,
                       scope_key TEXT NOT NULL,
                       value TEXT,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            # ACOS máximo aceito (conta ou campanha) para o controle de CPC. Append-only, última versão vale.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS ads_efficiency_target (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       scope TEXT NOT NULL CHECK (scope IN ('conta', 'campanha')),
                       scope_key TEXT NOT NULL,
                       acos_max_pct TEXT,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            # Regra de verba por marca e mês: teto em reais e/ou piso em % do faturamento da marca.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS brand_budget_rule (
                       entry_id TEXT PRIMARY KEY,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       month TEXT NOT NULL,
                       brand TEXT NOT NULL,
                       cap_amount TEXT,
                       floor_pct TEXT,
                       floor_base TEXT,
                       target_revenue TEXT,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL
                   )"""
            )
            columns = {row[1] for row in connection.execute("PRAGMA table_info(brand_budget_rule)").fetchall()}
            if "floor_amount" not in columns:
                connection.execute("ALTER TABLE brand_budget_rule ADD COLUMN floor_amount TEXT")
            # Vigência: ``month`` é o mês de início; ``valid_to`` o último mês (NULL = sem fim). Regras
            # gravadas antes da vigência valiam só no próprio mês e continuam assim.
            if "valid_to" not in columns:
                connection.execute("ALTER TABLE brand_budget_rule ADD COLUMN valid_to TEXT")
                connection.execute("UPDATE brand_budget_rule SET valid_to = month WHERE valid_to IS NULL")
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_brand_budget_rule_scope "
                "ON brand_budget_rule(workspace_id, profile_id, month, brand, created_at)"
            )
            # Plano de verba por marca: cada gravação é uma versão nova do mesmo ``plan_id``; a leitura usa
            # a última versão. ``status`` excluido é a lápide (nada é apagado) e ``payload`` guarda o cálculo
            # mostrado ao usuário, para o histórico não mudar quando os dados de Ads forem reimportados.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS brand_plan (
                       entry_id TEXT PRIMARY KEY,
                       plan_id TEXT NOT NULL,
                       version INTEGER NOT NULL,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       month TEXT NOT NULL,
                       brand TEXT NOT NULL,
                       mode TEXT NOT NULL,
                       budget TEXT,
                       target_acos_pct TEXT,
                       max_acos_pct TEXT,
                       goal_revenue TEXT,
                       status TEXT NOT NULL,
                       note TEXT,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       supersedes TEXT,
                       payload TEXT NOT NULL
                   )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_brand_plan_scope "
                "ON brand_plan(workspace_id, profile_id, month, brand, created_at)"
            )
            connection.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_plan_version ON brand_plan(plan_id, version)"
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS brand_plan_line (
                       entry_id TEXT PRIMARY KEY,
                       plan_entry_id TEXT NOT NULL,
                       campaign TEXT NOT NULL,
                       planned_budget TEXT,
                       planned_daily TEXT,
                       roas_target TEXT,
                       required_roas TEXT,
                       expected TEXT,
                       why TEXT,
                       created_at TEXT NOT NULL
                   )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_brand_plan_line_entry ON brand_plan_line(plan_entry_id)"
            )
            # Diário manual do que foi aplicado no Mercado Ads: nada é enviado à plataforma. Append-only com
            # lápide (status excluida) e versão nova a cada correção.
            connection.execute(
                """CREATE TABLE IF NOT EXISTS ads_action (
                       entry_id TEXT PRIMARY KEY,
                       action_id TEXT NOT NULL,
                       version INTEGER NOT NULL,
                       workspace_id TEXT NOT NULL,
                       profile_id TEXT NOT NULL,
                       month TEXT NOT NULL,
                       brand TEXT NOT NULL,
                       campaign TEXT,
                       kind TEXT NOT NULL,
                       amount TEXT,
                       note TEXT,
                       effective_date TEXT,
                       status TEXT NOT NULL,
                       author TEXT NOT NULL,
                       created_at TEXT NOT NULL,
                       supersedes TEXT
                   )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_ads_action_scope "
                "ON ads_action(workspace_id, profile_id, month, brand, created_at)"
            )
            connection.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_ads_action_version ON ads_action(action_id, version)"
            )
            connection.execute(
                "INSERT OR IGNORE INTO local_schema_meta(version, applied_at) VALUES (?, ?)",
                (SCHEMA_VERSION, datetime.now(UTC).isoformat()),
            )

    @staticmethod
    def _ensure_column(connection: sqlite3.Connection, table: str, column: str, definition: str) -> None:
        columns = {row["name"] for row in connection.execute(f"PRAGMA table_info({table})")}
        if column not in columns:
            connection.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")

    @staticmethod
    def _profile_from_payload(payload: dict[str, Any]) -> CompanyProfile:
        def decimal_or_none(value: Any) -> Any:
            from decimal import Decimal
            return Decimal(str(value)) if value not in (None, "") else None

        return CompanyProfile(
            workspace_id=str(payload.get("workspace_id", "ws_principal")),
            profile_id=str(payload.get("profile_id", "loja_oficial")),
            tax_regime=payload.get("tax_regime", "not_declared"),
            effective_tax_rate_percent=decimal_or_none(payload.get("effective_tax_rate_percent")),
            monthly_fixed_cost=decimal_or_none(payload.get("monthly_fixed_cost")),
            min_margin_guardrail_percent=decimal_or_none(payload.get("min_margin_guardrail_percent")),
            dre_competence=payload.get("dre_competence", "not_declared"),
            packaging_cost=decimal_or_none(payload.get("packaging_cost")),
            distribute_ads_cost_to_orders=bool(payload.get("distribute_ads_cost_to_orders", False)),
            separate_advertising_from_profit=bool(payload.get("separate_advertising_from_profit", False)),
            deduct_ads_from_dashboard_profit=bool(payload.get("deduct_ads_from_dashboard_profit", False)),
            full_outsourced_distribution=bool(payload.get("full_outsourced_distribution", False)),
            full_collection_cost_per_m3=decimal_or_none(payload.get("full_collection_cost_per_m3")),
            full_items_per_m3=decimal_or_none(payload.get("full_items_per_m3")),
            full_pay_collection_to_warehouse=bool(payload.get("full_pay_collection_to_warehouse", False)),
            flex_outsourced_distribution=bool(payload.get("flex_outsourced_distribution", False)),
            flex_carrier_cost=decimal_or_none(payload.get("flex_carrier_cost")),
            currency_code=str(payload.get("currency_code", "BRL")),
            timezone=str(payload.get("timezone", "America/Sao_Paulo")),
            updated_at=(
                datetime.fromisoformat(payload["updated_at"])
                if payload.get("updated_at")
                else None
            ),
        )

    def load_company_profile(self) -> CompanyProfile | None:
        with self._connection() as connection:
            row = connection.execute("SELECT payload FROM company_profile WHERE id = 1").fetchone()
        if row is None:
            return None
        return self._profile_from_payload(json.loads(row["payload"]))

    def save_company_profile(self, profile: CompanyProfile) -> None:
        payload = json.dumps(profile.to_dict(), sort_keys=True, default=str)
        updated_at = profile.updated_at.isoformat() if profile.updated_at else datetime.now(UTC).isoformat()
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO company_profile(id, payload, updated_at) VALUES (1, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at""",
                (payload, updated_at),
            )

    def save_analysis_run(self, run_id: str, payload: dict[str, Any]) -> None:
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO analysis_runs(run_id, fingerprint, analysis_type, template_id, created_at, payload)
                   VALUES (?, ?, ?, ?, ?, ?)
                   ON CONFLICT(run_id) DO NOTHING""",
                (
                    run_id,
                    str(payload.get("query_fingerprint", "")),
                    str(payload.get("analysis_type", "")),
                    str(payload.get("template_id", "")),
                    str(payload.get("calculated_at", "")),
                    json.dumps(payload, sort_keys=True, default=str),
                ),
            )

    def get_analysis_run(self, run_id: str) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute("SELECT payload FROM analysis_runs WHERE run_id = ?", (run_id,)).fetchone()
        return json.loads(row["payload"]) if row else None

    def list_analysis_runs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT payload FROM analysis_runs ORDER BY created_at DESC LIMIT ?", (max(1, min(limit, 200)),)
            ).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    # ------------------------------------------------------------------
    # Análises operacionais (payload serializado pelo repositório)
    # ------------------------------------------------------------------

    def load_analyses(self) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute("SELECT payload FROM analyses ORDER BY updated_at DESC").fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def save_analysis(self, analysis_id: str, workspace_id: str, profile_id: str,
                      updated_at: str, payload: dict[str, Any]) -> None:
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO analyses(analysis_id, workspace_id, profile_id, updated_at, payload)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(analysis_id) DO UPDATE SET
                       workspace_id = excluded.workspace_id,
                       profile_id = excluded.profile_id,
                       updated_at = excluded.updated_at,
                       payload = excluded.payload""",
                (analysis_id, workspace_id, profile_id, updated_at,
                 json.dumps(payload, sort_keys=True, default=str)),
            )

    def delete_analysis(self, analysis_id: str) -> None:
        with self._connection() as connection:
            connection.execute("DELETE FROM analyses WHERE analysis_id = ?", (analysis_id,))

    # ------------------------------------------------------------------
    # Orçamento e auditoria
    # ------------------------------------------------------------------

    def save_budget_state(self, payload: dict[str, Any]) -> None:
        updated_at = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO budget_state(id, payload, updated_at) VALUES (1, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at""",
                (json.dumps(payload, sort_keys=True, default=str), updated_at),
            )

    def save_budget_state_and_audit(
        self, payload: dict[str, Any], entry: dict[str, Any]
    ) -> None:
        """Persiste o snapshot do orçamento e sua auditoria na mesma transação."""
        updated_at = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO budget_state(id, payload, updated_at) VALUES (1, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at""",
                (json.dumps(payload, sort_keys=True, default=str), updated_at),
            )
            self._insert_audit(connection, entry)

    def load_budget_state(self) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute("SELECT payload FROM budget_state WHERE id = 1").fetchone()
        return json.loads(row["payload"]) if row else None

    def append_audit(self, entry: dict[str, Any]) -> None:
        with self._connection() as connection:
            self._insert_audit(connection, entry)

    @staticmethod
    def _insert_audit(connection: sqlite3.Connection, entry: dict[str, Any]) -> None:
        connection.execute(
            """INSERT INTO audit_log(audit_id, principal, action, entity_type, entity_id,
                                      before_json, after_json, reason, correlation_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                entry["audit_id"],
                entry.get("principal", "local"),
                entry["action"],
                entry["entity_type"],
                entry.get("entity_id"),
                json.dumps(entry.get("before"), sort_keys=True, default=str) if entry.get("before") is not None else None,
                json.dumps(entry.get("after"), sort_keys=True, default=str) if entry.get("after") is not None else None,
                entry.get("reason"),
                entry.get("correlation_id"),
                entry.get("created_at") or datetime.now(UTC).isoformat(),
            ),
        )

    def list_audit(self, limit: int = 100) -> list[dict[str, Any]]:
        """Mais recentes primeiro; no mesmo horário vale a ordem de gravação (`rowid`), não o ID aleatório."""
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT * FROM audit_log ORDER BY created_at DESC, rowid DESC LIMIT ?", (max(1, min(limit, 500)),)
            ).fetchall()
        return [dict(row) for row in rows]

    def page_audit(self, limit: int, offset: int) -> tuple[list[dict[str, Any]], int]:
        """Uma página da trilha (mais recentes primeiro, desempate por audit_id) e o total de eventos."""
        with self._connection() as connection:
            total = connection.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
            rows = connection.execute(
                "SELECT * FROM audit_log ORDER BY created_at DESC, audit_id DESC LIMIT ? OFFSET ?",
                (limit, offset),
            ).fetchall()
        return [dict(row) for row in rows], int(total)

    def prune_audit_log(self, keep_days: int) -> int:
        """Apaga eventos de auditoria mais antigos que ``keep_days``; devolve quantos saíram.

        Desligado por padrão (``keep_days`` 0 ou negativo mantém tudo): a trilha é prova do que
        foi feito e, em dúvida, se guarda. Quem opera por anos pode definir
        ``DASH_AUDIT_KEEP_DAYS`` para limitar o arquivo. Lançamento financeiro nunca é apagado
        por aqui — esta tabela registra ações, não valores.
        """
        if keep_days <= 0:
            return 0
        cutoff = (datetime.now(UTC) - timedelta(days=keep_days)).isoformat()
        with self._connection() as connection:
            removed = connection.execute(
                "DELETE FROM audit_log WHERE created_at < ?", (cutoff,)
            ).rowcount
        return int(removed or 0)

    # ------------------------------------------------------------------
    # Operadores locais e segredo de sessão
    # ------------------------------------------------------------------

    def list_operators(self) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT operator_id, name, role, active, created_at FROM local_operators ORDER BY created_at"
            ).fetchall()
        return [dict(row) for row in rows]

    def get_operator(self, operator_id: str) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT * FROM local_operators WHERE operator_id = ?", (operator_id,)
            ).fetchone()
        return dict(row) if row else None

    def set_operator_active(self, operator_id: str, active: bool) -> bool:
        with self._connection() as connection:
            cursor = connection.execute(
                "UPDATE local_operators SET active = ? WHERE operator_id = ?",
                (1 if active else 0, operator_id),
            )
        return cursor.rowcount > 0

    def set_operator_password(self, operator_id: str, password_hash: str) -> bool:
        with self._connection() as connection:
            cursor = connection.execute(
                "UPDATE local_operators SET password_hash = ? WHERE operator_id = ?",
                (password_hash, operator_id),
            )
        return cursor.rowcount > 0

    def ping(self) -> bool:
        """Sonda de saúde: o arquivo abre e responde a uma consulta trivial."""
        try:
            with self._connection() as connection:
                connection.execute("SELECT 1").fetchone()
            return True
        except sqlite3.Error:
            return False

    def add_operator(self, operator_id: str, name: str, role: str, password_hash: str) -> None:
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO local_operators(operator_id, name, role, password_hash, active, created_at)
                   VALUES (?, ?, ?, ?, 1, ?)""",
                (operator_id, name, role, password_hash, datetime.now(UTC).isoformat()),
            )
            connection.execute(
                "INSERT OR IGNORE INTO operator_workspaces(operator_id, workspace_id, created_at) "
                "VALUES (?, 'ws_principal', ?)",
                (operator_id, datetime.now(UTC).isoformat()),
            )

    def list_workspaces(self) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT workspace_id, name, created_at FROM workspaces ORDER BY created_at"
            ).fetchall()
        return [dict(row) for row in rows]

    def create_workspace(self, workspace_id: str, name: str, operator_id: str) -> None:
        now = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            connection.execute(
                "INSERT INTO workspaces(workspace_id, name, created_at) VALUES (?, ?, ?)",
                (workspace_id, name, now),
            )
            connection.execute(
                "INSERT INTO operator_workspaces(operator_id, workspace_id, created_at) VALUES (?, ?, ?)",
                (operator_id, workspace_id, now),
            )

    def assign_operator_workspaces(self, operator_id: str, workspace_ids: list[str]) -> None:
        now = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            existing = {
                row["workspace_id"]
                for row in connection.execute("SELECT workspace_id FROM workspaces").fetchall()
            }
            if not workspace_ids or not set(workspace_ids).issubset(existing):
                raise ValueError("Selecione ao menos um workspace existente.")
            connection.execute("DELETE FROM operator_workspaces WHERE operator_id = ?", (operator_id,))
            connection.executemany(
                "INSERT INTO operator_workspaces(operator_id, workspace_id, created_at) VALUES (?, ?, ?)",
                [(operator_id, workspace_id, now) for workspace_id in sorted(set(workspace_ids))],
            )

    def operator_workspace_ids(self, operator_id: str) -> tuple[str, ...]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT workspace_id FROM operator_workspaces WHERE operator_id = ? ORDER BY workspace_id",
                (operator_id,),
            ).fetchall()
        return tuple(str(row["workspace_id"]) for row in rows)

    def session_secret(self) -> str:
        with self._connection() as connection:
            row = connection.execute("SELECT secret FROM auth_secret WHERE id = 1").fetchone()
            if row:
                return str(row["secret"])
            secret = secrets.token_hex(32)
            connection.execute("INSERT INTO auth_secret(id, secret) VALUES (1, ?)", (secret,))
            return secret

    # ------------------------------------------------------------------
    # Planejamento: metas, guardrails, entradas manuais e quarentena
    # ------------------------------------------------------------------

    def insert_record(self, table: str, columns: dict[str, Any], payload: dict[str, Any]) -> None:
        allowed = {
            "targets": {"target_id", "workspace_id", "profile_id", "metric_id", "grain",
                        "entity_id", "period_start", "period_end", "payload", "created_at"},
            "guardrails": {"guardrail_id", "workspace_id", "profile_id", "metric_id", "grain",
                           "entity_id", "effective_from", "payload", "created_at"},
            "manual_entries": {"entry_id", "workspace_id", "profile_id", "entity_type", "entity_id",
                               "field_code", "status", "valid_from", "payload", "created_at", "supersedes"},
            "quarantine_records": {"quarantine_id", "batch_id", "workspace_id", "source_row", "reason_code",
                                   "status", "payload", "created_at", "resolved_at"},
        }
        if table not in allowed:
            raise ValueError("Tabela de planejamento inválida.")
        unknown = set(columns) - allowed[table]
        if unknown:
            raise ValueError(f"Colunas não permitidas: {sorted(unknown)}")
        fields = {**columns, "payload": json.dumps(payload, sort_keys=True, default=str)}
        keys = sorted(fields)
        with self._connection() as connection:
            connection.execute(
                f"INSERT INTO {table} ({', '.join(keys)}) VALUES ({', '.join('?' for _ in keys)})",
                tuple(fields[key] for key in keys),
            )

    def update_record_status(self, table: str, record_id: str, id_column: str,
                             status: str, extra: dict[str, Any] | None = None,
                             payload_patch: dict[str, Any] | None = None) -> bool:
        with self._connection() as connection:
            row = connection.execute(
                f"SELECT payload FROM {table} WHERE {id_column} = ?", (record_id,)
            ).fetchone()
            if row is None:
                return False
            payload = json.loads(row["payload"])
            if payload_patch:
                payload.update(payload_patch)
            payload["status"] = status
            assignments = ["status = ?", "payload = ?"]
            values: list[Any] = [status, json.dumps(payload, sort_keys=True, default=str)]
            for key, value in (extra or {}).items():
                assignments.append(f"{key} = ?")
                values.append(value)
            values.append(record_id)
            connection.execute(
                f"UPDATE {table} SET {', '.join(assignments)} WHERE {id_column} = ?",
                tuple(values),
            )
            return True

    def list_records(self, table: str, where: str = "", params: tuple = ()) -> list[dict[str, Any]]:
        allowed = {"targets", "guardrails", "manual_entries", "quarantine_records"}
        if table not in allowed:
            raise ValueError("Tabela de planejamento inválida.")
        query = f"SELECT * FROM {table}"
        if where:
            query += f" WHERE {where}"
        query += " ORDER BY created_at DESC"
        with self._connection() as connection:
            rows = connection.execute(query, params).fetchall()
        return [dict(row) for row in rows]

    # ------------------------------------------------------------------
    # Fila de decisões do administrador
    # ------------------------------------------------------------------

    def list_decision_status(
        self,
        workspace_id: str,
        profile_id: str,
        period_key: str,
    ) -> dict[str, dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT decision_id, status, note, updated_by, updated_at "
                "FROM decision_status "
                "WHERE workspace_id = ? AND profile_id = ? AND period_key = ?",
                (workspace_id, profile_id, period_key),
            ).fetchall()
        return {str(row["decision_id"]): dict(row) for row in rows}

    def set_decision_status(
        self,
        *,
        workspace_id: str,
        profile_id: str,
        period_key: str,
        decision_id: str,
        status: str,
        updated_by: str,
        note: str | None = None,
    ) -> dict[str, Any]:
        if status not in {"open", "done", "ignored"}:
            raise ValueError("Status de decisão inválido.")
        updated_at = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO decision_status (
                       workspace_id, profile_id, period_key, decision_id,
                       status, note, updated_by, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT (workspace_id, profile_id, period_key, decision_id)
                   DO UPDATE SET status = excluded.status,
                                 note = excluded.note,
                                 updated_by = excluded.updated_by,
                                 updated_at = excluded.updated_at""",
                (
                    workspace_id,
                    profile_id,
                    period_key,
                    decision_id,
                    status,
                    note,
                    updated_by,
                    updated_at,
                ),
            )
        return {
            "workspace_id": workspace_id,
            "profile_id": profile_id,
            "period_key": period_key,
            "decision_id": decision_id,
            "status": status,
            "note": note,
            "updated_by": updated_by,
            "updated_at": updated_at,
        }

    # ------------------------------------------------------------------
    # Diário semanal de ajustes (append-only)
    # ------------------------------------------------------------------

    def list_weekly_notes(
        self,
        workspace_id: str,
        profile_id: str,
        *,
        week_start: str | None = None,
        limit: int = 30,
    ) -> list[dict[str, Any]]:
        safe_limit = max(1, min(limit, 100))
        query = (
            "SELECT id, workspace_id, profile_id, week_start, week_end, "
            "campaign, note, author, created_at FROM weekly_notes "
            "WHERE workspace_id = ? AND profile_id = ?"
        )
        params: list[Any] = [workspace_id, profile_id]
        if week_start is not None:
            query += " AND week_start = ?"
            params.append(week_start)
        query += " ORDER BY created_at DESC, id DESC LIMIT ?"
        params.append(safe_limit)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [dict(row) for row in rows]

    def append_weekly_note(
        self,
        *,
        workspace_id: str,
        profile_id: str,
        week_start: str,
        week_end: str,
        note: str,
        author: str,
        campaign: str | None = None,
    ) -> dict[str, Any]:
        created_at = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            cursor = connection.execute(
                """INSERT INTO weekly_notes (
                       workspace_id, profile_id, week_start, week_end,
                       campaign, note, author, created_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    workspace_id,
                    profile_id,
                    week_start,
                    week_end,
                    campaign,
                    note,
                    author,
                    created_at,
                ),
            )
            note_id = int(cursor.lastrowid or 0)
        return {
            "id": note_id,
            "workspace_id": workspace_id,
            "profile_id": profile_id,
            "week_start": week_start,
            "week_end": week_end,
            "campaign": campaign,
            "note": note,
            "author": author,
            "created_at": created_at,
        }

    # ------------------------------------------------------------------
    # Lotes importados e fatos Silver
    # ------------------------------------------------------------------

    def get_import_batch(self, batch_id: str, workspace_id: str | None = None) -> dict[str, Any] | None:
        with self._connection() as connection:
            if workspace_id is None:
                row = connection.execute("SELECT * FROM import_batches WHERE batch_id = ?", (batch_id,)).fetchone()
            else:
                row = connection.execute(
                    "SELECT * FROM import_batches WHERE batch_id = ? AND workspace_id = ?",
                    (batch_id, workspace_id),
                ).fetchone()
        return dict(row) if row else None

    def list_import_batches(self, workspace_id: str, dataset_type: str | None = None) -> list[dict[str, Any]]:
        where = "workspace_id = ?"
        params: tuple = (workspace_id,)
        if dataset_type:
            where += " AND dataset_type = ?"
            params += (dataset_type,)
        query = "SELECT * FROM import_batches"
        query += f" WHERE {where}"
        query += " ORDER BY committed_at DESC LIMIT 200"
        with self._connection() as connection:
            rows = connection.execute(query, params).fetchall()
        return [dict(row) for row in rows]

    def data_version(self, workspace_id: str, profile_id: str) -> str:
        """Identidade do conteúdo publicado de um perfil: muda quando um lote entra, é revertido ou some.

        Serve de chave de cache das leituras caras (Laboratório). É o conjunto de lotes ativos com o número de linhas
        válidas de cada um, mais o tamanho da tabela de Ads diário (que também pode receber fatos sem lote).
        """
        with self._connection() as connection:
            batches = connection.execute(
                "SELECT batch_id, rows_valid FROM import_batches "
                "WHERE workspace_id = ? AND profile_id = ? AND status = 'active' ORDER BY batch_id",
                (workspace_id, profile_id),
            ).fetchall()
            ads = connection.execute(
                "SELECT COUNT(*), COALESCE(MAX(rowid), 0) FROM ads_metrics_daily WHERE workspace_id = ? AND profile_id = ?",
                (workspace_id, profile_id),
            ).fetchone()
        raw = "|".join(f"{row['batch_id']}:{row['rows_valid']}" for row in batches) + f"|ads:{ads[0]}:{ads[1]}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    def page_import_batches(
        self, workspace_id: str, dataset_type: str | None, limit: int, offset: int
    ) -> tuple[list[dict[str, Any]], int]:
        """Uma página de lotes (mais recentes primeiro, desempate por batch_id) e o total do escopo.

        `list_import_batches` corta em 200: depois de 200 importações os lotes antigos sumiam da tela e
        não dava mais para revertê-los. Esta versão não tem teto.
        """
        where, params = "workspace_id = ?", (workspace_id,)
        if dataset_type:
            where += " AND dataset_type = ?"
            params += (dataset_type,)
        with self._connection() as connection:
            total = connection.execute(f"SELECT COUNT(*) FROM import_batches WHERE {where}", params).fetchone()[0]
            rows = connection.execute(
                f"SELECT * FROM import_batches WHERE {where} ORDER BY committed_at DESC, batch_id DESC LIMIT ? OFFSET ?",
                (*params, limit, offset),
            ).fetchall()
        return [dict(row) for row in rows], int(total)

    def rollback_import_batch(self, batch_id: str, workspace_id: str, reason: str) -> bool:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT manifest FROM import_batches WHERE batch_id = ? AND workspace_id = ?",
                (batch_id, workspace_id),
            ).fetchone()
            if row is None:
                return False
            manifest = json.loads(row["manifest"])
            manifest["rollback_reason"] = reason
            manifest["rolled_back_at"] = datetime.now(UTC).isoformat()
            # Lote revertido é informação obsoleta: os dados saem, o registro (quem, quando, por quê) fica.
            manifest["purged"] = self._purge_batch_rows(connection, batch_id)
            connection.execute(
                "UPDATE import_batches SET status = 'rolled_back', manifest = ? WHERE batch_id = ?",
                (json.dumps(manifest, sort_keys=True, default=str), batch_id),
            )
            # Telas em cache podem conter o lote revertido; o fingerprint só muda se ele era o último.
            connection.execute("DELETE FROM query_cache")
        self.compact_if_worth()
        return True

    #: Chave de versão de um fato, a mesma da leitura (``_facts_sql``). Sem chave estável o fato não tem versão.
    _FACT_VERSION_KEY = (
        "CASE WHEN json_extract(f.payload, '$.natural_key') IS NOT NULL THEN json_extract(f.payload, '$.natural_key') "
        "WHEN json_extract(f.payload, '$.order_item_id') IS NOT NULL "
        "THEN json_extract(f.payload, '$.order_id') || '|' || json_extract(f.payload, '$.order_item_id') END"
    )

    @staticmethod
    def _purge_batch_rows(connection: sqlite3.Connection, batch_id: str) -> dict[str, int]:
        """Apaga tudo o que o lote gravou (fatos, quarentena, linhas de Ads) e devolve quantas linhas saíram."""
        counts = {
            "fatos": connection.execute("DELETE FROM silver_facts WHERE batch_id = ?", (batch_id,)).rowcount,
            "quarentena": connection.execute("DELETE FROM quarantine_records WHERE batch_id = ?", (batch_id,)).rowcount,
            "ads": connection.execute(
                "DELETE FROM ads_metrics_daily WHERE json_extract(payload, '$.import_batch_id') = ?", (batch_id,),
            ).rowcount,
        }
        for table in ("ads_daily_facts", "organic_daily_facts"):
            exists = connection.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)).fetchone()
            if exists:
                counts["ads"] += connection.execute(f"DELETE FROM {table} WHERE import_batch_id = ?", (batch_id,)).rowcount
        return counts

    def _drop_replaced_versions(self, connection: sqlite3.Connection, *, batch_id: str, workspace_id: str,
                                profile_id: str, dataset_type: str) -> dict[str, int]:
        """Apaga as versões que o lote novo tornou obsoletas: mesma chave, lote mais antigo.

        Vale a mesma regra da leitura (``_facts_sql``): por chave, vence o lote publicado por último. Só as chaves que
        o lote novo trouxe são olhadas, e só linhas de **outros** lotes saem: duas linhas de mesma chave dentro do mesmo
        arquivo não são versões uma da outra (o leitor do arquivo é quem decide o que fazer com elas; ver
        ``_duplicate_keys``). Devolve, por lote, quantas linhas saíram. O lote antigo continua registrado: o período
        dele diz que dias foram cobertos.
        """
        rows = connection.execute(
            f"""WITH keyed AS (
                   SELECT f.fact_id, f.batch_id, {self._FACT_VERSION_KEY} AS k, b.committed_at, f.source_row
                   FROM silver_facts f JOIN import_batches b ON b.batch_id = f.batch_id
                   WHERE b.status = 'active' AND f.workspace_id = ? AND f.profile_id = ? AND f.dataset_type = ?
               ), ranked AS (
                   SELECT fact_id, batch_id, FIRST_VALUE(batch_id) OVER (
                       PARTITION BY k ORDER BY committed_at DESC, batch_id = ? DESC, source_row DESC) AS vencedor
                   FROM keyed
                   WHERE k IS NOT NULL AND k IN (SELECT k FROM keyed WHERE batch_id = ?)
               )
               SELECT fact_id, batch_id FROM ranked WHERE batch_id <> vencedor""",
            (workspace_id, profile_id, dataset_type, batch_id, batch_id),
        ).fetchall()
        if not rows:
            return {}
        ids = [row["fact_id"] for row in rows]
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            connection.execute(f"DELETE FROM silver_facts WHERE fact_id IN ({','.join('?' * len(chunk))})", chunk)
        per_batch: dict[str, int] = {}
        for row in rows:
            per_batch[row["batch_id"]] = per_batch.get(row["batch_id"], 0) + 1
        for other, count in per_batch.items():
            found = connection.execute("SELECT manifest FROM import_batches WHERE batch_id = ?", (other,)).fetchone()
            if found is None:
                continue
            manifest = json.loads(found["manifest"])
            manifest["facts_replaced"] = int(manifest.get("facts_replaced") or 0) + count
            if other != batch_id:
                manifest["replaced_by"] = batch_id
            connection.execute("UPDATE import_batches SET manifest = ? WHERE batch_id = ?",
                               (json.dumps(manifest, sort_keys=True, default=str), other))
        return per_batch

    @staticmethod
    def _duplicate_keys(facts: list[dict[str, Any]]) -> int:
        """Linhas do mesmo lote com a mesma chave de versão (regra de ``_FACT_VERSION_KEY``).

        Não deveria acontecer: cada leitor junta ou recusa as repetições do arquivo. Se acontecer, a leitura mostra só
        uma delas; o número fica no manifesto para a perda não ser silenciosa, e nenhuma das linhas é apagada.
        """
        seen: set[str] = set()
        repeated = 0
        for fact in facts:
            payload = fact.get("payload") or {}
            key = payload.get("natural_key")
            if key is None and payload.get("order_item_id") is not None and payload.get("order_id") is not None:
                key = f"{payload['order_id']}|{payload['order_item_id']}"
            if key is None:
                continue
            key = str(key)
            if key in seen:
                repeated += 1
            seen.add(key)
        return repeated

    def _retire_same_file(self, connection: sqlite3.Connection, *, batch_id: str, workspace_id: str,
                          profile_id: str, dataset_type: str, file_hash: str, at: str) -> list[str]:
        """O mesmo arquivo publicado de novo (data corrigida, leitor novo) aposenta o lote anterior inteiro."""
        older = connection.execute(
            "SELECT batch_id, manifest FROM import_batches WHERE workspace_id = ? AND profile_id = ? "
            "AND dataset_type = ? AND file_hash = ? AND status = 'active' AND batch_id <> ?",
            (workspace_id, profile_id, dataset_type, file_hash, batch_id),
        ).fetchall()
        retired = []
        for row in older:
            manifest = json.loads(row["manifest"])
            manifest.update({
                "superseded_by": batch_id, "superseded_at": at,
                "superseded_reason": "O mesmo arquivo foi publicado de novo (data corrigida ou leitura nova).",
                "purged": self._purge_batch_rows(connection, row["batch_id"]),
            })
            connection.execute("UPDATE import_batches SET status = 'superseded', manifest = ? WHERE batch_id = ?",
                               (json.dumps(manifest, sort_keys=True, default=str), row["batch_id"]))
            retired.append(str(row["batch_id"]))
        return retired

    def active_batches_for_file(self, workspace_id: str, profile_id: str, dataset_type: str, file_hash: str) -> set[str]:
        """Lotes ativos do mesmo arquivo: serão aposentados quando ele for publicado de novo (``_retire_same_file``)."""
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT batch_id FROM import_batches WHERE workspace_id = ? AND profile_id = ? AND dataset_type = ? "
                "AND file_hash = ? AND status = 'active'",
                (workspace_id, profile_id, dataset_type, file_hash),
            ).fetchall()
        return {str(row["batch_id"]) for row in rows}

    def compact_if_worth(self, *, min_free_share: float = 0.25, min_free_bytes: int = 1 << 20) -> bool:
        """Devolve ao disco o espaço do que foi apagado quando ele passa de 25% do arquivo (e de 1 MB)."""
        connection = self._connect()
        try:
            pages = connection.execute("PRAGMA page_count").fetchone()[0]
            free = connection.execute("PRAGMA freelist_count").fetchone()[0]
            size = connection.execute("PRAGMA page_size").fetchone()[0]
            if not pages or free < pages * min_free_share or free * size < min_free_bytes:
                return False
            connection.execute("VACUUM")
            return True
        finally:
            connection.close()

    def publish_import_batch(
        self, *, batch_id: str, workspace_id: str, profile_id: str, data_source_id: str,
        dataset_type: str, file_hash: str, rows_total: int, rows_valid: int,
        rows_quarantined: int, committed_at: str, manifest: dict[str, Any],
        facts: list[dict[str, Any]], quarantine: list[dict[str, Any]], audit: dict[str, Any],
    ) -> bool:
        """Publica manifesto, fatos, quarentena e auditoria em uma transação."""
        repeated = self._duplicate_keys(facts)
        if repeated:
            manifest = {**manifest, "duplicate_keys_in_batch": repeated}
        with self._connection() as connection:
            existing = connection.execute(
                "SELECT status, rows_valid, rows_quarantined FROM import_batches "
                "WHERE batch_id = ? AND workspace_id = ?",
                (batch_id, workspace_id),
            ).fetchone()
            if existing and existing["status"] == "active":
                return True
            connection.execute(
                """INSERT INTO import_batches(batch_id, workspace_id, profile_id, data_source_id,
                       dataset_type, file_hash, status, rows_total, rows_valid, rows_quarantined,
                       committed_at, manifest) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
                   ON CONFLICT(batch_id) DO UPDATE SET workspace_id=excluded.workspace_id,
                       profile_id=excluded.profile_id, data_source_id=excluded.data_source_id,
                       dataset_type=excluded.dataset_type, file_hash=excluded.file_hash,
                       status='active', rows_total=excluded.rows_total, rows_valid=excluded.rows_valid,
                       rows_quarantined=excluded.rows_quarantined, committed_at=excluded.committed_at,
                       manifest=excluded.manifest""",
                (batch_id, workspace_id, profile_id, data_source_id, dataset_type, file_hash,
                 rows_total, rows_valid, rows_quarantined, committed_at,
                 json.dumps(manifest, sort_keys=True, default=str)),
            )
            connection.execute(
                "INSERT OR IGNORE INTO workspaces(workspace_id, name, created_at) VALUES (?, ?, ?)",
                (workspace_id, workspace_id, committed_at),
            )
            connection.executemany(
                """INSERT INTO silver_facts(fact_id, batch_id, workspace_id, dataset_type,
                       profile_id, data_source_id, grain, entity_id, fact_date, source_row, payload, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [(fact["fact_id"], batch_id, workspace_id, dataset_type, profile_id, data_source_id,
                  fact["grain"], fact.get("entity_id"), fact.get("fact_date"), fact["source_row"],
                  json.dumps(fact["payload"], sort_keys=True, default=str), committed_at)
                 for fact in facts],
            )
            connection.executemany(
                """INSERT INTO quarantine_records(quarantine_id, batch_id, workspace_id, source_row, reason_code,
                       status, payload, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)""",
                [(row["quarantine_id"], batch_id, workspace_id, row["source_row"], row["reason_code"],
                  json.dumps(row["payload"], sort_keys=True, default=str), committed_at)
                 for row in quarantine],
            )
            connection.execute(
                """INSERT INTO audit_log(audit_id, principal, action, entity_type, entity_id,
                       before_json, after_json, reason, correlation_id, created_at)
                   VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?)""",
                (audit["audit_id"], audit["principal"], audit["action"], audit["entity_type"],
                 audit["entity_id"], json.dumps(audit["after"], sort_keys=True), audit["reason"], committed_at),
            )
            # Não guardar o que ficou obsoleto (ADR 0019): versão antiga da mesma chave e o mesmo arquivo já publicado.
            retired = self._retire_same_file(connection, batch_id=batch_id, workspace_id=workspace_id,
                                             profile_id=profile_id, dataset_type=dataset_type, file_hash=file_hash,
                                             at=committed_at)
            replaced = self._drop_replaced_versions(connection, batch_id=batch_id, workspace_id=workspace_id,
                                                    profile_id=profile_id, dataset_type=dataset_type)
            connection.execute("DELETE FROM query_cache")
        if retired or replaced:
            self.compact_if_worth()
        return False

    # Limite de linhas por leitura de fatos. Acima disso a leitura é cortada e a resposta diz que foi
    # cortada e a resposta sai com o cabeçalho ``X-Leitura-Cortada``; o recorte de período da interface mantém as leituras abaixo dele.
    FACTS_READ_LIMIT = 200_000

    def _facts_sql(
        self,
        workspace_id: str,
        *,
        dataset_type: str | None,
        profile_id: str | None,
        date_from: str | None,
        date_to: str | None,
    ) -> tuple[str, list[Any]]:
        """Fatos ativos do escopo, com a versão mais recente de cada item de pedido.

        Relatórios de vendas exportados em datas diferentes se sobrepõem (o de dezembro repete os
        pedidos de novembro com status atualizado). Quando o item tem chave estável
        (``order_id`` + ``order_item_id``) ou ``natural_key``, vale a linha do lote publicado por último.
        A publicação já apaga as versões superadas (ADR 0019); a escolha aqui fica como garantia. Reverter
        o lote novo não traz a versão anterior de volta: ela não é guardada. Itens sem chave estável não são
        deduplicados (sem chave, não há como saber se são o mesmo item).
        """
        period = current_period()
        if date_from is None and date_to is None and period is not None:
            date_from, date_to = period.iso_from, period.iso_to
        where = ["b.status = 'active'", "f.workspace_id = ?"]
        params: list[Any] = [workspace_id]
        if dataset_type:
            where.append("f.dataset_type = ?")
            params.append(dataset_type)
        if profile_id:
            where.append("f.profile_id = ?")
            params.append(profile_id)
        if date_from:
            where.append("f.fact_date >= ?")
            params.append(date_from)
        if date_to:
            where.append("f.fact_date <= ?")
            params.append(date_to)
        query = f"""SELECT * FROM (
                   SELECT f.*, ROW_NUMBER() OVER (
                       PARTITION BY f.workspace_id, f.profile_id, f.dataset_type,
                           CASE WHEN json_extract(f.payload, '$.natural_key') IS NOT NULL
                                THEN json_extract(f.payload, '$.natural_key')
                                WHEN json_extract(f.payload, '$.order_item_id') IS NOT NULL
                                THEN json_extract(f.payload, '$.order_id') || '|' || json_extract(f.payload, '$.order_item_id')
                                ELSE f.fact_id END
                       ORDER BY b.committed_at DESC, f.source_row DESC) AS _versao
                   FROM silver_facts f
                   JOIN import_batches b ON b.batch_id = f.batch_id
                   WHERE {' AND '.join(where)}
               ) WHERE _versao = 1"""
        return query, params

    ORDER_LINE_FIELDS = (
        "order_id", "order_date", "sku", "listing_id", "product_name", "quantity", "line_amount",
        "sale_fee", "shipping_cost", "refund_amount", "bonus_amount", "ml_total", "order_status",
        "order_status_original", "status_group", "listing_type", "ad_sale", "delivery", "allocated_from_pack",
    )

    def list_order_lines(
        self,
        workspace_id: str,
        *,
        profile_id: str | None,
        date_from: str | None,
        date_to: str | None,
    ) -> list[dict[str, Any]]:
        """Itens de pedido (versão mais recente) só com os campos da consulta, sem carregar o JSON inteiro."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="order_items", profile_id=profile_id, date_from=date_from, date_to=date_to,
        )
        columns = ", ".join(f"json_extract(payload, '$.{name}') AS {name}" for name in self.ORDER_LINE_FIELDS)
        query = f"SELECT {columns} FROM ({inner}) ORDER BY fact_date ASC, source_row ASC LIMIT ?"
        params.append(self.FACTS_READ_LIMIT + 1)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        if len(rows) > self.FACTS_READ_LIMIT:
            flag_truncated()
        return [dict(row) for row in rows[: self.FACTS_READ_LIMIT]]

    def list_traffic(
        self, workspace_id: str, profile_id: str, grain: str, date_from: str | None = None, date_to: str | None = None,
    ) -> list[dict[str, Any]]:
        """Visitas e vendas da conta (relatório Desempenho dos produtos), versão mais recente de cada dia ou mês."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_traffic", profile_id=profile_id, date_from=date_from, date_to=date_to,
        )
        query = f"SELECT payload FROM ({inner}) WHERE json_extract(payload, '$.grain') = ? ORDER BY fact_date"
        params.append(grain)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def list_business(self, workspace_id: str, profile_id: str, grain: str) -> list[dict[str, Any]]:
        """Evolução do negócio (relatório do Mercado Livre): mês, faixa de preço ou tipo de comprador, versão mais recente."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_business", profile_id=profile_id,
            date_from="0001-01-01", date_to="9999-12-31",  # explícito: o recorte global da tela não vale aqui
        )
        query = f"SELECT payload FROM ({inner}) WHERE json_extract(payload, '$.grain') = ? ORDER BY fact_date, source_row"
        params.append(grain)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def list_listing_performance_periods(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Períodos de desempenho por anúncio já publicados (um retrato por período), do mais recente ao mais antigo."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_listing_performance", profile_id=profile_id,
            date_from="0001-01-01", date_to="9999-12-31",  # explícito: o recorte global da tela não vale aqui
        )
        query = (f"SELECT json_extract(payload, '$.period_start') AS period_start, fact_date AS period_end, "
                 f"COUNT(*) AS rows FROM ({inner}) GROUP BY 1, 2 ORDER BY fact_date DESC, period_start")
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [{"period_start": row["period_start"], "period_end": row["period_end"], "rows": row["rows"]} for row in rows]

    def list_listing_price_snapshots(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Datas de captura da planilha de preços já publicadas, da mais recente à mais antiga."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_listing_prices", profile_id=profile_id,
            date_from="0001-01-01", date_to="9999-12-31",  # explícito: o recorte global da tela não vale aqui
        )
        query = (f"SELECT fact_date AS captured_on, MAX(json_extract(payload, '$.captured_at')) AS captured_at, "
                 f"COUNT(*) AS rows FROM ({inner}) GROUP BY fact_date ORDER BY fact_date DESC")
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [{"captured_on": r["captured_on"], "captured_at": r["captured_at"], "rows": r["rows"]} for r in rows]

    def list_listing_prices(self, workspace_id: str, profile_id: str, captured_on: str) -> list[dict[str, Any]]:
        """Linhas anúncio × variação da planilha de preços capturada no dia (versão mais recente de cada uma)."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_listing_prices", profile_id=profile_id,
            date_from=captured_on, date_to=captured_on,
        )
        with self._connection() as connection:
            rows = connection.execute(f"SELECT payload FROM ({inner}) ORDER BY source_row", tuple(params)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def list_listing_performance(
        self, workspace_id: str, profile_id: str, period_start: str, period_end: str,
    ) -> list[dict[str, Any]]:
        """Linhas anúncio × variação de um período (versão mais recente de cada uma)."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_listing_performance", profile_id=profile_id,
            date_from=period_end, date_to=period_end,
        )
        query = f"SELECT payload FROM ({inner}) WHERE json_extract(payload, '$.period_start') = ? ORDER BY source_row"
        params.append(period_start)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def list_fact_periods(self, workspace_id: str, profile_id: str, dataset_type: str) -> list[dict[str, Any]]:
        """Períodos (início e fim) dos fatos publicados de um tipo de relatório de período único.

        Cada linha: ``period_start``, ``period_end``, ``facts`` (versão mais recente de cada chave), ``batch_id`` (um
        deles), ``batch_ids`` (todos os lotes ativos com fatos naquele período, separados por vírgula) e
        ``data_source_id``. Serve para impedir que dois relatórios de períodos que se sobrepõem somem o mesmo valor
        duas vezes e para saber que lotes uma nova versão do mesmo período substitui.
        """
        inner, params = self._facts_sql(
            workspace_id, dataset_type=dataset_type, profile_id=profile_id,
            date_from="0001-01-01", date_to="9999-12-31",  # explícito: o recorte global da tela não vale aqui
        )
        query = ("SELECT json_extract(payload, '$.period_start') AS period_start, fact_date AS period_end, "
                 "COUNT(*) AS facts, MAX(batch_id) AS batch_id, GROUP_CONCAT(DISTINCT batch_id) AS batch_ids, "
                 f"MAX(data_source_id) AS data_source_id FROM ({inner}) GROUP BY 1, 2 ORDER BY 1, 2")
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [dict(row) for row in rows]

    def list_ads_sales(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Vendas por publicidade (anúncio patrocinado × anúncio vendido), versão mais recente de cada combinação."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_ads_sales", profile_id=profile_id,
            date_from="0001-01-01", date_to="9999-12-31",  # explícito: o recorte global da tela não vale aqui
        )
        query = f"SELECT payload FROM ({inner}) ORDER BY fact_date, source_row"
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return self._with_campaign_names([json.loads(row["payload"]) for row in rows])

    def list_campaign_weeks(
        self, workspace_id: str, profile_id: str, date_from: str | None = None, date_to: str | None = None,
    ) -> list[dict[str, Any]]:
        """Linhas campanha × semana × espaço (versão mais recente de cada uma), semanas inteiras no intervalo."""
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_campaign_placement", profile_id=profile_id, date_from=None, date_to=date_to,
        )
        query = f"SELECT payload, fact_date FROM ({inner})"
        if date_from:
            query += " WHERE json_extract(payload, '$.week_from') >= ?"
            params.append(date_from)
        query += " ORDER BY fact_date"
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return self._with_campaign_names([json.loads(row["payload"]) for row in rows])

    def list_campaign_summary_weeks(
        self, workspace_id: str, profile_id: str, date_from: str | None = None, date_to: str | None = None,
    ) -> list[dict[str, Any]]:
        """Linhas campanha × período do relatório de campanha (versão mais recente de cada uma).

        ``date_from``/``date_to`` pegam só períodos inteiros dentro do intervalo; sem eles, devolve tudo.
        """
        inner, params = self._facts_sql(
            workspace_id, dataset_type="ml_campaign_week", profile_id=profile_id, date_from=None, date_to=None,
        )
        query = f"SELECT payload FROM ({inner})"
        conditions: list[str] = []
        if date_from:
            conditions.append("json_extract(payload, '$.week_from') >= ?")
            params.append(date_from)
        if date_to:
            conditions.append("json_extract(payload, '$.week_to') <= ?")
            params.append(date_to)
        if conditions:
            query += " WHERE " + " AND ".join(conditions)
        query += " ORDER BY json_extract(payload, '$.week_from'), json_extract(payload, '$.campaign_name')"
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return self._with_campaign_names([json.loads(row["payload"]) for row in rows])

    def latest_campaign_config(self, workspace_id: str, profile_id: str) -> dict[str, dict[str, Any]]:
        """Orçamento diário, ROAS objetivo e status de cada campanha pela exportação mais recente.

        Os dois relatórios de campanha (por espaço e de campanhas) trazem a configuração do dia da
        exportação, repetida em todas as semanas. Vale a do período que termina mais tarde; no empate,
        o relatório de campanhas. ``as_of`` é o fim desse período (aproximação da data da exportação).
        """
        tagged = [(row, 0) for row in self.list_campaign_weeks(workspace_id, profile_id, None, None)]
        tagged += [(row, 1) for row in self.list_campaign_summary_weeks(workspace_id, profile_id)]
        config: dict[str, dict[str, Any]] = {}
        for row, _rank in sorted(tagged, key=lambda item: (item[0]["week_to"], item[1], item[0].get("import_batch_id") or "")):
            name = row["campaign_name"]
            first = (config.get(name) or {}).get("first_day")
            # O relatório lista a campanha zerada nas semanas antes de ela rodar: "desde" conta a partir da 1ª atividade.
            active = any(str(row.get(key) or "0") not in ("0", "0.00", "0.0") for key in ("impressions", "spend"))
            if active and (first is None or row["week_from"] < first):
                first = row["week_from"]
            config[name] = {"daily_budget": row.get("daily_budget"), "roas_target": row.get("roas_target"),
                            "status": row.get("campaign_status"), "as_of": row["week_to"], "first_day": first}
        return config

    # ------------------------------------------------------------------
    # Nomes de campanha: nome anterior no Mercado Ads → nome atual; nome exibido no app
    # ------------------------------------------------------------------

    CAMPAIGN_PREVIOUS = "campanha_anterior"
    CAMPAIGN_LABEL = "nome_campanha"

    def campaign_aliases(self, workspace_id: str, profile_id: str) -> dict[str, str]:
        """Nome antigo da campanha no Mercado Ads → nome atual (a campanha foi renomeada lá)."""
        return {
            key: str(entry["value"])
            for key, entry in self.list_ads_settings(workspace_id, profile_id, self.CAMPAIGN_PREVIOUS).items()
            if entry.get("value")
        }

    @staticmethod
    def canonical_campaign(aliases: dict[str, str], name: str) -> str:
        """Segue a cadeia de renomeações (A → B → C); um ciclo devolve o próprio nome."""
        seen = {name}
        current = name
        while current in aliases:
            current = aliases[current]
            if current in seen:
                return name
            seen.add(current)
        return current

    def _with_campaign_names(self, facts: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Leitura com o nome atual da campanha; o nome do arquivo fica em ``campaign_name_original``."""
        cache: dict[tuple[str, str], dict[str, str]] = {}
        for fact in facts:
            name = fact.get("campaign_name")
            if not name:
                continue
            scope = (str(fact.get("workspace_id") or ""), str(fact.get("profile_id") or ""))
            if scope not in cache:
                cache[scope] = self.campaign_aliases(*scope) if all(scope) else {}
            aliases = cache[scope]
            if not aliases:
                continue
            current = self.canonical_campaign(aliases, str(name))
            if current != name:
                fact["campaign_name_original"] = name
                fact["campaign_name"] = current
                if fact.get("campaign_id") == name:
                    fact["campaign_id"] = current
        return facts

    def campaign_batches(self, workspace_id: str, profile_id: str, names: list[str]) -> dict[str, set[str]]:
        """Lotes (arquivos) em que cada nome de campanha aparece, como veio no arquivo."""
        if not names:
            return {}
        marks = ", ".join("?" for _ in names)
        query = f"""SELECT DISTINCT json_extract(payload, '$.campaign_name') AS name,
                           json_extract(payload, '$.import_batch_id') AS batch
                    FROM ads_metrics_daily
                    WHERE workspace_id = ? AND profile_id = ?
                      AND json_extract(payload, '$.campaign_name') IN ({marks})"""
        out: dict[str, set[str]] = {name: set() for name in names}
        with self._connection() as connection:
            for row in connection.execute(query, (workspace_id, profile_id, *names)).fetchall():
                if row["batch"]:
                    out[row["name"]].add(str(row["batch"]))
        return out

    def campaign_labels(self, workspace_id: str, profile_id: str) -> dict[str, str]:
        """Nome exibido no app para cada campanha (pelo nome atual no Mercado Ads)."""
        return {
            key: str(entry["value"])
            for key, entry in self.list_ads_settings(workspace_id, profile_id, self.CAMPAIGN_LABEL).items()
            if entry.get("value")
        }

    def list_campaign_names(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Todos os nomes de campanha já importados (como vieram no arquivo) e a última data em que apareceram."""
        query = """SELECT json_extract(payload, '$.campaign_name') AS name,
                          MAX(fact_date) AS last_seen
                   FROM ads_metrics_daily
                   WHERE workspace_id = ? AND profile_id = ? AND metric_grain = 'ad'
                     AND json_extract(payload, '$.campaign_name') IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM import_batches b
                                     WHERE b.batch_id = json_extract(ads_metrics_daily.payload, '$.import_batch_id')
                                       AND b.status <> 'active')
                   GROUP BY name ORDER BY last_seen DESC"""
        with self._connection() as connection:
            rows = connection.execute(query, (workspace_id, profile_id)).fetchall()
        aliases = self.campaign_aliases(workspace_id, profile_id)
        return [
            {"name": row["name"], "current": self.canonical_campaign(aliases, row["name"]), "last_seen": row["last_seen"]}
            for row in rows
        ]

    def get_order_lines_date_range(self, workspace_id: str, profile_id: str | None) -> dict[str, str] | None:
        """Primeira e última data de venda publicadas (sem o recorte de período), para a tela saber o que existe."""
        query = """SELECT MIN(f.fact_date) AS d0, MAX(f.fact_date) AS d1 FROM silver_facts f
                   JOIN import_batches b ON b.batch_id = f.batch_id
                   WHERE b.status = 'active' AND f.workspace_id = ? AND f.dataset_type = 'order_items'"""
        params: list[Any] = [workspace_id]
        if profile_id:
            query += " AND f.profile_id = ?"
            params.append(profile_id)
        with self._connection() as connection:
            row = connection.execute(query, tuple(params)).fetchone()
        if row is None or row["d0"] is None:
            return None
        return {"from": str(row["d0"]), "to": str(row["d1"])}

    def list_order_line_spans(self, workspace_id: str, profile_id: str | None) -> list[dict[str, str]]:
        """Primeiro e último dia de venda de cada lote ativo: dois arquivos com um buraco entre eles não cobrem o buraco."""
        query = """SELECT f.batch_id, MIN(f.fact_date) AS d0, MAX(f.fact_date) AS d1 FROM silver_facts f
                   JOIN import_batches b ON b.batch_id = f.batch_id
                   WHERE b.status = 'active' AND f.workspace_id = ? AND f.dataset_type = 'order_items'
                     AND f.fact_date IS NOT NULL"""
        params: list[Any] = [workspace_id]
        if profile_id:
            query += " AND f.profile_id = ?"
            params.append(profile_id)
        query += " GROUP BY f.batch_id ORDER BY d0"
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return [{"from": str(row["d0"])[:10], "to": str(row["d1"])[:10]} for row in rows]

    def list_order_facts_for_analysis(
        self,
        workspace_id: str,
        *,
        dataset_type: str = "order_items",
        profile_id: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        query, params = self._facts_sql(
            workspace_id, dataset_type=dataset_type, profile_id=profile_id,
            date_from=date_from, date_to=date_to,
        )
        cap = max(1, min(int(limit or self.FACTS_READ_LIMIT), self.FACTS_READ_LIMIT))
        query += " ORDER BY fact_date ASC, source_row ASC LIMIT ?"
        params.append(cap + 1)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        if len(rows) > cap:
            flag_truncated()
        return [{k: v for k, v in dict(row).items() if k != "_versao"} for row in rows[:cap]]

    def list_manual_cost_entries(
        self,
        workspace_id: str,
        *,
        profile_id: str | None = None,
    ) -> list[dict[str, Any]]:
        rows = self.list_records(
            "manual_entries",
            "workspace_id = ? AND status = 'approved' AND field_code = 'sku_unit_cost'",
            (workspace_id,),
        )
        items = [row for row in rows if profile_id is None or str(row.get("profile_id") or "") == profile_id]
        return items

    def list_silver_facts(
        self, workspace_id: str, dataset_type: str | None = None, limit: int | None = None,
        profile_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Fatos ativos (versão mais recente de cada item) no período da requisição, sem corte de 200 linhas."""
        query, params = self._facts_sql(
            workspace_id, dataset_type=dataset_type, profile_id=profile_id, date_from=None, date_to=None,
        )
        cap = max(1, min(int(limit or self.FACTS_READ_LIMIT), self.FACTS_READ_LIMIT))
        query += " ORDER BY created_at DESC LIMIT ?"
        params.append(cap + 1)
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        if len(rows) > cap:
            flag_truncated()
        return [{k: v for k, v in dict(row).items() if k != "_versao"} for row in rows[:cap]]

    def get_silver_fact_date_range(
        self, workspace_id: str, dataset_type: str, profile_id: str | None = None,
    ) -> dict[str, str | None] | None:
        query = """SELECT MIN(f.fact_date) AS date_from, MAX(f.fact_date) AS date_to
                   FROM silver_facts f
                   JOIN import_batches b ON b.batch_id = f.batch_id
                   WHERE b.status = 'active' AND f.workspace_id = ? AND f.dataset_type = ?"""
        params: list[Any] = [workspace_id, dataset_type]
        if profile_id:
            query += " AND f.profile_id = ?"
            params.append(profile_id)
        query += " AND f.fact_date IS NOT NULL"
        with self._connection() as connection:
            row = connection.execute(query, tuple(params)).fetchone()
        if row is None or row["date_from"] is None or row["date_to"] is None:
            return None
        return {"from": str(row["date_from"]), "to": str(row["date_to"])}

    def save_ads_budget(
        self, *, workspace_id: str, profile_id: str, month: str, items: list[dict[str, Any]],
        author: str, note: str | None = None,
    ) -> int:
        """Grava uma versão nova da verba de cada campanha informada (``amount`` None = sem verba)."""
        created_at = datetime.now(UTC).isoformat()
        rows = [
            (secrets.token_hex(12), workspace_id, profile_id, month, str(item["campaign"]),
             None if item.get("amount") is None else str(item["amount"]), author, note, created_at)
            for item in items
        ]
        with self._connection() as connection:
            connection.executemany(
                """INSERT INTO ads_budget_plan(entry_id, workspace_id, profile_id, month, campaign, amount,
                       author, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "ads_budget.save",
                "entity_type": "ads_budget_plan", "entity_id": f"{profile_id}:{month}",
                "after": {"month": month, "campaigns": len(rows)}, "reason": note or "verba_mensal",
            })
        return len(rows)

    def list_ads_budget(self, workspace_id: str, profile_id: str, month: str) -> list[dict[str, Any]]:
        """Última versão da verba de cada campanha no mês."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT campaign, amount, author, created_at FROM (
                       SELECT *, ROW_NUMBER() OVER (PARTITION BY campaign ORDER BY created_at DESC, entry_id DESC) AS v
                       FROM ads_budget_plan WHERE workspace_id = ? AND profile_id = ? AND month = ?
                   ) WHERE v = 1 ORDER BY campaign""",
                (workspace_id, profile_id, month),
            ).fetchall()
        return [dict(row) for row in rows]

    def save_brand_mapping(
        self, *, workspace_id: str, profile_id: str, items: list[dict[str, Any]], author: str, source: str = "tela",
    ) -> int:
        created_at = datetime.now(UTC).isoformat()
        rows = [
            (secrets.token_hex(12), workspace_id, profile_id, item["key_type"], str(item["key"]).strip(),
             (str(item["brand"]).strip() or None) if item.get("brand") is not None else None, author, source, created_at)
            for item in items
        ]
        with self._connection() as connection:
            connection.executemany(
                """INSERT INTO brand_mapping(entry_id, workspace_id, profile_id, key_type, key, brand, author, source,
                       created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "brand_mapping.save",
                "entity_type": "brand_mapping", "entity_id": profile_id,
                "after": {"entries": len(rows), "source": source}, "reason": "marca_do_anuncio",
            })
        return len(rows)

    def list_brand_mapping(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Última versão de cada chave (anúncio, SKU ou campanha), só as que têm marca."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT key_type, key, brand, author, source, created_at FROM (
                       SELECT *, ROW_NUMBER() OVER (PARTITION BY key_type, key ORDER BY created_at DESC, entry_id DESC) AS v
                       FROM brand_mapping WHERE workspace_id = ? AND profile_id = ?
                   ) WHERE v = 1 AND brand IS NOT NULL""",
                (workspace_id, profile_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def save_brand_budget_rules(
        self, *, workspace_id: str, profile_id: str, month: str, items: list[dict[str, Any]], author: str,
        valid_to: str | None = None,
    ) -> int:
        """Versão nova das regras, valendo de ``month`` até ``valid_to`` (None = sem fim)."""
        created_at = datetime.now(UTC).isoformat()

        def text(value: Any) -> str | None:
            return None if value is None else str(value)

        rows = [
            (secrets.token_hex(12), workspace_id, profile_id, month, str(item["brand"]).strip(),
             text(item.get("cap_amount")), text(item.get("floor_pct")), item.get("floor_base"),
             text(item.get("target_revenue")), text(item.get("floor_amount")), valid_to, author, created_at)
            for item in items
        ]
        with self._connection() as connection:
            connection.executemany(
                """INSERT INTO brand_budget_rule(entry_id, workspace_id, profile_id, month, brand, cap_amount, floor_pct,
                       floor_base, target_revenue, floor_amount, valid_to, author, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "brand_budget.save",
                "entity_type": "brand_budget_rule", "entity_id": f"{profile_id}:{month}",
                "after": {"valid_from": month, "valid_to": valid_to, "brands": len(rows)}, "reason": "verba_por_marca",
            })
        return len(rows)

    def list_brand_budget_rules(self, workspace_id: str, profile_id: str, month: str) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT brand, cap_amount, floor_pct, floor_base, target_revenue, floor_amount, month AS valid_from, valid_to,
                          author, created_at FROM (
                       SELECT *, ROW_NUMBER() OVER (PARTITION BY lower(brand) ORDER BY created_at DESC, entry_id DESC) AS v
                       FROM brand_budget_rule WHERE workspace_id = ? AND profile_id = ? AND month <= ?
                            AND (valid_to IS NULL OR valid_to >= ?)
                   ) WHERE v = 1""",
                (workspace_id, profile_id, month, month),
            ).fetchall()
        return [dict(row) for row in rows]

    def list_brand_budget_rule_versions(self, workspace_id: str, profile_id: str, month: str) -> list[dict[str, Any]]:
        """Todas as versões das regras do mês, da mais nova para a mais antiga (quem filtra a marca é quem chama)."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT brand, cap_amount, floor_pct, floor_base, target_revenue, floor_amount, month AS valid_from, valid_to,
                          author, created_at
                   FROM brand_budget_rule WHERE workspace_id = ? AND profile_id = ? AND month <= ?
                        AND (valid_to IS NULL OR valid_to >= ?)
                   ORDER BY created_at DESC, entry_id DESC""",
                (workspace_id, profile_id, month, month),
            ).fetchall()
        return [dict(row) for row in rows]

    # ------------------------------------------------------------------
    # Plano de verba por marca e diário de ações (append-only com versão)
    # ------------------------------------------------------------------

    def save_brand_plan(
        self, *, workspace_id: str, profile_id: str, plan_id: str | None, month: str, brand: str, mode: str,
        budget: str | None, target_acos_pct: str | None, max_acos_pct: str | None, goal_revenue: str | None,
        status: str, note: str | None, author: str, payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Grava uma versão do plano. ``plan_id`` vazio cria um plano novo; informado, versiona o existente."""
        created_at = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            latest = None
            if plan_id:
                latest = connection.execute(
                    """SELECT entry_id, version FROM brand_plan
                       WHERE workspace_id = ? AND profile_id = ? AND plan_id = ?
                       ORDER BY version DESC LIMIT 1""",
                    (workspace_id, profile_id, plan_id),
                ).fetchone()
                if latest is None:
                    raise ValueError("Plano não encontrado neste workspace.")
                version = int(latest["version"]) + 1
                supersedes = str(latest["entry_id"])
            else:
                plan_id = secrets.token_hex(8)
                version = 1
                supersedes = None
            entry_id = secrets.token_hex(12)
            connection.execute(
                """INSERT INTO brand_plan(entry_id, plan_id, version, workspace_id, profile_id, month, brand, mode,
                       budget, target_acos_pct, max_acos_pct, goal_revenue, status, note, author, created_at,
                       supersedes, payload)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (entry_id, plan_id, version, workspace_id, profile_id, month, brand.strip(), mode, budget,
                 target_acos_pct, max_acos_pct, goal_revenue, status, note, author, created_at, supersedes,
                 json.dumps(payload, ensure_ascii=False)),
            )
            lines = payload.get("campaigns") or []
            connection.executemany(
                """INSERT INTO brand_plan_line(entry_id, plan_entry_id, campaign, planned_budget, planned_daily,
                       roas_target, required_roas, expected, why, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                [
                    (secrets.token_hex(12), entry_id, str(line.get("campaign") or ""),
                     (line.get("planned") or {}).get("month"), (line.get("planned") or {}).get("daily"),
                     line.get("roas_target_suggested"), line.get("required_roas"),
                     json.dumps(line.get("expected") or {}, ensure_ascii=False), line.get("why"), created_at)
                    for line in lines
                ],
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "brand_plan.save",
                "entity_type": "brand_plan", "entity_id": f"{plan_id}:v{version}",
                "after": {"month": month, "brand": brand, "status": status, "lines": len(lines)},
                "reason": "plano_de_verba",
            })
        return {"plan_id": plan_id, "entry_id": entry_id, "version": version, "supersedes": supersedes}

    def list_brand_plans(
        self, workspace_id: str, profile_id: str, month: str | None = None, brand: str | None = None,
        include_deleted: bool = False,
    ) -> list[dict[str, Any]]:
        """Última versão de cada plano, da mais nova para a mais antiga."""
        conditions = ["workspace_id = ?", "profile_id = ?"]
        params: list[Any] = [workspace_id, profile_id]
        if month:
            conditions.append("month = ?")
            params.append(month)
        if brand:
            conditions.append("lower(brand) = lower(?)")
            params.append(brand)
        where = " AND ".join(conditions)
        deleted_filter = "" if include_deleted else "AND status <> 'excluido'"
        with self._connection() as connection:
            rows = connection.execute(
                f"""SELECT * FROM (
                        SELECT *, ROW_NUMBER() OVER (PARTITION BY plan_id ORDER BY version DESC) AS v
                        FROM brand_plan WHERE {where}
                    ) WHERE v = 1 {deleted_filter}
                    ORDER BY created_at DESC, plan_id""",
                tuple(params),
            ).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["payload"] = json.loads(item["payload"])
            result.append(item)
        return result

    def get_brand_plan(self, plan_id: str, workspace_id: str, profile_id: str) -> dict[str, Any] | None:
        """Última versão do plano, com as linhas gravadas naquela versão."""
        with self._connection() as connection:
            row = connection.execute(
                """SELECT * FROM brand_plan WHERE workspace_id = ? AND profile_id = ? AND plan_id = ?
                   ORDER BY version DESC LIMIT 1""",
                (workspace_id, profile_id, plan_id),
            ).fetchone()
            if row is None:
                return None
            lines = connection.execute(
                """SELECT campaign, planned_budget, planned_daily, roas_target, required_roas, expected, why
                   FROM brand_plan_line WHERE plan_entry_id = ? ORDER BY rowid""",
                (row["entry_id"],),
            ).fetchall()
        item = dict(row)
        item["payload"] = json.loads(item["payload"])
        item["lines"] = [{**dict(line), "expected": json.loads(line["expected"] or "{}")} for line in lines]
        return item

    def delete_brand_plan(
        self, *, plan_id: str, workspace_id: str, profile_id: str, author: str, note: str | None = None,
    ) -> dict[str, Any]:
        """Lápide: grava uma versão com status excluido; o histórico continua legível."""
        current = self.get_brand_plan(plan_id, workspace_id, profile_id)
        if current is None:
            raise ValueError("Plano não encontrado neste workspace.")
        return self.save_brand_plan(
            workspace_id=workspace_id, profile_id=profile_id, plan_id=plan_id, month=current["month"],
            brand=current["brand"], mode=current["mode"], budget=current["budget"],
            target_acos_pct=current["target_acos_pct"], max_acos_pct=current["max_acos_pct"],
            goal_revenue=current["goal_revenue"], status="excluido",
            note=note or current.get("note"), author=author, payload=current["payload"],
        )

    def save_ads_action(
        self, *, workspace_id: str, profile_id: str, action_id: str | None, month: str, brand: str,
        campaign: str | None, kind: str, amount: str | None, note: str | None, effective_date: str | None,
        status: str, author: str,
    ) -> dict[str, Any]:
        """Grava uma ação manual. ``action_id`` vazio cria; informado, versiona (correção ou lápide)."""
        created_at = datetime.now(UTC).isoformat()
        with self._connection() as connection:
            latest = None
            if action_id:
                latest = connection.execute(
                    """SELECT entry_id, version FROM ads_action
                       WHERE workspace_id = ? AND profile_id = ? AND action_id = ?
                       ORDER BY version DESC LIMIT 1""",
                    (workspace_id, profile_id, action_id),
                ).fetchone()
                if latest is None:
                    raise ValueError("Ação não encontrada neste workspace.")
                version = int(latest["version"]) + 1
                supersedes = str(latest["entry_id"])
            else:
                action_id = secrets.token_hex(8)
                version = 1
                supersedes = None
            entry_id = secrets.token_hex(12)
            connection.execute(
                """INSERT INTO ads_action(entry_id, action_id, version, workspace_id, profile_id, month, brand,
                       campaign, kind, amount, note, effective_date, status, author, created_at, supersedes)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (entry_id, action_id, version, workspace_id, profile_id, month, brand.strip(), campaign, kind,
                 amount, note, effective_date, status, author, created_at, supersedes),
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "ads_action.save",
                "entity_type": "ads_action", "entity_id": f"{action_id}:v{version}",
                "after": {"month": month, "brand": brand, "campaign": campaign, "kind": kind,
                          "amount": amount, "status": status},
                "reason": "diario_de_acoes",
            })
        return {"action_id": action_id, "entry_id": entry_id, "version": version, "supersedes": supersedes}

    def list_ads_actions(
        self, workspace_id: str, profile_id: str, month: str | None = None, brand: str | None = None,
        include_deleted: bool = False,
    ) -> list[dict[str, Any]]:
        """Última versão de cada ação, da mais recente para a mais antiga."""
        conditions = ["workspace_id = ?", "profile_id = ?"]
        params: list[Any] = [workspace_id, profile_id]
        if month:
            conditions.append("month = ?")
            params.append(month)
        if brand:
            conditions.append("lower(brand) = lower(?)")
            params.append(brand)
        where = " AND ".join(conditions)
        deleted_filter = "" if include_deleted else "AND status <> 'excluida'"
        with self._connection() as connection:
            rows = connection.execute(
                f"""SELECT * FROM (
                        SELECT *, ROW_NUMBER() OVER (PARTITION BY action_id ORDER BY version DESC) AS v
                        FROM ads_action WHERE {where}
                    ) WHERE v = 1 {deleted_filter}
                    ORDER BY COALESCE(effective_date, created_at) DESC, created_at DESC, action_id""",
                tuple(params),
            ).fetchall()
        return [dict(row) for row in rows]

    def delete_ads_action(
        self, *, action_id: str, workspace_id: str, profile_id: str, author: str,
    ) -> dict[str, Any]:
        """Lápide da ação: nova versão com status excluida."""
        with self._connection() as connection:
            row = connection.execute(
                """SELECT * FROM ads_action WHERE workspace_id = ? AND profile_id = ? AND action_id = ?
                   ORDER BY version DESC LIMIT 1""",
                (workspace_id, profile_id, action_id),
            ).fetchone()
        if row is None:
            raise ValueError("Ação não encontrada neste workspace.")
        current = dict(row)
        return self.save_ads_action(
            workspace_id=workspace_id, profile_id=profile_id, action_id=action_id, month=current["month"],
            brand=current["brand"], campaign=current.get("campaign"), kind=current["kind"],
            amount=current.get("amount"), note=current.get("note"),
            effective_date=current.get("effective_date"), status="excluida", author=author,
        )

    def save_brand_aliases(
        self, *, workspace_id: str, profile_id: str, items: list[dict[str, Any]], author: str,
    ) -> int:
        created_at = datetime.now(UTC).isoformat()
        rows = [
            (secrets.token_hex(12), workspace_id, profile_id, item["source_key"], item["source_name"],
             item.get("target_brand") or None, author, created_at)
            for item in items
        ]
        with self._connection() as connection:
            connection.executemany(
                """INSERT INTO brand_alias(entry_id, workspace_id, profile_id, source_key, source_name, target_brand,
                       author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "brand_alias.save",
                "entity_type": "brand_alias", "entity_id": profile_id,
                "after": {"entries": len(rows)}, "reason": "agrupar_marcas",
            })
        return len(rows)

    def list_brand_aliases(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Último agrupamento de cada nome de origem (só os que apontam para uma marca)."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT source_key, source_name, target_brand, author, created_at FROM (
                       SELECT *, ROW_NUMBER() OVER (PARTITION BY source_key ORDER BY created_at DESC, entry_id DESC) AS v
                       FROM brand_alias WHERE workspace_id = ? AND profile_id = ?
                   ) WHERE v = 1 AND target_brand IS NOT NULL""",
                (workspace_id, profile_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def save_general_cost(self, *, workspace_id: str, profile_id: str, item: dict[str, Any], author: str) -> str:
        """Grava um trecho de vigência de um custo (novo custo, novo valor a partir de um mês ou desativação)."""
        created_at = datetime.now(UTC).isoformat()
        cost_id = item.get("cost_id") or secrets.token_hex(8)
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO general_cost(entry_id, workspace_id, profile_id, cost_id, name, kind, category, amount,
                       valid_from, valid_to, active, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (secrets.token_hex(12), workspace_id, profile_id, cost_id, item["name"], item["kind"], item["category"],
                 None if item.get("amount") is None else str(item["amount"]), item["valid_from"], item.get("valid_to"),
                 1 if item.get("active", True) else 0, author, created_at),
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "general_cost.save",
                "entity_type": "general_cost", "entity_id": cost_id,
                "after": {k: item.get(k) for k in ("name", "kind", "category", "valid_from", "valid_to", "active")},
                "reason": "custos_gerais",
            })
        return cost_id

    def list_general_costs(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Todos os trechos de todos os custos, do mais antigo para o mais novo."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT cost_id, name, kind, category, amount, valid_from, valid_to, active, author, created_at
                   FROM general_cost WHERE workspace_id = ? AND profile_id = ? ORDER BY created_at, entry_id""",
                (workspace_id, profile_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def save_ads_settings(
        self, *, workspace_id: str, profile_id: str, name: str, items: list[dict[str, Any]], author: str,
    ) -> int:
        created_at = datetime.now(UTC).isoformat()
        rows = [
            (secrets.token_hex(12), workspace_id, profile_id, name, str(item["scope_key"]),
             None if item.get("value") in (None, "") else str(item["value"]), author, created_at)
            for item in items
        ]
        with self._connection() as connection:
            connection.executemany(
                """INSERT INTO ads_setting(entry_id, workspace_id, profile_id, name, scope_key, value, author, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": f"ads_setting.{name}",
                "entity_type": "ads_setting", "entity_id": profile_id, "after": {"entries": len(rows)}, "reason": name,
            })
        return len(rows)

    def list_ads_settings(self, workspace_id: str, profile_id: str, name: str) -> dict[str, dict[str, Any]]:
        """Última versão de cada chave da premissa ``name`` (só as que têm valor)."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT scope_key, value, author, created_at FROM (
                       SELECT *, ROW_NUMBER() OVER (PARTITION BY scope_key ORDER BY created_at DESC, entry_id DESC) AS v
                       FROM ads_setting WHERE workspace_id = ? AND profile_id = ? AND name = ?
                   ) WHERE v = 1 AND value IS NOT NULL""",
                (workspace_id, profile_id, name),
            ).fetchall()
        return {row["scope_key"]: dict(row) for row in rows}

    def save_ads_targets(
        self, *, workspace_id: str, profile_id: str, items: list[dict[str, Any]], author: str,
    ) -> int:
        created_at = datetime.now(UTC).isoformat()
        rows = [
            (secrets.token_hex(12), workspace_id, profile_id, item["scope"], str(item["scope_key"]),
             None if item.get("acos_max_pct") is None else str(item["acos_max_pct"]), author, created_at)
            for item in items
        ]
        with self._connection() as connection:
            connection.executemany(
                """INSERT INTO ads_efficiency_target(entry_id, workspace_id, profile_id, scope, scope_key, acos_max_pct,
                       author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                rows,
            )
            self._insert_audit(connection, {
                "audit_id": secrets.token_hex(12), "principal": author, "action": "ads_target.save",
                "entity_type": "ads_efficiency_target", "entity_id": profile_id,
                "after": {"entries": len(rows)}, "reason": "acos_maximo",
            })
        return len(rows)

    def list_ads_targets(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT scope, scope_key, acos_max_pct, author, created_at FROM (
                       SELECT *, ROW_NUMBER() OVER (PARTITION BY scope, scope_key ORDER BY created_at DESC, entry_id DESC) AS v
                       FROM ads_efficiency_target WHERE workspace_id = ? AND profile_id = ?
                   ) WHERE v = 1 AND acos_max_pct IS NOT NULL""",
                (workspace_id, profile_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def has_published_data(self, workspace_id: str | None = None) -> bool:
        """Existe venda ou Ads publicados (lote ativo) neste workspace?"""
        query = "SELECT 1 FROM import_batches WHERE status = 'active'"
        params: tuple[Any, ...] = ()
        if workspace_id is not None:
            query += " AND workspace_id = ?"
            params = (workspace_id,)
        with self._connection() as connection:
            if connection.execute(query + " LIMIT 1", params).fetchone():
                return True
            ads = "SELECT 1 FROM ads_metrics_daily" + (" WHERE workspace_id = ?" if workspace_id else "") + " LIMIT 1"
            return connection.execute(ads, params).fetchone() is not None

    def list_ads_report_periods(self, workspace_id: str, profile_id: str) -> list[dict[str, Any]]:
        """Períodos de Ads já publicados (fora lotes revertidos), por origem."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT data_source_id,
                          COALESCE(json_extract(payload, '$.period_start'), fact_date) AS period_start,
                          fact_date AS period_end, COUNT(*) AS facts,
                          MAX(json_extract(payload, '$.import_batch_id')) AS batch_id
                   FROM ads_metrics_daily
                   WHERE workspace_id = ? AND profile_id = ? AND NOT EXISTS (
                       SELECT 1 FROM import_batches b
                       WHERE b.batch_id = json_extract(ads_metrics_daily.payload, '$.import_batch_id')
                         AND b.status <> 'active')
                   GROUP BY data_source_id, period_start, period_end
                   ORDER BY period_start""",
                (workspace_id, profile_id),
            ).fetchall()
        return [dict(row) for row in rows]

    def existing_order_item_keys(
        self, workspace_id: str, profile_id: str, date_from: str, date_to: str,
    ) -> set[str]:
        """Chaves ``pedido|item`` já publicadas no intervalo (para mostrar novos × atualizados)."""
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT DISTINCT json_extract(f.payload, '$.order_id') || '|' || json_extract(f.payload, '$.order_item_id') AS k
                   FROM silver_facts f JOIN import_batches b ON b.batch_id = f.batch_id
                   WHERE b.status = 'active' AND f.workspace_id = ? AND f.profile_id = ?
                     AND f.dataset_type = 'order_items' AND f.fact_date BETWEEN ? AND ?
                     AND json_extract(f.payload, '$.order_item_id') IS NOT NULL""",
                (workspace_id, profile_id, date_from, date_to),
            ).fetchall()
        return {str(row["k"]) for row in rows}

    def get_ads_metric_date_range(
        self, workspace_id: str, profile_id: str,
    ) -> dict[str, str | None] | None:
        with self._connection() as connection:
            row = connection.execute(
                """SELECT MIN(fact_date) AS date_from, MAX(fact_date) AS date_to
                   FROM ads_metrics_daily WHERE workspace_id = ? AND profile_id = ?""",
                (workspace_id, profile_id),
            ).fetchone()
        if row is None or row["date_from"] is None or row["date_to"] is None:
            return None
        return {"from": str(row["date_from"]), "to": str(row["date_to"])}

    # ------------------------------------------------------------------
    # Fatos diários nativos de Ads (persistência local, append-only)
    # ------------------------------------------------------------------

    def insert_ads_metric(self, payload: dict[str, Any]) -> bool:
        """Insere um fato diário sem sobrescrever uma observação já registrada.

        ``False`` indica colisão de ID ou chave natural. Valores monetários e
        atribuição completa permanecem no payload canônico; colunas separadas
        servem apenas para escopo, unicidade e filtros.
        """

        attribution_rule = payload.get("attribution_rule") or ""
        if hasattr(attribution_rule, "value"):
            attribution_rule = attribution_rule.value
        window = payload.get("attribution_window_days")
        normalized = {
            "metric_id": str(payload["id"]),
            "workspace_id": str(payload["workspace_id"]),
            "profile_id": str(payload["profile_id"]),
            "data_source_id": str(payload["data_source_id"]),
            "metric_grain": str(payload["metric_grain"]),
            "entity_id": str(payload["entity_id"]),
            "fact_date": str(payload["date"]),
            "campaign_id": payload.get("campaign_id"),
            "ad_group_id": payload.get("ad_group_id"),
            "ad_id": payload.get("ad_id"),
            "attribution_window_key": int(window) if window is not None else -1,
            "attribution_rule_key": str(attribution_rule),
            "currency": str(payload["currency"]),
            "payload": json.dumps(payload, sort_keys=True, default=str),
            "created_at": datetime.now(UTC).isoformat(),
        }
        with self._connection() as connection:
            try:
                connection.execute(
                    """INSERT INTO ads_metrics_daily(
                           metric_id, workspace_id, profile_id, data_source_id, metric_grain,
                           entity_id, fact_date, campaign_id, ad_group_id, ad_id,
                           attribution_window_key, attribution_rule_key, currency, payload, created_at
                       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    tuple(normalized.values()),
                )
            except sqlite3.IntegrityError:
                return False
            connection.execute("DELETE FROM query_cache")
        return True

    def list_ads_metrics(
        self,
        *,
        workspace_id: str | None = None,
        profile_id: str | None = None,
        data_source_id: str | None = None,
        campaign_id: str | None = None,
        ad_group_id: str | None = None,
        ad_id: str | None = None,
        grain: str | None = None,
        start_date: str | None = None,
        end_date: str | None = None,
        attribution_window_days: int | None = None,
    ) -> list[dict[str, Any]]:
        # Fatos de um lote revertido ficam guardados (append-only), mas não entram nas leituras.
        query = """SELECT payload FROM ads_metrics_daily WHERE NOT EXISTS (
                       SELECT 1 FROM import_batches b
                       WHERE b.batch_id = json_extract(ads_metrics_daily.payload, '$.import_batch_id')
                         AND b.status <> 'active')"""
        params: list[Any] = []
        filters = (
            ("workspace_id", workspace_id),
            ("profile_id", profile_id),
            ("data_source_id", data_source_id),
            ("campaign_id", campaign_id),
            ("ad_group_id", ad_group_id),
            ("ad_id", ad_id),
            ("metric_grain", grain),
        )
        for column, value in filters:
            if value is not None:
                query += f" AND {column} = ?"
                params.append(value)
        # Fato de período (relatório mensal, por exemplo) só entra se o período inteiro couber no
        # intervalo pedido; fato diário não tem period_start e cai na própria data.
        if start_date is not None:
            query += " AND COALESCE(json_extract(payload, '$.period_start'), fact_date) >= ?"
            params.append(start_date)
        if end_date is not None:
            query += " AND fact_date <= ?"
            params.append(end_date)
        period = current_period()
        if start_date is None and end_date is None and period is not None:
            # Fato de período (relatório mensal) só entra se o período inteiro couber no recorte.
            if period.iso_from:
                query += " AND COALESCE(json_extract(payload, '$.period_start'), fact_date) >= ?"
                params.append(period.iso_from)
            if period.iso_to:
                query += " AND fact_date <= ?"
                params.append(period.iso_to)
        if attribution_window_days is not None:
            query += " AND attribution_window_key = ?"
            params.append(attribution_window_days)
        query += " ORDER BY fact_date, metric_id"
        with self._connection() as connection:
            rows = connection.execute(query, tuple(params)).fetchall()
        return self._with_campaign_names([json.loads(row["payload"]) for row in rows])

    # ------------------------------------------------------------------
    # Cache analítico e fingerprint de dados
    # ------------------------------------------------------------------

    def get_cache(self, key: str, ttl_seconds: int = 300) -> dict[str, Any] | None:
        key = f"{key}:{cache_suffix()}"
        with self._connection() as connection:
            row = connection.execute(
                "SELECT payload, created_at FROM query_cache WHERE cache_key = ?", (key,)
            ).fetchone()
        if row is None:
            return None
        created = datetime.fromisoformat(row["created_at"])
        age = (datetime.now(UTC) - created).total_seconds()
        if age > ttl_seconds or age < 0:
            return None
        return json.loads(row["payload"])

    def set_cache(self, key: str, payload: dict[str, Any]) -> None:
        key = f"{key}:{cache_suffix()}"
        now = datetime.now(UTC)
        with self._connection() as connection:
            connection.execute(
                """INSERT INTO query_cache(cache_key, payload, created_at) VALUES (?, ?, ?)
                   ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload,
                   created_at = excluded.created_at""",
                (key, json.dumps(payload, sort_keys=True, default=str),
                 now.isoformat()),
            )
            # Entradas vencidas nunca mais são lidas (a chave carrega a versão dos dados) e só
            # ocupariam espaço: some com o que passou da retenção a cada gravação.
            cutoff = (now - timedelta(days=CACHE_RETENTION_DAYS)).isoformat()
            connection.execute("DELETE FROM query_cache WHERE created_at < ?", (cutoff,))

    def invalidate_cache(self, prefix: str | None = None) -> None:
        with self._connection() as connection:
            if prefix:
                connection.execute("DELETE FROM query_cache WHERE cache_key LIKE ?", (f"{prefix}%",))
            else:
                connection.execute("DELETE FROM query_cache")

    def data_fingerprint(self) -> str:
        """Identidade do que muda uma leitura analítica sem entrar um lote novo.

        Cobre custo, verba, alvo, guarda-corpo, entrada manual aprovada, plano de marca, anotação
        semanal e a DRE da empresa — o que uma tela lê e pode mudar entre duas aberturas sem que
        `data_version` mude. `MAX(rowid)` pega inserção em qualquer tabela; o carimbo de tempo só é
        consultado onde a linha é editada no lugar (senão o custo de `MAX(coluna)` sem índice seria
        pago em toda leitura); `COUNT(*)` só nas tabelas pequenas, onde apagar é permitido.
        """
        parts: list[str] = []
        with self._connection() as connection:
            for table, stamp, count_rows in _FINGERPRINT_TABLES:
                parts.append(_table_stamp(connection, table, stamp, count_rows))
        return hashlib.sha256("|".join(parts).encode()).hexdigest()[:16]

    # ------------------------------------------------------------------
    # Backup e restauração locais
    # ------------------------------------------------------------------

    MAX_RESTORE_DB_BYTES = 2 * 1024 * 1024 * 1024

    def backup_to(self, target: Path) -> Path:
        """Cópia consistente do banco com a API de backup online do SQLite.

        Copiar o arquivo com cópia de bytes durante uma escrita gera um banco
        corrompido; a API de backup lê páginas sob o lock do próprio SQLite.
        """
        self.initialize()
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_name(target.name + ".tmp")
        temp.unlink(missing_ok=True)
        source = self._connect()
        destination = sqlite3.connect(temp)
        try:
            source.backup(destination)
        finally:
            destination.close()
            source.close()
        temp.replace(target)
        return target

    def backup_bytes(self) -> bytes:
        import tempfile

        with tempfile.TemporaryDirectory() as directory:
            snapshot = self.backup_to(Path(directory) / "app.db")
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                archive.write(snapshot, arcname="app.db")
                archive.writestr("manifest.json", json.dumps({
                    "schema_version": SCHEMA_VERSION,
                    "created_at": datetime.now(UTC).isoformat(),
                    "database": "app.db",
                }, sort_keys=True))
            return buffer.getvalue()

    def _carry_operators_into(self, candidate: Path) -> int:
        """Leva os operadores atuais para um backup que não tem nenhum.

        Caso típico: levar o banco do uso local (sem login) para o servidor web.
        Sem isso a restauração apagaria o administrador e trancaria todo mundo
        fora até um novo reinício com `DASH_ADMIN_PASSWORD`. O segredo de sessão
        também é mantido, para quem restaurou continuar conectado.
        """
        current = self.list_operators()
        if not current:
            return 0
        target = sqlite3.connect(candidate)
        target.row_factory = sqlite3.Row
        try:
            if target.execute("SELECT COUNT(*) FROM local_operators").fetchone()[0]:
                return 0
            with self._connection() as live:
                operators = live.execute("SELECT * FROM local_operators").fetchall()
                assignments = live.execute("SELECT * FROM operator_workspaces").fetchall()
                secret = live.execute("SELECT secret FROM auth_secret WHERE id = 1").fetchone()
            tables = {
                row[0] for row in target.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
            }
            for ddl in (
                (
                    "CREATE TABLE IF NOT EXISTS operator_workspaces (operator_id TEXT NOT NULL, "
                    "workspace_id TEXT NOT NULL, created_at TEXT NOT NULL, "
                    "PRIMARY KEY (operator_id, workspace_id))"
                ),
                "CREATE TABLE IF NOT EXISTS auth_secret (id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL)",
            ):
                target.execute(ddl)
            columns = [
                row[1] for row in target.execute("PRAGMA table_info(local_operators)").fetchall()
            ]
            for operator in operators:
                # sqlite3.Row itera valores, não chaves: keys() é necessário aqui.
                values = {key: operator[key] for key in operator.keys() if key in columns}  # noqa: SIM118
                target.execute(
                    f"INSERT INTO local_operators({', '.join(values)}) "
                    f"VALUES ({', '.join('?' for _ in values)})",
                    tuple(values.values()),
                )
            workspaces = [
                row[0] for row in target.execute("SELECT workspace_id FROM workspaces").fetchall()
            ] if "workspaces" in tables else []
            now = datetime.now(UTC).isoformat()
            for row in assignments:
                target.execute(
                    "INSERT OR IGNORE INTO operator_workspaces(operator_id, workspace_id, created_at) VALUES (?, ?, ?)",
                    (row["operator_id"], row["workspace_id"], row["created_at"]),
                )
            for operator in operators:
                if operator["role"] == "admin":
                    for workspace_id in workspaces:
                        target.execute(
                            "INSERT OR IGNORE INTO operator_workspaces(operator_id, workspace_id, created_at) "
                            "VALUES (?, ?, ?)",
                            (operator["operator_id"], workspace_id, now),
                        )
            if secret is not None:
                target.execute(
                    "INSERT INTO auth_secret(id, secret) VALUES (1, ?) "
                    "ON CONFLICT(id) DO UPDATE SET secret = excluded.secret",
                    (secret["secret"],),
                )
            target.commit()
            return len(operators)
        finally:
            target.close()

    def restore_from_bytes(self, data: bytes) -> Path:
        """Restaura um backup .zip validado e guarda uma cópia do banco atual antes.

        Retorna o caminho da cópia de segurança feita antes de restaurar.
        """
        import tempfile

        try:
            archive = zipfile.ZipFile(BytesIO(data))
        except zipfile.BadZipFile as error:
            raise ValueError("O arquivo não é um backup .zip válido.") from error
        with archive:
            if "app.db" not in archive.namelist():
                raise ValueError("O backup não contém app.db.")
            if archive.getinfo("app.db").file_size > self.MAX_RESTORE_DB_BYTES:
                raise ValueError("O banco dentro do backup excede 2 GB.")
            content = archive.read("app.db")
        with tempfile.TemporaryDirectory() as directory:
            candidate = Path(directory) / "candidate.db"
            candidate.write_bytes(content)
            check = sqlite3.connect(candidate)
            try:
                integrity = check.execute("PRAGMA integrity_check").fetchone()
                tables = {row[0] for row in check.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                )}
            except sqlite3.DatabaseError as error:
                raise ValueError("O app.db do backup não é um banco SQLite legível.") from error
            finally:
                check.close()
            if not integrity or integrity[0] != "ok":
                raise ValueError("O app.db do backup falhou na verificação de integridade.")
            if not {"local_schema_meta", "local_operators"}.issubset(tables):
                raise ValueError("O app.db do backup não é um banco do Dash Analytics.")
            self._carry_operators_into(candidate)
            stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")
            safety = self.backup_to(self.db_path.with_name(f"{self.db_path.stem}.antes-restore-{stamp}.db"))
            source = sqlite3.connect(candidate)
            destination = self._connect()
            try:
                source.backup(destination)
            finally:
                destination.close()
                source.close()
        self.initialize()
        return safety

    # ------------------------------------------------------------------
    # Tabelas genéricas de Ads e Orgânicos (planilha)
    # ------------------------------------------------------------------

    # Allowlist de tabelas: frozenset para que nada possa acrescentar uma tabela em runtime.
    _ALLOWED_TABLES: ClassVar[frozenset[str]] = frozenset({"ads_daily_facts", "organic_daily_facts"})

    def insert_generic(self, table: str, payload: dict[str, Any]) -> str:
        """Insere um registro em uma tabela genérica de fatos (Ads ou orgânicos).

        Retorna o fact_id gerado. Tabelas permitidas: ads_daily_facts, organic_daily_facts.
        """
        if table not in self._ALLOWED_TABLES:
            raise ValueError(f"Tabela não permitida: {table!r}")
        self.initialize()
        import uuid as _uuid
        fact_id = str(_uuid.uuid4())
        col_names = ["fact_id"] + [k for k in payload]
        placeholders = ", ".join("?" * len(col_names))
        values = [fact_id] + [payload[k] for k in payload]
        with self._connection() as conn:
            conn.execute(
                f"INSERT OR IGNORE INTO {table} ({', '.join(col_names)}) VALUES ({placeholders})",
                values,
            )
        return fact_id

    def list_generic(
        self,
        table: str,
        filters: dict[str, Any] | None = None,
        limit: int = 10_000,
    ) -> list[dict[str, Any]]:
        """Lista registros de uma tabela genérica com filtros opcionais por colunas exatas."""
        if table not in self._ALLOWED_TABLES:
            raise ValueError(f"Tabela não permitida: {table!r}")
        self.initialize()
        where_parts: list[str] = []
        params: list[Any] = []
        for key, value in (filters or {}).items():
            where_parts.append(f"{key} = ?")
            params.append(value)
        where_clause = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""
        params.append(limit)
        with self._connection() as conn:
            rows = conn.execute(
                f"SELECT * FROM {table} {where_clause} ORDER BY fact_date DESC LIMIT ?",
                params,
            ).fetchall()
        return [dict(row) for row in rows]

    def delete_generic_batch(self, table: str, import_batch_id: str) -> int:
        """Remove todos os fatos de um batch importado (rollback de importação)."""
        if table not in self._ALLOWED_TABLES:
            raise ValueError(f"Tabela não permitida: {table!r}")
        self.initialize()
        with self._connection() as conn:
            cursor = conn.execute(
                f"DELETE FROM {table} WHERE import_batch_id = ?", (import_batch_id,)
            )
            return cursor.rowcount
