import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save, Trash2 } from 'lucide-react'
import { usePagedQuery } from '../../api/usePagedQuery'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, SegmentedControl, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { parseCostInput } from '../listings/costInput'
import { GeneralCostForm } from '../planning/GeneralCostForm'
import { GeneralCostsTable } from '../planning/GeneralCostsTable'
import { SkuCostImport } from '../planning/SkuCostImport'

type Unit = 'currency' | 'percent' | 'multiple'
type Rate = { field: string; label: string; unit: 'currency' | 'percent'; value: string | null; valid_from: string | null }
type Step = { id: string; label: string; amount: string | null; kind: 'total' | 'out'; pct: string | null; status: string; reason: string | null }
type Indicator = { id: string; label: string; value: string | null; unit: Unit; status: string; needs: string[]; view: string; help: string }
export type CostImpact =
  | { status: 'unavailable'; reason: string; headline?: undefined }
  | {
    status: 'complete' | 'estimated' | 'partial' | 'unavailable'
    period: { from: string; to: string }
    headline: string
    findings: string[]
    coverage: { revenue_pct: string | null; products_total: number; products_known: number }
    rates: Rate[]
    ladder: Step[]
    ladder_scope: 'covered' | 'total'
    indicators: Indicator[]
    sensitivity: Array<{ id: string; label: string; amount: string | null; margin_points: string | null }>
    how_to_read: string[]
  }
type Product = {
  key: string; kind: 'sku' | 'anuncio'; title: string | null; units: number; revenue: string; cumulative_pct: string | null
  average_price: string | null; max_cost: string | null; max_cost_after_tax: boolean; unit_cost: string | null; cost_origin: 'sku' | 'anuncio' | 'padrao' | null
  valid_from: string | null; contribution: string | null; margin_pct: string | null; ads_spend: string | null; after_ads: string | null; flag: string
}
type ProductExtra = { counts: Record<string, number> }
type Headline = Record<string, string | null>
type Saved = { before: Headline; after: Headline }

const HISTORY_START = '2000-01-01'
const FLAG: Record<string, { label: string; tone: Tone }> = {
  sem_custo: { label: 'Sem custo', tone: 'warning' },
  vigencia: { label: 'Custo não vale para todas as vendas', tone: 'warning' },
  custo_acima_do_preco: { label: 'Custo acima do preço', tone: 'negative' },
  prejuizo: { label: 'Prejuízo antes dos Ads', tone: 'negative' },
  prejuizo_com_ads: { label: 'Prejuízo com Ads', tone: 'negative' },
  estimado: { label: 'Custo padrão', tone: 'info' },
  sem_imposto: { label: 'Falta o imposto', tone: 'warning' },
  ok: { label: 'Dá lucro', tone: 'positive' },
}
const STATUS: Record<string, { label: string; tone: Tone }> = {
  ok: { label: 'Completo', tone: 'positive' }, estimated: { label: 'Estimado', tone: 'info' }, partial: { label: 'Parcial', tone: 'warning' }, unavailable: { label: 'Falta dado', tone: 'neutral' },
}
const HEADLINE: Array<{ id: string; label: string; unit: Unit }> = [
  { id: 'coverage_pct', label: 'Vendas com custo', unit: 'percent' },
  { id: 'contribution', label: 'Lucro antes dos Ads', unit: 'currency' },
  { id: 'margin_pct', label: 'Margem antes dos Ads', unit: 'percent' },
  { id: 'break_even_acos', label: 'ACOS de equilíbrio', unit: 'percent' },
  { id: 'after_ads', label: 'Lucro depois dos Ads', unit: 'currency' },
  { id: 'profit', label: 'Lucro da operação', unit: 'currency' },
]
const RATE_HELP: Record<string, string> = {
  effective_tax_rate_percent: 'Alíquota efetiva sobre o faturamento. No MEI, use 0 e lance o DAS em custos gerais.',
  packaging_cost_per_unit: 'Caixa, etiqueta e fita por unidade vendida.',
  default_unit_cost_percent: 'Opcional. Preenche os produtos sem custo com uma estimativa, sempre marcada como estimada.',
}
const INPUT = 'h-9 rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink'

