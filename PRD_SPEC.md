# PRD_SPEC — Dash Analytics

**Produto:** cockpit operacional local-first para gestão financeira e performance de vendedores do Mercado Livre.
**Versão do documento:** 1.0 · **Revisão:** 25/11/2026
**Documentos relacionados:** `docs/SPEC.md` (especificação funcional completa), `docs/TECHNICAL_RESOURCES.md`, `TECH_SPEC.md` (execução técnica), `TASKS_SPEC.md` (entregas e backlog).

---

## 1. Resumo executivo

Vendedores do Mercado Livre operam com dados espalhados em planilhas exportadas, painéis do Seller Center, relatórios de Ads e sistemas de terceiros. O resultado é decisão no escuro: margem por SKU desconhecida, gasto publicitário sem contrapartida mensurável, frete e devoluções que corroem contribuição e nenhuma forma de reconciliar o que entrou com o que ficou.

O Dash Analytics resolve isso **sem exigir conexão com a conta** (modo sem vínculo é obrigatório; OAuth é opcional e futuro), processando os arquivos do vendedor localmente e produzindo leitura gerencial rastreável: cada número declara período, moeda, origem, cobertura e fórmula; ausência de dado vira `unavailable`/`incomplete`, nunca zero.

**Compromisso central:** precisão financeira auditável + simplicidade de consulta. Um sistema só gera valor quando quem consulta responde às suas perguntas em poucos cliques, entendendo de onde veio cada número.

## 2. Problema

| Dor do vendedor | Como o sistema responde hoje | Lacuna |
|---|---|---|
| "Quanto sobrou de verdade depois de tudo?" | Ponte de contribuição por SKU (receita líquida → COGS → tarifas → frete → impostos → Ads) | Requer importar as bases corretas; faltam pagamentos e devoluções publicados |
| "Meu Ads dá lucro ou só gasto?" | ACOS/ROAS, ACOS de equilíbrio, orçamento interno com ledger e reconciliação gasto interno × gasto nativo | Fatos de Ads ainda não reconciliados com vendas/custos publicados |
| "Onde estou perdendo dinheiro?" | Análise de desvios e Pareto (frete, devoluções, Ads, concentração de margem) | Alimentada por fatos importados/publicados; cobertura precisa ser declarada |
| "Consigo explicar esse número para minha contadoria?" | Toda leitura declara fonte, `data_as_of`, `calculated_at`, fórmula e lineage; exportações carregam manifesto | — |
| "Preciso publicar isso sem quebrar nada" | Modo sem vínculo: nenhum dado sai da máquina, nenhuma chamada à API | — |

## 3. Usuários

1. **Vendedor/operador (principal)** — dono ou gestor da operação. Importa planilhas, quer resposta rápida: vendas do período, margem por SKU, gasto em Ads, o que repor.
2. **Gestor de Ads** — quer contribuição pós-Ads por campanha/anúncio, pacing e reconciliação do gasto, sem rateio inventado.
3. **Consultor de BI / analista** — usa o sistema como fonte confiável para relatórios; exige lineage, reprodução e exportação com manifesto.
4. **Dono da empresa / contadoria** — quer DRE gerencial da empresa (regime, alíquota, custo fixo declarados), separada da visão do canal.

Nenhum usuário precisa de conta Mercado Livre, senha ou OAuth para usar o modo planilhas.

## 4. Jobs to be done (as 5 perguntas da rotina)

1. O que vendeu, recebeu e converteu no período?
2. Quais SKUs e campanhas deixaram contribuição após seus custos atribuíveis?
3. O que pode faltar, ficar parado ou exigir compra de reposição?
4. Qual preço ou promoção preserva a margem desejada?
5. Qual foi o resultado gerencial do canal e da empresa, com componentes reconciliados?

**Requisito de produto (novo, prioridade máxima):** o sistema deve responder a cada uma dessas perguntas **a partir da tela inicial, em no máximo 3 cliques**, com linguagem simples e evidência acessível (ver FR-UX abaixo). Esta é a resposta ao diagnóstico de que *"o sistema atual precisa ser mais prático para quem consulta"*.

## 5. Requisitos funcionais por módulo

### 5.1 Visão geral (dashboard executivo)
- FR-01: exibir KPIs de vendas, contribuição pós-Ads, gasto em mídia, ACOS/TACOS e resultado da empresa.
- FR-02: cada KPI abre composição, fonte, período e fórmula (tooltip financeiro).
- FR-03: exibir sempre `data_as_of`, `calculated_at`, moeda, cobertura e origem (`demo_seed`, `manual_entry`, `imported`).
- FR-04: valores indisponíveis aparecem como "Indisponível" com o motivo — nunca `0`.

