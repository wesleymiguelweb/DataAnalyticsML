# Referência de produto salva (Dash Analytics)

## Origem e status

- **9 imagens anexadas pelo usuário** foram copiadas sem alteração para `docs/references/product-images/`.
- Nomes normalizados: `image-01.png` … `image-09.png`.
- **O modelo que edita o projeto não suporta leitura de imagens.** Este índice não afirma que o conteúdo visual foi extraído, OCR, transcrito ou validado.
- As capacidades abaixo vêm do **texto enviado pelo usuário**, não de leitura dos pixels.
- Nenhuma imagem é usada como fonte financeira. Imagens são **material de referência/UI**, não dado confiável.
- Integridade verificada byte a byte: hashes em `product-images/SHA256SUMS.txt`.
- Ao revisar com humano, transcrever o que for relevante para `docs/references/` como `.md` e linkar.

## Imagens salvas

| # | Arquivo | Observação |
|---|---|---|
| 1 | [image-01.png](./product-images/image-01.png) | anexo 131d7b7b-a5d3-4622-8450-b4fe38936e23 |
| 2 | [image-02.png](./product-images/image-02.png) | anexo 0b2b0a9b-52f4-4206-a5e9-7f4428b493f7 |
| 3 | [image-03.png](./product-images/image-03.png) | anexo a29f7d48-d633-4250-82d9-743cc41ec85a |
| 4 | [image-04.png](./product-images/image-04.png) | anexo 3cdcb98a-3d8f-4190-bea6-52500288c600 |
| 5 | [image-05.png](./product-images/image-05.png) | anexo 811d6615-30b6-4fe2-accc-6e75d8beb038 |
| 6 | [image-06.png](./product-images/image-06.png) | anexo 6f6abaae-9ed5-4702-ad91-4671e1f822b0 |
| 7 | [image-07.png](./product-images/image-07.png) | anexo 93f8f011-64a2-4d7e-bef2-2f04d846fb9a |
| 8 | [image-08.png](./product-images/image-08.png) | anexo 2c745d08-11c1-4660-b266-107439a86b74 |
| 9 | [image-09.png](./product-images/image-09.png) | anexo a9e43604-3d86-449a-b2d2-8670c0d32fde |

## Capacidades pedidas pelo usuário (orientação)

1. **Dashboard completo com pedidos** — pedidos/SKU, DRE, status, custos, Ads, funil, rentabilidade; `order_items`, `OrderDre`, `FinancialOverview`, `Cockpit`.
2. **Visitas e vendas** — visitas, cliques, vendas, CVR, CTR, funil; `MarketplaceFunnel`, `ConversionFunnel`, `impressions`, `clicks`, `attributed_orders`; **visitas só com origem verificada; não inferir vendas**.
3. **Produtos, estoque e fornecedores** — SKU, produto, `inventory_quantity`, `inventory_coverage_days`, `seller_shipping`, `supplier`; **fornecedor externo não é inventado**; `unavailable` sem dado.
4. **Calculadoras** — preço, margem, lucro, `COGS`, tarifa, frete, imposto, Ads, promoção, ponto de equilíbrio; `Decimal`, `unavailable`, `estimated` só quando explícito.
5. **Publicidade com lucro por campanha** — `contribution_before_ads`, `contribution_after_ads`, `ads_spend`, `ACOS`, `TACOS`, `ROAS`, `break_even`; `metric_grain` campanha/anúncio; **gasto de campanha não é copiado para anúncio**; `ad_cost_allocation` é `estimated`, não `verified`.
6. **DRE e relatórios financeiros** — `OrderDre`, `PeriodDre`, `CompanyDre`, `CashFlow`, `payment_release_date`, `payment_net_amount`, `settlement`; `caixa realizado` só com origem; `unavailable` sem conciliar.
7. **Pesquisa de EAN em lote** — busca por `EAN`/`GTIN`, `sku`, `listing_id`; **não usar título como vínculo**; `sku_listing_relationship`; lote preserva linha de origem; pendente confirmação humana se ambíguo. **Não presumir que esta rota existe se não estiver implementada.**

## Regra permanente para desenvolvimento

Ver `docs/references/PRODUCT_DATA_GUIDELINES.md`.
