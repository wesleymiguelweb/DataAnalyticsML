import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, RotateCcw } from 'lucide-react'
import { api } from '../lib/api'
import { StatusPill } from './primitives'
import { formatDecimal, formatMoney, formatPercent } from '../lib/format'

export type MlBreakdownData = {
  month?: string
  label?: string
  source?: 'ml_sales' | 'ml_business_evolution' | 'manual_adjustment' | 'unavailable' | string
  gross_ml: string | null
  net_valid: string | null
  net_pct?: string | null
  cancelled_orders: number | null
  cancelled_amount: string | null
  cancelled_pct?: string | null
  returned_orders: number | null
  returned_amount: string | null
  returned_pct?: string | null
  orders_all: number | null
  orders_valid: number | null
  units_all: number | null
  units_valid: number | null
  price_per_unit: string | null
  omitted_cancels_returns?: boolean
  adjusted?: boolean
  adjustment_note?: string | null
  note: string
}

const SOURCE_LABELS: Record<string, string> = {
  ml_sales: 'Vendas BR',
  ml_business_evolution: 'Evolução do Negócio',
  manual_adjustment: 'Ajuste manual',
}

const count = (v: number | null) => (v === null ? '—' : formatDecimal(String(v), 0) ?? '—')

function parseNumericField(raw: string, label: string, integer = false): number | null {
  const cleaned = raw.replace(/R\$/gi, '').replace(/\s/g, '')
  if (!cleaned) return null
  const norm = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned
  if (!/^\d+(\.\d+)?$/.test(norm)) {
    throw new Error(`Valor inválido para "${label}". Use apenas números maiores ou iguais a zero.`)
  }
  const n = Number(norm)
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Valor inválido para "${label}".`)
  }
  return integer ? Math.round(n) : n
}

function MonthlyAdjustmentForm({
  breakdown,
  onClose,
}: {
  breakdown: MlBreakdownData
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const month = breakdown.month ?? ''
  const [grossMl, setGrossMl] = useState(breakdown.gross_ml ?? '')
  const [cancelledOrders, setCancelledOrders] = useState(
    breakdown.omitted_cancels_returns ? '' : String(breakdown.cancelled_orders ?? ''),
  )
  const [cancelledAmount, setCancelledAmount] = useState(breakdown.cancelled_amount ?? '')
  const [returnedOrders, setReturnedOrders] = useState(
    breakdown.omitted_cancels_returns ? '' : String(breakdown.returned_orders ?? ''),
  )
  const [returnedAmount, setReturnedAmount] = useState(breakdown.returned_amount ?? '')
  const [note, setNote] = useState(breakdown.adjustment_note ?? '')
  const [err, setErr] = useState('')

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['month-story'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['period-story'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['management-summary'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['seller-dashboard'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['period-dre'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['company-dre'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['order-dre'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['account-health'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['financial-overview'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['business-intelligence'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['source-reconciliation'] }, { cancelRefetch: false }),
      queryClient.invalidateQueries({ queryKey: ['projection'] }, { cancelRefetch: false }),
    ])
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!month) throw new Error('Mês inválido para ajuste.')
      return api('/api/v1/management/monthly-adjustments', {
        method: 'PUT',
        body: JSON.stringify({
          month,
          gross_ml: parseNumericField(grossMl, 'Vendas Brutas (R$)'),
          cancelled_orders: parseNumericField(cancelledOrders, 'Canceladas (qtd)', true),
          cancelled_amount: parseNumericField(cancelledAmount, 'Canceladas (R$)'),
          returned_orders: parseNumericField(returnedOrders, 'Devolvidas (qtd)', true),
          returned_amount: parseNumericField(returnedAmount, 'Devolvidas (R$)'),
          note: note.trim() || null,
        }),
      })
    },
    onSuccess: async () => {
      setErr('')
      await invalidateAll()
      onClose()
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Falha ao salvar ajuste.'),
  })

  const removeMutation = useMutation({
    mutationFn: async () => api(`/api/v1/management/monthly-adjustments/${month}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setErr('')
      await invalidateAll()
      onClose()
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'Falha ao remover ajuste.'),
  })

  const inputCls =
    'h-8 w-full rounded-sm border border-line-strong bg-surface px-2 text-xs text-ink tabular-nums'

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        saveMutation.mutate()
      }}
      className="mt-3 rounded-lg border border-line bg-surface-subtle p-3"
      aria-label={`Ajustar dados ML de ${breakdown.label ?? month}`}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <strong className="text-xs text-ink">
          Ajustar valores reais do Mercado Livre — {breakdown.label ?? month}
        </strong>
        <span className="text-[11px] text-muted">
          Deixe em branco para manter como não informado, ou digite 0 para confirmar zero.
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
        <label className="grid gap-1 text-[11px] text-muted">
          Vendas Brutas (R$)
          <input className={inputCls} inputMode="decimal" value={grossMl} onChange={(e) => setGrossMl(e.target.value)} placeholder="250248,00" />
        </label>
        <label className="grid gap-1 text-[11px] text-muted">
          Canceladas (qtd)
          <input className={inputCls} inputMode="numeric" value={cancelledOrders} onChange={(e) => setCancelledOrders(e.target.value)} placeholder="75" />
        </label>
        <label className="grid gap-1 text-[11px] text-muted">
          Canceladas (R$)
          <input className={inputCls} inputMode="decimal" value={cancelledAmount} onChange={(e) => setCancelledAmount(e.target.value)} placeholder="21596,00" />
        </label>
        <label className="grid gap-1 text-[11px] text-muted">
          Devolvidas (qtd)
          <input className={inputCls} inputMode="numeric" value={returnedOrders} onChange={(e) => setReturnedOrders(e.target.value)} placeholder="58" />
        </label>
        <label className="grid gap-1 text-[11px] text-muted">
          Devolvidas (R$)
          <input className={inputCls} inputMode="decimal" value={returnedAmount} onChange={(e) => setReturnedAmount(e.target.value)} placeholder="6433,00" />
        </label>
        <label className="grid gap-1 text-[11px] text-muted">
          Observação
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex: Print painel ML" />
        </label>
      </div>
      {err && <p className="mt-2 text-xs text-negative" role="alert">{err}</p>}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button type="submit" className="primary-button" disabled={saveMutation.isPending}>
          {saveMutation.isPending ? 'Salvando…' : 'Salvar ajuste'}
        </button>
        {breakdown.adjusted && (
          <button
            type="button"
            className="secondary-button"
            disabled={removeMutation.isPending}
            onClick={() => removeMutation.mutate()}
          >
            <RotateCcw size={13} aria-hidden /> Remover ajuste
          </button>
        )}
        <button type="button" className="secondary-button" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </form>
  )
}

