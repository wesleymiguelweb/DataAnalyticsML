# 07 — Visualizações contextuais e grid do analista

**Status:** padrões-alvo; existem telas de análises, importação, planejamento e SKUs, mas o dashboard contextual completo, grids server-side uniformes e paridade de todos os módulos ainda não.  
**Pré-requisitos:** `00`–`06`.  
**Regra absoluta:** Apache ECharts recebe dados **já agregados pelo backend**. Componentes não calculam ACOS, ROAS, TACOS, CPC, margem nem qualquer métrica de negócio.

---

## 1. Organização por contexto operacional

| Tela | Objetivo | Gráficos |
|---|---|---|
| **Cockpit Executivo** | 30 s para metas, caixa e ritmo | 1 Velocímetro, 2 Progresso, 8 Sunburst |
| **Inteligência de Portfólio** | Onde alocar verba e estoque | 6 Pareto, 7 Treemap, 3 Dispersão |
| **Raio-X de Risco** | Prejuízo oculto e erro de tarifa | 4 Boxplot, 5 Histograma |
| **Mesa do Analista** | Otimizar anúncios e conversão | 9 Funil duplo, 10 Heatmap, 11 Sparklines, 12 Radar |

Cada gráfico recebe o envelope padrão (`context`, `reliability`, `items`, `warnings`). Se o módulo estiver bloqueado, `GatedPanel` mostra o motivo.

---

## 2. Contrato comum de opção ECharts

```ts
type ChartPayload<T> = {
  context: AnalyticsContext
  reliability: Reliability
  series: T[]
  totals?: Record<string, string | null>
  warnings: string[]
}
```

Todo tooltip usa `escapeHtml` e `formatMoney(value, currency)` / `formatPercent(value)`. Tooltip nunca exibe `NaN`, `undefined` ou `R$ 0,00` por ausência.

---

## 3. Os 12 gráficos

> **Estado:** os gráficos abaixo são o alvo do grid analítico. O cockpit atual implementa barra, linha, pizza/donut e funil; os demais permanecem como proposta.

### 3.1 Velocímetro — ACOS real vs. break-even

```ts
{
  series: [{
    type: 'gauge',
    min: 0,
    max: Math.max(breakEven * 2, 10),
    data: [{ value: acosReal, name: 'ACOS' }],
    axisLine: { lineStyle: { color: [[1, '#e2e8f0']] } },
    splitLine: { show: false },
    detail: { formatter: (v) => `${formatPercent(String(v))}`, color: '#172033' },
  }],
}
```

Zona verde até o break-even, vermelha acima. O limite vem do backend; o frontend nunca calcula o teto.

### 3.2 Progresso — meta de lucro e pacing de verba

```ts
{
  series: [{
    type: 'pie', radius: ['72%', '88%'], silent: true,
    data: [
      { value: consumedPercent, itemStyle: { color: '#4f46e5' } },
      { value: 100 - consumedPercent, itemStyle: { color: '#eef1f6' } },
    ],
  }],
  graphic: [{ type: 'text', left: 'center', top: 'middle', style: { text: `${elapsedPercent}% do mês` } }],
}
```

Dois anéis: gasto vs. tempo decorrido e lucro vs. meta. Ambos os percentuais vêm calculados da API.

### 3.3 Dispersão — matriz BCG adaptada

```ts
{
  xAxis: { type: 'value', name: 'Margem líquida (%)' },
  yAxis: { type: 'value', name: 'Volume / crescimento' },
  series: signals.map((signal) => ({
    name: SIGNAL_META[signal].shortLabel,
    type: 'scatter',
    data: points.filter(p => p.signal === signal).map(p => ({
      value: [p.margin, p.growth],
      symbolSize: p.bubbleSize,   // tamanho = gasto Ads, calculado no servidor
      raw: p,
    })),
  })),
}
```

Clique em ponto → `drill('sku', raw.sku)`.

### 3.4 Boxplot — margem/frete por categoria ou logística

