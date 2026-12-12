# Contratos de datasets

Esta pasta registra, por dataset, grão, chave, aliases, nulos e reconciliação. O agente (OpenCode) deve ler o contrato correspondente antes de implementar parsers ou cálculos.

- `order_items.md` — Relatório de Vendas do Mercado Livre (itens de pedido) e DRE por pedido/SKU.
- `product_ads.md` — Relatório de Product Ads e hierarquia campanha → grupo → anúncio.
- `ml_traffic.md` — Métricas do desempenho dos seus produtos (visitas, intenção e vendas brutas da conta, por dia ou mês).
- `ml_campaign_placement.md` — Campanhas por espaço de publicidade (Mercado Ads): campanha × semana × espaço, linhas repetidas somadas.
- `ml_listing_prices.md` — Planilha de preços dos anúncios (Modificar em massa › Preços): retrato por data de captura, preço em outros canais.
- `base_profile.md` — Raio-X de cada base anexada (o `info()`/`describe()` sobre as linhas já tratadas): colunas lidas e não usadas, preenchimento, estatísticas exatas e checagens. Vai na prévia e no manifesto do lote.
- `routine.md` — Rotina de análise por janela (diário, semanal, 30/60/90 dias): cobertura por fonte, leituras e o que exportar.
- `glossary.md` — Glossário: nome curto e explicação de cada fonte, dimensão e medida mostrada na tela; regras e dívida de nomes antigos.
- Bases tratadas como Tabela do Excel e datas informadas na importação: regras comuns em `docs/adr/0018-bases-tratadas-datas-informadas-e-glossario.md`.
- Dados obsoletos (versão substituída, lote revertido, mesmo arquivo republicado) saem do banco: `docs/adr/0019-nao-guardar-informacao-obsoleta.md`.
