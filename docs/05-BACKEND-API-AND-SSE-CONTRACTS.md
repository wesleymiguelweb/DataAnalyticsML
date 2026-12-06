# 05 — Contratos da API REST, SSE e cache

**Status:** documentação de referência para implementação.  
**Pré-requisitos:** `00`–`04`.  
**Base existente:** rotas `/api/v1/skus/*`, `/api/v1/advertising/*`, `/api/v1/analyses`, `/api/v1/imports/*` já implementadas. Este documento as complementa; não as substitui sem migração versionada.

---

## 1. Convenções gerais

- Prefixo `/api/v1`. Documentação interativa em `/docs`.
- Nenhuma ação de escrita em marketplace é exposta no MVP. Escritas internas (plano, alocação, meta, guardrail, complementação manual) exigem motivo e auditoria.
- Toda resposta analítica carrega contexto:

```json
{
  "context": {
    "workspace_ids": ["..."],
    "profile_ids": ["..."],
    "currency_code": "BRL",
    "currency_codes": ["BRL"],
    "period": {"from": null, "to": null, "status": "not_declared", "label": "Período não declarado"},
    "data_as_of": "...",
    "calculated_at": "...",
    "data_origin": "demo_seed | manual_entry | imported | marketplace_api",
    "coverage_status": "complete_actual | partial_actual | manual_completed | estimated | unavailable",
    "metric_catalog_version": "1.4.0",
    "grain": "sku_snapshot | campaign_daily | ...",
    "source": "operational_analyses | pipeline_gold",
    "persistence": "in_memory | local_parquet | local_sqlite"
  },
  "reliability": {
    "status": "partial_actual",
    "valid_rows": 4986,
    "total_rows": 5000,
    "quarantined_rows": 14,
    "index_percent": "99.72",
    "reasons": [{"code": "missing_cmv", "count": 14}]
  }
}
```

- Dinheiro é **string decimal**; percentual é ponto percentual em string decimal.
- `404` para entidade inexistente; `409` para moeda mista ou conflito de reconciliação; `422` para payload inválido; `503` para repositório indisponível.
- Paginação: `page >= 1`, `1 <= page_size <= 200`. Agregações sempre no servidor.

### 1.1 Modelo de erro

```json
{
  "detail": {
    "message": "Há mais de uma moeda no recorte; selecione uma.",
    "currencies": ["BRL", "USD"],
    "code": "mixed_currency"
  }
}
```

`api.ts` do frontend extrai `detail.message` (com suporte a `detail` string) e exibe a mensagem sem expor stack.

---

## 2. Rotas existentes (preservar contrato)

### 2.1 Central de SKUs

- `GET /api/v1/skus/portfolio` — `search`, `signal`, `cluster`, `sort`, `order`, `page`, `page_size`, `currency`.
  Retorna `query`, `context`, `totals`, `filtered_totals`, `unassigned`, `items`, `count`, `page`, `total_pages`, `facets`, `quality`.
- `GET /api/v1/skus/{sku}` — ponte de custos, fatos por anúncio, decisões, fórmulas, qualidade e registros.

### 2.2 Orçamento e Ads

- `POST/GET /api/v1/advertising/budgets/pools`, `/plans`, `/allocations`, `/allocations/{id}/transfer`, `/release`, `/spend`.
- `GET /api/v1/advertising/budgets/summary`, `/ledger`.
- `GET /api/v1/advertising/campaigns/{campaign_id}/budget-performance`
- `GET /api/v1/advertising/ads/{ad_allocation_id}/performance`
- `POST/GET /api/v1/advertising/metrics`, `GET /api/v1/advertising/attribution-policy`

Rotas de leitura de pools, planos, alocações, gastos, resumo, ledger e métricas
exigem `workspace_id`. O backend valida o escopo consultando o encadeamento
envelope → plano → campanha → anúncio; o filtro do cliente não concede acesso.
Fatos de Ads são filtrados por workspace, perfil e filtros declarados. Rotas de
performance também verificam se o perfil consultado corresponde ao perfil do
envelope. A política de atribuição não acessa dados de workspace.