const show = (value: string | null | undefined, unit: Unit) =>
  unit === 'currency' ? formatMoney(value ?? null) : unit === 'percent' ? formatPercent(value ?? null, { decimals: 1 }) : formatMultiple(value ?? null)
const toInput = (value: string | null) => (value === null ? '' : value.replace('.', ','))
const since = (day: string | null) => (day === null ? '' : day === HISTORY_START ? 'todo o histórico' : `desde ${formatDate(day)}`)
const negative = (value: string | null) => (value?.startsWith('-') ? 'text-negative' : 'text-ink')

/** Grava um custo e guarda o antes e depois devolvido pelo servidor; todas as telas recalculam. */
function useSaveCost(onSaved: (label: string, saved: Saved) => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: Record<string, unknown>; label: string }) => api<Saved>(path, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: (saved, { label }) => { onSaved(label, saved); void client.invalidateQueries() },
  })
}

function Effect({ label, saved }: { label: string; saved: Saved }) {
  const changed = HEADLINE.filter((h) => saved.before[h.id] !== saved.after[h.id])
  return (
    <Callout tone="positive" title={`${label}: salvo`}>
      {changed.length === 0 ? 'Os indicadores deste período não mudaram.' : (
        <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1 p-0">
          {changed.map((h) => <li key={h.id}>{h.label}: {show(saved.before[h.id], h.unit)} → <strong>{show(saved.after[h.id], h.unit)}</strong></li>)}
        </ul>
      )}
    </Callout>
  )
}

function RateField({ rate, validFrom, onSaved }: { rate: Rate; validFrom: string; onSaved: (label: string, saved: Saved) => void }) {
  const [text, setText] = useState(toInput(rate.value))
  const [error, setError] = useState('')
  const save = useSaveCost(onSaved)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const value = parseCostInput(text, rate.unit === 'percent' ? 'fee_rate' : 'unit_cost')
    if (value === 'invalid') { setError('Use um número, por exemplo 6,5.'); return }
    setError('')
    save.mutate({ path: `/api/v1/costs/rates/${rate.field}`, body: { value, valid_from: validFrom }, label: rate.label })
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`rate-${rate.field}`} className="text-sm font-semibold text-ink">{rate.label} ({rate.unit === 'percent' ? '%' : 'R$'})</label>
      <span className="flex gap-2">
        <input id={`rate-${rate.field}`} inputMode="decimal" value={text} placeholder="não informado" onChange={(e) => setText(e.target.value)} className={`${INPUT} w-32`} />
        <button type="submit" className="secondary-button" disabled={save.isPending || text === toInput(rate.value)}><Save size={14} aria-hidden /> Salvar</button>
      </span>
      <small className="text-xs leading-normal text-muted">{rate.value !== null && rate.valid_from && <>Vale {since(rate.valid_from)}. </>}{RATE_HELP[rate.field]}</small>
      {(error || save.error) && <small role="alert" className="text-xs text-negative">{error || save.error?.message}</small>}
    </form>
  )
}

