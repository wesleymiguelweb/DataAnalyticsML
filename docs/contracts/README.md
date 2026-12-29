# Contratos de datasets e análises

Esta pasta registra, por dataset e por análise, grão, chave, aliases, nulos, regras e reconciliação. O agente (OpenCode) deve ler o contrato correspondente antes de implementar parsers ou cálculos.

## Datasets (planilhas importadas)

- `order_items.md` — Relatório de Vendas do Mercado Livre (itens de pedido) e DRE por pedido/SKU.
- `ml_sales.md` — Vendas BR / Ventas BR como sai do Seller Center (PT e ES, XLSX e CSV): colunas, situação, pacotes e reconciliação com o Total.
- `product_ads.md` — Relatório de Product Ads (anúncios patrocinados por anúncio) e hierarquia campanha → grupo → anúncio.
- `ml_campaign_summary.md` — Relatório de campanha (Mercado Ads › Campanhas): participação de impressões, perdida por orçamento × por classificação.
- `ml_campaign_placement.md` — Campanhas por espaço de publicidade (Mercado Ads): campanha × semana × espaço, linhas repetidas somadas.
- `ml_ads_sales.md` — Vendas por publicidade (Mercado Ads): campanha × anúncio patrocinado × anúncio vendido, período fechado que se substitui por versão.
- `ml_traffic.md` — Métricas do desempenho dos seus produtos (visitas, intenção e vendas brutas da conta, por dia ou mês).
- `ml_listing_performance.md` — Desempenho das publicações (visitas e vendas por anúncio, num período).
- `ml_business_evolution.md` — Evolução do negócio (compradores novos × recorrentes, visitas e vendas por mês).
- `ml_sale_problems.md` — Vendas com problemas (Reputação): motivos, reputação, taxa completa e valor parcial.
- `ml_listing_prices.md` — Planilha de preços dos anúncios (Modificar em massa › Preços): retrato por data de captura, preço em outros canais.

## Análises e telas

- `ads_periods.md` — Períodos de Ads no app local: recorte que fica guardado, total da conta em fonte única e TACOS nos dias em comum.
- `ads_adjustments.md` — Plano de ajustes: uma mudança por campanha (meta ou orçamento), registro e medição de antes e depois.
- `ads_funnel.md` — Funil de Ads por campanha (custo por pedido, contra o resto da conta), variação do ROAS da conta e o que mudou junto.
- `ads_forecast.md` — ROAS provável de cada campanha no próximo ciclo, com o erro medido.
- `stock_risk.md` — Estoque importado ou informado à mão, dias até acabar e anúncio que parou de vender.
- `action_queue.md` — Fila única de ações pelo custo de esperar 14 dias, medição do que foi feito e regras da pessoa.
- `account_trend.md` — Evolução da conta: decomposição da variação, comparação de meses e mídia por comprador novo.
- `ads_readiness.md` — Prontos para Ads: checklist por anúncio, grupos e quanto do gasto está em cada um.
- `ads_intelligence.md` — Anúncios de Ads: achados, evidência por anúncio (binomial com correção de múltiplos testes), regra de parada, decomposição do ROAS, perfis e termos dos títulos.
- `cost_impact.md` — Custos informados à mão: de onde sai cada custo e quais indicadores mudam com ele.
- `sales_origin.md` — Origem das vendas: orgânica × publicidade, direta × indireta e o ACOS depois dos cancelamentos.
- `net_result.md` — Resultado líquido: da venda ao lucro em qualquer corte da planilha e o que falta informar.
- `data_quality.md` — Qualidade dos dados: colunas, cobertura, quarentena e cruzamento entre as bases.
- `campaign_diagnosis.md` — Diagnóstico de campanhas: retorno contra o ROAS objetivo e a causa da perda de impressões.
- `brand_allocation.md` — Verba por marca, anúncio por anúncio: papel, valor proposto e teste às cegas dos sinais.
- `ads_exports.md` — Relatórios de publicidade para baixar: janelas de até 90 dias e prazo.
- `brand_plan.md` — Plano de verba por marca: verba mensal distribuída nas campanhas próprias (prova por histórico semanal, capacidade por impressões perdidas), planos salvos versionados e diário de ações.
- `minimum_roas.md` — ROAS mínimo por anúncio: preço e custos digitados viram contribuição pré-Ads e ROAS mínimo da venda atribuída, comparado ao ROAS real do relatório (card no detalhe do anúncio).
- `yoy.md` — Comparativo Anual: base de vendas do ano anterior, recorte igual nos dois anos e quedas por conta, mês, canal, marca e produto.
- `projection.md` — Projeção e meta do mês.
- `weekly_indicators.md` — Indicadores por semana.
- `routine.md` — Rotina de análise por janela (diário, semanal, 30/60/90 dias): cobertura por fonte, leituras e o que exportar.
- `lab.md` — Laboratório SQL somente leitura, perfil dos dados (EDA), modelo dimensional e consultas prontas.

## Transversais

- `base_profile.md` — Raio-X de cada base anexada (o `info()`/`describe()` sobre as linhas já tratadas): colunas lidas e não usadas, preenchimento, estatísticas exatas e checagens. Vai na prévia e no manifesto do lote.
- `glossary.md` — Glossário: nome curto e explicação de cada fonte, dimensão e medida mostrada na tela; regras e dívida de nomes antigos.
- Bases tratadas como Tabela do Excel e datas informadas na importação: regras comuns em `docs/adr/0018-bases-tratadas-datas-informadas-e-glossario.md`.
- Dados obsoletos (versão substituída, lote revertido, mesmo arquivo republicado) saem do banco: `docs/adr/0019-nao-guardar-informacao-obsoleta.md`.
- Estatística de anúncios (comparação dentro da campanha, correção de múltiplos testes, o que a tela não afirma): `docs/adr/0020-inteligencia-de-anuncios-de-ads.md`.
- Plano de verba por marca (verba única da regra, prova/capacidade, sobra sem destino, diário manual): `docs/adr/0021-plano-de-verba-por-marca.md`.
