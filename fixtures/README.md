# Fixture de referência — Product Ads

Arquivo: `product_ads_report_reference.csv`

Origem: relatório PDF de Product Ads fornecido na conversa, com dados agregados de 30/03/2026 a 05/04/2026.

## Como usar no pipeline

- Delimitador CSV: ponto e vírgula (`;`).
- Codificação: UTF-8 com BOM.
- Formatação numérica: padrão brasileiro, com vírgula decimal e ponto para milhar quando aplicável.
- As sete linhas `daily` devem virar fatos diários.
- A linha `control_total` é somente uma reconciliação do período. Não deve ser inserida como oitavo dia nem somada às linhas diárias.
- `campaign_id`, `ad_group_id` e `ad_id` estão vazios intencionalmente: o relatório de origem não possui esses identificadores e, portanto, não permite ratear os resultados por campanha ou anúncio.
- `CVR`, `CPA` e `ticket_medio` são mantidos como métricas de origem. O motor deve recalcular variantes canônicas e sinalizar que, nesta fonte, quantidades vendidas não equivalem necessariamente a pedidos únicos.

## Totais esperados para validação

- Cliques: 380
- Impressões: 216271
- Custo: R$ 67,25
- Vendas diretas: 23 unidades / R$ 633,74
- Vendas indiretas: 9 unidades / R$ 300,27
- Vendas totais atribuídas: 32 unidades / R$ 934,01
- CTR recalculado: 0,1757%
- CPC recalculado: R$ 0,17697
- ACOS recalculado: 7,2001%
- ROAS recalculado: 13,8886x
- ROI bruto de mídia recalculado: 1.288,86%

A fixture reproduz a estrutura e os valores do relatório para testes de parsing, normalização, reconciliação e semântica. Ela não fornece dados de campanha/anúncio e não deve ser usada para simular resultados individuais nesses níveis.
