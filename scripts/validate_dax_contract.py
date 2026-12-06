"""Validação estática de proteções essenciais no artefato DAX de referência.

Não compila DAX. A compilação e a paridade final exigem o motor Power BI/Analysis Services.
Uso: python scripts/validate_dax_contract.py
"""
from __future__ import annotations

from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
DAX_PATH = ROOT / "powerbi" / "measures.dax"
REQUIRED = [
    "[TACOS - Profile]",
    "[TACOS - SKU - Verified Mapping]",
    "[TACOS - SKU - Including Estimates]",
    "[Contribution After Ads - SKU - Verified Mapping]",
    "[Contribution After Ads - SKU - Including Estimates]",
    "[Inventory Coverage Days - Selected Window]",
    "[Break-Even ACOS - SKU]",
]
PERCENT_MEASURES = [
    "ACOS",
    "TACOS - Profile",
    "CTR",
    "Ads Conversion Rate",
    "TACOS - SKU - Verified Mapping",
    "TACOS - SKU - Including Estimates",
    "Contribution Margin After Ads - SKU - Verified Mapping",
    "Contribution Margin After Ads - SKU - Including Estimates",
    "Gross Media ROI",
    "Break-Even ACOS - SKU",
]


def main() -> int:
    if not DAX_PATH.exists():
        print("Artefato DAX não encontrado.", file=sys.stderr)
        return 2
    dax = DAX_PATH.read_text(encoding="utf-8")
    errors = [f"Medida ausente: {name}" for name in REQUIRED if name not in dax]
    if "[TACOS] =" in dax:
        errors.append("Não permitir TACOS genérico sem escopo; usar TACOS - Profile ou TACOS - SKU.")
    if "ISFILTERED ( DimCampaign[CampaignId] )" not in dax:
        errors.append("TACOS de perfil deve bloquear filtro por campanha.")
    if "FactSkuAdsAllocationDaily[IsEstimated] = TRUE ()" not in dax:
        errors.append("Separar alocações estimadas de mapeamentos verificados.")
    if '0.00"%"' not in dax:
        errors.append("Documentar formato percentual literal para manter paridade numérica.")

    measures = {
        name: body.strip()
        for name, body in re.findall(
            r"(?ms)^\[([^\]]+)\]\s*=\s*(.*?)(?=^\[[^\]]+\]\s*=|\Z)",
            dax,
        )
    }
    for name in PERCENT_MEASURES:
        if name not in measures:
            errors.append(f"Medida percentual ausente: {name}")
        elif not re.search(r"\*\s*100\b", measures[name]):
            errors.append(f"Medida percentual não retorna pontos percentuais: {name}")

    if errors:
        for error in errors:
            print(f"ERRO: {error}", file=sys.stderr)
        return 1
    print(f"OK: contrato estático DAX validado ({len(REQUIRED)} medidas obrigatórias).")
    print("Nota: validação estática não equivale à compilação no motor Power BI.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
