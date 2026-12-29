import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { usePagedQuery } from '../../api/usePagedQuery'
import { Chart } from '../../design-system/Chart'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, SegmentedControl, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { PALETTES } from '../../lib/chartTheme'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'

type Value = string | null
type Side = { id: 'organica' | 'publicidade'; orders: number; units: number; revenue: Value; share_pct: Value; ticket: Value; lost_revenue: Value; lost_pct: Value; payout_pct: Value; contribution: Value; margin_pct: Value }
type Direct = { status: 'ok' | 'partial'; period: { from: string; to: string }; direct: Value; indirect: Value; unknown: Value; direct_pct: Value; indirect_pct: Value } | { status: 'unavailable'; reason: string }
type AdsCheck = { status: 'ok'; period: { from: string; to: string }; spend: Value; declared: Value; marked: Value; valid: Value; lost: Value; acos_declared: Value; acos_valid: Value; roas_declared: Value; roas_valid: Value; tacos: Value; break_even_acos: Value } | { status: 'unavailable'; reason: string }
type Month = { month: string; label: string; organic: Value; ads: Value; direct: Value; indirect: Value; ads_undetailed: Value; ads_pct: Value; days: number }
type Flow = { listing_id: string; title: string | null; direct: Value; indirect: Value; indirect_pct: Value; sold: Array<{ title: string | null; revenue: Value }> }
export type SalesOrigin = { flows: { status: string; reason?: string; items: Flow[] } } & (
  | { status: 'unavailable'; reason: string }
  | { status: 'ok'; period: { from: string; to: string }; headline: string; findings: string[]; sides: Side[]; direct: Direct; ads: AdsCheck; series: Month[]; how_to_read: string[] })
type Product = { listing_id: string; sku: string | null; title: string | null; orders: number; revenue: Value; organic: Value; ads: Value; ads_pct: Value; direct: Value; indirect: Value; ads_spend: Value; acos_valid: Value; flag: string; flag_label: string }

const SIDE = { organica: 'Orgânica', publicidade: 'Por publicidade' } as const
const FLAG: Record<string, { tone: Tone; help: string }> = {
  perde: { tone: 'negative', help: 'O gasto passa da margem da venda por Ads. Reduza ou pause.' },
  depende: { tone: 'warning', help: '70% ou mais da venda vem de Ads. Pausar pode derrubar o produto: mexa aos poucos.' },
  sozinho: { tone: 'info', help: '70% ou mais da venda é orgânica e ainda assim há gasto. Teste reduzir os Ads e acompanhe o total.' },
  testar: { tone: 'positive', help: '70% ou mais da venda é orgânica e não há gasto de Ads. Candidato a teste, se a margem permitir.' },
  equilibrado: { tone: 'neutral', help: 'Orgânica e Ads se complementam.' },
  pouco: { tone: 'neutral', help: 'Menos de 5 vendas: uma venda muda a leitura.' },
}
const pct = (v: Value, decimals = 1) => formatPercent(v, { decimals })
const money = (v: Value) => <span className="whitespace-nowrap">{formatMoney(v)}</span>
const INPUT = 'h-9 rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink'

function Origins({ series }: { series: Month[] }) {
  const c = PALETTES[useThemeMode()]
  const parts = useMemo(() => [
    { name: 'Orgânica', key: 'organic', color: c.blue }, { name: 'Ads, venda direta', key: 'direct', color: c.amber },
    { name: 'Ads, venda indireta', key: 'indirect', color: c.violet }, { name: 'Ads, sem detalhe', key: 'ads_undetailed', color: c.n400 },
  ] as const, [c])
  const option = useMemo(() => {
    return {
      grid: { left: 8, right: 8, top: 12, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => (v == null ? 'sem dado' : formatMoney(String(v))) },
      xAxis: { type: 'category', data: series.map((m) => m.label), axisLabel: { color: c.n500 } },
      yAxis: { type: 'value', axisLabel: { color: c.n500, formatter: (v: number) => `${Math.round(v / 1000)} mil` }, splitLine: { lineStyle: { color: c.n150 } } },
      series: parts.map((p) => ({ name: p.name, type: 'bar', stack: 'venda', barMaxWidth: 44, data: series.map((m) => m[p.key]), itemStyle: { color: p.color, borderColor: c.white, borderWidth: 1 } })),
    }
  }, [series, parts, c])
  return (
    <>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted">
        {parts.map((p) => <li key={p.key} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />{p.name}</li>)}
      </ul>
      <Chart label="Vendas válidas por mês, em reais, separadas em orgânica, publicidade direta, publicidade indireta e publicidade sem detalhe" option={option} style={{ height: 280 }} />
    </>
  )
}

