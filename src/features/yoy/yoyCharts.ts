import type { EChartsOption } from 'echarts'
import { alpha, dvpPalette, formatRichTooltip, type ThemeMode, type TooltipDetailRow } from '../../lib/chartTheme'
import { formatInteger, formatMoney, formatPercent } from '../../lib/format'
import type {
  YoYGoalSimulationResult,
  YoYSeriesPoint,
  YoYSkuRow,
  YoYWaterfallStep,
} from './types'

function fmtBrl(value: number): string {
  return formatMoney(value.toFixed(2), 'BRL')
}

function fmtPct(value: number, signed = true): string {
  return formatPercent(value.toFixed(1), { decimals: 1, signed })
}

function compactMoney(value: number): string {
  const abs = Math.abs(value)
  const sign = value < 0 ? '−' : ''
  if (abs >= 1_000_000) return `${sign}R$ ${(abs / 1_000_000).toFixed(1).replace('.', ',')}M`
  if (abs >= 1_000) return `${sign}R$ ${(abs / 1_000).toFixed(0)}k`
  return `${sign}R$ ${Math.round(abs)}`
}

/**
 * Evolução temporal YoY: Período atual (sólido) × Base do ano anterior (tracejado)
 * + projeção de ritmo linear quando no modo Mês Civil + Ritmo.
 */
