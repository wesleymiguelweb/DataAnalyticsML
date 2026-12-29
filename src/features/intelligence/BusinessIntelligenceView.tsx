import { moneyAxis } from '../../design-system/chartLayout'
import { useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CircleAlert, Info, Table2, Target } from 'lucide-react'
import { Chart } from '../../design-system/Chart'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Callout, EmptyState, Skeleton, StatusPill } from '../../design-system/primitives'
import { GridBackdrop } from '../../design-system/GridBackdrop'
import { HeatmapMatrix, type HeatmapCellData } from '../../design-system/HeatmapMatrix'
import { Reveal } from '../../design-system/Reveal'
import {
  businessIntelligenceSchema,
  type BusinessIntelligenceMonth,
  type BusinessIntelligenceResponse,
  type BusinessIntelligenceShareRow,
  type BusinessIntelligenceYearOverYearPair,
} from '../../../frontend/contracts/analytics.schema'
import { api } from '../../lib/api'
import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
import {
  decimalSign,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatMoney,
  formatPercent,
  type DecimalString,
} from '../../lib/format'

type Props = { onNavigate: (view: string) => void }

const CARD = 'rounded-xl border border-line bg-surface'
const money = (value: DecimalString | null | undefined) => formatMoney(value ?? null, 'BRL')
const count = (value: DecimalString | null | undefined) => formatDecimal(value ?? null, 0) ?? '—'
const pct = (value: DecimalString | null | undefined, decimals = 1) => formatPercent(value ?? null, { decimals })

const SEVERITY: Record<string, { label: string; tone: 'negative' | 'warning' | 'neutral'; icon: typeof AlertTriangle }> = {
  high: { label: 'Alto', tone: 'negative', icon: AlertTriangle },
  medium: { label: 'Médio', tone: 'warning', icon: CircleAlert },
  low: { label: 'Baixo', tone: 'neutral', icon: Info },
}

/** Rótulo honesto da origem de cada mês: a série usa dois relatórios e nunca esconde qual. */
const SOURCE_LABEL: Record<string, string> = {
  mes: 'Desempenho dos produtos (por mês)',
  dia: 'Desempenho dos produtos (por dia)',
  negocio: 'Evolução do negócio',
}

function Panel({ title, lead, children, action }: { title: string; lead?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <Reveal>
      <section className={cx(CARD, 'flex flex-col gap-3 p-5')} aria-label={title}>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex max-w-3xl flex-col gap-1">
            <h3 className="m-0 text-base font-bold text-ink">{title}</h3>
            {lead && <p className="m-0 text-sm leading-relaxed text-muted">{lead}</p>}
          </div>
          {action}
        </header>
        {children}
      </section>
    </Reveal>
  )
}

function Tile({ label, value, hint, tone = 'neutral', delay = 0 }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'neutral' | 'positive' | 'negative' | 'warning'; delay?: number }) {
  return (
    <Reveal delay={delay} className="h-full">
      <article className={cx(CARD, 'flex h-full flex-col gap-1 px-4 py-3')}>
        <span className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</span>
        <strong className={cx('text-xl font-bold tabular-nums', tone === 'negative' ? 'text-negative' : tone === 'positive' ? 'text-positive' : tone === 'warning' ? 'text-warning' : 'text-ink')}>{value}</strong>
        {hint && <small className="text-xs leading-normal text-faint">{hint}</small>}
      </article>
    </Reveal>
  )
}

function Change({ value, from }: { value: DecimalString | null; from: string | null }) {
  if (value == null) return <span className="text-xs text-faint">sem mês fechado anterior</span>
  const sign = decimalSign(value)
  const Icon = sign === -1 ? ArrowDownRight : ArrowUpRight
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs font-bold tabular-nums', sign === 1 ? 'text-positive' : sign === -1 ? 'text-negative' : 'text-muted')}>
      {sign !== 0 && <Icon size={13} aria-hidden />}
      {sign === 1 ? '+' : ''}{formatPercent(value, { decimals: 1 })}{from ? ` sobre ${from}` : ''}
    </span>
  )
}

