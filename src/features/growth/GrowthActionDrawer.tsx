import { useEffect } from 'react'
import { BarChart3, Clock, Pencil, RotateCcw, Trash2, X, XCircle } from 'lucide-react'
import { formatDateTime, formatMoney } from '../../lib/format'
import { Callout, StatusPill } from '../../design-system/primitives'
import {
  EVENT_KIND_LABELS,
  LEVER_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  formatActionMetric,
  outcomeTone,
  type GrowthAction,
  type GrowthStatus,
} from './types'

type Props = {
  action: GrowthAction | null
  onClose: () => void
  onEdit: (action: GrowthAction) => void
  onMeasure: (action: GrowthAction) => void
  onStatusChange: (action: GrowthAction, status: GrowthStatus) => void
  onDelete: (action: GrowthAction) => void
}

export function GrowthActionDrawer({
  action,
  onClose,
  onEdit,
  onMeasure,
  onStatusChange,
  onDelete,
}: Props) {
  useEffect(() => {
    if (!action) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [action, onClose])

  if (!action) return null

  const overBudget =
    action.budget_reserved !== null &&
    action.budget_spent !== null &&
    action.budget_spent > action.budget_reserved

  const metricsRows = [
    {
      key: `primary-${action.metric_key}`,
      isPrimary: true,
      label: action.metric_label,
      unit: action.metric_unit,
      direction: action.direction,
      before: action.before_snapshot?.value ?? null,
      after: action.after_snapshot?.value ?? null,
      target: action.target_value,
      comparison: action.comparison,
    },
    ...(action.secondary_metrics ?? []).map((sm) => ({
      key: sm.id || sm.metric_key,
      isPrimary: false,
      label: sm.metric_label,
      unit: sm.metric_unit,
      direction: sm.direction,
      before: sm.before_snapshot?.value ?? null,
      after: sm.after_snapshot?.value ?? null,
      target: null as number | null,
      comparison: sm.comparison,
    })),
  ]

  const history = [...(action.history ?? [])].reverse()

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-overlay"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="growth-drawer-title"
        className="flex h-full w-full max-w-2xl flex-col bg-surface shadow-lg"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusPill tone={action.status === 'concluida' ? 'positive' : action.status === 'descartada' ? 'neutral' : 'info'}>
                {STATUS_LABELS[action.status]}
              </StatusPill>
              <StatusPill tone={action.priority === 'alta' ? 'negative' : action.priority === 'media' ? 'warning' : 'info'}>
                {PRIORITY_LABELS[action.priority]}
              </StatusPill>
              <span className="text-xs font-semibold text-faint">
                {LEVER_LABELS[action.lever]} · {action.target_id ?? 'CONTA'}
              </span>
            </div>
            <h2 id="growth-drawer-title" className="m-0 mt-1.5 text-lg font-bold text-ink">
              {action.title}
            </h2>
            <p className="m-0 mt-0.5 text-xs text-muted">
              Responsável: {action.owner}
              {action.due_date ? ` · Prazo: ${action.due_date}` : ''}
              {` · Atualizada em ${formatDateTime(action.updated_at)}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhe"
            className="rounded-md p-1.5 text-muted hover:bg-surface-subtle hover:text-ink"
          >
            <X size={18} />
          </button>
        </header>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="primary-button !px-3 !py-1.5 !text-xs" onClick={() => onMeasure(action)}>
              <BarChart3 size={13} /> Medir impacto
            </button>
            <button type="button" className="secondary-button !px-3 !py-1.5 !text-xs" onClick={() => onEdit(action)}>
              <Pencil size={13} /> Editar ação
            </button>
            {action.status === 'descartada' ? (
              <button
                type="button"
                className="secondary-button !px-3 !py-1.5 !text-xs"
                onClick={() => onStatusChange(action, 'ideia')}
              >
                <RotateCcw size={13} /> Reativar
              </button>
            ) : (
              <button
                type="button"
                className="secondary-button !px-3 !py-1.5 !text-xs"
                onClick={() => onStatusChange(action, 'descartada')}
              >
                <XCircle size={13} /> Descartar
              </button>
            )}
            <button
              type="button"
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-line px-2.5 py-1.5 text-xs font-semibold text-negative hover:bg-negative-soft"
              onClick={() => onDelete(action)}
            >
              <Trash2 size={13} /> Excluir
            </button>
          </div>

          {/* Hypothesis */}
          <section className="rounded-lg border border-line bg-canvas p-3.5">
            <h3 className="m-0 text-xs font-bold tracking-wide text-faint uppercase">Hipótese</h3>
            <p className="m-0 mt-1 text-sm text-ink">{action.hypothesis}</p>
            {action.notes && (
              <p className="m-0 mt-2 border-t border-line pt-2 text-xs text-muted">
                <strong className="text-text">Observações:</strong> {action.notes}
              </p>
            )}
          </section>

          {/* Budget vs Spent */}
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            <div className="rounded-lg border border-line bg-canvas p-3">
              <span className="block text-xs font-semibold text-muted">Orçamento alocado</span>
              <strong className="mt-0.5 block text-base font-bold tabular-nums text-info">
                {action.budget_reserved != null ? formatMoney(String(action.budget_reserved), 'BRL') : 'Não definido'}
              </strong>
            </div>
            <div className="rounded-lg border border-line bg-canvas p-3">
              <span className="block text-xs font-semibold text-muted">Gasto realizado</span>
              <strong className={`mt-0.5 block text-base font-bold tabular-nums ${overBudget ? 'text-negative' : 'text-ink'}`}>
                {action.budget_spent != null ? formatMoney(String(action.budget_spent), 'BRL') : 'Não informado'}
              </strong>
            </div>
            <div className="rounded-lg border border-line bg-canvas p-3">
              <span className="block text-xs font-semibold text-muted">Saldo da ação</span>
              <strong className={`mt-0.5 block text-base font-bold tabular-nums ${overBudget ? 'text-negative' : 'text-positive'}`}>
                {action.budget_reserved != null
                  ? formatMoney(String(action.budget_reserved - (action.budget_spent ?? 0)), 'BRL')
                  : '—'}
              </strong>
            </div>
          </div>

          {overBudget && (
            <Callout tone="warning" title="Gasto realizado acima do orçamento alocado">
              <p className="m-0 text-xs">
                Esta ação ultrapassou o orçamento planejado em{' '}
                {formatMoney(String((action.budget_spent ?? 0) - (action.budget_reserved ?? 0)), 'BRL')}.
              </p>
            </Callout>
          )}

          {/* Before x After Metrics Table (Primary + Supporting) */}
          <section>
            <h3 className="m-0 mb-2 text-xs font-bold tracking-wide text-faint uppercase">
              Métricas de impacto (Antes × Depois)
            </h3>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-surface-subtle text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Métrica</th>
                    <th className="px-2 py-2 text-right font-semibold">Antes</th>
                    <th className="px-2 py-2 text-right font-semibold">Meta</th>
                    <th className="px-2 py-2 text-right font-semibold">Depois</th>
                    <th className="px-2 py-2 text-right font-semibold">Δ %</th>
                    <th className="px-3 py-2 font-semibold">Veredito</th>
                  </tr>
                </thead>
                <tbody>
                  {metricsRows.map((m) => (
                    <tr key={m.key} className="border-t border-line-subtle">
                      <td className="px-3 py-2">
                        <strong className="text-ink">{m.label}</strong>
                        <span className="ml-1.5 text-xs font-semibold text-faint uppercase">
                          {m.isPrimary ? 'Principal' : 'Apoio'}
                        </span>
                        {m.comparison.p_value != null && (
                          <span className="block text-xs text-faint tabular-nums">
                            p = {m.comparison.p_value.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-text">
                        {formatActionMetric(m.before, m.unit)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-muted">
                        {m.target != null ? formatActionMetric(m.target, m.unit) : '—'}
                      </td>
                      <td className="px-2 py-2 text-right font-semibold tabular-nums text-ink">
                        {formatActionMetric(m.after, m.unit)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {m.comparison.delta_pct != null
                          ? `${m.comparison.delta_pct > 0 ? '+' : ''}${m.comparison.delta_pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusPill tone={outcomeTone(m.comparison.outcome)}>
                          {m.comparison.verdict_pt}
                        </StatusPill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="m-0 mt-1.5 text-[11px] text-muted">{action.comparison.explanation_pt}</p>
          </section>

          {/* Learnings */}
          <section className="rounded-lg border border-line bg-canvas p-3.5">
            <h3 className="m-0 text-xs font-bold tracking-wide text-faint uppercase">Aprendizados</h3>
            <p className="m-0 mt-1 text-xs text-text">
              {action.learnings ?? 'Nenhum aprendizado registrado ainda. Use "Medir impacto" ou "Editar ação" para documentar conclusões.'}
            </p>
          </section>

          {/* History Timeline */}
          <section>
            <h3 className="m-0 mb-2 flex items-center gap-1.5 text-xs font-bold tracking-wide text-faint uppercase">
              <Clock size={13} /> Histórico de alterações ({history.length})
            </h3>
            {history.length === 0 ? (
              <p className="m-0 text-xs text-muted">Sem eventos registrados.</p>
            ) : (
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {history.map((ev) => (
                  <li key={ev.event_id} className="rounded-md border border-line bg-canvas px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        <span className="mr-1.5 rounded bg-surface-subtle px-1.5 py-0.5 text-xs font-bold text-muted uppercase">
                          {EVENT_KIND_LABELS[ev.kind] ?? ev.kind}
                        </span>
                        {ev.summary}
                      </span>
                      <span className="text-xs text-faint tabular-nums">{formatDateTime(ev.at)}</span>
                    </div>
                    {ev.details && <p className="m-0 mt-1 text-xs text-muted">{ev.details}</p>}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </aside>
    </div>
  )
}
