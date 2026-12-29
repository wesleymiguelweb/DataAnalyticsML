import type { EChartsOption } from 'echarts'
import { dvpPalette, formatRichTooltip, type TooltipDetailRow } from '../lib/chartTheme'
import { formatInteger, formatMoney, formatMultiple } from '../lib/format'

export type FunnelStageInput = {
  label: string
  value: number | null
  rateLabel?: string
  rateValue?: string | null
  hint?: string
}

/**
 * Etapas da mídia (impressões, cliques, vendas) em barras na mesma escala. O desenho de funil precisa de largura mínima
 * para caber texto e fazia 62 mil cliques parecerem um terço de 34 milhões de impressões. Só entram etapas em que cada
 * uma é parte da anterior.
 */
export function buildAdsFunnelOption(params: {
  stages: FunnelStageInput[]
  footer?: string | null
}): EChartsOption {
  const pal = dvpPalette()
  const valid = params.stages.filter((s): s is FunnelStageInput & { value: number } => s.value != null && s.value > 0)
  return {
    tooltip: {
      trigger: 'item',
      formatter: (input: unknown) => {
        const stage = valid[(input as { dataIndex?: number })?.dataIndex ?? 0]
        if (!stage) return ''
        const rows: TooltipDetailRow[] = [{ label: 'Volume', value: formatInteger(stage.value), tone: 'info' }]
        if (stage.rateLabel && stage.rateValue) rows.push({ label: stage.rateLabel, value: stage.rateValue, tone: 'positive' })
        return formatRichTooltip({ title: stage.label, subtitle: stage.hint, rows, footer: params.footer ?? null })
      },
    },
    grid: { left: 8, right: 196, top: 4, bottom: 4, containLabel: true },
    xAxis: { type: 'value', show: false },
    yAxis: { type: 'category', inverse: true, data: valid.map((s) => s.label), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: pal.muted, fontSize: 12 } },
    series: [{
      name: 'Etapas', type: 'bar', barMaxWidth: 20, barMinHeight: 2, itemStyle: { color: pal.revenue, borderRadius: [0, 4, 4, 0] }, data: valid.map((s) => s.value),
      label: {
        show: true, position: 'right', color: pal.ink, fontSize: 12,
        formatter: (p: unknown) => { const s = valid[(p as { dataIndex: number }).dataIndex]; return `${formatInteger(s.value)}${s.rateValue ? ` · ${s.rateValue} ${s.rateLabel ?? ''}`.trimEnd() : ''}` },
      },
    }],
  }
}

export type InvestBillingPoint = {
  label: string
  spend: number | null
  revenue: number | null
  roas?: number | null
  clicks?: number | null
  impressions?: number | null
  orders?: number | null
}

/**
 * Gráfico comparativo Investimento vs. Faturamento + Linha de ROAS (DataVizProject Grouped Bar + Line).
 */
export function buildInvestVsBillingOption(params: {
  points: InvestBillingPoint[]
  currency?: string
  spendLabel?: string
  revenueLabel?: string
  footer?: string | null
}): EChartsOption {
  const pal = dvpPalette()
  const currency = params.currency ?? 'BRL'
  const points = params.points
  const hasRoas = points.some((p) => p.roas != null)

  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const list = Array.isArray(input) ? input : [input]
        const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0
        const pt = points[idx]
        if (!pt) return ''
        const rows: TooltipDetailRow[] = [
          {
            label: params.revenueLabel ?? 'Receita de Ads',
            value: pt.revenue == null ? 'Indisponível' : formatMoney(pt.revenue.toFixed(2), currency),
            tone: 'positive',
            dotColor: pal.revenue,
          },
          {
            label: params.spendLabel ?? 'Investimento Ads',
            value: pt.spend == null ? 'Indisponível' : formatMoney(pt.spend.toFixed(2), currency),
            tone: 'warning',
            dotColor: pal.media,
          },
        ]
        if (pt.roas != null) {
          rows.push({
            label: 'ROAS',
            value: formatMultiple(pt.roas.toFixed(2)),
            tone: pt.roas >= 3 ? 'positive' : 'neutral',
            dotColor: pal.efficiency,
          })
        }
        if (pt.impressions != null) {
          rows.push({ label: 'Impressões', value: formatInteger(pt.impressions), tone: 'neutral' })
        }
        if (pt.clicks != null) {
          rows.push({ label: 'Cliques', value: formatInteger(pt.clicks), tone: 'neutral' })
        }
        if (pt.orders != null) {
          rows.push({ label: 'Pedidos Ads', value: formatInteger(pt.orders), tone: 'neutral' })
        }
        return formatRichTooltip({
          title: pt.label,
          rows,
          footer: params.footer ?? null,
        })
      },
    },
    legend: {
      bottom: 0,
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: pal.muted, fontSize: 12 },
    },
    grid: { left: 12, right: hasRoas ? 48 : 16, top: 20, bottom: 42, containLabel: true },
    xAxis: {
      type: 'category',
      data: points.map((p) => p.label),
      axisLabel: { color: pal.muted, fontSize: 12, rotate: points.length > 8 ? 22 : 0 },
      axisLine: { lineStyle: { color: pal.axis } },
    },
    yAxis: [
      {
        type: 'value',
        axisLabel: {
          color: pal.muted,
          fontSize: 12,
          formatter: (v: number) =>
            Math.abs(v) >= 1000
              ? `${currency === 'BRL' ? 'R$ ' : ''}${(v / 1000).toFixed(0)}k`
              : `${currency === 'BRL' ? 'R$ ' : ''}${v}`,
        },
        splitLine: { lineStyle: { color: pal.grid } },
      },
      ...(hasRoas
        ? [
            {
              type: 'value' as const,
              axisLabel: { color: pal.muted, fontSize: 12, formatter: (v: number) => `${v}x` },
              splitLine: { show: false },
            },
          ]
        : []),
    ],
    series: [
      {
        name: params.revenueLabel ?? 'Receita de Ads',
        type: 'bar',
        barMaxWidth: 24,
        itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] },
        data: points.map((p) => p.revenue),
      },
      {
        name: params.spendLabel ?? 'Investimento Ads',
        type: 'bar',
        barMaxWidth: 24,
        itemStyle: { color: pal.media, borderRadius: [4, 4, 0, 0] },
        data: points.map((p) => p.spend),
      },
      ...(hasRoas
        ? [
            {
              name: 'ROAS',
              type: 'line' as const,
              yAxisIndex: 1,
              smooth: 0.25,
              symbolSize: 7,
              lineStyle: { width: 2.5, color: pal.efficiency },
              itemStyle: { color: pal.efficiency },
              data: points.map((p) => p.roas ?? null),
            },
          ]
        : []),
    ],
  }
}
