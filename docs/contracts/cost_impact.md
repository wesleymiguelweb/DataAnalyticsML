# Custos e impacto (`/api/v1/costs/*`)

Tela: **Financeiro › Custos e impacto**. Código: `server/costs.ts` (regra) e `server/planningStore.ts` (gravação).
O relatório do Mercado Livre não traz imposto, custo do produto, embalagem nem custo geral. O que é informado aqui
alimenta todas as telas pela mesma regra (`CostBook` + `summarize`); nenhuma tela tem cálculo próprio de custo.

## Rotas

| Rota | O que faz |
|---|---|
| `GET /costs/impact` | leitura do período: cascata da venda ao lucro, indicadores, o que falta, sensibilidade |
| `GET /costs/products` | produtos vendidos, do que mais vende ao que menos vende; `show=faltando\|prejuizo\|com_custo`, `search`, paginado |
| `PUT /costs/products/:key` | custo de um SKU, ou do número do anúncio quando a venda não tem SKU |
| `PUT /costs/rates/:field` | `effective_tax_rate_percent`, `packaging_cost_per_unit`, `default_unit_cost_percent` |
| `POST /costs/extras`, `PUT` e `DELETE /costs/extras/:id` | taxa ou custo criado pela pessoa (ver abaixo) |

Os `PUT` recebem `{unit_cost\|value, valid_from?}`; `null` apaga o valor em uso. Devolvem `{saved, before, after}` com os
mesmos indicadores antes e depois. Valor vazio, negativo, com milhar ambíguo ou acima do limite: 422, nada é gravado.

## Qual custo vale para cada venda

1. Custo do SKU; 2. custo do número do anúncio; 3. custo padrão (% do preço). O terceiro é **estimativa** e contamina o
   status do resultado. Nunca se usa título.
4. Entre vigências, vale a última que começou até a data da venda. "Todo o histórico" (`2000-01-01`) substitui as demais;
   "a partir de uma data" não muda o passado. As versões trocadas ficam guardadas.
5. Imposto incide sobre a receita do item; embalagem, sobre as unidades. Embalagem não informada não trava o lucro, mas a
   tela avisa que ela não foi descontada.

## Taxas e custos criados pela pessoa

Nome livre, forma de cobrança (`percent` da venda, `unit`, `shipment`) e alcance opcional por entrega (Flex, Full, coleta,
correios) e por origem (publicidade, orgânica). Em % soma ao imposto; em R$ aparece como "Outros custos por venda". Custo por
envio de pacote se divide entre os itens. Mudança cria nova versão; apagar mantém o histórico.

O Mercado Livre não desconta o entregador do **Flex**: enquanto não houver custo em R$ para ele, as telas avisam.

## Conta

`repasse = venda − tarifa − frete + bônus − reembolso parcial − desconto sem detalhe` (fecha com a coluna Total do relatório)
`lucro antes dos Ads = repasse − imposto e taxas em % − custo do produto − embalagem − outros custos por venda`
`lucro depois dos Ads = lucro antes dos Ads − gasto em Ads`
`lucro da operação = lucro depois dos Ads − custos gerais` (proporcionais aos dias do mês; se um mês do período
não tem custo lançado, o resultado fica em aberto e a tela diz qual mês falta)

* Canceladas e devolvidas ficam fora da venda e do custo. Mercadoria que não voltou ao estoque não é contada: o relatório
  não informa.
* Sem período escolhido, vale o trecho com vendas **e** Ads. O gasto só entra se cobrir todos os dias com venda.
* Item sem valor no relatório não tem receita nem custo na conta; a tela diz quantos são.

## Status

| Status | Quando |
|---|---|
| `complete` | todas as vendas com custo e imposto informados |
| `estimated` | idem, mas parte usa o custo padrão |
| `partial` | parte dos produtos tem custo: a conta mostra **só esses** e não estende ao resto |
| `unavailable` | falta custo ou imposto; o campo sai nulo, com o que falta |

## Limite dos Ads

`ACOS de equilíbrio` = margem antes dos Ads de cada anúncio × parte da venda por Ads que não foi cancelada, ponderada pela receita que os Ads trouxeram para ele. A margem
usa no mínimo 90 dias de venda. Exige custo em anúncios que somem ao menos 50% da receita de Ads (conta ou campanha).
`ACOS máximo sugerido` = equilíbrio − margem mínima da empresa; sem margem mínima, − peso dos custos gerais.

**Limite da medida:** o equilíbrio trata toda venda atribuída como causada pelo anúncio. Parte dela aconteceria sem Ads,
então o equilíbrio verdadeiro é menor. Não é autorização para gastar até ele.
