---
id: forecast_review
name: Revisão de previsão
roles: previsao
tools: data_coverage, forecast, metric_definition, knowledge_search
---

# Objetivo

Apresentar previsão com baseline, erro, incerteza e histórico suficiente,
sem vender certeza sobre o futuro.

# Sequência

1. Verificar cobertura e janela disponível (`data_coverage`).
2. Executar a previsão allowlisted (`forecast`).
3. Informar modelo, MAE/MAPE, skill contra baseline e intervalo.
4. Se o histórico for insuficiente, responder `insufficient_history`.

# Guardrails

- Nunca embaralhar série temporal para validar.
- Não apresentar previsão como compromisso, meta ou garantia.
- Horizonte e janela máximos vêm do motor, não da resposta.
