import { formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { DataStateBadge, Skeleton } from '../../design-system/primitives'
import type {
  FinancialOverviewCard,
  FinancialOverviewPayload,
} from '../../../frontend/contracts/analytics'
import './FinancialHighlights.css'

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
      <section className="fin-grid" aria-label="Carregando leitura financeira">
        {[0, 1, 2, 3, 4].map((key) => (
          <article className="fin-card" key={key}><Skeleton lines={3} /></article>
        ))}
      </section>
    )
  }

  if (!data) {
    return (
      <section className="fin-grid" aria-label="Leitura financeira">
        <article className="fin-card fin-card--unavailable">
          <h3>Leitura financeira indisponível</h3>
          <p>O servidor não devolveu os blocos financeiros. Nenhum valor foi estimado.</p>
        </article>
      </section>
    )
  }

  const currency = data.currency_code ?? 'BRL'

  return (
    <section className="fin-grid" aria-label="Leitura financeira">
      {data.cards.map((card) => (
        <article key={card.id} className={`fin-card fin-card--${card.status}`}>
          <div className="fin-card__head">
            <h3>{card.label}</h3>
            <DataStateBadge state={card.status} />
          </div>
          <div className={`fin-card__value ${card.value == null ? 'is-unavailable' : ''}`}>
            {showValue(card, currency)}
          </div>

          {card.id === 'conversion_funnel' && card.steps && (
            <ol className="fin-steps">
              {card.steps.map((step) => (
                <li key={step.id}>
                  <span>{step.label}</span>
                  <b>{showStep(step.value, step.unit, currency)}</b>
                </li>
              ))}
            </ol>
          )}

          {card.id === 'cost_revenue_ratio' && card.components && (
            <div className="fin-components">
              <span className="fin-components__caption">
                Custo {card.cost_total ? formatMoney(card.cost_total, currency) : 'Indisponível'}
                {' sobre '}
                {card.revenue_base ? formatMoney(card.revenue_base, currency) : 'receita indisponível'}
              </span>
              <div className="fin-components__list">
                {card.components.map((component) => (
                  <span key={component.id} title={component.label}>
                    {component.label}: {component.value ? formatMoney(component.value, currency) : 'Indisponível'}
                  </span>
                ))}
              </div>
            </div>
          )}

          <p className="fin-card__formula">{card.formula}</p>
          <p className="fin-card__note">{card.note}</p>
          {card.missing.length > 0 && (
            <p className="fin-card__missing">Falta: {card.missing.join(', ')}</p>
          )}
          {card.id === 'ads_participation' && card.missing.includes('total_profile_sales') && (
            <button className="fin-card__action" onClick={() => onNavigate('planning')}>
              Declarar faturamento total <span aria-hidden="true">→</span>
            </button>
          )}
          <p className="fin-card__source">Origem: {card.source}</p>
        </article>
      ))}
    </section>
  )
}
