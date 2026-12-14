import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Callout } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatMoney } from '../../lib/format'
import { ErrorState } from '../../design-system/QueryBoundary'

type GroupRow = { source: string; revenue_month: string | null; grouped_as: string | null; suggested: string | null; evidence: string | null }
type Groups = { month: string; rows: GroupRow[]; brands: string[] }

const KEEP = '__separada__'

/**
 * Marcas que chegaram por planilha (ex.: a marca do ERP) e a marca de verba em que cada uma conta.
 * Marca nova pode ficar separada (ganha limite e piso próprios) ou entrar numa marca de verba existente.
 * O app sugere o agrupamento quando o faturamento da marca de origem está nos anúncios das campanhas
 * de uma marca de verba; nada é agrupado sem confirmação.
 */
export function BrandGroupsPanel({ month }: { month: string }) {
  const queryClient = useQueryClient()
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)
  const query = useQuery({
    queryKey: ['brand-aliases', month],
    queryFn: () => api<Groups>(`/api/v1/management/brand-aliases?month=${month}`),
  })
  const save = useMutation({
    mutationFn: (items: Array<{ source: string; target_brand: string | null }>) =>
      api<{ saved: number }>('/api/v1/management/brand-aliases', { method: 'PUT', body: JSON.stringify({ items }) }),
    onSuccess: async (result) => {
      setChoice({})
      setMessage({ tone: 'positive', text: `${result.saved} marca(s) agrupada(s). Verba, faturamento e gasto já usam o agrupamento.` })
      await queryClient.invalidateQueries({ queryKey: ['brand-aliases'] })
      await queryClient.invalidateQueries({ queryKey: ['brand-budget'] })
      await queryClient.invalidateQueries({ queryKey: ['listing-brands'] })
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })
  const data = query.data
  if (!data && query.isError) return <ErrorState title="Não foi possível carregar os agrupamentos de marca" error={query.error} onRetry={() => void query.refetch()} />
  if (!data || data.rows.length === 0) return null
  const pending = Object.entries(choice)
  const acceptAll = () => save.mutate(
    data.rows.filter((r) => r.suggested && !r.grouped_as).map((r) => ({ source: r.source, target_brand: r.suggested })),
  )
  const suggestions = data.rows.filter((r) => r.suggested && !r.grouped_as).length

  return (
    <div className="bb-groups">
      <div className="bb-mapping__head">
        <div>
          <h4>Marcas vindas de planilha</h4>
          <p className="mv-muted">
            Cada marca pode ficar separada, com limite e piso próprios, ou contar como uma marca do orçamento. Mudou a aprovação? Troque aqui; o histórico fica.
          </p>
        </div>
        <div className="ab-toolbar__actions">
          {suggestions > 0 && (
            <button type="button" className="secondary-button" disabled={save.isPending} onClick={acceptAll}>
              Aceitar {suggestions} sugestão(ões)
            </button>
          )}
          <button type="button" className="primary-button" disabled={!pending.length || save.isPending}
            onClick={() => save.mutate(pending.map(([source, target]) => ({ source, target_brand: target === KEEP ? null : target })))}>
            {save.isPending ? 'Salvando…' : `Salvar agrupamento${pending.length ? ` (${pending.length})` : ''}`}
          </button>
        </div>
      </div>
      {message && <Callout tone={message.tone} title={message.tone === 'positive' ? 'Pronto' : 'Não deu certo'}>{message.text}</Callout>}
      <div className="table-wrap">
        <table className="mv-table ab-table">
          <thead><tr><th>Marca na planilha</th><th className="num">Faturamento no mês</th><th>Conta como</th><th>Sugestão</th></tr></thead>
          <tbody>
            {data.rows.map((row) => {
              const value = choice[row.source] ?? row.grouped_as ?? KEEP
              return (
                <tr key={row.source} className={choice[row.source] !== undefined ? 'is-edited' : ''}>
                  <td><strong>{row.source}</strong></td>
                  <td className="num">{formatMoney(row.revenue_month, 'BRL', '—')}</td>
                  <td>
                    <select value={value} aria-label={`Marca do orçamento de ${row.source}`}
                      onChange={(event) => setChoice((current) => ({ ...current, [row.source]: event.target.value }))}>
                      <option value={KEEP}>Separada ({row.source})</option>
                      {data.brands.map((brand) => <option key={brand} value={brand}>{brand}</option>)}
                    </select>
                  </td>
                  <td>
                    {row.suggested ? <span>{row.suggested}<small>{row.evidence}</small></span>
                      : <small className="mv-muted">{row.evidence ?? 'sem campanha com nome de marca nesses anúncios'}</small>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
