# Resultado líquido (`/api/v1/net/result`)

Tela: **Financeiro › Resultado líquido**. Código: `server/netResult.ts`, com a conta de `server/costs.ts`.

`by` escolhe o corte e `f=dimensão:valor` filtra (repetível). Dimensões: origem, mês, entrega, estado do comprador, loja
oficial, tipo de anúncio, tipo de comprador e produto. Dimensão desconhecida devolve 422: ignorar o filtro mostraria o total
como se fosse o recorte.

1. **Líquido do Mercado Livre** = venda − tarifa − frete + ajustes. Existe só com a planilha de vendas e não é lucro.
2. Lucro só aparece com imposto e custo informados; antes disso sai nulo e `pending` diz o que falta. Imposto 0 é resposta
   válida, vazio não é.
3. A soma dos grupos é igual ao total em qualquer corte. Venda sem a informação vai para "Não informado na planilha".
4. **Ads** entra só onde um relatório diz a quem pertence: conta, mês, origem e produto. Nos outros cortes fica nulo com o
   motivo, sem rateio. Orgânica recebe zero.
5. Custos gerais só entram sem filtro.
6. A frase que compara grupos usa só os que têm 2% da venda e 10 pedidos ou mais.
7. Flex sem o custo do entregador, ou embalagem não informada, mantém o resultado como estimativa.
