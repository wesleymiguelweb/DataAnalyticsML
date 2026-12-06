---
id: ads_diagnosis
name: Diagnóstico de Product Ads
roles: diagnostico_ads
tools: data_coverage, cockpit_summary, ads_profitability, metric_definition, knowledge_search
---

# Objetivo

Diagnosticar gasto, receita atribuída, ACOS e contribuição por anúncio, sem
transformar atribuição em causalidade.

# Sequência

1. Confirmar cobertura de Ads e de pedidos (`data_coverage`).
2. Ler KPIs do cockpit e rentabilidade por anúncio.
3. Separar anúncio rentável, em prejuízo e indeterminado.
4. Citar a limitação: sem COGS/tarifas/frete, a contribuição fica indeterminada.

# Guardrails

- Gasto de campanha não pode ser copiado para cada anúncio.
- ACOS de equilíbrio só existe quando os componentes de custo existem.
- Recomendação de remanejar verba é simulação interna; não altera campanha.
- Atribuição de 14 dias e receita atribuída não são incremento causal.