`POST /api/v1/advertising/metrics` persiste o fato diário no SQLite do perfil
local, com unicidade por workspace, perfil, origem, grão, entidade, data e
atribuição declarada. Reenvio da mesma chave retorna conflito; correções não
sobrescrevem a observação. Essa rota não sincroniza a API do Mercado Livre e os
fatos ainda não são publicados nos marts Silver/Gold. O perfil hospedado precisa
de um adapter PostgreSQL antes de oferecer essa mesma persistência fora do modo
local.

Invariantes: alocação não é despesa; subalocação não excede a campanha; gasto efetivo separado por `ad` e `campaign_unallocated`; janelas e moedas inconsistentes retornam `409`.

### 2.3 Análises e importação

- `GET/POST /api/v1/analyses`, `GET/PUT/DELETE /api/v1/analyses/{id}`
- `GET /api/v1/diagnostics/summary`
- `POST /api/v1/imports/sku-cost-preview`, `POST /api/v1/imports/combine-preview`
- `POST /api/v1/datasets/commit`, `POST /api/v1/datasets/commit-async`, `GET /api/v1/datasets/batches`, `GET /api/v1/datasets/facts`, `POST /api/v1/datasets/batches/{batch_id}/rollback`

Prévias de COGS e combinação são temporárias (`publishable: false`, `persistence_status: preview_only`) e nunca publicam fatos. A publicação persistente atual cobre apenas itens de pedidos e Product Ads: valida novamente o arquivo, grava hash/manifesto, fatos Silver, quarentena e auditoria em uma transação SQLite, e exige workspace autorizado. Ela ainda não retém o arquivo bruto em Bronze nem gera marts Gold. Lotes idênticos são idempotentes dentro do mesmo workspace; lote revertido não é reativado silenciosamente.

### 2.4 Leitura financeira e de Ads (entregue)

- `GET /api/v1/analytics/order-dre` — DRE por pedido/SKU a partir de `order_items`; `409` em moedas misturadas. Contrato em `docs/contracts/order_items.md`.
- `GET /api/v1/analytics/account-health` — score com cancelamento e devolução publicados.
- `GET /api/v1/analytics/ad-profitability` — custo, receita atribuída, ACOS, break-even e contribuição pós-Ads por anúncio.
- `GET /api/v1/analytics/conversion-funnel` — funil pago (impressões → cliques → vendas atribuídas → receita) e reconciliação com pedidos.
- `GET /api/v1/analytics/campaign-tree` — hierarquia campanha → grupo → anúncio com conversão, dependência de Ads e recomendações de alocação.
- `GET /api/v1/analytics/cockpit` — KPIs, série WoW/MoM, `period_comparison` com os dois últimos períodos (valor anterior/atual, variação em % ou p.p. e leitura por indicador), divisão Ads×orgânica, saúde com dimensões, funil e árvore em uma resposta.
- `GET /api/v1/analytics/period-dre?granularity=month|quarter|year` — DRE gerencial com comparativo entre períodos.
- `GET /api/v1/analytics/indicator-review?weeks=4` — histórico semanal com variações, metas declaradas, referências com fonte, visão Ads × loja inteira e destaques por anúncio.
- `GET /api/v1/analytics/financial-overview` — cinco blocos para a tela inicial (faturamento bruto, faturamento pós Ads, participação dos anúncios, funil de conversão e relação custo/receita), derivados do cockpit e da DRE por pedido. Cada bloco declara `value`, `unit`, `status`, `formula`, `source`, `note` e `missing`; nenhum componente ausente vira zero.
- `POST /api/v1/analytics/quick` — análise 80/20 por dimensão × métrica allowlisted, com ranking, participação, período anterior, acumulado no ano, perfil de cobertura e um visual com leitura. Não aceita SQL, tabela ou expressão.
- `GET /api/v1/analytics/quick/options` — dimensões e métricas permitidas na análise rápida.
- `POST /api/v1/analytics/run` — execução dos templates do catálogo; o payload inclui `profile` (contagem, ausentes, mínimo, mediana, P90 e máximo por entidade) e `visuals` (waterfall, funil, histograma, Pareto, dispersão, ranking e tendência), cada visual com `guide.when_to_use`, `guide.example` e `guide.avoid`.

`GET /api/v1/analytics/imported-summary` e `/deviations` permanecem com os contratos já descritos. Todas as rotas acima exigem `workspace_id` autorizado e declaram moeda, período, origem, cobertura, `unavailable_components` e `warnings`. Nenhuma aceita SQL arbitrário nem altera a conta externa.

