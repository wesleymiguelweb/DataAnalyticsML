# TASKS_SPEC — Dash Analytics

**Objetivo:** registro de tarefas entregues (com evidências verificáveis) e backlog priorizado com critérios de aceite.
**Versão:** 1.0 · **Revisão:** 25/11/2026
**Legenda:** ✅ entregue · 🔄 parcial · ⏳ backlog · **P0–P7** = prioridade do backlog.

---

## 1. Entregas concluídas (com evidência)

### Fase 0 — Descoberta e fundação
| Tarefa | Evidência |
|---|---|
| Documentação técnica 00–08 + SPEC + ADRs | `docs/00`–`docs/08`, `docs/SPEC.md`, `docs/adr/0001`, `docs/adr/0002` |
| Regras permanentes do agente e do projeto | `AGENTS.md`, `README.md`, `MCP.md` (em `docs/`) |
| Catálogos semânticos + validadores | `metrics/*.yml`, `scripts/validate_*.py` (40 métricas, 4 tipos, 7 medidas DAX) |

### Fase 1 — Base financeira e perfil da empresa
| Tarefa | Evidência |
|---|---|
| Perfil da empresa persistido (regime, alíquota, custo fixo) | `backend/app/company/profile.py`, `tests/test_company_profile_api.py` |
| DRE da empresa (imposto efetivo substitui o do canal, nunca soma) | `tests/test_company_dre.py` |
| Markup e simulador de preço com premissas explícitas | `tests/test_pricing_markup.py` |
| Tooltip financeiro e tokens do design system | `src/design-system/*`, `src/lib/format.ts` |

### Fase 2 — Importação sem vínculo
| Tarefa | Evidência |
|---|---|
| Preview CSV/XLSX com mapeamento, redação de colunas pessoais e validação em staging | `backend/app/imports/*`, `tests/test_file_import_flow.py` |
| Publicação de lote com hash, manifesto, idempotência, fatos Silver, quarentena e rollback | `backend/app/imports/commit_service.py`, `tests/test_dataset_commit.py` |
| Combinação de duas bases (chave estável, cardinalidade, bloqueio N:N) — prévia | `tests/test_import_combine.py` |
| Associação temporal de COGS por SKU (custo ausente nunca vira zero) | `tests/test_imported_facts.py`, `tests/test_sku_cost_analysis.py` |
| Exportação em pacote ZIP com dados normalizados e manifesto | `tests/test_analysis_exports.py` |

### Fase 3 — Motor analítico
| Tarefa | Evidência |
|---|---|
| Motor unificado das 4 análises com `analysis_runs` persistidos (fingerprint, filtros, método, cobertura, versão de catálogo) | `backend/app/analytics/engine.py`, `tests/test_analysis_engine_api.py` |
| Análise de desvios e Pareto (frete, devoluções, Ads, concentração de margem) | `tests/test_deviation_analysis.py` |
| Metas e guardrails aplicados aos cálculos, validados por catálogo | `tests/test_analysis_catalog.py` |
| Precificação, central de SKUs e ponte de contribuição com proveniência | `tests/test_sku_portfolio_api.py`, `tests/test_sku_cost_analysis.py` |
| Semântica de atribuição de Ads (janela/regra declaradas, conflitos rejeitados) | `tests/test_attribution_semantics.py` |
| Paridade de métricas (matemática de razões, fixture de referência) | `tests/test_metric_math.py`, `tests/test_metric_catalog.py`, `tests/test_dax_contract.py` |

### Fase 4 — Orçamento e publicidade
| Tarefa | Evidência |
|---|---|
| Ledger de orçamento persistente: envelope → plano → alocação → subalocação → gasto, transferência e liberação idempotentes | `backend/app/budget/*`, `tests/test_pipeline_and_budget.py` |
| API de publicidade completa com escopo de workspace e invariantes (409 em excesso, escopo errado, janela incompatível) | `backend/app/api/v1/advertising.py`, `tests/test_advertising_api.py` |
| Fatos de Ads por grão com reconciliação gasto interno × gasto nativo e resíduo visível | `backend/app/analytics/ads_metrics_service.py` |
| Tela React de Orçamento conectada às rotas (pacing, ledger, transferências) | `src/features/BudgetManagementView.tsx` |

