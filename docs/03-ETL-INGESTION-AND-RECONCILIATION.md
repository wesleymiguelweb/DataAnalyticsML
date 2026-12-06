# 03 — Ingestão híbrida, saneamento de planilhas e reconciliação

**Status:** pipeline-alvo; preview e publicação SQLite de pedidos/Product Ads existem, mas Bronze imutável, reconciliação Gold completa e ingestão API/ERP permanecem pendentes.  
**Pré-requisitos:** `00`, `01`, `02`.  
**Regra de ouro:** arquivo original é somente leitura. Nunca modificar, renomear, apagar ou enviar alterações de volta. No modo sem vínculo, **zero chamadas HTTP** à API do Mercado Livre.

---

## 1. Visão do pipeline

```text
fonte (API ML | CSV/XLSX | ERP | manual)
   → [1] perfil estrutural (header sniffing, unpivot, limpeza)
   → [2] normalização semântica (moeda, decimal, data, timezone, percentual)
   → [3] mapeamento de colunas versionado + confirmação humana
   → [4] validação Pandera em staging DuckDB
   → [5] quarentena explícita
   → [6] Bronze imutável (Parquet + manifesto + SHA-256)
   → [7] Silver reconciliada (fatos por grão nativo)
   → [8] Gold agregada (marts)
   → eventos + SSE → invalidação de cache → UI
```

Cada etapa registra `inputs`, `outputs`, regra/fórmula, versão, contagens e erros. Reprocessamento é idempotente.

---

## 2. Camada 1 — detecção estrutural (planilhas "brutas")

Executor: `fastexcel` + `polars`, com leitura de todas as abas/Tabelas nomeadas.

### 2.1 Header sniffing

- Escanear as primeiras 30 linhas de cada aba.
- Pontuar cada linha por densidade de texto e presença de sinônimos conhecidos: `pedido`, `order`, `item`, `sku`, `mlb`, `listing`, `receita`, `valor`, `cliques`, `impressões`, `gasto`, `custo`, `cmv`, `data`.
- Descartar linhas de logo/título/filtro acima do cabeçalho real.
- Para intervalo sem Tabela nomeada: exigir confirmação humana do cabeçalho e mostrar preview antes de continuar.

### 2.2 Desmesclagem e forward-fill

- Células mescladas verticalmente são desmescladas e preenchidas com o último valor válido **somente em colunas declaradas como agrupadoras** (data, campanha, categoria).
- Nunca preencher para frente em colunas de identificador ou valor financeiro.

### 2.3 Linhas de rodapé e totais

- Remover linhas cuja primeira célula coincide com `total`, `subtotal`, `total (período)`, `sum`, `soma`.
- Essas linhas são **controles de reconciliação**, nunca fatos diários. Registrar o valor para conferência; não carregar como linha.

### 2.4 Tabela deitada → longa (unpivot)

Quando o cabeçalho contém datas em colunas (`30/03/2026`, `05/04/2026`, ...) e as métricas nas linhas:

```python
long_df = wide_df.unpivot(
    index=["metrica", "categoria"],
    on=[c for c in wide_df.columns if is_date_header(c)],
    variable_name="date_raw",
    value_name="value_raw",
)
```

Somente após unpivot a tabela entra no contrato canônico `date | metric | value`. A decisão é registrada no manifesto (`orientation = wide_to_long`).

### 2.5 Limites

`IMPORT_MAX_BYTES=10 MB`, `IMPORT_MAX_ROWS=50_000` por lote. Arquivos maiores são rejeitados com erro por linha/campo, nunca truncados silenciosamente.

---

## 3. Camada 2 — normalização semântica

| Entrada | Saída | Regra |
|---|---|---|
| `R$ 1.250,90` | `Decimal("1250.90")` | remover símbolo, trocar separadores por lote |
| `1,250.90` | `Decimal("1250.90")` | locale configurável por lote (`pt-BR`/`en-US`) |
| `14,5%` | `Decimal("14.5")` | percentual em pontos percentuais; nunca `0.145` |
| `6,6 %` | `Decimal("6.6")` | idem |
| `31/12/2026` | `date(2026,12,31)` | formato configurável por lote |
| serial do Excel | `date` | converter com timezone declarado |
| vazio em cupom/venda indireta | `Decimal("0.00")` | somente campo opcional declarado |
| vazio em `cogs`/ID | `None` | vai para quarentena |

Nenhuma conversão usa `float`. `Decimal` é arredondado somente na apresentação, com `ROUND_HALF_UP`.

---

## 4. Camada 3 — mapeamento de colunas versionado

- Dicionário de sinônimos PT-BR/EN por tipo de relatório (`orders`, `ads`, `erp`, `promotions`, `inventory`).
- Auto-match por similaridade exata de aliases; ambiguidade abre wizard visual no React para confirmação humana.
- Template salvo em `column_mappings` com `version` incremental e `confirmed_by`.
- Nome e valor originais preservados em `raw_payload` / coluna `*_original`.
- Remapeamento não sobrescreve lote antigo: nova versão, novo `mapping_version`, reprocessamento explícito.

