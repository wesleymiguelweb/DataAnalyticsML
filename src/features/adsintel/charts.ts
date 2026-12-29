import type { EChartsOption } from 'echarts'
import { escapeHtml, formatDecimal, formatMoney } from '../../lib/format'
import type { Panel } from './schema'

import { C, alpha, seriesOf } from '../../lib/chartTheme'
/** Opções ECharts da inteligência de anúncios. Funções puras: o gráfico só desenha o que o servidor já calculou. */
// Getters: `C` só conhece o tema na hora de desenhar. Constante lida ao carregar o arquivo ficava presa no tema claro.
const T = {
  get ink() { return C.n800 },
  get axis() { return C.n500 },
  get grid() { return C.n100 },
  get tooltip() { return { backgroundColor: C.tooltipBg, borderWidth: 0, textStyle: { color: C.tooltipInk, fontSize: 12 } } },
}
/** Em nuvem de pontos qualquer par de cores fica lado a lado e só três se separam sempre: a forma do ponto completa. */
const CLUSTER_SYMBOLS = ['circle', 'triangle', 'diamond', 'rect', 'roundRect', 'pin'] as const

const pt = (value: number, places = 1) => value.toFixed(places).replace('.', ',')

/** Concentração: quanto da receita e do gasto está nos primeiros X% de anúncios (ordem: maior receita primeiro). */
export function paretoOption(curve: NonNullable<Panel['concentration']['curve']>): EChartsOption {
  const line = (key: 'revenue_pct' | 'spend_pct') => [[0, 0], ...curve.map((p) => [p.ads_pct, p[key]])]
  return {
    tooltip: {
      ...T.tooltip, trigger: 'axis',
      formatter: (input: unknown) => {
        const first = (Array.isArray(input) ? input : [input])[0] as { value?: [number, number] }
        const x = first?.value?.[0]
        const point = curve.find((p) => p.ads_pct === x)
        if (!point) return ''
        return `Os ${pt(point.ads_pct)}% anúncios com mais receita<br/>concentram ${pt(point.revenue_pct)}% da receita<br/>e ${pt(point.spend_pct)}% do gasto`
      },
    },
    legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 12, right: 18, top: 16, bottom: 44, containLabel: true },
    xAxis: {
      type: 'value', min: 0, max: 100, name: '% dos anúncios (do que mais para o que menos fatura)', nameLocation: 'middle', nameGap: 28,
      nameTextStyle: { color: T.axis, fontSize: 12 }, axisLabel: { color: T.axis, fontSize: 12, formatter: '{value}%' }, splitLine: { lineStyle: { color: T.grid } },
    },
    yAxis: { type: 'value', min: 0, max: 100, axisLabel: { color: T.axis, fontSize: 12, formatter: '{value}%' }, splitLine: { lineStyle: { color: T.grid } } },
    series: [
      { name: 'Receita acumulada', type: 'line', showSymbol: false, smooth: false, data: line('revenue_pct'), lineStyle: { width: 2, color: C.s1 }, itemStyle: { color: C.s1 }, areaStyle: { color: alpha(C.s1, 0.1) } },
      { name: 'Gasto acumulado', type: 'line', showSymbol: false, smooth: false, data: line('spend_pct'), lineStyle: { width: 2, color: C.s3 }, itemStyle: { color: C.s3 } },
      { name: 'Se todos fossem iguais', type: 'line', showSymbol: false, data: [[0, 0], [100, 100]], lineStyle: { width: 1, type: 'dashed', color: T.axis }, itemStyle: { color: T.axis }, silent: true },
    ],
  }
}

/** Por que o ROAS de cada campanha difere do da conta: três efeitos que se multiplicam (conversão, ticket, custo por clique). */
export function factorsOption(campaigns: Panel['campaigns']): EChartsOption {
  const rows = campaigns.filter((c) => c.factors).slice(0, 12)
  const names = rows.map((c) => c.campaign)
  const series = (id: 'cvr' | 'ticket' | 'cpc', name: string, color: string) => ({
    name, type: 'bar' as const, barMaxWidth: 12, itemStyle: { color, borderRadius: [0, 3, 3, 0] }, data: rows.map((c) => c.factors?.effects_percent[id] ?? 0),
  })
  return {
    tooltip: {
      ...T.tooltip, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const first = (Array.isArray(input) ? input : [input])[0] as { dataIndex?: number }
        const row = rows[first?.dataIndex ?? 0]
        return row?.factors ? `<strong>${escapeHtml(row.campaign)}</strong><br/>${escapeHtml(row.factors.text)}` : ''
      },
    },
    legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 12, right: 24, top: 16, bottom: 44, containLabel: true },
    xAxis: { type: 'value', name: 'efeito no ROAS contra a conta', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: T.axis, fontSize: 12 },
      axisLabel: { color: T.axis, fontSize: 12, formatter: '{value}%' }, splitLine: { lineStyle: { color: T.grid } } },
    yAxis: { type: 'category', inverse: true, data: names, axisLabel: { color: C.n600, fontSize: 12, width: 150, overflow: 'truncate' } },
    series: [series('cvr', 'Conversão do clique', C.s1), series('ticket', 'Ticket de Ads', C.s2), series('cpc', 'Custo por clique', C.s3)],
  }
}

