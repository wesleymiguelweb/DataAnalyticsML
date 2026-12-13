# Checklist de melhorias do sistema

**Data:** 25/11/2026 · **Atualização:** 06/12/2026 · **Escopo:** backend, frontend, dados, testes e documentação.
**Critério:** cada item abaixo tem evidência verificável (`arquivo:linha`) e uma ação concreta. Itens marcados como **OK** já foram verificados e não precisam de trabalho.

## 1. Segurança, isolamento e regras financeiras

| # | Estado | Severidade | Achado | Evidência | Ação sugerida |
|---|---|---|---|---|---|
| B1 | OK | — | Interface HTML legada removida; `/` agora só devolve mensagem com as URLs do app React e da documentação | `backend/app/main.py` (raiz), ADR 0006, `tests/test_security_boundaries.py` | Corrigido nesta auditoria |
| B2 | OK | — | `calculated_at` passa a ser timestamp UTC no cockpit e na DRE por pedido | `cockpit.py`, `order_dre.py`, `tests/test_security_boundaries.py` | Corrigido nesta auditoria |
| B3 | OK | — | Dinheiro nos módulos analíticos trafega como string decimal e percentual em pontos percentuais | `frontend/contracts/analytics.ts`, `src/lib/format.ts:1-7` | Manter; proibir `Number` para valores monetários |
| B4 | OK | — | Contratos de leitura declaravam `status`/`formula`/`source`/`missing` de forma avulsa e nem todo payload declarava `calculated_at` | `backend/app/analytics/context.py`, middleware `stamp_analysis_context` em `backend/app/main.py`, `tests/test_context_envelope.py` | Corrigido: todo GET de `/api/v1/management/*` e `/api/v1/analytics/*` declara `calculated_at` (o do serviço, ou o instante do carimbo), `data_as_of` (derivado da cobertura já declarada — `period.to`, `ads_coverage.to`, `days.data_to`… — ou `null` explícito) e `currency_code` (o do payload ou `null`). Rotas fora desses prefixos já carimbavam nos serviços (lab, query, listings) |

### 1.1 Isolamento de workspace, mascaramento e origem dos dados

| # | Estado | Severidade | Achado | Evidência | Ação sugerida |
|---|---|---|---|---|---|
| S1 | OK | — | SKU e Empresa exigem `workspace_id`, autorizam e filtram o repositório | `api/v1/skus.py`, `api/v1/company.py`, `tests/test_security_boundaries.py` | Corrigido nesta auditoria |
| S2 | OK | — | Mascaramento derivado do `Principal.role`; cabeçalho do cliente só ativa, nunca desativa; todas as rotas analíticas aplicam `mask_payload` | `core/security.py`, `api/v1/analytics.py`, ADR 0006, `tests/test_security_boundaries.py` | Corrigido nesta auditoria |
| S3 | ABERTO | ALTO | Stream SSE não filtra por workspace e o barramento é global | `api/v1/events.py:16-31`, `core/events.py:28-47` | Incluir `workspace_id` no evento, autorizar na rota e filtrar em `list_since` |
| S4 | ABERTO | ALTO | Perfil da empresa e ledger de orçamento são singletons globais (`id=1`), sem chave de tenant | `core/local_db.py:64-69,90-95`, `main.py:90`, `company.py:48-57` | Chave composta `(workspace_id, profile_id)` e resolver perfil por escopo autorizado |
| S5 | ABERTO | ALTO | Moedas diferentes são somadas sem conversão em desvios, DRE da empresa e sumário diagnóstico | `deviation_analysis.py:60-65,83-101`, `company_dre.py:95-110`, `main.py:562-573` | Rejeitar mistura com `MixedCurrencyError` ou exigir taxa registrada |
| S6 | ABERTO | ALTO | Motor diagnóstico legado infere receita/unidades, zera razões com denominador ausente e classifica dado incompleto como "Campeão" | `diagnostic_service.py:104-112,121-123,133,138,175,236-241` | Usar `metric_math.py`, adicionar `indeterminate` com motivo e remover inferências ocultas |
| S7 | ABERTO | MÉDIO | Fatos nativos de campanha são descartados quando não têm `ad_id`; totais são reconstruídos só pelos filhos | `conversion_funnel.py:763-767,825-899` | Preservar total nativo da campanha e marcar anúncio `unavailable` quando não houver grão de anúncio |
| S8 | ABERTO | MÉDIO | Silver converte nulo em zero e aprova reconciliação sem linha de controle; Gold fixa BRL e infere grão por qualquer ID | `pipeline/silver.py:121-129,218`, `pipeline/gold.py:49-60,83,113` | Preservar `None`, marcar `not_applicable` e propagar moeda/grão declarados |
| S9 | ABERTO | MÉDIO | Upload é lido inteiro em memória antes do limite de tamanho | `api/v1/datasets.py:60,103` | Ler em blocos até `MAX_FILE_BYTES+1` e responder 413 |
| S10 | ABERTO | MÉDIO | `supersedes` não valida escopo e valores manuais só são validados como decimal em um campo | `planning/service.py:177,208-213`, `planning_context.py:129` | Validar todos os campos e exigir mesmo workspace/perfil/field |
| S11 | ABERTO | MÉDIO | Vigência manual é aplicada contra a data mais antiga do recorte, não por item | `analysis_engine.py:309`, `deviation_analysis.py:77`, `planning_context.py:121-125` | Avaliar `valid_from` por fatos/período de cada item |
| S12 | ABERTO | MÉDIO | Lógica financeira duplicada com semântica divergente e import duplicado de `build_period_dre` | `analysis_engine.py:100-107`, `diagnostic_service.py:88-244`, `analytics.py:29,35` | Centralizar em `metric_math.py` e extrair helper de contexto |

