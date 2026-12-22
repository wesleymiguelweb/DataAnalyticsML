import type { EChartsOption } from 'echarts'
import { PALETTE_LIGHT, alpha, chartPaletteMode, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import type { SkuPortfolioItem, SkuSignal, SkuTotals } from './schema'
import { SIGNAL_META, SIGNAL_ORDER } from './signals'

export type SkuProfitChartMode = 'tacos_bubble' | 'ads_risk' | 'invest_revenue'
export type SkuFlowChartMode = 'waterfall' | 'treemap' | 'conversion_lollipop'

function toNum(v: string | number | null | undefined): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function signalColors() {
  const p = dvpPalette()
  return {
    pre_ads_deficit: p.lossStrong,
    post_ads_deficit: p.loss,
    break_even: p.mediaStrong,
    no_media: p.neutral,
    profitable: p.profit,
  } satisfies Record<SkuSignal, string>
}

function bubbleSizeForRevenue(revenue: number, maxRevenue: number): number {
  if (maxRevenue <= 0 || revenue <= 0) return 14
  const ratio = Math.sqrt(revenue / maxRevenue)
  return Math.round(14 + ratio * 30)
}

function buildSkuTooltip(item: SkuPortfolioItem, currency: string, footer: string): string {
  const pal = dvpPalette()
  const marginTone =
    item.contribution_margin_percent == null
      ? 'neutral'
      : Number(item.contribution_margin_percent) > 0
        ? 'positive'
        : 'negative'

  const rows = [
    {
      label: 'Receita líquida',
      value: item.net_revenue ? formatMoney(item.net_revenue, currency) : 'Indisponível',
      tone: 'info' as const,
      dotColor: pal.revenue,
    },
    {
      label: 'Contribuição pós-Ads',
      value: item.contribution_after_ads ? formatMoney(item.contribution_after_ads, currency) : 'Indisponível',
      tone: marginTone as 'neutral' | 'positive' | 'negative',
      dotColor: marginTone === 'negative' ? pal.loss : pal.profit,
    },
    {
      label: 'Margem líquida',
      value: item.contribution_margin_percent ? formatPercent(item.contribution_margin_percent) : 'Indisponível',
      tone: marginTone as 'neutral' | 'positive' | 'negative',
    },
    {
      label: 'Investimento Ads',
      value: item.ads_spend ? formatMoney(item.ads_spend, currency) : 'R$ 0,00',
      tone: 'warning' as const,
      dotColor: pal.media,
    },
    {
      label: 'TACOS / ACOS',
      value: `${item.tacos_percent ? formatPercent(item.tacos_percent) : '—'} / ${item.acos_percent ? formatPercent(item.acos_percent) : '—'}`,
      tone: 'neutral' as const,
    },
    {
      label: 'Visitas & Conversão',
      value:
        item.visits != null
          ? `${formatInteger(item.visits)} · ${item.conversion_percent ? formatPercent(item.conversion_percent, { decimals: 2 }) : '—'}`
          : 'Sem dados de visitas',
      tone: 'neutral' as const,
    },
  ]

  return formatRichTooltip({
    title: item.sku,
    subtitle: `${item.display_name} · ${SIGNAL_META[item.signal].shortLabel}`,
    rows,
    footer,
  })
}

/**
 * Matriz de Bolhas (DataVizProject Bubble Chart):
 * X = TACOS (%) ou Dependência de Ads (%), Y = Margem pós-Ads (%), Tamanho = Receita Líquida.
 */
export function skuBubbleMatrixOption(
  items: SkuPortfolioItem[],
  currency: string,
  mode: 'tacos_bubble' | 'ads_risk' = 'tacos_bubble',
): EChartsOption {
  const pal = dvpPalette()
  const colors = signalColors()
  const maxRevenue = Math.max(
    0,
    ...items.map((item) => Math.max(0, toNum(item.net_revenue) ?? 0)),
  )

  const plottable = items
    .map((item) => {
      const x = mode === 'tacos_bubble' ? toNum(item.tacos_percent) : toNum(item.ads_revenue_share_percent)
      const y = toNum(item.contribution_margin_percent)
      if (x == null || y == null) return null
      const rev = Math.max(0, toNum(item.net_revenue) ?? 0)
      return { item, x, y, size: bubbleSizeForRevenue(rev, maxRevenue) }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  const series = SIGNAL_ORDER.map((signal) => ({
    name: SIGNAL_META[signal].shortLabel,
    type: 'scatter' as const,
    emphasis: { focus: 'series' as const, scale: 1.28 },
    itemStyle: {
      color: colors[signal],
      borderColor: pal.surface,
      borderWidth: 1.75,
    },
    data: plottable
      .filter((entry) => entry.item.signal === signal)
      .map((entry) => ({
        sku: entry.item.sku,
        raw: entry.item,
        value: [entry.x, entry.y, toNum(entry.item.net_revenue) ?? 0],
        symbolSize: entry.size,
        itemStyle: {
          color: colors[signal],
          borderColor: pal.surface,
          borderWidth: 1.75,
          opacity: 0.88,
        },
      })),
  }))

  const xBenchmark = mode === 'tacos_bubble' ? 15 : 50
  const xLabel = mode === 'tacos_bubble' ? 'TACOS (%)' : 'Dependência de Ads (%)'

  return {
    tooltip: {
      trigger: 'item',
      formatter: (input: unknown) => {
        const params = Array.isArray(input) ? input[0] : input
        const raw = (params as { data?: { raw?: SkuPortfolioItem } })?.data?.raw
        if (!raw) return ''
        return buildSkuTooltip(raw, currency, 'Clique na bolha para abrir o SKU e simular preço')
      },
    },
    legend: {
      bottom: 0,
      data: SIGNAL_ORDER.map((s) => SIGNAL_META[s].shortLabel),
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: pal.muted, fontSize: 12 },
    },
    grid: { left: 16, right: 24, top: 24, bottom: 70, containLabel: true },
    xAxis: {
      type: 'value',
      name: xLabel,
      nameLocation: 'middle',
      nameGap: 28,
      min: 0,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: { color: pal.muted, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    yAxis: {
      type: 'value',
      name: 'Margem pós-Ads (%)',
      nameLocation: 'middle',
      nameGap: 42,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: { color: pal.muted, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series: [
      ...series,
      {
        name: 'Referência',
        type: 'scatter',
        data: [],
        silent: true,
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: pal.axis, type: 'dashed' },
          label: { color: pal.muted, fontSize: 12 },
          data: [
            { yAxis: 0, label: { formatter: 'Margem 0%', position: 'insideEndTop' } },
            {
              xAxis: xBenchmark,
              label: {
                formatter: mode === 'tacos_bubble' ? 'TACOS 15%' : '50% via Ads',
                position: 'insideEndTop',
              },
            },
          ],
        },
      },
    ],
  }
}

/**
 * Investimento em Ads vs. Faturamento Líquido por SKU (DataVizProject Correlation Bubble Chart).
 */
export function skuInvestmentVsRevenueOption(
  items: SkuPortfolioItem[],
  currency: string,
): EChartsOption {
  const pal = dvpPalette()
  const colors = signalColors()
  const maxUnits = Math.max(1, ...items.map((item) => item.units_sold || 0))
  const points = items
    .map((item) => {
      const spend = toNum(item.ads_spend)
      const revenue = toNum(item.net_revenue)
      if (spend == null || revenue == null) return null
      return {
        item,
        spend,
        revenue,
        size: Math.round(13 + Math.sqrt((item.units_sold || 0) / maxUnits) * 28),
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  const maxSpend = Math.max(0, ...points.map((p) => p.spend))

  return {
    tooltip: {
      trigger: 'item',
      formatter: (input: unknown) => {
        const params = Array.isArray(input) ? input[0] : input
        const raw = (params as { data?: { raw?: SkuPortfolioItem } })?.data?.raw
        if (!raw) return ''
        return buildSkuTooltip(raw, currency, 'Clique para abrir composição e simulador do SKU')
      },
    },
    legend: {
      bottom: 0,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: pal.muted, fontSize: 12 },
    },
    grid: { left: 16, right: 24, top: 24, bottom: 70, containLabel: true },
    xAxis: {
      type: 'value',
      name: 'Investimento em Ads',
      nameLocation: 'middle',
      nameGap: 28,
      min: 0,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: {
        color: pal.muted,
        fontSize: 12,
        formatter: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)),
      },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    yAxis: {
      type: 'value',
      name: 'Receita líquida',
      nameLocation: 'middle',
      nameGap: 48,
      min: 0,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: {
        color: pal.muted,
        fontSize: 12,
        formatter: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)),
      },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series: [
      ...SIGNAL_ORDER.map((signal) => ({
        name: SIGNAL_META[signal].shortLabel,
        type: 'scatter' as const,
        emphasis: { focus: 'series' as const, scale: 1.25 },
        itemStyle: {
          color: colors[signal],
          borderColor: pal.surface,
          borderWidth: 1.75,
        },
        data: points
          .filter((entry) => entry.item.signal === signal)
          .map((entry) => ({
            sku: entry.item.sku,
            raw: entry.item,
            value: [entry.spend, entry.revenue, entry.item.units_sold],
            symbolSize: entry.size,
            itemStyle: {
              color: colors[signal],
              borderColor: pal.surface,
              borderWidth: 1.75,
              opacity: 0.88,
            },
          })),
      })),
      ...(maxSpend > 0
        ? [
            {
              name: 'Linha 1:1 (Empate)',
              type: 'line' as const,
              silent: true,
              showSymbol: false,
              itemStyle: { color: pal.axis },
              lineStyle: { color: pal.axis, type: 'dashed' as const, width: 1.5 },
              data: [
                [0, 0],
                [maxSpend, maxSpend],
              ],
            },
          ]
        : []),
    ],
  }
}

/**
 * Cascata Financeira do Portfólio (DataVizProject Waterfall):
 * Receita Líquida → (-) CMV → (-) Tarifas → (-) Frete → (-) Imposto → (=) Pré-Ads → (-) Ads → (=) Pós-Ads.
 */
export function skuPortfolioWaterfallOption(
  items: SkuPortfolioItem[],
  currency: string,
): EChartsOption {
  const pal = dvpPalette()
  let netRev = 0
  let cogs = 0
  let fees = 0
  let shipping = 0
  let taxes = 0
  let adsSpend = 0
  let missingCogsCount = 0

  for (const item of items) {
    netRev += toNum(item.net_revenue) ?? 0
    if (item.total_cogs == null) missingCogsCount += 1
    cogs += Math.abs(toNum(item.total_cogs) ?? 0)
    fees += Math.abs(toNum(item.total_platform_fees) ?? 0)
    shipping += Math.abs(toNum(item.total_shipping) ?? 0)
    taxes += Math.abs(toNum(item.total_taxes) ?? 0)
    adsSpend += Math.abs(toNum(item.ads_spend) ?? 0)
  }

  const preAds = netRev - cogs - fees - shipping - taxes
  const postAds = preAds - adsSpend

  type Step = { label: string; amount: number; kind: 'total' | 'cost' | 'subtotal'; note?: string }
  const steps: Step[] = [
    { label: 'Receita líquida', amount: netRev, kind: 'total', note: 'Base reconhecida na página atual' },
    {
      label: missingCogsCount > 0 ? 'CMV (parcial)' : 'CMV',
      amount: -cogs,
      kind: 'cost',
      note: missingCogsCount > 0 ? `${missingCogsCount} SKU(s) sem CMV cadastrado` : 'Custo dos produtos vendidos',
    },
    { label: 'Tarifas ML', amount: -fees, kind: 'cost', note: 'Comissões e tarifas do marketplace' },
    { label: 'Frete', amount: -shipping, kind: 'cost', note: 'Frete declarado por conta do vendedor' },
    { label: 'Impostos', amount: -taxes, kind: 'cost', note: 'Alíquota aplicada conforme perfil' },
    { label: 'Pré-Ads', amount: preAds, kind: 'subtotal', note: 'Capacidade máxima antes de mídia' },
    { label: 'Ads', amount: -adsSpend, kind: 'cost', note: 'Gasto efetivo em Product Ads' },
    { label: 'Sobra pós-Ads', amount: postAds, kind: 'subtotal', note: 'Contribuição final sobre os custos declarados' },
  ]

  let running = 0
  const baseData: number[] = []
  const visibleData: Array<{ value: number; step: Step; itemStyle: Record<string, unknown> }> = []

  for (const step of steps) {
    if (step.kind === 'total') {
      baseData.push(0)
      visibleData.push({
        value: Math.max(0, step.amount),
        step,
        itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] },
      })
      running = step.amount
    } else if (step.kind === 'subtotal') {
      const start = Math.min(0, step.amount)
      baseData.push(start)
      visibleData.push({
        value: Math.abs(step.amount),
        step,
        itemStyle: {
          color: step.amount >= 0 ? pal.profit : pal.loss,
          borderRadius: [4, 4, 0, 0],
        },
      })
      running = step.amount
    } else {
      const next = running + step.amount
      baseData.push(Math.min(running, next))
      visibleData.push({
        value: Math.abs(step.amount),
        step,
        itemStyle: { color: step.label.includes('Ads') ? pal.media : pal.loss, borderRadius: 4 },
      })
      running = next
    }
  }

  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const arr = Array.isArray(input) ? input : [input]
        const idx = (arr[arr.length - 1] as { dataIndex?: number })?.dataIndex ?? 0
        const step = steps[idx]
        if (!step) return ''
        const share = netRev > 0 ? ((Math.abs(step.amount) / netRev) * 100).toFixed(1) : null
        return formatRichTooltip({
          title: step.label,
          subtitle: step.note,
          rows: [
            {
              label: 'Valor acumulado',
              value: formatMoney(step.amount.toFixed(2), currency),
              tone: step.amount < 0 ? 'negative' : 'positive',
            },
            ...(share
              ? [{ label: '% da Receita líquida', value: `${share.replace('.', ',')}%`, tone: 'neutral' as const }]
              : []),
          ],
        })
      },
    },
    grid: { left: 12, right: 16, top: 26, bottom: 20, containLabel: true },
    xAxis: {
      type: 'category',
      data: steps.map((s) => s.label),
      axisLabel: { color: pal.muted, fontSize: 12, interval: 0, width: 72, overflow: 'break' },
      axisLine: { lineStyle: { color: pal.axis } },
    },
    yAxis: {
      type: 'value',
      axisLabel: {
        color: pal.muted,
        fontSize: 12,
        formatter: (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)),
      },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series: [
      {
        type: 'bar',
        stack: 'bridge',
        silent: true,
        tooltip: { show: false },
        itemStyle: { color: 'transparent' },
        data: baseData,
      },
      {
        name: 'Composição',
        type: 'bar',
        stack: 'bridge',
        barMaxWidth: 42,
        label: {
          show: true,
          position: 'top',
          color: pal.ink,
          fontSize: 12,
          formatter: (p: { dataIndex: number }) => {
            const st = steps[p.dataIndex]
            if (!st) return ''
            const v = Math.round(st.amount)
            const abs = Math.abs(v)
            const prefix = st.kind === 'cost' ? '−' : v < 0 ? '−' : ''
            return abs >= 1000 ? `${prefix}${(abs / 1000).toFixed(1)}k` : `${prefix}${abs}`
          },
        },
        data: visibleData,
      },
    ],
  }
}

