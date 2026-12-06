# 00 — Arquitetura mestra e infraestrutura local-first

**Status:** documentação de referência para implementação.  
**Data:** 2026-11-24.  
**Escopo:** plataforma local de gestão financeira e de performance do ecossistema Mercado Livre, com ingestão híbrida (API opcional + planilhas), pipeline Bronze/Silver/Gold, quatro motores analíticos, BI contextual, exportação e governança.

**Leitura de status:** este documento descreve o alvo arquitetural, não o estado já entregue. `AGENTS.md` e `SPEC.md` definem requisitos; `MCP.md` governa o MCP do produto; ADRs aceitas registram decisões. O README e os indicadores de implementação abaixo devem declarar o estado executado. Catálogos em `metrics/` são a fonte das fórmulas e allowlists. Se um requisito divergir da decisão local-first aceita, abrir uma ADR antes de mudar comportamento persistente.

| Camada | Estado atual | Alvo documentado |
|---|---|---|
| Aplicação local | FastAPI/React; SQLite para configuração, planejamento, orçamento e lotes validados; jobs em thread local | Mesmo modo local com persistência e reprocessamento completos |
| Ingestão | Preview CSV/XLSX; publicação limitada a pedidos e Product Ads em SQLite; COGS/combine são preview | Bronze imutável, Silver validada, Gold reconciliada e lineage completo |
| Análises | Catálogo, análises determinísticas e telas operacionais com demo/manual | Quatro tipos completos, `analysis_run` reproduzível e dados de lotes publicados |
| Segurança | Sessão local opcional; escopo aplicado em datasets, planejamento, análises e orçamento/Ads; ainda não uniforme em todos os routers/serviços | Autorização uniforme em rota, export, job, cache e serviço |
| Integrações | Sem OAuth Mercado Livre/ERP e sem MCP do produto | Adaptadores conectados e servidor MCP read-only conforme contratos |

---

## 1. Princípios inegociáveis

1. **Local-first:** execução padrão em `localhost`, sem exposição de rede. Nada é enviado para serviços externos sem opt-in explícito.
2. **Modo sem vínculo é obrigatório:** perfil operacional local, CSV/XLSX, sem OAuth, sem seller ID, sem chamada à API do Mercado Livre.
3. **Nunca inventar dado:** nulo não vira zero; ausência vira `unavailable`/`incomplete`; rateio só com método explícito e marcado `estimated`.
4. **Dinheiro é `Decimal`/`NUMERIC`:** Python `Decimal`, Parquet com escala preservada, string decimal na API. Nenhum estágio transforma dinheiro em `float`.
5. **Percentual em pontos percentuais:** `7.2` significa `7,2%`. A UI apenas acrescenta o sufixo `%`.
6. **Rastreabilidade total:** todo valor carrega `workspace_id`, `profile_id`, `data_source_id`, `import_batch_id`, linha de origem, versão do mapeamento e `metric_catalog_version`.
7. **Fatos por grão nativo:** campanha ≠ grupo ≠ anúncio. Nunca copiar total de campanha para anúncio; nunca somar grãos diferentes sem pré-agregação.
8. **Alocação não é despesa:** apenas gasto efetivo entra em custo/margem.
9. **Separação Competência × Caixa:** venda, liquidação e liberação do Mercado Pago são visões distintas.
10. **Portões de prontidão:** nenhuma visualização é liberada sem os insumos necessários; gráfico incompleto exibe o que falta, nunca um número inventado.
11. **Entrada manual é primeira-class:** um perfil sem nenhuma importação ou OAuth consegue cadastrar SKU, preço, custo, categoria, tipo de anúncio, frete, imposto, unidades e Ads e ver resultado **por unidade e por total**. `data_origin = manual_entry` nunca é rotulado como confirmado pela API.
12. **Backup local auditável:** exportar/restaurar `app.db` + Parquet é operação administrativa com checksum e confirmação; nunca apaga histórico financeiro.

### 1.2 Correções aplicadas ao plano externo

O plano recebido traz boas ideias, mas contém pontos incompatíveis com as regras do projeto. Estes foram **rejeitados** e não entram na implementação:

