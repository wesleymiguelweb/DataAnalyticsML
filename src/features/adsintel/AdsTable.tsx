import { useState, type FormEvent, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { usePagedQuery } from '../../api/usePagedQuery'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { DataTable, type DataColumn, type SortDirection } from '../../design-system/DataTable'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { StatusPill, type Tone } from '../../design-system/primitives'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { formatDecimal, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { adsPageSchema, parseWith, VERDICT_TONE, type AdRow, type AdsPage, type Panel } from './schema'

export type SortId =
  | 'spend' | 'revenue' | 'roas' | 'roas_shrunk' | 'clicks' | 'orders' | 'cvr_percent' | 'cpc' | 'expected_orders'
  | 'p_value_low' | 'clicks_missing' | 'stop_loss_spend' | 'campaign' | 'title'

export type CutId = 'all' | 'waste' | 'stop' | 'wait' | 'below' | 'highlight' | 'gone' | `verdict:${string}`

export type Cut = {
  id: CutId
  label: string
  /** O que este recorte mostra e o que ele não prova. */
  hint: string
  /** Filtros que o servidor entende (ads_intelligence_service.ads_page). */
  params: Record<string, string>
  sort: { id: SortId; direction: SortDirection }
  /** Quantos anúncios o painel diz que existem neste recorte: a tabela filtrada tem que dar o mesmo número. */
  count: (panel: Panel) => number
}

const OUT_OF_AIR = ['pausado', 'desativado', 'movido']

/** Os recortes fixos, na ordem em que uma rotina de revisão os percorre: do que mais pede decisão para o que só se confere. */
export const CUTS: Record<Exclude<CutId, `verdict:${string}`>, Cut> = {
  all: {
    id: 'all', label: 'Todos', hint: 'Todos os anúncios do relatório, do maior gasto para o menor.',
    params: {}, sort: { id: 'spend', direction: 'desc' }, count: (panel) => panel.ads_total ?? panel.totals.rows,
  },
  waste: {
    id: 'waste', label: 'Gastaram e não venderam',
    hint: 'Gasto e nenhum pedido no período, com ou sem evidência. Poucos cliques sem venda é compatível com acaso: a coluna Leitura diz o quanto.',
    params: { verdict: 'waste' }, sort: { id: 'spend', direction: 'desc' }, count: (panel) => panel.waste.zero_order_rows,
  },
  stop: {
    id: 'stop', label: 'Sem venda, com evidência',
    hint: 'No ar, sem venda, e a chance de ser acaso é pequena mesmo corrigindo pelos muitos anúncios testados. São hipóteses a revisar: nada é pausado por aqui.',
    params: { verdict: 'evidence', status_group: 'no_ar' }, sort: { id: 'spend', direction: 'desc' },
    count: (panel) => panel.waste.running_with_evidence.rows,
  },
  wait: {
    id: 'wait', label: 'Faltam cliques para decidir',
    hint: 'No ar e sem venda, mas com poucos cliques para concluir. Do mais perto de decidir para o mais longe; o limite de gasto sem venda vale como regra de parada.',
    params: { verdict: 'sem_venda_aguardar', status_group: 'no_ar' }, sort: { id: 'clicks_missing', direction: 'asc' },
    count: (panel) => panel.waste.still_inconclusive.rows,
  },
  below: {
    id: 'below', label: 'Vendem abaixo da campanha',
    hint: 'Vendem, mas bem menos que os outros anúncios da mesma campanha, mesmo corrigindo pelos muitos testes. Hipótese a revisar: título, foto, preço, ficha.',
    params: { verdict: 'abaixo_do_esperado', status_group: 'no_ar' }, sort: { id: 'spend', direction: 'desc' },
    count: (panel) => panel.verdicts.find((v) => v.code === 'abaixo_do_esperado')?.rows_still_running ?? 0,
  },
  highlight: {
    id: 'highlight', label: 'Candidatos a mais espaço',
    hint: 'Retorno ajustado bem acima da campanha, com volume de cliques e pedidos, e anúncio no ar. Retorno alto com poucos pedidos pode ser ticket alto: confira antes de aumentar verba.',
    params: { highlight: 'true' }, sort: { id: 'roas_shrunk', direction: 'desc' }, count: (panel) => panel.highlights.rows,
  },
  gone: {
    id: 'gone', label: 'Já fora do ar',
    hint: 'Linhas pausadas, desativadas ou movidas para outra campanha. O gasto delas já passou: serve de lição, não de economia.',
    params: { status_group: 'fora' }, sort: { id: 'spend', direction: 'desc' },
    count: (panel) => panel.by_status.filter((s) => OUT_OF_AIR.includes(s.status)).reduce((sum, s) => sum + s.rows, 0),
  },
}
const CUT_ORDER = Object.keys(CUTS) as Array<keyof typeof CUTS>

/** Recorte pelo código de uma leitura (veredito): vem da tabela de leituras do painel. */
export function cutOf(id: CutId, panel: Panel): Cut {
  if (id.startsWith('verdict:')) {
    const code = id.slice('verdict:'.length)
    const verdict = panel.verdicts.find((v) => v.code === code)
    return {
      id, label: verdict?.label ?? code, hint: verdict?.meaning ?? '', params: { verdict: code },
      sort: { id: 'spend', direction: 'desc' }, count: () => verdict?.rows ?? 0,
    }
  }
  return CUTS[id as keyof typeof CUTS] ?? CUTS.all
}

export function isCutId(value: string | null | undefined): value is CutId {
  if (!value) return false
  return value in CUTS || value.startsWith('verdict:')
}

/** O que a rota devolve além do envelope de paginação (que já está em `Page`). */
type PageExtra = Pick<AdsPage, 'period' | 'data_as_of' | 'calculated_at' | 'source' | 'status'>

const STATUS_TONE: Record<string, Tone> = { ativo: 'positive', pausado: 'neutral', desativado: 'neutral', movido: 'info', desconhecido: 'neutral' }
const STATUS_LABEL: Record<string, string> = {
  ativo: 'Ativo', pausado: 'Pausado', desativado: 'Desativado', movido: 'Movido', desconhecido: 'Sem status',
}

const count = (value: number | null | undefined) => formatInteger(value)
const ratio = (value: number | null | undefined) => (value == null ? '—' : formatMultiple(value.toFixed(2)))

function buildPath(state: { cut: Cut; campaign: string | null; q: string; report: string | null; sort: SortId; direction: SortDirection }): string {
  const params = new URLSearchParams({ sort: state.sort, direction: state.direction, ...state.cut.params })
  if (state.campaign) params.set('campaign', state.campaign)
  if (state.q) params.set('q', state.q)
  if (state.report) params.set('report', state.report)
  return `/api/v1/management/ads-intelligence/ads?${params.toString()}`
}

function Chip({ active, title, onClick, children }: { active: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button" aria-pressed={active} title={title} onClick={onClick}
      className={cx(
        'inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 font-sans text-xs font-semibold transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        active ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-muted hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

function Fact({ label, about, value }: { label: string; about?: string; value: ReactNode }) {
  return (
    <div className="rounded-md bg-surface px-3 py-2">
      <dt className="text-xs text-muted" title={about}>{label}</dt>
      <dd className="m-0 text-base font-bold text-ink">{value}</dd>
    </div>
  )
}

/** Um anúncio por inteiro: a leitura, a evidência, a ação sugerida e a regra de parada, com os números que a sustentam. */
function AdDetail({ ad, onClose }: { ad: AdRow; onClose: () => void }) {
  return (
    <article aria-label={`Detalhe do anúncio ${ad.ad_id}`} className="flex flex-col gap-3 rounded-lg border border-line-strong bg-surface-subtle p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="m-0 text-base font-bold text-ink">{ad.title ?? 'Sem título'}</h4>
          <p className="m-0 text-xs text-muted">{ad.ad_id} · {ad.campaign} · {ad.status ?? 'Status não informado'}</p>
        </div>
        <Button size="sm" variant="ghost" aria-label="Fechar o detalhe" onClick={onClose}><X size={14} aria-hidden="true" /></Button>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={VERDICT_TONE[ad.verdict] ?? 'neutral'}>{ad.verdict_label}</StatusPill>
        {ad.highlight && <StatusPill tone="positive" title="Retorno ajustado acima da campanha, com volume e anúncio no ar">Candidato a mais espaço</StatusPill>}
      </div>
      <p className="m-0 text-sm text-text">{ad.evidence}</p>
      <p className="m-0 text-sm font-semibold text-ink">{ad.action}</p>
      <dl className="m-0 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Fact label={MEDIDAS.gasto_ads.nome} about={MEDIDAS.gasto_ads.descricao} value={formatMoney(ad.spend)} />
        <Fact label={MEDIDAS.receita_ads.nome} about={MEDIDAS.receita_ads.descricao} value={formatMoney(ad.revenue)} />
        <Fact label={MEDIDAS.roas.nome} about={MEDIDAS.roas.descricao} value={formatMultiple(ad.roas)} />
        <Fact label="ROAS ajustado" about="O ROAS puxado para o da campanha quando o gasto é pequeno: evita que uma venda em poucos reais pareça campeã." value={ratio(ad.roas_shrunk)} />
        <Fact label={MEDIDAS.cliques.nome} about={MEDIDAS.cliques.descricao} value={count(ad.clicks)} />
        <Fact label="Pedidos" about="Pedidos que o Mercado Ads atribui a este anúncio." value={ad.orders == null ? 'Não informado' : count(ad.orders)} />
        <Fact label="Conversão do clique" about="Pedidos ÷ cliques deste anúncio." value={formatPercent(ad.cvr_percent, { decimals: 2 })} />
        <Fact
          label="Conversão da campanha"
          about="Pedidos ÷ cliques dos outros anúncios da campanha, sem este: a base da comparação."
          value={ad.campaign_cvr_percent == null ? '—' : formatPercent(ad.campaign_cvr_percent.toFixed(2), { decimals: 2 })}
        />
        <Fact label="Pedidos esperados" about="Quantos pedidos este anúncio teria com a conversão da campanha." value={ad.expected_orders == null ? '—' : formatDecimal(ad.expected_orders.toFixed(1), 1)} />
      </dl>
      {ad.stop_loss_spend != null && ad.clicks_to_conclude != null && (
        <p className="m-0 rounded-md bg-surface px-3 py-2 text-sm text-text">
          <strong className="text-ink">Regra de parada:</strong> sem nenhum pedido, a partir de {count(ad.clicks_to_conclude)} cliques
          (cerca de {formatMoney(ad.stop_loss_spend)} neste custo por clique) a chance de ser acaso fica abaixo de 5%.{' '}
          {(ad.clicks_missing ?? 0) > 0
            ? `Faltam ${count(ad.clicks_missing)} cliques para chegar lá.`
            : 'Este anúncio já passou desse limite.'}
        </p>
      )}
    </article>
  )
}

/**
 * Tabela de anúncios com recortes, busca e ordenação decididos no servidor (o relatório pode ter milhares de linhas).
 * Quem escolhe o recorte e a campanha é a página: as histórias e a tabela de campanhas também abrem a tabela já filtrada.
 */
export function AdsTable({ panel, report, cut, campaign, onCutChange, onCampaignChange }: {
  panel: Panel
  /** Período do relatório escolhido (AAAA-MM-DD_AAAA-MM-DD); nulo = o mais recente. */
  report: string | null
  cut: CutId
  campaign: string | null
  onCutChange: (cut: CutId) => void
  onCampaignChange: (campaign: string | null) => void
}) {
  const active = cutOf(cut, panel)
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ id: SortId; direction: SortDirection }>(active.sort)
  const [selected, setSelected] = useState<AdRow | null>(null)

  const paged = usePagedQuery<AdRow, PageExtra>({
    key: ['ads-intelligence-table', report, cut, campaign, q, sort],
    path: buildPath({ cut: active, campaign, q, report, sort: sort.id, direction: sort.direction }),
    parse: (data) => parseWith(adsPageSchema, data, 'a página de anúncios'),
  })

  // Trocar de recorte ou de campanha recomeça: ordem própria do recorte e primeira página (ajuste de estado durante a renderização).
  const scope = `${cut}|${campaign ?? ''}|${report ?? ''}`
  const [seenScope, setSeenScope] = useState(scope)
  if (seenScope !== scope) {
    setSeenScope(scope)
    setSort(active.sort)
    setSelected(null)
    paged.setPage(1)
  }

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    setQ(search.trim())
    paged.setPage(1)
  }
  const sortBy = (id: string, direction: SortDirection) => {
    setSort({ id: id as SortId, direction })
    paged.setPage(1)
  }

  const showStopColumns = cut === 'wait' || cut === 'waste' || cut === 'stop'
  const columns: DataColumn<AdRow>[] = [
    {
      id: 'title', header: 'Anúncio', sortable: true, firstSort: 'asc',
      cell: (ad) => (
        <div className="flex min-w-48 flex-col gap-0.5">
          <button
            type="button" aria-pressed={selected?.key === ad.key} onClick={() => setSelected(selected?.key === ad.key ? null : ad)}
            title="Ver a evidência e a ação sugerida"
            className="m-0 cursor-pointer border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink underline decoration-faint decoration-dotted underline-offset-2 hover:decoration-solid"
          >
            <span className="line-clamp-2">{ad.title ?? 'Sem título'}</span>
          </button>
          <small className="text-xs text-muted">{ad.ad_id} · {ad.campaign}</small>
        </div>
      ),
    },
    { id: 'status', header: 'Situação', cell: (ad) => <StatusPill tone={STATUS_TONE[ad.status_group] ?? 'neutral'} title={ad.status ?? undefined}>{STATUS_LABEL[ad.status_group] ?? ad.status_group}</StatusPill> },
    { id: 'spend', header: MEDIDAS.gasto_ads.nome, align: 'right', sortable: true, cell: (ad) => formatMoney(ad.spend) },
    { id: 'revenue', header: MEDIDAS.receita_ads.nome, align: 'right', sortable: true, cell: (ad) => formatMoney(ad.revenue) },
    { id: 'roas', header: MEDIDAS.roas.nome, align: 'right', sortable: true, cell: (ad) => formatMultiple(ad.roas) },
    { id: 'roas_shrunk', header: 'ROAS ajustado', align: 'right', sortable: true, cell: (ad) => ratio(ad.roas_shrunk) },
    { id: 'clicks', header: MEDIDAS.cliques.nome, align: 'right', sortable: true, cell: (ad) => count(ad.clicks) },
    {
      id: 'orders', header: 'Pedidos', align: 'right', sortable: true,
      cell: (ad) => (ad.orders == null ? <span title="O relatório não informou os pedidos deste anúncio">—</span> : count(ad.orders)),
    },
    ...(showStopColumns ? [
      { id: 'clicks_missing', header: 'Cliques que faltam', align: 'right' as const, sortable: true, cell: (ad: AdRow) => (ad.clicks_missing == null ? '—' : count(ad.clicks_missing)) },
      { id: 'stop_loss_spend', header: 'Limite de gasto sem venda', align: 'right' as const, sortable: true, cell: (ad: AdRow) => formatMoney(ad.stop_loss_spend) },
    ] : []),
    {
      id: 'verdict', header: 'Leitura',
      cell: (ad) => <StatusPill tone={VERDICT_TONE[ad.verdict] ?? 'neutral'} title={ad.action}>{ad.verdict_label}</StatusPill>,
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Recorte dos anúncios" className="flex flex-wrap gap-2">
        {CUT_ORDER.map((id) => {
          const item = CUTS[id]
          return (
            <Chip key={id} active={cut === id} title={item.hint} onClick={() => onCutChange(id)}>
              {item.label} <span className="font-normal opacity-80">{count(item.count(panel))}</span>
            </Chip>
          )
        })}
        {cut.startsWith('verdict:') && (
          <Chip active title={active.hint} onClick={() => onCutChange('all')}>
            Leitura: {active.label} <span className="font-normal opacity-80">{count(active.count(panel))}</span> <X size={12} aria-label="Tirar este recorte" />
          </Chip>
        )}
      </div>
      <p className="m-0 text-sm text-muted">{active.hint}</p>

      <div className="flex flex-wrap items-center gap-3">
        <form onSubmit={submitSearch} role="search" className="flex h-9 items-center gap-2 rounded-sm border border-line-strong bg-surface px-3">
          <Search size={14} aria-hidden="true" className="text-muted" />
          <input
            type="search" value={search} maxLength={80} aria-label="Buscar anúncio" placeholder="Título, código MLB ou campanha"
            onChange={(event) => setSearch(event.target.value)}
            className="w-60 border-0 bg-transparent font-sans text-sm text-ink outline-none"
          />
          {q && (
            <button type="button" aria-label="Limpar a busca" className="cursor-pointer border-0 bg-transparent p-0 text-muted hover:text-ink"
              onClick={() => { setSearch(''); setQ(''); paged.setPage(1) }}>
              <X size={13} />
            </button>
          )}
        </form>
        <label className="flex items-center gap-2 text-xs text-muted">
          Campanha
          <select
            value={campaign ?? ''} onChange={(event) => onCampaignChange(event.target.value || null)}
            className="h-9 rounded-sm border border-line-strong bg-surface px-2 font-sans text-sm text-ink"
          >
            <option value="">Todas</option>
            {panel.campaigns.map((c) => <option key={c.campaign} value={c.campaign}>{c.campaign}</option>)}
          </select>
        </label>
        <QueryBoundary query={paged.query} lines={1}>
          {(data) => <span className="text-xs text-muted">{count(data.filtered_total)} de {count(data.total)} anúncios</span>}
        </QueryBoundary>
      </div>

      {selected && <AdDetail ad={selected} onClose={() => setSelected(null)} />}

      <QueryBoundary query={paged.query} lines={8}>
        {(data) => (
          <DataTable
            rows={data.items}
            columns={columns}
            getRowId={(ad) => ad.key}
            caption="Anúncios de Ads do relatório"
            empty={{ title: 'Nenhum anúncio neste recorte', description: 'Escolha outro recorte, tire a campanha ou mude a busca.' }}
            server={{
              page: paged.page, pageSize: paged.pageSize, total: data.filtered_total, busy: paged.busy,
              onPageChange: paged.setPage, onPageSizeChange: paged.setPageSize,
              sort: sort, onSortChange: sortBy,
            }}
          />
        )}
      </QueryBoundary>
    </div>
  )
}
