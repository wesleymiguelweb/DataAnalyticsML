# Contrato: Indicadores por semana

> No app local, período, sobreposição entre arquivos e total da conta seguem [`ads_periods.md`](ads_periods.md).

Tela "Como estou › Indicadores semanais". Rota `GET /api/v1/management/weekly-indicators?weeks=N` (2 a 26, padrão 8).
Código: `backend/app/analytics/weekly_indicators.py` (cálculo puro), `weekly_indicators_service.py` (leitura dos dados publicados).

## Entrada

* Relatório semanal de campanha (`ml_campaign_week`): uma linha por campanha e semana. Só semanas completas (segunda a domingo); período curto fica fora das contas e é listado à parte quando é do intervalo mostrado ou mais novo.
* Campanhas por espaço (`ml_campaign_placement`): completa o relatório de campanha com as campanhas encerradas que ele omite (caso real: "11.11", R$ 177,40 em 02–08/11) e com as semanas inteiras que ele não tem (`backend/app/analytics/ads_weeks.py`). O nome da campanha é normalizado (acento, caixa, espaços). Na mesma campanha × semana vale o relatório de campanha; os dois nunca se somam. Semana parcial do relatório por espaço fica fora. A resposta traz `filled_from_placement[]` (`week_from`, `whole_week`, `campaigns[]`), e a tela diz o que veio de lá.
* Faturamento bruto da loja por semana (`vendas › faturamento_bruto` por semana). Só entra a semana com os 7 dias dentro do intervalo de vendas importado e anteriores ao dia em curso (mesma regra de dia completo da Projeção).

## Indicadores

| id | Cálculo | Melhor |
|---|---|---|
| `gross_sales` | faturamento bruto da loja na semana | subir |
| `spend` | soma do gasto das campanhas | sem juízo |
| `attributed_revenue` | soma da receita atribuída a Ads | subir |
| `tacos` | gasto ÷ faturamento bruto da loja × 100 | descer |
| `roas` | receita atribuída ÷ gasto | subir |
| `acos` | gasto ÷ receita atribuída × 100 | descer |
| `orders` | soma dos pedidos atribuídos | subir |
| `impressions`, `clicks` | somas | sem juízo |
| `ctr` | cliques ÷ impressões × 100 | subir |
| `cpc` | gasto ÷ cliques | descer |
| `cvr` | pedidos atribuídos ÷ cliques × 100 | subir |

No app local, `gross_sales` é o faturamento líquido de canceladas e devolvidas e `tacos` usa essa mesma base, igual às outras
telas. Semana que passa da última venda importada fica sem faturamento e o TACOS usa só os dias em comum.

## Regras

* Somas entre campanhas; razões saem da razão das somas, nunca da média das taxas de cada campanha.
* Valor ausente em qualquer campanha da semana, denominador zero ou faturamento da loja ausente: `null` ("indisponível"). Soma zero de valores presentes é zero.
* Variação contra a semana anterior: percentual para valores e ROAS, pontos percentuais para percentuais. Sem semana anterior, indisponível ou base zero: sem variação.
* A cor da variação segue a direção que é melhor; gasto, impressões e cliques ficam neutros.
* Receita atribuída é bruta, atribuída pelo Mercado Livre; não é lucro nem prova de causa.

## Testes

`tests/test_weekly_indicators.py`, `tests/test_weekly_indicators_api.py`, `src/features/management/WeeklyIndicatorsView.test.tsx`.

## Tela antiga

A tela "Tendências" anterior lia só os fatos de Ads mensais e mostrava "Indisponível" e "0" nas semanas sem fato semanal. Continua acessível em Dados › "Tendências e previsão (antigo)" (`/ferramentas/tendencias-antigo`); o endereço `/ferramentas/tendencias` abre a tela nova.
