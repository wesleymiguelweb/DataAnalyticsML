# TECH_SPEC — Dash Analytics

**Escopo:** especificação técnica do sistema implementado (perfil local-first) e da trilha futura.
**Versão:** 1.0 · **Revisão:** 25/11/2026
**Documentos relacionados:** `PRD_SPEC.md`, `TASKS_SPEC.md`, `docs/00`–`docs/08` (sequência canônica de implementação), `docs/adr/0001` e `docs/adr/0002`.

---

## 1. Arquitetura em camadas

```text
                        ┌──────────────────────────────────────────┐
                        │  Frontend React (src/)                   │
                        │  design-system · features · lib/format   │
                        │  TanStack Query (cache/invalidação SSE)  │
                        │  contratos Zod (contracts/)              │
                        └────────────────┬─────────────────────────┘
                                         │ HTTP JSON  ·  /api/v1  ·  SSE /api/v1/events/stream
                        ┌────────────────▼─────────────────────────┐
                        │  API FastAPI (backend/app/api/v1/)        │
                        │  auth local opt-in · escopo workspace ·  │
                        │  mascaramento no servidor · erros 404/   │
                        │  409/422 consistentes                    │
                        └────────────────┬─────────────────────────┘
                                         │
        ┌────────────────────────────────┼─────────────────────────────────┐
        │                                │                                 │
┌───────▼────────┐   ┌──────────────────▼──────────────┐   ┌──────────────▼─────────────┐
│ Serviços de    │   │ Motores analíticos              │   │ Integração/ingestão        │
│ domínio        │   │ (backend/app/analytics/)        │   │ (backend/app/imports/)     │
│ budget ·       │   │ 4 análises · desvios/Pareto ·   │   │ CSV/XLSX → staging →       │
│ company ·      │   │ SKU · precificação · Ads ·      │   │ validação → commit de      │
│ planning ·     │   │ planejamento                    │   │ lote (hash, idempotência,  │
│ pricing        │   │ cálculo no servidor, Decimal    │   │ manifesto, rollback)       │
└───────┬────────┘   └──────────────────┬──────────────┘   └──────────────┬─────────────┘
        │                               │                                 │
        └───────────────────────────────┼─────────────────────────────────┘
                                        │
                        ┌───────────────▼─────────────────────────────┐
                        │ Persistência local (SQLite)                 │
                        │ backend/app/core/local_db.py               │
                        │ schema versionado (1.7.0) · data/sqlite/    │
                        │ query_cache + data_fingerprint()            │
                        │ backup/restore · audit log                  │
                        └─────────────────────────────────────────────┘

Cross-cutting: core/events.py (SSE) · workers/jobs.py (threadpool) ·
core/auth.py + masking.py (segurança) · metrics/*.yml (catálogos semânticos)
```

Princípio de precedência: **dados → semântica → telas → integrações**. Nenhuma tela calcula regra financeira; nenhum componente React chama o Mercado Livre.

## 2. Stack real (versões verificadas no repositório)

### Backend (Python ≥ 3.11; ambiente com 3.12.10)
| Camada | Tecnologia | Uso no sistema |
|---|---|---|
| API | FastAPI + Uvicorn | routers `/api/v1/*`, documentação em `/docs` |
| Contratos | Pydantic | schemas de request/response, `extra="forbid"` |
| Persistência | SQLite (`data/sqlite/app.db`) | perfil, análises, orçamento, Ads, lotes, cache, auditoria (ADR 0002) |
| ORM/consulta | SQLAlchemy 2.0 | consultas parametrizadas; Alembic fica para o perfil hospedado |
| Tabular | Polars | transformações de staging e prévia |
| SQL analítico | DuckDB (em memória) | combinação de bases, consultas exploratórias |
| Colunas/contratos | PyArrow, Pandera | intermediários e validação de schema |
| Planilhas | openpyxl | leitura de XLSX (aba/Tabela nomeada) |
| Estatística | numpy, scipy, scikit-learn (opcional) | análises exploratória/diagnóstica/preditiva |
| Testes | pytest, hypothesis, vitest | 1.035 testes de backend (pytest) e 228 de frontend (vitest), em 12/12/2026 |
| Qualidade | ruff, mypy (strict configurado) | lint e tipos |

Obrigatórias no runtime: `fastapi`, `uvicorn`, `pydantic`, `sqlalchemy`, `polars`, `duckdb`, `pyarrow`, `openpyxl`, `pandera`, `numpy`, `scipy`, `PyYAML`, `httpx`, `python-multipart`. Opcionais: `scikit-learn` (analytics), `mcp[cli]` (MCP), OpenTelemetry (observabilidade), `dbt-core/dbt-postgres` (camada analítica hospedada), `celery/redis` (jobs do perfil hospedado).

