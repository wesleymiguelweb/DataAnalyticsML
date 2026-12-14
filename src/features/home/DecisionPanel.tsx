import { formatMoney, formatPercent } from '../../lib/format'
import { Skeleton, StatusPill } from '../../design-system/primitives'
import type {
  AdminDecision,
  AdminDecisionStatus,
  AdminOverviewPayload,
  AdminReadinessItem,
} from '../../../frontend/contracts/analytics'
import './DecisionPanel.css'

type Props = {
  data?: AdminOverviewPayload
  loading?: boolean
  companyProfit?: string | null
  onDecisionStatus: (decision: AdminDecision, status: AdminDecisionStatus) => void
  decisionPendingId?: string | null
  onNavigate: (view: string) => void
}

const SEVERITY_TONE: Record<AdminDecision['severity'], 'negative' | 'warning' | 'info' | 'neutral'> = {
  critical: 'negative',
  high: 'warning',
  medium: 'info',
  info: 'neutral',
}

const CONFIDENCE_LABEL: Record<AdminDecision['confidence'], string> = {
  verified: 'Verificado',
  estimated: 'Estimado',
  unavailable: 'Indisponível',
}

function periodLabel(data: AdminOverviewPayload): string {
  if (data.period.from && data.period.to) return `${data.period.from} a ${data.period.to}`
  return 'Período não declarado'
}

function readinessLabel(item: AdminReadinessItem): string {
  if (item.status === 'complete_actual') return 'Completo'
  if (item.status === 'partial_actual') return 'Parcial'
  return 'Indisponível'
}

function resolvedLabel(decision: AdminDecision): string {
  const state = decision.status === 'done' ? 'Concluída' : 'Ignorada'
  if (!decision.status_updated_at) return state
  const when = new Date(decision.status_updated_at)
  if (Number.isNaN(when.getTime())) return state
  return `${state} em ${when.toLocaleDateString('pt-BR')}`
}

