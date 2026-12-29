import { useState, type FormEvent } from 'react'
import { Search, X } from 'lucide-react'
import { usePagedQuery } from '../../api/usePagedQuery'
import { DataTable, type DataColumn, type SortDirection } from '../../design-system/DataTable'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { Callout, EmptyState, MetricCard, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { formatDate, formatDateTime, formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import { ListingCostCell, type CostInputs } from './ListingCostCell'
import { ListingResultCell } from './ListingResultCell'
import { ResultCascade } from './ResultCascade'
import { SalesCoverageNotice } from './SalesCoverageNotice'
import { cascadeForSummary, type Economics, type EconomicsSummary } from './cascade'
import './ListingPerformanceView.css'

type Item = {
  listing_id: string
  title: string | null
  variation: string | null
  sku: string | null
  status: string | null
  active: boolean | null
  visits_unique: string | null
  sales_count: string | null
  units: string | null
  gross: string | null
  conversion_pct: string | null
  conversion_reliable: boolean
  experience: string | null
  quality: string | null
  segment: SegmentId
  above_average: boolean
  source_row: number
  /** Custo, tarifa e taxa fixa: de onde vêm (planilha ou digitado) e se aceitam digitação. */
  inputs: CostInputs
  /** Sobra estimada (vendas brutas − custo − tarifa − taxas, antes de frete, imposto e Ads). Nula sem os três valores. */
  estimated_result: string | null
  result_missing: string[]
  /** Cascata exata (relatório de Vendas + Ads): bruto com e sem Ads, custos da plataforma, contribuição antes e após Ads. */
  economics: Economics | null
}

type SegmentId = 'vendem' | 'trafego_sem_venda' | 'pouco_trafego' | 'sem_visita' | 'sem_dados'
type FilterId = SegmentId | 'converte_acima_media' | 'experiencia_ruim'
type StatusFilter = 'ativa' | 'inativa'

type Kpis = {
  rows: number
  listings: number
  listings_active: number
  listings_with_visits: number
  listings_with_sales: number
  visits_unique: string
  sales_count: string
  units: string
  gross: string | null
  conversion_pct: string | null
  visits_without_sales_pct: string | null
  min_visits: number
}

type Period = { period_start: string; period_end: string; rows: number }

/** Campos que a rota devolve junto com o envelope de paginação. Sem relatório publicado só vêm `available` e `reason`. */
type Extra = {
  available: boolean
  reason?: string
  periods: Period[]
  period?: { from: string; to: string }
  kpis?: Kpis
  segments?: Record<FilterId, number>
  segment_labels?: Record<FilterId, string>
  concentration?: { listings_with_gross: number; listings_for_80_pct: number; top_10_share_pct: string | null } | null
  notes: string[]
  data_as_of?: string
  calculated_at: string
  /** Modo privado (ou papel sem acesso a custos): o servidor esconde o custo do produto e a sobra estimada. */
  costs_masked?: boolean
  /** `sales`: lucro antes dos Ads, das vendas importadas. */
  result_basis?: 'sales'
  /** Cascata do período inteiro, somada sobre os anúncios com venda no relatório de Vendas. */
  economics?: EconomicsSummary
}

type Filters = {
  segment: FilterId | null
  status: StatusFilter | null
  q: string
  period: string | null
  sort: string
  direction: SortDirection
}

const FILTER_ORDER: FilterId[] = ['vendem', 'trafego_sem_venda', 'pouco_trafego', 'sem_visita', 'sem_dados', 'converte_acima_media', 'experiencia_ruim']

/** O que cada recorte sugere olhar. São hipóteses a conferir, não diagnóstico: o relatório não traz preço, custo nem estoque. */
const HINTS: Record<FilterId, string> = {
  vendem: 'Já vendem no período. Ordene por vendas brutas para ver quem sustenta o resultado.',
  trafego_sem_venda: 'Recebem visitas suficientes e não vendem: o problema parece estar na conversão. Hipóteses a conferir: preço frente à concorrência, fotos, título, ficha técnica, estoque e frete.',
  pouco_trafego: 'Quase ninguém viu. O problema parece ser exposição: título e atributos, categoria, preço de entrada e Ads. Priorize os que já têm estoque e margem.',
  sem_visita: 'Zero visitas no período. Confira se estão ativos, pausados ou sem estoque.',
  sem_dados: 'O arquivo veio sem visitas ou sem vendas para estes anúncios: não dá para classificar.',
  converte_acima_media: 'Convertem acima da média da conta (mínimo de 2 vendas e visitas suficientes). Candidatos a ganhar exposição com Ads ou promoção, depois de conferir a margem.',
  experiencia_ruim: 'O Mercado Livre marcou a experiência de compra como ruim, o que pesa no ranking. Veja reclamações, prazo de entrega e avarias.',
}

const SEGMENT_TONE: Record<SegmentId, Tone> = {
  vendem: 'positive',
  trafego_sem_venda: 'warning',
  pouco_trafego: 'neutral',
  sem_visita: 'neutral',
  sem_dados: 'neutral',
}

const SEGMENT_LABEL: Record<SegmentId, string> = {
  vendem: 'Vende',
  trafego_sem_venda: 'Visita sem venda',
  pouco_trafego: 'Pouco tráfego',
  sem_visita: 'Sem visita',
  sem_dados: 'Sem dados',
}

/** Ordem que melhor serve a cada recorte: o maior tráfego perdido primeiro; quem não tem visita não tem o que ordenar por número. */
const SEGMENT_SORT: Partial<Record<FilterId, Pick<Filters, 'sort' | 'direction'>>> = {
  trafego_sem_venda: { sort: 'visits', direction: 'desc' },
  pouco_trafego: { sort: 'visits', direction: 'desc' },
  sem_visita: { sort: 'title', direction: 'asc' },
  sem_dados: { sort: 'title', direction: 'asc' },
}
const DEFAULT_SORT: Pick<Filters, 'sort' | 'direction'> = { sort: 'gross', direction: 'desc' }
const DEFAULT_SORT_STATE = { id: DEFAULT_SORT.sort, direction: DEFAULT_SORT.direction }

const count = (value: string | null | undefined) => formatDecimal(value, 0) ?? '—'

function buildPath(filters: Filters): string {
  const params = new URLSearchParams({ sort: filters.sort, direction: filters.direction })
  if (filters.segment) params.set('segment', filters.segment)
  if (filters.status) params.set('status', filters.status)
  if (filters.q) params.set('q', filters.q)
  if (filters.period) params.set('period', filters.period)
  return `/api/v1/listings/performance?${params.toString()}`
}

const periodValue = (period: Period) => `${period.period_start}_${period.period_end}`
const periodLabel = (period: Period) => `${formatDate(period.period_start)} a ${formatDate(period.period_end)}`

export function ListingPerformanceView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [filters, setFilters] = useState<Filters>({ segment: null, status: null, q: '', period: null, sort: 'gross', direction: 'desc' })
  const [search, setSearch] = useState('')
  const paged = usePagedQuery<Item, Extra>({ key: ['listing-performance', filters], path: buildPath(filters) })

  const update = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }))
    paged.setPage(1)
  }
  const chooseSegment = (segment: FilterId | null) => update({ segment, ...(segment ? SEGMENT_SORT[segment] ?? DEFAULT_SORT : DEFAULT_SORT) })
  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    update({ q: search.trim() })
  }

  const masked = paged.query.data?.costs_masked === true
  const items = paged.query.data?.items ?? []
  const typesCost = items.some((item) => item.inputs)
  // O servidor diz de onde vem o resultado; sem a indicação, custo digitado ou cascata na linha valem como resultado completo.
  const fromSales = paged.query.data?.result_basis === 'sales' || !(typesCost || items.some((item) => item.economics))
  const allColumns: DataColumn<Item>[] = [
    {
      id: 'title', header: 'Anúncio', sortable: true, firstSort: 'asc',
      cell: (item) => (
        <div className="lp-title">
          <strong title={item.title ?? undefined}>{item.title ?? 'Sem título'}</strong>
          <small>
            {item.listing_id}
            {item.variation ? ` · ${item.variation}` : ''}
            {item.sku ? ` · SKU ${item.sku}` : ''}
          </small>
        </div>
      ),
    },
    {
      id: 'segment', header: 'Situação',
      cell: (item) => (
        <span className="lp-status">
          <StatusPill tone={SEGMENT_TONE[item.segment]}>{SEGMENT_LABEL[item.segment]}</StatusPill>
          {item.above_average && <StatusPill tone="info" title="Converte acima da média da conta">Acima da média</StatusPill>}
          {item.active === false && <StatusPill tone="neutral">Inativo</StatusPill>}
        </span>
      ),
    },
    { id: 'visits', header: 'Visitas', align: 'right', sortable: true, cell: (item) => count(item.visits_unique) },
    { id: 'sales', header: 'Vendas', align: 'right', sortable: true, cell: (item) => count(item.sales_count) },
    {
      id: 'conversion', header: 'Conversão', align: 'right', sortable: true,
      cell: (item) => (
        item.conversion_pct === null
          ? '—'
          : item.conversion_reliable
            ? formatPercent(item.conversion_pct, { decimals: 1 })
            : <span className="lp-small-sample" title="Poucas visitas: a taxa oscila muito com uma venda a mais ou a menos.">{formatPercent(item.conversion_pct, { decimals: 1 })} · amostra pequena</span>
      ),
    },
    { id: 'units', header: 'Unid.', align: 'right', sortable: true, cell: (item) => count(item.units) },
    { id: 'gross', header: 'Vendas brutas', align: 'right', sortable: true, cell: (item) => formatMoney(item.gross) },
    {
      id: 'costs', header: 'Custo (opcional) · Tarifa · Taxa',
      cell: (item) => {
        const period = paged.query.data?.period
        if (!period || !item.inputs) return '—'
        return (
          <ListingCostCell
            listingId={item.listing_id} variation={item.variation} period={`${period.from}_${period.to}`}
            inputs={item.inputs} label={item.title ?? `Anúncio ${item.listing_id}`}
          />
        )
      },
    },
    {
      id: 'result', header: fromSales ? 'Lucro antes dos Ads' : 'Sobra após Ads', align: 'right', sortable: !masked && !fromSales,
      cell: (item) => (
        <ListingResultCell
          title={item.title ?? `Anúncio ${item.listing_id}`}
          subtitle={`${item.listing_id}${item.variation ? ` · ${item.variation}` : ''}${item.sku ? ` · SKU ${item.sku}` : ''}`}
          fromSales={fromSales} economics={item.economics ?? null} estimate={item.estimated_result ?? null} missing={item.result_missing ?? []}
        />
      ),
    },
    { id: 'experience', header: 'Experiência', cell: (item) => item.experience ?? '—' },
  ]
  const columns = allColumns.filter((column) => column.id !== 'costs' || typesCost)

  return (
    <div className="content lp">
      <header className="lp-head">
        <div>
          <h2>Funil por anúncio</h2>
          <p>Onde a visita vira venda, anúncio por anúncio, no período do relatório de desempenho do Mercado Livre.</p>
        </div>
      </header>

      <QueryBoundary query={paged.query} lines={8}>
        {(data) => {
          if (!data.available || !data.kpis || !data.segments) {
            return (
              <EmptyState
                title="Ainda não há relatório de desempenho dos anúncios"
                description={data.reason ?? 'Exporte em Métricas › Desempenho das publicações e publique em Custos e dados › Importar planilhas.'}
                action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilhas</button>}
              />
            )
          }
          const k = data.kpis
          const concentration = data.concentration
          const sellingShare = k.listings > 0 ? (k.listings_with_sales * 100) / k.listings : null
          return (
            <>
              <div className="lp-toolbar">
                {data.periods.length > 1 && (
                  <label className="lp-field">
                    <span>Período do relatório</span>
                    <select value={filters.period ?? periodValue(data.periods[0])} onChange={(event) => update({ period: event.target.value })}>
                      {data.periods.map((period) => <option key={periodValue(period)} value={periodValue(period)}>{periodLabel(period)}</option>)}
                    </select>
                  </label>
                )}
                {data.period && data.periods.length <= 1 && (
                  <span className="lp-period">Período do relatório: <strong>{formatDate(data.period.from)} a {formatDate(data.period.to)}</strong></span>
                )}
              </div>

              <Callout title="Leia antes">
                <ul className="lp-notes">
                  {data.notes.map((note) => <li key={note}>{note}</li>)}
                </ul>
              </Callout>

              <section className="lp-kpis" aria-label="Resumo do período">
                <MetricCard label={MEDIDAS.visitas.nome} about={MEDIDAS.visitas.descricao} value={count(k.visits_unique)} hint={`soma dos anúncios (quem viu dois anúncios conta duas vezes) · ${count(String(k.listings_with_visits))} anúncios com visita`} />
                <MetricCard label={MEDIDAS.vendas_ml.nome} about={MEDIDAS.vendas_ml.descricao} value={count(k.sales_count)} hint={`${count(k.units)} unidades`} />
                <MetricCard label={MEDIDAS.conversao.nome} about={MEDIDAS.conversao.descricao} value={formatPercent(k.conversion_pct, { decimals: 2 })} hint="quantidade de vendas ÷ visitas, somadas" />
                <MetricCard label={MEDIDAS.vendas_brutas_anuncios.nome} about={MEDIDAS.vendas_brutas_anuncios.descricao} value={formatMoney(k.gross)} hint="arredondadas pelo ML, em reais inteiros" />
                <MetricCard
                  label="Anúncios que venderam"
                  value={`${count(String(k.listings_with_sales))} de ${count(String(k.listings))}`}
                  hint={sellingShare === null ? undefined : `${formatDecimal(sellingShare.toFixed(2), 1)}% dos anúncios`}
                />
                <MetricCard
                  label="Visitas em anúncios sem venda"
                  value={formatPercent(k.visits_without_sales_pct, { decimals: 1 })}
                  tone={k.visits_without_sales_pct && Number(k.visits_without_sales_pct) >= 30 ? 'warning' : 'neutral'}
                  hint="das visitas foram para anúncios que não venderam"
                />
              </section>

              <section className="lp-economics" aria-labelledby="lp-economics-title">
                <h3 id="lp-economics-title">Resultado do período</h3>
                {data.economics && data.economics.listings > 0 ? (
                  <>
                    <p className="lp-hint">
                      Das vendas do relatório de Vendas ({data.economics.listings} anúncios): do faturamento bruto, com e sem Ads, até a contribuição antes e
                      após Ads. O custo do produto é opcional.
                      {data.economics.unmatched_gross && data.economics.unmatched_gross !== '0.00' && ` ${formatMoney(data.economics.unmatched_gross)} de vendas são de anúncios que não estão no relatório de desempenho e ficam fora desta conta.`}
                    </p>
                    <SalesCoverageNotice check={data.economics.sales_vs_report} period={data.period} />
                    <ResultCascade rows={cascadeForSummary(data.economics)} caption="Cascata de resultado do período" />
                  </>
                ) : (
                  <EmptyState
                    title="Sem vendas do período no relatório de Vendas"
                    description="Importe o relatório de Vendas (e o de anúncios patrocinados) para ver tarifa, frete, Ads e a contribuição de cada anúncio."
                    action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilhas</button>}
                  />
                )}
              </section>

              {concentration && (
                <p className="lp-concentration">
                  <strong>{count(String(concentration.listings_for_80_pct))}</strong> anúncios fazem 80% das vendas brutas
                  (de {count(String(concentration.listings_with_gross))} que venderam); os 10 maiores fazem{' '}
                  <strong>{formatPercent(concentration.top_10_share_pct, { decimals: 1 })}</strong>.
                </p>
              )}

              <div className="lp-chips" role="group" aria-label="Recorte por situação">
                <button type="button" className={filters.segment === null ? 'is-active' : ''} aria-pressed={filters.segment === null} onClick={() => chooseSegment(null)}>
                  Todos <span>{count(String(data.total))}</span>
                </button>
                {FILTER_ORDER.map((id) => (
                  <button key={id} type="button" className={filters.segment === id ? 'is-active' : ''} aria-pressed={filters.segment === id}
                    onClick={() => chooseSegment(filters.segment === id ? null : id)}>
                    {data.segment_labels?.[id] ?? id} <span>{count(String(data.segments?.[id] ?? 0))}</span>
                  </button>
                ))}
              </div>
              {filters.segment && <p className="lp-hint">{HINTS[filters.segment]}</p>}
              {!filters.segment && (
                <p className="lp-hint">
                  Pouco tráfego = menos de {k.min_visits} visitas no período. Abaixo disso a conversão de um anúncio é ruído: uma venda em 10 visitas já dá 10%.
                </p>
              )}

              <div className="lp-filters">
                <form onSubmit={submitSearch} className="lp-search" role="search">
                  <Search size={14} aria-hidden="true" />
                  <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={80}
                    placeholder="Buscar por título, SKU ou ID do anúncio" aria-label="Buscar anúncio" />
                  {filters.q && (
                    <button type="button" className="lp-clear" aria-label="Limpar busca" onClick={() => { setSearch(''); update({ q: '' }) }}>
                      <X size={13} />
                    </button>
                  )}
                </form>
                <label className="lp-field">
                  <span>Status</span>
                  <select value={filters.status ?? ''} onChange={(event) => update({ status: (event.target.value || null) as StatusFilter | null })}>
                    <option value="">Todos</option>
                    <option value="ativa">Ativos</option>
                    <option value="inativa">Inativos</option>
                  </select>
                </label>
                <span className="lp-count">{count(String(data.filtered_total))} de {count(String(data.total))} anúncios</span>
              </div>

              <DataTable
                rows={data.items}
                columns={columns}
                getRowId={(item) => `${item.listing_id}:${item.source_row}`}
                caption="Desempenho por anúncio"
                empty={{ title: 'Nenhum anúncio neste recorte', description: 'Tire um filtro ou mude a busca.' }}
                server={{
                  page: paged.page, pageSize: paged.pageSize, total: data.filtered_total,
                  onPageChange: paged.setPage, onPageSizeChange: paged.setPageSize, busy: paged.busy,
                  sort: masked && filters.sort === 'result' ? DEFAULT_SORT_STATE : { id: filters.sort, direction: filters.direction },
                  onSortChange: (id, direction) => update({ sort: id, direction }),
                }}
              />

              <footer className="lp-foot">
                <SourceNote>
                  Fonte: relatório de desempenho dos anúncios, {data.period ? `${formatDate(data.period.from)} a ${formatDate(data.period.to)}` : ''}
                  {data.data_as_of ? ` · dados até ${formatDate(data.data_as_of)}` : ''} · calculado em {formatDateTime(data.calculated_at)}
                </SourceNote>
              </footer>
            </>
          )
        }}
      </QueryBoundary>
    </div>
  )
}