- Dinheiro como `REAL`/`Float64` no SQLite/Parquet → substituído por `TEXT`/string decimal e Arrow decimal preservado.
- `Intl.NumberFormat({ style: 'percent' })` esperando `0.145` → o contrato usa pontos percentuais (`14.5` = 14,5%) e sufixo literal `%`.
- `meli_cofunding` subtraído da receita do vendedor → subsídio do ML não entra na margem do vendedor.
- `fill_null(0.0)` em custo/CMV → somente campos opcionais declarados podem virar zero; críticos vão para quarentena.
- Estrutura `meli-profit-intelligence/frontend/` → o repo real usa `src/` na raiz e `backend/app/`.
- Versões antigas congeladas em 2024/2025 → substituídas pelas versões validadas em 24/11/2026 (doc 01).
- "Agentes" com execução automática → substituídos por recomendações determinísticas e simulação com aprovação humana.
- "Tempo real" em feeds → substituído por `data_as_of` e `freshness` explícitos.

### 1.3 Divergência com `AGENTS.md` — resolução proposta

O perfil local usa SQLite versionado; o perfil hospedado usa PostgreSQL + Alembic. Este plano descreve DuckDB + Parquet como camadas analíticas locais planejadas.

**Decisão registrada:** a [ADR 0002](adr/0002-local-first-sqlite-duckdb.md) aprovou SQLite local e manteve PostgreSQL/Alembic para o perfil hospedado. O texto abaixo descreve a arquitetura-alvo; os componentes Bronze Parquet e Gold DuckDB ainda não estão implementados:

- **Perfil `local` (padrão):** SQLite para configuração, metas, mapeamentos, auditoria e `analysis_runs`; Parquet imutável para Bronze/Silver/Gold; DuckDB embutido como motor SQL.
- **Perfil `hosted` (futuro, opcional):** PostgreSQL + Alembic + Celery/Redis, mantendo os mesmos contratos de domínio e o mesmo catálogo semântico.
- O domínio analítico **não** depende de nenhum dos dois: serviços recebem DataFrames/contratos e não SQL de Transporte.

---

## 2. Estrutura real do repositório (adaptar, não recriar)

O frontend já vive em `src/` na raiz — **não criar diretório `frontend/`**. O backend já vive em `backend/app/`.

```text
Dash_Analytics/
├─ docs/
│  ├─ 00..08-*.md                 # esta sequência
│  ├─ ANALYSIS_AND_ACCURACY.md    # já existente
│  └─ adr/
│     ├─ 0001-orcamento-e-atribuicao-de-ads.md
│     └─ 0002-local-first-sqlite-duckdb.md   # decisão local-first aceita
├─ metrics/
│  ├─ metric_catalog.yml          # fonte única de fórmulas (40 métricas hoje)
│  ├─ analysis_catalog.yml
│  └─ manual_input_catalog.yml
├─ scripts/
│  ├─ validate_metric_catalog.py
│  ├─ validate_analysis_catalog.py
│  ├─ validate_dax_contract.py
│  └─ validate_reference_fixture.py
├─ fixtures/                      # dados sintéticos e templates
├─ backend/
│  ├─ app/
│  │  ├─ api/v1/                  # routers versionados
│  │  ├─ core/                    # config, segurança, event bus, cache
│  │  ├─ domain/                  # entidades puras, Decimal
│  │  ├─ schemas/                 # contratos Pydantic externo ≠ interno
│  │  ├─ imports/
│  │  │  ├─ parsers/ mappers/ validators/ staging/
│  │  ├─ integrations/
│  │  │  ├─ mercadolivre/         # único lugar que chama a API do ML
│  │  │  └─ erp/
│  │  ├─ pipelines/
│  │  │  ├─ bronze/ silver/ gold/ contracts/
│  │  ├─ analytics/
│  │  │  ├─ statistics/ diagnostic/ predictive/ prescriptive/
│  │  ├─ reporting/               # XlsxWriter + Jinja2/ECharts standalone
│  │  ├─ mcp_server/              # read-only, sobre serviços
│  │  ├─ workers/                 # SSE progress, jobs locais
│  │  └─ main.py
│  └─ tests/
├─ src/
│  ├─ app/                        # shell, roteamento, providers
│  ├─ features/
│  │  ├─ skus/                    # Central de SKUs (já implementada)
│  │  ├─ cockpit/ portfolio/ risk/ analyst/ reporting/
│  ├─ design-system/              # tokens.css, primitives.tsx/css
│  ├─ contracts/                  # analytics.ts + analytics.schema.ts (Zod)
│  ├─ services/ hooks/ workers/ lib/
│  └─ main.tsx
├─ pyproject.toml
├─ package.json
├─ opencode.jsonc
└─ .env.example                   # sem segredos reais
```

