# Contrato do dataset `order_items` (Relatório de Vendas do Mercado Livre)

**Grão:** uma linha por item de pedido (order_item). Um pedido pode ter vários itens.

**Chave primária sugerida:** `order_item_id` quando presente; senão `(order_id, sku, linha)` (o validador não deduplica por aproximação).

## Campos canônicos

| Campo canônico | Obrigatório | Tipo | Fonte/aliases |
|---|---|---|---|
| `order_id` | sim | string | `order_id`, `pedido`, `id_pedido`, ... |
| `order_date` | sim | date | `data_pedido`, `data_da_venda`, ... |
| `quantity` | sim | decimal | `quantidade`, `qtd`, ... |
| `unit_price` *ou* `total_amount` | sim (um dos dois) | decimal | `preco_unitario`, `total`, `valor_total`, ... |
| `sku` | não | string | `sku`, `seller_sku`, ... |
| `order_item_id` | não | string | `order_item_id`, `id_item_pedido`, ... |
| `listing_id` | não | string | `listing_id`, `mlb`, `listing`, ... (ID MLB da publicação) |
| `order_status` | não | string | `status`, `situacao`, ... (preservado, não filtra) |
| `currency_code` | não | string (ISO 3) | `currency`, `moeda`, ... |
| `sale_fee` | não | decimal | `tarifa`, `tarifa_venda`, ... (componente financeiro opcional) |
| `shipping_cost` | não | decimal | `frete`, `custo_frete`, ... (frete do vendedor) |
| `tax_amount` | não | decimal | `imposto`, `impostos`, ... (imposto do canal — informativo) |
| `discount_amount` | não | decimal | `desconto`, `descontos`, ... |
| `refund_amount` | não | decimal | `reembolso`, `devolucao`, ... |
| `cogs` | não | decimal | `cogs`, `custo_unitario`, ... (custo unitário da origem) |

## Regras de negócio

1. **Status preservado.** Cancelado/devolvido/reembolsado não é receita líquida; as linhas não são excluídas. A DRE desconta essas linhas de receita e expõe `excluded_cancelled_revenue` / `excluded_returned_revenue`.
2. **Componentes financeiros opcionais.** Tarifa, frete, imposto, desconto, reembolso e CMV são independentes. Se uma coluna não for mapeada, o componente fica `unavailable` (nunca zero). Se mapeada mas com linhas em branco, fica `incomplete`.
3. **Desconto.** Se `discount_amount` não for mapeado, `line_amount` é tratado como valor final (já líquido de desconto). Se for mapeado, `net_revenue = line_amount - discount_amount` somente quando todas as linhas conhecidas tiverem valor.
4. **Imposto.** O imposto do canal é informativo. A visão da empresa substitui pelo imposto efetivo (ver `company_dre`).
5. **CMV.** Pode vir da origem (custo unitário) ou de entradas manuais aprovadas (`sku_unit_cost`), aplicando a vigência (último `valid_from` anterior ou igual à data do pedido). Histórico de custo não é sobrescrito.
6. **DRE por pedido e por SKU.** A receita líquida e a contribuição antes de Ads são calculadas somente quando todos os componentes reconhecidos estiverem completos. `contribution_after_ads` permanece indisponível neste recorte até haver atribuição Ads↔pedido explícita.
7. **Moeda.** Uma DRE só é calculada quando todas as linhas compartilham a mesma moeda; caso contrário a resposta é `409` com `mixed_currency`.
8. **Reconciliação.** A soma da receita líquida dos pedidos e a soma por SKU devem reconciliar com o total, descontando linhas sem SKU (expostas em `unassigned`).

## Saída principal

`GET /api/v1/analytics/order-dre` retorna `{ status, currency_code, period, metrics, orders, skus, unassigned, unavailable_components, warnings, ... }`.

## Limitações declaradas

- Planilhas não fornecem concorrência, Buy Box, visitas em tempo real nem leilão.
- `contribution_after_ads` por pedido não é atribuído automaticamente (atribuição explícita por anúncio/listing é necessária).
- Faturamento importado não equivale a liquidação financeira.
