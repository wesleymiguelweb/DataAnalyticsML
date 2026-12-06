"""Serialização e persistência local do estado orçamentário.

O ledger é append-only; restaurar recria o estado a partir do snapshot salvo,
sem alterar regras de negócio do BudgetManagementService.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import asdict
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any

from backend.app.budget.service import (
    BudgetManagementService,
    current_budget_actor,
)
from backend.app.core.local_db import LocalStore
from backend.app.core.events import publish
from backend.app.domain.models import (
    AdBudgetAllocation,
    AdSpendRecord,
    BudgetLedgerEntry,
    BudgetLedgerEntryType,
    BudgetPlan,
    BudgetPool,
    CampaignBudgetAllocation,
    SpendScope,
)

_DECIMALS = {
    "total_amount", "total_allocated", "allocated_amount", "reserved_amount",
    "amount", "linked_spend_amount",
}
_DATES = {"period_start", "period_end", "effective_from", "effective_to", "spend_date"}
_DATETIMES = {"approved_at", "occurred_at", "recorded_at"}
_ENUMS = {"entry_type": BudgetLedgerEntryType, "scope": SpendScope}


def _to_jsonable(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, list):
        return [_to_jsonable(item) for item in value]
    if isinstance(value, dict):
        return {key: _to_jsonable(item) for key, item in value.items()}
    return value


def _restore_item(payload: dict[str, Any], cls: Any) -> Any:
    values = dict(payload)
    for key in _DECIMALS:
        if isinstance(values.get(key), str):
            values[key] = Decimal(values[key])
    for key in _DATES:
        if isinstance(values.get(key), str):
            values[key] = date.fromisoformat(values[key])
    for key in _DATETIMES:
        if isinstance(values.get(key), str):
            values[key] = datetime.fromisoformat(values[key])
    for key, enum in _ENUMS.items():
        if key in values and values[key] is not None and not isinstance(values[key], enum):
            values[key] = enum(str(values[key]))
    return cls(**values)


def export_state(service: BudgetManagementService) -> dict[str, Any]:
    return {
        "pools": [_to_jsonable(asdict(item)) for item in service._pools.values()],
        "plans": [_to_jsonable(asdict(item)) for item in service._plans.values()],
        "campaign_allocations": [
            _to_jsonable(asdict(item)) for item in service._campaign_allocations.values()
        ],
        "ad_allocations": [_to_jsonable(asdict(item)) for item in service._ad_allocations.values()],
        "ledger": [_to_jsonable(asdict(item)) for item in service._ledger],
        "spend_records": [_to_jsonable(asdict(item)) for item in service._spend_records],
        "seen_idempotency_keys": sorted(service._seen_idempotency_keys),
        "idempotency_index": dict(service._idempotency_index),
    }


def restore_state(service: BudgetManagementService, payload: dict[str, Any]) -> None:
    service._pools = {
        item["id"]: _restore_item(item, BudgetPool) for item in payload.get("pools", [])
    }
    service._plans = {
        item["id"]: _restore_item(item, BudgetPlan) for item in payload.get("plans", [])
    }
    service._campaign_allocations = {
        item["id"]: _restore_item(item, CampaignBudgetAllocation)
        for item in payload.get("campaign_allocations", [])
    }
    service._ad_allocations = {
        item["id"]: _restore_item(item, AdBudgetAllocation)
        for item in payload.get("ad_allocations", [])
    }
    service._ledger = [_restore_item(item, BudgetLedgerEntry) for item in payload.get("ledger", [])]
    service._spend_records = [
        _restore_item(item, AdSpendRecord) for item in payload.get("spend_records", [])
    ]
    service._seen_idempotency_keys = set(payload.get("seen_idempotency_keys", []))
    service._idempotency_index = dict(payload.get("idempotency_index", {}))


_MUTATORS = (
    "create_pool",
    "create_plan",
    "approve_plan",
    "allocate_to_campaign",
    "suballocate_to_ad",
    "transfer_between_campaigns",
    "release_campaign_allocation",
    "record_spend",
)


class PersistentBudgetService(BudgetManagementService):
    """BudgetManagementService com snapshot local e auditoria por mutação."""

    def __init__(self, store: LocalStore) -> None:
        super().__init__()
        self._store = store
        snapshot = store.load_budget_state()
        if snapshot:
            restore_state(self, snapshot)

    def _persist(self, action: str, before: dict[str, Any]) -> None:
        after = export_state(self)
        self._store.save_budget_state_and_audit(after, {
            "audit_id": str(uuid.uuid4()),
            "principal": current_budget_actor(),
            "action": action,
            "entity_type": "budget",
            "entity_id": None,
            "before": _state_summary(before),
            "after": _state_summary(after),
            "reason": "budget_local",
        })
        try:
            publish("budget.updated", {
                "pools": len(self._pools), "plans": len(self._plans), "action": action,
            })
        except Exception:
            logging.getLogger(__name__).exception("Falha ao publicar evento de orçamento.")


def _make_mutator(name: str):
    def method(self: PersistentBudgetService, *args: Any, **kwargs: Any) -> Any:
        before = export_state(self)
        try:
            result = getattr(super(PersistentBudgetService, self), name)(*args, **kwargs)
            self._persist(f"budget.{name}", before)
        except Exception:
            restore_state(self, before)
            raise
        return result
    return method


def _state_summary(payload: dict[str, Any]) -> dict[str, int]:
    return {
        "pools": len(payload.get("pools", [])),
        "plans": len(payload.get("plans", [])),
        "ledger_entries": len(payload.get("ledger", [])),
        "spend_records": len(payload.get("spend_records", [])),
    }


for _name in _MUTATORS:
    setattr(PersistentBudgetService, _name, _make_mutator(_name))