## 2. Qualidade do código e experiência

| # | Estado | Severidade | Achado | Evidência | Ação sugerida |
|---|---|---|---|---|---|
| U1 | OK | — | `App.tsx` concentrava navegação, queries e views em ~2.600 linhas | `src/App.tsx` (15 linhas), `src/app/router.tsx`, `src/app/screens.tsx` | Corrigido: shell fino+páginas lazy por rota (ADR 0012); carregamento inicial caiu ~77% |
| U2 | OK | — | `SkillsView` usava `Record<string, any>` em cinco pontos | `src/features/skills/skills.ts` (sem `any`: payload tratado como `unknown` com conversores `count`/`decimal`) | Corrigido na refatoração das telas; os três resumos atuais usam os conversores tipados |
| U3 | OK | — | Bundle único de 1,8 MB (aviso do Vite) | `npm run build` (chunks por tela em `dist/assets`), `src/app/screens.tsx` | Corrigido: code splitting por rota via React Router lazy (ADR 0012). Resta o chunk compartilhado do ECharts (~1,1 MB) como oportunidade de tree-shaking/imports modulares |
| U4 | OK | — | Navegação em quatro grupos, nomes diretos e módulos sem fonte recolhidos | `src/App.tsx`, `ToolsView.tsx`, `SkillsView.tsx` | Manter |
| U5 | OK | — | Aba Anúncios com painel individual, metas por campanha/anúncio e aba Campanhas com distribuição financeira | `src/features/indicators/IndicatorsView.tsx` | Manter |
| U6 | OK | — | Ausente deixou de virar zero nos agregados de campanha/anúncio de Indicadores | `indicator_review.py` (`_total`, CTR/CVR com `None`) | Corrigido nesta auditoria |
| F1 | ABERTO | ALTO | Valores monetários indo para `Number()` e nulo virando zero em gráficos — uma semana ausente aparece como barra real | `IndicatorsView.tsx:167-168,196,239` | Manter a string decimal e passar `'-'` para vazios; usar `decimalRatioPercent()` para larguras |
| F2 | ABERTO | ALTO | Query keys sem workspace/perfil/origem/período/moeda/grão/versão da métrica; workspace e perfil fixos no código | `App.tsx:631-677`, `CockpitView.tsx:90-97`, `IndicatorsView.tsx:59-62` | Criar fábrica `queryKeys` e ler workspace/perfil do contexto de auth |
| F3 | ABERTO | ALTO | Moeda assume `BRL` silenciosamente quando a API não declara outra | `CockpitView.tsx:101`, `FinancialHighlights.tsx:53`, `OrderDreView.tsx:48`, `SkillsView.tsx:131` | Exibir `Indisponível` quando não houver moeda, como em `App.tsx:1245-1247` |
| F4 | ABERTO | ALTO | Veredito financeiro calculado no frontend com `Number` e bug de falsy: ACOS `0` cai como "dentro do equilíbrio" | `App.tsx:995-997`, `features/ads/impressionLoss.ts:15-37` | Backend devolve o veredito; se não der, usar `compareDecimals` e tratar ausente como `indeterminate` |
| F5 | ABERTO | ALTO | Modais sem Escape, sem armadilha de foco e com botão de fechar sem `aria-label` | `App.tsx:2793-2817`, `IndicatorsView.tsx:465-473` | Primitiva de modal compartilhada; reusar padrão de `SkuDetailDrawer.tsx:402-413` |
| F6 | ABERTO | ALTO | Formulários monetários usam `Number(value)` e `type="number"`, que rejeita `10,50` em pt-BR | `App.tsx:2783`, `:1621-1654` | `type="text"` + `inputMode="decimal"`, string decimal até o backend |
| F7 | ABERTO | MÉDIO | Carregamento/erro silenciosos viram "indisponível"; não há estado "sem permissão" | `App.tsx:702-703,1063-1087`, `src/lib/api.ts:1-11` | `Skeleton` + `Callout` com nova tentativa; tratar 401/403 explicitamente |
| F8 | ABERTO | MÉDIO | Gráficos feitos por ranking local sobre registros crus; `compactMoney` divide por 1000 e fixa `R$` | `App.tsx:705-832`, `:480-485,743` | Pedir série já agregada ao backend; formatar no servidor/contrato |
| F9 | ABERTO | MÉDIO | Nulo vira zero em gauge/sparklines e pinta score ausente de vermelho | `CockpitView.tsx:72-74,292,507,561` | Manter vazio quando não há dado; usar `hasScore` já calculado |
| F10 | ABERTO | MÉDIO | Barra de contexto diz "Parcial — sem conciliação externa" fixo e omite `calculated_at` | `DataContextBar.tsx:94-101` | Renderizar `coverage_status` e `calculated_at` reais do payload |
| F11 | ABERTO | MÉDIO | Navegação só em estado local: sem URL, voltar do navegador ou persistência; seletor de workspace sem ação | `App.tsx:615,879-883` | Roteamento por hash/router; seletor real ou remover controle |
| F12 | ABERTO | MÉDIO | Unidades e textos fixos: `R$` em legenda, "tempo real", backticks literais em `unavailable` | `CockpitView.tsx:518`, `App.tsx:1710,1149` | Derivar do payload/catálogo; remover promessa de tempo real |
| F13 | ABERTO | BAIXO | Checagem de lote publicado só aceita `partial_actual`; `complete_actual` aparece como "sem lote" | `App.tsx:1128,1139` | Aceitar qualquer status publicado |
| F14 | ABERTO | BAIXO | `lang="en"` no HTML, `outline:0` sem substituto, poucos estados de foco, gráficos sem alternativa tabular | `index.html:2`, `App.css:13-14` | `lang="pt-BR"`, `:focus-visible` global, `aria-hidden` e tabela equivalente |
| F15 | ABERTO | BAIXO | `window.alert` para erro de carregamento de análise | `App.tsx:851` | `Callout` inline e localizado |
| F16 | OK | — | Nenhum teste de frontend; contrato visual sem verificação automática | `src/**/*.test.{ts,tsx}` (236 testes), `e2e/golden-path.spec.ts` | Corrigido: Vitest + Testing Library cobrindo telas/estados e Playwright no caminho de ouro de importação→plano |

