import { decimalSign, formatDecimal, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { fieldList } from '../../lib/labels'
import type { CockpitComparisonRow, CockpitPeriodComparison } from '../../../frontend/contracts/analytics'
import './PeriodComparison.css'

type Props = {
  comparison: CockpitPeriodComparison
  currency: string
}

function showValue(value: string | null, unit: CockpitComparisonRow['unit'], currency: string): string {
  if (value == null) return '—'
  if (unit === 'currency') return formatMoney(value, currency)
  if (unit === 'percent') return formatPercent(value, { decimals: 2 })
  if (unit === 'count') return formatInteger(Number(value))
  return `${value}x`
}

function showDelta(row: CockpitComparisonRow): string {
  if (row.delta == null) return '—'
  const sign = decimalSign(row.delta) === 1 ? '+' : ''
  if (row.delta_unit === 'points') return `${sign}${formatDecimal(row.delta, 2)} p.p.`
  return formatPercent(row.delta, { decimals: 1, signed: true })
}

function reading(row: CockpitComparisonRow): { label: string; tone: string } {
  if (row.delta == null) return { label: 'Sem base comparável', tone: 'neutral' }
  const sign = decimalSign(row.delta)
  if (sign === 0) return { label: 'Estável', tone: 'neutral' }
  if (row.direction === 'cost') {
    return sign === 1
      ? { label: 'Mais caro', tone: 'negative' }
      : { label: 'Mais eficiente', tone: 'positive' }
  }
  if (row.direction === 'volume') {
    return sign === 1 ? { label: 'Mais volume', tone: 'neutral' } : { label: 'Menos volume', tone: 'neutral' }
  }
  return sign === 1 ? { label: 'Crescente', tone: 'positive' } : { label: 'Declinante', tone: 'negative' }
}

export function PeriodComparison({ comparison, currency }: Props) {
  const isWeek = comparison.basis === 'week'
  const title = isWeek ? 'Comparativo semana a semana' : 'Comparativo mês contra mês'
  const periodLabel = comparison.current && comparison.previous
    ? `${comparison.previous.label} → ${comparison.current.label}`
    : 'Períodos indisponíveis'

  return (
    <section className="wow-panel" aria-label={title}>
      <div className="wow-panel__head">
        <div>
          <h3>{title}</h3>
          <p>
            {periodLabel} · moeda {comparison.currency_code ?? 'não declarada'} · variação em porcentagem para valores e em pontos percentuais para razões
          </p>
        </div>
        <span className="wow-panel__status">{comparison.status === 'unavailable' ? '—' : `${comparison.rows.length} indicadores`}</span>
      </div>

      {comparison.rows.length === 0 ? (
        <p className="wow-panel__empty">{comparison.note}</p>
      ) : (
        <div className="wow-table-wrap">
          <table className="wow-table">
            <thead>
              <tr>
                <th>Indicador</th>
                <th>{comparison.previous?.label ?? 'Anterior'}</th>
                <th>{comparison.current?.label ?? 'Atual'}</th>
                <th>Variação</th>
                <th>Leitura</th>
              </tr>
            </thead>
            <tbody>
              {comparison.rows.map((row) => {
                const note = reading(row)
                return (
                  <tr key={row.metric_id} className={row.status === 'unavailable' ? 'wow-row--unavailable' : ''}>
                    <th scope="row">{row.label}</th>
                    <td>{showValue(row.previous, row.unit, currency)}</td>
                    <td>{showValue(row.current, row.unit, currency)}</td>
                    <td className={`wow-delta wow-delta--${note.tone}`}>{showDelta(row)}</td>
                    <td><span className={`wow-reading wow-reading--${note.tone}`}>{note.label}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="wow-panel__note">{comparison.note}</p>
      {comparison.unavailable_components.length > 0 && (
        <p className="wow-panel__missing">Sem comparação para: {fieldList(comparison.unavailable_components)}. Nada disso foi preenchido com zero.</p>
      )}
    </section>
  )
}
