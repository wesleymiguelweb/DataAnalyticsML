import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Callout, Skeleton } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatMoney } from '../../lib/format'
import { ErrorState } from '../../design-system/QueryBoundary'

type Segment = { amount: string | null; valid_from: string; valid_to: string | null; active: number; author: string; created_at: string }
type CostRow = {
  cost_id: string
  name: string
  kind: 'fixo' | 'variavel' | 'pontual'
  kind_label: string
  category: string
  amount_in_month: string | null
  active_in_month: boolean
  valid_from: string
  valid_to: string | null
  segments: Segment[]
}
export type CostsOverview = {
  month: string
  total: string | null
  by_category: Array<{ category: string; amount: string }>
  rows: CostRow[]
  rule: string
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const shortMonth = (m: string | null | undefined) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}` : '—')
const thisMonth = () => new Date().toISOString().slice(0, 7)

function parseAmount(text: string): string | null {
  const cleaned = text.replace(/R\$/gi, '').replace(/\s/g, '')
  if (!cleaned) return null
  const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned
  return /^\d+(\.\d{1,2})?$/.test(normalized) ? normalized : 'invalid'
}

/**
 * Custos gerais com vigência: o que vale no mês escolhido, por categoria, com mudança de valor e
 * desativação a partir de um mês (os meses anteriores não mudam). Entram no DRE do mês.
 */
export function GeneralCostsTable() {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState(thisMonth())
  const [editing, setEditing] = useState<{ cost: CostRow; mode: 'valor' | 'desativar' } | null>(null)
  const [amountText, setAmountText] = useState('')
  const [fromMonth, setFromMonth] = useState(thisMonth())
  const [message, setMessage] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)

  const query = useQuery({
    queryKey: ['general-costs', month],
    queryFn: () => api<CostsOverview>(`/api/v1/management/costs?month=${month}`),
  })
  const change = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<CostsOverview>('/api/v1/management/costs', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setMessage({ tone: 'positive', text: editing?.mode === 'desativar'
        ? `${editing.cost.name} desativado a partir de ${shortMonth(fromMonth)}. Os meses anteriores continuam com o custo.`
        : `${editing?.cost.name}: novo valor a partir de ${shortMonth(fromMonth)}. Os meses anteriores não mudam.` })
      setEditing(null)
      await queryClient.invalidateQueries({ queryKey: ['general-costs'] })
      await queryClient.invalidateQueries({ queryKey: ['period-dre'] })
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })
  const confirm = () => {
    if (!editing) return
    if (editing.mode === 'desativar') {
      change.mutate({ cost_id: editing.cost.cost_id, valid_from: fromMonth, active: false })
      return
    }
    const amount = parseAmount(amountText)
    if (!amount || amount === 'invalid') {
      setMessage({ tone: 'negative', text: 'Valor inválido. Use, por exemplo, 3.300,00.' })
      return
    }
    change.mutate({ cost_id: editing.cost.cost_id, amount, valid_from: fromMonth })
  }

  const data = query.data
  return (
    <section className="plan-card gc">
      <div className="plan-card__head gc-head">
        <h2>Custos gerais <span>valem pela vigência de cada um e entram no DRE do mês</span></h2>
        <label className="gc-month">Mês <input type="month" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} /></label>
      </div>
      {message && <Callout tone={message.tone} title={message.tone === 'positive' ? 'Pronto' : 'Não deu certo'}>{message.text}</Callout>}
      {!data && query.isError && <ErrorState title="Não foi possível carregar os custos gerais" error={query.error} onRetry={() => void query.refetch()} />}
      {query.isLoading && <Skeleton lines={4} />}
      {data && (
        <>
          <div className="gc-summary">
            <div><span>Custos de {shortMonth(month)}</span><strong>{data.total == null ? '—' : formatMoney(data.total)}</strong>
              <small>{data.total == null ? 'nenhum custo cadastrado' : `${data.rows.filter((r) => r.active_in_month).length} custo(s) ativos no mês`}</small></div>
            {data.by_category.slice(0, 4).map((c) => (
              <div key={c.category}><span>{c.category}</span><strong>{formatMoney(c.amount)}</strong></div>
            ))}
          </div>
          <div className="table-wrap">
            <table className="gc-table">
              <thead><tr><th>Custo</th><th>Tipo</th><th>Categoria</th><th className="num">Valor no mês</th><th>Vigência</th><th /></tr></thead>
              <tbody>
                {data.rows.length === 0 ? (
                  <tr><td colSpan={6} className="gc-empty">Nenhum custo cadastrado. Clique em <b>+ Novo custo</b>: aluguel, contador, sistemas, pessoal.</td></tr>
                ) : data.rows.map((row) => (
                  <tr key={row.cost_id} className={row.active_in_month ? '' : 'is-off'}>
                    <td><strong>{row.name}</strong>
                      {row.segments.length > 1 && <small>{row.segments.length} versões · última por {row.segments[0].author}</small>}</td>
                    <td>{row.kind_label}</td>
                    <td>{row.category}</td>
                    <td className="num">{row.active_in_month ? formatMoney(row.amount_in_month) : <small>fora da vigência</small>}</td>
                    <td>{row.kind === 'pontual' ? `só em ${shortMonth(row.valid_from)}` : `${shortMonth(row.valid_from)} → ${row.valid_to ? shortMonth(row.valid_to) : 'sem fim'}`}</td>
                    <td className="gc-actions">
                      <button type="button" className="link-button" onClick={() => { setEditing({ cost: row, mode: 'valor' }); setAmountText(''); setFromMonth(month); setMessage(null) }}>Alterar valor</button>
                      <button type="button" className="link-button" onClick={() => { setEditing({ cost: row, mode: 'desativar' }); setFromMonth(month); setMessage(null) }}>Desativar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editing && (
            <div className="gc-edit" role="group" aria-label="Alterar custo">
              <strong>{editing.mode === 'valor' ? `Novo valor de ${editing.cost.name}` : `Desativar ${editing.cost.name}`}</strong>
              {editing.mode === 'valor' && (
                <label>Valor <input value={amountText} onChange={(e) => setAmountText(e.target.value)} inputMode="decimal" placeholder="R$ 0,00" /></label>
              )}
              <label>A partir de <input type="month" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} /></label>
              <button type="button" className="primary-button" disabled={change.isPending} onClick={confirm}>{change.isPending ? 'Salvando…' : 'Confirmar'}</button>
              <button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button>
              <small>Os meses antes de {shortMonth(fromMonth)} não mudam.</small>
            </div>
          )}
          <p className="gc-rule">{data.rule}</p>
        </>
      )}
    </section>
  )
}
