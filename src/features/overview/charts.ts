import { compareDecimals, decimalSign } from '../../lib/format'
import { chartLabel, compactMoney, money, percentPoints } from './helpers'
import type { Analysis } from './types'
import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'

/** Opções ECharts do painel de análises. Funções puras: o gráfico só apresenta o que já foi calculado. */
export function buildRevenueChart(analyses: Analysis[]) {
  const pal = dvpPalette()
  const chartable = analyses
    .filter((item) => decimalSign(item.organic_revenue) === 1 || decimalSign(item.current_revenue) === 1)
    .sort((left, right) => compareDecimals(right.total_gross_revenue, left.total_gross_revenue))
    .slice(0, 8)
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: C.tooltipBg,
      borderWidth: 0,
      textStyle: { color: C.tooltipInk, fontSize: 12 },
      formatter: (input: unknown) => {
        const params = Array.isArray(input) ? input : [input]
        const item = chartable[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
        if (!item) return ''
        const total = Number(item.total_gross_revenue || 0)
        const paid = Number(item.current_revenue || 0)
        const paidShare = total > 0 ? `${((paid / total) * 100).toFixed(1).replace('.', ',')}%` : '—'
        return formatRichTooltip({
          title: item.ad_title ?? item.title,
          subtitle:
            [item.sku ? `SKU ${item.sku}` : null, item.campaign_name ?? null].filter(Boolean).join(' · ') || null,
          rows: [
            { label: 'Orgânico', value: money(item.organic_revenue), dotColor: pal.revenue },
            { label: 'Atribuído a Ads', value: `${money(item.current_revenue)} (${paidShare})`, dotColor: pal.profit, tone: 'positive' },
            { label: 'Total declarado', value: money(item.total_gross_revenue), tone: 'info' },
          ],
          footer: item.sku ? 'Clique para abrir o detalhamento do SKU' : null,
        })
      },
    },
    legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 15, right: 15, top: 28, bottom: 62, containLabel: true },
    xAxis: {
      type: 'category',
      data: chartable.map(chartLabel),
      axisLine: { lineStyle: { color: C.n150 } },
      axisLabel: { color: C.n500, fontSize: 12, interval: 0, rotate: chartable.length > 4 ? 28 : 0 },
    },
    yAxis: {
      type: 'value',
      name: 'R$ milhares',
      nameTextStyle: { color: C.n400, fontSize: 12, align: 'left' },
      axisLabel: { color: C.n400, fontSize: 12, formatter: (value: number) => compactMoney(value) },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    series: [
      {
        name: 'Orgânico',
        type: 'bar',
        stack: 'receita',
        data: chartable.map((item) => ({ value: item.organic_revenue, sku: item.sku })),
        itemStyle: { color: pal.revenue },
        barMaxWidth: 34,
      },
      {
        name: 'Atribuído a Ads',
        type: 'bar',
        stack: 'receita',
        data: chartable.map((item) => ({ value: item.current_revenue, sku: item.sku })),
        itemStyle: { color: pal.profit, borderRadius: [5, 5, 0, 0] },
      },
    ],
  }
}

export function buildMarginChart(analyses: Analysis[]) {
  const pal = dvpPalette()
  const chartable = analyses
    .slice()
    .sort((left, right) => compareDecimals(right.current_acos_percent, left.current_acos_percent))
    .slice(0, 6)
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: C.tooltipBg,
      borderWidth: 0,
      textStyle: { color: C.tooltipInk, fontSize: 12 },
      formatter: (input: unknown) => {
        const params = Array.isArray(input) ? input : [input]
        const item = chartable[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
        if (!item) return ''
        const above = compareDecimals(item.current_acos_percent, item.break_even_acos_percent) > 0
        return formatRichTooltip({
          title: item.ad_title ?? item.title,
          subtitle: item.sku
            ? `SKU ${item.sku} · ${item.campaign_name ?? 'Sem campanha'}`
            : (item.campaign_name ?? null),
          rows: [
            {
              label: 'ACOS real',
              value: percentPoints(item.current_acos_percent),
              dotColor: above ? pal.loss : pal.revenue,
              tone: above ? 'negative' : 'info',
            },
            { label: 'Break-even máx.', value: percentPoints(item.break_even_acos_percent), dotColor: pal.media, tone: 'warning' },
            { label: 'Margem pós-Ads', value: percentPoints(item.contribution_margin_percent), dotColor: pal.profit, tone: 'positive' },
          ],
          footer: above
            ? 'Gargalo: ACOS acima do equilíbrio — ajuste lance ou preço'
            : 'Saudável: operando dentro do limite de contribuição',
        })
      },
    },
    legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 12, right: 12, top: 20, bottom: 44, containLabel: true },
    xAxis: {
      type: 'value',
      name: 'pontos percentuais',
      nameTextStyle: { color: C.n400, fontSize: 12 },
      axisLabel: { color: C.n400, fontSize: 12, formatter: (value: number) => `${value.toFixed(0)}%` },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    yAxis: {
      type: 'category',
      data: chartable.map(chartLabel),
      axisLabel: { color: C.n600, fontSize: 12, width: 140, overflow: 'truncate' },
    },
    series: [
      {
        name: 'ACOS real',
        type: 'bar',
        data: chartable.map((item) => {
          const above = compareDecimals(item.current_acos_percent, item.break_even_acos_percent) > 0
          return {
            value: item.current_acos_percent,
            sku: item.sku,
            itemStyle: { color: above ? pal.loss : pal.revenue, borderRadius: [0, 5, 5, 0] },
          }
        }),
        barWidth: 12,
      },
      {
        name: 'Break-even',
        type: 'scatter',
        symbol: 'diamond',
        symbolSize: 12,
        data: chartable.map((item, index) => ({
          value: [item.break_even_acos_percent, index],
          sku: item.sku,
        })),
        itemStyle: { color: pal.media },
      },
    ],
  }
}