export function buildYoYEvolutionOption(params: {
  points: YoYSeriesPoint[]
  priorYear: number
  hasCurrent: boolean
  mode: 'same_window' | 'month_run_rate' | 'quarterly_seasonal'
  themeMode: ThemeMode
}): EChartsOption {
  const pal = dvpPalette(params.themeMode)
  const labels = params.points.map((p) => (p.isSeasonalPeak && params.mode === 'quarterly_seasonal' ? `${p.label} ★` : p.label))
  const hasProjection = params.points.some((p) => p.projectedRevenue !== null)

  const series: EChartsOption['series'] = [
    {
      name: `Base ${params.priorYear}`,
      type: params.mode === 'quarterly_seasonal' ? 'bar' : 'line',
      data: params.points.map((p) => p.priorRevenue),
      smooth: 0.25,
      symbol: 'circle',
      symbolSize: 5,
      barMaxWidth: 28,
      itemStyle: {
        color: params.mode === 'quarterly_seasonal' ? alpha(pal.neutral, 0.35) : pal.neutral,
        borderRadius: params.mode === 'quarterly_seasonal' ? [4, 4, 0, 0] : 0,
      },
      lineStyle: { color: pal.neutral, width: 2, type: 'dashed' },
    },
  ]

  if (params.hasCurrent) {
    series.push({
      name: 'Período atual',
      type: params.mode === 'quarterly_seasonal' ? 'bar' : 'line',
      data: params.points.map((p) => p.currentRevenue),
      smooth: 0.25,
      symbol: 'circle',
      symbolSize: 6,
      barMaxWidth: 28,
      itemStyle: {
        color: pal.revenue,
        borderRadius: params.mode === 'quarterly_seasonal' ? [4, 4, 0, 0] : 0,
      },
      lineStyle: { color: pal.revenue, width: 2.5 },
      areaStyle:
        params.mode === 'quarterly_seasonal'
          ? undefined
          : {
              color: {
                type: 'linear',
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: alpha(pal.revenue, 0.22) },
                  { offset: 1, color: alpha(pal.revenue, 0.01) },
                ],
              },
            },
    })
  }

  if (hasProjection) {
    series.push({
      name: 'Ritmo projetado',
      type: 'line',
      data: params.points.map((p) => p.projectedRevenue),
      smooth: false,
      symbol: 'none',
      itemStyle: { color: pal.profitSoft },
      lineStyle: { color: pal.profitSoft, width: 2, type: 'dotted' },
    })
  }

  return {
    animationDuration: 420,
    animationEasing: 'cubicOut',
    grid: { top: 20, right: 18, bottom: 52, left: 64 },
    legend: {
      bottom: 4,
      left: 'center',
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { color: pal.muted, fontSize: 12 },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: params.mode === 'quarterly_seasonal' ? 'shadow' : 'line' },
      formatter: (input: unknown) => {
        const list = Array.isArray(input) ? input : [input]
        const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0
        const pt = params.points[idx]
        if (!pt) return ''
        const rows: TooltipDetailRow[] = [
          { label: `Base ${params.priorYear}`, value: fmtBrl(pt.priorRevenue), tone: 'neutral' },
        ]
        if (pt.currentRevenue !== null) {
          const delta = pt.currentRevenue - pt.priorRevenue
          const pct = pt.priorRevenue > 0 ? (delta / pt.priorRevenue) * 100 : null
          rows.push({ label: 'Período atual', value: fmtBrl(pt.currentRevenue), tone: 'info' })
          rows.push({
            label: 'Diferença',
            value: `${delta >= 0 ? '+' : ''}${fmtBrl(delta)}${pct !== null ? ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)` : ''}`,
            tone: delta >= 0 ? 'positive' : 'negative',
          })
        }
        if (pt.projectedRevenue !== null) {
          rows.push({ label: 'Ritmo projetado', value: fmtBrl(pt.projectedRevenue), tone: 'positive' })
        }
        rows.push({
          label: `Unidades ${params.priorYear}`,
          value: formatInteger(pt.priorUnits),
          tone: 'neutral',
        })
        return formatRichTooltip({
          title: pt.isSeasonalPeak ? `${pt.label} · Pico sazonal` : pt.label,
          subtitle: params.mode === 'month_run_rate' ? 'Acumulado do mês (run-rate)' : 'Receita bruta Mercado Livre',
          rows,
        })
      },
    },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: pal.axis } },
      axisTick: { show: false },
      axisLabel: { color: pal.muted, fontSize: 12 },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: pal.muted, fontSize: 12, formatter: (v: number) => compactMoney(v) },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series,
  }
}

/**
 * Cascata / Ponte de Variação YoY (DataVizProject Waterfall Chart).
 */
export function buildYoYWaterfallOption(params: {
  steps: YoYWaterfallStep[]
  themeMode: ThemeMode
}): EChartsOption {
  const pal = dvpPalette(params.themeMode)
  let running = 0
  const helpers: number[] = []
  const bars: Array<{ value: number; itemStyle: { color: string; borderRadius: number[] }; step: YoYWaterfallStep }> = []

  for (const step of params.steps) {
    if (step.kind === 'base' || step.kind === 'total') {
      helpers.push(0)
      bars.push({
        value: Math.max(0, step.value),
        step,
        itemStyle: { color: step.kind === 'base' ? pal.neutral : pal.revenue, borderRadius: [0, 4, 4, 0] },
      })
      running = step.value
    } else if (step.value >= 0) {
      helpers.push(Math.max(0, running))
      bars.push({
        value: step.value,
        step,
        itemStyle: { color: pal.profitSoft, borderRadius: [0, 4, 4, 0] },
      })
      running += step.value
    } else {
      const next = running + step.value
      helpers.push(Math.max(0, next))
      bars.push({
        value: Math.abs(step.value),
        step,
        itemStyle: { color: pal.loss, borderRadius: [4, 0, 0, 4] },
      })
      running = next
    }
  }

  return {
    animationDuration: 420,
    animationEasing: 'cubicOut',
    grid: { top: 8, right: 72, bottom: 8, left: 8, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const list = Array.isArray(input) ? input : [input]
        const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0
        const bar = bars[idx]
        if (!bar) return ''
        const step = bar.step
        const rows: TooltipDetailRow[] = [
          {
            label: step.kind === 'delta' ? 'Impacto' : 'Receita bruta',
            value: `${step.kind === 'delta' && step.value >= 0 ? '+' : ''}${fmtBrl(step.value)}`,
            tone: step.kind === 'delta' ? (step.value >= 0 ? 'positive' : 'negative') : 'info',
          },
        ]
        return formatRichTooltip({ title: step.label, subtitle: step.note, rows })
      },
    },
    // Deitada: em pé, os nomes das etapas não cabiam e metade das barras ficava sem dizer o que é.
    yAxis: {
      type: 'category',
      inverse: true,
      data: params.steps.map((s) => s.label),
      axisLine: { lineStyle: { color: pal.axis } },
      axisTick: { show: false },
      axisLabel: { color: pal.muted, fontSize: 12, interval: 0, width: 130, overflow: 'break' },
    },
    xAxis: {
      type: 'value',
      axisLabel: { color: pal.muted, fontSize: 12, formatter: (v: number) => compactMoney(v) },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series: [
      {
        name: 'Base',
        type: 'bar',
        stack: 'wf',
        silent: true,
        itemStyle: { color: 'transparent' },
        emphasis: { itemStyle: { color: 'transparent' } },
        data: helpers,
      },
      {
        name: 'Valor',
        type: 'bar',
        stack: 'wf',
        barMaxWidth: 24,
        // O sinal escrito: verde e vermelho sozinhos não se separam para quem é daltônico.
        label: {
          show: true, position: 'right', color: pal.ink, fontSize: 12,
          formatter: (p: { dataIndex: number }) => { const { step } = bars[p.dataIndex]; return `${step.kind === 'delta' && step.value > 0 ? '+' : ''}${compactMoney(step.value)}` },
        },
        data: bars,
      },
    ],
  }
}

/**
 * Matriz interativa de SKUs (Bubble Chart): Receita 2025 × Receita Atual / Δ%
 * Clique em qualquer bolha abre o SkuDetailDrawer.
 */
export function buildYoYSkuMatrixOption(params: {
  skus: YoYSkuRow[]
  priorYear: number
  hasCurrent: boolean
  themeMode: ThemeMode
}): EChartsOption {
  const pal = dvpPalette(params.themeMode)
  const sample = params.skus.slice(0, 60)
  const colors: Record<YoYSkuRow['quadrant'], string> = {
    alavanca: pal.profitSoft,
    recuperacao: pal.media,
    churn_risco: pal.loss,
    oportunidade: pal.revenue,
  }
  const labels: Record<YoYSkuRow['quadrant'], string> = {
    alavanca: 'Alavanca / Líder',
    recuperacao: 'Recuperação',
    churn_risco: 'Risco / Sem giro',
    oportunidade: 'Novo / Oportunidade',
  }

  const maxRev = Math.max(1000, ...sample.map((s) => Math.max(s.priorRevenue, s.currentRevenue)))
  const groups = (['alavanca', 'recuperacao', 'churn_risco', 'oportunidade'] as YoYSkuRow['quadrant'][]).map((q) => ({
    name: labels[q],
    type: 'scatter' as const,
    itemStyle: { color: colors[q], borderColor: pal.surface, borderWidth: 1.5 },
    data: sample
      .filter((s) => s.quadrant === q)
      .map((s) => {
        const refSize = Math.max(s.priorRevenue, s.currentRevenue, 100)
        const symbolSize = Math.max(10, Math.min(34, Math.sqrt(refSize / maxRev) * 34))
        return {
          name: s.sku,
          value: [s.priorRevenue, params.hasCurrent ? s.currentRevenue : s.priorUnits],
          symbolSize,
          skuRow: s,
        }
      }),
  })).filter((g) => g.data.length > 0)

  return {
    animationDuration: 420,
    animationEasing: 'cubicOut',
    grid: { top: 20, right: 20, bottom: 72, left: 68 },
    legend: {
      bottom: 4,
      left: 'center',
      icon: 'circle',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: pal.muted, fontSize: 12 },
    },
    tooltip: {
      trigger: 'item',
      formatter: (input: unknown) => {
        const s = (input as { data?: { skuRow?: YoYSkuRow } })?.data?.skuRow
        if (!s) return ''
        const rows: TooltipDetailRow[] = [
          { label: `Receita ${params.priorYear}`, value: fmtBrl(s.priorRevenue), tone: 'neutral' },
          { label: `Unidades ${params.priorYear}`, value: formatInteger(s.priorUnits), tone: 'neutral' },
        ]
        if (params.hasCurrent) {
          rows.push({ label: 'Receita atual', value: fmtBrl(s.currentRevenue), tone: 'info' })
          if (s.deltaPct !== null) {
            rows.push({
              label: 'Variação YoY',
              value: fmtPct(s.deltaPct, true),
              tone: s.deltaPct >= 0 ? 'positive' : 'negative',
            })
          }
        }
        rows.push({
          label: 'CMV cadastrado',
          value: s.hasCogs ? 'Sim' : 'Pendente',
          tone: s.hasCogs ? 'positive' : 'warning',
        })
        return formatRichTooltip({
          title: s.sku,
          subtitle: `${s.brand} · Clique para abrir detalhes`,
          rows,
        })
      },
    },
    xAxis: {
      type: 'value',
      name: `Receita ${params.priorYear} (R$)`,
      nameLocation: 'middle',
      nameGap: 28,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: { color: pal.muted, fontSize: 12, formatter: (v: number) => compactMoney(v) },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    yAxis: {
      type: 'value',
      name: params.hasCurrent ? 'Atual (R$)' : `Unid. ${params.priorYear}`,
      nameTextStyle: { color: pal.muted, fontSize: 12 },
      axisLabel: {
        color: pal.muted,
        fontSize: 12,
        formatter: (v: number) => (params.hasCurrent ? compactMoney(v) : formatInteger(v)),
      },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series: groups,
  }
}

/**
 * Curva mensal do Simulador de Meta Anual respeitando a sazonalidade real de 2025.
 */
export function buildYoYSimulatorOption(params: {
  simulation: YoYGoalSimulationResult
  themeMode: ThemeMode
}): EChartsOption {
  const pal = dvpPalette(params.themeMode)
  const sim = params.simulation

  return {
    animationDuration: 360,
    animationEasing: 'cubicOut',
    grid: { top: 20, right: 16, bottom: 52, left: 66 },
    legend: {
      bottom: 4,
      left: 'center',
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { color: pal.muted, fontSize: 12 },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (input: unknown) => {
        const list = Array.isArray(input) ? input : [input]
        const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0
        const m = sim.monthlyPlan[idx]
        if (!m) return ''
        return formatRichTooltip({
          title: m.isSeasonalPeak ? `${m.label} · Pico sazonal` : m.label,
          subtitle: `Peso sazonal: ${m.priorSharePct.toFixed(1)}% do ano`,
          rows: [
            { label: `Realizado ${sim.priorYear}`, value: fmtBrl(m.priorRevenue), tone: 'neutral' },
            { label: 'Meta simulada', value: fmtBrl(m.targetRevenue), tone: 'info' },
            { label: 'Ritmo diário', value: fmtBrl(m.targetDailyAvg), tone: 'positive' },
            { label: 'Unidades estimadas', value: formatInteger(m.targetUnits), tone: 'neutral' },
            { label: 'Teto Ads (planej.)', value: fmtBrl(m.targetAdsBudget), tone: 'warning' },
          ],
        })
      },
    },
    xAxis: {
      type: 'category',
      data: sim.monthlyPlan.map((m) => (m.isSeasonalPeak ? `${m.label} ★` : m.label)),
      axisLine: { lineStyle: { color: pal.axis } },
      axisTick: { show: false },
      axisLabel: { color: pal.muted, fontSize: 12 },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: pal.muted, fontSize: 12, formatter: (v: number) => compactMoney(v) },
      splitLine: { lineStyle: { color: pal.grid } },
    },
    series: [
      {
        name: `Base ${sim.priorYear}`,
        type: 'bar',
        barMaxWidth: 20,
        itemStyle: { color: alpha(pal.neutral, 0.38), borderRadius: [4, 4, 0, 0] },
        data: sim.monthlyPlan.map((m) => m.priorRevenue),
      },
      {
        name: 'Meta simulada',
        type: 'bar',
        barMaxWidth: 20,
        itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] },
        data: sim.monthlyPlan.map((m) => m.targetRevenue),
      },
    ],
  }
}
