import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Callout, Skeleton, StatusPill } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatDate, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { parseMoneyInput } from './budgetStatus'
import { goalBudgetKey, goalBudgetUrl, type GoalBudget } from './goalBudgetModel'

const unsigned = (value: string) => value.replace('-', '')
const isZero = (value: string | null) => value === null || Number(value) === 0

/** Meta do mês → verba sugerida → verba definida por marca. Tudo vem calculado do servidor. */
export function GoalBudgetPanel({ month, editGoal = false, onNavigate }: { month: string; editGoal?: boolean; onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: goalBudgetKey(month), enabled: Boolean(month), queryFn: () => api<GoalBudget>(goalBudgetUrl(month)) })
  const data = query.data
  return (
    <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4" aria-labelledby="goal-budget">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="goal-budget" className="m-0 text-base font-bold text-ink">Da meta à verba de Ads</h3>
          <p className="m-0 text-sm text-muted">A sugestão recalcula quando mudam a meta, as vendas, a margem mínima ou o ACOS máximo. Só sobe até o gasto por dia que cada campanha já sustentou.</p>
        </div>
        {data?.base && <StatusPill tone={data.base.kind === 'previsao' ? 'info' : 'warning'} title={data.base.note}>{data.base.kind === 'previsao' ? 'Previsão testada' : 'Cenário, não previsão'}</StatusPill>}
      </div>
      {editGoal && data && <GoalForm key={`${month}-${data.goal}`} month={month} goal={data.goal} />}
      {query.isLoading ? <Skeleton lines={4} />
        : query.isError ? <Callout tone="negative" title="Não foi possível calcular a verba">{query.error.message}</Callout>
          : !data?.base || !data.totals ? <p className="m-0 text-sm text-muted">{data?.reason}</p>
            : <Result data={data} />}
      {onNavigate && data?.base && <p className="m-0 text-sm"><button type="button" className="link-button" onClick={() => onNavigate('ads-brand')}>Definir em Verba por marca › Verba e regras</button></p>}
    </section>
  )
}

