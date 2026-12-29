import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, MetricCard, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { formatDate, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import { QueryView } from '../query/QueryView'

type Month = { month: string; cancellations: number; claims: number; other: number; rate_pct: string | null }
type Cause = {
  id: string; label: string; owner: 'loja' | 'entrega' | 'comprador' | 'indefinido'; action: string
  orders: number; share_pct: string | null; lost_value: string | null; reputation_orders: number
}
type Product = {
  title: string; listing_ids: string[]; problem_orders: number; matched_orders: number; orders: number | null
  min_rate_pct: string | null; above_account: boolean; reputation_orders: number; main_cause: string
}
type Problems =
  | { status: 'unavailable'; reason: string }
  | {
      status: 'ok' | 'empty'
      period: { from: string | null; to: string | null }
      headline: string
      findings: string[]
      totals: { orders: number; cancellations: number; claims: number; reputation_orders: number; rate_pct: string | null }
      value: { status: string; lost_amount: string | null; matched_orders: number; orders: number; coverage_pct: string | null; note: string | null }
      causes: Cause[]
      months: Month[]
      products: Product[]
      products_total: number
      how_to_read: string[]
    }

const OWNER: Record<Cause['owner'], { label: string; tone: Tone }> = {
  loja: { label: 'Depende da loja', tone: 'warning' },
  entrega: { label: 'Entrega', tone: 'info' },
  comprador: { label: 'Comprador', tone: 'neutral' },
  indefinido: { label: 'Sem motivo', tone: 'neutral' },
}
const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(2, 4)}`

function MonthsChart({ months }: { months: Month[] }) {
  const mode = useThemeMode()
  const option = useMemo(() => {
    const c = dvpPalette(mode)
    const bar = (name: string, color: string, value: (m: Month) => number) => ({
      name, type: 'bar' as const, stack: 'casos', barMaxWidth: 28, data: months.map(value),
      itemStyle: { color, borderColor: c.surface, borderWidth: 1 },
    })
    return {
      grid: { left: 40, right: 12, top: 36, bottom: 28 },
      legend: { top: 0, left: 0, textStyle: { color: c.neutral } },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (input: unknown) => {
          const m = months[(Array.isArray(input) ? (input[0] as { dataIndex: number }) : (input as { dataIndex: number })).dataIndex]
          return m ? formatRichTooltip({
            title: monthLabel(m.month),
            rows: [
              { label: 'Cancelamentos', value: formatInteger(m.cancellations) },
              { label: 'Reclamações', value: formatInteger(m.claims) },
              { label: 'Tipo não informado', value: formatInteger(m.other) },
              { label: 'Dos pedidos do mês', value: formatPercent(m.rate_pct, { decimals: 1 }) },
            ],
          }) : ''
        },
      },
      xAxis: { type: 'category', data: months.map((m) => monthLabel(m.month)), axisTick: { show: false }, axisLabel: { color: c.neutral } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: c.grid } }, axisLabel: { color: c.neutral } },
      series: [bar('Cancelamentos', c.revenue, (m) => m.cancellations), bar('Reclamações', c.media, (m) => m.claims), bar('Tipo não informado', c.muted, (m) => m.other)],
    }
  }, [months, mode])
  return <Chart label="Vendas com problema por mês da venda, separadas em cancelamentos, reclamações e tipo não informado" option={option} style={{ height: 260 }} />
}

const PRODUCT_COLUMNS: DataColumn<Product>[] = [
  { id: 'title', header: 'Produto', cell: (p) => <>{p.title}{p.above_account && <> <StatusPill tone="negative">Acima da conta</StatusPill></>}</>, sortValue: (p) => p.title },
  { id: 'problems', header: 'Com problema', align: 'right', cell: (p) => formatInteger(p.problem_orders), sortValue: (p) => p.problem_orders },
  {
    id: 'rate', header: 'Taxa mínima', align: 'right', sortValue: (p) => (p.min_rate_pct === null ? null : Number(p.min_rate_pct)),
    cell: (p) => p.min_rate_pct === null ? '—'
      : <span title={`${p.matched_orders} casos identificados em ${p.orders} pedidos`}>≥ {formatPercent(p.min_rate_pct, { decimals: 1 })}</span>,
  },
  { id: 'reputation', header: 'Na reputação', align: 'right', cell: (p) => formatInteger(p.reputation_orders), sortValue: (p) => p.reputation_orders },
  { id: 'cause', header: 'Motivo mais comum', cell: (p) => p.main_cause, sortValue: (p) => p.main_cause },
]

/** Por que as vendas são canceladas ou reclamadas. Tudo vem pronto do servidor (GET management/sale-problems). */
export function SaleProblemsPanel({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['sale-problems'], queryFn: () => api<Problems>('/api/v1/management/sale-problems') })
  return (
    <QueryBoundary query={query} lines={6}>
      {(data) => {
        if (data.status === 'unavailable') {
          return <EmptyState title="Motivos ainda não importados" description={data.reason}
            action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
        }
        if (data.status === 'empty') return <EmptyState title={data.headline} description="Escolha outro período no topo da tela." />
        return (
          <section aria-label="Motivos de cancelamento e reclamação" className="flex flex-col gap-4">
            <div>
              <h2 className="m-0 text-xl font-bold text-ink">{data.headline}</h2>
              <ul className="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted">
                {data.findings.map((text) => <li key={text}>{text}</li>)}
              </ul>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricCard label="Vendas com problema" value={formatInteger(data.totals.orders)} hint={`${formatPercent(data.totals.rate_pct, { decimals: 1 })} dos pedidos`} />
              <MetricCard label="Cancelamentos" value={formatInteger(data.totals.cancellations)} hint={`${formatInteger(data.totals.claims)} tiveram reclamação`} />
              <MetricCard label="Afetaram a reputação" value={formatInteger(data.totals.reputation_orders)} tone={data.totals.reputation_orders > 0 ? 'negative' : 'neutral'} />
              <MetricCard label="Valor perdido identificado" value={formatMoney(data.value.lost_amount, 'BRL')} hint={`Parcial: ${formatInteger(data.value.matched_orders)} de ${formatInteger(data.value.orders)} vendas`} />
            </div>
            {data.value.note && <Callout tone="info" title="O valor é parcial; a contagem é completa">{data.value.note}</Callout>}
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <div className="surface-card p-4">
                <h3 className="m-0 mb-2 text-base font-bold text-ink">Casos por mês da venda</h3>
                <MonthsChart months={data.months} />
              </div>
              <div className="surface-card overflow-x-auto p-4">
                <h3 className="m-0 mb-2 text-base font-bold text-ink">Motivos e o que fazer</h3>
                <table className="w-full min-w-0! border-collapse text-sm">
                  <thead><tr className="text-left text-xs text-muted"><th scope="col" className="py-1">Motivo</th><th scope="col" className="py-1 text-right">Casos</th></tr></thead>
                  <tbody>
                    {data.causes.map((cause) => (
                      <tr key={cause.id} className="border-t border-line-subtle align-top">
                        <td className="py-2 pr-3">
                          <strong className="text-ink">{cause.label}</strong> <StatusPill tone={OWNER[cause.owner].tone}>{OWNER[cause.owner].label}</StatusPill>
                          <p className="m-0 mt-1 text-xs leading-normal text-muted">{cause.action}{cause.reputation_orders > 0 && ` Afetou a reputação em ${formatInteger(cause.reputation_orders)}.`}</p>
                        </td>
                        <td className="py-2 text-right whitespace-nowrap tabular-nums">{formatInteger(cause.orders)}<small className="block text-xs text-muted">{formatPercent(cause.share_pct, { decimals: 1 })}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="surface-card p-4">
              <h3 className="m-0 mb-2 text-base font-bold text-ink">Produtos com mais problemas</h3>
              <DataTable rows={data.products} columns={PRODUCT_COLUMNS} getRowId={(p) => p.title} pageSize={10} caption="Produtos com mais vendas com problema" />
              {data.products_total > data.products.length && <p className="m-0 mt-2 text-xs text-muted">Mostrando os {data.products.length} com mais casos, de {formatInteger(data.products_total)} produtos.</p>}
            </div>
            <SourceNote title={data.how_to_read.join(' ')}>
              Vendas com problemas, {formatDate(data.period.from)} a {formatDate(data.period.to)}. {data.how_to_read.join(' ')}
            </SourceNote>
          </section>
        )
      }}
    </QueryBoundary>
  )
}

export function SaleProblemsView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  return (
    <>
      <div className="content"><SaleProblemsPanel onNavigate={onNavigate} /></div>
      <QueryView fixed initialPreset="status" onNavigate={onNavigate} />
    </>
  )
}