### 5.2 Importar dados (modo sem vínculo)
- FR-05: importar CSV e XLSX (aba ou Tabela nomeada) de itens de pedidos, Product Ads e histórico de COGS por SKU.
- FR-06: preview com perfil de tipos, mapeamento manual de colunas, redação de colunas pessoais na amostra e confirmação de cabeçalho.
- FR-07: validação em staging com erros por linha/campo; reconciliação de totais de controle quando presentes.
- FR-08: publicação de lote com hash, manifesto, idempotência e linha de origem; rollback disponível; arquivos originais nunca alterados.
- FR-09: nenhuma chamada HTTP externa neste fluxo; limites de 10 MB e 50 mil linhas.
- FR-10: combinar duas bases exportadas com chave estável e cardinalidade declarada (1:1, N:1, N:N bloqueado) — atualmente prévia.

### 5.3 Central de SKUs
- FR-11: portfólio agregado por SKU no servidor (busca, sinal, cluster, ordenação, paginação, moeda).
- FR-12: detalhe com ponte de contribuição completa, fatos de anúncio, decisões de equilíbrio (`break_even_spend`), fórmulas e proveniência.
- FR-13: `409` quando o recorte mistura moedas; registros sem SKU ficam em `unassigned`.

### 5.4 Análises (motor unificado)
- FR-14: execuções dos 4 tipos (descritiva, exploratória, diagnóstica, preditiva) persistidas como `analysis_run` com fingerprint, filtros, método, cobertura e versão dos catálogos.
- FR-15: análise de desvios e Pareto sobre frete, devoluções, Ads e concentração de margem.
- FR-16: preditiva retorna `insufficient_history` quando a base não sustenta; validação temporal walk-forward, nunca embaralhar série.
- FR-17: metas e guardrails aplicados aos cálculos, validados por catálogo.

### 5.5 Publicidade e orçamento
- FR-18: envelope → plano versionado → alocação campanha → subalocação anúncio → gasto efetivo, com ledger append-only, autor e idempotência.
- FR-19: invariantes: alocação ≠ despesa; soma de alocações ≤ envelope; suballocações ≤ verba da campanha; transferência não move verba já gasta.
- FR-20: fatos de Ads por grão com janela e regra de atribuição declaradas; consulta que mistura janelas/regras/moedas incompatíveis é rejeitada (`409`).
- FR-21: `budget-performance` de campanha e `performance` de anúncio com reconciliação gasto interno × gasto nativo e resíduo não alocado visível (nunca rateado).

### 5.6 Empresa (perfil financeiro)
- FR-22: perfil declarado (regime tributário, alíquota efetiva, custo fixo, guardrails) persistido e aplicado aos cálculos.
- FR-23: DRE da empresa usa o imposto efetivo da empresa — **nunca soma** imposto do canal com o da empresa.
- FR-24: cálculo de markup e simulador de preço com premissas explícitas; simulação é cenário, não realizado.

### 5.7 Planejamento, Promoções e Administração
- FR-25: planejamento com metas e projeções persistidos.
- FR-26: promoções com simulação de desconto e preservação de margem.
- FR-27: administração: backup/restore local, auditoria de mutações, quarentena de importação, CRUD de metas/guardrails/entradas manuais aprovadas (correção é append-only com `supersedes`).

### 5.8 Compartilhamento e integrações (futuro)
- FR-28: exportações com manifesto (filtros, versões, métricas, cobertura, moeda, fonte, lineage) e neutralização de formula injection.
- FR-29: OAuth Mercado Livre somente leitura, adaptador isolado, tokens criptografados (futuro).
- FR-30: servidor MCP read-only sobre a camada semântica (futuro).

### 5.9 Requisitos de usabilidade (praticidade de consulta) — prioridade máxima
- FR-UX-1: responder as 5 perguntas da §4 na tela inicial, com no máximo 3 cliques até a resposta.
- FR-UX-2: linguagem sem jargão: cada termo técnico (ACOS, TACOS, contribuição, break-even) tem explicação em português simples no próprio local (tooltip/glossário).
- FR-UX-3: filtro de período, perfil e workspace persistidos entre sessões; o usuário não refaz o recorte a cada acesso.
- FR-UX-4: estados de dado sempre visíveis e traduzidos: `complete_actual` = "confirmado", `partial_actual` = "parcial", `estimated` = "estimado", `unavailable` = "sem dado" — com motivo em uma frase.
- FR-UX-5: drill-down em um clique do KPI ao registro de origem (linha importada, lançamento de ledger, fato de Ads).
- FR-UX-6: ações recorrentes (importar a mesma base, reabrir análise, exportar) em atalho na tela onde acontecem.
- FR-UX-7: vazios ensinam: toda tela sem dado explica o que falta importar e oferece o botão que faz isso.
- FR-UX-8: modo privacidade (mascaramento) e permissões nunca escondem o dado sem dizer por quê ("sem permissão para este workspace").

