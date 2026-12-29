# Plano de ajustes de campanha (`GET /api/v1/management/ads-adjustments`)

Análise **diagnóstica e prescritiva**: recomenda no máximo uma mudança por campanha, com valor de → para, motivo e data de
reavaliação, e mede o que foi mudado. As recomendações são hipóteses; nada é enviado ao Mercado Livre.
Código: `server/adsTuning.ts` (`buildAdjustmentPlan`, `decide`, `measure`). Tela: Publicidade › Plano de ajustes.

## Entrada

- Relatório de Campanhas por dia ou por semana. Grão: campanha × período do arquivo. Se dois arquivos cobrem o mesmo dia da
  mesma campanha, vale a linha de menor período. Linha que cruza a borda do ciclo não é repartida.
- Dois ciclos de 14 dias terminados no último dia do relatório (ou no fim do período escolhido). Menos de 12 dias cobertos em
  qualquer um: `unavailable`, com motivo.
- `daily_budget` e `roas_target` são os do **dia da exportação**. O valor vigente antes de um ajuste só é conhecido pelo registro.
- Margem: ACOS de equilíbrio por campanha de [`cost_impact.md`](cost_impact.md), já descontadas as vendas canceladas. Sem custo,
  `floor_roas` é nulo e a recomendação que gasta mais traz `required_margin_pct` = 100 ÷ (ROAS esperado × parte não cancelada).

## Medidas

| Campo | Regra |
|---|---|
| `roas`, `acos_percent`, `cpc` | razão entre somas do ciclo |
| `lost_budget_pct`, `lost_rank_pct`, `won_pct` | ponderados pelas impressões disputadas (impressões ÷ parcela obtida); nulos sem parcela |
| `budget_use_pct` | gasto ÷ (orçamento diário × dias) |
| `floor_roas` / `safe_roas` | 100 ÷ equilíbrio / 100 ÷ (equilíbrio − reserva para custos fixos) |
| `goal_gap`, `levers`, `objective_check` | [`roas_goal.md`](roas_goal.md) |
| `how` | passo a passo do ajuste; no aumento de orçamento, a receita a mais é um teto, se o ROAS se mantiver |
| `expected_roas` | meta nova × parte da meta que a campanha entrega hoje (no máximo 1) |
| `extra_spend`, `extra_revenue` | só em aumento de orçamento: gasto e receita a mais em 14 dias, limitados à parcela de impressões perdida por orçamento |
| `why` | ROAS = conversão × valor por pedido ÷ CPC; os logaritmos das partes somam a variação inteira |

## Decisão (primeira regra que casa)

1. Ajuste registrado há menos de 14 dias de dados: `em_observacao`. Pausar ou reativar também reinicia a contagem.
2. `inativa`; ajuste anterior que não valeu: `desfazer`; sem impressão: `parada`; começou há menos de dois ciclos: `nova`.
3. `sem_venda`: nenhum pedido em 28 dias quando a conversão da conta esperaria 3 ou mais (chance de acaso perto de 5%).
4. Menos de 10 pedidos em um dos ciclos: `poucos_dados`. Exceção `destravar`: objetivo receita, na meta, uso abaixo de 50% e
   50% ou mais perdido por classificação nos dois ciclos, com 5 pedidos ou mais: meta −15%, como teste.
5. ROAS abaixo do equilíbrio nos dois ciclos: `prejuizo` (conter) ou `sem_margem` (nem a meta paga a venda: rever preço ou pausar).
   Margem dos produtos zero ou negativa: o equilíbrio não existe e vale `sem_margem`.
   Abaixo do ROAS que o ACOS máximo digitado exige nos dois ciclos: `acima_do_acos` (conter).
6. Abaixo de 90% da meta nos dois ciclos: objetivo margem, `abaixo_margem` (conter). Objetivo receita: `abaixo_sem_folga` (conter) se a
   margem não paga o ROAS atual; senão `abaixo_receita`, reduzir a meta. Com 90% ou mais do limite usado no ciclo atual a meta não
   desce: `ampliar` se o ROAS dos dois ciclos passa em 20% da menor meta com lucro; senão `limite_cheio`, não mexer. Sem custo, o
   motivo diz a partir de que margem o aumento valeria.
7. Abaixo em um ciclo só: `um_ciclo` (observar) ou `recuperou` (manter).
8. Na meta nos dois ciclos e com 90% ou mais do limite usado no atual: `ampliar`, orçamento +25%; `sem_folga` se a margem não paga.
   O uso do ciclo anterior não decide: o relatório só traz o orçamento do dia da exportação.
