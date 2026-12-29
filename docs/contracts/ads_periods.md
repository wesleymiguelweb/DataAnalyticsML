# Períodos e total de Mercado Ads (servidor local)

Regras únicas de período de todos os relatórios de Ads. Código: `server/adsPeriods.ts`. **No app local este contrato vale
sobre as regras de janela e sobreposição escritas nos contratos de cada relatório**, que descrevem o leitor de
`backend/`.

## Qual recorte fica guardado

O mesmo relatório pode ser exportado por dia, semana, mês ou total. São recortes do mesmo gasto.

1. Nos mesmos dias, o mais detalhado vence (dia > semana > mês > total), **em qualquer ordem de importação**.
2. Com o mesmo detalhe, vale o arquivo novo.
3. Arquivo mais grosso do que o guardado não publica nada e a tela diz por quê.
4. Sobreposição em que nenhum lado cobre o outro é bloqueada, nunca somada.

## O que entra em um período escolhido

- Linha inteira dentro do intervalo entra.
- Semana que cruza a borda entra onde está o dia do meio: conta uma vez só.
- Mês ou total que cruza a borda fica fora, com aviso. O relatório não diz quanto foi gasto em cada lado.

## Total da conta

Uma fonte só para todas as telas (`accountAds`): o Relatório de campanha, mais as campanhas encerradas que ele omite, lidas do
relatório por espaço. Na base real as encerradas somam cerca de R$ 1.612, 8% do gasto. O relatório por anúncio detalha só
parte do gasto e nunca é usado como total quando há os outros.

## TACOS

`tacosParts`: gasto ÷ vendas líquidas (sem canceladas e devolvidas) **dos dias que Ads e vendas têm em comum**. Gasto de dia
posterior à última venda importada fica fora da conta, assim como venda de dia sem Ads medido. A exceção é a tela
Inteligência, que usa o faturamento bruto mensal e chama a medida de "TACOS bruto".

## Semanas e meses

- Diagnóstico e indicadores agrupam dias em semanas de segunda a domingo. A participação de impressões da semana é
  ponderada pelas impressões de cada dia.
- Totais só têm variação entre períodos com o mesmo número de dias; razões comparam sempre.
- Mês em aberto não entra em "meses fechados".

Testes: `server/adsPeriods.test.ts`.