Usar `dataset` com pré-agregação do backend (`q1`, `median`, `q3`, `whislo`, `whishi`, `outliers`). ECharts `series.type = 'boxplot'`; outliers em série `scatter` separada. Nunca calcular quartis no navegador.

### 3.5 Histograma — faixas de margem e cobertura

Bandas (`<0%`, `0–10%`, `10–20%`, `>20%`; `<7d`, `7–15d`, `>15d`) vêm prontas do backend. `series.type = 'bar'`, `xAxis.type = 'category'`, `yAxis` contagem.

### 3.6 Pareto — Curva ABC de lucro e gasto Ads

```ts
{
  xAxis: { type: 'category', data: items.map(i => i.sku) },
  yAxis: [{ type: 'value' }, { type: 'value', max: 100 }],
  series: [
    { type: 'bar', data: items.map(i => i.profit) },
    { type: 'line', yAxisIndex: 1, data: items.map(i => i.cumulativePercent) },
  ],
}
```

A linha de 80% é anotação, não cálculo local. Alternador obrigatório: **Share de Lucro** (`profit_share_percent`) × **Share de Receita** (`revenue_share_percent`). SKUs com receita alta e lucro baixo/negativo são marcados como "falso campeão" pelo backend — o componente apenas exibe o rótulo recebido.

### 3.7 Treemap — concentração de receita/lucro

```ts
{
  series: [{
    type: 'treemap',
    data: tree,   // { name, value, children } montado no backend
    roam: false,
    label: { formatter: (p) => `${p.name}\n${formatMoney(p.value, currency)}` },
  }],
}
```

### 3.8 Sunburst — distribuição do dinheiro

Hierarquia: `Faturamento → Logística → Canal (orgânico/pago) → Deduções → Lucro`. `series.type = 'sunburst'`, `data` hierárquico do backend. Nó com valor `null` é exibido como "indisponível", nunca zero.

### 3.9 Funil duplo — orgânico vs. pago

Duas séries `type: 'funnel'` lado a lado, mesmas etapas (`Impressões → Cliques → Vendas aprovadas → Vendas líquidas`). A separação orgânico/pago é calculada no pipeline; o componente apenas apresenta.

### 3.10 Heatmap — dia da semana × hora

```ts
{
  xAxis: { type: 'category', data: hours },
  yAxis: { type: 'category', data: weekdays },
  visualMap: { min: 0, max: maxValue, calculable: true },
  series: [{ type: 'heatmap', data: cells }],  // cells: [hourIdx, dayIdx, value]
}
```

Útil para dayparting: horários com queima de verba sem conversão são destacados pelo backend.

### 3.11 Sparklines — embutidas no grid

Séries compactas de 15/30 dias por SKU (margem %, vendas orgânicas, ACOS). Renderizadas com ECharts minimalista ou SVG leve gerado a partir da série retornada pela API. Sem eixos, sem tooltip pesado, sem cálculo.

### 3.12 Radar — comparativo de anúncios

Eixos normalizados no backend: margem líquida, CVR, share orgânico, POAS, giro. `series.type = 'radar'` com dois ou mais anúncios ou "antes vs. depois". Normalização é metadado do payload.

### 3.13 Widgets contextuais adicionais (não contam como novos tipos de gráfico)

- **Live Action (Cockpit):** feed das últimas vendas disponíveis com preço, tarifa, frete, custo e margem unitária em verde/vermelho. Cabeçalho obrigatório: `data_as_of` e `freshness`. Nunca rotular como "tempo real da fonte".
- **Share de Lucro (Portfólio):** Alternador no Pareto (3.6) comparando participação em receita e em lucro.
- **Agrupamento User Product / Ad Group:** alternador na dispersão e no grid; as três visões (MLB, ad_group, user_product) nunca são somadas juntas.

---

## 4. Grid analítico de alta densidade

### 4.1 Configuração

- TanStack Table com **processamento server-side**: sorting, filtering, pagination e grouping no backend.
- TanStack Virtual para reduzir renderização; não substitui filtro/paginação do servidor.
- Colunas fixas: SKU/produto, campanha, anúncio; colunas roláveis: métricas.
- `useDeferredValue` para busca; `setPage(1)` no evento de digitação (sem `setState` em efeito).