**Regra de fronteira:** `integrations/mercadolivre` é o único módulo autorizado a fazer HTTP para o marketplace. Routers e componentes React nunca chamam a API externa diretamente.

---

## 3. Inicialização local atual

Hoje o desenvolvimento sobe Vite e FastAPI em terminais separados, conforme `README.md`. O proxy Vite está em `vite.config.ts` (`/api` → `http://127.0.0.1:8000`). O script `npm run dev` inicia somente Vite; inicialização unificada é uma melhoria futura e exige adicionar/validar um gerenciador de processos.

```powershell
# Terminal 1
python -m uvicorn backend.app.main:app --reload --port 8000

# Terminal 2
npm run dev
```

- Python 3.11+ no PATH; venv recomendado (`.venv/`), não versionado.
- Não exponha portas para rede pública. O perfil local deve escutar apenas em `127.0.0.1`.

### 3.1 `.env.example` (sem segredos)

```dotenv
ENV=local
LOCAL_DATA_DIR=./data
LOG_LEVEL=INFO
API_HOST=127.0.0.1
API_PORT=8000
IMPORT_MAX_BYTES=10485760
IMPORT_MAX_ROWS=50000
CACHE_TTL_SECONDS=300
TOKEN_ENCRYPTION_KEY_ENV=MERCADOLIVRE_TOKEN_KEY   # nome da variável, nunca o valor
```

Tokens OAuth reais ficam somente no cofre local criptografado (Fernet) ou em variável de ambiente do usuário. Nunca em `.env.example`, logs, fixtures, resposta de API ou commit.

---

## 4. Context7 como recurso de desenvolvimento

Context7 MCP é **auxílio de desenvolvimento**, não runtime. Ele não processa planilha nem substitui documentação oficial do Mercado Livre.

Fluxo obrigatório antes de escrever código de dependência:

1. `resolve-library-id` com o nome da biblioteca e o que será consultado.
2. Escolher o ID `/org/project` por correspondência exata, relevância e quantidade de snippets.
3. `query-docs` com o ID e **um conceito por chamada** (ex.: `polars` + `unpivot/melt`, separado de `polars` + `read_excel`).
4. Confirmar a versão instalada no lockfile antes de usar API nova.
5. Para endpoints, campos, permissões e OAuth do Mercado Livre: documentação oficial do Mercado Livre tem precedência sobre Context7.

Verificação local: `opencode mcp list` deve mostrar `context7` habilitado. Não duplicar servidor nem gravar API key em arquivo versionado.

---

## 5. Camadas de execução

### 5.1 Event bus interno + SSE

Qualquer mudança de insumo (upload, sincronização, custo ERP, meta, alocação) publica um evento no barramento in-process:

```text
import.completed | import.quarantined | cost.updated | ads.synced
budget.transfer.applied | analysis.run.finished | decision.logged
```

- Consumidores recalculam apenas os DataFrames/agregados afetados.
- `GET /api/v1/events/stream` transmite progresso via **Server-Sent Events** (`text/event-stream`) para barras de progresso reais durante ETL.
- Eventos são auditáveis: `event_id`, `timestamp`, `principal`, `workspace_id`, `profile_id`, `batch_id`, payload resumido (sem dados sensíveis).

### 5.2 Time-travel (snapshots imutáveis)

```text
data/
├─ bronze/imports/{batch_id}/raw.parquet        # original imutável + hash SHA-256
├─ bronze/imports/{batch_id}/manifest.json      # aba/tabela, linha, locale, mapping version
├─ silver/{profile_id}/{metric_version}/...parquet
├─ gold/{profile_id}/{grain}/...parquet
└─ snapshots/{YYYY-MM-DD}/                      # foto diária para comparação
```

- DuckDB consulta globs de Parquet com `read_parquet('data/snapshots/*/...')`.
- Cada snapshot registra `valid_from`/`valid_to`; comparações "segunda vs. segunda" usam dois snapshots, nunca estado mutável.
- Rollback de carga = desativar `batch_id` no manifesto e recalcular; nunca apagar o arquivo original.

### 5.3 Cache analítico