export function DecisionPanel({ data, loading, companyProfit, onDecisionStatus, decisionPendingId, onNavigate }: Props) {
  if (loading && !data) {
    return (
      <section className="decision-panel" aria-label="Carregando mesa de decisão">
        <Skeleton lines={4} />
      </section>
    )
  }

  if (!data) {
    return (
      <section className="decision-panel decision-panel--empty" aria-label="Mesa de decisão">
        <div>
          <span className="section-kicker">MESA DE DECISÃO</span>
          <h2>Leitura do administrador indisponível</h2>
          <p>O servidor não devolveu a mesa de decisão. Nenhum valor foi estimado.</p>
        </div>
        <button className="decision-link" onClick={() => onNavigate('import')}>Importar dados →</button>
      </section>
    )
  }

  const currency = data.currency_code ?? 'BRL'
  const money = (value: string | null | undefined) => formatMoney(value ?? null, currency)
  const coverage = data.cost_coverage
  const coverageNumber = coverage.coverage_percent == null ? null : Number(coverage.coverage_percent)
  const coverageWidth = coverageNumber == null ? 0 : Math.max(0, Math.min(100, coverageNumber))
  const incompleteReadiness = data.data_readiness.filter((item) => item.status !== 'complete_actual')
  const openDecisions = data.decisions.filter((decision) => decision.status === 'open')
  const resolvedDecisions = data.decisions.filter((decision) => decision.status !== 'open')
  const visibleDecisions = openDecisions.slice(0, 4)

  return (
    <section className="decision-panel" aria-label="Mesa de decisão do administrador">
      <header className="decision-panel__head">
        <div>
          <span className="section-kicker">MESA DE DECISÃO</span>
          <h2>{data.headline.title}</h2>
          <p>{data.headline.detail}</p>
          <div className="decision-panel__meta">
            <span>{periodLabel(data)}</span>
            <span>{currency}</span>
            <span>{data.decision_count.open_total} decisão(ões) aberta(s)</span>
            {data.decision_count.done + data.decision_count.ignored > 0 && (
              <span>
                {data.decision_count.done} concluída(s) · {data.decision_count.ignored} ignorada(s)
              </span>
            )}
            {data.media.acos_percent != null && (
              <span>
                ACOS {formatPercent(data.media.acos_percent)} · equilíbrio{' '}
                {formatPercent(data.media.break_even_acos_percent)}
              </span>
            )}
          </div>
        </div>
        <div className="decision-panel__result">
          <span>Resultado depois da mídia</span>
          <strong className={data.bottom_line.result_after_ads == null ? 'is-unavailable' : ''}>
            {money(data.bottom_line.result_after_ads)}
          </strong>
          <small>Antes de imposto da empresa e custo fixo</small>
          <span className="decision-panel__company">
            Empresa: {companyProfit == null ? 'indisponível' : money(companyProfit)}
          </span>
        </div>
      </header>

      {visibleDecisions.length === 0 ? (
        <div className="decision-empty">
          <strong>
            {resolvedDecisions.length > 0 ? 'Pendências desta rodada tratadas' : 'Nenhuma pendência aberta'}
          </strong>
          <span>
            {resolvedDecisions.length > 0
              ? 'As decisões concluídas ou ignoradas continuam registradas abaixo, com data, para a próxima rodada.'
              : 'Custos, mídia e premissas essenciais estão declarados. Confira período e cobertura antes de decidir.'}
          </span>
        </div>
      ) : (
        <div className="decision-grid">
          {visibleDecisions.map((decision) => (
            <article key={decision.id} className={`decision-card decision-card--${decision.severity}`}>
              <div className="decision-card__top">
                <StatusPill tone={SEVERITY_TONE[decision.severity]}>{decision.severity_label}</StatusPill>
                <span className="decision-card__confidence">{CONFIDENCE_LABEL[decision.confidence]}</span>
              </div>
              <h3>{decision.title}</h3>
              <p>{decision.evidence}</p>
              {decision.impact_amount != null && (
                <div className="decision-card__impact">
                  <span>Impacto declarado</span>
                  <strong>{money(decision.impact_amount)}</strong>
                  <small>{decision.impact_basis}</small>
                </div>
              )}
              <div className="decision-card__actions">
                <button className="decision-link" onClick={() => onNavigate(decision.action.view)}>
                  {decision.action.label} <span aria-hidden="true">→</span>
                </button>
                <div className="decision-card__status">
                  <button
                    className="decision-status-button"
                    disabled={decisionPendingId === decision.id}
                    onClick={() => onDecisionStatus(decision, 'done')}
                    title="Registrar que esta pendência foi resolvida"
                  >
                    Concluir
                  </button>
                  <button
                    className="decision-status-button"
                    disabled={decisionPendingId === decision.id}
                    onClick={() => onDecisionStatus(decision, 'ignored')}
                    title="Registrar que esta pendência não será tratada agora"
                  >
                    Ignorar
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {resolvedDecisions.length > 0 && (
        <details className="decision-resolved">
          <summary>{resolvedDecisions.length} decisão(ões) concluída(s) ou ignorada(s) neste período</summary>
          <ul>
            {resolvedDecisions.map((decision) => (
              <li key={decision.id}>
                <div>
                  <strong>{decision.title}</strong>
                  <span>{resolvedLabel(decision)}{decision.status_note ? ` · ${decision.status_note}` : ''}</span>
                </div>
                <button
                  className="decision-link"
                  disabled={decisionPendingId === decision.id}
                  onClick={() => onDecisionStatus(decision, 'open')}
                >
                  Reabrir
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="decision-secondary">
        <article className="decision-panel__coverage">
          <div className="decision-panel__subhead">
            <div>
              <span className="section-kicker">CMV</span>
              <h3>Cobertura do custo por SKU</h3>
            </div>
            <StatusPill tone={coverage.status === 'complete_actual' ? 'positive' : coverage.status === 'partial_actual' ? 'warning' : 'neutral'}>
              {coverage.status === 'complete_actual' ? 'Completo' : coverage.status === 'partial_actual' ? 'Parcial' : 'Indisponível'}
            </StatusPill>
          </div>
          <div className="decision-panel__coverage-value">
            <strong>{formatPercent(coverage.coverage_percent, { decimals: 1 })}</strong>
            <span>da receita com custo conhecido</span>
          </div>
          <div className="decision-progress" aria-label="Cobertura de CMV">
            <span style={{ width: `${coverageWidth}%` }} />
          </div>
          <div className="decision-panel__coverage-line">
            <span>{money(coverage.revenue_with_known_cost)} com custo</span>
            <span>{money(coverage.revenue_without_known_cost)} sem custo</span>
          </div>
          {coverage.gaps.length > 0 && (
            <ul className="decision-gaps">
              {coverage.gaps.slice(0, 3).map((gap) => (
                <li key={gap.sku ?? gap.label}>
                  <span>{gap.label}</span>
                  <strong>{money(gap.net_revenue)}</strong>
                </li>
              ))}
            </ul>
          )}
          <p className="decision-panel__note">{coverage.note}</p>
          <button className="decision-link" onClick={() => onNavigate(coverage.action.view)}>
            {coverage.action.label} <span aria-hidden="true">→</span>
          </button>
        </article>

        <article className="decision-panel__readiness">
          <div className="decision-panel__subhead">
            <div>
              <span className="section-kicker">CONFIANÇA DO NÚMERO</span>
              <h3>O que falta para decidir</h3>
            </div>
            <span className="decision-panel__count">{incompleteReadiness.length} lacuna(s)</span>
          </div>
          {incompleteReadiness.length === 0 ? (
            <p className="decision-panel__note">Vendas, custos, mídia e premissas estão declarados. Ainda assim, confira a cobertura do período.</p>
          ) : (
            <ul className="decision-readiness">
              {incompleteReadiness.slice(0, 5).map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.label}</strong>
                    <span>{item.detail}</span>
                  </div>
                  <div className="decision-readiness__right">
                    <StatusPill tone={item.status === 'partial_actual' ? 'warning' : 'neutral'}>
                      {readinessLabel(item)}
                    </StatusPill>
                    {item.action && (
                      <button className="decision-link" onClick={() => onNavigate(item.action!.view)}>
                        {item.action.label}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button className="decision-link" onClick={() => onNavigate('cashflow')}>
            Abrir fluxo de caixa <span aria-hidden="true">→</span>
          </button>
        </article>
      </div>
    </section>
  )
}
