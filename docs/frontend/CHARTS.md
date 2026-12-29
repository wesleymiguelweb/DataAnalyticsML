# Gráficos: regras que o código aplica

Todo gráfico passa pelo `Chart` (`src/design-system/Chart.tsx`), que exige descrição e aplica `chartLayout.ts`:

- **Um eixo Y por quadro.** Série com `yAxisIndex: 1` vai para um quadro próprio embaixo, com o mesmo eixo X. Reserve 300 px ou mais.
- **Sem curva suavizada.** A linha liga valores reais; a curva desenharia valores que não existem.
- **Sem dado, sem eixo vazio.** Barras, linhas ou pontos sem nenhum valor viram um aviso. Zero é valor; ausente não é.
- **Mês, data ou número que não cabe some**; nome de etapa ou de produto nunca. Se o nome não couber em pé, deite o gráfico.
- **Legenda em uma linha**, com setas quando não cabe. Dinheiro no eixo usa `moneyAxis` ("R$ 350 mil").

## Cores

`C.s1` a `C.s6` (`--ds-series-*`), sempre nesta ordem: azul, petróleo, âmbar, rosa, violeta, verde. A sétima série não ganha cor nova: agrupe ou use
barras de uma cor só. Vizinhas têm diferença de 12,5 para daltonismo (mínimo 8) nos dois temas; `chartTheme.test.ts` recalcula.

| Significado (`dvpPalette`) | Cor |
|---|---|
| receita, venda por Ads (`revenue`) | s1 |
| venda orgânica (`organic`) | s2 |
| gasto em Ads (`media`) | s3 |
| venda indireta (`indirect`) | s4 |
| taxas: ROAS, conversão, margem (`efficiency`) | s5 |

Verde e vermelho fortes só para ganho e perda, sempre com sinal, posição ou texto: esse par não se separa para daltônicos em tom nenhum.

`C` é lido na hora de desenhar. Nunca guarde uma cor em constante no topo do arquivo: ela fica presa no tema claro.

Em nuvem de pontos, além da cor, cada grupo tem uma forma: só três cores se separam quando qualquer par pode ficar lado a lado.
