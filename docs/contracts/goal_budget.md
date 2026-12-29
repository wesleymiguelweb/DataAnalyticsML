# Da meta à verba de Ads

`GET /api/v1/management/goal-budget?month=AAAA-MM` (`server/goalBudget.ts`). Aparece em Projeção e meta e em Verba por marca › Verba
e regras. Recalcula a cada leitura: mudar meta, vendas, margem mínima, ACOS máximo ou venda nova muda a sugestão. Nada vai ao Mercado Livre.

## Quanto falta

| Mês | Fechamento sem mudar nada | Rótulo |
|---|---|---|
| Atual | projeção por dia da semana, se passou no teste | `previsao` |
| Atual | senão, ritmo do mês até agora | `cenario` |
| Futuro | média dos últimos 28 dias × dias do mês, vezes a variação do ano passado entre as mesmas épocas, quando há venda dos dois lados | `cenario` |
| Encerrado, ou com dia sem registro | sem sugestão, com motivo | — |

`gap` = meta − fechamento, nunca negativo. Sem meta (`sem_meta`), a sugestão fica nula, não zero.

## Quanto cada campanha pode gastar

1. **Quem muda é decidido no Plano de ajustes.** Crescem `ampliar`, `acima_da_meta`, `destravar`, `abaixo_receita` e, por último,
   `na_meta` e `no_minimo`. Caem 20% `prejuizo`, `sem_margem`, `acima_do_acos`, `abaixo_sem_folga` e `abaixo_margem`. As demais ficam no ritmo.
2. **ROAS exigido:** com custo, o que paga a margem mínima ou o ACOS máximo. Sem custo, 90% do ROAS objetivo, a única régua que existe.
3. **Teto (`proven_day`):** maior gasto médio por dia entre os 6 últimos ciclos de 14 dias com o ROAS exigido e 10 pedidos. Ciclo com
   data comercial é avisado na `note`.
4. O aumento vai primeiro a quem o plano manda crescer e tem mais folga de ROAS, até cobrir a falta. Cada real rende o menor entre
   o ROAS atual e o do ciclo usado como prova, vezes a parcela de venda nova.
5. `uncovered` é o que a verba não cobre. `wanted` é a verba que a meta pediria se o ROAS da conta não caísse: referência, não sugestão.

É um teto otimista: o maior de seis ciclos tende a exagerar, e ROAS costuma cair quando o gasto sobe.

## Por marca

`pace` = gasto do mês + ritmo × dias sem relatório. `suggested` = `pace` + mudança × dias que faltam. Campanha com várias marcas é
dividida pelo gasto medido por anúncio. O total por marca fecha com o das campanhas.

Verba definida (`cap_mode` em `PUT /management/brand-budget`):

- `goal_pct`: % da meta de faturamento da conta no mês; recalcula com a meta. Mês sem meta fica sem verba, com motivo.
- `fixed`: R$ que não muda sozinho.

`difference` = definida − sugerida; `alert` a partir de 5%. A verba definida vale igual em Verba por marca, Por anúncio e Por campanha.
Vale a última regra salva entre as vigentes no mês.
