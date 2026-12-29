import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardPaste, Search } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Pagination } from '../../design-system/Pagination'
import { Callout, SegmentedControl, SourceNote, StatusPill } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatDecimal, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { SOURCE, STATUS, today, type PasteResult, type StockItem, type StockRisk, type Stopped } from './stockModel'

type Ok = Extract<StockRisk, { status: 'ok' }>
type Filter = 'todos' | 'zerado' | 'repor_ja' | 'atencao' | 'sem_estoque'
const FIELD = 'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-info'
const CARD = 'rounded-lg border border-line bg-surface p-5'
const GRID = 'grid gap-x-5 gap-y-3 md:grid-cols-2 lg:grid-cols-[minmax(220px,1.7fr)_150px_minmax(190px,1.3fr)_120px_110px] lg:items-center'

/** Toda gravação de estoque muda a previsão, a verba por marca e Produtos: o app refaz as consultas. */
function useStockSave<T>(path: string, method: 'POST' | 'PUT', done?: (saved: T) => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api<T>(path, { method, body: JSON.stringify(body) }),
    onSuccess: (saved) => { done?.(saved); return client.invalidateQueries() },
  })
}

function StockField({ row, day }: { row: StockItem; day: string }) {
  const shown = row.stock_now === null ? '' : String(row.stock_now)
  const [value, setValue] = useState(shown)
  useEffect(() => setValue(shown), [shown])
  const save = useStockSave('/api/v1/management/stock', 'POST')
  const commit = () => { if (value.trim() !== shown && !save.isPending) save.mutate({ sku: row.sku, quantity: value, observed_on: day }) }
  return (
    <form className="flex flex-col gap-1" onSubmit={(e: FormEvent) => { e.preventDefault(); commit() }}>
      <label className="flex items-center gap-2 text-xs text-muted"><span className="lg:sr-only">Estoque de {row.sku}</span>
        <input className={cx(FIELD, 'w-24 text-right', row.stock_now === null && 'border-dashed')} inputMode="numeric" value={value} placeholder="quantos?" aria-invalid={save.isError} onChange={(e) => setValue(e.target.value)} onBlur={commit} />un.
      </label>
      {save.isError ? <small role="alert" className="text-xs text-negative">{save.error.message}</small>
        : save.isPending ? <small className="text-xs text-muted">Gravando…</small>
          : row.counted_on && <small className="text-xs text-muted">{row.source && SOURCE[row.source]}, {formatDate(row.counted_on).slice(0, 5)}{row.sold_after > 0 && `; ${formatInteger(row.sold_after)} ${row.sold_after === 1 ? 'vendida' : 'vendidas'} depois`}</small>}
    </form>
  )
}