### Fase 5 — Segurança, administração e persistência
| Tarefa | Evidência |
|---|---|
| RBAC/sessão local opt-in, escopo por workspace, mascaramento no servidor | `backend/app/core/auth.py`, `masking.py`, `tests/test_local_auth.py`, `test_privacy_masking.py` |
| Backup/restore local com validação de schema | `tests/test_admin_persistence.py` |
| CRUD de metas, guardrails, entradas manuais aprovadas (append-only com `supersedes`) e quarentena | `tests/test_admin_persistence.py` |
| Persistência em SQLite local com schema versionado (ADR 0002) | `backend/app/core/local_db.py`, `tests/test_local_db.py` |

### Fase 6 — Execução contínua
| Tarefa | Evidência |
|---|---|
| Eventos SSE com resume por `Last-Event-ID` e invalidação automática no frontend | `backend/app/core/events.py`, `src/lib/events.ts`, `tests/test_events_and_jobs.py` |
| Cache analítico por `data_fingerprint()` com TTL e mascaramento pós-cache | `backend/app/core/local_db.py`, `tests/test_events_and_jobs.py` |
| Jobs locais em background (commit assíncrono + polling) | `backend/app/workers/jobs.py`, `tests/test_events_and_jobs.py` |

**Portão de verificação das entregas (reexecutado em 25/11/2026):**
`python -m pytest -q` → **198 passed** · `npm run build` → OK · `npm run lint` → 4 avisos pré-existentes · 4 validadores de catálogo/paridade → OK · SSE `analyses.updated` verificado no navegador.
### Fase 7 — Leitura financeira e cockpit (25/11/2026)

| Tarefa | Evidência |
|---|---|
| DRE por pedido e SKU com componentes financeiros opcionais e cobertura explícita | `backend/app/analytics/order_dre.py`, `tests/test_order_dre.py`, `docs/contracts/order_items.md` |
| Score de saúde da conta (cancelamento/devolução) | `backend/app/analytics/account_health.py`, `tests/test_account_health.py` |
| Rentabilidade por anúncio e recomendações de alocação | `backend/app/analytics/ad_profitability.py`, `tests/test_ad_profitability.py` |
| Funil de conversão e árvore campanha → grupo → anúncio | `backend/app/analytics/conversion_funnel.py`, `tests/test_conversion_funnel.py`, `docs/contracts/product_ads.md` |
| DRE gerencial mensal/trimestral/anual com comparativo | `backend/app/analytics/period_dre.py`, `tests/test_period_dre.py` |
| Cockpit visual: sparklines, donut Ads×orgânico, gauge de saúde, busca e dependência de Ads | `src/features/cockpit/`, `frontend/contracts/analytics.*` |
| Comparativo week over week de indicadores no cockpit | `backend/app/analytics/cockpit.py`, `tests/test_period_comparison.py`, `src/features/cockpit/PeriodComparison.tsx` |
| Hub Ferramentas (16 módulos) e Skills sob demanda (8 rotinas, sem agendamento) | `src/features/tools/`, `src/features/skills/` |
| Leitura financeira em cinco blocos na tela inicial | `backend/app/analytics/financial_overview.py`, `tests/test_financial_overview.py`, `src/features/home/FinancialHighlights.tsx`, `GET /api/v1/analytics/financial-overview` |
| Leitura de indicadores da série de referência (semanas, metas, referências, loja inteira, anúncios) | `backend/app/analytics/indicator_review.py`, `tests/test_indicator_review.py`, `src/features/indicators/`, `GET /api/v1/analytics/indicator-review` |
| Metas por campanha/anúncio e painel individual do anúncio | `backend/app/planning/service.py`, `src/features/planning/PlanningView.tsx`, `indicator_review.py`, `IndicatorsView.tsx` |
| Análise de campanhas com múltiplos anúncios, distribuição financeira e padrões/tendências | `indicator_review.py` (`campaign_analysis`, `financial_distribution`), `src/features/indicators/IndicatorsView.tsx` |
| Prova de fidelidade CSV/XLSX → fatos → números exibidos (25 verificações) | `scripts/verify_source_fidelity.py`, `tests/test_source_fidelity.py` |
| Guia de decisão por métrica | `docs/DECISION_GUIDE.md`, blocos `decision` em `metrics/metric_catalog.yml` |