---

## 3. Rotas a implementar (por contexto)

### 3.1 Configuração e prontidão

| Método | Rota | Finalidade |
|---|---|---|
| GET/PUT | `/api/v1/profiles/{profile_id}/readiness` | Wizard da realidade da conta |
| GET | `/api/v1/profiles/{profile_id}/gates` | Módulos liberados/bloqueados e motivos |
| POST/GET | `/api/v1/profiles/{profile_id}/targets` | Metas por métrica/grão/período |
| POST/GET | `/api/v1/profiles/{profile_id}/guardrails` | Guardrails com vigência |
| GET/PUT | `/api/v1/profiles/{profile_id}/manual-entries` | Complementação manual sujeita a catálogo |

### 3.2 Ingestão

| Método | Rota | Finalidade |
|---|---|---|
| POST | `/api/v1/imports/preview` | Perfil estrutural + amostra + perfil de tipos |
| POST | `/api/v1/imports/confirm-mapping` | Confirma mapping versionado |
| POST | `/api/v1/imports/commit` | Valida, quarentena e grava Bronze/Silver |
| POST | `/api/v1/imports/{batch_id}/rollback` | Desativa lote e recalcula |
| GET | `/api/v1/datasets/jobs/{job_id}?workspace_id=...` | Progresso e contagens no escopo do workspace |
| GET | `/api/v1/planning/quarantine?workspace_id=...` | Linhas e motivos |

`POST /imports/*` não faz chamada externa no modo sem vínculo.

### 3.3 BI e drill-down

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/api/v1/insights/overview` | KPIs macro, pacing, TACOS, caixa |
| GET | `/api/v1/insights/dre` | Waterfall por filtro/grão |
| GET | `/api/v1/insights/funnel?channel=organic\|paid\|both` | Funil duplo |
| GET | `/api/v1/insights/portfolio` | Pareto, treemap, dispersão, histograma, boxplot |
| GET | `/api/v1/insights/heatmap` | Dia da semana × hora |
| GET | `/api/v1/insights/sparklines` | Séries compactas por SKU |
| GET | `/api/v1/insights/alerts` | Fila de exceções priorizada |
| GET | `/api/v1/insights/live-actions` | Últimas vendas com margem unitária e `freshness` |
| GET | `/api/v1/insights/share-of-profit` | Comparação receita % × lucro % por SKU |
| POST | `/api/v1/insights/simulate` | What-If de preço/verba (somente `estimated`) |
| POST | `/api/v1/insights/analyze` | Executa template allowlisted dos 4 tipos |
| GET | `/api/v1/insights/runs/{run_id}` | Resultado, método e lineage |

Todas aceitam `workspace_id`, `profile_id`, `data_source_ids`, período, moeda, timezone, grão e filtros validados por allowlist. Nunca aceitar SQL arbitrário.

### 3.4 Exportação e eventos

| Método | Rota | Finalidade |
|---|---|---|
| POST | `/api/v1/exports/xlsx` | Gera `.xlsx` multi-abas com manifesto |
| POST | `/api/v1/exports/html` | Gera HTML autocontido com filtros |
| GET | `/api/v1/exports/{export_id}` | Status/download temporário |
| GET | `/api/v1/events/stream` | SSE de progresso de ETL e recálculo |

### 3.5 Administração (CRUD local)

| Método | Rota | Finalidade |
|---|---|---|
| GET/PATCH | `/api/v1/admin/skus`, `/api/v1/admin/skus/{sku}` | Custo vigente, imposto, embalagem, lead time, tags, guardrail por SKU |
| POST | `/api/v1/admin/skus/bulk-update` | Edição em lote com `audit_log` |
| GET/POST | `/api/v1/admin/quarantine`, `/{id}/resolve` | Resolver linha isolada e reprocessar |
| GET/PUT | `/api/v1/admin/profile`, `/api/v1/admin/readiness` | Wizard da realidade da conta |
| POST/GET | `/api/v1/admin/backup/export`, `/backup/restore` | ZIP com `app.db` + Parquet + SHA-256; restore exige confirmação |

Toda mutação exige `principal`, motivo e registro em `audit_log`. Nenhuma rota de admin altera preço, anúncio, campanha ou orçamento da plataforma externa.

### 3.6 Entrada e simulação manual

| Método | Rota | Finalidade |
|---|---|---|
| POST/GET | `/api/v1/manual/entries` | Complemento manual sujeito a `manual_input_catalog.yml` |
| POST | `/api/v1/manual/simulate` | Devolve `unit` e `total` com `status='estimated'`; não persiste como fato |
| POST | `/api/v1/manual/commit` | Promove simulação aprovada para `sku_master`/`manual_entries` com `manual_entry` |

`POST /manual/simulate` aceita somente campos allowlisted; resposta inclui `reliability` e `metric_catalog_version`. O modo sem vínculo permanece sem chamada externa.

---

## 4. Schemas Pydantic (representativos)

```python
class QueryContext(BaseModel):
    workspace_ids: list[str]
    profile_ids: list[str]
    currency_code: str | None
    currency_codes: list[str]
    period: PeriodContext
    data_as_of: str | None
    calculated_at: str
    data_origin: str
    coverage_status: Literal[
        "complete_actual", "partial_actual", "manual_completed", "estimated", "unavailable"
    ]
    metric_catalog_version: str
    grain: str

