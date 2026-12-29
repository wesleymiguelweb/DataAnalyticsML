import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { ArrowRight, BookOpen, CircleAlert, Info, Sparkles, Table2, X } from 'lucide-react'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Callout, Skeleton, Term } from '../../design-system/primitives'
import { GridBackdrop } from '../../design-system/GridBackdrop'
import { Reveal } from '../../design-system/Reveal'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { api } from '../../lib/api'
import { formatDate, formatDateTime, formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import { MlBreakdownCards, MlMonthlyReconciliationTable, type MlBreakdownData } from '../../design-system/MlBreakdownCards'
import { usePeriod } from '../period/usePeriod'
import { ProfitSettings } from '../settings/ProfitSettings'

import { C, alpha } from '../../lib/chartTheme'
// Getters: a cor é lida na hora de desenhar, então acompanha o tema (ver lib/chartTheme.ts).
const P = {
  get blue() { return C.s1 },
  get blueLight() { return C.blueSoft },
  get orange() { return C.s3 },
  get red() { return C.red },
  get aqua() { return C.greenStrong },
  get ink() { return C.n800 },
  get ink2() { return C.n500 },
  get grid() { return C.n100 },
  get axis() { return C.n300 },
  get unknown() { return C.n150 },
}

type Kpi = { value: string | null; change_pct?: string | null; change_pp?: string | null; max?: string | null; source?: string | null; basis?: string;
  /** account_report: vendas brutas do relatório da conta (agregado do ML), quando a planilha de vendas não cobre o mês. */
  status?: 'incomplete' | 'account_report'; bound?: 'lower' | 'upper' | null; partial?: boolean }
type Week = { week_start: string; days: number; partial: boolean; faturamento_bruto: string | null; pedidos: string | null }
type Mover = { listing_id: string; title: string | null; change_abs: string | null; current: string | null; previous: string | null }
type FlowStep = { id: string; label: string; value: string | null; kind: 'total' | 'out' | 'in' | 'unknown' }
type Action = { id: string; impact: string | null; impact_label: string | null; title: string; detail: string; view: string }
type Gap = { id: string; title: string; detail: string; blocks?: string | null; view?: string | null; action?: string | null }
type TrafficBlock = { status: string; source: string | null; visits_per_day?: string | null; conversion_pct?: string | null; note?: string | null }
type Source = { id: string; label: string; to: string | null; imported_at: string | null; status?: string }
type AccountMonth = { label: string; status: 'complete' | 'partial'; gross: string | null; base_label: string | null; change_pct: string | null; bound: 'lower' | 'upper' | null; source: string;
  ads?: { status: string; tacos_gross: string | null; bound: 'upper' | null } | null }
type Story = {
  status: 'ok' | 'empty'
  data_mode?: 'sample' | 'live'
  is_sample?: boolean
  message?: string
  alternative?: 'account-trend' | null
  account?: AccountMonth | null
  month: string
  data_as_of?: string | null
  imported_at?: string | null
  calculated_at?: string
  sources?: Source[]
  label: string
  previous_label: string
  headline: { title: string; subtitle: string; incomplete?: boolean }
  sales_complete?: boolean
  sales_scope?: { days: number; days_covered: number; reasons: string[]; reference_failed: boolean; open_until?: string | null }
  ml_breakdown?: MlBreakdownData | null
  monthly_breakdown?: MlBreakdownData[]
  kpis: Record<'gross' | 'orders' | 'ticket' | 'repasse_pct' | 'tacos' | 'acos', Kpi>
  chapters: {
    happened: { text: string[]; weeks: Week[] }
    why: {
      text: string[]
      decomposition: { available: boolean; unit?: string; start?: string; volume_effect?: string; ticket_effect?: string; end?: string }
      traffic?: { available: boolean; current: TrafficBlock; previous: TrafficBlock; visits_change_pct?: string; conversion_change_pct?: string }
      gains: Mover[]
      drops: Mover[]
    }
    flow: { text: string[]; steps: FlowStep[] }
    ads: { text: string[]; pareto: { points: Array<{ spend_pct: string; revenue_pct: string }>; marker_90: { spend_pct: string; revenue_pct: string; listings: number } | null } | null; suggestion_basis: string | null }
    brands: { text: string[]; rows: Array<{ brand: string; revenue_share: string | null; spend_share: string | null; spend?: string | null }> }
    actions: { items: Action[] }
    trust: { items: Gap[]; assumptions: { tax_rate: string | null; min_margin: string | null; cost_coverage_pct: string | null } }
  }
}

// Rótulos curtos no eixo da cascata (o texto completo fica na dica ao passar o mouse e no capítulo).
const FLOW_LABELS: Record<string, string> = {
  faturamento: 'Bruto', tarifa: 'Tarifa', frete: 'Frete', outros: 'Cancel. e ajustes', cancelamentos: 'Cancel. e devol.',
  bonus: 'Bônus ML', ajustes: 'Sem coluna', repasse: 'Na conta',
  ads: 'Ads', imposto: 'Imposto', cmv: 'Produto', sobra: 'Sobra',
}
const n = (value: string | number | null | undefined, places = 0) => formatDecimal(value == null ? null : String(value), places) ?? '—'
const short = (text: string | null, size = 34) => (!text ? '' : text.length > size ? `${text.slice(0, size - 1)}…` : text)
const axisText = { get color() { return P.ink2 }, fontSize: 12 }
const tooltipBase = { trigger: 'axis' as const, borderWidth: 0, get backgroundColor() { return C.tooltipBg }, get textStyle() { return { color: C.tooltipInk, fontSize: 12 } } }

function Delta({ value, unit = '%', invert = false }: { value: string | null | undefined; unit?: string; invert?: boolean }) {
  if (value == null) return null
  const v = Number(value)
  const good = invert ? v < 0 : v > 0
  const label = `${v > 0 ? '+' : ''}${n(value, 1)}${unit}`
  return (
    <span className={cx('text-xs font-bold', v === 0 ? 'text-muted' : good ? 'text-positive' : 'text-negative')}>
      {v > 0 ? '▲' : v < 0 ? '▼' : '•'} {label}
    </span>
  )
}

const CARD = 'rounded-xl border border-line bg-surface'
const NOTE = 'm-0 text-xs leading-normal text-faint'

/** Tabela que acompanha o gráfico: os mesmos números, para ler, copiar ou usar leitor de tela. */
function DataTableToggle({ caption, columns, rows }: { caption: string; columns: string[]; rows: Array<Array<string>> }) {
  const [open, setOpen] = useState(false)
  if (!rows.length) return null
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" variant="ghost" className="self-start" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Table2 size={14} aria-hidden /> {open ? 'Ocultar tabela' : 'Ver como tabela'}
      </Button>
      {open && (
        <div className="max-h-72 overflow-auto rounded-md border border-line-subtle">
          <table className="w-full border-collapse text-xs">
            <caption className="sr-only">{caption}</caption>
            <thead className="sticky top-0 bg-surface-subtle">
              <tr>{columns.map((column, index) => <th key={column} scope="col" className={cx('px-3 py-2 font-semibold text-muted', index ? 'text-right' : 'text-left')}>{column}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={`${row[0]}-${rowIndex}`} className="border-t border-line-subtle">
                  {row.map((cell, index) => <td key={index} className={cx('px-3 py-1.5 text-text', index ? 'text-right tabular-nums' : 'text-left')}>{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Chapter({ id, index, title, lead, children, aside, wide = false }: { id: string; index: number; title: string; lead: string[]; children?: ReactNode; aside?: ReactNode; wide?: boolean }) {
  // Sem gráfico (dado indisponível), o texto ocupa a largura toda em vez de deixar meia tela vazia.
  return (
    <Reveal delay={Math.min(index, 3) * 60}>
      <section id={id} className={cx(CARD, 'grid scroll-mt-24 gap-6 p-5 lg:p-6', !wide && 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]')} aria-labelledby={`${id}-title`}>
        <div className={cx('flex flex-col items-start gap-2.5', wide && 'max-w-4xl')}>
          <span className="text-xs font-extrabold tracking-widest text-brand-ink">{String(index).padStart(2, '0')}</span>
          <h2 id={`${id}-title`} className="m-0 text-lg font-bold text-ink">{title}</h2>
          {lead.map((sentence) => <p key={sentence} className="m-0 text-base leading-relaxed text-text">{sentence}</p>)}
          {aside}
        </div>
        {children && <div className="flex min-w-0 flex-col gap-1.5">{children}</div>}
      </section>
    </Reveal>
  )
}

type KpiDrawerItem = {
  id: string
  label: string
  value: string
  about?: string
  note?: string
  statusLabel: string
  isSample?: boolean
  incomplete?: boolean
  actionLabel?: string
  actionView?: string
  formulaNote?: string
}

/** Indicador do topo. Sem valor por falta de dado, diz o porquê em vez de um traço. */
function KpiCard({
  label,
  about,
  value,
  delta,
  note,
  incomplete,
  onSelect,
}: {
  label: string
  about?: string
  value: string
  delta?: ReactNode
  note?: ReactNode
  incomplete?: boolean
  onSelect?: () => void
}) {
  const cardClasses = cx(
    CARD,
    'flex h-full w-full flex-col gap-1 px-4 py-3 text-left transition-colors',
    incomplete && 'border-dashed bg-surface-subtle',
    onSelect && 'cursor-pointer hover:border-brand/50 hover:bg-surface-subtle/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
  )
  const content = (
    <>
      <span className="flex items-center justify-between gap-1 text-xs font-semibold tracking-wide text-muted uppercase">
        <Term name={label} description={about} />
        {onSelect && <Info size={12} className="shrink-0 text-faint" aria-hidden />}
      </span>
      {incomplete
        ? <strong className="text-lg font-bold text-muted">Indisponível</strong>
        : <strong className="text-xl font-bold text-ink tabular-nums">{value}</strong>}
      {incomplete ? <small className="text-xs text-muted">vendas do mês incompletas</small> : <>{delta}{note && <small className="text-xs text-faint">{note}</small>}</>}
    </>
  )
  return (
    <Reveal className="h-full">
      {onSelect ? (
        <button type="button" onClick={onSelect} className={cardClasses} aria-label={`Detalhar indicador ${label}`}>
          {content}
        </button>
      ) : (
        <div className={cardClasses}>{content}</div>
      )}
    </Reveal>
  )
}

function weeksOption(weeks: Week[]) {
  const data = weeks.map((w) => ({
    value: Number(w.faturamento_bruto ?? 0),
    itemStyle: { color: w.partial ? P.blueLight : P.blue, borderRadius: [4, 4, 0, 0] },
  }))
  const best = Math.max(...weeks.filter((w) => !w.partial).map((w) => Number(w.faturamento_bruto ?? 0)), 0)
  return {
    grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      ...tooltipBase,
      formatter: (items: Array<{ dataIndex: number }>) => {
        const w = weeks[items[0].dataIndex]
        return `Semana de ${w.week_start.slice(8, 10)}/${w.week_start.slice(5, 7)}${w.partial ? ` (${w.days} de 7 dias)` : ''}<br/>${formatMoney(w.faturamento_bruto)} · ${n(w.pedidos)} pedidos`
      },
    },
    xAxis: { type: 'category', data: weeks.map((w) => `${w.week_start.slice(8, 10)}/${w.week_start.slice(5, 7)}`), axisTick: { show: false }, axisLine: { lineStyle: { color: P.axis } }, axisLabel: axisText },
    yAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => (v >= 1000 ? `${Math.round(v / 1000)} mil` : String(v)) }, splitLine: { lineStyle: { color: P.grid } } },
    series: [{
      type: 'bar', data, barMaxWidth: 34,
      label: { show: true, position: 'top', color: P.ink2, fontSize: 12, formatter: ({ value, dataIndex }: { value: number; dataIndex: number }) => (value === best || weeks[dataIndex].partial ? (weeks[dataIndex].partial ? 'parcial' : `${Math.round(value / 1000)} mil`) : '') },
    }],
  }
}

function waterfallOption(rows: Array<{ label: string; value: number; kind: 'total' | 'up' | 'down' | 'unknown' }>, unit: 'money' | 'pct') {
  let running = 0
  const base: number[] = []
  const visible: Array<{ value: number; itemStyle: Record<string, unknown> }> = []
  for (const row of rows) {
    if (row.kind === 'total') {
      base.push(0)
      visible.push({ value: row.value, itemStyle: { color: P.blue, borderRadius: 3 } })
      running = row.value
    } else if (row.kind === 'unknown') {
      // Dado que não existe: barra curta pendurada no nível atual, cinza e tracejada, com "?" (não é zero).
      const stub = Math.max(running * 0.05, 1)
      base.push(Math.max(running - stub, 0))
      visible.push({ value: stub, itemStyle: { color: P.unknown, borderColor: P.ink2, borderType: 'dashed', borderWidth: 1 } })
    } else {
      const next = running + row.value
      base.push(Math.min(running, next))
      visible.push({ value: Math.abs(row.value), itemStyle: { color: row.value >= 0 ? P.aqua : P.red, borderRadius: 3 } })
      running = next
    }
  }
  const fmt = (v: number) => (unit === 'money' ? formatMoney(String(v.toFixed(2))) : `R$ ${n(v.toFixed(2), 2)}`)
  // Rótulo sobre a barra: na base de R$ 100 o "R$" sai (o eixo já diz), para caberem 10+ degraus sem sobrepor.
  const barText = (v: number) => (unit === 'money' ? fmt(v) : n(v.toFixed(2), 2))
  const many = rows.length > 7
  return {
    grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
    tooltip: { ...tooltipBase, formatter: (items: Array<{ dataIndex: number }>) => { const r = rows[items[items.length - 1].dataIndex]; return `${r.label}<br/>${r.kind === 'unknown' ? 'sem dado' : fmt(r.value)}` } },
    xAxis: { type: 'category', data: rows.map((r) => r.label), axisTick: { show: false }, axisLine: { lineStyle: { color: P.axis } }, axisLabel: { ...axisText, interval: 0, width: many ? 56 : 70, overflow: 'break', lineHeight: 13 } },
    yAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => v.toLocaleString('pt-BR') }, splitLine: { lineStyle: { color: P.grid } } },
    series: [
      { type: 'bar', stack: 'w', data: base, itemStyle: { color: 'transparent' }, emphasis: { disabled: true }, tooltip: { show: false } },
      {
        type: 'bar', stack: 'w', data: visible, barMaxWidth: 44,
        label: {
          show: true, position: 'top', fontSize: many ? 10 : 11, color: P.ink,
          formatter: ({ dataIndex }: { dataIndex: number }) => { const r = rows[dataIndex]; return r.kind === 'unknown' ? '?' : `${r.kind === 'down' || (r.kind !== 'total' && r.value < 0) ? '−' : r.kind === 'total' ? '' : '+'}${barText(Math.abs(r.value)).replace('-', '')}` },
        },
      },
    ],
  }
}

function moversOption(gains: Mover[], drops: Mover[]) {
  const rows = [...drops.slice(0, 5).reverse(), ...gains.slice(0, 5).reverse()]
  return {
    grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
    tooltip: { ...tooltipBase, formatter: (items: Array<{ dataIndex: number }>) => { const r = rows[items[0].dataIndex]; return `${r.title ?? r.listing_id}<br/>${formatMoney(r.previous)} → ${formatMoney(r.current)}` } },
    xAxis: { type: 'value', axisLabel: { ...axisText, formatter: (v: number) => `${Math.round(v / 1000)} mil` }, splitLine: { lineStyle: { color: P.grid } } },
    yAxis: { type: 'category', data: rows.map((r) => short(r.title ?? r.listing_id, 30)), axisTick: { show: false }, axisLine: { lineStyle: { color: P.axis } }, axisLabel: { ...axisText, fontSize: 12 } },
    series: [{
      type: 'bar', barMaxWidth: 14,
      data: rows.map((r) => ({ value: Number(r.change_abs ?? 0), itemStyle: { color: Number(r.change_abs ?? 0) >= 0 ? P.blue : P.red, borderRadius: 3 } })),
      label: { show: true, position: 'right', fontSize: 12, color: P.ink, formatter: ({ value }: { value: number }) => `${value >= 0 ? '+' : '−'}${Math.abs(Math.round(value)).toLocaleString('pt-BR')}` },
    }],
  }
}

function paretoOption(points: Array<{ spend_pct: string; revenue_pct: string }>, marker: { spend_pct: string; revenue_pct: string } | null) {
  return {
    grid: { left: 8, right: 16, top: 24, bottom: 28, containLabel: true },
    tooltip: {
      trigger: 'item' as const,
      backgroundColor: C.tooltipBg,
      borderWidth: 0,
      textStyle: { color: C.tooltipInk, fontSize: 12 },
      formatter: (params: { value?: [number, number] | number; data?: { coord?: [number, number] } }) => {
        const pair = Array.isArray(params?.value) ? params.value : params?.data?.coord
        if (!pair) return ''
        return `${n(pair[0], 0)}% do investimento<br/>${n(pair[1], 0)}% da receita atribuída`
      },
    },
    xAxis: { type: 'value', min: 0, max: 100, name: '% do investimento acumulado', nameLocation: 'middle', nameGap: 26, nameTextStyle: axisText, axisLabel: { ...axisText, formatter: '{value}%' }, splitLine: { lineStyle: { color: P.grid } } },
    yAxis: { type: 'value', min: 0, max: 100, axisLabel: { ...axisText, formatter: '{value}%' }, splitLine: { lineStyle: { color: P.grid } } },
    series: [
      { type: 'line', data: [[0, 0], [100, 100]], showSymbol: false, lineStyle: { color: P.axis, type: 'dashed', width: 1 }, tooltip: { show: false }, silent: true },
      {
        type: 'line', data: points.map((p) => [Number(p.spend_pct), Number(p.revenue_pct)]), showSymbol: false, smooth: false,
        lineStyle: { color: P.blue, width: 2 }, areaStyle: { color: alpha(C.s1, 0.08) },
        markPoint: marker ? {
          symbol: 'circle', symbolSize: 10, itemStyle: { color: P.blue, borderColor: C.white, borderWidth: 2 },
          data: [{ coord: [Number(marker.spend_pct), Number(marker.revenue_pct)] }],
          label: { show: true, position: 'right', color: P.ink, fontSize: 12, formatter: `${n(marker.revenue_pct, 0)}% da receita\ncom ${n(marker.spend_pct, 0)}% do investimento` },
        } : undefined,
      },
    ],
  }
}

function brandsOption(rows: Array<{ brand: string; revenue_share: string | null; spend_share: string | null }>) {
  const ordered = [...rows].reverse()
  const label = { show: true, position: 'right' as const, fontSize: 12, color: P.ink, formatter: ({ value }: { value: number }) => `${n(value, 0)}%` }
  return {
    grid: { left: 8, right: 36, top: 28, bottom: 8, containLabel: true },
    legend: { top: 0, left: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: P.ink2, fontSize: 12 } },
    tooltip: { ...tooltipBase, valueFormatter: (v: number) => `${n(v, 1)}%` },
    xAxis: { type: 'value', axisLabel: { ...axisText, formatter: '{value}%' }, splitLine: { lineStyle: { color: P.grid } } },
    yAxis: { type: 'category', data: ordered.map((r) => short(r.brand, 22)), axisTick: { show: false }, axisLine: { lineStyle: { color: P.axis } }, axisLabel: axisText },
    series: [
      { name: '% do faturamento', type: 'bar', data: ordered.map((r) => Number(r.revenue_share ?? 0)), itemStyle: { color: P.blue, borderRadius: 3 }, barMaxWidth: 10, barGap: '30%', label },
      { name: '% do investimento em Ads', type: 'bar', data: ordered.map((r) => Number(r.spend_share ?? 0)), itemStyle: { color: P.orange, borderRadius: 3 }, barMaxWidth: 10, label },
    ],
  }
}

const pct = (value: string | null | undefined, decimals = 1) => formatPercent(value ?? null, { decimals }) ?? '—'
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

/**
 * História do mês: a análise contada em capítulos. Cada frase vem de uma regra aplicada aos dados publicados
 * (nada é inventado por modelo); cada gráfico mostra o número que o texto afirma e abre como tabela.
 * Com vendas que não cobrem o mês, a tela diz isso no topo e não exibe faturamento, TACOS nem comparação.
 */
export function StoryView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const period = usePeriod()
  const [month, setMonth] = useState<string | null>(null)
  const [selectedKpi, setSelectedKpi] = useState<KpiDrawerItem | null>(null)
  useEffect(() => {
    setMonth(null)
    setSelectedKpi(null)
  }, [period.from, period.to])

  useEffect(() => {
    if (!selectedKpi) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedKpi(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedKpi])

  const qs = new URLSearchParams()
  if (month) {
    qs.set('month', month)
  } else {
    if (period.from) qs.set('period_from', period.from)
    if (period.to) qs.set('period_to', period.to)
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ''

  const query = useQuery({
    queryKey: ['month-story', month, period.from, period.to],
    queryFn: () => api<Story>(`/api/v1/management/story${suffix}`),
  })
  const story = query.data
  const complete = story?.status === 'ok' && story.sales_complete !== false

  const charts = useMemo(() => {
    if (!story || story.status !== 'ok') return null
    const d = story.chapters.why.decomposition
    const flow = story.chapters.flow.steps
    const weeks = story.chapters.happened.weeks
    return {
      weeks: complete && weeks.length ? weeksOption(weeks) : null,
      why: d.available ? waterfallOption([
        { label: story.previous_label, value: Number(d.start), kind: 'total' },
        { label: 'Pedidos', value: Number(d.volume_effect), kind: Number(d.volume_effect) >= 0 ? 'up' : 'down' },
        { label: MEDIDAS.ticket_pedido.nome, value: Number(d.ticket_effect), kind: Number(d.ticket_effect) >= 0 ? 'up' : 'down' },
        { label: story.label.split(' ')[0], value: Number(d.end), kind: 'total' },
      ], 'money') : null,
      movers: story.chapters.why.gains.length + story.chapters.why.drops.length ? moversOption(story.chapters.why.gains, story.chapters.why.drops) : null,
      flow: flow.length ? waterfallOption(flow.map((s) => ({
        label: FLOW_LABELS[s.id] ?? s.label,
        value: Number(s.value ?? 0),
        kind: s.kind === 'total' ? 'total' : s.kind === 'unknown' ? 'unknown' : s.kind === 'in' ? 'up' : 'down',
      })), 'pct') : null,
      pareto: story.chapters.ads.pareto ? paretoOption(story.chapters.ads.pareto.points, story.chapters.ads.pareto.marker_90) : null,
      brands: complete && story.chapters.brands.rows.length ? brandsOption(story.chapters.brands.rows) : null,
    }
  }, [story, complete])

  if (query.isLoading) return <div className="content"><Skeleton lines={10} /></div>
  if (query.isError || !story) {
    return (
      <div className="content flex flex-col gap-3">
        <header>
          <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Mês atual</span>
          <h1 className="m-0 mt-1 text-2xl font-bold text-ink">História do mês</h1>
        </header>
        <Callout tone="negative" alert title="Não foi possível montar a história do mês">{(query.error as Error | null)?.message ?? 'Erro.'}</Callout>
      </div>
    )
  }
  if (story.status !== 'ok') {
    return (
      <div className="content flex flex-col gap-3">
        <header>
          <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Mês atual</span>
          <h1 className="m-0 mt-1 text-2xl font-bold text-ink">História do mês</h1>
        </header>
        <Callout tone="info" title="Ainda não há o que contar">{story.message ?? 'Importe as vendas do mês em Custos e dados › Importar planilhas.'}</Callout>
        {onNavigate && (
          <div className="flex flex-wrap gap-2">
            {story.alternative === 'account-trend' && <Button variant="primary" onClick={() => onNavigate('account-trend')}>Ver a evolução da conta</Button>}
            <Button variant={story.alternative ? 'secondary' : 'primary'} onClick={() => onNavigate('import')}>Importar vendas</Button>
          </div>
        )}
      </div>
    )
  }
  const k = story.kpis
  const ch = story.chapters
  const go = (view: string) => onNavigate?.(view)
  const needsSettings = ch.trust.assumptions.tax_rate == null || ch.trust.assumptions.min_margin == null
  const showBrands = ch.brands.rows.length > 0
  const sections = [
    { id: 'story-happened', label: 'O que aconteceu' },
    { id: 'story-why', label: 'Por que mudou' },
    { id: 'story-flow', label: 'Cada R$ 100' },
    { id: 'story-ads', label: 'Ads' },
    ...(showBrands ? [{ id: 'story-brands', label: 'Marcas' }] : []),
    { id: 'story-actions', label: `O que fazer (${ch.actions.items.length})` },
    { id: 'story-trust', label: `Confiança (${ch.trust.items.length})` },
  ]
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const link = 'cursor-pointer border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-brand-ink underline-offset-2 hover:underline'

  return (
    <div className="content flex flex-col gap-4 font-sans">
      <header className={cx(CARD, 'relative overflow-hidden px-6 py-5', !complete && 'border-warning')}>
        <GridBackdrop />
        <div className="relative z-10 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-brand-ink uppercase">
              <BookOpen size={14} aria-hidden /> História de {story.label}
            </span>
            {(story.is_sample || story.data_mode === 'sample') && (
              <span className="inline-flex items-center gap-1 rounded-full bg-lime-soft px-2.5 py-0.5 text-[11px] font-semibold text-lime-ink">
                <Sparkles size={11} aria-hidden /> Dados de exemplo
              </span>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-muted">
            Mês
            <input
              type="month"
              className="h-8 rounded-sm border border-line-strong bg-surface px-2 font-sans text-sm text-ink"
              value={month ?? story.month}
              onChange={(event) => setMonth(event.target.value || null)}
            />
          </label>
        </div>
        <h1 className="m-0 max-w-5xl text-2xl font-bold text-ink">{story.headline.title}</h1>
        <p className="m-0 max-w-5xl text-base leading-relaxed text-text">{story.headline.subtitle}</p>
        {(story.is_sample || story.data_mode === 'sample') && onNavigate && (
          <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand/20 bg-surface-subtle px-4 py-2.5 text-xs text-text">
            <span>Estes números são um exemplo local para você explorar o fluxo. Importe suas planilhas do Mercado Livre para ver os dados reais da sua loja.</span>
            <Button size="sm" variant="primary" onClick={() => go('import')}>
              Importar minhas planilhas <ArrowRight size={13} aria-hidden />
            </Button>
          </div>
        )}
        {story.sales_scope?.open_until && (
          <p className="m-0 text-sm text-muted">Mês em andamento: vendas até {ddmm(story.sales_scope.open_until)}, comparadas com {story.previous_label}.</p>
        )}
        {!complete && (
          <div role="note" className="flex flex-wrap items-start gap-3 rounded-md bg-warning-soft px-4 py-3 text-sm text-ink">
            <CircleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <strong>
                Vendas incompletas para {story.label}
                {story.sales_scope?.reference_failed ? ': a planilha é um recorte do que o Mercado Livre registra'
                  : story.sales_scope ? ` (${story.sales_scope.days_covered} de ${story.sales_scope.days} dias nos arquivos)` : ''}
              </strong>
              <span>Exporte no Mercado Livre o relatório de vendas filtrado pela data da venda, cobrindo o mês inteiro, e importe aqui. Os números de Ads abaixo já são do relatório de Ads e continuam valendo.</span>
              {story.account && <span>O total do mês na manchete vem do relatório de desempenho da conta do Mercado Livre; a evolução mês a mês e o porquê de cada variação estão em Evolução da conta.</span>}
            </div>
            {onNavigate && (
              <div className="flex flex-wrap gap-2">
                {story.account && <Button size="sm" variant="secondary" onClick={() => go('account-trend')}>Ver evolução da conta</Button>}
                <Button size="sm" variant="primary" onClick={() => go('import')}>Importar vendas</Button>
              </div>
            )}
          </div>
        )}
        {story.sources && (
          <p className="m-0 text-xs text-muted" aria-label="Até quando vão os dados">
            Dados até: {story.sources.filter((source) => source.to).map((source) => `${source.label.toLowerCase()} ${formatDate(source.to)}`).join(' · ') || '—'}
            {story.imported_at && <> · última importação {formatDateTime(story.imported_at)}</>}
            {story.calculated_at && <> · calculado {formatDateTime(story.calculated_at)}</>}
          </p>
        )}
        </div>
      </header>

      <nav aria-label="Capítulos" className="sticky top-0 z-10 -mx-1 flex flex-wrap gap-1 rounded-full border border-line bg-surface/95 p-1 shadow-sm max-md:flex-nowrap max-md:overflow-x-auto max-md:rounded-lg max-md:[scrollbar-width:none]">
        {sections.map((section) => (
          <button key={section.id} type="button" onClick={() => jump(section.id)}
            className="h-8 shrink-0 cursor-pointer rounded-full border-0 bg-transparent px-3 font-sans text-xs font-semibold whitespace-nowrap text-muted hover:bg-surface-subtle hover:text-ink">
            {section.label}
          </button>
        ))}
      </nav>

      <section className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6" aria-label="Números do mês">
        {k.gross.status === 'account_report' ? (
          <KpiCard
            label={MEDIDAS.vendas_brutas.nome}
            about={MEDIDAS.vendas_brutas.descricao}
            value={`${k.gross.partial ? '≥ ' : ''}${formatMoney(k.gross.value)}`}
            delta={<Delta value={k.gross.change_pct} />}
            note={`${k.gross.bound === 'lower' ? 'ou mais, ' : ''}contra ${story.account?.base_label ?? story.previous_label} · agregado do ML, inclui canceladas`}
            onSelect={() => setSelectedKpi({
              id: 'gross-account',
              label: MEDIDAS.vendas_brutas.nome,
              value: `${k.gross.partial ? '≥ ' : ''}${formatMoney(k.gross.value)}`,
              about: MEDIDAS.vendas_brutas.descricao,
              statusLabel: 'Relatório agregado da conta ML',
              note: `Comparado contra ${story.account?.base_label ?? story.previous_label}. Inclui canceladas por ser agregado da conta.`,
              formulaNote: 'Soma de vendas brutas reportadas pelo relatório de desempenho da conta.',
              actionLabel: 'Ver evolução da conta',
              actionView: 'account-trend',
            })}
          />
        ) : (
          <KpiCard
            label="Faturamento líquido"
            about="Vendas da planilha sem canceladas e devolvidas."
            value={formatMoney(k.gross.value)}
            incomplete={k.gross.status === 'incomplete'}
            delta={<Delta value={k.gross.change_pct} />}
            note={`${k.gross.basis === 'media_diaria' ? 'por dia, contra ' : 'contra '}${story.previous_label}`}
            onSelect={() => setSelectedKpi({
              id: 'gross',
              label: 'Faturamento líquido',
              value: k.gross.status === 'incomplete' ? 'Indisponível' : formatMoney(k.gross.value),
              about: 'Vendas da planilha sem canceladas e devolvidas.',
              isSample: story.is_sample || story.data_mode === 'sample',
              incomplete: k.gross.status === 'incomplete',
              statusLabel: k.gross.status === 'incomplete' ? 'Vendas incompletas no período' : (story.is_sample ? 'Dados de exemplo' : 'Planilha de vendas publicada'),
              note: k.gross.status === 'incomplete' ? 'A planilha de vendas não cobre todos os dias do mês.' : `Base: ${k.gross.basis === 'media_diaria' ? 'média diária' : 'total do mês'} contra ${story.previous_label}.`,
              formulaNote: 'Soma das vendas sem canceladas e devolvidas, antes de tarifas e frete.',
              actionLabel: 'Importar vendas',
              actionView: 'import',
            })}
          />
        )}
        <KpiCard
          label={MEDIDAS.pedidos.nome}
          about={MEDIDAS.pedidos.descricao}
          value={n(k.orders.value)}
          incomplete={k.orders.status === 'incomplete'}
          delta={<Delta value={k.orders.change_pct} />}
          note={k.orders.basis === 'media_diaria' ? 'por dia' : undefined}
          onSelect={() => setSelectedKpi({
            id: 'orders',
            label: MEDIDAS.pedidos.nome,
            value: k.orders.status === 'incomplete' ? 'Indisponível' : n(k.orders.value),
            about: MEDIDAS.pedidos.descricao,
            isSample: story.is_sample || story.data_mode === 'sample',
            incomplete: k.orders.status === 'incomplete',
            statusLabel: k.orders.status === 'incomplete' ? 'Vendas incompletas no período' : (story.is_sample ? 'Dados de exemplo' : 'Planilha de vendas publicada'),
            formulaNote: 'Contagem distinta de pedidos válidos na planilha de vendas.',
            actionLabel: 'Ver vendas por mês',
            actionView: 'sales-period',
          })}
        />
        <KpiCard
          label={MEDIDAS.ticket_pedido.nome}
          about={MEDIDAS.ticket_pedido.descricao}
          value={formatMoney(k.ticket.value)}
          incomplete={k.ticket.status === 'incomplete'}
          delta={<Delta value={k.ticket.change_pct} />}
          onSelect={() => setSelectedKpi({
            id: 'ticket',
            label: MEDIDAS.ticket_pedido.nome,
            value: k.ticket.status === 'incomplete' ? 'Indisponível' : formatMoney(k.ticket.value),
            about: MEDIDAS.ticket_pedido.descricao,
            isSample: story.is_sample || story.data_mode === 'sample',
            incomplete: k.ticket.status === 'incomplete',
            statusLabel: k.ticket.status === 'incomplete' ? 'Vendas incompletas no período' : (story.is_sample ? 'Dados de exemplo' : 'Planilha de vendas publicada'),
            formulaNote: 'SUM(faturamento líquido) ÷ COUNT(pedidos distintos). Nunca média simples.',
            actionLabel: 'Explorar produtos e SKUs',
            actionView: 'sales-products',
          })}
        />
        <KpiCard
          label="Chega na conta"
          value={pct(k.repasse_pct.value)}
          incomplete={k.repasse_pct.status === 'incomplete'}
          delta={<Delta value={k.repasse_pct.change_pp} unit=" p.p." />}
          note="do faturamento"
          onSelect={() => setSelectedKpi({
            id: 'repasse',
            label: 'Chega na conta',
            value: k.repasse_pct.status === 'incomplete' ? 'Indisponível' : pct(k.repasse_pct.value),
            about: 'Percentual do faturamento bruto que resta após tarifas, frete e ajustes do Mercado Livre, antes de CMV, imposto e Ads.',
            isSample: story.is_sample || story.data_mode === 'sample',
            incomplete: k.repasse_pct.status === 'incomplete',
            statusLabel: k.repasse_pct.status === 'incomplete' ? 'Depende da planilha de vendas completa' : (story.is_sample ? 'Dados de exemplo' : 'Conciliação por pedido'),
            formulaNote: '(Faturamento − tarifas − frete − cancelamentos) ÷ Faturamento bruto.',
            actionLabel: 'Abrir DRE por pedido',
            actionView: 'dre',
          })}
        />
        {k.tacos.value == null && story.account?.ads?.tacos_gross ? (
          <KpiCard
            label={MEDIDAS.tacos_bruto.nome}
            about={MEDIDAS.tacos_bruto.descricao}
            value={`${story.account.ads.bound === 'upper' ? '≤ ' : ''}${pct(story.account.ads.tacos_gross, 2)}`}
            note={`relatório da conta; ${MEDIDAS.tacos.nome} sobre receita líquida depende das vendas completas`}
            onSelect={() => setSelectedKpi({
              id: 'tacos-gross',
              label: MEDIDAS.tacos_bruto.nome,
              value: `${story.account?.ads?.bound === 'upper' ? '≤ ' : ''}${pct(story.account?.ads?.tacos_gross, 2)}`,
              about: MEDIDAS.tacos_bruto.descricao,
              statusLabel: 'Limite superior (vendas brutas da conta)',
              formulaNote: 'Gasto efetivo em Ads ÷ Vendas brutas reportadas pela conta ML.',
              actionLabel: 'Importar vendas completas',
              actionView: 'import',
            })}
          />
        ) : (
          <KpiCard
            label={MEDIDAS.tacos.nome}
            about={MEDIDAS.tacos.descricao}
            value={pct(k.tacos.value, 2)}
            incomplete={!complete && k.tacos.value == null}
            note={k.tacos.value == null ? 'sem relatório de Ads no mês' : `máx. sugerido ${pct(k.tacos.max, 2)}`}
            onSelect={() => setSelectedKpi({
              id: 'tacos',
              label: MEDIDAS.tacos.nome,
              value: !complete && k.tacos.value == null ? 'Indisponível' : pct(k.tacos.value, 2),
              about: MEDIDAS.tacos.descricao,
              isSample: story.is_sample || story.data_mode === 'sample',
              incomplete: !complete && k.tacos.value == null,
              statusLabel: !complete && k.tacos.value == null ? 'Depende da receita líquida completa' : (story.is_sample ? 'Dados de exemplo' : 'Apurado sobre receita líquida'),
              note: `Teto sugerido: ${pct(k.tacos.max, 2)}.`,
              formulaNote: 'Gasto efetivo em Ads ÷ Receita líquida total do perfil no mesmo período e moeda.',
              actionLabel: 'Abrir diagnóstico de Ads',
              actionView: 'ads-diagnosis',
            })}
          />
        )}
        <KpiCard
          label={MEDIDAS.acos.nome}
          about={MEDIDAS.acos.descricao}
          value={pct(k.acos.value, 2)}
          note={k.acos.value == null ? 'sem relatório de Ads no mês' : `máx. ${pct(k.acos.max, 2)} (${k.acos.source ?? '—'})`}
          onSelect={() => setSelectedKpi({
            id: 'acos',
            label: MEDIDAS.acos.nome,
            value: pct(k.acos.value, 2),
            about: MEDIDAS.acos.descricao,
            isSample: story.is_sample || story.data_mode === 'sample',
            statusLabel: story.is_sample ? 'Dados de exemplo' : 'Relatório de Ads',
            note: `ACOS máximo de referência: ${pct(k.acos.max, 2)} (${k.acos.source ?? 'não configurado'}).`,
            formulaNote: 'SUM(gasto em Ads) ÷ SUM(receita atribuída a Ads). Não é lucro nem causalidade.',
            actionLabel: 'Ajustar CPC e ROAS',
            actionView: 'ads-cpc',
          })}
        />
      </section>

      <Chapter id="story-happened" index={1} title="O que aconteceu" lead={ch.happened.text} wide={!charts?.weeks}>
        {charts?.weeks && <>
          <Chart label="Faturamento por semana" option={charts.weeks} style={{ height: 240 }} notMerge />
          <p className={NOTE}>Faturamento por semana (segunda a domingo). Barra clara = semana incompleta na base.</p>
          <DataTableToggle caption="Faturamento por semana" columns={['Semana', 'Dias', 'Faturamento', 'Pedidos']}
            rows={ch.happened.weeks.map((w) => [ddmm(w.week_start), `${w.days} de 7`, formatMoney(w.faturamento_bruto), n(w.pedidos)])} />
        </>}
      </Chapter>

      <MlBreakdownCards breakdown={story.ml_breakdown} title={`Conciliação Mercado Livre — ${story.label}`} />
      <MlMonthlyReconciliationTable rows={story.monthly_breakdown} />

      <Chapter id="story-why" index={2} title="Por que mudou" lead={ch.why.text} wide={!charts?.why && !charts?.movers && !ch.why.traffic?.available}>
        {charts?.why && <>
          <Chart label="Variação do faturamento por pedidos e ticket" option={charts.why} style={{ height: 220 }} notMerge />
          <p className={NOTE}>Faturamento {ch.why.decomposition.unit} separado em efeito pedidos e efeito ticket. As partes somam a variação.</p>
        </>}
        {ch.why.traffic?.available && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" aria-label="Visitas e conversão">
            <div className="flex flex-col gap-0.5 rounded-md border border-line-subtle bg-surface-subtle px-3 py-2.5">
              <span className="text-xs text-muted">{MEDIDAS.visitas.nome} por dia</span>
              <strong className="text-lg text-ink tabular-nums">{n(ch.why.traffic.current.visits_per_day)}</strong>
              <Delta value={ch.why.traffic.visits_change_pct} />
              <small className="text-xs text-muted">antes {n(ch.why.traffic.previous.visits_per_day)}</small>
            </div>
            <div className="flex flex-col gap-0.5 rounded-md border border-line-subtle bg-surface-subtle px-3 py-2.5">
              <span className="text-xs text-muted">Conversão (vendas ÷ visitas)</span>
              <strong className="text-lg text-ink tabular-nums">{pct(ch.why.traffic.current.conversion_pct, 2)}</strong>
              <Delta value={ch.why.traffic.conversion_change_pct} />
              <small className="text-xs text-muted">antes {pct(ch.why.traffic.previous.conversion_pct, 2)}</small>
            </div>
          </div>
        )}
        {charts?.movers && <>
          <Chart label="Anúncios que mais subiram e caíram" option={charts.movers} style={{ height: 260 }} notMerge />
          <p className={NOTE}>Anúncios que mais subiram (azul) e caíram (vermelho), em R$ contra {story.previous_label}.</p>
          <DataTableToggle caption="Anúncios que mais subiram e caíram" columns={['Anúncio', story.previous_label, story.label.split(' ')[0], 'Variação']}
            rows={[...ch.why.gains, ...ch.why.drops].map((m) => [m.title ?? m.listing_id, formatMoney(m.previous), formatMoney(m.current), formatMoney(m.change_abs)])} />
        </>}
      </Chapter>

      <Chapter id="story-flow" index={3} title="Para onde vai cada R$ 100 vendidos" lead={ch.flow.text.length ? ch.flow.text : ['Disponível quando as vendas do mês inteiro forem importadas: tarifa, frete e cancelamentos de um recorte de vendas não representam o mês.']}
        aside={needsSettings ? <button type="button" className={link} onClick={() => jump('story-settings')}>Informar imposto e margem</button> : undefined}
        wide={!charts?.flow}>
        {charts?.flow && <>
          <Chart label="Para onde vai cada 100 reais vendidos" option={charts.flow} style={{ height: 300 }} notMerge />
          <p className={NOTE}>Base de R$ 100 de faturamento bruto. "?" = dado que ainda não existe no app (não é zero).</p>
          <DataTableToggle caption="Para onde vai cada 100 reais" columns={['Degrau', 'R$ por 100 vendidos']}
            rows={ch.flow.steps.map((s) => [s.label, s.value == null ? 'sem dado' : n(s.value, 2)])} />
        </>}
      </Chapter>

      <Chapter id="story-ads" index={4} title="Ads: onde o investimento rende e onde vaza" lead={ch.ads.text}
        aside={onNavigate ? <button type="button" className={link} onClick={() => go('ads-cpc')}>Ajustar campanhas em CPC e ROAS objetivo</button> : undefined}>
        {charts?.pareto && <>
          <Chart label="Concentração da receita atribuída pelo investimento" option={charts.pareto} style={{ height: 280 }} notMerge />
          <p className={NOTE}>Anúncios do menor para o maior ACOS; os sem venda ficam no fim. Quanto mais a curva sobe antes de andar para a direita, mais concentrado é o retorno. A diagonal é o investimento rendendo por igual.</p>
        </>}
      </Chapter>

      {showBrands && (
        <Chapter id="story-brands" index={5} title="Marcas: investimento × faturamento" lead={ch.brands.text.length ? ch.brands.text : ['Participação no faturamento indisponível: as vendas importadas não cobrem o mês. A divisão do investimento em Ads por marca está na tabela.']}
          aside={onNavigate ? <button type="button" className={link} onClick={() => go('ads-brand')}>Ver verba por marca</button> : undefined}>
          {charts?.brands && <Chart label="Participação de cada marca no faturamento e no investimento" option={charts.brands} style={{ height: Math.max(220, ch.brands.rows.length * 34) }} notMerge />}
          <DataTableToggle caption="Marcas: faturamento e investimento" columns={['Marca', '% do faturamento', '% do investimento']}
            rows={ch.brands.rows.map((r) => [r.brand, r.revenue_share == null ? 'indisponível' : pct(r.revenue_share), pct(r.spend_share)])} />
        </Chapter>
      )}

      <section id="story-actions" className={cx(CARD, 'flex scroll-mt-24 flex-col gap-3 p-5 lg:p-6')} aria-labelledby="story-actions-title">
        <h2 id="story-actions-title" className="m-0 text-lg font-bold text-ink">O que fazer agora</h2>
        {ch.actions.items.length === 0 ? <p className="m-0 text-sm text-muted">Nenhuma ação comprovada pelos dados deste mês.</p> : (
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {ch.actions.items.map((action, index) => (
              <li key={action.id} className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-3 rounded-lg border border-line-subtle bg-surface-subtle px-3.5 py-3 md:grid-cols-[28px_minmax(0,1fr)_auto]">
                <span className="grid size-7 place-items-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-ink">{index + 1}</span>
                <div className="min-w-0">
                  <strong className="text-base text-ink">{action.title}</strong>
                  <p className="m-0 mt-0.5 text-xs leading-normal text-muted">{action.detail}</p>
                </div>
                <div className="col-start-2 flex items-center justify-between gap-3 md:col-start-3 md:justify-end">
                  {action.impact && (
                    <span className="flex flex-col text-right text-base font-bold text-negative tabular-nums">
                      {formatMoney(action.impact)}<small className="text-xs font-semibold text-faint">{action.impact_label}</small>
                    </span>
                  )}
                  {onNavigate && <Button size="sm" onClick={() => go(action.view)}>Abrir <ArrowRight size={13} aria-hidden /></Button>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section id="story-trust" className={cx(CARD, 'flex scroll-mt-24 flex-col gap-3 p-5 lg:p-6')} aria-labelledby="story-trust-title">
        <h2 id="story-trust-title" className="m-0 text-lg font-bold text-ink">Quanto confiar nestes números</h2>
        {ch.trust.items.length === 0 ? <p className="m-0 text-sm text-muted">Sem lacunas conhecidas neste mês.</p> : (
          <ul className="m-0 flex flex-col gap-2 pl-4 text-sm leading-normal text-text">
            {ch.trust.items.map((gap) => (
              <li key={gap.id}>
                <strong className="text-ink">{gap.title}</strong> — {gap.detail}{gap.blocks ? <> <span className="text-faint">Afeta: {gap.blocks}</span></> : null}
                {onNavigate && gap.view && gap.action && <> <button type="button" className={link} onClick={() => go(gap.view as string)}>{gap.action}</button></>}
              </li>
            ))}
          </ul>
        )}
        <div id="story-settings" className="scroll-mt-24"><ProfitSettings /></div>
      </section>

      {selectedKpi && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/35 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kpi-drawer-title"
          onClick={() => setSelectedKpi(null)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto border-l border-line bg-surface p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-xs font-semibold tracking-wider text-muted uppercase">Detalhe do indicador</span>
                <h3 id="kpi-drawer-title" className="m-0 mt-1 text-xl font-bold text-ink">{selectedKpi.label}</h3>
              </div>
              <button
                type="button"
                aria-label="Fechar detalhe"
                onClick={() => setSelectedKpi(null)}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-sm border border-line bg-surface text-muted transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                <X size={16} aria-hidden />
              </button>
            </div>

            <div className={cx('rounded-xl border p-4', selectedKpi.incomplete ? 'border-dashed border-warning/50 bg-warning-soft/50' : 'border-line bg-surface-subtle')}>
              <span className="text-xs font-medium text-muted">Valor no período ({story.label})</span>
              <strong className="mt-1 block text-3xl font-bold text-ink tabular-nums">{selectedKpi.value}</strong>
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                {selectedKpi.isSample && <Sparkles size={11} aria-hidden />}
                {selectedKpi.statusLabel}
              </span>
            </div>

            {selectedKpi.about && (
              <div>
                <h4 className="m-0 text-xs font-semibold tracking-wider text-muted uppercase">O que mede</h4>
                <p className="m-0 mt-1 text-sm leading-relaxed text-text">{selectedKpi.about}</p>
              </div>
            )}

            {selectedKpi.formulaNote && (
              <div className="rounded-lg border border-line-subtle bg-surface-subtle p-3">
                <h4 className="m-0 text-xs font-semibold tracking-wider text-muted uppercase">Regra de cálculo</h4>
                <p className="m-0 mt-1 text-xs leading-relaxed text-text">{selectedKpi.formulaNote}</p>
              </div>
            )}

            {selectedKpi.note && (
              <p className="m-0 text-xs leading-relaxed text-muted">{selectedKpi.note}</p>
            )}

            <div className="mt-auto flex flex-wrap gap-2 border-t border-line-subtle pt-4">
              {onNavigate && selectedKpi.actionView && selectedKpi.actionLabel && (
                <Button
                  variant="primary"
                  onClick={() => {
                    const view = selectedKpi.actionView as string
                    setSelectedKpi(null)
                    go(view)
                  }}
                >
                  {selectedKpi.actionLabel} <ArrowRight size={14} aria-hidden />
                </Button>
              )}
              <Button variant="secondary" onClick={() => setSelectedKpi(null)}>Fechar</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