- Backend: `query_cache em SQLite` com chave = hash(`workspace`, `profile`, fontes/batches, filtros, moeda, timezone, grão, `metric_catalog_version`).
- Frontend: TanStack Query com a mesma composição de chave.
- Invalidação: evento de nova ingestãoou mudança de mapeamento invalida apenas as chaves afetadas.
- Cache nunca armazena decisão de negócio não reconciliada.

### 5.4 Web Workers no frontend

`src/workers/analytics.worker.ts` executa apenas interação local: ordenação/agregação de já agregados, filtros de tabela e simulação What-If. Agregações financeiras pesadas continuam no backend, em Polars/DuckDB. O worker não conhece fórmulas de negócio e não recebe dinheiro como `number`.

### 5.5 Observabilidade local

- `loguru` para logs estruturados por `batch_id`/`run_id`.
- Painel técnico interno: duração de cada ETL, linhas lidas/validadas/quarentenadas, reconciliação, frescor.
- OpenTelemetry é opcional e local (`observability` extra). Nenhum dado do vendedor é exportado para coletor externo sem opt-in.
- `GET /health` deve existir e reportar somente `status`, versão e horário — sem dados de negócio.

### 5.6 Ferramentas de inspeção local (opcionais, sem dependência de runtime)

Não são dependências do projeto; são utilitários de desenvolvimento/diagnóstico:

- **Beekeeper Studio Community Edition:** abrir `data/sqlite/app.db` (SQLite) e `data/duckdb/analytics.duckdb` (DuckDB) para conferir CRUD, metas, quarentena e marts. Nunca apontar para produção nem salvar credenciais no repositório.
- **DuckDB UI local:** explorador de colunas e notebook SQL sobre os Parquet, útil para validar hipóteses antes de escrever um teste.

Toda inspeção é feita pelo próprio usuário na máquina local; nenhum dado Financeiro é enviado a serviço externo.

### 5.7 Granularidade temporal e entrada manual

- Agregações Gold são publicadas em `day`, `week` (ISO) e `month`, com `date_trunc` no DuckDB e `valid_from`/`valid_to` nas dimensões.
- Um perfil recém-criado, sem planilha e sem OAuth, já pode usar o **simulador manual**: os valores entram em `manual_entries`/`sku_master` com `data_origin = manual_entry`, passam pelos mesmos portões e alimentam os mesmos marts. Nada é marcado como "sincronizado" ou "confirmado pela API".

---

## 6. Portões de prontidão (visão geral)

| Nível | Insumo presente | Libera | Bloqueia |
|---|---|---|---|
| 1 | Vendas ML (API ou planilha) | Funil, Pareto de receita, giro, heatmap, previsão de demanda | Lucro, margem, ACOS break-even |
| 2 | Custos/tributação (ERP ou tabela manual) | DRE real, margem por SKU, caixa, ACOS break-even | Otimizador de verba |
| 3 | Ads + orçamento definido | ACOS/TACOS/POAS, LISB/LISAR, otimizador prescritivo | — |
| 4 | Estoque + histórico suficiente | Cobertura, ruptura, preditivo validado | Previsão com `insufficient_history` |

Selo de confiança obrigatório em toda visualização: `confiabilidade = linhas válidas / linhas totais`, com contagem de quarentena e motivo.

---

## 7. Sequência de implementação (dependências entre documentos)

```text
00 (infra) → 01 (deps/imports) → 02 (dados/gates) → 03 (ETL) → 04 (motores)
     → 05 (API/SSE) → 06 (frontend/workers) → 07 (gráficos/grid) → 08 (export)
```

Cada documento pressupõe o anterior. Não pular 02: portões de prontidão e quarentena são pré-requisito de qualquer gráfico.

---

## 8. Verificação obrigatória antes de concluir qualquer entrega

```powershell
python -m pytest -q
npm run build
npm run lint
ruff check backend/app tests
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
python scripts/validate_dax_contract.py
python -m scripts.validate_reference_fixture
```

Adicionalmente: testar isolamento por workspace, `409` para moeda mista, presença de `data_as_of`/`calculated_at`/cobertura em toda resposta e ausência de chamada externa no modo sem vínculo.

---

## 9. ADRs e decisões registradas

- `0001`: orçamento e atribuição de Ads — já existente; não alterar sem nova ADR.
- `0002`: local-first SQLite/DuckDB/Parquet — decisão aceita; implementar Parquet Bronze e marts DuckDB ainda é trabalho pendente.

Nenhuma decisão irreversível (trocar banco, aceitar rateio silencioso, prometer tempo real da fonte) sem ADR.
