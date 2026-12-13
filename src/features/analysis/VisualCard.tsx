import { Chart } from '../../design-system/Chart'
import type { EChartsOption } from 'echarts'
import { Callout, StatusPill } from '../../design-system/primitives'
import { escapeHtml, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import type { AnalysisVisual } from './schema'


const PALETTE = ['#6366f1', '#22c55e', '#f97316', '#38bdf8', '#a78bfa', '#ef4444']

const KIND_LABEL: Record<string, string> = {
  hbar: 'Ranking',
  bar: 'Comparação',
  pareto: 'Concentração',
  histogram: 'Distribuição',
  scatter: 'Relação',
  funnel: 'Funil',
  waterfall: 'Ponte',
  line: 'Tendência',
  area: 'Tendência',
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function formatValue(unit: string, value: unknown, currency: string): string {
  if (value == null) return '—'
  if (unit === 'currency') return formatMoney(String(value), currency)
  if (unit === 'percent') return formatPercent(String(value))
  if (unit === 'multiple') return formatMultiple(String(value))
  const numeric = asNumber(value)
  if (numeric == null) return String(value)
  return formatInteger(numeric)
}

function axisLabel(unit: string, currency: string) {
  return (value: number) => formatValue(unit, value, currency)
}

function buildOption(visual: AnalysisVisual, currency: string): EChartsOption | null {
  const rows = visual.data
  if (rows.length === 0) return null
  const labels = rows.map((row) => String(row.label ?? ''))
  const tooltipBase = {
    trigger: 'axis' as const,
    confine: true,
    backgroundColor: 'rgba(15, 23, 42, .94)',
    borderWidth: 0,
    textStyle: { color: '#f8fafc', fontSize: 11 },
  }
  const grid = { left: 8, right: 18, top: 18, bottom: 8, containLabel: true }

  if (visual.kind === 'hbar' || visual.kind === 'bar') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const horizontal = visual.kind === 'hbar'
    const categories = horizontal ? labels : labels
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return `<strong>${escapeHtml(String(row.label ?? ''))}</strong><br/>${escapeHtml(formatValue(visual.unit, row.value, currency))}`
        },
      },
      grid: horizontal ? { ...grid, left: 8, right: 64 } : grid,
      xAxis: horizontal
        ? { type: 'value', axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: '#edf1f7' } } }
        : { type: 'category', data: categories, axisLabel: { color: '#64748b', fontSize: 10, interval: 0, rotate: labels.length > 6 ? 24 : 0 } },
      yAxis: horizontal
        ? { type: 'category', data: categories, inverse: true, axisLabel: { color: '#64748b', fontSize: 10, width: 160, overflow: 'truncate' } }
        : { type: 'value', axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: '#edf1f7' } } },
      series: [
        {
          type: 'bar',
          barMaxWidth: 26,
          data: values.map((value) => ({
            value,
            itemStyle: { color: value < 0 ? '#ef4444' : '#6366f1', borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
          })),
          label: {
            show: true,
            position: horizontal ? 'right' : 'top',
            color: '#475569',
            fontSize: 10,
            formatter: (params: unknown) => {
              const entry = params as { dataIndex?: number }
              const row = rows[entry.dataIndex ?? 0]
              return row ? formatValue(visual.unit, row.value, currency) : ''
            },
          },
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'pareto') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const cumulative = rows.map((row) => asNumber(row.cumulative_percent) ?? 0)
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return [
            `<strong>${escapeHtml(String(row.label ?? ''))}</strong>`,
            escapeHtml(formatValue(visual.unit, row.value, currency)),
            `Acumulado: ${escapeHtml(formatPercent(String(row.cumulative_percent ?? '0')))}`,
          ].join('<br/>')
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: '#64748b', fontSize: 10 } },
      grid: { ...grid, bottom: 28 },
      xAxis: { type: 'category', data: labels, axisLabel: { color: '#64748b', fontSize: 10, interval: 0, rotate: labels.length > 5 ? 26 : 0 } },
      yAxis: [
        { type: 'value', axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: '#edf1f7' } } },
        { type: 'value', min: 0, max: 100, axisLabel: { color: '#94a3b8', fontSize: 10, formatter: (value: number) => `${value}%` }, splitLine: { show: false } },
      ],
      series: [
        { name: String(visual.series[0]?.label ?? 'Valor'), type: 'bar', data: values, barMaxWidth: 34, itemStyle: { color: '#6366f1', borderRadius: [4, 4, 0, 0] } },
        { name: 'Acumulado', type: 'line', yAxisIndex: 1, data: cumulative, smooth: true, symbolSize: 6, itemStyle: { color: '#f97316' }, lineStyle: { width: 2 } },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'histogram') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          return row ? `<strong>${escapeHtml(String(row.label ?? ''))}</strong><br/>${escapeHtml(formatInteger(asNumber(row.value) ?? 0))} entidade(s)` : ''
        },
      },
      grid,
      xAxis: { type: 'category', data: labels, axisLabel: { color: '#64748b', fontSize: 10, interval: 0, rotate: labels.length > 5 ? 24 : 0 } },
      yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#94a3b8', fontSize: 10 }, splitLine: { lineStyle: { color: '#edf1f7' } } },
      series: [
        { type: 'bar', data: values, barMaxWidth: 44, itemStyle: { color: '#6366f1', borderRadius: [4, 4, 0, 0] }, label: { show: true, position: 'top', color: '#475569', fontSize: 10 } },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'scatter') {
    const points = rows
      .map((row) => ({ x: asNumber(row.x), y: asNumber(row.y), label: String(row.label ?? '') }))
      .filter((point): point is { x: number; y: number; label: string } => point.x != null && point.y != null)
    if (points.length === 0) return null
    const option = {
      tooltip: {
        ...tooltipBase,
        trigger: 'item' as const,
        formatter: (input: unknown) => {
          const point = (input as { data?: { label?: string; value?: [number, number] } }).data
          if (!point || !point.value) return ''
          return [
            `<strong>${escapeHtml(point.label ?? '')}</strong>`,
            `${escapeHtml(visual.series[0]?.label ?? 'X')}: ${escapeHtml(formatValue(visual.unit, point.value[0], currency))}`,
            `${escapeHtml(visual.series[1]?.label ?? 'Y')}: ${escapeHtml(formatValue(visual.unit, point.value[1], currency))}`,
          ].join('<br/>')
        },
      },
      grid,
      xAxis: {
        type: 'value',
        name: visual.series[0]?.label,
        nameTextStyle: { color: '#94a3b8', fontSize: 10 },
        axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) },
        splitLine: { lineStyle: { color: '#edf1f7' } },
      },
      yAxis: {
        type: 'value',
        name: visual.series[1]?.label,
        nameTextStyle: { color: '#94a3b8', fontSize: 10 },
        axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) },
        splitLine: { lineStyle: { color: '#edf1f7' } },
      },
      series: [
        {
          type: 'scatter',
          symbolSize: 9,
          itemStyle: { color: '#6366f1', opacity: 0.78 },
          data: points.map((point) => ({ value: [point.x, point.y], label: point.label })),
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'funnel') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const option = {
      tooltip: {
        ...tooltipBase,
        trigger: 'item' as const,
        formatter: (input: unknown) => {
          const params = input as { dataIndex?: number }
          const row = rows[params.dataIndex ?? 0]
          if (!row) return ''
          const rate = row.rate_percent == null ? '' : `<br/>Taxa da etapa: ${escapeHtml(formatPercent(String(row.rate_percent)))}`
          return `<strong>${escapeHtml(String(row.label ?? ''))}</strong><br/>${escapeHtml(formatInteger(asNumber(row.value) ?? 0))}${rate}`
        },
      },
      series: [
        {
          type: 'funnel',
          sort: 'none',
          top: 8,
          bottom: 8,
          left: '8%',
          right: '8%',
          minSize: '26%',
          maxSize: '100%',
          gap: 2,
          label: { position: 'inside', color: '#f8fafc', fontSize: 11, formatter: (params: unknown) => String((params as { name?: string }).name ?? '') },
          itemStyle: { borderColor: '#fff', borderWidth: 1 },
          data: rows.map((row, index) => ({
            name: String(row.label ?? ''),
            value: values[index],
            itemStyle: { color: PALETTE[index % PALETTE.length] },
          })),
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'waterfall') {
    const starts = rows.map((row) => asNumber(row.start) ?? 0)
    const ends = rows.map((row) => asNumber(row.end) ?? 0)
    const isTotal = rows.map((row) => row.total === true)
    const bases = rows.map((_, index) => (isTotal[index] ? Math.min(0, ends[index]) : Math.min(starts[index], ends[index])))
    const heights = rows.map((_, index) => (isTotal[index] ? Math.abs(ends[index]) : Math.abs(ends[index] - starts[index])))
    const colors = rows.map((_, index) => {
      if (isTotal[index]) return '#334155'
      return ends[index] >= starts[index] ? '#22c55e' : '#ef4444'
    })
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return [
            `<strong>${escapeHtml(String(row.label ?? ''))}</strong>`,
            `Efeito: ${escapeHtml(formatValue(visual.unit, row.delta, currency))}`,
            `Saldo: ${escapeHtml(formatValue(visual.unit, row.end, currency))}`,
          ].join('<br/>')
        },
      },
      grid: { ...grid, bottom: 34 },
      xAxis: { type: 'category', data: labels, axisLabel: { color: '#64748b', fontSize: 10, interval: 0, rotate: labels.length > 4 ? 24 : 0 } },
      yAxis: { type: 'value', axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: '#edf1f7' } } },
      series: [
        { type: 'bar', stack: 'bridge', silent: true, data: bases, itemStyle: { color: 'transparent' }, emphasis: { disabled: true } },
        {
          type: 'bar',
          stack: 'bridge',
          barMaxWidth: 38,
          data: heights.map((value, index) => ({ value, itemStyle: { color: colors[index], borderRadius: [3, 3, 0, 0] } })),
          label: {
            show: true,
            position: 'top',
            color: '#475569',
            fontSize: 10,
            formatter: (params: unknown) => {
              const entry = params as { dataIndex?: number }
              const row = rows[entry.dataIndex ?? 0]
              if (!row) return ''
              return formatValue(visual.unit, row.delta, currency)
            },
          },
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'line' || visual.kind === 'area') {
    const seriesKeys = visual.series.map((item) => item.key).filter((key) => rows.some((row) => asNumber(row[key]) != null))
    if (seriesKeys.length === 0) return null
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return [
            `<strong>${escapeHtml(String(row.label ?? ''))}</strong>`,
            ...visual.series.map((item) => `${escapeHtml(item.label)}: ${escapeHtml(formatValue(visual.unit, row[item.key], currency))}`),
          ].join('<br/>')
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: '#64748b', fontSize: 10 } },
      grid: { ...grid, bottom: 30 },
      xAxis: { type: 'category', boundaryGap: false, data: labels, axisLabel: { color: '#64748b', fontSize: 10 } },
      yAxis: { type: 'value', axisLabel: { color: '#94a3b8', fontSize: 10, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: '#edf1f7' } } },
      series: seriesKeys.map((key, index) => ({
        name: visual.series.find((item) => item.key === key)?.label ?? key,
        type: 'line',
        smooth: true,
        symbolSize: 6,
        areaStyle: visual.kind === 'area' ? { opacity: 0.12 } : undefined,
        itemStyle: { color: PALETTE[index % PALETTE.length] },
        data: rows.map((row) => asNumber(row[key])),
      })),
    }
    return option as unknown as EChartsOption
  }

  return null
}

