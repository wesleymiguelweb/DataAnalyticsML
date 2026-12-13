import { decimalSign, formatDecimal, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { fieldList } from '../../lib/labels'
import type { CockpitComparisonRow, CockpitPeriodComparison } from '../../../frontend/contracts/analytics'

const READING_CLASSES: Record<string, string> = {
  positive: 'bg-positive-soft text-positive',
  negative: 'bg-negative-soft text-negative',
  neutral: 'bg-surface-subtle text-muted',
}
const DELTA_CLASSES: Record<string, string> = {
  positive: 'text-positive',
  negative: 'text-negative',
  neutral: 'text-faint',
}
const TH =
  'border-b border-line px-2.5 py-2 text-left text-xs font-bold tracking-wide text-faint uppercase'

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
    <section className="rounded-lg border border-line bg-surface px-4 py-3.5 shadow-sm print:break-inside-avoid" aria-label={title}>
      <div className="mb-2.5 flex items-start justify-between gap-3">
        <div>
          <h3 className="m-0 mb-0.5 text-sm font-bold text-text">{title}</h3>
          <p className="m-0 text-xs leading-normal text-faint">
            {periodLabel} · moeda {comparison.currency_code ?? 'não declarada'} · variação em porcentagem para valores e em pontos percentuais para razões
          </p>
        </div>
        <span className="rounded-full bg-surface-subtle px-2 py-1 text-xs font-bold whitespace-nowrap text-muted">{comparison.status === 'unavailable' ? '—' : `${comparison.rows.length} indicadores`}</span>
      </div>

      {comparison.rows.length === 0 ? (
        <p className="m-0 rounded-md bg-surface-subtle p-3.5 text-xs text-muted">{comparison.note}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse print:min-w-0">
            <thead>
              <tr>
                <th className={TH}>Indicador</th>
                <th className={TH}>{comparison.previous?.label ?? 'Anterior'}</th>
                <th className={TH}>{comparison.current?.label ?? 'Atual'}</th>
                <th className={TH}>Variação</th>
                <th className={TH}>Leitura</th>
              </tr>
            </thead>
            <tbody>
              {comparison.rows.map((row) => {
                const note = reading(row)
                return (
                  <tr key={row.metric_id} className={row.status === 'unavailable' ? 'text-faint' : 'text-text'}>
                    <th scope="row" className="border-b border-line px-2.5 py-2 text-left text-xs font-semibold text-muted">{row.label}</th>
                    <td className="border-b border-line px-2.5 py-2 text-left text-xs whitespace-nowrap">{showValue(row.previous, row.unit, currency)}</td>
                    <td className="border-b border-line px-2.5 py-2 text-left text-xs whitespace-nowrap">{showValue(row.current, row.unit, currency)}</td>
                    <td className={`border-b border-line px-2.5 py-2 text-left text-xs font-bold whitespace-nowrap ${DELTA_CLASSES[note.tone] ?? ''}`}>{showDelta(row)}</td>
                    <td className="border-b border-line px-2.5 py-2 text-left"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ${READING_CLASSES[note.tone] ?? ''}`}>{note.label}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="m-0 mt-2.5 text-xs leading-normal text-faint">{comparison.note}</p>
      {comparison.unavailable_components.length > 0 && (
        <p className="m-0 mt-1.5 text-xs leading-normal text-warning">Sem comparação para: {fieldList(comparison.unavailable_components)}. Nada disso foi preenchido com zero.</p>
      )}
    </section>
  )
}