class Reliability(BaseModel):
    status: str
    valid_rows: int
    total_rows: int
    quarantined_rows: int
    index_percent: Decimal
    reasons: list[Reason]

class AnalyticsEnvelope(BaseModel):
    query: dict[str, Any]
    context: QueryContext
    reliability: Reliability
    items: list[dict[str, Any]]
    totals: dict[str, Any]
    warnings: list[str]
```

Schemas externos (payload ML/ERP/planilha) ficam em `schemas/external/` e **nunca** são persistidos como domínio. Conversão explícita em `mappers/`.

---

## 5. SSE — contrato de stream

```text
GET /api/v1/events/stream
Accept: text/event-stream

event: import.validated
id: 9f1c...
data: {"batch_id":"...","valid_rows":4986,"quarantined_rows":14,"duration_ms":812}

event: gold.rebuilt
id: 9f1d...
data: {"profile_id":"...","grains":["sku_daily","campaign_daily"],"cache_keys_invalidated":7}
```

- `id` permite retomada com `Last-Event-ID`.
- Heartbeat a cada 15 s. Sem dado sensível no payload.
- Reconexão do cliente é idempotente; o servidor não duplica efeitos.

---

## 6. Cache e invalidação

Chave canônica (mesma no backend e no frontend):

```text
hash(workspace_id, profile_id, data_source_ids, sorted(batch_ids),
     filters, period, currency, timezone, grain, metric_catalog_version)
```

- `query_cache em SQLite` no backend, TanStack Query no frontend.
- Evento de nova ingestão invalida apenas chaves que contêm o `batch_id`.
- Resposta de cache carrega `cache: {"hit": true, "key": "...", "age_seconds": 42}`.

---

## 7. Autenticação, RBAC e isolamento

- Sessão local com principal resolvido no servidor; `workspace_id`/`profile_id` enviados são filtros, nunca concessão.
- Teoria de permissões: `admin`, `manager`, `analyst`, `viewer` (ver documento 02).
- `analyst` pode ter CMV e lucro consolidado mascarados pelo servidor, não pelo componente React.
- Parâmetro `mask_sensitive_costs=true` e a permissão do principal são combinados no servidor; mascarar remove os campos do payload e do export, não apenas substitui a cor na tela.
- `GET /api/v1/insights/live-actions` rotula `freshness` e `data_as_of`; nunca promete tempo real da fonte.
- Toda escrita gera `audit_log` com `principal`, `action`, `before`, `after`, `reason`, `correlation_id`.
- MCP é adaptador read-only sobre estes mesmos serviços; não expõe SQL nem caminho de arquivo.

---

## 8. Testes de contrato

1. Paridade entre `/api/v1/skus/portfolio`, SQL Gold e export XLSX para a mesma fixture.
2. `409` para moeda mista com `detail.currencies`.
3. `404` para SKU inexistente.
4. Envelope sempre contém `context`, `reliability`, `calculated_at` e versão do catálogo.
5. SSE emite eventos com `id` e retomada por `Last-Event-ID`.
6. Nenhuma rota de escrita altera plataforma externa.
7. Sem vínculo: nenhuma chamada à API do Mercado Livre (teste com monkeypatch de `httpx`).
