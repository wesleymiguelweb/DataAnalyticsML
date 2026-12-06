"""Publicação local de fatos validados e rollback auditável.

O arquivo original não é retido nesta etapa; o manifesto guarda seu hash e
lineage por linha. Um lote idêntico dentro do mesmo workspace é idempotente.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from typing import Any

from backend.app.core.local_db import LocalStore
from backend.app.core.events import publish
from backend.app.imports.service import (
    parse_file,
    validate_order_items,
    validate_product_ads,
)

DATASETS = ("order_items", "product_ads")


class ImportCommitError(ValueError):
    pass


def _batch_id(*, file_hash: str, dataset_type: str, mapping: dict[str, str],
              number_format: str, currency_code: str, workspace_id: str,
              profile_id: str) -> str:
    seed = json.dumps({
        "file_hash": file_hash,
        "dataset_type": dataset_type,
        "mapping": mapping,
        "number_format": number_format,
        "currency_code": currency_code,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
    }, sort_keys=True)
    return f"batch-{hashlib.sha256(seed.encode()).hexdigest()[:16]}"


def commit_dataset(
    store: LocalStore,
    *,
    file_name: str,
    content: bytes,
    dataset_type: str,
    mapping: dict[str, str],
    number_format: str,
    currency_code: str,
    workspace_id: str,
    profile_id: str,
    sheet_name: str | None = None,
    table_name: str | None = None,
    principal_id: str = "local",
) -> dict[str, Any]:
    if dataset_type not in DATASETS:
        raise ImportCommitError("Tipo de base não suportado para publicação.")

    parsed = parse_file(file_name, content, sheet_name=sheet_name, table_name=table_name)
    if dataset_type == "order_items":
        result = validate_order_items(
            parsed, mapping, number_format, currency_code, include_records=True
        )
    else:
        result = validate_product_ads(
            parsed, mapping, number_format, currency_code, include_records=True
        )

    if result.get("status") != "validated":
        raise ImportCommitError("Arquivo inválido; corrija os erros antes de publicar.")

    batch_id = _batch_id(
        file_hash=parsed.file_hash, dataset_type=dataset_type, mapping=mapping,
        number_format=number_format, currency_code=currency_code, profile_id=profile_id,
        workspace_id=workspace_id,
    )
    existing = store.get_import_batch(batch_id, workspace_id)
    if existing and existing["status"] == "active":
        return {
            "batch_id": batch_id,
            "status": "active",
            "idempotent": True,
            "rows_valid": existing["rows_valid"],
            "rows_quarantined": existing["rows_quarantined"],
        }
    if existing:
        raise ImportCommitError(
            "Este lote foi revertido. Altere o mapeamento ou os parâmetros para criar uma nova versão."
        )

    committed_at = datetime.now(timezone.utc).isoformat()
    data_source_id = f"src-{batch_id.removeprefix('batch-')}"
    manifest = {
        "file_name": file_name,
        "file_hash": parsed.file_hash,
        "sheet_or_table": parsed.selected_table or parsed.selected_sheet,
        "mapping": mapping,
        "number_format": number_format,
        "currency_code": currency_code,
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "data_source_id": data_source_id,
        "warnings": [
            warning for warning in result.get("warnings", [])
            if "não foram persistidos" not in warning and "prévia validada" not in warning
        ],
        "committed_at": committed_at,
    }
    records = result.get("records", [])
    errors = result.get("errors", [])
    publish("import.validated", {
        "file_name": file_name, "dataset_type": dataset_type, "rows_valid": len(records),
        "rows_quarantined": len(errors),
    })

    facts: list[dict[str, Any]] = []
    for record in records:
        if dataset_type == "order_items":
            entity_id = str(record.get("order_id") or record.get("sku") or "").strip() or None
            fact_date = record.get("order_date")
            grain = "order_item"
        else:
            entity_id = str(
                record.get("ad_id") or record.get("campaign_id") or record.get("sku") or ""
            ).strip() or None
            fact_date = record.get("date")
            grain = "ad_daily"
        facts.append({
            "fact_id": str(uuid.uuid4()), "grain": grain, "entity_id": entity_id,
            "fact_date": fact_date, "source_row": int(record.get("source_row") or 0),
            "payload": record,
        })
    quarantine = [
        {
            "quarantine_id": str(uuid.uuid4()),
            "source_row": int(error.get("row_number") or 0),
            "reason_code": "validation_error",
            "payload": {"message": error.get("message", "")},
        }
        for error in errors
    ]
    audit = {
        "audit_id": str(uuid.uuid4()),
        "principal": principal_id,
        "action": "import.commit",
        "entity_type": "import_batch",
        "entity_id": batch_id,
        "after": {"dataset_type": dataset_type, "rows_valid": len(records)},
        "reason": "publicacao_local",
    }
    was_idempotent = store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id,
        data_source_id=data_source_id, dataset_type=dataset_type, file_hash=parsed.file_hash,
        rows_total=len(parsed.rows), rows_valid=len(records), rows_quarantined=len(errors),
        committed_at=committed_at, manifest=manifest, facts=facts,
        quarantine=quarantine, audit=audit,
    )
    if was_idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {
            "batch_id": batch_id, "status": "active", "idempotent": True,
            "rows_valid": current.get("rows_valid", len(records)),
            "rows_quarantined": current.get("rows_quarantined", len(errors)),
        }

    publish("import.committed", {
        "batch_id": batch_id, "dataset_type": dataset_type,
        "rows_valid": len(records), "rows_quarantined": len(errors),
    })
    return {
        "batch_id": batch_id,
        "status": "active",
        "idempotent": False,
        "rows_valid": len(records),
        "rows_quarantined": len(errors),
        "manifest": manifest,
    }


def rollback_dataset(
    store: LocalStore, batch_id: str, reason: str, workspace_id: str,
    principal_id: str = "local",
) -> dict[str, Any]:
    if not reason.strip():
        raise ImportCommitError("Motivo do rollback é obrigatório.")
    if not store.rollback_import_batch(batch_id, workspace_id, reason):
        raise ImportCommitError("Lote não encontrado.")
    store.append_audit({
        "audit_id": str(uuid.uuid4()),
        "principal": principal_id,
        "action": "import.rollback",
        "entity_type": "import_batch",
        "entity_id": batch_id,
        "after": {"status": "rolled_back", "reason": reason},
        "reason": reason,
    })
    publish("import.rolled_back", {"batch_id": batch_id, "reason": reason})
    return {"batch_id": batch_id, "status": "rolled_back", "reason": reason}
