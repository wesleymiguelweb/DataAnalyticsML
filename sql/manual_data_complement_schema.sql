-- DDL de referência PostgreSQL para complementos manuais e execuções analíticas.
-- Integrar como migrations Alembic após revisão do modelo de domínio.
-- Não executar diretamente em produção sem definir FKs para as tabelas reais,
-- RLS por workspace, papéis e política de retenção.

CREATE TABLE IF NOT EXISTS manual_data_entries (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    profile_id UUID NOT NULL,
    data_source_id UUID NOT NULL,
    entity_type TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    field_code TEXT NOT NULL,
    value_json JSONB NOT NULL,
    unit TEXT NULL,
    currency_code CHAR(3) NULL,
    valid_from TIMESTAMPTZ NOT NULL,
    valid_to TIMESTAMPTZ NULL,
    period_from DATE NULL,
    period_to DATE NULL,
    observed_at TIMESTAMPTZ NULL,
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ('supplement','correction','relationship','allocation','assumption')),
    reason TEXT NOT NULL,
    allocation_method TEXT NULL,
    is_estimated BOOLEAN NOT NULL DEFAULT FALSE,
    supersedes_entry_id UUID NULL REFERENCES manual_data_entries(id),
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_manual_validity CHECK (valid_to IS NULL OR valid_to > valid_from),
    CONSTRAINT ck_manual_period CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from),
    CONSTRAINT ck_manual_currency CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'),
    CONSTRAINT ck_manual_allocation_estimated CHECK (entry_kind <> 'allocation' OR is_estimated = TRUE)
);

CREATE INDEX IF NOT EXISTS ix_manual_data_entity_field_validity
    ON manual_data_entries (workspace_id, profile_id, entity_type, entity_key, field_code, valid_from, valid_to);
CREATE INDEX IF NOT EXISTS ix_manual_data_status
    ON manual_data_entries (workspace_id, profile_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_manual_data_source
    ON manual_data_entries (data_source_id);

CREATE TABLE IF NOT EXISTS manual_data_entry_events (
    id UUID PRIMARY KEY,
    manual_data_entry_id UUID NOT NULL REFERENCES manual_data_entries(id),
    event_type TEXT NOT NULL CHECK (event_type IN ('created','submitted','approved','rejected','superseded')),
    state_after TEXT NOT NULL CHECK (state_after IN ('draft','pending_review','approved','rejected','superseded')),
    actor_id UUID NOT NULL,
    reason TEXT NULL,
    before_reference JSONB NULL,
    after_reference JSONB NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_manual_entry_events_entry
    ON manual_data_entry_events (manual_data_entry_id, occurred_at);

CREATE TABLE IF NOT EXISTS analysis_runs (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL,
    requested_by UUID NOT NULL,
    analysis_type TEXT NOT NULL CHECK (analysis_type IN ('descriptive','exploratory','diagnostic','predictive')),
    template_id TEXT NULL,
    title TEXT NOT NULL,
    query_fingerprint TEXT NOT NULL,
    metric_catalog_version TEXT NOT NULL,
    analysis_catalog_version TEXT NOT NULL,
    filters_json JSONB NOT NULL,
    dimensions_json JSONB NOT NULL,
    period_from DATE NOT NULL,
    period_to_exclusive DATE NOT NULL,
    timezone TEXT NOT NULL,
    currency_code CHAR(3) NULL,
    grain TEXT NOT NULL,
    methodology_json JSONB NOT NULL,
    source_batch_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    coverage_json JSONB NOT NULL,
    quality_json JSONB NOT NULL,
    lineage_json JSONB NOT NULL,
    model_id TEXT NULL,
    model_version TEXT NULL,
    backtest_json JSONB NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','complete','partial','failed','unavailable')),
    calculated_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    parent_analysis_run_id UUID NULL REFERENCES analysis_runs(id),
    CONSTRAINT ck_analysis_period CHECK (period_to_exclusive > period_from),
    CONSTRAINT ck_analysis_currency CHECK (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$')
);

CREATE INDEX IF NOT EXISTS ix_analysis_runs_scope_created
    ON analysis_runs (workspace_id, analysis_type, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_analysis_runs_fingerprint
    ON analysis_runs (workspace_id, query_fingerprint);

CREATE TABLE IF NOT EXISTS analysis_run_outputs (
    id UUID PRIMARY KEY,
    analysis_run_id UUID NOT NULL REFERENCES analysis_runs(id),
    output_type TEXT NOT NULL CHECK (output_type IN ('metrics','table','timeseries','finding','forecast','artifact')),
    metric_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    output_schema_version TEXT NOT NULL,
    artifact_reference TEXT NULL,
    payload_reference JSONB NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_analysis_outputs_run
    ON analysis_run_outputs (analysis_run_id, output_type);


-- Entradas e eventos são append-only. Para corrigir, inserir nova entrada e
-- referenciar a anterior em supersedes_entry_id; nunca atualizar valor histórico.
CREATE OR REPLACE FUNCTION prevent_manual_audit_mutation()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'manual data and audit events are append-only; insert a new version/event';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_manual_data_entries_append_only ON manual_data_entries;
CREATE TRIGGER trg_manual_data_entries_append_only
BEFORE UPDATE OR DELETE ON manual_data_entries
FOR EACH ROW EXECUTE FUNCTION prevent_manual_audit_mutation();

DROP TRIGGER IF EXISTS trg_manual_data_entry_events_append_only ON manual_data_entry_events;
CREATE TRIGGER trg_manual_data_entry_events_append_only
BEFORE UPDATE OR DELETE ON manual_data_entry_events
FOR EACH ROW EXECUTE FUNCTION prevent_manual_audit_mutation();
