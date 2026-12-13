import { compareDecimals, decimalSign, escapeHtml } from '../../lib/format'
import { chartLabel, compactMoney, money, percentPoints } from './helpers'
import type { Analysis } from './types'

import { C } from '../../lib/chartTheme'
/** Opções ECharts do painel de análises. Funções puras: o gráfico só apresenta o que já foi calculado. */
export function buildRevenueChart(analyses: Analysis[]) {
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
        const total = item.total_gross_revenue
        return [
          `<strong>${escapeHtml(item.ad_title ?? item.title)}</strong>`,
          `SKU: ${escapeHtml(item.sku ?? 'não informado')}`,
          `Campanha: ${escapeHtml(item.campaign_name ?? 'não informada')}`,
          `Orgânico: ${money(item.organic_revenue)}`,
          `Atribuído a Ads: ${money(item.current_revenue)}`,
          `Total declarado: ${money(total)}`,
        ].join('<br/>')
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
        data: chartable.map((item) => item.organic_revenue),
        itemStyle: { color: C.blue },
        barMaxWidth: 34,
      },
      {
        name: 'Atribuído a Ads',
        type: 'bar',
        stack: 'receita',
        data: chartable.map((item) => item.current_revenue),
        itemStyle: { color: C.green, borderRadius: [5, 5, 0, 0] },
      },
    ],
  }
}

export function buildMarginChart(analyses: Analysis[]) {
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
        return [
          `<strong>${escapeHtml(item.ad_title ?? item.title)}</strong>`,
          `SKU: ${escapeHtml(item.sku ?? 'não informado')}`,
          `Anúncio: ${escapeHtml(item.campaign_name ?? 'não informada')}`,
          `ACOS real: ${percentPoints(item.current_acos_percent)}`,
          `Break-even: ${percentPoints(item.break_even_acos_percent)}`,
          `Leitura: ${above ? 'ACOS acima do limite — margem corroída' : 'Dentro do limite de equilíbrio'}`,
        ].join('<br/>')
      },
    },
    legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 12, right: 12, top: 20, bottom: 44, containLabel: true },
    xAxis: {
      type: 'value',
      name: 'pontos percentuais',
      nameTextStyle: { color: C.n400, fontSize: 12 },
      axisLabel: { color: C.n400, formatter: (value: number) => `${value.toFixed(0)}%` },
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
        data: chartable.map((item) => item.current_acos_percent),
        itemStyle: { color: C.blue, borderRadius: [0, 5, 5, 0] },
        barWidth: 10,
      },
      {
        name: 'Break-even',
        type: 'scatter',
        symbol: 'diamond',
        symbolSize: 12,
        data: chartable.map((item, index) => [item.break_even_acos_percent, index]),
        itemStyle: { color: C.amber },
      },
    ],
  }
}
