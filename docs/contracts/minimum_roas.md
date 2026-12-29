# Contrato do ROAS mínimo por anúncio (`POST /api/v1/management/ads-minimum-roas`)

Card no detalhe do anúncio da tela **Onde investir › Anúncios** (`/ads/anuncios`):
o usuário digita preço e custos por venda e encontra o ROAS mínimo da venda
atribuída, comparado ao ROAS real do mesmo anúncio no relatório importado.
Código em uso no app local: `minimumRoas` em `server/strategy.ts`. Referência em Python:
`calculate_ad_minimum_roas` em `backend/app/analytics/product_calculator.py`,
rota em `backend/app/api/v1/management.py`, tela em
`src/features/adsintel/MinimumRoasCard.tsx` (montado no `AdDetail` de `AdsTable.tsx`).

## Grão e fórmula

Grão: **venda atribuída unitária** (cenário declarado pelo usuário, `value_origin:
scenario_user_declared`), o mesmo grão do ROAS apurado no relatório por anúncio.
Nenhum valor é persistido nem confirmado pelo Mercado Livre.

```
comissão   = preço × comissão% / 100
imposto    = preço × imposto% / 100
custos     = custo do produto + comissão + frete/envio + imposto + outros custos
contribuição pré-Ads = preço − custos
margem pré-Ads (%)   = contribuição / preço × 100
ROAS mínimo          = preço / contribuição          (só com contribuição > 0)
ACOS máximo (%)      = margem pré-Ads                 (= break_even_acos_percent)
gasto máximo/venda   = contribuição
receita atribuída ÷ gasto ≥ ROAS mínimo  ⇔  ACOS ≤ ACOS máximo
```

Exemplo: preço 100,00; custo 40,00 + comissão 12% (12,00) + frete 13,00 +
imposto 10% (10,00) + outros 0,00 = 75,00 → contribuição 25,00 (25%) →
**ROAS mínimo 4,00×**, ACOS máximo 25%. Abaixo de 4,00×, a venda atribuída
não cobre os custos declarados (prejuízo neste cenário).

Diferença para o `minimum_roas` da calculadora de produto
(`calculate_product_scenario`): lá o ROAS é o do cenário com participação de
Ads (`preço × participação / lucro`); aqui o grão é a venda atribuída, sem
participação — é o número que se compara direto ao ROAS do relatório. O
`break_even_acos` do catálogo (`metrics/metric_catalog.yml`) é a versão
apurada por SKU/anúncio a partir de pedidos; este card é a versão de cenário
digitado, por isso não entra no catálogo como métrica apurada.

## Entradas e nulos

| Campo | Origem | Regra |
|---|---|---|
| `sale_price` | Digitado; a tela pré-preenche com o ticket médio atribuído do anúncio (`ticket` do relatório), editável | Ausente ou ≤ 0 → `unavailable` |
| `product_cost`, `freight_cost`, `other_costs` | Digitados (R$ por venda) | Ausente → componente `unavailable`; `0,00` digitado é premissa explícita |
| `commission_percent`, `tax_percent` | Digitados (% sobre o preço, ≤ 100) | Ausente → `unavailable` |
| `actual_roas` | ROAS apurado do anúncio no relatório (só comparação) | Ausente → veredito `unavailable` |

- Contribuição ≤ 0 → `minimum_roas_status: no_space`: não há ROAS mínimo;
  a tela manda aumentar preço ou reduzir custo antes de anunciar.
- Qualquer componente ausente → contribuição e ROAS mínimo `null`, com
  `missing_labels` na tela. **Nunca zero por conveniência.**
- Dinheiro e percentuais trafegam como strings decimais (`Decimal` no
  servidor); percentuais em pontos percentuais. Veredito contra o real:
  `above_minimum` / `at_minimum` / `below_minimum` / `unavailable` —
  associação ao cenário declarado, não prova de lucro incremental.

## Meta de lucro (bloco `target`)

Com o lucro desejado informado, em pontos percentuais do preço:

```
ACOS alvo      = margem pré-Ads − lucro desejado     (nunca abaixo de 0)
ROAS objetivo  = 100 ÷ ACOS alvo                     (só com ACOS alvo > 0)
sobra por venda = preço × (margem pré-Ads − ACOS real) ÷ 100
```

`start_roas`: ROAS objetivo para começar uma campanha, de 12,5% a 25% acima do ROAS mínimo (mínimo 4, início de 4,5 a 5) e nunca abaixo do
ROAS objetivo do lucro desejado. Nulo sem margem ou com lucro desejado maior que ela. Mesma regra do Plano de ajustes (`startTarget`).

Situação: ACOS real acima da margem = prejuízo; a menos de 5 pontos dela = no limite; senão, lucro. Confere com a planilha de
ROAS da pasta de ferramentas (margem 22,16%, ROAS mínimo 4,51, ACOS alvo 12,16%, ROAS objetivo 8,23, sobra R$ 6,44).

## Falsificável

`tests/test_minimum_roas.py` (exemplo 100 → 25 → 4,00×, vereditos, sem espaço,
ausente ≠ zero, 422) e `src/features/adsintel/MinimumRoasCard.test.tsx`
(ticket pré-preenchido, erro de digitação não chama a API, sem espaço).