function Products() {
  const [show, setShow] = useState('')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const params = new URLSearchParams({ ...(show && { show }), ...(search && { search }) }).toString()
  const paged = usePagedQuery<Product, { counts: Record<string, number> }>({ key: ['sales-origin-products', show, search], path: `/api/v1/sales/origin/products${params ? `?${params}` : ''}` })
  const columns: DataColumn<Product>[] = [
    { id: 'title', header: 'Anúncio', cell: (p) => <><span className="text-ink">{p.title ?? 'Sem título'}</span><small className="block text-xs text-muted">MLB{p.listing_id}{p.sku && ` · ${p.sku}`}</small></> },
    { id: 'revenue', header: 'Vendas', align: 'right', cell: (p) => <>{money(p.revenue)}<small className="block text-xs text-muted">{formatInteger(p.orders)} {p.orders === 1 ? 'venda' : 'vendas'}</small></> },
    { id: 'organic', header: 'Orgânica', align: 'right', cell: (p) => money(p.organic) },
    { id: 'ads', header: 'Por publicidade', align: 'right', cell: (p) => <>{money(p.ads)}<small className="block text-xs text-muted">{pct(p.ads_pct, 0)}{p.indirect !== null && Number(p.indirect) > 0 && ` · ${formatMoney(p.indirect)} indireta`}</small></> },
    { id: 'spend', header: 'Gasto em Ads', align: 'right', cell: (p) => <>{money(p.ads_spend)}<small className="block text-xs text-muted">{p.acos_valid !== null && `ACOS ${pct(p.acos_valid)}`}</small></> },
    { id: 'flag', header: 'Leitura', cell: (p) => <StatusPill tone={FLAG[p.flag]?.tone ?? 'neutral'}>{p.flag_label}</StatusPill> },
  ]
  return (
    <section className="flex flex-col gap-3" aria-labelledby="origin-products">
      <h3 id="origin-products" className="m-0 text-lg font-bold text-ink">Quais anúncios dependem de publicidade</h3>
      <QueryBoundary query={paged.query} lines={6}>
        {(data) => (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl ariaLabel="Filtrar anúncios pela origem da venda" value={show} onChange={(v) => { setShow(v); paged.setPage(1) }} options={[
                { value: '', label: `Todos (${formatInteger(data.counts?.todos ?? 0)})` },
                ...[['perde', 'Ads dá prejuízo'], ['depende', 'Depende de Ads'], ['sozinho', 'Vende sozinho'], ['testar', 'Testar Ads']].filter(([id]) => id !== 'perde' || (data.counts?.perde ?? 0) > 0).map(([id, label]) => ({ value: id, label: `${label} (${formatInteger(data.counts?.[id] ?? 0)})` })),
              ]} />
              <form onSubmit={(e) => { e.preventDefault(); setSearch(typed.trim()); paged.setPage(1) }} className="flex gap-2">
                <input type="search" aria-label="Buscar anúncio, SKU ou título" placeholder="Buscar anúncio, SKU ou título" value={typed} onChange={(e) => setTyped(e.target.value)} className={`${INPUT} w-60 max-w-full`} />
                <button type="submit" className="secondary-button">Buscar</button>
              </form>
            </div>
            {show && <p className="m-0 text-sm text-muted">{FLAG[show]?.help}</p>}
            <DataTable rows={data.items} columns={columns} getRowId={(p) => p.listing_id} caption="Vendas por anúncio, separadas em orgânica e publicidade"
              empty={{ title: 'Nenhum anúncio neste filtro', description: 'Troque o filtro ou a busca.' }}
              server={{ page: paged.page, pageSize: paged.pageSize, total: data.filtered_total, onPageChange: paged.setPage, onPageSizeChange: paged.setPageSize, busy: paged.busy }} />
          </>
        )}
      </QueryBoundary>
    </section>
  )
}

