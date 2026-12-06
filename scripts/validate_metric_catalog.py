"""Valida a estrutura e regras básicas do catálogo semântico YAML.

Uso: python scripts/validate_metric_catalog.py
Este script verifica consistência estrutural; não prova a correção econômica
ou a disponibilidade dos dados de cada métrica.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "metrics" / "metric_catalog.yml"
REQUIRED_METRIC_FIELDS = {
    "name_pt",
    "description",
    "unit",
    "aggregation",
    "source_facts",
    "valid_grains",
    "calculation",
    "null_policy",
    "coverage_policy",
    "display",
}
RATIO_AGGREGATION = "ratio_of_sums"
RATIO_METHOD = "ratio_of_sums"


def fail(message: str) -> None:
    raise ValueError(message)


def validate_catalog(payload: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    policy = payload.get("policy", {})
    if policy.get("percentage_representation") != "percentage_points":
        errors.append("policy.percentage_representation deve ser percentage_points para paridade entre SQL/Python/DAX/UI.")

    metrics = payload.get("metrics")
    if not isinstance(metrics, dict) or not metrics:
        return ["'metrics' deve ser um objeto YAML não vazio."]

    seen_names: set[str] = set()
    for metric_id, metric in metrics.items():
        if not isinstance(metric_id, str) or not metric_id.strip():
            errors.append("Existe um metric_id vazio ou inválido.")
            continue
        if metric_id in seen_names:
            errors.append(f"metric_id duplicado: {metric_id}")
        seen_names.add(metric_id)
        if not isinstance(metric, dict):
            errors.append(f"{metric_id}: definição deve ser um objeto.")
            continue

        missing = REQUIRED_METRIC_FIELDS - set(metric)
        if missing:
            errors.append(f"{metric_id}: campos ausentes: {', '.join(sorted(missing))}")
            continue

        if not isinstance(metric["source_facts"], list) or not metric["source_facts"]:
            errors.append(f"{metric_id}: source_facts deve ser uma lista não vazia.")
        if not isinstance(metric["valid_grains"], list) or not metric["valid_grains"]:
            errors.append(f"{metric_id}: valid_grains deve ser uma lista não vazia.")

        calculation = metric["calculation"]
        if not isinstance(calculation, dict) or "method" not in calculation:
            errors.append(f"{metric_id}: calculation.method é obrigatório.")
            continue

        if metric["aggregation"] == RATIO_AGGREGATION:
            method = calculation.get("method")
            has_named_ratio = "numerator" in calculation and "denominator" in calculation
            has_field_ratio = (
                any(key in calculation for key in ("numerator_field", "numerator"))
                and any(key in calculation for key in ("denominator_field", "denominator"))
            )
            if method != RATIO_METHOD or not (has_named_ratio or has_field_ratio):
                errors.append(
                    f"{metric_id}: ratio_of_sums exige método e numerador/denominador explícitos."
                )
            if calculation.get("zero_denominator") != "unavailable":
                errors.append(f"{metric_id}: denominador zero deve resultar em unavailable.")

        if metric_id == "tacos":
            allowed = metric.get("scope_constraints", {}).get("allowed_grains")
            if allowed != ["profile_period"] or metric["valid_grains"] != ["profile_period"]:
                errors.append(
                    "tacos: o escopo padrão deve ser exclusivamente profile_period; "
                    "granularidade inferior exige uma métrica baseada em alocação explícita."
                )
            forbidden = metric.get("scope_constraints", {}).get("forbidden_dimensions", [])
            required_forbidden = {"campaign", "ad_group", "ad", "listing", "sku", "category"}
            if not required_forbidden.issubset(set(forbidden)):
                errors.append("tacos: declarar dimensões inferiores proibidas no scope_constraints.")

        if metric["unit"] == "currency" and metric["display"].get("show_currency") is not True:
            errors.append(f"{metric_id}: métrica monetária deve declarar show_currency=true.")

        if metric["null_policy"] in ("zero", "convert_null_to_zero"):
            errors.append(f"{metric_id}: nulidade não pode ser convertida silenciosamente em zero.")

    return errors


def main() -> int:
    if not CATALOG_PATH.exists():
        print(f"Catálogo não encontrado: {CATALOG_PATH}", file=sys.stderr)
        return 2

    try:
        payload = yaml.safe_load(CATALOG_PATH.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            fail("Raiz do YAML deve ser um objeto.")
        errors = validate_catalog(payload)
    except (OSError, yaml.YAMLError, ValueError) as exc:
        print(f"ERRO: {exc}", file=sys.stderr)
        return 2

    if errors:
        for error in errors:
            print(f"ERRO: {error}", file=sys.stderr)
        return 1

    print(f"OK: {len(payload['metrics'])} métricas validadas em {CATALOG_PATH.relative_to(ROOT)}")
    print("Nota: validação estrutural concluída; testes de paridade e domínio continuam obrigatórios.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
