import { formatMoney, formatPercent } from '../../lib/format'
import { MASK, type CascadeRow } from './cascade'

const money = (value: string | null) => (value === MASK ? MASK : formatMoney(value))
const share = (value: string | null) => (value === MASK ? MASK : value === null ? '' : formatPercent(value, { decimals: 1 }))

/**
 * A cascata em tabela: rótulo, valor e % das vendas brutas. Valor que não existe aparece como "—" com o motivo, nunca
 * como zero. A tabela é a leitura acessível; as cores só reforçam o que o sinal e o rótulo já dizem.
 */
export function ResultCascade({ rows, caption }: { rows: CascadeRow[]; caption: string }) {
  return (
    <table className="lp-cascade">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr><th scope="col">Etapa</th><th scope="col">Valor</th><th scope="col">% das vendas brutas</th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          row.kind === 'heading'
            ? <tr key={row.id} className="lp-cascade-heading"><th colSpan={3} scope="colgroup">{row.label}</th></tr>
            : (
              <tr key={row.id} className={`lp-cascade-row is-${row.kind}`}>
                <th scope="row">
                  {row.label}
                  {row.note && <small>{row.note}</small>}
                </th>
                <td>{money(row.value)}</td>
                <td>{share(row.pct)}</td>
              </tr>
            )
        ))}
      </tbody>
    </table>
  )
}
