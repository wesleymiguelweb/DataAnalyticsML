# Calculadora Cargoos — referência salva e especificação implementada

## Origem

- **21 capturas** anexadas pelo usuário foram copiadas sem alteração para `docs/references/cargoos-calculator/` (`calc-01.png` … `calc-21.png`), com hashes em `SHA256SUMS.txt`.
- O modelo **não lê imagens**; o conteúdo abaixo é a **transcrição enviada pelo usuário** no texto da conversa, não extração de pixels.
- Implementação: `backend/app/analytics/product_calculator.py`, rota `POST /api/v1/company/pricing/product-calculator`, tela `src/features/calculator/CalculatorView.tsx`. Cálculo **só no servidor** (`Decimal`); o React apenas apresenta.

## Transcrição da tela principal (valores do usuário)

| Campo | Valor |
|---|---|
| Produto não detectado — “Abra um anúncio no Mercado Livre ou insira os valores manualmente” | — |
| Preço de venda | R$ 21,00 |
| Custo do produto | R$ 3,00 |
| Tipo de Anúncio | Clássico (12%) / Premium (17%) |
| Envio | Full / Flex / Coleta |
| Impostos | MEI / 4% / 6% / Outro (alíquota personalizada 13%) |
| Publicidade — ROAS alvo | 0× / 5× / 10× / Outro (17 vezes) — “Quanto você fatura por real investido” |
| Vendas vindas de Ads | 10% / 20% / 30% / Outro (50%) — “Padrão: 100%. Estimativa sua, não do Meli” |

Resultado exibido:

| Indicador | Valor da referência |
|---|---|
| Prejuízo pós-Ads | −R$ 2,45 |
| Sem Ads | −R$ 1,83 |
| Margem (pré-Ads) | −8,71% |
| ROI | −61% |
| Preço mínimo | R$ 23,44 |
| Margem pós-Ads | −11,67% |
| TACOS | 2,94% |
| ROAS mínimo | “Sem espaço — Sem lucro antes do Ads, não há espaço para investir” |

Detalhamento de custos da referência:

| Componente | Valor |
|---|---|
| Comissão Meli (12%) | R$ 2,52 |
| Frete Mercado Livre | R$ 12,95 |
| Armazenagem (30d) | R$ 0,23 |
| Coleta do Full | R$ 1,40 |
| Impostos (13%) | R$ 2,73 |
| Custo do produto | R$ 3,00 |
| **Total** | **R$ 22,83** |
| Publicidade (TACOS 2,94%) | R$ 0,62 |

## Regras implementadas

- Percentuais em pontos percentuais; dinheiro em `Decimal`; sem `Number` financeiro no frontend (só conversão textual pt-BR → decimal canônica).
- Campos vazios = `unavailable` com lista do que falta; **nunca zero silencioso**. `0,00` digitado é zero declarado.
- Frete, armazenagem e coleta são **informados pelo usuário** para o anúncio/preço atual — o app não inventa tabela de frete do Mercado Livre.
- Comissão 12%/17% e impostos 4%/6% são **premissas editáveis** do cenário, não tarifa confirmada.
- MEI exige alíquota efetiva informada (não se presume 0%).
- TACOS do cenário = `100/ROAS × participação/100`; é estimativa declarada, não o TACOS de perfil apurado.
- Preço mínimo pré-Ads mantém constantes os custos fixos informados.
- ROAS mínimo só existe com lucro pré-Ads positivo; sem lucro pré-Ads, “sem espaço”.
- Visitas/conversão são opcionais e só geram estimativa de volume/lucro quando ambas são informadas.
- Taxa por categoria: ver [`ml-category-fees.md`](./ml-category-fees.md). A calculadora pode buscar a taxa efetiva observada nas planilhas (`GET /api/v1/company/pricing/category-fees`, por moeda × categoria × tipo de anúncio × faixa de preço) e aplicá-la como premissa editável.
