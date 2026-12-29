# ROAS objetivo × real

Um só cálculo (`server/roasGoal.ts`) para Plano de ajustes, CPC e ROAS objetivo, Campanhas e Diagnóstico do período. Cada tela diz
o próprio período; a fórmula é a mesma.

| Medida | Regra |
|---|---|
| `real` | receita atribuída ÷ gasto, das somas |
| `objective` (campanha) | ROAS objetivo do relatório; ajuste registrado vale até a exportação seguinte |
| `objective` (conta) | Σ(gasto × objetivo) ÷ Σ gasto, só das campanhas com objetivo e gasto. É o ROAS se cada uma entregasse a própria meta |
| `gap_pct` | (real ÷ objetivo − 1) × 100 |
| `status` | `acima` ≥ 0; `perto` ≥ −10%; `abaixo` < −10%; `sem_objetivo`; `sem_dado` |
| `missing_revenue` | gasto × objetivo − receita; negativa quando passou da meta |
| `below` | campanhas abaixo e a soma do que faltou nelas: uma acima da meta não paga a falta da outra |
| `spend_covered_pct` | parte do gasto em campanhas com objetivo |

`levers`: ROAS = conversão × valor por pedido ÷ CPC. Para cada fator, o valor que, sozinho, leva o real ao objetivo. Nulo com menos
de 10 pedidos no ciclo ou quando já está na meta. São contas, não promessas: o relatório não prova o efeito de mudar um fator.

`objective_check`: compara o objetivo com o ROAS de equilíbrio e com o que ainda paga a margem mínima (`prejuizo`, `sem_reserva`,
`cobre`, `sem_custo`). **Bater a meta não quer dizer lucro.**

## Uma recomendação só

O Plano de ajustes ([`ads_adjustments.md`](ads_adjustments.md)) decide. CPC e Diagnóstico repetem título, motivo e valor; sem dois
ciclos no relatório de Campanhas, dizem que não há recomendação. Nenhuma outra tela calcula um ROAS objetivo sugerido.

## Premissas

- **Venda vinda de Ads:** sem declaração vale 100%. Antes, o app local descontava 50% sem ninguém ter informado.
- **ACOS máximo digitado** (campanha, depois conta) vira ROAS mínimo: 100 ÷ (ACOS × venda nova). Substitui a reserva da margem, nunca
  autoriza vender abaixo do equilíbrio.
- **Margem mínima** é uma só, digitada em Configurações ou em Projeção e meta, com histórico.

## Limite

O relatório traz o objetivo do dia da exportação, repetido em todos os dias. Meta mudada sem registro deixa o desvio aproximado.
