# Diagnóstico de campanhas (`GET /api/v1/management/campaign-diagnosis`)

> No app local, período, sobreposição entre arquivos e total da conta seguem [`ads_periods.md`](ads_periods.md).

Tipo de análise: **diagnóstica** (associação e hipótese a testar; não afirma causalidade).
Fonte: relatório de campanha do Mercado Ads, dataset `ml_campaign_week` (ver `ml_campaign_summary.md`).
Código: `backend/app/analytics/campaign_diagnosis.py` (função pura), `campaign_share.py` (classificação por linha).

## Janela

* Só períodos completos (7 dias ou mais): as semanas de segunda a domingo **ou** uma exportação inteira de vários meses
  (o relatório de campanha pode vir de uma vez só, como 11/09 a 10/12). Período curto fica fora das contas e é listado
  em `weeks_excluded_partial`, só se for do intervalo analisado ou mais novo.
* `weeks` (1 a 26, padrão 4): os últimos N períodos completos.
* **A evidência é medida em dias, não em linhas.** `days_used` soma os dias dos períodos usados e cada campanha traz
  `days`. Menos de 14 dias de dados da campanha (`min_days_per_campaign`): veredito `poucos_dados`. Antes, uma
  exportação de 91 dias numa linha só valia "1 semana" e toda campanha caía em `poucos_dados` por engano.

## Medidas por campanha

| Campo | Regra |
|---|---|
| `spend`, `attributed_revenue` | soma das semanas da janela |
| `roas` | receita atribuída ÷ gasto, **das somas** (nunca média de razões). É o mesmo ROAS da planilha: receita total ÷ gasto (conferido em 75 de 75 linhas do relatório real) |
| `acos_percent` | gasto ÷ receita atribuída × 100, das somas |
| `roas_target`, `daily_budget`, `status` | os da última semana da janela (valem para a campanha inteira, como no arquivo) |
| `roas_pct_of_target` | `roas` ÷ `roas_target` × 100; `null` sem objetivo ou sem gasto |
| `roas_vs_target` | `acima` (≥ objetivo), `perto` (≥ 90% do objetivo), `abaixo` (< 90%), `sem_objetivo`, `indisponivel` |
| `share.limit` | causa dominante da perda de impressões pela contagem de semanas: `orcamento`, `classificacao`, `sem_gargalo`, `misto` (empate no topo) ou `indisponivel` |
| `monthly_cap` | teto digitado em Teto por campanha, no mês da última semana completa; o orçamento da conta (`__conta__`) não conta |

A participação de impressões não é somada nem tirada em média: cada campanha-semana é classificada pelos próprios
percentuais (`campaign_share.classify_share`: orçamento ≥ 15, classificação ≥ 50) e só contagem e gasto se somam.

## Veredito (primeira regra que casa)

1. `sem_gasto`: gasto zero na janela.
2. `poucos_dados`: menos de 14 dias de dados da campanha.
3. `sem_venda`: gasto sem receita atribuída.
   No app local há um veredito antes deste: `prejuizo`, quando o ACOS da campanha passa do ACOS de equilíbrio dos produtos
   dela (ver [`cost_impact.md`](cost_impact.md)). Sem custo informado o equilíbrio não existe e o veredito não aparece.
4. `abaixo_do_objetivo`: ROAS abaixo de 90% do objetivo. A ação é **não aumentar a verba**.
5. `candidata_a_verba`: perde por orçamento **e** ROAS ≥ objetivo. Perto do objetivo não basta.
6. `limitada_por_classificacao`: perde por classificação e retorno não está abaixo.
7. `manter`: o resto, inclusive sem participação calculada, sem objetivo e causas mistas.

No app local o veredito só descreve; `action` repete a recomendação do Plano de ajustes ([`roas_goal.md`](roas_goal.md)).

Os limites (15 e 50 pontos, 90% do objetivo, 2 semanas) são regras de leitura do app, não parâmetros do Mercado Livre, e
saem em `method` na resposta.

## O que o diagnóstico não afirma

* O retorno é **ROAS bruto de mídia**: não desconta custo do produto, tarifa, frete nem imposto, então não é lucro.
  Por isso `candidata_a_verba` pede conferir a margem antes.
* "A classificação depende da relevância do anúncio e do ROAS objetivo" é a explicação do Mercado Livre, citada como tal
  na evidência. O relatório não prova que mudar a verba ou o objetivo muda o resultado: a ação é hipótese.
* Participação indisponível (Mercado Livre não calculou) nunca vira 0%.

## Resposta

`status` (`ok` | `sem_dados`), `period`, `weeks_used`, `weeks_excluded_partial`, `totals`, `campaigns[]`, `verdicts[]`
(contagem e % do gasto por veredito), `share` (conta, por contagem e gasto), `cap_month`, `method`, `how_to_read`,
`data_as_of`, `calculated_at`, `source`. Sem relatório publicado: `status = sem_dados` com HTTP 200 e a tela orienta o que
exportar.
