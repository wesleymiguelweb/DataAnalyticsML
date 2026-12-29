import { formatMoney, formatPercent } from '../../lib/format'
import { negative, type Step } from './costModel'

/** Da venda ao lucro, linha a linha; a barra mostra o peso de cada etapa. */
export function Ladder({ steps, covered }: { steps: Step[]; covered: boolean }) {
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
