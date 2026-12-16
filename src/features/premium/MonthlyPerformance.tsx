import { useEffect, useId, useRef, useState } from 'react'
import type { EChartsOption, EChartsType, LineSeriesOption } from 'echarts'
import type { CockpitResponse } from '../../../frontend/contracts/analytics.schema'
import { Button } from '../../design-system/Button'
import { Chart } from '../../design-system/Chart'
import { ChartDataView } from '../../design-system/ChartDataView'
import { DataStateBadge, EmptyState } from '../../design-system/primitives'
import { alpha, PALETTES } from '../../lib/chartTheme'
import { escapeHtml, formatDate, formatDecimal, formatMoney } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'

type SeriesRow = Pick<CockpitResponse['series'][number],
  'key' | 'label' | 'period_start' | 'period_end' | 'currency' | 'spend' | 'attributed_revenue'>
type Source = Pick<CockpitResponse, 'period' | 'currency_code' | 'granularity' | 'coverage_status'> & {
  series: SeriesRow[]
  funnel?: Pick<CockpitResponse['funnel'], 'mixed_currency'>
}
type Selection = 'both' | 'attributed_revenue' | 'spend'
const CHOICES: Array<{ value: Selection; label: string }> = [
  { value: 'both', label: 'Ambas as séries' },
  { value: 'attributed_revenue', label: 'Receita de Ads' },
  { value: 'spend', label: 'Investimento' },
]
const money = (value: string | null, currency: string | null) => value == null
  ? 'Indisponível'
  : currency ? formatMoney(value, currency) : `${formatDecimal(value, 2)} (moeda não declarada)`
const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1
const timestamp = (date: string) => Date.parse(`${date}T00:00:00Z`)

