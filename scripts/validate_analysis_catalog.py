"""Valida os contratos declarativos de análises e complementação manual.

Uso: python scripts/validate_analysis_catalog.py
A validação é estrutural e não comprova a adequação estatística de uma execução real.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[1]
ANALYSIS_PATH = ROOT / "metrics" / "analysis_catalog.yml"
MANUAL_PATH = ROOT / "metrics" / "manual_input_catalog.yml"
METRIC_PATH = ROOT / "metrics" / "metric_catalog.yml"
REQUIRED_ANALYSIS_TYPES = {"descriptive", "exploratory", "diagnostic", "predictive"}
REQUIRED_ANALYSIS_FIELDS = {
    "label_pt", "purpose", "questions", "methods", "outputs", "visualizations", "safeguards"
}
REQUIRED_MANUAL_FIELDS = {
    "label_pt", "entity_types", "data_type", "unit", "required", "validation",
    "default_entry_kind", "affects"
}


def validate_analysis(
    payload: dict[str, Any], metric_ids: set[str] | None = None
) -> list[str]:
    errors: list[str] = []
    types = payload.get("analysis_types")
    if not isinstance(types, dict):
        return ["analysis_types deve ser um objeto YAML."]
    missing = REQUIRED_ANALYSIS_TYPES - set(types)
    extra = set(types) - REQUIRED_ANALYSIS_TYPES
    if missing:
        errors.append(f"Tipos de análise ausentes: {', '.join(sorted(missing))}")
    if extra:
        errors.append(f"Tipos de análise não reconhecidos: {', '.join(sorted(extra))}")
    for name, definition in types.items():
        if not isinstance(definition, dict):
            errors.append(f"{name}: definição deve ser um objeto.")
            continue
        absent = REQUIRED_ANALYSIS_FIELDS - set(definition)
        if absent:
            errors.append(f"{name}: campos ausentes: {', '.join(sorted(absent))}")
        for list_field in ("questions", "methods", "outputs", "visualizations", "safeguards"):
            if not isinstance(definition.get(list_field), list) or not definition[list_field]:
                errors.append(f"{name}.{list_field} deve ser uma lista não vazia.")
    shared = payload.get("contract", {}).get("rules", [])
    if not any("deterministic" in str(rule).lower() for rule in shared):
        errors.append("contract.rules deve declarar determinismo para entrada canônica equivalente.")
    exploratory = types.get("exploratory", {})
    if not any("causation" in str(rule).lower() for rule in exploratory.get("safeguards", [])):
        errors.append("exploratory.safeguards deve impedir inferência causal a partir de correlação.")
    predictive = types.get("predictive", {})
    if not any("walk-forward" in str(rule).lower() for rule in predictive.get("safeguards", [])):
        errors.append("predictive.safeguards deve exigir validação temporal walk-forward.")

    templates = payload.get("templates", {})
    if not isinstance(templates, dict) or not templates:
        errors.append("templates deve conter análises prontas para uso.")
    else:
        for template_id, template in templates.items():
            if not isinstance(template, dict):
                errors.append(f"template {template_id}: definição deve ser objeto.")
                continue
            if template.get("analysis_type") not in REQUIRED_ANALYSIS_TYPES:
                errors.append(f"template {template_id}: analysis_type inválido.")
            referenced = set(template.get("metric_ids", []))
            target_metric = template.get("target_metric_id")
            if target_metric:
                referenced.add(target_metric)
            if metric_ids is not None:
                unknown = referenced - metric_ids
                if unknown:
                    errors.append(
                        f"template {template_id}: métricas inexistentes: {', '.join(sorted(unknown))}"
                    )
            if not template.get("dimensions"):
                errors.append(f"template {template_id}: dimensions deve ser não vazio.")
            if not template.get("visualizations"):
                errors.append(f"template {template_id}: visualizations deve ser não vazio.")
    return errors


def validate_manual(payload: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    policy = payload.get("policy", {})
    if policy.get("default_mode") != "supplement_missing_only":
        errors.append("manual policy.default_mode deve ser supplement_missing_only.")
    if policy.get("source_records_immutable") is not True:
        errors.append("manual policy deve preservar dados de origem imutáveis.")
    if policy.get("append_only_audit") is not True:
        errors.append("manual policy deve manter auditoria append-only.")
    fields = payload.get("fields")
    if not isinstance(fields, dict) or not fields:
        return errors + ["fields deve ser um objeto YAML não vazio."]
    for field_code, definition in fields.items():
        if not isinstance(definition, dict):
            errors.append(f"{field_code}: definição deve ser um objeto.")
            continue
        absent = REQUIRED_MANUAL_FIELDS - set(definition)
        if absent:
            errors.append(f"{field_code}: campos ausentes: {', '.join(sorted(absent))}")
        if definition.get("default_entry_kind") not in {
            "supplement", "correction", "relationship", "allocation", "assumption"
        }:
            errors.append(f"{field_code}: default_entry_kind inválido.")
        if field_code == "ad_cost_allocation":
            if definition.get("result_status") != "estimated":
                errors.append("ad_cost_allocation deve resultar em status estimated.")
            if "always_mark_as_estimated_allocation" not in definition.get("validation", []):
                errors.append("ad_cost_allocation deve declarar rateio sempre estimado.")
    return errors


def main() -> int:
    try:
        analysis = yaml.safe_load(ANALYSIS_PATH.read_text(encoding="utf-8"))
        manual = yaml.safe_load(MANUAL_PATH.read_text(encoding="utf-8"))
        metric_catalog = yaml.safe_load(METRIC_PATH.read_text(encoding="utf-8"))
        if not all(isinstance(item, dict) for item in (analysis, manual, metric_catalog)):
            raise ValueError("Raiz dos catálogos deve ser um objeto YAML.")
        metric_ids = set(metric_catalog.get("metrics", {}))
        errors = [f"analysis: {item}" for item in validate_analysis(analysis, metric_ids)]
        errors.extend(f"manual: {item}" for item in validate_manual(manual))
    except (OSError, yaml.YAMLError, ValueError) as exc:
        print(f"ERRO: {exc}", file=sys.stderr)
        return 2
    if errors:
        for error in errors:
            print(f"ERRO: {error}", file=sys.stderr)
        return 1
    print(
        f"OK: {len(analysis['analysis_types'])} tipos, {len(analysis['templates'])} templates, "
        f"{len(manual['fields'])} campos manuais validados."
    )
    print("Nota: validação estrutural concluída; métodos estatísticos e regras comerciais exigem testes com dados.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