/**
 * Gráfico Lollipop de Gargalos de Conversão e Visitas (DataVizProject Lollipop Chart).
 * Foca nos SKUs com maior volume de visitas para destacar conversão e tendência em p.p.
 */
export function skuConversionLollipopOption(
  items: SkuPortfolioItem[],
  currency: string,
): EChartsOption {
  const pal = dvpPalette()
  const ranked = items
    .filter((item) => item.visits != null && item.visits > 0 && toNum(item.conversion_percent) != null)
    .sort((a, b) => (b.visits ?? 0) - (a.visits ?? 0))
    .slice(0, 12)

  const categories = ranked.map((item) => item.sku)
  const convValues = ranked.map((item) => {
    const conv = toNum(item.conversion_percent) ?? 0
    const delta = toNum(item.conversion_delta_pp) ?? 0
    const color = delta < -0.2 ? pal.loss : delta > 0.2 ? pal.profit : pal.revenue
    return { item, conv, delta, color }
  })

  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const list = Array.isArray(input) ? input : [input]
        const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0
        const entry = convValues[idx]
        if (!entry) return ''
        const { item, conv, delta } = entry
        return formatRichTooltip({
          title: item.sku,
          subtitle: item.display_name,
          rows: [
            {
              label: 'Taxa de conversão',
              value: formatPercent(conv.toFixed(2), { decimals: 2 }),
              tone: delta < 0 ? 'negative' : 'positive',
              dotColor: entry.color,
            },
            {
              label: 'Variação',
              value:
                item.conversion_delta_pp != null
                  ? `${delta > 0 ? '+' : ''}${delta.toFixed(2).replace('.', ',')} p.p.`
                  : 'Sem histórico',
              tone: delta < 0 ? 'negative' : delta > 0 ? 'positive' : 'neutral',
            },
            { label: 'Visitas no recorte', value: formatInteger(item.visits ?? 0), tone: 'info' },
            { label: 'Unidades vendidas', value: formatInteger(item.units_sold), tone: 'neutral' },
            {
              label: 'Receita líquida',
              value: item.net_revenue ? formatMoney(item.net_revenue, currency) : 'Indisponível',
              tone: 'neutral',
            },
          ],
          footer: 'Clique no SKU para analisar visitas e otimizar anúncio',
        })
      },
    },
    grid: { left: 12, right: 44, top: 16, bottom: 26, containLabel: true },
    xAxis: {
      type: 'value',
      name: 'Taxa de conversão (%)',
      nameLocation: 'middle',
      nameGap: 24,
      min: 0,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: { color: pal.muted, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: categories,
      axisLabel: { color: pal.ink, fontSize: 12, width: 110, overflow: 'truncate' },
      axisLine: { lineStyle: { color: pal.axis } },
    },
    series: [
      {
        name: 'Haste',
        type: 'bar',
        barWidth: 3,
        data: convValues.map((e) => ({
          sku: e.item.sku,
          raw: e.item,
          value: e.conv,
          itemStyle: { color: alpha(e.color, 0.55), borderRadius: 2 },
        })),
      },
      {
        name: 'Conversão',
        type: 'scatter',
        symbolSize: 13,
        emphasis: { scale: 1.35 },
        label: {
          show: true,
          position: 'right',
          distance: 8,
          color: pal.muted,
          fontSize: 12,
          formatter: (p: { dataIndex: number }) => {
            const entry = convValues[p.dataIndex]
            return entry ? `${entry.conv.toFixed(1).replace('.', ',')}%` : ''
          },
        },
        data: convValues.map((e) => ({
          sku: e.item.sku,
          raw: e.item,
          value: e.conv,
          itemStyle: { color: e.color, borderColor: pal.surface, borderWidth: 1.5 },
        })),
      },
    ],
  }
}