### 4.2 Blocos de colunas

**Precisão unitária:** preço, CMV vigente, tarifa, frete efetivo, margem líquida (R$ e %), ACOS break-even, alerta de distorção de custo. Colunas **Unitário** e **Total** lado a lado para cada componente.

**Orgânico vs. pago:** share orgânico/pago, unidades por canal, funil por anúncio, sinal de canibalização quando orgânico alto + Ads agressivo.

**Eficiência Ads:** ACOS real vs. target, TACOS, POAS/ROAS de lucro, status de entrega de orçamento (LISB), LISAR, `block_reason` quando a fonte informa, agrupamento MLB/ad_group/user_product.

**Risco:** dias de cobertura, lead time, risco de ruptura com Ads ativo, devoluções, avaliações negativas quando declaradas.

**Promoções:** tipo (normal/flash/campanha/cupom/cofunded), desconto vendedor, subsídio ML, margem sem Ads, margem com Ads.

### 4.3 Formatação condicional

- Vermelho: margem abaixo do guardrail, ACOS acima do break-even, gasto acima da capacidade.
- Verde: SKU elegível para escalar (margem, estoque e ACOS dentro dos limites).
- Âmbar: dados parciais/estimados, com selo explícito.
- Nenhuma cor substitui o número ou o rótulo textual.

### 4.4 Exportação da tela

CSV com BOM, delimitador `;`, `escapeHtml`/prefixo `'` em células que começam com `= + - @` para neutralizar formula injection. Inclui metadados: filtros, moeda, período, `data_as_of`, `metric_catalog_version`, cobertura e lineage resumido. Se o modo privacidade estiver ativo, o backend omit CMV, margem em R$ e lucro consolidado **antes** de gerar o arquivo.

---

## 5. Simulador de preço e alocação

Painel lateral acionado por linha do grid:

1. Usuário altera preço, desconto, custo, verba ou lance.
2. Worker recalcula cenário **usando a função de simulação da API ou lógica espelhada e testada**; resultado marcado `estimated`.
3. Mostra: nova margem, novo ACOS break-even, volume necessário para manter lucro, nova cobertura de estoque.
4. Botão "Aplicar" gera `decision_logs` com aprovação humana; no MVP não altera a plataforma externa.

Se `new_unit_contribution <= 0`, exibir "Indisponível — nenhum volume recupera esta margem", nunca um número negativo de volume.

---

## 6. Central de alertas (gestão por exceção)

Fila diária priorizada, com `severity`, `metric_id`, `entity_id`, `observed`, `threshold`, `decision_support` e `status`:

| Prioridade | Regra |
|---|---|
| Crítica | SKU com gasto acima da capacidade e margem pós-Ads negativa |
| Crítica | Ruptura prevista antes do lead time com Ads ativo |
| Alta | LISB alto com margem acima do guardrail (verba reprimida) |
| Alta | LISAR alto com ACOS abaixo do break-even |
| Alta | Queda > 20% de visitas/CVR em Curva A nos últimos 3 dias |
| Média | Oferta relâmpago + Ads com margem caindo abaixo do guardrail |

Cada alerta tem uma ação sugerida e abre o simulador com contexto preenchido. Nenhum alerta é executado automaticamente.

---

## 7. Critérios de aceite visuais

1. Nenhum gráfico mostra `0` onde a API devolveu `null`.
2. Todo tooltip usa a moeda declarada e o locale `pt-BR`.
3. Filtro de canal altera somente os gráficos compatíveis; os demais mostram "não aplicável".
4. Clique em qualquer nível do drill-down atualiza todos os painéis.
5. Selo de confiabilidade aparece em todos os gráficos com quarentena > 0.
6. Grid com 10.000 SKUs permanece responsivo (server-side + virtualização).
7. Nenhuma fórmula de negócio é encontrada em arquivos `src/features/**/*.tsx` (verificar por grep em revisão).