/** Mapa de perfis: gasto × retorno (escala log), uma cor por grupo; dá para dar zoom e filtrar pela legenda. */
export function profilesOption(profiles: Panel['profiles']): EChartsOption {
  const groups = profiles.groups ?? []
  const points = profiles.points ?? []
  return {
    tooltip: {
      ...T.tooltip, trigger: 'item',
      formatter: (input: unknown) => {
        const data = (input as { data?: { point?: (typeof points)[number] } }).data?.point
        if (!data) return ''
        return [`<strong>${escapeHtml(data.title ?? data.ad_id)}</strong>`, escapeHtml(data.campaign), `Gasto: ${formatMoney(String(data.spend.toFixed(2)))}`,
          `ROAS ajustado: ${data.roas == null ? '—' : pt(data.roas, 2)}`, `Cliques: ${data.clicks}`].join('<br/>')
      },
    },
    // Legenda comum (não "scroll"): os nomes dos perfis são longos e ela quebra em linhas em vez de cortar o nome.
    legend: { bottom: 0, type: 'plain', left: 12, right: 12, itemWidth: 10, itemHeight: 10, itemGap: 16, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 12, right: 20, top: 34, bottom: 118, containLabel: true },
    // A roda do mouse rola a página; o zoom pede Ctrl. Sem isso, passar o mouse pelo gráfico ao rolar dava zoom sem querer
    // e os pontos "sumiam". O ícone do canto desfaz o zoom.
    dataZoom: [
      { type: 'inside', xAxisIndex: 0, zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false },
      { type: 'inside', yAxisIndex: 0, zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false },
    ],
    toolbox: { right: 8, top: 0, itemSize: 14, feature: { restore: { title: 'Desfazer o zoom' } } },
    xAxis: { type: 'log', name: 'Gasto do anúncio (R$, escala log)', nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: T.axis, fontSize: 12 },
      axisLabel: { color: T.axis, fontSize: 12 }, splitLine: { lineStyle: { color: T.grid } }, min: 'dataMin' },
    yAxis: { type: 'log', name: 'ROAS ajustado (escala log)', nameTextStyle: { color: T.axis, fontSize: 12, align: 'left' }, axisLabel: { color: T.axis, fontSize: 12 },
      splitLine: { lineStyle: { color: T.grid } }, min: 'dataMin' },
    series: groups.map((group) => ({
      name: group.label, type: 'scatter' as const, symbolSize: 9, symbol: CLUSTER_SYMBOLS[group.cluster % CLUSTER_SYMBOLS.length],
      itemStyle: { color: seriesOf()[group.cluster % 6], opacity: 0.8, borderColor: C.white, borderWidth: 1 },
      data: points.filter((p) => p.cluster === group.cluster && p.roas != null && p.spend > 0).map((p) => ({ value: [p.spend, p.roas as number], point: p })),
    })),
  }
}

/** Termos dos títulos: ROAS de cada um, com a linha do ROAS da conta como referência. */
export function termsOption(items: Panel['terms']['items'], accountRoas: string | null): EChartsOption {
  const rows = items.filter((i) => i.roas != null).slice(0, 14)
  const reference = accountRoas == null ? null : Number(accountRoas)
  const color = { acima: C.green, abaixo: C.amber, indistinguivel: C.n400, indisponivel: C.n300 } as const
  return {
    tooltip: {
      ...T.tooltip, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const first = (Array.isArray(input) ? input : [input])[0] as { dataIndex?: number }
        const row = rows[first?.dataIndex ?? 0]
        if (!row) return ''
        const ci = row.roas_ci ? `${pt(row.roas_ci[0], 1)} a ${pt(row.roas_ci[1], 1)}` : 'indisponível'
        return [`<strong>${escapeHtml(row.term)}</strong>`, `${row.ads} anúncios · gasto ${formatMoney(row.spend)}`,
          `ROAS ${formatDecimal(row.roas, 2)} (95%: ${ci})`].join('<br/>')
      },
    },
    grid: { left: 12, right: 24, top: 30, bottom: 48, containLabel: true },
    xAxis: {
      type: 'value', name: 'ROAS do termo', nameLocation: 'middle', nameGap: 28, nameTextStyle: { color: T.axis, fontSize: 12 },
      axisLabel: { color: T.axis, fontSize: 12 }, splitLine: { lineStyle: { color: T.grid } },
    },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.term), axisLabel: { color: C.n600, fontSize: 12, width: 130, overflow: 'truncate' } },
    series: [{
      type: 'bar', barMaxWidth: 14,
      data: rows.map((r) => ({ value: Number(r.roas), itemStyle: { color: color[r.signal], borderRadius: [0, 4, 4, 0] } })),
      markLine: reference == null ? undefined : {
        symbol: 'none', label: { formatter: `Conta: ${pt(reference, 1)}`, color: C.n500, fontSize: 12, position: 'start' },
        lineStyle: { color: T.ink, type: 'dashed' }, data: [{ xAxis: reference }],
      },
    }],
  }
}