9. 20% ou mais acima da meta nos dois ciclos, objetivo receita: `acima_da_meta`, reduzir a meta.
10. Senão, `na_meta`: manter e monitorar.

**Reduzir a meta** (6 e 9): passo = metade da distância entre realizado e meta, de 10% a 20%. Nunca abaixo da menor meta com lucro nem do
valor em que o ROAS esperado deixaria de pagar a margem (`no_minimo`), nem de um nível reprovado na medição há menos de 90 dias (`ja_testado`).

**Conter** é sempre pelo orçamento; a meta nunca sobe. Limite novo = menor entre gasto médio e limite atual, −20%, sem descer do que ainda
compra 10 pedidos por ciclo (gasto por pedido × 10 ÷ 14 dias). Se já está nesse mínimo, a recomendação é pausar ou rever preço e custo.

**Alvo pela margem** (`target_path`): equilíbrio = 100 ÷ ACOS de equilíbrio; menor meta com lucro (`lowest`) = maior entre equilíbrio × 1,125 e
`safe_roas`; início de campanha nova (`start`) = de `lowest` até equilíbrio × 1,25. `steps` = passos de 20% entre a meta atual e o menor alvo.
Sem custo, tudo nulo.

`wave`: ajustes de urgência primeiro, depois por gasto; quando a soma passa de 50% do gasto da conta, o resto vai para o ciclo seguinte.
`loose_limits`: limite muito acima do gasto. Sugestão: o maior entre 3× a média, 1,5× o pico e R$ 20.

## Contexto da decisão

- `symptom`: ciclo atual contra o histórico anterior da própria campanha (28 dias ou mais, com pedido). Sem 3 pedidos esperados: `sem_dado`.
  `conversao`: pedidos 20% abaixo do esperado e fora da oscilação da contagem; `clique`: CPC 20% acima; `procura`: taxa de clique 20%
  abaixo; `ticket`: valor por pedido 20% abaixo. Vale a primeira que casa. Não muda a decisão: diz onde procurar a causa.
- `fix_first`: nas recomendações que aumentam alcance, os 3 anúncios de maior gasto do grupo Arrumar de Prontos para Ads.
- `roas_direct`: sempre visível. `checks` avisa quando a leitura mudaria sem as vendas indiretas.
- `dates`: datas comerciais (`server/commercialDates.ts`) com 4 dias ou mais em cada ciclo; `text` só quando diferem entre anterior, atual e próximo.

## Registro e medição

- `POST /api/v1/management/ads-adjustments` (`campaign`, `kind`: `roas`/`orcamento`/`pausar`/`reativar`, `from`, `to`, `effective_date`,
  `note`); recusa outro ajuste da mesma campanha a menos de 14 dias. `DELETE …/:id` marca `canceled_at`, sem apagar.
- `PUT …/goal` (`campaign`, `goal`: `receita` ou `margem`; padrão `receita`). Guarda todas as versões; vale a última.
- Arquivo local `data/ads-adjustments.json` (`ADS_ADJUSTMENTS_FILE`), fora do Git. Ações aplicadas no diário de Verba por marca, com
  campanha e data, também entram (`journal: true`), sem cópia.
- `measure`: 14 dias antes × 14 depois. Receita e gasto esperados = antes × variação das campanhas sem ajuste no intervalo.
  `inconclusivo` quando |ln(receita ÷ esperada)| < 1,28 × 1,4 × √(1/pedidos antes + 1/pedidos depois): 80% de confiança, com folga de 40%
  porque o valor do pedido varia. Fora disso, `valeu`/`nao_valeu` pelo lucro (receita extra × equilíbrio − gasto extra) ou `sem_margem`.
- `mismatch`: o relatório posterior ao ajuste mostra outro valor.

## Limites conhecidos

- Os limites numéricos são regras do app, não parâmetros do Mercado Livre.
- A receita do relatório é datada pelo dia da venda: os primeiros dias depois do ajuste ainda trazem vendas de cliques anteriores.
- As campanhas sem ajuste podem disputar os mesmos produtos; a comparação reduz, mas não elimina, outros fatores.
- `season` só aparece quando a base de vendas cobre as mesmas semanas do ano anterior.
- Estoque não vem em relatório: só o que foi marcado em Prontos para Ads e a conferência no formulário.