Nota: os itens P0.3, P0.5, P0.6 e P0.7 do backlog abaixo foram atendidos
parcialmente por essas entregas (glossário contextual, tradução de estados,
telas vazias com CTA e agrupamento por jornada). P0.1, P0.2, P0.4 e P0.8
seguem em aberto.

## 2. Backlog priorizado

### P0 — Praticidade para quem consulta (prioridade máxima)
*Origem: diagnóstico do usuário — "hoje o sistema atual precisa ser mais prático para quem consulta".*

| # | Tarefa | Critério de aceite |
|---|---|---|
| P0.1 | Respostas rápidas na Visão geral: as 5 perguntas da rotina como blocos de resposta, cada um com número, período, cobertura e "o que isso significa" | Responder qualquer das 5 perguntas em ≤ 3 cliques em dados de demonstração; medição registrada no roteiro de demo |
| P0.2 | Drill-down em 1 clique do KPI ao registro de origem (linha importada, lançamento de ledger, fato de Ads) | Cada KPI navega para a evidência; nenhuma tela exige copiar/colar id para encontrar o dado |
| P0.3 | Glossário contextual: todo termo (ACOS, TACOS, contribuição, break-even, pacing) com explicação em português simples no local | Nenhum termo técnico sem explicação acessível; texto aprovado financeiramente |
| P0.4 | Filtros persistentes (período, perfil, workspace) entre sessões + ações recorrentes como atalho | Recarregar a página mantém o recorte; importar/exportar/reabrir em 1 clique da tela onde estão |
| P0.5 | Tradução dos estados de dado para linguagem humana ("confirmado/parcial/estimado/sem dado" + motivo em uma frase) | Estados `complete_actual`, `partial_actual`, `estimated`, `unavailable` exibidos com tradução e motivo |
| P0.6 | Telas vazias que ensinam: explicar o que falta importar e oferecer o botão | Toda tela sem dado tem CTA acionável; zero becos sem saída |
| P0.7 | Redução de ruído: agrupar/secionar as 16 telas atuais por jornada (Consultar → Decidir → Operar → Configurar) | Navegação testada com usuário: tarefa típica em ≤ 3 cliques |
| P0.8 | Medição de praticidade: script de tarefas com tempo/cliques como critério de aceite contínuo | Roteiro com 5 tarefas cronometradas; resultado registrado em `docs/` |

### P1 — Fechar o pipeline analítico
| # | Tarefa | Critério de aceite |
|---|---|---|
| P1.1 | Bronze imutável (arquivar bytes originais do lote) | Byte idêntico ao importado reproduzível por hash |
| P1.2 | Staging consistente para todos os tipos (pagamentos, estoque, custos) | Contrato por dataset com grão/chave/validações; erros por linha |
| P1.3 | Publicação Gold reconciliada | Soma dos dias = total do relatório; controles de reconciliação em teste |
| P1.4 | Ligar Central de SKUs aos marts publicados + COGS versionado | Tela deixa de ler análise demonstrativa quando há fatos publicados |
| P1.5 | Publicar histórico de COGS e combinação de bases (hoje prévia) | Reabrir lote publicado com lineage até arquivo/aba/linha |

### P2 — Ads persistido e reconciliado
| # | Tarefa | Critério de aceite |
|---|---|---|
| P2.1 | Staging/ingestão de fatos de Ads com origem, lote, moeda, janela e idempotência | Restart não duplica; reconciliação com gasto nativo |
| P2.2 | Ligar fatos de Ads a vendas/custos publicados (contribuição pós-Ads por campanha) | Sem fan-out; resíduo não alocado visível; moeda/período/janela compatíveis |
| P2.3 | Histórico campanha → grupo → anúncio com vigência | Mudança de campanha preservada no histórico |