/**
 * Treemap Financeiro de Concentração de Receita & Rentabilidade (DataVizProject Treemap).
 */
export function skuContributionTreemapOption(
  items: SkuPortfolioItem[],
  currency: string,
): EChartsOption {
  const pal = dvpPalette()
  const colors = signalColors()
  const ranked = items
    .filter((item) => (toNum(item.net_revenue) ?? 0) > 0)
    .sort((a, b) => (toNum(b.net_revenue) ?? 0) - (toNum(a.net_revenue) ?? 0))
    .slice(0, 20)

  const totalRev = ranked.reduce((acc, item) => acc + (toNum(item.net_revenue) ?? 0), 0)

  return {
    tooltip: {
      trigger: 'item',
      formatter: (input: unknown) => {
        const raw = (input as { data?: { raw?: SkuPortfolioItem } })?.data?.raw
        if (!raw) return ''
        const rev = toNum(raw.net_revenue) ?? 0
        const share = totalRev > 0 ? ((rev / totalRev) * 100).toFixed(1) : null
        return buildSkuTooltip(
          raw,
          currency,
          share ? `${share.replace('.', ',')}% da receita exibida · Clique para abrir SKU` : 'Clique para abrir SKU',
        )
      },
    },
    series: [
      {
        name: 'Receita por SKU',
        type: 'treemap',
        top: 8,
        bottom: 8,
        left: 8,
        right: 8,
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        itemStyle: {
          borderColor: pal.surface,
          borderWidth: 2,
          gapWidth: 2,
          borderRadius: 4,
        },
        label: {
          show: true,
          fontSize: 12,
          fontWeight: 600,
          color: chartPaletteMode() === 'dark' ? PALETTE_LIGHT.n900 : PALETTE_LIGHT.tooltipInk,
          formatter: (p: unknown) => {
            const entry = p as { name?: string; value?: unknown }
            return `${entry.name ?? ''}\n${formatMoney(Number(entry.value ?? 0).toFixed(2), currency)}`
          },
        },
        data: ranked.map((item) => ({
          name: item.sku,
          sku: item.sku,
          raw: item,
          value: toNum(item.net_revenue) ?? 0,
          itemStyle: {
            color: colors[item.signal],
          },
        })),
      },
    ],
  }
}