### Frontend (Node 26; npm)
| Camada | Tecnologia | Uso no sistema |
|---|---|---|
| UI | React 19 + TypeScript 7 | SPA única em `src/App.tsx` + `src/features/*` |
| Build | Vite 8 | `npm run dev` (5173), `npm run build` |
| Estado/cache | TanStack Query 5 | cache, invalidação, query key com workspace/período/filtros |
| Tabelas | TanStack Table 9 | tabelas gerenciais |
| Gráficos | ECharts 6 (echarts-for-react) | dashboards com dados já agregados pelo servidor |
| Validação | Zod 4 | contratos em `contracts/` (TS) alinhados ao OpenAPI |
| Ícones | lucide-react | navegação e ações |
| Lint | oxlint | `npm run lint` |

## 3. Organização do código

```text
backend/app/
├── main.py            # app, middleware de auth, seed, health, registro de routers
├── api/v1/            # auth, admin, advertising, analytics, company, datasets,
│                      # events, planning, skus
├── analytics/         # motores: engine (4 análises), deviations, ads_metrics,
│                      # attribution, sku_portfolio, pricing, planning, facts
├── budget/            # serviço de orçamento, ledger, persistência, ator auditado
├── company/           # perfil financeiro da empresa (regime, alíquota, custo fixo)
├── imports/           # parsers CSV/XLSX, mappers, validators, staging,
│                      # commit_service (publicação/rollback de lote)
├── pipeline/          # contratos de dataset e camadas Bronze/Silver/Gold (alvo)
├── planning/          # metas, projeções, guardrails
├── domain/            # entidades e enums financeiros (Decimal em todo dinheiro)
├── core/              # local_db (SQLite), events (SSE), auth, masking, security
└── workers/jobs.py    # ThreadPoolExecutor local: queued → running → done/failed

src/
├── App.tsx            # shell, navegação (16 telas), queries, modo privacidade
├── features/          # Central de SKUs, Workbench, Administração, Planejamento,
│                      # Empresa, Orçamento, Promoções, Importar dados
├── design-system/     # tokens, primitivas, DataContextBar (faixa de contexto)
├── contracts/         # tipos TS + schemas Zod alinhados ao backend
├── lib/               # format.ts (decimal exato), api.ts, csv.ts, events.ts (SSE)
└── components/        # gráficos, tooltips financeiros, tabelas

metrics/               # metric_catalog.yml · analysis_catalog.yml ·
                       # manual_input_catalog.yml (+ scripts/validate_*.py)
docs/                  # 00–08 · ANALYSIS_AND_ACCURACY · ADRs · SPEC ·
                       # PRODUCT_VALUE_PLAN · PROJECT_ASSESSMENT
tests/                 # 40 arquivos de teste (domínio, API, integração)
```

## 4. Modelo de dados e persistência

- **Perfil local:** SQLite em `data/sqlite/app.db`, schema versionado (atual `1.7.0`), diretório `data/` não versionado. Nunca `create_all` em produção.
- **Entidades persistentes:** workspace, perfil operacional, origem de dados, lote de importação (hash + manifesto + mapeamento), fatos Silver (itens de pedido, Product Ads), perfil da empresa, execuções de análise (`analysis_runs`), metas, guardrails, entradas manuais aprovadas (append-only com `supersedes`), quarentena, orçamento (pool → plan → allocation → spend + ledger), fatos de Ads, `query_cache`, log de eventos SSE, auditoria.
- **Pipeline alvo:** Bronze (bytes imutáveis) → Silver (fatos normalizados) → Gold (marts). Hoje: Silver parcial publicado; Bronze e Gold são trilha (ver `TASKS_SPEC.md`).
- **Idempotência:** chaves de idempotência em orçamento, gasto, transferências e métricas de Ads; hash de arquivo em lotes; chave natural de fato Ads (fonte, grão, entidade, dia) sem colisão entre workspaces.
- **Cache:** `query_cache` indexado por chave + `data_fingerprint()` derivado das bases mutáveis — qualquer mutação troca a chave; TTL 5 min; mascaramento aplicado depois do cache, nunca persistido.
- **Dinheiro:** `Decimal`/string decimal em Python e `NUMERIC` no banco; o frontend opera strings decimais e `lib/format.ts` formata sem ponto flutuante.

## 5. Camada semântica

- `metrics/metric_catalog.yml`: 40 métricas com id, fórmula, unidade, grão, método de agregação, origem, cobertura e política de nulos.
- `metrics/analysis_catalog.yml`: 4 tipos de análise, 9 templates, 9 campos manuais.
- `metrics/manual_input_catalog.yml`: campos permitidos para complementação manual (escopo, validação, impacto).
- Portões: `python scripts/validate_metric_catalog.py`, `validate_analysis_catalog.py`, `validate_dax_contract.py`, `python -m scripts.validate_reference_fixture` (paridade da fixture de referência).
- Regras de ouro: razão entre somaturas (CTR = Σcliques/Σimpressões etc.); percentuais em pontos percentuais; TACOS de perfil ≠ TACOS por SKU mapeado; rateio sempre `estimated` com parcela não alocada visível.

## 6. API