### P3 — Isolamento e auditoria completos
| # | Tarefa | Critério de aceite |
|---|---|---|
| P3.1 | Revisar todos os routers/exports/jobs/caches para escopo de workspace | Checklist por rota; teste de bloqueio para cada um |
| P3.2 | Autor real, motivo, timestamp e chave idempotente em toda mutação | Auditoria completa em todos os endpoints de escrita |
| P3.3 | Cobertura E2E Playwright por módulo alterado | 1 fluxo por módulo com dados/timezone/locale fixos |

### P4 — Integração oficial Mercado Livre (somente leitura)
| # | Tarefa | Critério de aceite |
|---|---|---|
| P4.1 | Adaptador isolado em `backend/app/integrations/mercadolivre/` | Nenhum call direto fora do adaptador |
| P4.2 | OAuth com tokens criptografados, refresh serializado por conta, retry/rate limit 429 | Testes de token expirado, refresh concorrente, 429 |
| P4.3 | `/users/me`, anúncios, pedidos e envios com paginação específica | Identidade vem do contexto OAuth; sem permissão → estado degradado explícito |
| P4.4 | Webhooks validados + persistência em background | Assinatura validada; evento processado fora do request |

### P5 — Visualizações e exportação
| # | Tarefa | Critério de aceite |
|---|---|---|
| P5.1 | 12 gráficos contextuais de `docs/07` (Pareto, histograma, boxplot, treemap, sunburst, funil, heatmap, sparklines, radar, gauge, progresso) | Dados agregados no servidor; componentes não calculam métricas |
| P5.2 | Exportação XLSX multi-abas e HTML autocontido com manifesto (`docs/08`) | Manifesto com filtros/versões/cobertura/lineage; formula injection neutralizada |

### P6 — Servidor MCP read-only
| # | Tarefa | Critério de aceite |
|---|---|---|
| P6.1 | MCP como adaptador sobre a camada semântica (`MCP.md`) | Sem SQL arbitrário; autenticação, scopes e auditoria por chamada |
| P6.2 | Ferramentas de consulta (rentabilidade, SKUs, campanhas, estoque, cobertura, explicação de métricas) | Paginação, limites de intervalo e mascaramento |

### P7 — Perfil hospedado (separado do MVP)
| # | Tarefa | Critério de aceite |
|---|---|---|
| P7.1 | PostgreSQL + Alembic, workers, observabilidade, política de backup | Validado em sandbox; nunca afeta o perfil local |
| P7.2 | Multiusuário com papéis reais e isolamento | Testes de isolamento entre usuários/contas |

## 3. Ordem de execução recomendada

1. **P0 (praticidade)** — primeiro, porque é o que separa o sistema de um relatório bonito: o usuário consulta e decide.
2. **P1 + P2** — fechar dados (pipeline e Ads) para o P0 exibir fatos publicados, não demonstrativos.
3. **P3** — endurecer isolamento/auditoria antes de qualquer integração externa.
4. **P4 → P5 → P6** — integrações e acabamento, nesta ordem (OAuth antes de MCP; MCP só sobre serviços já semânticos).
5. **P7** — somente após o perfil local estável.

## 4. Definição de pronto (DoD)

Uma tarefa só é `entregue` quando:
1. Testes unitários/integração do risco passam (`python -m pytest -q`).
2. `npm run build` e `npm run lint` sem novos problemas.
3. Catálogos validados quando a análise/métrica é alterada.
4. Isolamento de workspace verificado para dado de seller.
5. Nenhum `float` em dinheiro; nenhum ausente virando zero; nenhum rateio silencioso.
6. Estados de cobertura declarados na tela correspondente.
7. Documento atualizado (`README`, `docs/0*`, ADR se houver decisão).

## 5. Cadência de verificação

```powershell
python -m pytest -q
npm run build ; npm run lint
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
python scripts/validate_dax_contract.py
python -m scripts.validate_reference_fixture
```

Referência de estado em 25/11/2026: **198 testes passando**, build OK, 4 validadores OK.