/** De onde vem cada venda e o que ela deixa. Regras em docs/contracts/sales_origin.md. */
export function SalesOriginView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['sales-origin'], queryFn: () => api<SalesOrigin>('/api/v1/sales/origin') })
  return (
    <QueryBoundary query={query} lines={10}>
      {(data) => data.status === 'unavailable' ? (
        <EmptyState title="Ainda não dá para separar as vendas por origem" description={data.reason}
          action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
      ) : (
        <div className="flex flex-col gap-6">
          <header>
            <h2 className="m-0 text-xl font-bold text-ink">{data.headline}</h2>
            <p className="mt-1 mb-0 text-sm text-muted">Vendas válidas de {formatDate(data.period.from)} a {formatDate(data.period.to)}</p>
            <ul className="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted">{data.findings.map((t) => <li key={t}>{t}</li>)}</ul>
          </header>

          <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
            <section className="surface-card min-w-0 p-4" aria-labelledby="origin-series">
              <h3 id="origin-series" className="m-0 mb-2 text-base font-bold text-ink">Vendas por mês e origem</h3>
              <Origins series={data.series} />
            </section>
            <section className="surface-card min-w-0 overflow-x-auto p-4" aria-labelledby="origin-compare">
              <h3 id="origin-compare" className="m-0 mb-2 text-base font-bold text-ink">O que cada origem deixa</h3>
              <table className="w-full min-w-0! border-collapse text-sm">
                <thead><tr><th scope="col" className="text-left"><span className="sr-only">Medida</span></th>{data.sides.map((s) => <th key={s.id} scope="col" className="py-1 text-right">{SIDE[s.id]}</th>)}</tr></thead>
                <tbody>
                  {([['Vendas', (s: Side) => formatMoney(s.revenue)], ['Parte do total', (s: Side) => pct(s.share_pct, 0)], ['Pedidos', (s: Side) => formatInteger(s.orders)], ['Valor por pedido', (s: Side) => formatMoney(s.ticket)],
                    ['Cancelado ou devolvido', (s: Side) => pct(s.lost_pct)], ['Líquido do Mercado Livre', (s: Side) => pct(s.payout_pct)], ['Margem antes dos Ads', (s: Side) => (s.margin_pct === null ? 'falta custo' : pct(s.margin_pct))]] as const).map(([label, value]) => (
                    <tr key={label} className="border-t border-line-subtle"><th scope="row" className="py-2 pr-2 text-left text-sm font-normal tracking-normal whitespace-normal text-muted normal-case">{label}</th>{data.sides.map((s) => <td key={s.id} className="py-2 pl-2 text-right whitespace-nowrap text-ink tabular-nums">{value(s)}</td>)}</tr>
                  ))}
                </tbody>
              </table>
              {onNavigate && <button type="button" className="link-button mt-3 text-sm" onClick={() => onNavigate('net-result')}>Ver o resultado líquido por origem</button>}
            </section>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="surface-card p-4" aria-labelledby="origin-direct">
              <h3 id="origin-direct" className="m-0 text-base font-bold text-ink">Venda por publicidade: direta ou indireta</h3>
              {data.direct.status === 'unavailable' ? <p className="mb-0 text-sm text-muted">{data.direct.reason}</p> : (
                <>
                  <p className="mt-1 mb-3 text-xs text-muted">{formatDate(data.direct.period.from)} a {formatDate(data.direct.period.to)}</p>
                  <div className="flex h-3 gap-0.5 overflow-hidden rounded-sm" aria-hidden><span style={{ background: 'var(--ds-amber-500)', width: `${Number(data.direct.direct_pct)}%` }} /><span style={{ background: 'var(--ds-violet-500)', width: `${Number(data.direct.indirect_pct)}%` }} /></div>
                  <dl className="mt-3 mb-0 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-muted">Direta: o produto do anúncio</dt><dd className="m-0 text-lg font-bold text-ink tabular-nums">{formatMoney(data.direct.direct)} <small className="font-normal text-muted">{pct(data.direct.direct_pct, 0)}</small></dd></div>
                    <div><dt className="text-muted">Indireta: outro produto da loja</dt><dd className="m-0 text-lg font-bold text-ink tabular-nums">{formatMoney(data.direct.indirect)} <small className="font-normal text-muted">{pct(data.direct.indirect_pct, 0)}</small></dd></div>
                  </dl>
                  {Number(data.direct.unknown) > 0 && <p className="mt-2 mb-0 text-xs text-muted">{formatMoney(data.direct.unknown)} não aparecem no relatório de Ads e ficam fora desta divisão.</p>}
                </>
              )}
            </section>
            <section className="surface-card p-4" aria-labelledby="origin-ads">
              <h3 id="origin-ads" className="m-0 text-base font-bold text-ink">O retorno dos Ads depois dos cancelamentos</h3>
              {data.ads.status === 'unavailable' ? <p className="mb-0 text-sm text-muted">{data.ads.reason}</p> : (
                <>
                  <p className="mt-1 mb-3 text-xs text-muted">{formatDate(data.ads.period.from)} a {formatDate(data.ads.period.to)}, gasto de {formatMoney(data.ads.spend)}</p>
                  <table className="w-full min-w-0! border-collapse text-sm">
                    <thead><tr><th scope="col" className="text-left"><span className="sr-only">Medida</span></th><th scope="col" className="py-1 text-right">Declarado</th><th scope="col" className="py-1 text-right">Que ficou</th></tr></thead>
                    <tbody>
                      <tr className="border-t border-line-subtle"><th scope="row" className="py-2 text-left text-sm font-normal tracking-normal text-muted normal-case">Vendas</th><td className="text-right tabular-nums">{formatMoney(data.ads.declared)}</td><td className="text-right tabular-nums">{formatMoney(data.ads.valid)}</td></tr>
                      <tr className="border-t border-line-subtle"><th scope="row" className="py-2 text-left text-sm font-normal tracking-normal text-muted normal-case">ACOS</th><td className="text-right tabular-nums">{pct(data.ads.acos_declared)}</td><td className="text-right font-semibold text-ink tabular-nums">{pct(data.ads.acos_valid)}</td></tr>
                      <tr className="border-t border-line-subtle"><th scope="row" className="py-2 text-left text-sm font-normal tracking-normal text-muted normal-case">ROAS</th><td className="text-right tabular-nums">{formatMultiple(data.ads.roas_declared)}</td><td className="text-right font-semibold text-ink tabular-nums">{formatMultiple(data.ads.roas_valid)}</td></tr>
                    </tbody>
                  </table>
                  <p className="mt-2 mb-0 text-xs text-muted">{data.ads.break_even_acos === null ? 'Com custo e imposto informados, aparece aqui o ACOS de equilíbrio.' : `Compare o declarado com o ACOS de equilíbrio de ${pct(data.ads.break_even_acos)}, que já desconta os cancelamentos.`}</p>
                </>
              )}
            </section>
          </div>

          {data.flows.items.length > 0 && (
            <section className="surface-card overflow-x-auto p-4" aria-labelledby="origin-flows">
              <h3 id="origin-flows" className="m-0 text-base font-bold text-ink">Anúncios que vendem outros produtos</h3>
              <p className="mt-1 mb-3 text-sm text-muted">Antes de pausar um deles, conte a venda indireta. Ela não aparece nas vendas do próprio anúncio. Valores declarados pelos Ads.</p>
              <table className="w-full border-collapse text-sm">
                <thead><tr><th scope="col" className="text-left">Anúncio clicado</th><th scope="col" className="text-right">Vendeu dele</th><th scope="col" className="text-right">Vendeu de outros</th><th scope="col" className="pl-4 text-left">O que mais levou</th></tr></thead>
                <tbody>{data.flows.items.map((f) => (
                  <tr key={f.listing_id} className="border-t border-line-subtle align-top"><th scope="row" className="py-2 pr-3 text-left text-sm font-normal tracking-normal whitespace-normal text-ink normal-case">{f.title ?? `MLB${f.listing_id}`}</th><td className="py-2 text-right tabular-nums">{formatMoney(f.direct)}</td><td className="py-2 text-right font-semibold tabular-nums">{formatMoney(f.indirect)}</td>
                    <td className="py-2 pl-4 text-muted">{f.sold.slice(0, 2).map((s) => `${s.title ?? 'Sem título'} (${formatMoney(s.revenue)})`).join('; ')}</td></tr>
                ))}</tbody>
              </table>
            </section>
          )}

          <Products />
          <Callout tone="info" title="Como ler"><ul className="m-0 flex list-disc flex-col gap-1 pl-4">{data.how_to_read.map((t) => <li key={t}>{t}</li>)}</ul></Callout>
          <SourceNote>Coluna Venda por publicidade da planilha de vendas; relatórios de Mercado Ads para gasto e venda direta.</SourceNote>
        </div>
      )}
    </QueryBoundary>
  )
}
