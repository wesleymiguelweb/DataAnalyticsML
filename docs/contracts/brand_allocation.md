# Verba da marca por anúncio (`GET /api/v1/management/brand-allocation`)

Análise **prescritiva com teste preditivo**: reparte a verba de 30 dias de uma marca entre os anúncios. Nada é enviado ao Mercado Livre.
Código: `server/brandAllocation.ts`. Tela: Publicidade › Verba por marca › Por anúncio.

Parâmetros: `brand`, `month` (regra vigente), `budget` (simulação), `period_to`, `role`, `search`, `page`, `page_size` (até 100).

## Entrada

- Anúncios patrocinados: 92 dias até o último período. O ritmo atual usa os períodos mais novos até somar 21 dias.
- Vendas: 12 semanas até a mesma data, sem canceladas e devolvidas. Orgânica = `ad_sale` falso.
- Estoque: catálogo do ERP ou Top vendas, por SKU, captura de até 30 dias. Sem captura é nulo, nunca zero; saldo negativo conta como zero.
- Margem: [`cost_impact.md`](cost_impact.md). Checklist: [`ads_readiness.md`](ads_readiness.md), sem Qualidade e Histórico de vendas.
- **Marca** (`listingBrands`, comum a todas as seções da tela): nome da campanha em que o anúncio está ou esteve; sem ela, a campanha que gerou
  venda indireta dele; depois o cadastro. Duas marcas no mesmo nível: sem marca. Os sem marca aparecem em `unbranded`.

## Papel (primeira regra que casa)

| Papel | Regra | Pedido de verba |
|---|---|---|
| `repor` | estoque zero ou marcado sem estoque | 0 |
| `tirar` | sem margem antes dos Ads, ou ROAS abaixo do equilíbrio com prova. Com custo estimado vira `reduzir` | 0 |
| `arrumar` | item reprovado no checklist. Só Conversão não barra quem tem venda orgânica forte e ROAS comprovado na média da marca ou acima | ritmo |
| `testar` | 10 ou mais vendas orgânicas e sem gasto recente; no máximo 10 por vez | verba de teste |
| `escalar` | 10 ou mais vendas orgânicas | maior entre ritmo × 1,25 e verba de teste |
| `reduzir` | com prova e ROAS abaixo da marca, ou sem venda | ritmo × 0,8 |
| `manter` | o resto, inclusive estoque para menos de 14 dias | ritmo |

Prova: 3 pedidos, ou cliques que na conversão da marca dariam 3. Verba de teste: 3 ÷ conversão × CPC da marca.

## Distribuição

1. Verba: `budget`, senão o limite mensal da marca, senão o gasto atual. Desconta `reserve` (gasto da campanha sem detalhe por anúncio).
2. Paga o ritmo de cada um na ordem de evidência; depois os aumentos, na mesma ordem. `missing` é o que faltou para os aumentos.
3. O que sobra acelera os `escalar` até 2× o ritmo ou uma verba de teste. O resto é `leftover`: não é forçado em anúncio sem evidência.

O orçamento é da campanha: o valor por anúncio é participação desejada. `campaigns` traz o que tirar, corrigir e dar espaço; `dedicated` sugere
campanha própria para os fortes quando dá R$ 10 ou mais por dia.

## Teste às cegas (`evidence`)

Para cada período de 20 dias ou mais, com 20 dias de Ads logo antes e 12 semanas de venda, classifica com o que havia **antes** e mede o retorno
**dentro** dele. Índice = receita ÷ receita esperada no ROAS da própria marca no mesmo período. Intervalo de 80% por reamostragem de anúncios.
`melhor`/`pior` só com 2 períodos ou mais, todos do mesmo lado de 1. O retrato anual das publicações fica fora: vazaria o futuro.

## Limites conhecidos

- É associação. O retorno de um real a mais pode ser menor que o médio.
- O critério (10 vendas) foi escolhido olhando os mesmos períodos em que aparece testado: só períodos novos o confirmam de fato.
- O checklist usa o relatório anual de publicações e não pôde ser testado.
- Dependência de Ads (`ads_share_pct`) é informativa: não antecipou retorno.