export type SkuStorySummary = {
  profitFinding: string
  profitActionSku: string | null
  profitActionLabel: string
  flowFinding: string
  flowActionSku: string | null
  flowActionLabel: string
}

/**
 * Gera achados objetivos orientados a resultado para o Storytelling da carteira de SKUs.
 */
export function summarizeSkuStory(
  items: SkuPortfolioItem[],
  totals: SkuTotals,
  currency: string,
): SkuStorySummary {
  const deficitSkus = items
    .filter((i) => (toNum(i.spend_above_break_even) ?? 0) > 0)
    .sort((a, b) => (toNum(b.spend_above_break_even) ?? 0) - (toNum(a.spend_above_break_even) ?? 0))
  const topLeader = [...items]
    .filter((i) => (toNum(i.contribution_after_ads) ?? 0) > 0)
    .sort((a, b) => (toNum(b.contribution_after_ads) ?? 0) - (toNum(a.contribution_after_ads) ?? 0))[0]

  const aboveCapTotal = toNum(totals.spend_above_break_even) ?? 0
  let profitFinding = `${items.length} SKUs exibidos nesta página · TACOS médio de ${formatPercent(totals.tacos_percent)}.`
  let profitActionSku: string | null = topLeader?.sku ?? null
  let profitActionLabel = topLeader ? `Simular preço de ${topLeader.sku}` : 'Abrir simulador'

  if (deficitSkus.length > 0 && aboveCapTotal > 0) {
    const worst = deficitSkus[0]
    profitFinding = `${totals.skus_above_capacity} SKU(s) gastam ${formatMoney(totals.spend_above_break_even, currency)} acima da capacidade pré-Ads — ${worst.sku} lidera o dreno.`
    profitActionSku = worst.sku
    profitActionLabel = `Simular ajuste em ${worst.sku}`
  } else if (topLeader) {
    profitFinding = `${topLeader.sku} lidera a geração de caixa pós-Ads (${formatMoney(topLeader.contribution_after_ads, currency)}) com margem de ${formatPercent(topLeader.contribution_margin_percent)}.`
  }

  const convBottleneck = [...items]
    .filter((i) => (i.visits ?? 0) >= 50 && (toNum(i.conversion_delta_pp) ?? 0) < 0)
    .sort((a, b) => (b.visits ?? 0) - (a.visits ?? 0))[0]
  const missingCogs = totals.missing_cogs_count ?? 0

  let flowFinding = `Contribuição pós-Ads do recorte em ${formatMoney(totals.contribution_after_ads, currency)} (margem ${formatPercent(totals.contribution_margin_percent)}).`
  let flowActionSku: string | null = convBottleneck?.sku ?? topLeader?.sku ?? null
  let flowActionLabel = convBottleneck ? `Inspecionar conversão de ${convBottleneck.sku}` : 'Ver composição detalhada'

  if (missingCogs > 0) {
    flowFinding = `${missingCogs} SKU(s) ainda sem CMV unitário cadastrado — a cascata financeira mostra apenas os custos declarados até aqui.`
    flowActionLabel = 'Completar custos (CMV)'
    flowActionSku = null
  } else if (convBottleneck) {
    flowFinding = `${convBottleneck.sku} recebeu ${formatInteger(convBottleneck.visits ?? 0)} visitas com queda de ${formatPercent(convBottleneck.conversion_delta_pp ?? null)} na conversão.`
  }

  return {
    profitFinding,
    profitActionSku,
    profitActionLabel,
    flowFinding,
    flowActionSku,
    flowActionLabel,
  }
}

export { formatMultiple }
