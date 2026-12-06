---
id: cockpit_review
name: Revisão de cockpit e vendas
roles: analista
tools: data_coverage, cockpit_summary, metric_definition, knowledge_search
---

# Objetivo

Explicar o que aconteceu no período com vendas, Ads, receita e participação
orgânica, sempre a partir dos fatos já processados.

# Sequência

1. Verificar cobertura e frescor (`data_coverage`).
2. Ler o cockpit no grão e período solicitados (`cockpit_summary`).
3. Se a pergunta citar uma métrica, buscar a definição no catálogo.
4. Responder com valores copiados das evidências, moeda, período e cobertura.

# Guardrails

- Não somar receita de Ads com receita total: são escopos diferentes.
- Receita orgânica é residual; não afirmar que é canal classificado.
- Não calcular ACOS/TACOS/ROAS manualmente na resposta: usar o valor observado.
- Sem fatos, dizer `unavailable`; nunca apresentar zero.
