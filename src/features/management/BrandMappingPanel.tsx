import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, Upload } from 'lucide-react'
import { Callout, SegmentedControl, Skeleton } from '../../design-system/primitives'
import { api, upload as sendFile } from '../../lib/api'
import { formatMoney } from '../../lib/format'
import { BrandGroupsPanel } from './BrandGroupsPanel'
import { ErrorState } from '../../design-system/QueryBoundary'

type ListingBrand = {
  listing_id: string
  title: string | null
  skus: string[]
  campaigns: string[]
  revenue: string
  spend: string
  brand: string | null
  origin: string
  candidates: string[]
}
type Page = { rows: ListingBrand[]; total: number; page: number; page_size: number; has_more: boolean; brands: string[]; pending_revenue: string | null }

const ORIGIN: Record<string, string> = {
  anuncio: 'informada no anúncio',
  sku: 'pelo SKU',
  campanha: 'pela campanha',
  nome_da_campanha: 'pelo nome da campanha',
  conflito: 'conflito',
  sem_marca: 'sem marca',
}

/** Marca de cada anúncio: lista os pendentes (sem marca ou em conflito) por faturamento + gasto. */
export function BrandMappingPanel({ month }: { month: string }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<'pendentes' | 'todos'>('pendentes')
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [applied, setApplied] = useState('')
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)

  const params = new URLSearchParams({ month, status, page: String(page), page_size: '25' })
  if (applied) params.set('search', applied)
  const query = useQuery({
    queryKey: ['listing-brands', month, status, page, applied],
    queryFn: () => api<Page>(`/api/v1/management/brands?${params.toString()}`),
    placeholderData: keepPreviousData,
  })
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['listing-brands'] })
    await queryClient.invalidateQueries({ queryKey: ['brand-budget'] })
    await queryClient.invalidateQueries({ queryKey: ['management-summary'] })
  }
  const save = useMutation({
    mutationFn: () => api<{ saved: number }>('/api/v1/management/brands', {
      method: 'PUT',
      body: JSON.stringify({ items: Object.entries(edits).map(([key, brand]) => ({ key_type: 'listing', key, brand })) }),
    }),
    onSuccess: async (result) => {
      setEdits({})
      setMessage({ tone: 'positive', text: `${result.saved} anúncio(s) com marca informada.` })
      await refresh()
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })
  const upload = async (file: File | null) => {
    if (!file) return
    setMessage(null)
    const form = new FormData()
    form.append('file', file)
    let body: { listings: number; skus: number; brands?: unknown[]; conflicts?: number }
    try {
      body = await sendFile('/api/v1/management/brands/upload', form)
    } catch (error) {
      setMessage({ tone: 'negative', text: error instanceof Error ? error.message : 'Planilha não lida.' })
      return
    }
    setMessage({ tone: 'positive', text: `Planilha lida: ${body.listings} anúncio(s) e ${body.skus} SKU/EAN com marca, ${body.brands?.length ?? 0} marca(s)`
      + `${body.conflicts ? `; ${body.conflicts} código(s) com duas marcas ficaram de fora` : ''}. Agrupe as marcas novas abaixo, se for o caso.` })
    await queryClient.invalidateQueries({ queryKey: ['brand-aliases'] })
    await refresh()
  }

  const data = query.data
  return (
    <section className="mv-card bb-mapping">
      <div className="bb-mapping__head">
        <div>
          <h3>Marca dos anúncios</h3>
          <p className="mv-muted">
            Informe aqui ou envie uma planilha com as colunas <b>Marca</b> e <b>Anúncio</b> (MLB), <b>SKU</b> ou <b>EAN</b> — por exemplo, a administração de pedidos do ERP.
            Só as colunas de marca e de código são lidas.
            {data?.pending_revenue && <> Pendentes somam {formatMoney(data.pending_revenue)} de faturamento no mês.</>}
          </p>
        </div>
        <label className="secondary-button bb-upload">
          <Upload size={14} /> Enviar planilha de marcas
          <input type="file" accept=".xlsx,.xlsm,.csv" onChange={(event) => { void upload(event.target.files?.[0] ?? null); event.target.value = '' }} />
        </label>
      </div>
      <div className="bb-mapping__filters">
        <SegmentedControl<'pendentes' | 'todos'>
          value={status}
          onChange={(value) => { setStatus(value); setPage(1) }}
          options={[{ value: 'pendentes', label: 'Pendentes' }, { value: 'todos', label: 'Todos' }]}
        />
        <form className="query-search" onSubmit={(event) => { event.preventDefault(); setApplied(search.trim()); setPage(1) }}>
          <Search size={14} aria-hidden="true" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar MLB, SKU ou título" maxLength={80} />
        </form>
        <button type="button" className="primary-button" disabled={!Object.keys(edits).length || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Salvando…' : `Salvar marcas${Object.keys(edits).length ? ` (${Object.keys(edits).length})` : ''}`}
        </button>
      </div>
      {message && <Callout tone={message.tone} title={message.tone === 'positive' ? 'Pronto' : 'Não deu certo'}>{message.text}</Callout>}
      <BrandGroupsPanel month={month} />
      {!data && query.isError && <ErrorState title="Não foi possível carregar as marcas" error={query.error} onRetry={() => void query.refetch()} />}
      {query.isLoading && <Skeleton lines={5} />}
      {data && (
        <>
          <datalist id="known-brands">{data.brands.map((brand) => <option key={brand} value={brand} />)}</datalist>
          <div className="table-wrap">
            <table className="mv-table ab-table">
              <thead>
                <tr><th>Anúncio</th><th>SKU · campanhas</th><th className="num">Faturamento</th><th className="num">Gasto</th><th>Marca hoje</th><th>Informar marca</th></tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.listing_id} className={edits[row.listing_id] !== undefined ? 'is-edited' : ''}>
                    <td><span className="mv-title" title={row.title ?? undefined}>{row.title ?? row.listing_id}</span><small>{row.listing_id}</small></td>
                    <td><small>{row.skus.slice(0, 3).join(', ') || 'sem SKU'}</small><small>{row.campaigns.slice(0, 3).join(', ') || 'sem campanha'}</small></td>
                    <td className="num">{formatMoney(row.revenue)}</td>
                    <td className="num">{formatMoney(row.spend)}</td>
                    <td>
                      {row.brand ?? '—'}
                      <small>{ORIGIN[row.origin] ?? row.origin}{row.candidates.length ? `: ${row.candidates.join(' ou ')}` : ''}</small>
                    </td>
                    <td>
                      <input
                        className="ab-input bb-brand-input"
                        list="known-brands"
                        aria-label={`Marca de ${row.listing_id}`}
                        placeholder={row.candidates[0] ?? 'marca'}
                        value={edits[row.listing_id] ?? ''}
                        onChange={(event) => setEdits((current) => ({ ...current, [row.listing_id]: event.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.total === 0 && <p className="mv-muted">Nenhum anúncio pendente neste mês.</p>}
          <div className="query-pager">
            <span className="mv-muted">{data.total} anúncio(s) · página {data.page}</span>
            <button type="button" className="secondary-button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</button>
            <button type="button" className="secondary-button" disabled={!data.has_more} onClick={() => setPage((p) => p + 1)}>Próxima</button>
          </div>
        </>
      )}
    </section>
  )
}
