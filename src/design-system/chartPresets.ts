import type { EChartsOption } from 'echarts'
import { alpha, dvpPalette, formatRichTooltip, type TooltipDetailRow } from '../lib/chartTheme'
import { formatInteger, formatMoney, formatMultiple } from '../lib/format'

export type FunnelStageInput = {
  label: string
  value: number | null
  rateLabel?: string
  rateValue?: string | null
  hint?: string
}

/**
 * Funil de eficiência de mídia (DataVizProject Funnel):
 * Impressões → Cliques → Pedidos/Vendas atribuídas, com taxas de passagem no tooltip.
 */
export function buildAdsFunnelOption(params: {
  stages: FunnelStageInput[]
  footer?: string | null
}): EChartsOption {
  const pal = dvpPalette()
  const valid = params.stages.filter((s): s is FunnelStageInput & { value: number } => s.value != null && s.value > 0)
  const colors = [pal.revenue, pal.efficiency, pal.profitSoft, pal.media]

  return {
    tooltip: {
      trigger: 'item',
      formatter: (input: unknown) => {
        const item = (input as { data?: { stage?: FunnelStageInput; value?: number } })?.data
        const stage = item?.stage
        if (!stage) return ''
        const rows: TooltipDetailRow[] = [
          { label: 'Volume', value: formatInteger(stage.value), tone: 'info' },
        ]
        if (stage.rateLabel && stage.rateValue) {
          rows.push({ label: stage.rateLabel, value: stage.rateValue, tone: 'positive' })
        }
        return formatRichTooltip({
          title: stage.label,
          subtitle: stage.hint,
          rows,
          footer: params.footer ?? null,
        })
      },
    },
    series: [
      {
        name: 'Funil de conversão',
        type: 'funnel',
        left: '6%',
        right: '6%',
        top: 10,
        bottom: 10,
        width: '88%',
        minSize: '18%',
        maxSize: '100%',
        sort: 'descending',
        gap: 6,
        label: {
          show: true,
          position: 'inside',
          color: pal.tooltipInk,
          fontSize: 12,
          fontWeight: 600,
          formatter: (p: unknown) => {
            const item = p as { name?: string; value?: unknown }
            return `${item.name ?? ''}: ${formatInteger(Number(item.value ?? 0))}`
          },
        },
        itemStyle: {
          borderColor: pal.surface,
          borderWidth: 2,
          borderRadius: 4,
        },
        emphasis: {
          label: { fontSize: 13 },
        },
        data: valid.map((stage, idx) => ({
          name: stage.label,
          value: stage.value,
          stage,
          itemStyle: { color: colors[idx % colors.length] },
        })),
      },
    ],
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
            label: params.revenueLabel ?? 'Receita atribuída',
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
              axisLabel: { color: pal.efficiency, fontSize: 12, formatter: (v: number) => `${v}x` },
              splitLine: { show: false },
            },
          ]
        : []),
    ],
    series: [
      {
        name: params.revenueLabel ?? 'Receita atribuída',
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
              areaStyle: { color: alpha(pal.efficiency, 0.08) },
              data: points.map((p) => p.roas ?? null),
            },
          ]
        : []),
    ],
  }
}
