# Contrato do dataset `ml_sale_problems` (Vendas com problemas / Mercado Livre)

Relatório exportado em Reputação › Vendas com problemas. Leitor: `server/mlParsers.ts`. Cálculo: `buildSaleProblems` em
`server/strategy.ts`. Rota: `GET /api/v1/management/sale-problems`. Tela: Produtos › Cancelamentos.

**Grão do arquivo:** um registro de problema (cancelamento ou reclamação). A mesma venda pode aparecer duas vezes.
**Grão da análise:** venda. Com dois registros vale a reclamação mais recente, para a venda contar uma vez.

## Por que o valor em R$ é parcial

Em compra de carrinho o relatório de vendas traz o número do **pacote** e este traz o número do **pedido**. São séries
diferentes, sem coluna que ligue uma à outra. Na base real, 792 de 2.029 vendas têm número em comum.

| Medida | Base | Estado |
|---|---|---|
| Quantidade de vendas com problema, motivos, reputação | todas as vendas do relatório | completa |
| Taxa da conta e por mês | vendas com problema ÷ pedidos, só nos dias cobertos pelos dois relatórios | completa |
| Valor perdido | só vendas com número em comum e situação cancelada ou devolvida | `partial`, com a cobertura ao lado |
| Taxa por produto | casos com número em comum ÷ pedidos do anúncio, com 20 pedidos ou mais | **piso** (a real é igual ou maior) |

Casar por título é proibido (AGENTS.md §5.10). O título só agrupa linhas **dentro** deste relatório. O valor perdido não é
extrapolado para as vendas sem número em comum.

Limite conhecido: o pedido da base de vendas é o pacote quando a compra é de carrinho, então o denominador da taxa conta
o pacote uma vez e o numerador pode contar dois pedidos dele. A taxa tende a ficar levemente acima da real.

## Motivos

O motivo vem do texto do relatório (detalhe primeiro, tipo depois) e recebe um responsável: `loja`, `entrega`,
`comprador` ou `indefinido`. A classificação é regra de leitura do app. "Sem motivo informado" é mostrado como tal e não
é distribuído entre os outros motivos.

## O que não afirma

- O mês é o da venda. Meses recentes ainda podem receber reclamações.
- Taxa alta em um produto é indício a conferir, não prova da causa.

Testes: `server/strategy.test.ts`, `src/features/problems/SaleProblemsView.test.tsx`.