- Prefixo único `/api/v1`; contratos Pydantic com `extra="forbid"`.
- Routers: `auth` (sessão local opt-in), `admin` (backup/restore, auditoria, metas, guardrails, entradas manuais, quarentena), `advertising` (orçamento + métricas de Ads + performance de campanha/anúncio), `analytics` (execuções, desvios, imported-summary), `company` (perfil, DRE, markup, simulador), `datasets` (preview, commit, commit-async, jobs, rollback), `events` (SSE), `planning`, `skus` (portfolio, detalhe).
- Erros: 404 (entidade fora do escopo/não encontrada), 409 (invariante, duplicidade, janela/regra incompatível), 422 (valor inválido).
- **SSE:** `GET /api/v1/events/stream` com `Last-Event-ID` e eventos `analyses.updated`, `budget.updated`, `dataset.*`, `job.*`.
- **Jobs:** `POST /api/v1/datasets/commit-async` + `GET /api/v1/datasets/jobs/{id}`; progresso também via eventos.

## 7. Frontend

- 16 telas: Hoje, Meu negócio, Indicadores, Resultado mensal, Publicidade, Produtos, Lucro por pedido, Análises, Ferramentas, Rotinas, Metas e entradas, Verba de Ads, Promoções, Importar planilhas, Minha empresa, Configurações.
- Design system próprio (`src/design-system`): tokens, primitivas e `DataContextBar` (faixa de contexto com período, moeda, origem, `data_as_of`, `calculated_at`, cobertura) em todas as telas.
- TanStack Query com query key contendo workspace, perfil, período, moeda, filtros e versão de métrica; invalidação via eventos SSE (sem refresh manual).
- Contratos Zod validam payloads críticos; formatação decimal exata em `src/lib/format.ts`; percentuais chegam em pontos percentuais e exibem sufixo `%` literal.
- Estados tratados: loading, empty, unavailable, partial, estimated, stale, error, permission denied. Modo privacidade mascara dados sensíveis no cliente.

## 8. Segurança e privacidade

- Autenticação local **opt-in** (`LOCAL_AUTH_ENABLED=true`); modo aberto usa `principal="local"` com papel `admin`.
- Papéis via cabeçalho `X-Local-Role` (somente local); `authorize_workspace` em toda rota que lê/escreve por workspace.
- Mascaramento aplicado no servidor antes de responder; auditoria registra autor, ação, entidade e timestamp; backup/restore local.
- Sem segredos em código, logs ou fixtures; nenhum dado do usuário sai da máquina no modo sem vínculo; arquivos importados são entrada não confiável (limites de tamanho/linhas, sem macros/fórmulas).

## 9. Confiabilidade e execução

- Fila local de jobs (`workers/jobs.py`) com estados e eventos; conexões SQLite fechadas explicitamente (estável no Windows).
- Restauração de backup valida schema e preserva dados atuais em cópia antes de trocar.
- Comandos de execução:

```powershell
# terminal 1
python -m uvicorn backend.app.main:app --reload --port 8000
# terminal 2
npm run dev        # http://localhost:5173
```

- Verificação obrigatória após qualquer mudança:

```powershell
python -m pytest -q                                   # 1035 passed (12/12/2026)
npm run build && npm run lint                         # OK / 4 avisos pré-existentes
python scripts/validate_metric_catalog.py             # 40 métricas
python scripts/validate_analysis_catalog.py           # 4 tipos, 9 templates
python scripts/validate_dax_contract.py               # 7 medidas
python -m scripts.validate_reference_fixture          # 7 dias reconciliados
```

## 10. Limitações conhecidas (perfil local)

1. Publicação persistente limitada a itens de pedidos e Product Ads; COGS e combinação de bases são prévias temporárias.
2. Central de SKUs ainda lê análises operacionais (parte demonstrativa), não os fatos Silver publicados.
3. Fatos de Ads não estão reconciliados com vendas/custos publicados nem sincronizados da API.
4. Não há Bronze imutável nem marts Gold publicados; não há reprodução histórica completa de ponta a ponta.
5. OAuth Mercado Livre, ERP, MCP, PostgreSQL/Alembic e implantação multiusuário não implementados.
6. Escopo de workspace precisa ser revisado em todos os routers/serviços (parcialmente coberto).
7. E2E Playwright por módulo ainda não institucionalizado.

## 11. Trilha futura (ordem)

1. **Praticidade de consulta (UX)** — ver `TASKS_SPEC.md` Fase P0.
2. **Fechar o pipeline** — Bronze imutável, staging completo, Gold reconciliado, ligar Central de SKUs.
3. **Ads persistido e reconciliado** — lineage de Ads junto aos fatos de venda.
4. **Isolamento e auditoria completos** — autor real, motivo, timestamp e idempotência em toda mutação.
5. **Integrações isoladas** — OAuth somente leitura (tokens criptografados, refresh serializado, rate limit, webhooks validados), depois ERP.
6. **MCP read-only** sobre a camada semântica.
7. **Perfil hospedado** — PostgreSQL + Alembic, workers, observabilidade, política de backup (validar separadamente).