function GoalForm({ month, goal }: { month: string; goal: string | null }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(goal?.replace('.', ',') ?? '')
  const [error, setError] = useState('')
  const save = useMutation({
    mutationFn: (target: string | null) => api('/api/v1/management/revenue-goal', { method: 'PUT', body: JSON.stringify({ month, target }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: goalBudgetKey(month) }, { cancelRefetch: false }),
    onError: (err: Error) => setError(err.message),
  })
  return (
    <form className="pj-form" onSubmit={(event) => {
      event.preventDefault()
      setError('')
      const target = parseMoneyInput(draft)
      if (target === 'invalid') setError('Valor inválido. Use, por exemplo, 250.000,00.')
      else save.mutate(target)
    }}>
      <label className="ab-month">
        Meta de faturamento do mês (R$)
        <input inputMode="decimal" placeholder="Ex.: 250.000,00" value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <button type="submit" className="primary-button" disabled={save.isPending || draft === (goal?.replace('.', ',') ?? '')}>Salvar meta</button>
      {error && <p className="pj-error" role="alert">{error}</p>}
    </form>
  )
}

function Result({ data }: { data: GoalBudget }) {
  const t = data.totals!
  const base = data.base!
  const facts = [
    { label: 'Fechamento sem mudar nada', value: formatMoney(base.amount), foot: base.note },
    { label: 'Falta para a meta', value: formatMoney(data.gap, 'BRL', '—'), foot: data.goal ? `meta de ${formatMoney(data.goal)}` : 'sem meta digitada' },
    { label: 'Verba no ritmo atual', value: formatMoney(t.pace), foot: 'gasto do mês mais os dias que faltam' },
    { label: 'Verba sugerida', value: formatMoney(t.suggested, 'BRL', '—'), foot: t.suggested ? `${formatPercent(t.suggested_goal_pct, { decimals: 2 })} da meta · +${formatMoney(t.increase)} e −${formatMoney(t.cut)}` : 'depende da meta' },
    { label: 'Verba definida', value: formatMoney(t.allocated, 'BRL', '—'), foot: t.allocated ? `${t.allocated_brands} de ${t.brands} marcas` : 'nenhuma marca com verba' },
  ]
  return (
    <>
      <p className="m-0 text-sm font-semibold text-ink">{data.headline}</p>
      <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        {facts.map((f) => (
          <div key={f.label} className="flex flex-col">
            <dt className="text-xs text-muted">{f.label}</dt>
            <dd className="m-0 text-xl font-bold text-ink tabular-nums">{f.value}</dd>
            <dd className="m-0 text-xs text-muted">{f.foot}</dd>
          </div>
        ))}
      </dl>
      {!isZero(data.uncovered) && t.wanted && (
        <p className="m-0 text-sm text-muted">
          Se o ROAS da conta ficasse em {formatMultiple(data.account_roas ?? null)}, a meta pediria {formatMoney(t.wanted)} em Ads. Nenhuma campanha provou que absorve esse gasto: o que passa da sugestão é aposta. Os outros caminhos são conversão, preço, estoque e venda orgânica.
        </p>
      )}
      <div className="table-wrap">
        <table className="mv-table ab-table" aria-label="Verba sugerida e definida por marca">
          <thead><tr><th>Marca</th><th className="num">No ritmo atual</th><th className="num">Sugerida</th><th className="num">Definida</th><th className="num">Definida − sugerida</th></tr></thead>
          <tbody>
            {data.brands!.map((b) => (
              <tr key={b.brand}>
                <td><strong>{b.brand}</strong></td>
                <td className="num">{formatMoney(b.pace)}<small>já gasto {formatMoney(b.spent)}</small></td>
                <td className="num">{formatMoney(b.suggested, 'BRL', '—')}{b.suggested_goal_pct && <small>{formatPercent(b.suggested_goal_pct, { decimals: 2 })} da meta</small>}</td>
                <td className="num">
                  {formatMoney(b.allocated, 'BRL', '—')}
                  <small>{b.mode === null ? 'informe a marca' : b.mode === 'goal_pct' ? b.allocated_reason ?? `${formatPercent(b.pct, { decimals: 2 })} da meta, acompanha` : b.allocated ? 'fixa' : 'sem verba'}</small>
                </td>
                <td className="num">
                  {b.difference === null ? '—' : b.alert
                    ? <StatusPill tone="warning">{formatMoney(unsigned(b.difference))} {b.alert}</StatusPill>
                    : 'em linha'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary className="cursor-pointer text-sm font-semibold text-ink">Por campanha: de onde vem a sugestão</summary>
        <p className="mb-2 mt-2 text-sm text-muted">Quem pode mudar é decidido no Plano de ajustes; aqui está quanto dinheiro cabe. Dados de Ads até {formatDate(data.data_as_of!)} e de vendas até {formatDate(data.sales_as_of!)}.</p>
        <div className="table-wrap">
          <table className="mv-table ab-table" aria-label="Verba sugerida por campanha">
            <thead><tr><th>Campanha</th><th className="num">Hoje por dia</th><th className="num">Sugerido por dia</th><th className="num">ROAS · exigido</th><th>Motivo</th></tr></thead>
            <tbody>
              {data.campaigns!.map((c) => (
                <tr key={c.campaign}>
                  <td><strong>{c.campaign}</strong></td>
                  <td className="num">{formatMoney(c.now_day)}</td>
                  <td className="num">{c.suggested_day === c.now_day ? 'igual' : <strong>{formatMoney(c.suggested_day, 'BRL', '—')}</strong>}</td>
                  <td className="num">{formatMultiple(c.roas)}<small>exigido {formatMultiple(c.required_roas)}</small></td>
                  <td className="gb-note">{c.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}
