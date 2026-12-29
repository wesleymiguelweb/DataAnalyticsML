import { useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { Chart } from '../../design-system/Chart'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { PALETTES } from '../../lib/chartTheme'
import { formatDate, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import { CostFields, Effect } from '../costs/CostFields'
import { HISTORY_START, INPUT, negative, type CostFieldsData, type Saved, type Step } from '../costs/costModel'
import { Ladder } from '../costs/Ladder'

type Value = string | null
type Metric = 'after_ads_pct' | 'margin_pct' | 'payout_pct'
type Group = {
  key: string; label: string; detail: string | null; orders: number; units: number; revenue: Value; share_pct: Value; fees_pct: Value; shipping_pct: Value; payout: Value; payout_pct: Value
  contribution: Value; margin_pct: Value; coverage_pct: Value; ads_spend: Value; ads_reason: string | null; after_ads: Value; after_ads_pct: Value; status: string
}
type Filter = { dimension: string; value: string; label: string }
export type NetResult =
  | { status: 'unavailable'; reason: string }
  | ({
    status: 'complete' | 'estimated' | 'partial' | 'unavailable_profit'; period: { from: string; to: string }; headline: string; findings: string[]
    totals: { revenue: Value; payout: Value; payout_pct: Value; contribution: Value; after_ads: Value; profit: Value; orders: number }
    steps: Step[]; partial: boolean; pending: Array<{ id: string; label: string; why: string; where: 'here' | 'costs' | 'import' }>
    by: string; metric: { id: Metric; label: string }; dimensions: Array<{ id: string; label: string }>; filters: Filter[]; groups: Group[]; groups_total: number
  } & CostFieldsData)

const STATUS: Record<string, { label: string; tone: Tone }> = {
  complete: { label: 'Completo', tone: 'positive' }, estimated: { label: 'Estimativa', tone: 'info' }, partial: { label: 'Parcial', tone: 'warning' }, unavailable_profit: { label: 'Só o líquido do Mercado Livre', tone: 'warning' },
}
const pct = (v: Value) => formatPercent(v, { decimals: 1 })
const money = (v: Value) => <span className="whitespace-nowrap">{formatMoney(v)}</span>

function Bars({ groups, metric, label, onPick }: { groups: Group[]; metric: Metric; label: string; onPick: (key: string) => void }) {
  const c = PALETTES[useThemeMode()]
  const rows = useMemo(() => [...groups.slice(0, 12)].reverse(), [groups])
  const option = useMemo(() => ({
    grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
    tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => { const g = rows[p.dataIndex]; return `${g.label.replace(/[<>&]/g, '')}<br/>${label}: ${pct(g[metric])} das vendas<br/>Vendas: ${formatMoney(g.revenue)}` } },
    xAxis: { type: 'value', axisLabel: { color: c.n500, formatter: '{value}%' }, splitLine: { lineStyle: { color: c.n150 } } },
    yAxis: { type: 'category', data: rows.map((g) => g.label), axisLabel: { color: c.n600, width: 150, overflow: 'truncate' }, axisTick: { show: false }, axisLine: { show: false } },
    series: [{
      type: 'bar', barMaxWidth: 22, cursor: 'pointer',
      data: rows.map((g) => ({ value: g[metric], itemStyle: { color: Number(g[metric]) < 0 ? c.red : c.blue, borderRadius: Number(g[metric]) < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0] } })),
      label: { show: true, position: 'right', color: c.n700, formatter: (p: { dataIndex: number }) => pct(rows[p.dataIndex][metric]) },
    }],
  }), [rows, metric, label, c])
  return <Chart label={`${label} em % das vendas, por grupo. Clique em uma barra para abrir só aquele grupo.`} option={option} style={{ height: Math.max(150, rows.length * 34 + 40) }} onPointClick={(p) => { const g = p.dataIndex === undefined ? undefined : rows[p.dataIndex]; if (g) onPick(g.key) }} />
}