export function MlBreakdownCards({
  breakdown,
  currency = 'BRL',
  title = 'Conciliação Mercado Livre — Bruto vs. Líquido',
}: {
  breakdown: MlBreakdownData | null | undefined
  currency?: string
  title?: string
}) {
  const [editing, setEditing] = useState(false)
  if (!breakdown || breakdown.source === 'unavailable') return null
  const sourceLabel = breakdown.source ? SOURCE_LABELS[breakdown.source] : undefined
  const omitted = Boolean(breakdown.omitted_cancels_returns)

  return (
    <section aria-label={title} title={breakdown.note}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</span>
          {sourceLabel && <StatusPill tone="info">{sourceLabel}</StatusPill>}
          {breakdown.adjusted && <StatusPill tone="positive">Ajustado manualmente</StatusPill>}
          {omitted && <StatusPill tone="warning">Cancel./Devol. omitidos pelo ML</StatusPill>}
        </div>
        {breakdown.month && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => setEditing((v) => !v)}
          >
            <Pencil size={12} aria-hidden /> {editing ? 'Fechar ajuste' : breakdown.adjusted ? 'Editar ajuste' : 'Ajustar mês'}
          </button>
        )}
      </div>
      <div className="mv-tiles mv-tiles--ads">
        <article className="mv-tile">
          <span className="mv-tile__label">Vendas Brutas ML</span>
          <strong className="mv-tile__value">{formatMoney(breakdown.gross_ml, currency, '—')}</strong>
          <span className="mv-tile__foot">
            {count(breakdown.orders_all)} vendas · {count(breakdown.units_all)} un.
          </span>
        </article>
        <article className="mv-tile">
          <span className="mv-tile__label">Canceladas</span>
          <strong className="mv-tile__value mv-neg">
            {omitted && breakdown.cancelled_amount == null
              ? 'Não informado'
              : formatMoney(breakdown.cancelled_amount, currency, '—')}
          </strong>
          <span className="mv-tile__foot">
            {omitted && breakdown.cancelled_amount == null
              ? 'Planilha zerada pelo ML'
              : `${count(breakdown.cancelled_orders)} venda(s)${breakdown.cancelled_pct != null ? ` · ${formatPercent(breakdown.cancelled_pct, { decimals: 1 })} do bruto` : ''}`}
          </span>
        </article>
        <article className="mv-tile">
          <span className="mv-tile__label">Devolvidas</span>
          <strong className="mv-tile__value mv-neg">
            {omitted && breakdown.returned_amount == null
              ? 'Não informado'
              : formatMoney(breakdown.returned_amount, currency, '—')}
          </strong>
          <span className="mv-tile__foot">
            {omitted && breakdown.returned_amount == null
              ? 'Planilha zerada pelo ML'
              : `${count(breakdown.returned_orders)} venda(s)${breakdown.returned_pct != null ? ` · ${formatPercent(breakdown.returned_pct, { decimals: 1 })} do bruto` : ''}`}
          </span>
        </article>
        <article className="mv-tile">
          <span className="mv-tile__label">Vendas Líquidas</span>
          <strong className="mv-tile__value mv-pos">
            {omitted && breakdown.net_valid == null
              ? 'Não informado'
              : formatMoney(breakdown.net_valid, currency, '—')}
          </strong>
          <span className="mv-tile__foot">
            {omitted && breakdown.net_valid == null
              ? 'Informe canceladas/devolvidas em "Ajustar mês"'
              : `${count(breakdown.orders_valid)} válidas${breakdown.net_pct != null ? ` · ${formatPercent(breakdown.net_pct, { decimals: 1 })} do bruto` : ''}${breakdown.price_per_unit ? ` · ${formatMoney(breakdown.price_per_unit, currency, '—')}/un` : ''}`}
          </span>
        </article>
      </div>
      {breakdown.adjustment_note && (
        <p className="mt-1.5 text-xs text-muted">Observação do ajuste: {breakdown.adjustment_note}</p>
      )}
      {editing && breakdown.month && (
        <MonthlyAdjustmentForm key={breakdown.month} breakdown={breakdown} onClose={() => setEditing(false)} />
      )}
    </section>
  )
}

