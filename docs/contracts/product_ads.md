# Contrato do dataset `product_ads` (Product Ads / Mercado Livre)

**Grão:** uma linha por dia de anúncio (`ad_daily`). Quando a origem traz
agrupamento por campanha ou grupo, o grão declarado é `campaign_daily` ou
`ad_group_daily`. Linhas de total/controle são de reconciliação e **nunca**
entram como fato diário.

**Chave natural:** `(data, campaign_id, ad_group_id, ad_id)` quando os IDs
existem; senão `(data, source_row)`. IDs ausentes não são inferidos por título.

## Campos canônicos

| Campo | Obrigatório | Tipo | Observação |
|---|---|---|---|
| `date` | sim | date | Data do fato; aceita os formatos da origem |
| `clicks` | sim | inteiro ≥ 0 | — |
| `impressions` | sim | inteiro ≥ 0 | — |
| `spend` | sim | decimal ≥ 0 | Gasto efetivo; não é alocação de verba |
| `attributed_revenue` | sim | decimal ≥ 0 | Receita pela regra/janela da origem |
| `attributed_orders` | sim | inteiro ≥ 0 | Contagem da fonte; pode significar vendas ou unidades conforme o relatório |
| `campaign_id` | não | string | — |
| `campaign_name` | não | string | Nome original preservado no payload Silver |
| `ad_group_id` | não | string | — |
| `ad_group_name` | não | string | Nome original preservado no payload Silver |
| `ad_id` | não | string | Equivale ao MLB/publicação quando a origem informa |
| `listing_title` | não | string | Título do anúncio preservado no payload Silver |
| `direct_attributed_revenue` / `direct_attributed_orders` | não | decimal / inteiro | Quando presentes, somam ao total |
| `indirect_attributed_revenue` / `indirect_attributed_orders` | não | decimal / inteiro | Quando presentes, somam ao total |
| `currency_code` | não | string ISO 3 | Quando ausente nos fatos importados, a moeda vem do lote |

Aliases PT-BR/EN estão em `backend/app/pipeline/mapping.py` (`CANONICAL_ALIASES`).
Nomes de campanha, grupo e anúncio são preservados **sem tradução** para a
árvore de campanhas.

## Regras de negócio

1. **Reconciliação:** se houver linha de controle, `SUM(diárias)` de cliques,
   impressões, gasto, receita atribuída e contagem atribuída deve coincidir com
   o total do relatório. Divergência bloqueia a publicação.
2. **Diretas + indiretas:** quando ambos os pares são informados, a soma deve
   coincidir com o total (tolerância de `0,05` para receita; exata para contagens).
3. **Grão único por consulta:** campanha, grupo e anúncio não são somados juntos.
   `conversion_funnel._select_non_overlapping_ads_facts` escolhe um grão nativo
   para evitar fan-out; o grão usado é devolvido em `ads_metric_grain`.
4. **Contagens vs. pedidos:** `attributed_orders` segue a definição da origem e
   **não** é reconciliado com pedidos distintos de `order_items` sem chave e grão
   compatíveis. O funil declara essa reconciliação como indisponível.
5. **Atribuição:** janela e regra são declaradas nos fatos nativos de Ads.
   Conflito de janela/moeda em uma consulta é rejeitado (`409`).
6. **Contribuição pós-Ads:** exige `listing_id` (MLB) presente no anúncio e no
   item de pedido. Sem isso, o estado é `indeterminado` e nenhuma realocação de
   verba é sugerida.
7. **Dependência de Ads:** `receita atribuída ÷ receita reconhecida do mesmo
   listing`. Janelas diferentes podem divergir; o aviso aparece em `warnings`.
8. **Verba:** orçamento da plataforma, envelope interno e gasto efetivo são
   conceitos distintos. Somente o gasto efetivo entra nas métricas.

## Saídas principais

- `GET /api/v1/analytics/conversion-funnel` — funil pago e períodos observados.
- `GET /api/v1/analytics/campaign-tree` — hierarquia e recomendações.
- `GET /api/v1/analytics/ad-profitability` — ACOS, ROAS, break-even e contribuição.
- `GET /api/v1/analytics/cockpit` — visão combinada com KPIs, série e saúde.

## Limitações declaradas

- Planilhas não fornecem visitas, sessões, concorrência, Buy Box ou leilão.
- Não há incrementality causal: receita atribuída é métrica de atribuição.
- Gasto sem mapeamento explícito ao SKU permanece não alocado e visível.
- Nenhuma importação altera campanhas, lances ou orçamentos externos.