## 3. Dados, proveniência e fidelidade

| # | Estado | Severidade | Achado | Evidência | Ação sugerida |
|---|---|---|---|---|---|
| D1 | OK | — | Prova ponta a ponta CSV/XLSX → fatos → números exibidos, 25 verificações | `scripts/verify_source_fidelity.py`, `tests/test_source_fidelity.py` | Manter e executar a cada mudança de parser |
| D2 | ABERTO | ALTO | `samples/` contém apenas README: nenhuma amostra anonimizada real do Seller Center, então aliases e linha de controle não foram validados contra o arquivo do usuário | `samples/README.md` | Adicionar 10–20 linhas anonimizadas por relatório; validar `docs/contracts/*.md` com essas amostras |
| D3 | ABERTO | MÉDIO | Benchmark de categoria permanece `Indisponível` sem fonte licenciada/coorte opt-in | `backend/app/analytics/indicator_review.py` (references) | Definir ADR de fonte de benchmark e implementar coorte anônima com limiar mínimo |
| D4 | OK | — | Diário semanal de ajustes append-only por workspace/perfil/semana, com campanha opcional, autor e timestamp; navegação por semana e nenhuma edição do histórico | `backend/app/core/local_db.py` (`weekly_notes`), `GET/POST /api/v1/analytics/weekly-notes`, `src/features/home/WeeklyJournal.tsx`, `tests/test_weekly_notes.py` | Manter; notas são declaração do administrador, não fato financeiro |
| D5 | OK | — | Análise ad-hoc 80/20 por dimensão × métrica allowlisted, com ranking, participação, comparação com período anterior, acumulado no ano, perfil do recorte, fingerprint e `analysis_run`; nenhuma rota aceita SQL, tabela ou expressão | `run_quick_analysis` em `backend/app/analytics/analysis_engine.py`, `POST /api/v1/analytics/quick`, `GET /api/v1/analytics/quick/options`, `src/features/analysis/QuickAnalysis.tsx`, `tests/test_quick_analysis.py` | Manter allowlists e a regra de razão entre somas; ampliar métricas só pelo catálogo semântico |
| D6 | OK | — | Mesa de decisão do administrador reúne fila priorizada, impacto declarado, cobertura de CMV, prontidão dos dados, resultado após mídia, ACOS × teto e fluxo operacional semanal | `backend/app/analytics/admin_overview.py`, `src/features/home/DecisionPanel.tsx`, `src/features/cashflow/CashFlowView.tsx`, `tests/test_admin_overview.py` | Manter; novas decisões exigem impacto com base declarada e nunca prometem ganho |
| D7 | OK | — | Andamento das decisões é persistido por workspace/perfil/período (`open`, `done`, `ignored`), com reabertura e contagem separada das pendências abertas | `backend/app/core/local_db.py` (`decision_status`), `PATCH /api/v1/analytics/admin-overview/decisions/{id}`, `tests/test_admin_overview.py` | Manter; o histórico é de andamento, não substitui o diário semanal de ajustes (D4) |
| D8 | ABERTO | ALTO | Caixa realizado continua `unavailable`: as origens têm data do pedido, não data de liberação/liquidação; o fluxo exibido é por competência e está rotulado como tal | `admin_overview.py` (bloco `cash`), `CashFlowView.tsx` | Importar `payment_release_date` e `payment_net_amount` vinculados a `order_id`; só então publicar caixa realizado |
| D9 | OK | — | Curva ABC por receita líquida e por unidades na Central de SKUs, com classes A/B/C, participação, acumulado e itens fora da curva; lucro não é classificado enquanto o custo não estiver completo | `backend/app/analytics/sku_portfolio.py` (`_abc_classes`, `_abc_summary`), `src/features/skus/SkuPortfolioView.tsx`, `tests/test_sku_portfolio_api.py` | Manter; se o custo ficar completo para 100% da receita, avaliar curva ABC por contribuição em ADR própria |
| D10 | OK | — | Importação de Ads normaliza `180.00` como 180,00 e `1.234,56` como 1.234,56, com localidade explícita (`auto`, `pt-BR`, `en-US`), em vez de remover todo ponto | `backend/app/imports/ads_import_service.py`, `backend/app/api/v1/ads_spreadsheet.py`, `tests/test_ads_import_decimal.py` | Manter; lotes que declaram localidade devem enviar `number_format` |