function ProductCost({ item, validFrom, onSaved }: { item: Product; validFrom: string; onSaved: (label: string, saved: Saved) => void }) {
  const stored = item.cost_origin === 'padrao' ? null : item.unit_cost
  const [text, setText] = useState(toInput(stored))
  const [error, setError] = useState('')
  const save = useSaveCost(onSaved)
  const send = (unitCost: string | null) => save.mutate({ path: `/api/v1/costs/products/${encodeURIComponent(item.key)}`, body: { unit_cost: unitCost, valid_from: validFrom }, label: `Custo de ${item.key}` })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const value = parseCostInput(text, 'unit_cost')
    if (value === 'invalid' || value === null) { setError('Use um valor, por exemplo 12,50.'); return }
    setError('')
    send(value)
  }
  return (
    <form onSubmit={submit} className="flex flex-col items-end gap-1">
      <span className="flex gap-1">
        <input aria-label={`Custo unitário de ${item.title ?? item.key}`} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)}
          placeholder={item.cost_origin === 'padrao' ? toInput(item.unit_cost) : 'R$'} className={`${INPUT} w-24 text-right`} />
        <button type="submit" className="secondary-button" aria-label={`Salvar custo de ${item.key}`} disabled={save.isPending || text === '' || text === toInput(stored)}><Save size={14} aria-hidden /></button>
        {stored !== null && item.cost_origin === item.kind && (
          <button type="button" className="secondary-button" aria-label={`Apagar custo de ${item.key}`} disabled={save.isPending} onClick={() => send(null)}><Trash2 size={14} aria-hidden /></button>
        )}
      </span>
      <small className="text-xs text-muted">{stored !== null ? since(item.valid_from) : item.max_cost !== null ? `lucro só abaixo de ${formatMoney(item.max_cost)}` : ''}</small>
      {(error || save.error) && <small role="alert" className="text-xs text-negative">{error || save.error?.message}</small>}
    </form>
  )
}

function Products({ validFrom, onSaved }: { validFrom: string; onSaved: (label: string, saved: Saved) => void }) {
  const [filter, setFilter] = useState('')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const params = new URLSearchParams({ ...(filter && { show: filter }), ...(search && { search }) }).toString()
  const paged = usePagedQuery<Product, ProductExtra>({ key: ['cost-products', filter, search], path: `/api/v1/costs/products${params ? `?${params}` : ''}` })
  const columns: DataColumn<Product>[] = [
    { id: 'title', header: 'Produto', cell: (i) => <><span className="text-ink">{i.title ?? 'Sem título'}</span><small className="block text-xs text-muted">{i.kind === 'anuncio' ? `Anúncio ${i.key}, sem SKU` : i.key}</small></> },
    { id: 'revenue', header: 'Vendas', align: 'right', cell: (i) => <>{formatMoney(i.revenue)}<small className="block text-xs text-muted">{formatInteger(i.units)} un. · acumulado {formatPercent(i.cumulative_pct, { decimals: 0 })}</small></> },
    { id: 'price', header: 'Preço médio', align: 'right', cell: (i) => formatMoney(i.average_price) },
    { id: 'cost', header: 'Custo unitário', align: 'right', cell: (i) => <ProductCost key={`${i.key}:${i.unit_cost}:${i.valid_from}`} item={i} validFrom={validFrom} onSaved={onSaved} /> },
    { id: 'result', header: 'Lucro antes dos Ads', align: 'right', cell: (i) => <><span className={negative(i.contribution)}>{formatMoney(i.contribution)}</span><small className="block text-xs text-muted">{i.margin_pct !== null && formatPercent(i.margin_pct, { decimals: 1 })}</small></> },
    { id: 'after', header: 'Depois dos Ads', align: 'right', cell: (i) => <><span className={negative(i.after_ads)}>{formatMoney(i.after_ads)}</span><small className="block text-xs text-muted">{i.ads_spend !== null && Number(i.ads_spend) > 0 && `${formatMoney(i.ads_spend)} em Ads`}</small></> },
    { id: 'flag', header: 'Situação', cell: (i) => <StatusPill tone={FLAG[i.flag]?.tone ?? 'neutral'}>{FLAG[i.flag]?.label ?? i.flag}</StatusPill> },
  ]
  return (
    <section className="flex flex-col gap-3" aria-labelledby="costs-products">
      <h3 id="costs-products" className="m-0 text-lg font-bold text-ink">Custo por produto, do que mais vende para o que menos vende</h3>
      <QueryBoundary query={paged.query} lines={6}>
        {(data) => (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl ariaLabel="Filtrar produtos" value={filter} onChange={(v) => { setFilter(v); paged.setPage(1) }} options={[
                { value: '', label: `Todos (${formatInteger(data.counts?.todos ?? 0)})` },
                { value: 'faltando', label: `Falta custo (${formatInteger(data.counts?.faltando ?? 0)})` },
                { value: 'prejuizo', label: `Prejuízo, contando Ads (${formatInteger(data.counts?.prejuizo ?? 0)})` },
                { value: 'com_custo', label: `Com custo (${formatInteger(data.counts?.com_custo ?? 0)})` },
              ]} />
              <form onSubmit={(e) => { e.preventDefault(); setSearch(typed.trim()); paged.setPage(1) }} className="flex gap-2">
                <input type="search" aria-label="Buscar por SKU ou título" placeholder="Buscar por SKU ou título" value={typed} onChange={(e) => setTyped(e.target.value)} className={`${INPUT} w-60 max-w-full`} />
                <button type="submit" className="secondary-button">Buscar</button>
              </form>
            </div>
            <DataTable rows={data.items} columns={columns} getRowId={(i) => i.key} caption="Produtos vendidos, custo e lucro"
              empty={{ title: 'Nenhum produto neste filtro', description: 'Troque o filtro ou a busca.' }}
              server={{ page: paged.page, pageSize: paged.pageSize, total: data.filtered_total, onPageChange: paged.setPage, onPageSizeChange: paged.setPageSize, busy: paged.busy }} />
          </>
        )}
      </QueryBoundary>
    </section>
  )
}