/** Da venda ao que sobra, em qualquer corte da planilha. Regras em docs/contracts/net_result.md. */
export function NetResultView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [by, setBy] = useState('origem')
  const [filters, setFilters] = useState<Array<{ dimension: string; value: string }>>([])
  const [validFrom, setValidFrom] = useState(HISTORY_START)
  const [effect, setEffect] = useState<{ label: string; saved: Saved } | null>(null)
  const params = new URLSearchParams([['by', by], ...filters.map((f) => ['f', `${f.dimension}:${f.value}`])]).toString()
  const query = useQuery({ queryKey: ['net-result', params], queryFn: () => api<NetResult>(`/api/v1/net/result?${params}`), placeholderData: keepPreviousData })
  const pick = (dimensions: Array<{ id: string }>, key: string) => {
    if (filters.some((f) => f.dimension === by)) return
    const next = [...filters, { dimension: by, value: key }]
    setFilters(next)
    setBy(['produto', ...dimensions.map((d) => d.id)].find((id) => !next.some((f) => f.dimension === id)) ?? by)
  }
  const drop = (dimension: string) => { setFilters((list) => list.filter((f) => f.dimension !== dimension)); setBy(dimension) }

  return (
    <QueryBoundary query={query} lines={10}>
      {(data) => data.status === 'unavailable' ? (
        <EmptyState title="Sem resultado para mostrar" description={data.reason}
          action={filters.length > 0 ? <button type="button" className="secondary-button" onClick={() => setFilters([])}>Limpar filtros</button> : onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
      ) : (() => {
        const columns: DataColumn<Group>[] = [
          { id: 'label', header: data.dimensions.find((d) => d.id === data.by)?.label ?? 'Grupo', cell: (g) => <><button type="button" className="link-button text-left text-sm" onClick={() => pick(data.dimensions, g.key)}>{g.label}</button>{g.detail && <small className="block text-xs text-muted">{g.detail}</small>}</> },
          { id: 'revenue', header: 'Vendas', align: 'right', sortValue: (g) => Number(g.revenue), cell: (g) => <>{money(g.revenue)}<small className="block text-xs text-muted">{pct(g.share_pct)} do total</small></> },
          { id: 'fees', header: 'Tarifa', align: 'right', sortValue: (g) => Number(g.fees_pct), cell: (g) => pct(g.fees_pct) },
          { id: 'shipping', header: 'Frete', align: 'right', sortValue: (g) => Number(g.shipping_pct), cell: (g) => pct(g.shipping_pct) },
          { id: 'payout', header: 'Líquido do Mercado Livre', align: 'right', sortValue: (g) => Number(g.payout_pct), cell: (g) => <>{money(g.payout)}<small className="block text-xs text-muted">{pct(g.payout_pct)}</small></> },
          { id: 'contribution', header: 'Lucro antes dos Ads', align: 'right', sortValue: (g) => (g.margin_pct === null ? null : Number(g.margin_pct)), cell: (g) => (g.margin_pct === null ? <span className="text-muted">falta custo ou imposto</span> : <><span className={negative(g.contribution)}>{g.contribution === null ? 'parcial' : money(g.contribution)}</span><small className="block text-xs text-muted">{pct(g.margin_pct)}{g.contribution === null && ` em ${formatPercent(g.coverage_pct, { decimals: 0 })} das vendas`}</small></>) },
          { id: 'after', header: 'Depois dos Ads', align: 'right', sortValue: (g) => (g.after_ads_pct === null ? null : Number(g.after_ads_pct)), cell: (g) => <span title={g.ads_reason ?? undefined}><span className={negative(g.after_ads)}>{money(g.after_ads)}</span><small className="block text-xs text-muted">{g.after_ads_pct !== null ? pct(g.after_ads_pct) : g.ads_reason ? 'gasto não se divide aqui' : ''}</small></span> },
        ]
        return (
          <div className="flex flex-col gap-6">
            <header>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="m-0 max-w-4xl text-xl font-bold text-ink">{data.headline}</h2>
                <StatusPill tone={STATUS[data.status].tone}>{STATUS[data.status].label}</StatusPill>
              </div>
              <p className="mt-1 mb-0 text-sm text-muted">Vendas de {formatDate(data.period.from)} a {formatDate(data.period.to)}, {formatInteger(data.totals.orders)} pedidos</p>
            </header>

            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <label className="flex items-center gap-2">Dividir por
                <select value={data.by} onChange={(e) => setBy(e.target.value)} className={INPUT}>{data.dimensions.filter((d) => !filters.some((f) => f.dimension === d.id)).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>
              </label>
              {data.filters.map((f) => <button key={f.dimension} type="button" className="secondary-button" aria-label={`Tirar filtro ${f.label}`} onClick={() => drop(f.dimension)}>{f.label} <X size={14} aria-hidden /></button>)}
              {data.filters.length === 0 && <span className="text-xs">Clique em uma barra ou linha para abrir só aquele grupo.</span>}
            </div>

            <div className="grid items-start gap-4 xl:grid-cols-2">
              <Ladder steps={data.steps} covered={data.partial} />
              <section className="surface-card min-w-0 p-4" aria-labelledby="net-groups">
                <h3 id="net-groups" className="m-0 text-base font-bold text-ink">{data.metric.label}: quanto sobra de cada R$ 100</h3>
                {data.findings.length > 0 && <ul className="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-sm text-muted">{data.findings.map((t) => <li key={t}>{t}</li>)}</ul>}
                <Bars groups={data.groups} metric={data.metric.id} label={data.metric.label} onPick={(key) => pick(data.dimensions, key)} />
              </section>
            </div>

            <DataTable rows={data.groups} columns={columns} getRowId={(g) => g.key} caption="Resultado por grupo" empty={{ title: 'Nenhum grupo', description: 'Troque o corte.' }} />
            {data.groups_total > data.groups.length && <p className="m-0 text-xs text-muted">Mostrando os {data.groups.length} maiores de {formatInteger(data.groups_total)}.</p>}

            {data.pending.length > 0 && (
              <section aria-labelledby="net-pending" className="flex flex-col gap-2">
                <h3 id="net-pending" className="m-0 text-lg font-bold text-ink">O que falta para o valor líquido fechar</h3>
                <ul className="m-0 grid list-none gap-3 p-0 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]">
                  {data.pending.map((p) => (
                    <li key={p.id} className="surface-card p-3 text-sm"><strong className="text-ink">{p.label}</strong><p className="m-0 mt-1 text-xs leading-normal text-muted">{p.why}</p>
                      {p.where !== 'here' && onNavigate && <button type="button" className="link-button mt-1 text-xs" onClick={() => onNavigate(p.where)}>{p.where === 'costs' ? 'Abrir Custos e impacto' : 'Importar planilha'}</button>}</li>
                  ))}
                </ul>
              </section>
            )}
            <CostFields data={data} validFrom={validFrom} onScope={setValidFrom} onSaved={(label, saved) => setEffect({ label, saved })} />
            <div aria-live="polite" className="empty:hidden">{effect && <Effect {...effect} />}</div>
            <Callout tone="info" title="Como ler">Líquido do Mercado Livre é o que ele repassa: ainda não é lucro. O gasto de Ads só entra onde um relatório diz a quem pertence: conta, mês, origem e produto. Nos outros cortes, compare o lucro antes dos Ads.</Callout>
            <SourceNote>Planilha de vendas, relatórios de Mercado Ads e custos informados por você.</SourceNote>
          </div>
        )
      })()}
    </QueryBoundary>
  )
}