## 4. Testes, contratos e documentação

| # | Estado | Severidade | Achado | Evidência | Ação sugerida |
|---|---|---|---|---|---|
| T1 | OK | — | 273 testes, validadores de catálogo, DAX e fixture, build e lint executados | ver README.md | Manter |
| T2 | ABERTO | MÉDIO | MCP do produto é descrito como alvo; nenhuma tool/read-only implementada | `docs/MCP.md`, `docs/08` | Implementar adaptador sobre a camada semântica com escopo por workspace e auditoria |
| T3 | ABERTO | BAIXO | Documentos `00`–`08` ainda descrevem stack aspiracional (Zustand, Vitest, dbt, Power BI) com carimbo de alvo | `docs/01`, `docs/06`, `frontend/STACK.md` | Revisar trimestralmente; manter carimbo de "alvo, não entregue" |
| T4 | OK | — | Links internos validados sem quebras | auditoria de links em 25/11/2026 | Manter validação ao final de cada entrega |
| T5 | OK | — | Subir o projeto exigia dois terminais manuais; porta 5173 órfã gerava `proxy error` sem orientação | `scripts/dev.ps1`, script `dev:all` no `package.json`, `README.md` (§ Executar em desenvolvimento) | Corrigido: `npm run dev:all` sobe backend+frontend com health-check, reusa backend já de pé e encerra os dois juntos |
| H2 | OK | — | Afirmação rebaixada para paridade parcial (API/Python), com SQL/DAX marcados como alvo | `DEMO_GUIDE.md:87`, `docs/IMPROVEMENT_CHECKLIST.md` | Corrigido nesta auditoria |
| M1 | ABERTO | MÉDIO | Decisões já implementadas não têm ADR: imposto efetivo substitui o do canal, percentuais em p.p., autenticação local opt-in | `company_dre.py:76-81,126-131`, `validate_metric_catalog.py:41`, `TECH_SPEC.md:154-156` | Escrever ADR 0003/0004/0005 ou registrar por que as existentes bastam |
| M2 | ABERTO | MÉDIO | Contradição Celery/Redis: AGENTS pede no MVP, TECH_SPEC diz opcional, e `pyproject.toml` os declara como obrigatórios | `AGENTS.md §6.7`, `TECH_SPEC.md:70,101,159-161`, `pyproject.toml:22-23` | Decidir em ADR; se vingar ThreadPoolExecutor local, mover para extras opcionais |
| M3 | ABERTO | MÉDIO | Não há lockfile Python, então comandos de verificação não são reproduzíveis | `pyproject.toml:6-25,60-61`, `docs/01:80`, `README.md:286-291` | Versionar `uv.lock` e documentar `uv sync` / `npm ci` |
| M5 | ABERTO | MÉDIO | Restam poucos testes de isolamento multi-workspace nas rotas. (Playwright entregue: caminho de ouro em `e2e/golden-path.spec.ts`; Hypothesis já usado em `tests/test_account_trend.py`) | `tests/`, `pyproject.toml:42`, `TASKS_SPEC.md:131` | Testes de isolamento por workspace/perfil nas rotas antes de novas features multi-tenant |
| L1 | OK | — | Versão do catálogo no exemplo técnico corrigida para 1.4.0 | `docs/TECHNICAL_RESOURCES.md:121` | Corrigido nesta auditoria |
| L2 | OK | — | `testpaths` corrigido para `["tests"]` (diretório `backend/tests` não existe) | `pyproject.toml:48` | Corrigido nesta auditoria |
| L3 | OK | — | Checklist referenciado na tabela de documentação do README | `README.md:39` | Corrigido nesta auditoria |
| L4 | OK | — | Playbook passou a apontar `docs/contracts/order_items.md` | `docs/OPENCODE_PLAYBOOK.md:87,100,112` | Corrigido nesta auditoria |
| L5 | ABERTO | BAIXO | Arquivos de worker e DAX descritos em presente apesar de serem alvo | `docs/00:208`, `docs/06:169-177`, `TECH_SPEC.md:131` | Acrescentar "(alvo)" e corrigir a origem dos 9 campos manuais |

## Priorização sugerida

1. **S3–S6** — SSE por workspace, perfil/ledger por tenant, moeda mista e motor diagnóstico legado: risco de vazamento e de número financeiro errado.
2. **S7–S12** — grãos, Silver/Gold, upload, vigência manual e lógica duplicada.
3. **F1–F6** — nulo virando zero, moeda assumida, veredito no cliente, modais e formulários monetários.
4. **D2**, **M3/M5**, **U1/U3** — amostra real, lockfile, testes e manutenção.
5. **D3/D4/D5**, **T2/T5**, **M1/M2**, **L5** — decisões de produto/ADR, consultas ad-hoc e ferramentas de dev.
4. **U1/U3/F7–F16** — manutenção, acessibilidade e performance; reduzem custo das próximas entregas.
5. **M1/M2/M3/M5**, **D3/D4**, **T2/T5** — decisões de produto/ADR, lockfile, testes e ferramentas de dev.
6. **U2/T3/L5** — limpeza de baixo risco.

> Os itens **OK** são verificações já executadas nesta data; não devem ser reabertos sem nova evidência.
