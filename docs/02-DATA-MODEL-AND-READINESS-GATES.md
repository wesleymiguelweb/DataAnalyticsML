# 02 — Modelo de dados, portões de prontidão e governança

**Status:** modelo-alvo; o projeto ainda usa SQLite local e payloads/fatos parciais, sem o modelo dimensional completo nem todos os portões de prontidão descritos aqui.  
**Pré-requisitos:** `00`, `01`.  
**Regra de ouro:** nenhuma tabela de domínio exige `marketplace_account_id` preenchido. Toda linha pertence a `workspace_id` + `profile_id` + `data_source_id`; conta OAuth é opcional.

---

## 1. Visão geral do armazenamento

| Meio | Conteúdo | Imutabilidade |
|---|---|---|
| SQLite (`data/sqlite/app.db`) | configuração da conta, wizard, metas, mapeamentos, quarentena, `analysis_runs`, `decision_logs`, auditoria | append-only para_eventos financeiros |
| Parquet Bronze | arquivo original normalizado por lote + manifesto | imutável |
| Parquet Silver | fatos reconciliados por grão, com `valid_from`/`valid_to` | derivado, reproduzível |
| Parquet Gold | marts agregados por nível (conta, categoria, campanha, SKU) | derivado, reproduzível |
| DuckDB | consultas SQL sobre Parquet, staging e reconciliação | somente leitura sobre Bronze |

Nenhum dado do vendedor é enviado para fora do processo local sem opt-in.

---

