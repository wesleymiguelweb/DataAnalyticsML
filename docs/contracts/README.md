# Contratos de datasets

Esta pasta registra, por dataset, grão, chave, aliases, nulos e reconciliação. O agente (OpenCode) deve ler o contrato correspondente antes de implementar parsers ou cálculos.

- `order_items.md` — Relatório de Vendas do Mercado Livre (itens de pedido) e DRE por pedido/SKU.
- `product_ads.md` — Relatório de Product Ads e hierarquia campanha → grupo → anúncio.
- `ml_traffic.md` — Métricas do desempenho dos seus produtos (visitas, intenção e vendas brutas da conta, por dia ou mês).
- `ml_listing_prices.md` — Planilha de preços dos anúncios (Modificar em massa › Preços): retrato por data de captura, preço em outros canais.
- `routine.md` — Rotina de análise por janela (diário, semanal, 30/60/90 dias): cobertura por fonte, leituras e o que exportar.
