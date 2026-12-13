import { formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { DataStateBadge, Skeleton } from '../../design-system/primitives'
import type {
  FinancialOverviewCard,
  FinancialOverviewPayload,
} from '../../../frontend/contracts/analytics'

const CARD =
  'flex min-w-0 flex-col gap-1.5 rounded-lg border border-line border-t-[3px] border-t-line-strong bg-surface px-3.5 py-3.5'
const STATUS_BORDER: Record<string, string> = {
  complete_actual: 'border-t-positive',
  partial_actual: 'border-t-warning',
  unavailable: 'border-t-line-strong bg-surface-subtle',
}
const GRID = 'grid grid-cols-2 gap-2.5 min-[761px]:grid-cols-3 min-[1181px]:grid-cols-5'

type Props = {
  data?: FinancialOverviewPayload
  loading?: boolean
  onNavigate: (view: string) => void
}

function showValue(card: FinancialOverviewCard, currency: string): string {
  const value = card.value
  if (value == null) return 'Indisponível'
  if (card.unit === 'currency') return formatMoney(value, currency)
  if (card.unit === 'percent') return formatPercent(value, { decimals: 2 })
  if (card.unit === 'count') return formatInteger(Number(value))
  return value
}

function showStep(value: string | number | null, unit: string, currency: string): string {
  if (value == null) return 'Indisponível'
  if (unit === 'currency') return formatMoney(String(value), currency)
  if (unit === 'count') return formatInteger(Number(value))
  return String(value)
}

export function FinancialHighlights({ data, loading, onNavigate }: Props) {
  if (loading && !data) {
    return (
      <section className={GRID} aria-label="Carregando leitura financeira">
        {[0, 1, 2, 3, 4].map((key) => (
          <article className={CARD} key={key}><Skeleton lines={3} /></article>
        ))}
      </section>
    )
  }

  if (!data) {
    return (
      <section className={GRID} aria-label="Leitura financeira">
        <article className={`${CARD} bg-surface-subtle`}>
          <h3 className="m-0 text-xs font-bold leading-normal text-text">Leitura financeira indisponível</h3>
          <p className="m-0 text-xs leading-normal text-muted">O servidor não devolveu os blocos financeiros. Nenhum valor foi estimado.</p>
        </article>
      </section>
    )
  }

  const currency = data.currency_code ?? 'BRL'

  return (
    <section className={GRID} aria-label="Leitura financeira">
      {data.cards.map((card) => (
        <article key={card.id} className={`${CARD} ${STATUS_BORDER[card.status] ?? ''}`}>
          <div className="flex items-start justify-between gap-1.5">
            <h3 className="m-0 text-xs font-bold leading-normal text-text">{card.label}</h3>
            <DataStateBadge state={card.status} />
          </div>
          <div className={card.value == null ? 'text-base font-semibold text-faint' : 'text-xl font-bold tracking-tight text-ink'}>
            {showValue(card, currency)}
          </div>

          {card.id === 'conversion_funnel' && card.steps && (
            <ol className="m-0 grid list-none gap-1 p-0">
              {card.steps.map((step) => (
                <li key={step.id} className="flex items-center justify-between gap-1.5 rounded-sm bg-surface-subtle px-1.5 py-1">
                  <span className="text-xs text-faint">{step.label}</span>
                  <b className="text-xs font-bold whitespace-nowrap text-text">{showStep(step.value, step.unit, currency)}</b>
                </li>
              ))}
            </ol>
          )}

          {card.id === 'cost_revenue_ratio' && card.components && (
            <div className="flex flex-col gap-1">
              <span className="text-xs font-bold text-muted">
                Custo {card.cost_total ? formatMoney(card.cost_total, currency) : 'Indisponível'}
                {' sobre '}
                {card.revenue_base ? formatMoney(card.revenue_base, currency) : 'receita indisponível'}
              </span>
              <div className="flex flex-wrap gap-1">
                {card.components.map((component) => (
                  <span key={component.id} title={component.label} className="rounded-sm bg-surface-subtle px-1.5 py-0.5 text-xs text-muted">
                    {component.label}: {component.value ? formatMoney(component.value, currency) : 'Indisponível'}
                  </span>
                ))}
              </div>
            </div>
          )}

          <p className="m-0 text-xs leading-normal text-muted">{card.formula}</p>
          <p className="m-0 flex-1 text-xs leading-normal text-faint">{card.note}</p>
          {card.missing.length > 0 && (
            <p className="m-0 text-xs leading-normal text-warning">Falta: {card.missing.join(', ')}</p>
          )}
          {card.id === 'ads_participation' && card.missing.includes('total_profile_sales') && (
            <button type="button" className="cursor-pointer self-start border-0 bg-transparent p-0 text-xs font-bold text-brand-ink hover:underline" onClick={() => onNavigate('planning')}>
              Declarar faturamento total <span aria-hidden="true">→</span>
            </button>
          )}
          <p className="m-0 border-t border-line pt-1.5 text-xs leading-normal text-faint">Origem: {card.source}</p>
        </article>
      ))}
    </section>
  )
}