## 6. Requisitos não funcionais

| Área | Requisito |
|---|---|
| Precisão | Dinheiro em `Decimal`/string decimal; percentuais em pontos percentuais (`7.2` = 7,2%); razões sobre somatórios, nunca média de percentuais; sem `float` em nenhum estágio |
| Rastreabilidade | Toda leitura declara período, moeda, origem, cobertura, `data_as_of`, `calculated_at` e lineage até arquivo/aba/linha |
| Integridade | Ausência de dado nunca vira zero; rateio só explícito, versionado e marcado `estimated`; fatos de grãos diferentes nunca somados juntos |
| Segurança | Dados não saem da máquina no modo sem vínculo; sem segredos em código/logs; autenticação local opt-in; mascaramento no servidor; isolamento por workspace em toda consulta/job/cache/export |
| Privacidade | Mínimo de dados pessoais; colunas sensíveis redigidas em preview; modo privacidade na UI |
| Desempenho | Consultas agregadas no servidor (não carregar 10k linhas no browser); cache analítico com fingerprint; jobs em background com progresso por SSE |
| Confiabilidade | Idempotência em importações, orçamento e métricas; commit/rollback de lote; backup/restore local |
| Custo | Zero licença e zero servidor: execução local via `npm run dev` + `uvicorn`; SQLite local |
| Reprodutibilidade | Motor de análise determinístico com fingerprint; testes de paridade API/SQL/Python/DAX quando aplicável |
| Portabilidade | Frontend e backend independentes; API versionada em `/api/v1`; contratos validados por Zod/Pydantic |

## 7. Fora de escopo (MVP)

- Conexão obrigatória com conta Mercado Livre (OAuth é opcional e futuro).
- Escrita em anúncios, preços, estoque ou orçamentos da conta externa.
- Sincronização em tempo real; benchmark universal de mercado sem fonte.
- Lucro líquido contábil, apuração fiscal ou previsão como fato.
- Perfil hospedado multiusuário (PostgreSQL/Alembic, workers, observabilidade) — trilha futura.
- LLM/embeddings para cálculo (a ajuda atual é busca lexical nos catálogos, sem envio de dados externos).

## 8. Métricas de sucesso

1. **Tempo até a resposta:** ≤ 3 cliques e ≤ 30 s para responder cada uma das 5 perguntas da rotina em dados de demonstração.
2. **Consistência:** mesmo filtro → mesmo número em API, tela e exportação (testado).
3. **Honestidade dos dados:** 100% das leituras com origem/cobertura declaradas; nenhum ausente convertido em zero (testado).
4. **Confiança:** toda mutação auditada; lote publicado reproduzível por hash e manifesto.
5. **Adoção local:** instalação e execução em ≤ 10 minutos em máquina nova (README).

## 9. Critérios de aceite globais

Seguir os 8 critérios de `docs/PRODUCT_VALUE_PLAN.md` §Critério de aceite comum (importação sem vínculo, persistência com lineage, declaração de grão/moeda/cobertura, cálculo na camada semântica única, reconciliação, limitações expostas, testes de borda, explicabilidade sem escrita externa).

## 10. Riscos e dependências

| Risco | Mitigação |
|---|---|
| Bases do vendedor com formatos heterogêneos | Mapeamento versionado com confirmação humana; staging antes do modelo final; erros por linha |
| Exposição de dado sensível em tela/export | Mascaramento no servidor, redação em preview, neutralização de formula injection, modo privacidade |
| Promessa indevida de "tempo real"/"lucro" | Guardrails de comunicação em `docs/PRODUCT_VALUE_PLAN.md` e estados de cobertura obrigatórios |
| Retrabalho por ordem invertida das camadas | Ordem de precedência: dados → semântica → telas → integrações (ver `TASKS_SPEC.md`) |
| Escopo crente (muitos módulos ao mesmo tempo) | Entregas em fatias com portão de verificação: testes + validadores + build |
