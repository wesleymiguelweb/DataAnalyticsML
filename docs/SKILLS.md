# Skills: onde são usadas, onde não são, e onde caberia benefício

Auditoria de 13/12/2026 sobre tudo que se chama "skill" neste projeto. Há **três conceitos diferentes** com o mesmo nome — não confundir:

| Conceito | Onde mora | Quem usa |
| --- | --- | --- |
| **Skills de desenvolvimento** (do agente, no harness) | `.opencode/skills/`, carregadas por `opencode.jsonc` (`"skills": ["./.opencode/skills"]`) | O agente de desenvolvimento, durante as tarefas — invisíveis no produto, e é para ser assim |
| **Skills do produto** (playbooks de análise em runtime) | `backend/app/intelligence/skills/*.md` + API `/api/v1/intelligence/*` | O backend (ReAct determinístico, read-only); a interface **ainda não** |
| **"Skills" da tela Estratégias** (rotinas curadas no frontend) | `src/features/skills/skills.ts` (catálogo estático) | A tela Estratégias, chamando endpoints de analytics |

## 1. Skills de desenvolvimento (`.opencode/skills/`) — aproveitadas no processo

| Skill | Uso real verificado | Veredito |
| --- | --- | --- |
| `dash-preflight` | Protocolo de abertura (spec, git, escopo) — carregada no início das tarefas | Aproveitada |
| `dash-frontend` | Telas/gráficos desta onda (painel, Análises, tema) | Aproveitada |
| `dash-verification` | Suíte proporcional executada a cada entrega, com contagens literais no relatório | Aproveitada |
| `dash-docs-decisions` | Contratos, ADRs numerados (0022/0023), glossário antes da tela ("TACOS bruto") | Aproveitada |
| `ads-budget-plan` | Regras viraram features testadas: Verba por marca, Plano do mês, Teto por campanha, CPC/ROAS ( `brand_budget`, `brand_plan`, `cpc_control`) | Aproveitada como método |
| `ml-report-import` | Importador sem vínculo com contrato antes do parser (multiperíodo, quarentena com motivo, preview/commit, reconciliação) | Aproveitada como método |

**Lacuna de descoberta:** nenhum dos seis nomes aparece em `AGENTS.md` ou nos docs (grep = 0). Eles são encontrados só pela descrição no carregamento do harness. Se um agente não carregar a lista, o protocolo não é invocado. **Benefício barato:** citar os seis, com uma linha cada, na seção 2 do `AGENTS.md`.

## 2. Skills do produto (`backend/app/intelligence/`) — backend pronto, interface não conversa

Catálogo real (`GET /api/v1/intelligence/skills`, implementado e coberto por `tests/test_intelligence_layer.py`):

| Playbook | Tipo de análise | Fonte |
| --- | --- | --- |
| `cockpit_review` — Revisão de cockpit e vendas | Descritiva | fatos publicados (cockpit, DRE, Ads) |
| `ads_diagnosis` — Diagnóstico de Product Ads | Diagnóstica | Ads por campanha/anúncio |
| `forecast_review` — Revisão de previsão | Preditiva | `forecast.py` (com `insufficient_history` honesto) |
| `data_quality` — Qualidade, cobertura e lacunas | Transversal | cobertura/lotes publicados |

O motor existe e é testado: loader com frontmatter validado (`skills.py`), ReAct determinístico sobre ferramentas allowlisted e read-only (`react.py`, `tools.py`), memória append-only isolada por workspace (`memory.py`), papéis com allowlist (qualidade não forecasta), API autenticada com workspace autorizado (`api/v1/intelligence.py`: `/skills`, `/ask`, `/runs/{id}`, `/memory`).

**Aplicado em 13/12/2026** (commit seguinte a esta auditoria): a tela Estratégias consome o catálogo real
(`CopilotPanel` + `copilot.ts`, com schemas Zod), tem o painel "Perguntar" sobre `/intelligence/ask` (resposta
com evidências, trilha "como foi apurado" e execução registrada no servidor), e a área Análises ganhou a faixa
**Confiança da base** (lotes ativos antes de analisar) e a seção **Playbooks do copiloto** com atalho por tipo
para o copiloto. As 3 rotinas rápidas continuam na tela, agora rotuladas como conceito distinto, porque
calculam de endpoints que os playbooks não cobrem (desvios por SKU, score de saúde).

### Onde seria benefício ter disponível (priorizado)

1. ~~**Ligar a tela Estratégias ao catálogo real.**~~ — feito (acima).
2. ~~**Playbooks como modelos da área Análises.**~~ — feito (acima).
3. ~~**`/intelligence/ask` como painel "Perguntar"**~~ — feito (acima); a execução fica registrada
   (`save_analysis_run` + memória append-only) e a resposta mostra o id da execução.
4. **`data_quality` preventiva nas demais áreas:** a faixa de confiança hoje está em Análises; o banner de
   lacunas cobre Publicidade/Financeiro. Estender para as demais telas de leitura é o próximo passo natural.

## 3. Skills globais do ambiente (não versionadas) — sem benefício como produto

Disponíveis ao agente neste ambiente, fora do repositório. Veredito após confrontar com as regras do projeto (local-first, SQLite/DuckDB, Decimal, read-only no Mercado Livre, sem escrita externa):

| Grupo | Veredito |
| --- | --- |
| `trader-*` (day-trade EUA, corretagem) | Sem benefício: domínio, moeda e regras incompatíveis; conflita com "nunca escrever fora" |
| `databricks-*` | Sem benefício: a stack é SQLite local + DuckDB de arquivos; nada de lakehouse na nuvem |
| Suite `ads-*` (auditoria multicanal: Google, Meta, TikTok…) | Benefício só como **método** de leitura (checklists de auditoria/criativo); as regras do produto mandam no resto — não portar código nem diagnósticos de outras plataformas |
| `chart-animation`, geração de imagem/vídeo | Benefício fora do produto (material de divulgação); em runtime, nada |
| `excel-analyzer`, `csv-data-analysis` e afins | Substituídas pelo importador com contrato (Bronze→Silver, quarentena, reconciliação); usá-las pularia o contrato |
| `context7-mcp` | Dev-only, já é política (`AGENTS.md` §2) |

## 4. `.agents/skills/` e `skills-lock.json` — removidos em 13/12/2026

Estavam fora do Git, sem carregamento pelo `opencode.jsonc` e sem referência no código, já com drift entre
pastas e lock (4 pastas, 3 ids): `chart-animation` e `scenario-admin-analytics` são de outros domínios,
`exploratory-data-analysis` trata de arquivos científicos, e `mercado-livre` é skill de terceiro
(MindOpsTeam/agente-cfo, metadados OpenClaw) que duplicaria as integrações do próprio produto. Como a
sombra não era carregada nem versionada, o dono mandou aplicar as recomendações e ela foi **removida**.
Quem precisar dessas skills as reinstala das fontes públicas; nada no repo dependia delas.

## Resumo executivo

- **Aproveitadas e são o coração do processo:** as 6 skills de desenvolvimento (método virando feature testada).
- **Prontas no backend e invisíveis na interface:** as 4 skills do produto — **ligadas** à interface na aplicação das recomendações (Estratégias + Análises).
- **Funcionando, mas duplicadas:** as 3 rotinas da tela Estratégias (catálogo estático próprio) — mantidas como conceito distinto e rotulado ("Rotinas rápidas").
- **Sem benefício aqui:** trader-*, databricks-*, suíte ads-* como código, skills genéricas de planilha/vídeo.
- **Resolvido:** `.agents/` + `skills-lock.json` removidos (não eram carregados nem versionados).