---

## 5. Camada 4 — validação em staging (Pandera + DuckDB)

Staging em DuckDB em memória; nada é gravado no modelo final antes da validação.

```python
import pandera.polars as pa
import polars as pl

OrdersSchema = pa.DataFrameSchema({
    "order_id": pa.Column(str, nullable=False),
    "item_id": pa.Column(str, nullable=False),
    "sku": pa.Column(str, nullable=True),          # ausência é sinal, não erro de quarentena
    "quantity": pa.Column(pl.Int64, checks=pa.Check.ge(0)),
    "gross_line_amount": pa.Column(str),           # Decimal como string no staging
    "currency_code": pa.Column(str, nullable=False),
    "order_date": pa.Column(pl.Date),
})
```

Erros são reportados por linha/campo (`source_row`, `column`, `code`, `message`). Linhas inválidas em campos críticos vão para `quarantine_rows`; linhas com campo opcional inválido são normalizadas e sinalizadas.

**Relacionamentos:** chaves estáveis primeiro (ID de pedido, item, anúncio, pagamento, envio). SKU é chave operacional secundária; títulos nunca são usados para associar produtos. Relações ambíguas exigem confirmação; N:N é bloqueado.

---

## 6. Modo API (opcional, conectado)

### 6.1 Cliente único

Todo HTTP para o Mercado Livre fica em `integrations/mercadolivre`:

- OAuth2 com refresh token rotativo e de uso único, serializado por conta.
- `httpx.AsyncClient` com retry, backoff exponencial + jitter para 429 e redução de concorrência.
- Paginação específica por endpoint; nunca misturar `scroll_id` com `offset/limit`.
- `client_secret`, access token e refresh token nunca chegam ao frontend, logs ou fixtures.
- Identidade do seller vem de `/users/me` no contexto OAuth; nunca inferida.
- Webhooks: validar origem/autenticidade conforme documentação atual, persistir evento e processar em background. Não depender de webhook no modo local.
- `dlt[duckdb]` é opcional (`extra incremental`) para estado incremental e detecção de mudança de schema; a API deve ser validada com Context7 antes de uso. O núcleo continua funcional apenas com `httpx` + cursor persistido.

### 6.2 Endpoints — validar antes de implementar

A documentação oficial do Mercado Livre tem precedência sobre qualquer lista aqui. Validar disponibilidade por site/conta antes de assumir endpoint, campo ou permissão.

- Pedidos, envios, itens, catálogo, faturamento e liberações: conferir nomes, versões e paginação atuais.
- Ads: **não implementar endpoint legado removido**. A documentação atual descreve métricas de anúncios pertencentes a um Ad Group (`/product_ads/ad_groups/{ad_group_id}/ads`); usar a rota atual quando disponível.
- Não supor que API do Mercado Livre e API do Mercado Pago compartilham aplicação OAuth ou permissões.
- Cotação de frete não é cobrança final; usar a fonte efetivamente aplicada quando disponível.

### 6.3 Sincronização

Idempotente, com cursor/estado persistido. Cada execução registra `batch_id`, cursor, contagens e erros. Nenhuma sincronização é descrita como "tempo real"; o sistema informa `data_as_of` e cobertura.

---

## 7. Chaves de idempotência e rollback

```text
orders_items:  (order_id, item_id)
shipments:     (shipping_id)
payments:      (payment_id)
releases:      (release_id)
ads_facts:     (source_id, grain, entity_id, date, attribution_window)
promotions:    (promotion_id, order_id, item_id)
manual_entry:  (entry_id) — correção cria nova entrada, nunca UPDATE destrutivo
```

- Upsert por chave estável; duplicatas exatas são contadas, não somadas duas vezes.
- Mesmo `order_id` em API e Excel não duplica receita: `data_source_id` fica em coluna separada e a reconciliação escolhe a fonte de verdade por política declarada.
- Rollback: marcar `import_batches.active = 0`, recalcular Silver/Gold e manter o parquet original intacto.

### 7.1 Caminho de entrada manual (sem planilha e sem OAuth)

O simulador/cadastro manual segue o mesmo contrato de qualquer adaptador:

```text
entrada: sku, título, categoria, listing_type (clássico|premium), preço,
         cmv, embalagem, frete, imposto, desconto, unidades, gasto Ads
→ normalização Decimal/ponto percentual
→ chave (workspace_id, profile_id, entity_type, entity_id, field, valid_from)
→ manual_entries / sku_master com data_origin='manual_entry'
→ mesmos portões, mesma camada semântica e mesmos marts
```