/** Apresenta somente cockpit.series: não soma, não compara razões e não preenche observações. */
export function MonthlyPerformance({ cockpit }: { cockpit: Source }) {
  const id = useId()
  const colors = PALETTES[useThemeMode()]
  const host = useRef<HTMLElement>(null)
  const chart = useRef<EChartsType | null>(null)
  const [selection, setSelection] = useState<Selection>('both')
  useEffect(() => {
    if (!host.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (chart.current && !chart.current.isDisposed()) chart.current.resize({ width: 'auto', height: 'auto' })
    })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  const rows = cockpit.series
  const currencies = new Set([cockpit.currency_code, ...rows.map((row) => row.currency)].filter(Boolean))
  const mixed = Boolean(cockpit.funnel?.mixed_currency) || currencies.size > 1
  const currency = cockpit.currency_code || rows.find((row) => row.currency)?.currency || null
  const fields = [
    { key: 'attributed_revenue' as const, label: 'Receita de Ads', color: colors.blue },
    { key: 'spend' as const, label: 'Investimento', color: colors.n500 },
  ].filter((field) => selection === 'both' || selection === field.key)
  const drawable = !mixed && cockpit.granularity === 'month' && rows.some((row) =>
    row.currency === currency && currency != null && fields.some((field) => row[field.key] != null))
  const period = cockpit.period.from || cockpit.period.to
    ? `${formatDate(cockpit.period.from, 'Início não delimitado')} — ${formatDate(cockpit.period.to, 'Fim não delimitado')}`
    : 'Todo o histórico publicado'
  const chartSeries: LineSeriesOption[] = fields.map((field) => ({
    name: field.label,
    type: 'line',
    smooth: false,
    connectNulls: false,
    showSymbol: true,
    symbol: field.key === 'spend' ? 'roundRect' : 'circle',
    symbolSize: 7,
    lineStyle: { width: field.key === 'spend' ? 2 : 3, type: field.key === 'spend' ? 'dashed' : 'solid' },
    itemStyle: { color: field.color },
    areaStyle: field.key === 'attributed_revenue' ? {
      color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [
        { offset: 0, color: alpha(field.color, 0.22) }, { offset: 1, color: alpha(field.color, 0) },
      ] },
    } : undefined,
    data: rows.flatMap((row, index) => {
      const value = row.currency === currency ? row[field.key] : null
      // Number é só coordenada de desenho; tooltip e tabela usam o decimal textual original.
      const point = { value: [timestamp(row.period_start), value == null ? null : Number(value)], sourceIndex: index }
      if (!index || monthIndex(row.period_start) - monthIndex(rows[index - 1].period_start) <= 1) return [point]
      // Um separador nulo interrompe meses ausentes, sem inventar uma observação ou interpolar receita.
      const previous = rows[index - 1].period_start
      return [{ value: [Date.UTC(Number(previous.slice(0, 4)), Number(previous.slice(5, 7)), 1), null], sourceIndex: -1 }, point]
    }),
  }))
  const option: EChartsOption = {
    animation: false,
    grid: { left: 12, right: 16, top: 24, bottom: 18, containLabel: true },
    tooltip: {
      trigger: 'axis', confine: true,
      formatter: (params) => {
        const item = Array.isArray(params) ? params[0] : params
        const data = item?.data
        const index = data && typeof data === 'object' && 'sourceIndex' in data ? data.sourceIndex : null
        const row = typeof index === 'number' ? rows[index] : null
        return row ? [
          escapeHtml(row.label),
          `${formatDate(row.period_start)} — ${formatDate(row.period_end)}`,
          ...fields.map((field) => `${field.label}: ${escapeHtml(money(row[field.key], row.currency))}`),
        ].join('<br/>') : ''
      },
    },
    xAxis: {
      type: 'time', minInterval: 28 * 24 * 60 * 60 * 1000, boundaryGap: ['8%', '8%'],
      axisLine: { lineStyle: { color: colors.n300 } },
      axisLabel: { color: colors.n500, hideOverlap: true, formatter: (value: number) =>
        new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(value) },
    },
    yAxis: { type: 'value', axisLabel: { formatter: (value: number) => formatDecimal(String(value), 0) ?? '—' } },
    series: chartSeries,
  }

  return (
    <section ref={host} aria-labelledby={`${id}-title`} className="panel-card min-w-0 overflow-hidden p-4 sm:p-6">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-xs font-semibold tracking-[0.12em] uppercase text-panel-accent-text">Evolução mensal</p>
          <h2 id={`${id}-title`} className="mt-1 mb-1 text-xl font-bold tracking-tight text-ink">Receita de Ads e investimento</h2>
          <p className="m-0 text-sm text-muted">{period} · {mixed ? 'Moedas diferentes' : currency ?? 'Moeda não declarada'}</p>
        </div>
        <DataStateBadge state={cockpit.coverage_status} />
      </header>

      <div role="group" aria-label="Séries da evolução mensal" className="mb-4 flex flex-wrap gap-2">
        {CHOICES.map((choice) => (
          <Button key={choice.value} size="sm" variant={selection === choice.value ? 'secondary' : 'ghost'}
            aria-pressed={selection === choice.value} onClick={() => setSelection(choice.value)}
            className={selection === choice.value ? 'border-panel-line-strong bg-panel-accent-soft text-ink' : undefined}>
            {choice.label}
          </Button>
        ))}
      </div>

      <ChartDataView label="Evolução mensal de receita atribuída e investimento" data={{
        caption: 'Série do cockpit no período aplicado',
        columns: ['Período da fonte', 'Moeda', ...fields.map((field) => field.label)],
        rows: rows.map((row) => [
          `${row.label} · ${formatDate(row.period_start)} — ${formatDate(row.period_end)}`,
          row.currency ?? 'Não declarada', ...fields.map((field) => money(row[field.key], row.currency)),
        ]),
      }}>
        {drawable
          ? <Chart label={`Evolução mensal em ${currency}: ${fields.map((field) => field.label).join(' e ')}`}
            option={option} style={{ height: 320, width: '100%' }}
            onChartReady={(instance: EChartsType) => { chart.current = instance }} notMerge />
          : <div className="grid min-h-64 place-items-center rounded-lg bg-panel-accent-soft p-5">
            <EmptyState
              title={mixed ? 'Não comparo moedas diferentes' : 'Série mensal indisponível'}
              description={mixed
                ? 'Consulte os valores e a moeda de cada período na tabela. Não há conversão nem consolidação entre moedas.'
                : 'Não há valores mensais com moeda declarada para a seleção atual. A tabela preserva os registros enviados pela fonte.'}
            />
          </div>}
      </ChartDataView>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted" aria-label="Legenda do gráfico">
        {fields.map((field) => <span key={field.key} className="inline-flex items-center gap-2">
          <span aria-hidden="true" className={`w-6 border-t-2 ${field.key === 'spend' ? 'border-dashed border-muted' : 'border-info'}`} />
          {field.label}{field.key === 'spend' ? ' · tracejado' : ' · contínuo'}
        </span>)}
      </div>
      <p className="mt-3 mb-0 text-xs leading-relaxed text-muted">
        Lacunas indicam valor, moeda ou mês sem registro; não são zero e não são interpoladas.
        Um ponto isolado não forma tendência. Receita atribuída pela plataforma não é lucro nem prova de incremento causal.
      </p>
      <p className="mt-2 mb-0 text-xs text-muted">Fonte: Cockpit de Product Ads · série mensal já agregada no servidor, no período aplicado.</p>
    </section>
  )
}