function MonthTable({ months }: { months: BusinessIntelligenceMonth[] }) {
  const [open, setOpen] = useState(false)
  const head = ['Mês', 'Origem', 'Situação', 'Faturamento', 'Vendas', 'Ticket', 'Conversão', 'Gasto Ads', 'TACOS bruto', 'Sobra após Ads', 'Variação']
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" variant="ghost" className="self-start" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Table2 size={14} aria-hidden /> {open ? 'Ocultar tabela mês a mês' : 'Ver tabela mês a mês'}
      </Button>
      {open && (
        <div className="max-h-96 overflow-auto rounded-md border border-line-subtle">
          <table className="w-full border-collapse text-xs">
            <caption className="sr-only">Faturamento, publicidade e sobra por mês</caption>
            <thead className="sticky top-0 bg-surface-subtle">
              <tr>{head.map((column, index) => <th key={column} scope="col" className={cx('px-3 py-2 font-semibold whitespace-nowrap text-muted', index > 2 ? 'text-right' : 'text-left')}>{column}</th>)}</tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className="border-t border-line-subtle">
                  <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">{m.label}</th>
                  <td className="px-3 py-1.5 text-left text-faint">{SOURCE_LABEL[m.source ?? ''] ?? '—'}</td>
                  <td className="px-3 py-1.5 text-left">{m.complete ? 'Fechado' : `Parcial (${m.days_covered}/${m.days_in_month})`}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(m.gross)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{count(m.sales_count)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(m.ticket)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.conversion_pct == null ? 'mês parcial' : pct(m.conversion_pct, 2)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{money(m.ads_spend)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.tacos_gross == null ? '—' : pct(m.tacos_gross, 2)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.media_margin == null ? '—' : money(m.media_margin)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{m.change_pct == null ? '—' : formatPercent(m.change_pct, { decimals: 1, signed: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** Cada mês fechado ao lado do mesmo mês do ano anterior: a comparação que tira a época do ano da conta. */
function YearOverYearTable({ pairs }: { pairs: BusinessIntelligenceYearOverYearPair[] }) {
  return (
    <div className="overflow-auto rounded-md border border-line-subtle">
      <table className="w-full border-collapse text-xs">
        <caption className="sr-only">Faturamento de cada mês contra o mesmo mês do ano anterior</caption>
        <thead className="bg-surface-subtle">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Mês</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Faturamento</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Ano anterior</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Variação</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Vendas</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Vendas no ano anterior</th>
          </tr>
        </thead>
        <tbody>
          {pairs.map((pair) => (
            <tr key={pair.month} className="border-t border-line-subtle">
              <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">{pair.label} <span className="font-normal text-faint">× {pair.previous_label}</span></th>
              <td className="px-3 py-1.5 text-right tabular-nums">{money(pair.gross)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{money(pair.previous_gross)}</td>
              <td className="px-3 py-1.5 text-right">{pair.change_pct == null ? '—' : <Change value={pair.change_pct} from={null} />}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{count(pair.sales_count)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{count(pair.previous_sales_count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ShareTable({ rows, keyLabel, caption }: { rows: BusinessIntelligenceShareRow[]; keyLabel: string; caption: string }) {
  return (
    <div className="overflow-auto rounded-md border border-line-subtle">
      <table className="w-full border-collapse text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-subtle">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">{keyLabel}</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Faturamento</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">% do total</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Compradores</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">% deles</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Conversão</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Por comprador</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key || row.label} className="border-t border-line-subtle">
              <th scope="row" className="px-3 py-1.5 text-left font-semibold text-ink">{row.label}</th>
              <td className="px-3 py-1.5 text-right tabular-nums">{money(row.gross)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{pct(row.share_pct)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{count(row.buyers)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{pct(row.buyers_pct)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{pct(row.conversion_pct, 2)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{money(row.gross_per_buyer)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Inteligência comercial: a leitura de decisão do negócio — faturamento por mês, o resultado que a origem
 * sustenta, onde o dinheiro está concentrado, onde vaza e onde focar.
 *
 * Toda conta vem do servidor. A tela só desenha e repete o que a origem declara: mês parcial fica marcado,
 * componente ausente aparece com o que importar para fechá-lo, e o que a planilha não sustenta (margem por
 * produto, sazonalidade, participação de mercado) aparece como indisponível com o motivo — nunca como zero.
 */
export function BusinessIntelligenceView({ onNavigate }: Props) {
  const themeMode = useThemeMode()
  const [ranking, setRanking] = useState<'revenue' | 'orders'>('revenue')
  const query = useQuery({
    queryKey: ['business-intelligence'],
    queryFn: () => api<unknown>('/api/v1/analytics/business-intelligence')
      .then((payload) => businessIntelligenceSchema.parse(payload) as BusinessIntelligenceResponse),
  })
  const data = query.data
  const months = useMemo(() => data?.months ?? [], [data])

  const monthsOption = useMemo(() => {
    if (!months.length) return null
    const pal = dvpPalette(themeMode)
    const closed = months.map((m) => (m.complete && m.gross ? Number(m.gross) : null))
    const partial = months.map((m) => (!m.complete && m.gross ? Number(m.gross) : null))
    return {
      tooltip: {
        trigger: 'axis' as const,
        backgroundColor: C.tooltipBg,
        borderWidth: 0,
        textStyle: { color: C.tooltipInk, fontSize: 12 },
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const m = months[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!m) return ''
          return formatRichTooltip({
            title: m.label,
            subtitle: m.complete ? 'Mês fechado' : 'Mês parcial',
            rows: [
              { label: 'Vendas brutas', value: formatMoney(m.gross ?? null, 'BRL'), dotColor: pal.revenue, tone: 'info' },
              { label: 'Conversão', value: m.conversion_pct ? `${pct(m.conversion_pct)}` : 'Indisponível', dotColor: pal.efficiency, tone: 'warning' },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 12, itemHeight: 8, textStyle: { color: C.n500, fontSize: 12 } },
      grid: { left: 8, right: 44, top: 16, bottom: 40, containLabel: true },
      xAxis: { type: 'category' as const, data: months.map((m) => m.label), axisLabel: { color: C.n500, fontSize: 12 }, axisTick: { show: false } },
      yAxis: [
        { type: 'value' as const, axisLabel: { color: C.n500, fontSize: 12, formatter: (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)} mil` : String(v)) }, splitLine: { lineStyle: { color: C.n100 } } },
        { type: 'value' as const, axisLabel: { color: C.n500, fontSize: 12, formatter: (v: number) => `${v}%` }, splitLine: { show: false } },
      ],
      series: [
        { name: 'Mês fechado', type: 'bar' as const, stack: 'gross', data: closed, itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 46 },
        { name: 'Mês parcial', type: 'bar' as const, stack: 'gross', data: partial, itemStyle: { color: C.n300, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 46 },
        { name: 'Conversão', type: 'line' as const, yAxisIndex: 1, smooth: 0.25, data: months.map((m) => (m.conversion_pct ? Number(m.conversion_pct) : null)), itemStyle: { color: pal.efficiency }, lineStyle: { color: pal.efficiency, width: 2.5 }, connectNulls: false },
      ],
    }
  }, [months, themeMode])

  const paretoOption = useMemo(() => {
    const rows = (data?.products?.rows ?? []).slice(0, 15)
    if (rows.length < 2) return null
    const pal = dvpPalette(themeMode)
    return {
      tooltip: {
        trigger: 'axis' as const,
        backgroundColor: C.tooltipBg,
        borderWidth: 0,
        textStyle: { color: C.tooltipInk, fontSize: 12 },
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const row = rows[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!row) return ''
          return formatRichTooltip({
            title: `Posição #${row.position}`,
            subtitle: row.title ?? null,
            rows: [
              { label: 'Receita de Ads', value: formatMoney(row.revenue ?? null, 'BRL'), dotColor: pal.revenue, tone: 'positive' },
              { label: 'Acumulado', value: pct(row.cumulative_pct), dotColor: pal.efficiency },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 12, itemHeight: 8, textStyle: { color: C.n500, fontSize: 12 } },
      grid: { left: 8, right: 44, top: 16, bottom: 40, containLabel: true },
      xAxis: { type: 'category' as const, data: rows.map((row) => String(row.position)), axisLabel: { color: C.n500, fontSize: 12 }, axisTick: { show: false } },
      yAxis: [
        { type: 'value' as const, axisLabel: { color: C.n500, fontSize: 12, formatter: (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)} mil` : String(v)) }, splitLine: { lineStyle: { color: C.n100 } } },
        { type: 'value' as const, max: 100, axisLabel: { color: C.n500, fontSize: 12, formatter: (v: number) => `${v}%` }, splitLine: { show: false } },
      ],
      series: [
        { name: 'Receita de Ads', type: 'bar' as const, data: rows.map((row) => (row.revenue ? Number(row.revenue) : null)), itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 34 },
        { name: 'Acumulado', type: 'line' as const, yAxisIndex: 1, smooth: 0.2, data: rows.map((row) => (row.cumulative_pct ? Number(row.cumulative_pct) : null)), itemStyle: { color: pal.efficiency }, lineStyle: { color: pal.efficiency, width: 2 } },
      ],
    }
  }, [data, themeMode])

  const bandsOption = useMemo(() => {
    const rows = data?.where_money_is?.bands ?? []
    if (rows.length < 2) return null
    const pal = dvpPalette(themeMode)
    return {
      tooltip: {
        trigger: 'axis' as const,
        backgroundColor: C.tooltipBg,
        borderWidth: 0,
        textStyle: { color: C.tooltipInk, fontSize: 12 },
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const row = rows[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: 'Faixa de faturamento',
            rows: [
              { label: 'Vendas brutas', value: formatMoney(row.gross ?? null, 'BRL'), dotColor: pal.revenue, tone: 'info' },
              { label: 'Participação', value: pct(row.share_pct) },
            ],
          })
        },
      },
      grid: { left: 8, right: 84, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value' as const, axisLabel: { color: C.n500, fontSize: 12, formatter: moneyAxis }, splitLine: { lineStyle: { color: C.n100 } } },
      yAxis: { type: 'category' as const, data: rows.map((row) => row.label), axisLabel: { color: C.n500, fontSize: 12 }, axisTick: { show: false } },
      series: [{
        type: 'bar' as const,
        data: rows.map((row) => (row.gross ? Number(row.gross) : null)),
        itemStyle: { color: pal.revenue, borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: 'right' as const, color: C.n600, fontSize: 12, formatter: (p: { dataIndex: number }) => { const r = rows[p.dataIndex]; return r?.share_pct == null ? (r?.gross == null ? '' : moneyAxis(Number(r.gross))) : pct(r.share_pct) } },
        barMaxWidth: 22,
      }],
    }
  }, [data, themeMode])

  const heading = (
    <div className="relative overflow-hidden rounded-xl border border-line bg-surface px-5 py-5">
      <GridBackdrop />
      <header className="relative z-10 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Financeiro</span>
          <h2 className="m-0 mt-1 text-xl font-bold text-ink">Inteligência comercial</h2>
          <p className="m-0 mt-1 text-sm text-muted">Faturamento mês a mês, onde o dinheiro está concentrado, onde ele vaza e onde focar — com o que as planilhas do Mercado Livre sustentam, e o que falta dito na cara.</p>
        </div>
      </header>
    </div>
  )

  if (query.isLoading) return <div className="flex flex-col gap-4 font-sans">{heading}<Skeleton lines={8} /></div>
  if (query.isError) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}
        <Callout tone="negative" alert title="Não foi possível montar a inteligência comercial">{(query.error as Error).message}</Callout>
      </div>
    )
  }
  if (!data || data.status === 'empty' || !months.length) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}
        <EmptyState
          title="Falta o relatório da conta"
          description={data?.message ?? 'Exporte Métricas › Desempenho dos produtos e Evolução do negócio e importe em Dados › Importar planilhas.'}
          action={<Button variant="primary" onClick={() => onNavigate('import')}>Importar planilhas</Button>}
        />
      </div>
    )
  }

  const result = data.result
  const products = data.products
  // Só o backend que lê "Vendas por publicidade" ranqueia venda atribuída; os demais usam a planilha de vendas.
  const productsFromSales = products?.basis?.startsWith('ml_') ?? false
  const productRows = ranking === 'orders' ? (products?.rows_by_orders ?? products?.rows ?? []) : (products?.rows ?? [])
  const where = data.where_money_is
  const trend = data.trend
  const lastClosed = [...months].reverse().find((m) => m.complete)
  const heatmap = data.campaign_heatmap
  const heatMonthLabel = new Map(heatmap.months.map((m) => [m.month, m.label]))
  // Number() aqui é só escala de desenho da intensidade (como nos gráficos); valores exibidos vêm do servidor.
  const heatMax = Math.max(0, ...heatmap.rows.flatMap((row) => row.cells.map((cell) => (cell.spend == null ? 0 : Number(cell.spend)))))
  const heatmapCells: HeatmapCellData[][] = heatmap.rows.map((row) =>
    row.cells.map((cell) => {
      const label = heatMonthLabel.get(cell.month) ?? cell.month
      if (cell.spend == null) {
        return {
          valueLabel: '—', intensity: 0, empty: true,
          ariaLabel: `${row.campaign} em ${label}: sem gasto registrado`,
          detailTitle: `${row.campaign} · ${label}`, detailRows: [],
        }
      }
      return {
        valueLabel: money(cell.spend),
        intensity: heatMax > 0 ? Number(cell.spend) / heatMax : 0,
        ariaLabel: `${row.campaign} em ${label}: gasto ${money(cell.spend)}`,
        detailTitle: `${row.campaign} · ${label}`,
        detailRows: [
          { label: 'Gasto no mês', value: money(cell.spend) },
          { label: 'Participação no gasto da campanha', value: pct(cell.share_pct) },
          { label: 'Gasto da campanha (meses fechados)', value: money(row.total) },
        ],
      }
    }),
  )

  return (
    <div className="flex flex-col gap-4 font-sans">
      {heading}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <StatusPill tone="info">Agregado do Mercado Livre</StatusPill>
        <span>
          {months[0].label} a {months[months.length - 1].label} · {data.coverage?.complete} de {data.coverage?.months} meses fechados
          {' '}· dados até {formatDate(data.data_as_of, '—')} · calculado em {formatDateTime(data.calculated_at)}
        </span>
      </div>
      <p className="m-0 text-xs leading-normal text-faint">{data.rules?.gross}</p>

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
        <Tile
          delay={0}
          label="Faturamento (meses fechados)"
          value={money(result?.gross)}
          hint={result?.months.length ? `Soma de ${result.months.join(', ')}.` : 'Nenhum mês fechado com Ads do mês inteiro.'}
        />
        <Tile
          delay={60}
          label="Gasto em Ads"
          value={money(result?.ads_spend)}
          hint={result?.ads_share_pct ? `${pct(result.ads_share_pct, 2)} do faturamento (TACOS bruto).` : 'Sem relatório de Ads cobrindo o mês inteiro.'}
        />
        <Tile
          delay={120}
          label={result?.contribution_after_ads ? 'Lucro depois dos Ads' : 'Sobra depois dos Ads'}
          value={money(result?.contribution_after_ads ?? result?.media_margin)}
          hint={!result?.contribution_after_ads ? 'Não é lucro: ainda falta descontar tarifa, frete, imposto e produto.'
            : result.contribution_status === 'estimated' ? 'Estimativa: parte das vendas usa o custo padrão.' : 'Já sem tarifa, frete, imposto e produto.'}
          tone={result?.contribution_after_ads ? undefined : 'warning'}
        />
        <Tile
          delay={180}
          label={lastClosed ? `Último mês fechado (${lastClosed.label})` : 'Último mês fechado'}
          value={money(lastClosed?.gross)}
          hint={lastClosed ? <Change value={lastClosed.change_pct} from={lastClosed.change_from} /> : '—'}
        />
      </div>

      <Panel
        title="Faturamento por mês"
        lead="Barras: vendas brutas do mês (as cinza são meses parciais, que ficam fora de toda soma e comparação). Linha: conversão, só em mês fechado."
      >
        {monthsOption && <Chart label="Faturamento e conversão por mês" style={{ height: 340 }} option={monthsOption} />}
        <MonthTable months={months} />
        {months.some((m) => !m.complete) && (
          <Callout tone="info" title="Meses parciais nesta base">
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
              {months.filter((m) => !m.complete).map((m) => (
                <li key={m.month}><strong>{m.label}:</strong> {m.partial_reason}</li>
              ))}
            </ul>
          </Callout>
        )}
      </Panel>

      <Panel
        title="Lucro e perda: até onde a planilha vai"
        lead={result?.note}
        action={<Button size="sm" variant="ghost" onClick={() => onNavigate('import')}>Importar o que falta</Button>}
      >
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
          {(result?.unavailable_components ?? []).map((component) => (
            <article key={component.id} className={cx(CARD, 'flex flex-col gap-1 border-dashed px-4 py-3')}>
              <div className="flex items-center gap-2">
                <StatusPill tone="warning">indisponível</StatusPill>
                <strong className="text-sm font-bold text-ink">{component.label}</strong>
              </div>
              <small className="text-xs leading-normal text-muted">{component.why}</small>
              <small className="text-xs leading-normal text-faint">{component.how_to_fix}</small>
            </article>
          ))}
        </div>
        {result?.months_without_ads?.length ? (
          <p className="m-0 text-xs leading-normal text-faint">
            Mês fechado sem relatório de Ads do mês inteiro, fora desta soma: {result.months_without_ads.join(', ')}.
          </p>
        ) : null}
      </Panel>

      {where && where.status === 'ok' && (
        <Panel
          title="Onde está o dinheiro"
          lead={where.note}
        >
          {bandsOption && <Chart label="Faturamento por faixa de preço" style={{ height: 190 }} option={bandsOption} />}
          <ShareTable rows={where.bands} keyLabel="Faixa de preço" caption="Faturamento e compradores por faixa de preço" />
          <h4 className="m-0 mt-2 text-sm font-bold text-ink">Quem compra</h4>
          <ShareTable rows={where.buyer_types} keyLabel="Tipo de comprador" caption="Faturamento e compradores por tipo de comprador" />
        </Panel>
      )}
      {where && where.status === 'unavailable' && (
        <Panel title="Onde está o dinheiro">
          <Callout tone="info" title="Sem corte por faixa de preço e tipo de comprador">{where.reason}</Callout>
        </Panel>
      )}

      {heatmap.status === 'ok' && heatmap.rows.length > 0 ? (
        <Panel title="Gasto de Ads por campanha × mês" lead={heatmap.note}>
          <HeatmapMatrix
            caption="Gasto de Ads por campanha em cada mês fechado"
            rowHeaderLabel="Campanha"
            rows={heatmap.rows.map((row) => row.campaign)}
            columns={heatmap.months.map((month) => month.label)}
            cells={heatmapCells}
          />
          <p className="m-0 text-xs leading-normal text-faint">
            Fonte: {heatmap.basis}. Clique numa célula para o detalhe; célula tracejada = campanha sem gasto registrado no mês. Mês parcial fica fora do mapa.
          </p>
        </Panel>
      ) : heatmap.status === 'unavailable' ? (
        <Panel title="Gasto de Ads por campanha × mês">
          <Callout tone="info" title="Sem mapa campanha × mês">{heatmap.reason}</Callout>
        </Panel>
      ) : null}

      {products && products.status === 'partial_actual' && (
        <Panel
          title="Produtos: mais vendido × maior receita"
          lead={products.note}
        >
          {products.best_sellers && (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
              <Tile
                label="Mais vendido (por nº de vendas)"
                value={<span className="text-base">{products.best_sellers.by_orders?.title ?? products.best_sellers.by_orders?.sold_id ?? '—'}</span>}
                hint={products.best_sellers.by_orders
                  ? `${count(products.best_sellers.by_orders.orders)} vendas · ticket ${money(products.best_sellers.by_orders.ticket)} · ${money(products.best_sellers.by_orders.revenue)}`
                  : '—'}
              />
              <Tile
                label="Maior receita de Ads"
                value={<span className="text-base">{products.best_sellers.by_revenue?.title ?? products.best_sellers.by_revenue?.sold_id ?? '—'}</span>}
                hint={products.best_sellers.by_revenue
                  ? `${count(products.best_sellers.by_revenue.orders)} vendas · ticket ${money(products.best_sellers.by_revenue.ticket)} · ${money(products.best_sellers.by_revenue.revenue)}`
                  : '—'}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Ordem do ranking de produtos">
            <Button size="sm" variant={ranking === 'revenue' ? 'primary' : 'ghost'} aria-pressed={ranking === 'revenue'} onClick={() => setRanking('revenue')}>Por receita</Button>
            <Button size="sm" variant={ranking === 'orders' ? 'primary' : 'ghost'} aria-pressed={ranking === 'orders'} onClick={() => setRanking('orders')}>Por nº de vendas</Button>
          </div>
          <div className="flex flex-wrap gap-3 text-sm text-muted">
            <span><strong className="text-ink">{products.totals?.products}</strong> produtos com venda{productsFromSales ? '' : ' atribuída a Ads'}</span>
            <span>·</span>
            <span>os 10 primeiros fazem <strong className="text-ink">{pct(products.totals?.top10_pct)}</strong> da receita{productsFromSales ? '' : ' de Ads'}</span>
            {products.totals?.products_to_80_pct != null && (
              <>
                <span>·</span>
                <span><strong className="text-ink">{products.totals.products_to_80_pct}</strong> produtos fazem 80%</span>
              </>
            )}
          </div>
          {paretoOption && <Chart label={`Receita${productsFromSales ? '' : ' de Ads'} por produto, do maior para o menor, com acumulado`} style={{ height: 320 }} option={paretoOption} />}
          {products.margin?.status !== 'complete' && (
            <Callout tone="warning" title={products.margin?.status === 'estimated' ? 'Margem por produto é estimada' : 'Falta custo para a margem por produto'}>
              {products.margin?.reason} <span className="text-faint">{products.margin?.how_to_fix}</span>{' '}
              <button type="button" className="link-button" onClick={() => onNavigate('costs')}>Informar custos</button>
            </Callout>
          )}
          <div className="max-h-96 overflow-auto rounded-md border border-line-subtle">
            <table className="w-full border-collapse text-xs">
              <caption className="sr-only">Produtos por receita de Ads</caption>
              <thead className="sticky top-0 bg-surface-subtle">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">#</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold text-muted">Anúncio</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Receita de Ads</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Vendas</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Ticket</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">% da receita</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">% das vendas</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold text-muted">Margem</th>
                </tr>
              </thead>
              <tbody>
                {productRows.map((row) => (
                  <tr key={row.sold_id} className="border-t border-line-subtle">
                    <td className="px-3 py-1.5 text-left tabular-nums text-faint">{row.position}</td>
                    <th scope="row" className="max-w-xs truncate px-3 py-1.5 text-left font-semibold text-ink" title={row.title ?? row.sold_id}>
                      {row.title ?? row.sold_id}
                    </th>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(row.revenue)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{count(row.orders)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(row.ticket)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{pct(row.share_pct)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-faint">{pct(row.orders_share_pct)}</td>
                    <td className="px-3 py-1.5 text-right text-faint">indisponível</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="m-0 text-xs leading-normal text-faint">
            Mostrando {productRows.length} de {products.totals?.products} produtos, ordenados por {ranking === 'orders' ? 'número de vendas' : 'receita de Ads'}.
          </p>
        </Panel>
      )}
      {products && products.status === 'unavailable' && (
        <Panel title="Produtos">
          <Callout tone="info" title="Sem receita por produto">{products.reason}</Callout>
        </Panel>
      )}

      {data.leaks.length > 0 && (
        <Panel
          title="Onde o dinheiro vaza"
          lead="Só achados com evidência na base. Cada um diz o valor, se foi observado ou estimado e de qual relatório saiu."
        >
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {data.leaks.map((leak) => {
              const severity = SEVERITY[leak.severity] ?? SEVERITY.low
              const Icon = severity.icon
              return (
                <li key={leak.id} className={cx(CARD, 'flex flex-col gap-1.5 px-4 py-3')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon size={15} className={severity.tone === 'negative' ? 'text-negative' : severity.tone === 'warning' ? 'text-warning' : 'text-info'} aria-hidden />
                    <strong className="text-sm font-bold text-ink">{leak.title}</strong>
                    <StatusPill tone={severity.tone === 'negative' ? 'negative' : severity.tone === 'warning' ? 'warning' : 'neutral'}>{severity.label}</StatusPill>
                    <StatusPill tone={leak.basis === 'observado' ? 'info' : 'warning'}>{leak.basis}</StatusPill>
                    {leak.value != null && (
                      <span className="ml-auto text-base font-bold tabular-nums text-ink">
                        {leak.unit === 'money' ? money(leak.value) : leak.unit === 'percent' ? pct(leak.value, 2) : count(leak.value)}
                      </span>
                    )}
                  </div>
                  <p className="m-0 text-sm leading-relaxed text-text">{leak.text}</p>
                  <small className="text-xs text-faint">Fonte: {leak.source}</small>
                </li>
              )
            })}
          </ul>
        </Panel>
      )}

      {data.focus.length > 0 && (
        <Panel title="Onde focar" lead="Leitura da concentração: onde um movimento pequeno move o resultado.">
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {data.focus.map((item) => (
              <li key={item.id} className="flex items-start gap-2.5 text-sm leading-relaxed text-text">
                <Target size={16} className="mt-0.5 shrink-0 text-brand-ink" aria-hidden />
                <span><strong className="text-ink">{item.title}:</strong> {item.text} <span className="text-faint">({item.source})</span></span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="Tendência e comparação com o ano anterior">
        {trend?.status === 'ok' ? (
          <>
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
              <Tile label="Direção" value={trend.direction ?? '—'} hint={`${trend.months_up ?? 0} mês(es) de alta, ${trend.months_down ?? 0} de baixa.`} />
              <Tile label="Variação média por mês" value={pct(trend.avg_change_pct)} hint={trend.note} />
            </div>
            {trend.seasonality.status === 'ok' && trend.seasonality.pairs?.length ? (
              <>
                <p className="m-0 text-sm text-muted">{trend.seasonality.reason}</p>
                <YearOverYearTable pairs={trend.seasonality.pairs} />
              </>
            ) : (
              <Callout tone="info" title="Comparação com o ano anterior indisponível">
                {trend.seasonality.reason} <span className="text-faint">{trend.seasonality.how_to_fix}</span>
              </Callout>
            )}
          </>
        ) : (
          <Callout tone="info" title="Histórico insuficiente para tendência">
            {trend?.reason} <span className="text-faint">{trend?.how_to_fix}</span>
          </Callout>
        )}
      </Panel>

      <Panel title="Participação de mercado">
        <Callout tone="info" title="Sem fonte: não é possível calcular">
          <p className="m-0">{data.market_share.reason}</p>
          <ul className="m-0 mt-1.5 flex list-disc flex-col gap-1 pl-5 text-sm">
            {data.market_share.what_would_be_needed.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <p className="m-0 mt-1.5 text-xs text-faint">{data.market_share.do_not_confuse}</p>
        </Callout>
      </Panel>

      <Panel title="Como ler estes números">
        <dl className="m-0 grid gap-x-6 gap-y-2 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
          {Object.entries(data.rules ?? {}).map(([key, text]) => (
            <div key={key} className="flex flex-col gap-0.5">
              <dt className="text-xs font-bold tracking-wide text-muted uppercase">{key}</dt>
              <dd className="m-0 text-sm leading-relaxed text-text">{text}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  )
}
