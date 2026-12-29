# Contrato do dataset `ml_campaign_placement` (Campanhas por espaço de publicidade / Mercado Ads)

> No app local, período, sobreposição entre arquivos e total da conta seguem [`ads_periods.md`](ads_periods.md).

Relatório **Campanhas por espaços de publicidade** (`report-placement_report_campaign-*.xlsx`). Leitor:
`backend/app/imports/ml_campaign_report.py` (`ml_campanhas_por_espaco/v3`).

**Grão:** campanha × semana × página × espaço (`campaign_week_placement`). As datas vêm como `24-ago-2026`. A aba
"Ajuda" diz que dias o relatório cobre de fato; a semana que passa desse intervalo fica `partial_week`.

**Chave natural:** `<campanha>|<início>|<fim>|<página>|<espaço>`. Entre arquivos, vale o lote publicado por último, e a
versão anterior é apagada na publicação (ADR 0019).

**Mesma chave duas vezes no mesmo arquivo.** O Mercado Livre às vezes lista a mesma combinação em duas linhas
seguidas: uma com atividade e outra zerada, sem coluna que diferencie as duas. No arquivo real foram 10 combinações,
com R$ 706,91 de investimento.
- As linhas são **somadas** nas medidas aditivas: impressões, cliques, vendas por publicidade, investimento e receita.
- A linha que fica guarda `merged_rows` com as linhas do arquivo.
- A prévia avisa e traz `rows_merged`. `rows_read` conta todas as linhas.

Antes da v3, a leitura ficava com a última linha (a zerada), e as telas mostravam R$ 14.154,52 em vez dos R$ 14.861,43
do arquivo.

## Campos

| Coluna no arquivo | Campo | Tipo | Observação |
|---|---|---|---|
| Nome | `campaign_name` | texto | Obrigatório; nunca chave de junção com anúncio |
| Status | `campaign_status` | texto | Do momento da exportação; vale para a campanha inteira |
| Orçamento | `daily_budget` | decimal (R$/dia) | Idem |
| ROAS Objetivo | `roas_target` | decimal | Idem |
| Página do espaço de publicidade | `page` | texto | Como vem no arquivo (Busca, Página de produto; às vezes em espanhol, "Fuera de Mercadolibre") |
| Espaço de publicidade | `placement` | texto | Como vem no arquivo (Primeiros resultados, Carrossel, Off-site) |
| Desde / Até | `week_from` / `week_to` | data | Ilegível ou fim antes do início vai para a quarentena (`periodo_ilegivel`) |
| Impressões, Cliques, Vendas por publicidade, Investimento, Receita | `impressions`, `clicks`, `orders`, `spend`, `revenue` | decimal | Sem cliques ou investimento vai para a quarentena (`metricas_ausentes`) |

CPC, CTR, CVR e ACOS do arquivo não são guardados: são recalculados de somas (`gasto ÷ cliques` etc.).

## Reconciliação

A soma de `spend` lida tem de ser igual à soma da coluna Investimento do arquivo, linhas da quarentena à parte.

O motivo de cada linha em quarentena (`periodo_ilegivel`, `metricas_ausentes`) volta na prévia em `quarantine_reasons`
(`[{message, rows}]`), que a tela de importação mostra (`tests/test_quarantine_reasons.py`).
