"""Serviços de planejamento: metas, guardrails, entradas manuais e quarentena.

Nenhum campo é aceito sem definição prévia nos catálogos semânticos. Valores
ausentes permanecem ausentes; correções são append-only e aprovadas por humano.
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from backend.app.core.local_db import LocalStore

ROOT = Path(__file__).resolve().parents[3]
METRIC_CATALOG = ROOT / "metrics" / "metric_catalog.yml"
MANUAL_CATALOG = ROOT / "metrics" / "manual_input_catalog.yml"


class PlanningValidationError(ValueError):
    pass


@lru_cache(maxsize=1)
def allowed_metric_ids() -> frozenset[str]:
    try:
        payload = yaml.safe_load(METRIC_CATALOG.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return frozenset()
    metrics = payload.get("metrics", {}) if isinstance(payload, dict) else {}
    return frozenset(str(key) for key in metrics)


@lru_cache(maxsize=1)
def manual_field_catalog() -> dict[str, dict[str, Any]]:
    try:
        payload = yaml.safe_load(MANUAL_CATALOG.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return {}
    fields = payload.get("fields", {}) if isinstance(payload, dict) else {}
    return fields if isinstance(fields, dict) else {}


def decimal_value(value: str, field: str) -> str:
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError) as error:
        raise PlanningValidationError(f"{field} deve ser decimal.") from error
    if not parsed.is_finite():
        raise PlanningValidationError(f"{field} deve ser finito.")
    return str(parsed)


def require_metric(metric_id: str) -> str:
    if metric_id not in allowed_metric_ids():
        raise PlanningValidationError(f"metric_id não definido no catálogo: {metric_id}")
    return metric_id


def require_manual_field(field_code: str) -> dict[str, Any]:
    catalog = manual_field_catalog()
    if field_code not in catalog:
        raise PlanningValidationError(f"Campo manual não definido no catálogo: {field_code}")
    return catalog[field_code]


def create_target(store: LocalStore, *, workspace_id: str, profile_id: str, metric_id: str,
                  grain: str, period_start: date, period_end: date, target_value: str,
                  entity_id: str | None, created_by: str) -> dict[str, Any]:
    if period_end < period_start:
        raise PlanningValidationError("period_end não pode ser anterior a period_start.")
    if grain not in {"account", "category", "campaign", "ad", "sku"}:
        raise PlanningValidationError("grain inválido.")
    target_id = str(uuid.uuid4())
    payload = {
        "target_id": target_id,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "metric_id": require_metric(metric_id),
        "grain": grain,
        "entity_id": entity_id,
        "period_start": period_start.isoformat(),
        "period_end": period_end.isoformat(),
        "target_value": decimal_value(target_value, "target_value"),
        "created_by": created_by,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "status": "active",
    }
    store.insert_record("targets", {
        "target_id": target_id,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "metric_id": metric_id,
        "grain": grain,
        "entity_id": entity_id,
        "period_start": payload["period_start"],
        "period_end": payload["period_end"],
        "created_at": payload["created_at"],
    }, payload)
    return payload


def create_guardrail(store: LocalStore, *, workspace_id: str, profile_id: str, metric_id: str,
                     grain: str, min_value: str, max_value: str | None,
                     effective_from: date, entity_id: str | None, created_by: str) -> dict[str, Any]:
    if grain not in {"account", "category", "campaign", "ad", "sku"}:
        raise PlanningValidationError("grain inválido.")
    guardrail_id = str(uuid.uuid4())
    payload = {
        "guardrail_id": guardrail_id,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "metric_id": require_metric(metric_id),
        "grain": grain,
        "entity_id": entity_id,
        "min_value": decimal_value(min_value, "min_value"),
        "max_value": decimal_value(max_value, "max_value") if max_value else None,
        "effective_from": effective_from.isoformat(),
        "created_by": created_by,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "status": "active",
    }
    store.insert_record("guardrails", {
        "guardrail_id": guardrail_id,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "metric_id": metric_id,
        "grain": grain,
        "entity_id": entity_id,
        "effective_from": payload["effective_from"],
        "created_at": payload["created_at"],
    }, payload)
    return payload


def create_manual_entry(store: LocalStore, *, workspace_id: str, profile_id: str,
                        entity_type: str, entity_id: str, field_code: str, value: str,
                        currency_code: str | None, valid_from: date, justification: str,
                        entry_kind: str, created_by: str, supersedes: str | None,
                        period_start: date | None = None, period_end: date | None = None,
                        revenue_definition: str | None = None, scope_complete: bool = False,
                        origin: str | None = None) -> dict[str, Any]:
    """``origin``: de onde veio o valor ("planilha" quando foi importado de arquivo, "digitado" na tela)."""
    definition = require_manual_field(field_code)
    allowed_entities = definition.get("entity_types", []) if definition else []
    if allowed_entities and entity_type not in allowed_entities:
        raise PlanningValidationError(
            f"Entidade '{entity_type}' não é permitida para o campo {field_code}."
        )
    kinds = set(definition.get("entry_kinds", ["supplement", "correction"])) if definition else {"supplement", "correction"}
    if entry_kind not in kinds:
        entry_kind = str(definition.get("default_entry_kind", "supplement"))
    if entry_kind == "correction" and not justification.strip():
        raise PlanningValidationError("Correção exige justificativa.")
    if not justification.strip():
        raise PlanningValidationError("Justificativa é obrigatória conforme o catálogo.")

    if field_code == "total_profile_sales":
        if entity_type != "profile" or entity_id != profile_id:
            raise PlanningValidationError("Receita total deve pertencer ao perfil selecionado.")
        if period_start is None or period_end is None or period_end < period_start:
            raise PlanningValidationError("Informe o período completo da receita, com início e fim válidos.")
        if valid_from != period_start:
            raise PlanningValidationError("A vigência deve coincidir com o início do período informado.")
        if not currency_code or not re.fullmatch(r"[A-Z]{3}", currency_code):
            raise PlanningValidationError("Informe a moeda ISO da receita, por exemplo BRL.")
        allowed_definitions = set(definition.get("revenue_definitions", [])) if definition else set()
        if revenue_definition not in allowed_definitions:
            raise PlanningValidationError("Selecione uma definição de receita prevista no catálogo.")
        if not scope_complete:
            raise PlanningValidationError("Confirme que a receita cobre todas as vendas do perfil no período.")
        amount = Decimal(decimal_value(value, "value"))
        if amount < 0:
            raise PlanningValidationError("Receita total não pode ser negativa.")
        if supersedes and entry_kind != "correction":
            raise PlanningValidationError("Uma nova versão da receita deve ser registrada como correção.")

        existing_rows = store.list_records(
            "manual_entries",
            "workspace_id = ? AND profile_id = ? AND field_code = ?",
            (workspace_id, profile_id, field_code),
        )
        matching_period: list[dict[str, Any]] = []
        for existing in existing_rows:
            raw_payload = existing.get("payload")
            prior = json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
            if not isinstance(prior, dict):
                continue
            if (
                prior.get("entity_id") == entity_id
                and prior.get("period_start") == period_start.isoformat()
                and prior.get("period_end") == period_end.isoformat()
                and prior.get("status") in {"pending_review", "approved"}
            ):
                matching_period.append(prior)
        if supersedes:
            prior = next((item for item in matching_period if item.get("entry_id") == supersedes), None)
            if prior is None or prior.get("status") != "approved":
                raise PlanningValidationError("A correção deve apontar para um valor aprovado do mesmo período.")
        elif matching_period:
            raise PlanningValidationError("Já existe um valor pendente ou aprovado para este período; use correção para substituí-lo.")

    if supersedes:
        previous = store.list_records(
            "manual_entries", "entry_id = ?", (supersedes,)
        )
        if not previous:
            raise PlanningValidationError("Entrada supersedida não encontrada.")

    entry_id = str(uuid.uuid4())
    payload = {
        "entry_id": entry_id,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "field_code": field_code,
        "value": value,
        "unit": definition.get("unit") if definition else None,
        "currency_code": currency_code,
        "valid_from": valid_from.isoformat(),
        "period_start": period_start.isoformat() if period_start else None,
        "period_end": period_end.isoformat() if period_end else None,
        "revenue_definition": revenue_definition,
        "scope_complete": scope_complete,
        "justification": justification,
        "entry_kind": entry_kind,
        "origin": origin,
        "supersedes": supersedes,
        "created_by": created_by,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "status": "pending_review",
        "approved_by": None,
        "approved_at": None,
    }
    store.insert_record("manual_entries", {
        "entry_id": entry_id,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "field_code": field_code,
        "status": payload["status"],
        "valid_from": payload["valid_from"],
        "created_at": payload["created_at"],
        "supersedes": supersedes,
    }, payload)
    return payload


def approve_manual_entry(store: LocalStore, entry_id: str, approved_by: str) -> dict[str, Any]:
    current_rows = store.list_records("manual_entries", "entry_id = ?", (entry_id,))
    if not current_rows:
        raise PlanningValidationError("Entrada manual não encontrada.")
    current = current_rows[0]
    raw_payload = current.get("payload")
    payload = json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
    if not isinstance(payload, dict) or payload.get("status") != "pending_review":
        raise PlanningValidationError("Somente entradas pendentes podem ser aprovadas.")
    updated = store.update_record_status(
        "manual_entries", entry_id, "entry_id", "approved",
        payload_patch={"approved_by": approved_by, "approved_at": datetime.now(timezone.utc).isoformat()},
    )
    if not updated:
        raise PlanningValidationError("Entrada manual não encontrada.")
    rows = store.list_records("manual_entries", "entry_id = ?", (entry_id,))
    return rows[0]


def add_quarantine(store: LocalStore, *, batch_id: str, workspace_id: str, source_row: int,
                   reason_code: str, payload: dict[str, Any]) -> dict[str, Any]:
    quarantine_id = str(uuid.uuid4())
    record = {
        "quarantine_id": quarantine_id,
        "batch_id": batch_id,
        "workspace_id": workspace_id,
        "source_row": source_row,
        "reason_code": reason_code,
        "payload": payload,
        "status": "pending",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "resolved_at": None,
    }
    store.insert_record("quarantine_records", {
        "quarantine_id": quarantine_id,
        "batch_id": batch_id,
        "workspace_id": workspace_id,
        "source_row": source_row,
        "reason_code": reason_code,
        "status": "pending",
        "created_at": record["created_at"],
    }, record)
    return record


def resolve_quarantine(store: LocalStore, quarantine_id: str, note: str) -> dict[str, Any]:
    updated = store.update_record_status(
        "quarantine_records", quarantine_id, "quarantine_id", "resolved",
        extra={"resolved_at": datetime.now(timezone.utc).isoformat()},
        payload_patch={"resolution_note": note},
    )
    if not updated:
        raise PlanningValidationError("Registro de quarentena não encontrado.")
    return store.list_records("quarantine_records", "quarantine_id = ?", (quarantine_id,))[0]