export function MlMonthlyReconciliationTable({
  rows,
  currency = 'BRL',
}: {
  rows: MlBreakdownData[] | undefined
  currency?: string
}) {
  const [editingMonth, setEditingMonth] = useState<string | null>(null)
  if (!rows || rows.length === 0) return null
  const validRows = rows.filter((r) => r.source !== 'unavailable')
  if (validRows.length === 0) return null
  const editingRow = editingMonth ? validRows.find((r) => r.month === editingMonth) ?? null : null

  return (
    <section className="mv-card" aria-label="Conciliação mensal Mercado Livre">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="m-0">Conciliação mensal — Bruto ML, Cancelamentos, Devoluções e Líquido</h3>
        <span className="text-xs text-muted">{validRows.length} mês(es) na base</span>
      </div>
      <div className="table-wrap">
        <table className="mv-table">
          <thead>
            <tr>
              <th>Mês</th>
              <th>Origem</th>
              <th className="num">Pedidos</th>
              <th className="num">Bruto ML</th>
              <th className="num">Canceladas</th>
              <th className="num">Devolvidas</th>
              <th className="num">Vendas Líquidas</th>
              <th className="num">% Líq.</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {validRows.map((row) => {
              const omitted = Boolean(row.omitted_cancels_returns)
              return (
                <tr key={row.month ?? row.label}>
                  <td>
                    <strong>{row.label ?? row.month ?? '—'}</strong>
                    {row.adjusted && <small>Ajustado manualmente</small>}
                    {omitted && (
                      <div className="mt-0.5">
                        <StatusPill tone="warning">Não informado</StatusPill>
                      </div>
                    )}
                  </td>
                  <td>{SOURCE_LABELS[row.source ?? ''] ?? row.source ?? '—'}</td>
                  <td className="num">
                    {count(row.orders_valid)}
                    <small>de {count(row.orders_all)}</small>
                  </td>
                  <td className="num">{formatMoney(row.gross_ml, currency, '—')}</td>
                  <td className="num mv-neg">
                    {omitted && row.cancelled_amount == null ? 'Não informado' : formatMoney(row.cancelled_amount, currency, '—')}
                    <small>
                      {omitted && row.cancelled_amount == null
                        ? 'Omitido ML'
                        : `${count(row.cancelled_orders)} ped.${row.cancelled_pct != null ? ` (${formatPercent(row.cancelled_pct, { decimals: 1 })})` : ''}`}
                    </small>
                  </td>
                  <td className="num mv-neg">
                    {omitted && row.returned_amount == null ? 'Não informado' : formatMoney(row.returned_amount, currency, '—')}
                    <small>
                      {omitted && row.returned_amount == null
                        ? 'Omitido ML'
                        : `${count(row.returned_orders)} ped.${row.returned_pct != null ? ` (${formatPercent(row.returned_pct, { decimals: 1 })})` : ''}`}
                    </small>
                  </td>
                  <td className="num mv-pos">
                    {omitted && row.net_valid == null ? 'Não informado' : formatMoney(row.net_valid, currency, '—')}
                  </td>
                  <td className="num">{formatPercent(row.net_pct ?? null, { decimals: 1, unavailable: '—' })}</td>
                  <td className="num">
                    {row.month && (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => setEditingMonth((cur) => (cur === row.month ? null : row.month!))}
                      >
                        {editingMonth === row.month ? 'Fechar' : row.adjusted ? 'Editar ajuste' : 'Ajustar mês'}
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {editingRow && editingRow.month && (
        <MonthlyAdjustmentForm key={editingRow.month} breakdown={editingRow} onClose={() => setEditingMonth(null)} />
      )}
    </section>
  )
}