`fill_null(0.0)` é permitido **apenas** em campos opcionais declarados (cupom, venda indireta, embalagem quando explicitamente "sem embalagem"). `cmv`, preço, imposto e identificadores ausentes vão para quarentena. O resultado manual nunca é descrito como dado confirmado pela API.

---

## 8. Reconciliação tripla (ERP + Mercado Livre + Ads)

### 8.1 Competência × Caixa

| Visão | Fonte | Pergunta respondida |
|---|---|---|
| Competência | pedidos, itens,Ads | "O que foi vendido e qual a margem da operação?" |
| Caixa | liberações do Mercado Pago, extrato | "Quando e quanto entrou realmente?" |

Venda hoje ≠ dinheiro hoje. A vínculo é por `order_id`/`payment_id`/`release_id`, com datas distintas (`order_date` × `release_date`). Nunca somar as duas visões.

### 8.2 DRE reconciliada

```text
gross_revenue
  - returns_amount
  - seller_discount_amount        (cupom/oferta custeados pelo vendedor)
  = effective_net_revenue
  - cogs_amount                   (ERP, vigente na data do pedido)
  - packaging_amount
  - platform_fee_amount           (comissão + taxa fixa por faixa)
  - shipping_amount               (custo efetivo, não cotação)
  - tax_amount                    (alíquota vigente do ERP)
  = contribution_before_ads
  - ads_spend                     (gasto efetivo do próprio anúncio)
  = contribution_after_ads
```

`meli_cofunding_amount` é informativo: reduz o preço ao comprador, não a margem do vendedor.

### 8.3 Vendas diretas, indiretas e halo

```text
attributed_revenue_total = attributed_revenue_direct + attributed_revenue_indirect
```

- Direta: comprou o mesmo anúncio clicado.
- Indireta/halo: clicou no anúncio A e comprou o anúncio B da loja — existe **somente se a fonte reportar**.
- Nunca inferir halo por coincidência de SKU ou período.
- Reconciliação: se a fonte fornece total e componentes, `direct + indirect` precisa fechar com o total; divergência vira aviso, não rateio.

### 8.4 Ads por grão nativo

- Fatos separados por `campaign`, `ad_group`, `ad`, `aggregate_profile`; leitura opcional por `user_product` sem somar níveis.
- Campanha com vários anúncios: cada anúncio mantém seus próprios cliques/gasto/receita.
- Gasto sem anúncio identificado fica em `campaign_unallocated`, visível na reconciliação.
- Métricas diárias normalizadas quando a fonte as fornece: `ctr`, `cpc`, `cpa`, `cvr`, `roi_percent_platform` (`(receita - custo)/custo*100`, definição da plataforma), `impressions_per_click` e perdas `lisb`/`lisar`. Quando ausentes, derivar dos componentes; nunca inventar.
- `block_reason` (sem estoque, Buy Box, reputação, etc.) é preservado quando reportado; ausência não é inferida.
- Roll-up usa o fato do nível pai **ou** dos filhos com cobertura completa, sem overlap, mesma moeda/período/atribuição.
- Janelas: Product Ads 14 dias/ROAS; Display 14 dias com clique > visualização; Brand somente clique desde 26/10/2026 (validar na documentação atual).
- Halo e rollover de orçamento não são presumidos.

---

## 9. Eventos e progresso (SSE)

```text
import.started → import.parsed → import.validated → import.quarantined
→ import.bronze_written → import.silver_rebuilt → import.gold_rebuilt → import.completed
```

Cada evento inclui `batch_id`, contagens e duração. `GET /api/v1/events/stream` emite `event:` com `id` e `data` JSON. Nenhum payload traz dado pessoal de comprador nem token.

---

## 10. Critérios de aceite

1. XLSX com 6 linhas de título, cabeçalho deslocado, células mescladas e linha "Total" é lido corretamente; o total é usado apenas como controle.
2. Relatório com datas nas colunas é convertido para formato longo e reconstrói a série.
3. `R$ 1.250,90`, `14,5%` e `31/12/2026` normalizam sem `float`.
4. Linha sem CMV vai para quarentena com motivo; índice de confiabilidade aparece no dashboard.
5. Cupom vazio vira `0.00`; `cogs` vazio **não** vira zero.
6. Mesmo pedido em API e Excel não duplica receita.
7. Halo ausente permanece ausente; `direct + indirect = total` quando ambos existem.
8. Modo sem vínculo: nenhuma requisição externa é feita (teste com rede bloqueada/monkeypatch).
9. Rollback de lote recalcula marts e preserva o arquivo original byte a byte.

```powershell
python -m pytest -q
python scripts/validate_metric_catalog.py
python scripts/validate_analysis_catalog.py
```

> Os comandos acima são a verificação disponível hoje. Testes específicos de
> readiness, quarentena e reconciliação descritos neste documento são alvo e
> podem não existir como arquivos separados no repositório.
