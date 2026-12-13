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

**Mas o frontend não chama nada disso** (grep por `intelligence` em `src/` = 0 consumidores; o MCP também não). Resultado: a capacidade mais próxima de "perguntar à sua base" do produto está invisível para o usuário.

### Onde seria benefício ter disponível (priorizado)

1. **Ligar a tela Estratégias ao catálogo real.** Hoje ela usa um catálogo estático no frontend (`src/features/skills/skills.ts`, 3 rotinas hardcoded chamando endpoints distintos). Trocar pela lista de `GET /intelligence/skills` elimina a duplicação: playbook novo aparece sem deploy de frontend, e o nome "skill" passa a significar uma coisa só.
2. **Playbooks como modelos da área Análises.** Os templates do catálogo (`POST /analytics/run`) rodam sobre análises cadastradas (base vazia com os dados importados); os playbooks rodam sobre os fatos processados via ferramentas. Mapear: `ads_diagnosis`→Diagnóstica, `cockpit_review`→Descritiva, `forecast_review`→Preditiva, `data_quality`→cartão fixo de confiança da base no topo de Análises/Importar. É o maior ganho percebido: os quatro tipos passam a responder com a base real.
3. **`/intelligence/ask` como painel "Perguntar"** (read-only, com evidências e registro de uso na auditoria). Sem interface nem consumidor, essa superfície é custo de manutenção e de segurança sem benefício — ou se liga, ou se aposenta explicitamente.
4. **`data_quality` preventiva:** mostrar cobertura/lacunas antes de executar qualquer análise (o banner de lacunas já faz parte disso em Publicidade/Financeiro; faltam as demais áreas).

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

## 4. `.agents/skills/` e `skills-lock.json` (não rastreados) — sombra local

Fora do Git por decisão pendente do dono. Conteúdo: 4 pastas (`chart-animation`, `exploratory-data-analysis`, `mercado-livre`, `scenario-admin-analytics`) e um lock com 3 ids — ou seja, já há drift (pasta sem registro no lock). Não são carregadas pelo `opencode.jsonc` (que aponta para `.opencode/skills`) nem referenciadas pelo código. **Benefício hoje: nenhum.** Opções: versionar seletivamente o que for do domínio (ex.: `mercado-livre`) movendo para `.opencode/skills`, ou remover a sombra inteira. Não deixar os dois por anos: catálogo paralelo apodrece.

## Resumo executivo

- **Aproveitadas e são o coração do processo:** as 6 skills de desenvolvimento (método virando feature testada).
- **Prontas no backend e invisíveis na interface:** as 4 skills do produto — maior oportunidade (itens 1–3 acima).
- **Funcionando, mas duplicadas:** as 3 rotinas da tela Estratégias (catálogo estático próprio).
- **Sem benefício aqui:** trader-*, databricks-*, suíte ads-* como código, skills genéricas de planilha/vídeo.
- **Pendente de decisão sua:** `.agents/` + `skills-lock.json`.