const TONE: Record<string, 'positive' | 'warning' | 'neutral'> = {
  ok: 'positive',
  partial: 'warning',
  unavailable: 'neutral',
}

export function VisualCard({ visual, currency }: { visual: AnalysisVisual; currency: string }) {
  const option = visual.status === 'ok' ? buildOption(visual, currency) : null

  return (
    <article className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3.5">
      <header className="flex items-start justify-between gap-2.5">
        <div>
          <span className="mb-0.5 block text-xs font-bold tracking-wide text-faint uppercase">{KIND_LABEL[visual.kind] ?? visual.kind}</span>
          <h3 className="m-0 text-sm font-bold leading-tight text-text">{visual.title}</h3>
        </div>
        <StatusPill tone={TONE[visual.status] ?? 'neutral'}>{visual.status}</StatusPill>
      </header>

      {visual.status === 'unavailable' ? (
        <Callout tone="neutral" title="Indisponível">
          {visual.reason ?? 'Sem base suficiente para publicar este visual.'}
        </Callout>
      ) : (
        <>
          {visual.headline && <p className="m-0 text-xs font-semibold leading-normal text-text">{visual.headline}</p>}
          {option && (
            <div className="min-h-65">
              <Chart label={`${visual.title}${visual.headline ? `. ${visual.headline}` : ''}`} option={option} style={{ height: 260 }} notMerge lazyUpdate />
            </div>
          )}
          <p className="m-0 text-xs leading-normal text-muted">{visual.reading}</p>
          {visual.action && (
            <Callout tone="info" title="Próxima ação">
              {visual.action}
            </Callout>
          )}
        </>
      )}

      <details className="mt-0.5 border-t border-dashed border-line pt-2 text-xs leading-normal text-muted">
        <summary className="cursor-pointer font-semibold">Como ler este gráfico</summary>
        <p className="m-0 mt-1.5"><strong>Quando usar:</strong> {visual.guide.when_to_use}</p>
        <p className="m-0 mt-1.5"><strong>Exemplo:</strong> {visual.guide.example}</p>
        <p className="m-0 mt-1.5"><strong>Evitar:</strong> {visual.guide.avoid}</p>
      </details>
    </article>
  )
}

export function VisualsPanel({ visuals, currency }: { visuals: AnalysisVisual[]; currency: string }) {
  if (visuals.length === 0) return null
  return (
    <section className="flex flex-col gap-2.5" aria-label="Visuais da análise">
      <div className="an-panel__head">
        <h2>Leitura visual do recorte</h2>
        <span>{visuals.length} visual(is) calculado(s) no servidor</span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(340px,1fr))] gap-3">
        {visuals.map((visual) => (
          <VisualCard key={visual.visual_id} visual={visual} currency={currency} />
        ))}
      </div>
    </section>
  )
}