/** Quanto tempo o estoque dura, com a marca do prazo de reposição: barra que não chega à marca acaba antes. */
function Runway({ row, lead, leadPct }: { row: StockItem; lead: number; leadPct: number }) {
  if (row.status === 'zerado' || row.bar_pct === null) return <span className={cx('text-sm', row.status === 'zerado' ? 'font-bold text-negative' : 'text-muted')}>{row.status === 'zerado' ? 'Acabou' : row.status === 'poucas_vendas' ? 'Vende pouco para calcular' : 'Informe o estoque'}</span>
  return (
    <span className="flex flex-col gap-1.5">
      <span className="text-sm text-ink tabular-nums"><strong>{formatDecimal(row.days_left!, 0)} dias</strong> <span className="text-muted">até {formatDate(row.runs_out_on!)}</span></span>
      <span className="relative block h-2 rounded-full bg-canvas" role="img" aria-label={`Dura ${formatDecimal(row.days_left!, 0)} dias; a reposição leva ${lead}`}>
        <span className={cx('absolute inset-y-0 left-0 rounded-full', STATUS[row.status].bar)} style={{ width: `${Math.max(2, row.bar_pct)}%` }} />
        <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${leadPct}%` }} />
      </span>
      <small className="text-xs text-muted tabular-nums">provável: {formatDecimal(row.days_min!, 0)} {row.days_max === null ? 'ou mais' : `a ${formatDecimal(row.days_max, 0)}`} dias</small>
    </span>
  )
}

function Row({ row, day, data }: { row: StockItem; day: string; data: Ok }) {
  return (
    <li className={cx(GRID, 'border-b border-line px-3 py-3.5 last:border-0')}>
      <div className="min-w-0 md:col-span-2 lg:col-span-1">
        <strong className="block truncate text-sm text-ink" title={row.title ?? row.sku}>{row.title ?? row.sku}</strong>
        <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums"><StatusPill tone={STATUS[row.status].tone}>{STATUS[row.status].label}</StatusPill>{row.sku}</span>
      </div>
      <StockField row={row} day={day} />
      <Runway row={row} lead={data.lead.days} leadPct={data.lead_bar_pct} />
      <span className="text-sm text-ink tabular-nums"><small className="mr-2 text-xs text-muted lg:sr-only">Vende</small>{formatDecimal(row.pace_per_day!, 1)} por dia<small className="block text-xs text-muted">{formatMoney(row.revenue)}/28 dias</small></span>
      <span className="text-sm text-ink tabular-nums"><small className="mr-2 text-xs text-muted lg:sr-only">Comprar</small>{row.buy_units === null ? <span className="text-muted">{row.stock_now === null ? 'falta estoque' : 'vende pouco'}</span> : <strong>{row.buy_units === 0 ? 'nada' : `${formatInteger(row.buy_units)} un.`}</strong>}{Number(row.lost_revenue ?? 0) > 0 && <small className="block text-xs text-negative">{formatMoney(row.lost_revenue)} em risco</small>}</span>
    </li>
  )
}

function Lead({ lead }: { lead: Ok['lead'] }) {
  const [days, setDays] = useState(String(lead.days))
  const save = useStockSave('/api/v1/management/stock/lead', 'PUT')
  const commit = () => { if (days !== String(lead.days) || !lead.informed) save.mutate({ days: Number(days) }) }
  return (
    <form className="flex flex-col gap-1" onSubmit={(e) => { e.preventDefault(); commit() }}>
      <label className="text-sm text-muted" htmlFor="lead-days">A reposição leva</label>
      <span className="flex items-center gap-2"><input id="lead-days" className={cx(FIELD, 'w-20 text-right text-base font-bold')} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /><span className="text-sm text-ink">dias</span><Button type="submit" size="sm" disabled={save.isPending}>Gravar</Button></span>
      <small className={cx('text-xs', save.isError ? 'text-negative' : 'text-muted')}>{save.isError ? save.error.message : lead.informed ? 'prazo informado por você' : 'suposição do app: ajuste para o seu'}</small>
    </form>
  )
}

function Paste({ day, onClose }: { day: string; onClose: () => void }) {
  const [text, setText] = useState('')
  const [result, setResult] = useState<PasteResult | null>(null)
  const save = useStockSave<PasteResult>('/api/v1/management/stock/paste', 'POST', (r) => { setResult(r); if (r.rejected.length === 0) setText('') })
  return (
    <form className="flex flex-col gap-3 rounded-md border border-line bg-canvas p-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ text, observed_on: day }) }}>
      <label className="flex flex-col gap-1 text-sm font-semibold text-ink">Cole duas colunas da sua planilha: SKU e quantidade
        <textarea className="min-h-32 rounded-md border border-line-strong bg-surface p-3 font-normal text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-info" value={text} onChange={(e) => setText(e.target.value)} placeholder={'SKU-001\t24\nSKU-002\t0'} />
      </label>
      <div className="flex flex-wrap items-center gap-2"><Button type="submit" variant="primary" disabled={!text.trim() || save.isPending}>Gravar estoque</Button><Button variant="ghost" onClick={onClose}>Fechar</Button>
        {save.isError && <span role="alert" className="text-sm text-negative">{save.error.message}</span>}
        {result && <span role="status" className="text-sm text-ink">{formatInteger(result.saved)} {result.saved === 1 ? 'produto gravado' : 'produtos gravados'}.</span>}
      </div>
      {result && result.rejected.length > 0 && <ul className="m-0 flex flex-col gap-1 pl-5 text-sm text-muted">{result.rejected.slice(0, 20).map((r) => <li key={r.line}>Linha {r.line} ({r.text}): {r.reason}</li>)}{result.rejected.length > 20 && <li>e mais {result.rejected.length - 20}</li>}</ul>}
    </form>
  )
}

function StoppedPanel({ stopped, onNavigate }: { stopped: Stopped; onNavigate: (view: string) => void }) {
  return (
    <section className={cx(CARD, 'flex flex-col gap-3')} aria-labelledby="stopped">
      <div>
        <h3 id="stopped" className="m-0 text-base font-bold text-ink">Pararam de vender</h3>
        <p className="m-0 max-w-3xl text-sm text-muted">
          Vendiam firme nas quatro semanas anteriores e zeraram nos últimos 7 dias, sem ser acaso.
          {stopped.backtest && ` Neste ano, ${formatPercent(stopped.backtest.stayed_pct, { decimals: 0 })} dos ${stopped.backtest.alerts} casos iguais seguiram quase parados nas duas semanas seguintes, contra ${formatPercent(stopped.backtest.others_stayed_pct, { decimals: 0 })} dos demais.`}
        </p>
      </div>
      {stopped.status !== 'ok' ? <p className="m-0 text-sm text-muted">{stopped.reason}</p> : stopped.rows.length === 0 ? <p className="m-0 text-sm text-muted">Nenhum anúncio nessa situação.</p> : (
        <ul className="m-0 list-none p-0">
          {stopped.rows.map((r) => (
            <li key={r.listing_id} className="grid gap-x-5 gap-y-1 border-b border-line py-3 last:border-0 md:grid-cols-[minmax(0,1.6fr)_140px_minmax(0,1.2fr)] md:items-center">
              <div className="min-w-0"><strong className="block truncate text-sm text-ink" title={r.title ?? r.listing_id}>{r.title ?? r.listing_id}</strong><small className="text-xs text-muted tabular-nums">{r.listing_id}{r.sku && `, SKU ${r.sku}`}</small></div>
              <span className="text-sm text-ink tabular-nums"><strong>{formatMoney(r.weekly_revenue)}</strong><small className="block text-xs text-muted">por semana, antes</small></span>
              <span className="text-sm text-muted">Última venda em {formatDate(r.last_sale)}. {r.stock === 0 ? 'Estoque zerado.' : r.stock_known ? `Tem ${formatInteger(r.stock)} un.: confira preço e se o anúncio está ativo.` : 'Confira primeiro estoque e se o anúncio está ativo.'}{r.in_ads && ' Esteve em Ads neste mês.'}</span>
            </li>
          ))}
        </ul>
      )}
      {stopped.rows.length > 0 && <div><Button size="sm" variant="ghost" onClick={() => onNavigate('sales-listings')}>Ver visitas e conversão no Funil por anúncio</Button></div>}
    </section>
  )
}

/** O que vai faltar e o que já parou: estoque importado ou informado aqui, contra o ritmo de venda dos últimos 28 dias. */
export function StockView({ onNavigate }: { onNavigate: (view: string) => void }) {
  const [filter, setFilter] = useState<Filter>('todos')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [day, setDay] = useState(today)
  const [paste, setPaste] = useState(false)
  useEffect(() => { const t = setTimeout(() => { setSearch(typed); setPage(1) }, 300); return () => clearTimeout(t) }, [typed])
  const params = new URLSearchParams({ status: filter, search, page: String(page), page_size: String(pageSize) })
  const query = useQuery({ queryKey: ['stock-risk', filter, search, page, pageSize], queryFn: () => api<StockRisk>(`/api/v1/management/stock-risk?${params}`), placeholderData: keepPreviousData })
  return (
    <QueryBoundary query={query} lines={8}>
      {(data) => {
        if (data.status !== 'ok') return <Callout tone="warning" title="Falta a planilha de Vendas">{data.reason} <Button size="sm" variant="ghost" onClick={() => onNavigate('import')}>Importar planilha</Button></Callout>
        const c = data.totals.counts
        const pick = (f: Filter) => { setFilter(f); setPage(1) }
        return (
          <div className="flex flex-col gap-5">
            <h2 className="m-0 max-w-3xl text-2xl font-bold tracking-tight text-ink">{data.headline}</h2>
            <section className={cx(CARD, 'grid gap-6 md:grid-cols-2 lg:grid-cols-4')} aria-label="Resumo do estoque">
              <div><span className="text-sm text-muted">Acabam antes da reposição</span><strong className="block text-2xl font-bold text-ink tabular-nums">{data.totals.informed === 0 ? '—' : formatInteger(c.zerado + c.repor_ja)}</strong><small className="text-xs text-muted">{data.totals.informed === 0 ? 'informe o estoque para saber' : `${formatInteger(c.atencao)} pedem atenção`}</small></div>
              <div><span className="text-sm text-muted">Venda em risco</span><strong className="block text-2xl font-bold text-ink tabular-nums">{data.totals.lost_revenue === null ? '—' : formatMoney(data.totals.lost_revenue)}</strong><small className="text-xs text-muted">do fim do estoque até a reposição, se comprar hoje</small></div>
              <div><span className="text-sm text-muted">Venda com estoque informado</span><strong className="block text-2xl font-bold text-ink tabular-nums">{formatPercent(data.totals.informed_revenue_pct, { decimals: 0 })}</strong><small className="text-xs text-muted">{formatInteger(data.totals.informed)} de {formatInteger(data.totals.skus)} produtos vendidos em 28 dias</small></div>
              <Lead key={`${data.lead.days}-${data.lead.informed}`} lead={data.lead} />
            </section>

            <section className={cx(CARD, 'flex flex-col gap-4')} aria-labelledby="runway">
              <header className="flex flex-wrap items-end justify-between gap-3">
                <div className="max-w-2xl"><h3 id="runway" className="m-0 text-base font-bold text-ink">Quanto tempo o estoque dura</h3><p className="m-0 text-sm text-muted">Digite a quantidade contada. A marca vertical é o prazo da reposição: barra que não chega nela acaba antes.</p></div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm text-muted">Contado em <input className={FIELD} type="date" max={today()} value={day} onChange={(e) => setDay(e.target.value || today())} /></label>
                  <Button onClick={() => setPaste((v) => !v)} aria-expanded={paste}><ClipboardPaste size={15} aria-hidden /> Colar da planilha</Button>
                </div>
              </header>
              <div className="flex flex-wrap items-center gap-3">
                <SegmentedControl ariaLabel="Situação" value={filter} onChange={pick} options={[{ value: 'todos', label: 'Todos' }, { value: 'zerado', label: `Zerado (${c.zerado})` }, { value: 'repor_ja', label: `Repor já (${c.repor_ja})` }, { value: 'atencao', label: `Atenção (${c.atencao})` }, { value: 'sem_estoque', label: `Falta informar (${c.sem_estoque})` }]} />
                <label className="relative"><span className="sr-only">Buscar produto ou SKU</span><Search size={14} aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" /><input className={cx(FIELD, 'w-56 pl-8')} type="search" value={typed} placeholder="Produto ou SKU" onChange={(e) => setTyped(e.target.value)} /></label>
              </div>
              {paste && <Paste day={day} onClose={() => setPaste(false)} />}
              <div>
                <div className={cx(GRID, 'hidden border-b border-line px-3 pb-2 text-xs font-semibold text-muted lg:grid')} aria-hidden><span>Produto</span><span>Estoque</span><span>Dura até</span><span>Ritmo de venda</span><span>Comprar</span></div>
                <ul className="m-0 list-none p-0">{data.rows.map((r) => <Row key={r.sku} row={r} day={day} data={data} />)}</ul>
                {data.rows.length === 0 && <p className="m-0 px-3 py-6 text-sm text-muted">Nenhum produto neste filtro.</p>}
              </div>
              <Pagination page={data.page} pageSize={data.page_size} total={data.filtered_total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1) }} busy={query.isFetching} />
              <SourceNote>Ritmo de {formatDate(data.window.from)} a {formatDate(data.window.to)}, vendas válidas. Contagem com mais de 30 dias deixa de valer.</SourceNote>
              <p className="m-0 max-w-3xl text-xs leading-normal text-muted">Cada importação de vendas desconta o que saiu depois da contagem; mercadoria que chegou só entra em uma nova contagem. “Comprar” cobre a espera e mais {data.rules.cover_days} dias no ritmo atual, sem prever datas comerciais. Menos de {data.rules.min_units} unidades em 28 dias não permite calcular dias.</p>
            </section>
            <StoppedPanel stopped={data.stopped} onNavigate={onNavigate} />
          </div>
        )
      }}
    </QueryBoundary>
  )
}
