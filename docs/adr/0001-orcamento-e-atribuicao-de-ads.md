# ADR 0001 — Orçamento de Ads, rollover e janela de atribuição

- **Status:** Aceito; ledger de orçamento e fatos diários enviados à API persistem em SQLite local. A integração OAuth/ingestão automática e os marts analíticos continuam pendentes.
- **Data:** 2026-11-24
- **Contexto:** rotas `/api/v1/advertising/*`, catálogo semântico e fatos de Ads

## Contexto

O Mercado Ads Knowledge Hub descreve o orçamento de campanhas e a mensuração de
resultados em páginas diferentes. Duas regras precisam ser registradas antes de
qualquer cálculo financeiro:

1. **Rollover de orçamento.** As boas práticas do hub afirmam que o orçamento
   diário "não é cumulativo e não é transferido para o dia seguinte". A FAQ do
   mesmo hub descreve um mecanismo de **Budget Rollover**. As duas afirmações
   não são equivalentes e não há, nas páginas consultadas, uma regra única,
   versionada e aplicável a todos os produtos de Ads.
2. **Atribuição.** Product Ads usa janela de 14 dias e cobrança por clique;
   Display Ads usa 14 dias com click-through e view-through; Brand Ads passou a
   atribuir somente por clique em 26/10/2026. O hub também descreve prioridade
   do clique sobre a visualização e vendas diretas, indiretas e halo.

O sistema não pode inventar a regra de rollover nem converter janelas de
atribuição silenciosamente. Qualquer agregação precisa ser reproduzível.

## Decisão

### 1. Rollover não é garantido nem presumido

- O consumo de verba é controlado por envelope → plano → campanha → anúncio,
  com vigência explícita (`period_start`/`period_end`).
- Verba não consumida **não** é transferida automaticamente para o período
  seguinte. O saldo remanescente aparece no resumo e pode ser liberado ou
  realocado por uma operação explícita, com lançamento no ledger.
- `AdCampaign.budget_rollover_observed` é `None` por padrão e só pode ser
  preenchido quando uma fonte/evidência concreta confirmar o comportamento
  naquela campanha e período. Não é usado como premissa de cálculo.
- Se o rollover for confirmado, ele entra como ajuste explícito de verba
  (`entry_type=adjustment`) com referência à evidência, nunca como saldo
  implícito.

### 2. Atribuição é declarada pela fonte, nunca inferida

- Cada fato de Ads carrega `attribution_window_days`, `attribution_rule`,
  `halo_attributed_revenue` e `source_metric_version`.
- Consultas que misturam janelas, regras de atribuição ou moedas distintas são
  rejeitadas (`409`), em vez de agregar valores incompatíveis.
- `direct_attributed_revenue + indirect_attributed_revenue` deve ser igual ao
  total reportado quando os três valores existem. Divergência é erro de
  consistência, não ajuste automático.
- Halo é sempre separado do total atribuído. Quando a fonte não reporta halo, o
  valor permanece `None`/`unavailable`; o sistema não o deriva por resíduo.
- Participações de impressões (ganhas, perdidas por orçamento, perdidas por
  ranking) são percentuais de um período nativo, somam 100 p.p. nesse período e
  **não** são somadas entre dias.
- Fatos diários registrados por `POST /api/v1/advertising/metrics` são append-only
  em SQLite local. A chave única inclui workspace, perfil, origem, grão,
  entidade, data e regra/janela declaradas; uma repetição é rejeitada, não
  sobrescrita. Consultas aplicam filtros de workspace no banco.

### 3. Gasto efetivo tem escopo explícito e não é rateado

- `AdSpendRecord.scope` distingue `ad` (granular por anúncio) de
  `campaign_unallocated` (gasto de campanha que a fonte não detalha).
- O total da campanha soma cada registro uma única vez. Não existe rateio
  automático de gasto de campanha para anúncios.
- Quando a fonte só oferece métricas no nível de campanha, o nível de anúncio
  permanece indisponível; a diferença aparece em `unallocated_campaign_spend` na
  reconciliação.

## Consequências

- Resumos financeiros mostram resíduo não subalocado e resíduo de gasto não
  detalhado, em vez de escondê-los.
- Consultas por anúncio podem retornar `unavailable` mesmo com campanha
  completa; isso é o comportamento correto, não uma falha.
- O rollover fica registrado como decisão pendente de evidência por campanha e
  não como regra global.
- Envelopes, planos, alocações e ledger persistem pelo `PersistentBudgetService` em
  SQLite local. Fatos diários do `AdsMetricsService` também sobrevivem a
  reinícios, com unicidade e filtros de escopo no banco. Esses fatos ainda não
  integram o pipeline Silver/Gold nem alimentam a rentabilidade reconciliada de
  SKU/campanha; a API não busca métricas automaticamente no Mercado Livre.
- PostgreSQL/Alembic no perfil hospedado e revisão do isolamento de todos os
  módulos permanecem pendentes.

## Alternativas consideradas

1. **Assumir rollover sempre.** Rejeitado: contradiz as boas práticas do próprio
   hub e produziria saldo disponível inexistente.
2. **Assumir que não há rollover em nenhum caso.** Rejeitado como regra
   universal: a FAQ documenta o mecanismo. A decisão é não presumir; confirmar
   por campanha.
3. **Ratear gasto de campanha entre anúncios por clique/impressão.** Rejeitado:
   viola a regra de não inventar rateio e distorce margem por SKU.
4. **Somar participações de impressões entre dias.** Rejeitado: percentual não é
   aditivo; a média simples também não representa a participação do período.

## Referências

- `https://knowledgehub.academy.mercadoads.com/pt/product-ads`
- `https://knowledgehub.academy.mercadoads.com/pt/display-ads`
- `https://knowledgehub.academy.mercadoads.com/pt/brand-ads`
- `https://knowledgehub.academy.mercadoads.com/pt/conversion-path`
- `metrics/metric_catalog.yml` (métricas `ads_attributed_revenue_direct`,
  `ads_attributed_revenue_indirect`, `ads_halo_attributed_revenue`,
  `ads_attribution_window_days`, `ads_impressions_*_share`)
- `backend/app/analytics/attribution.py`
- `backend/app/budget/service.py`