function Ladder({ steps, covered }: { steps: Step[]; covered: boolean }) {
  const top = Math.max(1, ...steps.map((s) => Math.abs(Number(s.amount ?? 0))))
  return (
    <section className="surface-card p-4" aria-labelledby="costs-ladder">
      <h3 id="costs-ladder" className="m-0 text-base font-bold text-ink">Da venda ao lucro</h3>
      {covered && <p className="m-0 mt-1 text-xs text-muted">Só os produtos com custo informado.</p>}
      <table className="mt-3 w-full min-w-0! border-collapse text-sm">
        <caption className="sr-only">Quanto cada custo tira da venda</caption>
        <thead className="sr-only"><tr><th>Etapa</th><th>Peso</th><th>Valor</th><th>% das vendas</th></tr></thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.id} className={s.kind === 'total' ? 'font-semibold' : ''}>
              <th scope="row" className={`py-1.5 pr-3 text-left text-sm normal-case tracking-normal whitespace-normal text-ink ${s.kind === 'total' ? 'font-semibold' : 'font-normal'}`}>{s.label}{s.reason && <small className="block text-xs font-normal text-muted">{s.reason}</small>}</th>
              <td className="hidden w-2/5 py-1.5 sm:table-cell" aria-hidden>
                {s.amount !== null && <span className={`block h-2.5 rounded-sm ${Number(s.amount) < 0 ? 'bg-negative' : s.kind === 'total' ? 'bg-info' : 'bg-positive'}`} style={{ width: `${Math.max(0.5, (Math.abs(Number(s.amount)) / top) * 100)}%` }} />}
              </td>
              <td className={`py-1.5 pl-3 text-right whitespace-nowrap tabular-nums ${s.kind === 'total' ? negative(s.amount) : 'text-ink'}`}>{formatMoney(s.amount)}</td>
              <td className="py-1.5 pl-3 text-right whitespace-nowrap text-muted tabular-nums">{formatPercent(s.pct, { decimals: 1 })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** Informar custos e ver o que muda. Todo cálculo vem do servidor (GET costs/impact); regras em docs/contracts/cost_impact.md. */
export function CostsView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['cost-impact'], queryFn: () => api<CostImpact>('/api/v1/costs/impact') })
  const [scope, setScope] = useState<'tudo' | 'data'>('tudo')
  const [date, setDate] = useState('')
  const [effect, setEffect] = useState<{ label: string; saved: Saved } | null>(null)
  const validFrom = scope === 'data' && date ? date : HISTORY_START
  const onSaved = (label: string, saved: Saved) => setEffect({ label, saved })

  return (
    <QueryBoundary query={query} lines={10}>
      {(data) => data.headline === undefined ? (
        <EmptyState title="Ainda não dá para medir o efeito dos custos" description={data.reason}
          action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
      ) : (
        <div className="flex flex-col gap-6">
          <header>
            <h2 className="m-0 text-xl font-bold text-ink">{data.headline}</h2>
            <p className="mt-1 mb-0 text-sm text-muted">Vendas de {formatDate(data.period.from)} a {formatDate(data.period.to)}</p>
            <ul className="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted">
              {data.findings.map((text) => <li key={text}>{text}</li>)}
            </ul>
          </header>

          <section className="surface-card flex flex-col gap-4 p-4" aria-labelledby="costs-inform">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h3 id="costs-inform" className="m-0 text-base font-bold text-ink">Informe o que a planilha do Mercado Livre não traz</h3>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                O que eu salvar vale para
                <SegmentedControl ariaLabel="Vigência do custo" value={scope} onChange={setScope} options={[{ value: 'tudo', label: 'Todo o histórico' }, { value: 'data', label: 'A partir de uma data' }]} />
                {scope === 'data' && <input type="date" aria-label="Vale a partir de" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />}
              </div>
            </div>
            {scope === 'data' && !date && <p role="alert" className="m-0 text-xs text-negative">Escolha a data. Sem ela, o valor vale para todo o histórico.</p>}
            <div className="grid gap-4 md:grid-cols-3">
              {data.rates.map((rate) => <RateField key={`${rate.field}:${rate.value}:${rate.valid_from}`} rate={rate} validFrom={validFrom} onSaved={onSaved} />)}
            </div>
          </section>
          <div aria-live="polite" className="empty:hidden">{effect && <Effect {...effect} />}</div>

          <section aria-labelledby="costs-indicators" className="flex flex-col gap-3">
            <h3 id="costs-indicators" className="m-0 text-lg font-bold text-ink">Indicadores que dependem dos custos</h3>
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
              {data.indicators.map((i) => (
                <article key={i.id} className="surface-card flex flex-col gap-1 p-4">
                  <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">{i.label}<StatusPill tone={STATUS[i.status]?.tone ?? 'neutral'}>{STATUS[i.status]?.label ?? i.status}</StatusPill></span>
                  <strong className={`text-2xl font-bold tabular-nums ${negative(i.value)}`}>{show(i.value, i.unit)}</strong>
                  <span className="text-xs leading-normal text-muted">{i.value === null ? `Falta: ${i.needs.join('; ')}.` : i.help}</span>
                  {i.value !== null && onNavigate && <button type="button" className="link-button mt-1 self-start text-xs" onClick={() => onNavigate(i.view)}>Ver onde é usado</button>}
                </article>
              ))}
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
            <Ladder steps={data.ladder} covered={data.ladder_scope === 'covered'} />
            <section className="surface-card p-4" aria-labelledby="costs-sensitivity">
              <h3 id="costs-sensitivity" className="m-0 text-base font-bold text-ink">Qual custo pesa mais</h3>
              <p className="m-0 mt-1 text-xs text-muted">Quanto o resultado do período muda com cada variação, mantendo as mesmas vendas.</p>
              <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0 text-sm">
                {data.sensitivity.map((s) => (
                  <li key={s.id} className="flex items-baseline justify-between gap-3">
                    <span className="text-ink">{s.label}</span>
                    <span className="text-right whitespace-nowrap text-ink tabular-nums">{formatMoney(s.amount)}<small className="block text-xs text-muted">{formatPercent(s.margin_points, { decimals: 1 })} das vendas</small></span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <Products validFrom={validFrom} onSaved={onSaved} />
          <SkuCostImport />
          <GeneralCostForm />
          <GeneralCostsTable />
          <Callout tone="info" title="Como ler">{data.how_to_read.join(' ')}</Callout>
          <SourceNote>Planilha de vendas do Mercado Livre e custos informados por você.</SourceNote>
        </div>
      )}
    </QueryBoundary>
  )
}