## 2. Schema SQLite (configuração, metas e auditoria)

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE workspaces (
  workspace_id   TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE profiles (
  profile_id     TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspaces(workspace_id),
  name           TEXT NOT NULL,
  site_id        TEXT,                 -- MLC, MLB, MLA... quando declarado
  currency_code  TEXT NOT NULL,         -- uma moeda por perfil operacional
  tax_regime     TEXT NOT NULL,         -- simples_nacional | presumido | real | not_declared
  tax_rate_json  TEXT,                  -- alíquotas versionadas, nunca um número único
  logistics_json TEXT,                  -- full | flex | agencia | proprio
  uses_ads       INTEGER NOT NULL DEFAULT 0,
  uses_erp       INTEGER NOT NULL DEFAULT 0,
  readiness_json TEXT NOT NULL,         -- resultado do wizard (seção 4)
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE data_sources (
  data_source_id  TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  kind            TEXT NOT NULL,        -- marketplace_api | file_import | erp | manual
  marketplace_account_id TEXT,          -- OPCIONAL
  display_name    TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE import_batches (
  batch_id        TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  data_source_id  TEXT NOT NULL,
  source_kind     TEXT NOT NULL,
  file_name       TEXT,
  sheet_or_table  TEXT,
  sha256          TEXT NOT NULL,
  row_count       INTEGER NOT NULL,
  valid_rows      INTEGER NOT NULL,
  quarantined_rows INTEGER NOT NULL,
  mapping_version TEXT NOT NULL,
  locale          TEXT NOT NULL,
  timezone        TEXT NOT NULL,
  imported_at     TEXT NOT NULL,
  imported_by     TEXT NOT NULL,
  active          INTEGER NOT NULL DEFAULT 1,
  rollback_of     TEXT
);

CREATE TABLE column_mappings (
  mapping_id      TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  data_source_kind TEXT NOT NULL,       -- orders | ads | erp | promotions | inventory
  template_name   TEXT NOT NULL,
  mapping_json    TEXT NOT NULL,        -- aliases PT-BR/EN → coluna canônica
  version         INTEGER NOT NULL,
  confirmed_by    TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (workspace_id, profile_id, data_source_kind, template_name, version)
);

CREATE TABLE targets (
  target_id       TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  metric_id       TEXT NOT NULL,        -- deve existir em metric_catalog.yml
  grain           TEXT NOT NULL,        -- account | category | campaign | sku
  entity_id       TEXT,
  period_start    TEXT NOT NULL,
  period_end      TEXT NOT NULL,
  target_value    TEXT NOT NULL,        -- string decimal; nunca REAL
  currency_code   TEXT,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE guardrails (
  guardrail_id    TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  metric_id       TEXT NOT NULL,        -- ex.: contribution_margin_percent
  min_value       TEXT NOT NULL,
  max_value       TEXT,
  grain           TEXT NOT NULL,
  entity_id       TEXT,
  effective_from  TEXT NOT NULL,
  effective_to    TEXT,
  approved_by     TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE manual_entries (
  entry_id        TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  entity_type     TEXT NOT NULL,        -- sku | listing | order | campaign
  entity_id       TEXT NOT NULL,
  field           TEXT NOT NULL,        -- deve existir em manual_input_catalog.yml
  value           TEXT NOT NULL,
  currency_code   TEXT,
  valid_from      TEXT NOT NULL,
  valid_to        TEXT,
  entry_kind      TEXT NOT NULL,        -- supplement | correction
  justification   TEXT NOT NULL,
  status          TEXT NOT NULL,        -- pending | approved | rejected
  created_by      TEXT NOT NULL,
  approved_by     TEXT,
  created_at      TEXT NOT NULL,
  supersedes      TEXT
);

-- Entradas manuais usam chave de idempotência:
-- (workspace_id, profile_id, entity_type, entity_id, field, valid_from)
-- SKU cadastrado à mão entra em sku_master com data_origin='manual_entry'.

CREATE TABLE quarantine_rows (
  quarantine_id   TEXT PRIMARY KEY,
  batch_id        TEXT NOT NULL,
  source_row      INTEGER NOT NULL,
  reason_code     TEXT NOT NULL,        -- missing_cmv | missing_id | bad_type | mixed_currency
  raw_payload     TEXT NOT NULL,        -- somente campos necessários, sem dados pessoais
  resolved_at     TEXT,
  resolved_by     TEXT,
  resolution_note TEXT
);

CREATE TABLE analysis_runs (
  run_id          TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  analysis_type   TEXT NOT NULL,        -- descriptive | exploratory | diagnostic | predictive
  template_id     TEXT NOT NULL,
  fingerprint     TEXT NOT NULL,        -- filtros + período + grão + moeda + versões
  filters_json    TEXT NOT NULL,
  period_start    TEXT,
  period_end      TEXT,
  grain           TEXT NOT NULL,
  currency_code   TEXT,
  sources_json    TEXT NOT NULL,
  catalog_versions_json TEXT NOT NULL,
  coverage_json   TEXT NOT NULL,
  quality_json    TEXT NOT NULL,
  result_json     TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE decision_logs (
  decision_id     TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  profile_id      TEXT NOT NULL,
  decision_type   TEXT NOT NULL,        -- price_change | budget_shift | ad_pause | promo_join
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  before_json     TEXT NOT NULL,        -- snapshot de métricas no momento da decisão
  after_json      TEXT,                 -- preenchido pelo loop de impacto
  expected_impact TEXT,                 -- string decimal
  realized_impact TEXT,                 -- preenchido após 7 dias
  metric_ids_json TEXT NOT NULL,
  justification   TEXT NOT NULL,
  approved_by     TEXT NOT NULL,
  applied_at      TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE audit_log (
  audit_id        TEXT PRIMARY KEY,
  workspace_id    TEXT,
  profile_id      TEXT,
  principal       TEXT NOT NULL,
  action          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT,
  before_json     TEXT,
  after_json      TEXT,
  reason          TEXT,
  correlation_id  TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE token_vault (
  token_id        TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL,
  marketplace_account_id TEXT NOT NULL,
  ciphertext      BLOB NOT NULL,        -- Fernet
  expires_at      TEXT,
  rotated_at      TEXT NOT NULL
);
```

**Constraints obrigatórias:** unicidade de `(data_source_id, external_id)` por grão para idempotência; FK para workspace/profile; `ON DELETE RESTRICT` em dados financeiros/auditáveis. Nunca `ON DELETE CASCADE` indiscriminado.

---

## 3. Contratos Parquet (fatos e dimensões)

Todo dataset declara grão, chave, moeda, período, origem e versão no manifesto.

### 3.1 Bronze — `bronze/orders_items`

```text
grain: uma linha de item de pedido
key:   (order_id, item_id)
cols:  order_id, pack_id, item_id, listing_id, sku, seller_sku,
       quantity, gross_line_amount, currency_code, order_date,
       status, data_source_id, import_batch_id, source_row,
       mapping_version, imported_at, raw_payload_hash
```

### 3.2 Silver — `silver/order_facts`

```text
grain: item de pedido reconciliado
key:   (order_id, item_id, valid_from)
cols:  ...Bronze..., net_line_amount, returns_amount, platform_fee_amount,
       shipping_amount, tax_amount, cogs_amount, contribution_before_ads,
       contribution_after_ads, promotion_type, seller_discount_amount,
       meli_cofunding_amount, sales_channel, coverage_status
```

### 3.3 Silver — `silver/ads_facts`

```text
grain: nativo da fonte (campaign | ad_group | ad | aggregate_profile)
key:   (source_id, grain, entity_id, date, attribution_window)
cols:  user_product_id, campaign_id, ad_group_id, item_id, listing_id,
       impressions, clicks, spend, ctr_percent, cpc, cpa, cvr_percent,
       roi_percent_platform, impressions_per_click,
       attributed_revenue_direct, attributed_revenue_indirect,
       attributed_revenue_total, lisb_percent, lisar_percent,
       ad_status, block_reason, currency_code, attribution_policy,
       data_source_id, import_batch_id, source_row, mapping_version
```

`user_product_id` agrupa variações/condições sob o mesmo produto do ML; o modelo mantém leitura nos níveis `MLB (ad)`, `ad_group` e `user_product` sem somar os três. `block_reason` registra por que o anúncio não está entregando (sem estoque, Buy Box, reputação etc.) quando a fonte informa. `roi_percent_platform` segue a definição da plataforma `(receita - custo) / custo * 100` e **nunca** é confundido com margem ou POAS.

**Regra:** `direct + indirect = total` quando a fonte reporta ambos. `indirect` (halo) existe somente se declarado; nunca inferido. Campanha com vários anúncios mantém fatos separados; gasto não alocado fica em `campaign_unallocated`, visível e sem rateio.

### 3.4 Gold — `gold/sku_daily`, `gold/campaign_daily`, `gold/account_daily`

Agregações com razões calculadas entre somas:

```text
acos_percent          = SUM(spend) / SUM(attributed_revenue) * 100
tacos_percent         = SUM(spend) / SUM(net_revenue) * 100
roas                  = SUM(attributed_revenue) / SUM(spend)
ads_revenue_share     = SUM(attributed_revenue) / SUM(gross_revenue) * 100
contribution_margin   = SUM(contribution_after_ads) / SUM(net_revenue) * 100
```

Nunca média de percentuais diários. Sem denominador, retornar `None` → `unavailable`.

### 3.5 Dimensões

`dim_date` (com `iso_week` e `year_month`), `dim_sku`, `dim_listing`, `dim_user_product`, `dim_campaign`, `dim_ad_group`, `dim_ad`, `dim_promotion`, `dim_logistics`, `dim_data_source`. Toda dimensão com `valid_from`/`valid_to` para histórico (custo, campanha por anúncio, alíquota). As três granularidades (`day`, `week` ISO, `month`) são derivadas do mesmo fato, nunca duplicadas em tabelas independentes.

---

## 4. Wizard da realidade da conta

No primeiro uso por perfil, o usuário declara — sem exigir OAuth:

| Bloco | Pergunta | Efeito no motor |
|---|---|---|
| Tributação | Regime e alíquota efetiva por período | Base de imposto nas margens; sem isso, margem fica `unavailable` |
| Logística | Full / Flex / Agência / Próprio ativos | Comparabilidade de frete e cobertura |
| Moeda | Moeda funcional do perfil | Bloqueio de soma entre moedas (`409` na API) |
| Ads | Usa Product Ads? Orçamento definido? | Libera módulo de mídia e otimizador |
| ERP | Importa custo/CMV e estoque? | Libera DRE real e ACOS break-even |
| Promoções | Usa cupom, oferta relâmpago, campanha tradicional? | Habilita dupla margem e guardrail de sobreposição |
| Perfil de acesso | Gestor / analista / somente leitura | Mascara CMV e lucro consolidado quando configurado |

O wizard grava `readiness_json`. Ele pode ser alterado; cada alteração gera nova versão e invalida apenas modelos dependentes.

---

## 5. Portões de prontidão

```python
def readiness(profile: Profile, batches: list[ImportBatch]) -> dict:
    """Avalia insumos e devolve módulos liberados com motivos explícitos."""
    has_orders = any(b.source_kind == "orders" and b.active for b in batches)
    has_costs = any(b.source_kind in {"erp", "costs"} and b.active for b in batches)
    has_ads = any(b.source_kind == "ads" and b.active for b in batches)
    has_budget = profile.budget_defined
    has_stock = any(b.source_kind == "inventory" and b.active for b in batches)

    return {
        "sales": {"enabled": has_orders, "reason": None if has_orders else "Sem base de vendas"},
        "profit": {"enabled": has_orders and has_costs, "reason": "Exige vendas + custos/tributação"},
        "ads": {"enabled": has_ads and has_budget, "reason": "Exige Ads + orçamento definido"},
        "inventory": {"enabled": has_stock and has_orders, "reason": "Exige estoque + velocidade de venda"},
        "predictive": {"enabled": has_orders and history_days >= 90, "reason": "Histórico insuficiente"},
    }
```

- Nenhum gráfico é renderizado com dados de módulo bloqueado; a UI mostra o motivo e a ação para desbloquear.
- `predictive` retorna `insufficient_history` quando a janela mínima não é atendida. Nunca preencher com média inventada.

---

## 6. Quarentena e índice de confiabilidade

### 6.1 O que vai para quarentena

- Identificador crítico ausente (`order_id`, `item_id`, `listing_id` ou `sku` quando é a chave declarada).
- Valor base ausente para margem (`cogs` sem vigência válida, receita ausente).
- Moeda mista dentro do mesmo lote sem política de conversão.
- Tipo inválido após normalização (data, decimal, percentual).

### 6.2 O que NÃO vai para quarentena

- Desconto, cupom, venda indireta e gasto ausentes: significam ausência do fenômeno → `0.00` **somente quando o campo é opcional e declarado como tal**.
- Métricas derivadas ausentes (CTR, CPC, ACOS, ROI): recalculadas dos componentes, nunca inventadas.

### 6.3 Exposição

Toda resposta e todo gráfico carregam:

```json
{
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

A UI exibe selo: *"Exibindo 99,72% dos registros — 14 aguardando custo"*. Nenhuma média é calculada sobre linhas em quarentena.

---

## 7. Promoções, cupons e dupla margem

Modelo explícito (documento 03 detalha a ingestão):

```text
list_price                  preço cheio do anúncio
seller_discount_amount      desconto custeado pelo vendedor (reduz receita)
meli_cofunding_amount       subsídio do Mercado Livre (não reduz margem do vendedor)
effective_price             preço efetivamente transacionado = base de comissão/imposto
promotion_type              normal | flash | campaign | coupon | cofunded
```

Toda linha expõe duas margens:

```text
contribution_before_ads = effective_net_revenue - cogs - fees - shipping - taxes - seller_discount
contribution_after_ads  = contribution_before_ads - ads_spend
```

`meli_cofunding_amount` nunca é somado à receita do vendedor. A comissão e o imposto usam `effective_price`, não `list_price`.

---

## 8. Segurança e governança local

- **RBAC:** `admin` (tudo), `manager` (margem/caixa/metas, sem editar tokens), `analyst` (Ads e SKUs; CMV e lucro consolidado mascaráveis), `viewer` (somente leitura).
- **Tokens:** `cryptography.Fernet`, chave somente em variável de ambiente; refresh token rotativo e de uso único, serializado por conta.
- **RLS lógico:** toda consulta filtra por `workspace_id` + `profile_id` + fontes autorizadas do principal. Não confiar em ID enviado pelo cliente como prova de permissão.
- **Auditoria:** `audit_log` append-only; nenhuma exclusão de linha financeira — correção gera nova entrada que sucede a anterior.
- **MCP:** read-only, construído sobre serviços; nunca SQL arbitrário nem acesso direto ao banco.
- **Modo privacidade:** o botão da UI solicita uma *projeção mascarada* ao servidor; CMV, margem em R$ e lucro consolidado são omitidos **no payload**, não apenas escondidos por CSS. A permissão é validada no backend para cada resposta e exportação.
- **Backup/restore:** `POST /api/v1/admin/backup/export` gera ZIP com `app.db` + Parquet + `manifest.json` (SHA-256 por arquivo); restore exige confirmação explícita, cria novo `batch_id` e grava `audit_log`. Nunca apaga histórico financeiro.

---

## 9. Validação deste documento

```powershell
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
```

Critérios de aceite: perfil sem OAuth importa planilha e completa o wizard; perfil sem planilha cadastra SKU manualmente e vê unitário + total; módulo de lucro permanece bloqueado sem custo; linha sem CMV vai para quarentena e é contada no selo; duas moedas distintas geram `409` e nunca soma; modo privacidade remove campos sensíveis do payload.
