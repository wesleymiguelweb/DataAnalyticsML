import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { cx } from '../../design-system/cx'
import { SegmentedControl, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

type Value = string | null
type Rates = {
  impressions: number; clicks: number; orders: number; spend: Value; attributed_revenue: Value; ctr_percent: Value; cpc: Value; conversion_percent: Value
  cost_per_order: Value; ticket: Value; roas: Value; max_cost_per_order: Value; limit_used_pct: Value; cost_status: 'cabe' | 'acima' | 'sem_custo'
}
/** `bar_pct`: de -100 a 100; positivo ajuda o ROAS, negativo atrapalha. */
type Part = { id: 'conversao' | 'ticket' | 'cpc'; label: string; change_pct: Value; bar_pct: number }
type Versus = { status: 'abaixo' | 'acima' | 'igual' | 'sem_dado'; gap_pct: Value; main: Value; parts: Part[]; text: string }
export type AdsFunnel =
  | { status: 'unavailable'; reason: string }
  | { status: 'ok'; period: { from: string; to: string; days: number }; source: string; account: Rates; campaigns: Array<Rates & { campaign: string; spend_share_pct: Value; target: Value; versus: Versus }> }
type Campaign = Extract<AdsFunnel, { status: 'ok' }>['campaigns'][number]

const VERSUS: Record<Versus['status'], { label: string; tone: Tone }> = {
  abaixo: { label: 'Perde', tone: 'negative' }, acima: { label: 'Puxa para cima', tone: 'positive' }, igual: { label: 'Na média', tone: 'neutral' }, sem_dado: { label: 'Poucos pedidos', tone: 'neutral' },
}
const GRID = 'grid gap-x-5 gap-y-3 md:grid-cols-3 lg:grid-cols-[minmax(190px,1.5fr)_repeat(3,minmax(104px,1fr))_92px_132px_18px] lg:items-center'
const FACTORS: Array<{ id: Part['id']; label: string; value: (r: Rates) => string }> = [
  { id: 'conversao', label: 'Conversão', value: (r) => formatPercent(r.conversion_percent, { decimals: 2 }) },
  { id: 'ticket', label: 'Valor por pedido', value: (r) => (r.ticket === null ? 'sem pedido' : formatMoney(r.ticket)) },
  { id: 'cpc', label: 'Preço do clique', value: (r) => formatMoney(r.cpc) },
]

/** Barra a partir do centro: para a direita ajuda o ROAS, para a esquerda atrapalha. */
function Factor({ label, value, part, strong }: { label: string; value: string; part?: Part; strong: boolean }) {
  const bar = part?.bar_pct ?? 0
  return (
    <span className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-2 text-sm tabular-nums"><small className="text-xs text-muted lg:sr-only">{label}</small><span className={strong ? 'font-bold text-ink' : 'text-ink'}>{value}</span></span>
      <span className="relative block h-1.5 rounded-full bg-canvas" aria-hidden>
        {bar !== 0 && <span className={cx('absolute top-0 h-full rounded-full', bar > 0 ? 'left-1/2 bg-positive' : 'right-1/2 bg-negative', !strong && 'opacity-45')} style={{ width: `${Math.abs(bar) / 2}%` }} />}
        <span className="absolute -top-0.5 left-1/2 h-2.5 w-px bg-muted" />
      </span>
      {part && <span className="sr-only">{bar >= 0 ? 'melhor' : 'pior'} que o resto da conta</span>}
    </span>
  )
}

function CostLimit({ row }: { row: Rates }) {
  const used = row.limit_used_pct === null ? null : Number(row.limit_used_pct)
  return (
    <span className="flex flex-col gap-1.5">
      <span className="text-sm text-ink tabular-nums"><small className="mr-2 text-xs text-muted lg:sr-only">Custo por pedido</small><strong>{row.cost_per_order === null ? 'sem pedido' : formatMoney(row.cost_per_order)}</strong></span>
      {used === null
        ? <small className="text-xs text-muted">{row.cost_per_order === null ? 'nada a comparar' : 'limite: falta custo'}</small>
        : <><span className="block h-1.5 overflow-hidden rounded-full bg-canvas" aria-hidden><span className={cx('block h-full rounded-full', used > 100 ? 'bg-negative' : 'bg-info')} style={{ width: `${Math.min(100, used)}%` }} /></span><small className="text-xs text-muted tabular-nums">limite {formatMoney(row.max_cost_per_order)}</small></>}
    </span>
  )
}

function Row({ row }: { row: Campaign }) {
  const detail: Array<[string, string]> = [
    ['Gasto', formatMoney(row.spend)], ['Receita de Ads', formatMoney(row.attributed_revenue)], ['Impressões', formatInteger(row.impressions)],
    ['Cliques', formatInteger(row.clicks)], ['CTR', formatPercent(row.ctr_percent, { decimals: 2 })], ['Pedidos', formatInteger(row.orders)],
  ]
  return (
    <li className="border-b border-line last:border-0">
      <details className="group">
        <summary className={cx(GRID, 'cursor-pointer list-none rounded-md px-3 py-3 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-info [&::-webkit-details-marker]:hidden')}>
          <span className="flex min-w-0 flex-col items-start gap-1 md:col-span-3 lg:col-span-1">
            <strong className="text-sm text-ink">{row.campaign}</strong>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted"><StatusPill tone={VERSUS[row.versus.status].tone}>{VERSUS[row.versus.status].label}</StatusPill>{formatPercent(row.spend_share_pct, { decimals: 0 })} do gasto</span>
          </span>
          {FACTORS.map((f) => <Factor key={f.id} label={f.label} value={f.value(row)} part={row.versus.parts.find((p) => p.id === f.id)} strong={row.versus.main === f.id} />)}
          <span className="text-sm text-ink tabular-nums"><small className="mr-2 text-xs text-muted lg:sr-only">ROAS</small><strong>{formatMultiple(row.roas)}</strong><small className="block text-xs text-muted">{row.target === null ? 'encerrada' : `meta ${formatMultiple(row.target)}`}</small></span>
          <CostLimit row={row} />
          <ChevronDown size={16} aria-hidden className="hidden text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none lg:block" />
        </summary>
        <div className="flex flex-col gap-3 px-3 pb-4">
          <p className="m-0 max-w-3xl text-sm text-ink">{row.versus.text}</p>
          <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-3 lg:grid-cols-6">
            {detail.map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="m-0 text-sm font-semibold text-ink tabular-nums">{value}</dd></div>)}
          </dl>
        </div>
      </details>
    </li>
  )
}

