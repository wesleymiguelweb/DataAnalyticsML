"""Subagentes especializados: papel, skill e ferramentas permitidas.

O subagente não tem permissão própria no banco. Ele recebe o mesmo contexto
isolado por workspace/perfil e só pode chamar ferramentas read-only da lista.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class AgentRoleSpec:
    role_id: str
    name: str
    objective: str
    skill_id: str
    allowed_tools: tuple[str, ...]
    max_steps: int = 6


ROLES: dict[str, AgentRoleSpec] = {
    "analista": AgentRoleSpec(
        role_id="analista",
        name="Analista de vendas e rentabilidade",
        objective="Explicar vendas, Ads, margem e cobertura a partir dos fatos processados.",
        skill_id="cockpit_review",
        allowed_tools=(
            "metric_definition",
            "knowledge_search",
            "base_inventory",
            "data_coverage",
            "cockpit_summary",
            "ads_profitability",
            "forecast",
        ),
    ),
    "diagnostico_ads": AgentRoleSpec(
        role_id="diagnostico_ads",
        name="Diagnóstico de Product Ads",
        objective="Identificar anúncios rentáveis, em prejuízo ou indeterminados.",
        skill_id="ads_diagnosis",
        allowed_tools=(
            "metric_definition",
            "knowledge_search",
            "base_inventory",
            "data_coverage",
            "cockpit_summary",
            "ads_profitability",
        ),
    ),
    "qualidade_dados": AgentRoleSpec(
        role_id="qualidade_dados",
        name="Auditor de cobertura e lacunas",
        objective="Informar cobertura, frescor e lacunas sem concluir rentabilidade.",
        skill_id="data_quality",
        allowed_tools=("metric_definition", "knowledge_search", "base_inventory", "data_coverage"),
        max_steps=4,
    ),
    "previsao": AgentRoleSpec(
        role_id="previsao",
        name="Analista de previsão",
        objective="Apresentar previsão com baseline, erro, incerteza e histórico.",
        skill_id="forecast_review",
        allowed_tools=("metric_definition", "knowledge_search", "base_inventory", "data_coverage", "forecast"),
    ),
}