type Filter = 'todas' | 'abaixo' | 'acima'
/** Da impressão ao pedido, campanha por campanha: em qual parte da conta ela perde e quanto custa cada pedido. */
export function CampaignFunnel({ onNavigate }: { onNavigate: (view: string) => void }) {
  const [filter, setFilter] = useState<Filter>('todas')
  const query = useQuery({ queryKey: ['ads-funnel'], queryFn: () => api<AdsFunnel>('/api/v1/management/ads-funnel'), placeholderData: keepPreviousData })
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5" aria-labelledby="campaign-funnel">
      <QueryBoundary query={query} lines={6}>
        {(data) => {
          if (data.status !== 'ok') return <><h3 id="campaign-funnel" className="m-0 text-base font-bold text-ink">Onde cada campanha perde</h3><p className="m-0 text-sm text-muted">{data.reason}</p></>
          const count = (s: Versus['status']) => data.campaigns.filter((c) => c.versus.status === s).length
          const rows = filter === 'todas' ? data.campaigns : data.campaigns.filter((c) => c.versus.status === filter)
          return (
            <>
              <header className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex max-w-2xl flex-col gap-1">
                  <h3 id="campaign-funnel" className="m-0 text-base font-bold text-ink">Onde cada campanha perde</h3>
                  <p className="m-0 text-sm text-muted">Barra à direita ajuda o ROAS, à esquerda atrapalha, sempre contra o resto da conta. A mais forte é a que mais pesa.</p>
                </div>
                <SegmentedControl ariaLabel="Filtrar campanhas" value={filter} onChange={setFilter} options={[
                  { value: 'todas', label: `Todas (${data.campaigns.length})` }, { value: 'abaixo', label: `Perdem (${count('abaixo')})` }, { value: 'acima', label: `Puxam para cima (${count('acima')})` },
                ]} />
              </header>
              <div>
                <div className={cx(GRID, 'hidden border-b border-line px-3 pb-2 text-xs font-semibold text-muted lg:grid')} aria-hidden>
                  <span>Campanha</span>{FACTORS.map((f) => <span key={f.id}>{f.label}</span>)}<span>ROAS</span><span>Custo por pedido</span><span />
                </div>
                <div className={cx(GRID, 'border-b border-line bg-canvas px-3 py-3')}>
                  <span className="md:col-span-3 lg:col-span-1"><strong className="block text-sm text-ink">Conta inteira</strong><small className="text-xs text-muted tabular-nums">{formatMoney(data.account.spend)} em Ads</small></span>
                  {FACTORS.map((f) => <span key={f.id} className="flex justify-between text-sm font-semibold text-ink tabular-nums"><small className="text-xs font-normal text-muted lg:sr-only">{f.label}</small>{f.value(data.account)}</span>)}
                  <strong className="text-sm text-ink tabular-nums">{formatMultiple(data.account.roas)}</strong>
                  <CostLimit row={data.account} />
                </div>
                <ul className="m-0 list-none p-0">{rows.map((c) => <Row key={c.campaign} row={c} />)}</ul>
                {rows.length === 0 && <p className="m-0 px-3 py-4 text-sm text-muted">Nenhuma campanha neste grupo.</p>}
              </div>
              <SourceNote>{data.source}, {formatDate(data.period.from)} a {formatDate(data.period.to)}.</SourceNote>
              <p className="m-0 max-w-3xl text-xs leading-normal text-muted">
                Pedidos atribuídos pelo Mercado Ads, com vendas indiretas. Limite por pedido é o que a margem paga antes de dar prejuízo.
                Produto caro converte menos por natureza: “Perde” só aparece quando o ROAS inteiro é menor. O que mudar fica no <button type="button" className="link-button" onClick={() => onNavigate('ads-diagnosis')}>Plano de ajustes</button>.
              </p>
            </>
          )
        }}
      </QueryBoundary>
    </section>
  )
}
