import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, HelpCircle, Plus, Trash2, X } from 'lucide-react'
import { api } from '../../lib/api'
import { formatMoney } from '../../lib/format'
import { usePeriod } from '../period/usePeriod'
import { Callout, StatusPill } from '../../design-system/primitives'
import {
  LEVER_LABELS,
  METRIC_PRESETS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  formatActionMetric,
  outcomeTone,
  type GrowthAction,
  type GrowthActionDraft,
  type GrowthBudgetOverview,
  type GrowthLever,
  type GrowthPriority,
  type GrowthStatus,
} from './types'

type Props = {
  open: boolean
  onClose: () => void
  draft?: GrowthActionDraft | null
  editAction?: GrowthAction | null
  measureAction?: GrowthAction | null
  budget?: GrowthBudgetOverview | null
  onSaved?: (action: GrowthAction) => void
}

function parsePtNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s/g, '').replace('R$', '')
  if (!cleaned) return null
  // Handle PT-BR thousands+decimal ("1.200,50") vs plain ("1200.50" or "2,85")
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned
  const n = Number(normalized)
  return Number.isFinite(n) ? n : null
}

export function CreateGrowthActionModal({
  open,
  onClose,
  draft,
  editAction,
  measureAction,
  budget,
  onSaved,
}: Props) {
  const period = usePeriod()
  const qc = useQueryClient()
  const isMeasure = Boolean(measureAction)
  const isEdit = Boolean(editAction) && !isMeasure

  const [title, setTitle] = useState('')
  const [hypothesis, setHypothesis] = useState('')
  const [lever, setLever] = useState<GrowthLever>('ads')
  const [priority, setPriority] = useState<GrowthPriority>('media')
  const [status, setStatus] = useState<GrowthStatus>('ideia')
  const [targetType, setTargetType] = useState<'sku' | 'campanha' | 'conta'>('sku')
  const [targetId, setTargetId] = useState('')
  const [targetLabel, setTargetLabel] = useState('')
  const [metricKey, setMetricKey] = useState('net_revenue')
  const [targetValue, setTargetValue] = useState('')
  const [secondaryKeys, setSecondaryKeys] = useState<string[]>([])
  const [owner, setOwner] = useState('Operador')
  const [dueDate, setDueDate] = useState('')
  const [budgetReserved, setBudgetReserved] = useState('')
  const [budgetSpent, setBudgetSpent] = useState('')
  const [notes, setNotes] = useState('')
  const [learnings, setLearnings] = useState('')
  const [error, setError] = useState<string | null>(null)

  // Measure fields
  const [measureMode, setMeasureMode] = useState<'auto' | 'manual'>('auto')
  const [periodFrom, setPeriodFrom] = useState('')
  const [periodTo, setPeriodTo] = useState('')
  const [manualValue, setManualValue] = useState('')
  const [manualSample, setManualSample] = useState('')
  const [manualConversions, setManualConversions] = useState('')
  const [manualSecondaryValues, setManualSecondaryValues] = useState<Record<string, string>>({})
  const [nextStatus, setNextStatus] = useState<GrowthStatus>('concluida')
  const [measuredResult, setMeasuredResult] = useState<GrowthAction | null>(null)

  useEffect(() => {
    if (!open) return
    setError(null)
    setMeasuredResult(null)
    if (measureAction) {
      setMeasureMode('auto')
      setPeriodFrom(period.from ?? '')
      setPeriodTo(period.to ?? '')
      setManualValue(measureAction.after_snapshot?.value != null ? String(measureAction.after_snapshot.value) : '')
      setManualSample(measureAction.after_snapshot?.sample_size != null ? String(measureAction.after_snapshot.sample_size) : '')
      setManualConversions(measureAction.after_snapshot?.conversions != null ? String(measureAction.after_snapshot.conversions) : '')
      const secVals: Record<string, string> = {}
      for (const sm of measureAction.secondary_metrics ?? []) {
        if (sm.after_snapshot?.value != null) secVals[sm.metric_key] = String(sm.after_snapshot.value)
      }
      setManualSecondaryValues(secVals)
      setBudgetSpent(measureAction.budget_spent != null ? String(measureAction.budget_spent) : '')
      setNextStatus(measureAction.status === 'concluida' ? 'concluida' : 'em_medicao')
      setNotes(measureAction.notes ?? '')
      setLearnings(measureAction.learnings ?? '')
      return
    }
    if (editAction) {
      setTitle(editAction.title)
      setHypothesis(editAction.hypothesis)
      setLever(editAction.lever)
      setPriority(editAction.priority)
      setStatus(editAction.status)
      setTargetType(editAction.target_type)
      setTargetId(editAction.target_id ?? '')
      setTargetLabel(editAction.target_label)
      setMetricKey(editAction.metric_key)
      setTargetValue(editAction.target_value != null ? String(editAction.target_value) : '')
      setSecondaryKeys((editAction.secondary_metrics ?? []).map((m) => m.metric_key))
      setOwner(editAction.owner)
      setDueDate(editAction.due_date ?? '')
      setBudgetReserved(editAction.budget_reserved != null ? String(editAction.budget_reserved) : '')
      setBudgetSpent(editAction.budget_spent != null ? String(editAction.budget_spent) : '')
      setNotes(editAction.notes ?? '')
      setLearnings(editAction.learnings ?? '')
      return
    }
    setTitle(draft?.title ?? '')
    setHypothesis(draft?.hypothesis ?? '')
    setLever(draft?.lever ?? 'ads')
    setPriority(draft?.priority ?? 'media')
    setStatus(draft?.status ?? 'ideia')
    setTargetType(draft?.target_type ?? (draft?.target_id ? 'sku' : 'conta'))
    setTargetId(draft?.target_id ?? '')
    setTargetLabel(draft?.target_label ?? '')
    setMetricKey(draft?.metric_key ?? 'net_revenue')
    setTargetValue(draft?.target_value != null ? String(draft.target_value) : '')
    setSecondaryKeys((draft?.secondary_metrics ?? []).map((m) => m.metric_key).slice(0, 3))
    setOwner(draft?.owner ?? 'Operador')
    setDueDate(draft?.due_date ?? '')
    setBudgetReserved(draft?.budget_reserved != null ? String(draft.budget_reserved) : '')
    setBudgetSpent(draft?.budget_spent != null ? String(draft.budget_spent) : '')
    setNotes(draft?.notes ?? '')
    setLearnings(draft?.learnings ?? '')
  }, [open, draft, editAction, measureAction, period.from, period.to])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const liveBudgetWarning = useMemo(() => {
    if (isMeasure || !budget || budget.monthly_budget == null) return null
    const entered = parsePtNumber(budgetReserved) ?? 0
    if (entered <= 0) return null
    const isActiveStatus = status === 'ideia' || status === 'em_execucao' || status === 'em_medicao'
    if (!isActiveStatus) return null
    const prevReserved = editAction && (editAction.status === 'ideia' || editAction.status === 'em_execucao' || editAction.status === 'em_medicao')
      ? (editAction.budget_reserved ?? 0)
      : 0
    const nextTotalReserved = Math.max(0, (budget.reserved_in_actions ?? 0) - prevReserved + entered)
    const availableAfterSpend = budget.monthly_budget - (budget.spend_actual ?? 0)
    if (nextTotalReserved > availableAfterSpend) {
      const over = nextTotalReserved - Math.max(0, availableAfterSpend)
      return `Este orçamento alocado ultrapassa o saldo mensal livre em ${formatMoney(String(over), 'BRL')}. Você pode salvar mesmo assim — a ação ficará sinalizada com alerta.`
    }
    return null
  }, [isMeasure, budget, budgetReserved, status, editAction])

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['growth-actions'] }, { cancelRefetch: false })
    void qc.invalidateQueries({ queryKey: ['growth-budget'] }, { cancelRefetch: false })
    void qc.invalidateQueries({ queryKey: ['growth-opportunities'] }, { cancelRefetch: false })
  }

  const buildSecondaryPayload = (existingAction?: GrowthAction | null) => {
    const existingMap = new Map((existingAction?.secondary_metrics ?? []).map((m) => [m.metric_key, m]))
    return secondaryKeys
      .filter((k) => k && k !== metricKey)
      .slice(0, 3)
      .map((k) => {
        const preset = METRIC_PRESETS.find((m) => m.key === k)
        const prev = existingMap.get(k)
        return {
          ...(prev ? { id: prev.id, before_snapshot: prev.before_snapshot, after_snapshot: prev.after_snapshot } : {}),
          metric_key: k,
          metric_label: preset?.label ?? prev?.metric_label ?? k,
          metric_unit: preset?.unit ?? prev?.metric_unit ?? 'currency',
          direction: preset?.direction ?? prev?.direction ?? 'higher',
        }
      })
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const preset = METRIC_PRESETS.find((m) => m.key === metricKey) ?? METRIC_PRESETS[0]
      const parsedReserved = parsePtNumber(budgetReserved)
      const parsedSpent = parsePtNumber(budgetSpent)
      const parsedTarget = parsePtNumber(targetValue)
      const payload = {
        title: title.trim(),
        hypothesis: hypothesis.trim(),
        lever,
        priority,
        status,
        target_type: targetType,
        target_id: targetType === 'conta' ? 'CONTA' : targetId.trim() || null,
        target_label: targetLabel.trim() || (targetType === 'conta' ? 'Conta inteira' : targetId.trim()),
        metric_key: preset.key,
        metric_label: preset.label,
        metric_unit: preset.unit,
        direction: preset.direction,
        target_value: parsedTarget,
        owner: owner.trim() || 'Operador',
        due_date: dueDate || null,
        budget_reserved: parsedReserved,
        budget_spent: parsedSpent,
        secondary_metrics: buildSecondaryPayload(editAction),
        notes: notes.trim() || null,
        learnings: learnings.trim() || null,
        period_from: period.from ?? null,
        period_to: period.to ?? null,
      }
      if (isEdit && editAction) {
        return api<GrowthAction>(`/api/v1/growth/actions/${encodeURIComponent(editAction.action_id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      }
      return api<GrowthAction>('/api/v1/growth/actions', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    onSuccess: (saved) => {
      invalidate()
      onSaved?.(saved)
      onClose()
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Não foi possível salvar a ação.'),
  })

  const measureMutation = useMutation({
    mutationFn: async () => {
      if (!measureAction) throw new Error('Ação não encontrada.')
      const parsedSpent = parsePtNumber(budgetSpent)
      const payload: Record<string, unknown> = {
        status: nextStatus,
        notes: notes.trim() || null,
        learnings: learnings.trim() || null,
        ...(budgetSpent.trim() !== '' ? { budget_spent: parsedSpent } : {}),
      }
      if (measureMode === 'auto') {
        if (periodFrom) payload.period_from = periodFrom
        if (periodTo) payload.period_to = periodTo
      } else {
        const val = parsePtNumber(manualValue)
        if (val === null) throw new Error('Informe um valor numérico válido para o resultado Depois.')
        payload.after_snapshot = {
          value: val,
          sample_size: manualSample.trim() ? Number(manualSample) : null,
          conversions: manualConversions.trim() ? Number(manualConversions) : null,
          period_from: periodFrom || null,
          period_to: periodTo || null,
          source: 'manual',
        }
        if ((measureAction.secondary_metrics ?? []).length > 0) {
          payload.secondary_metrics = measureAction.secondary_metrics.map((sm) => {
            const raw = manualSecondaryValues[sm.metric_key] ?? ''
            const parsed = parsePtNumber(raw)
            return parsed !== null
              ? {
                  ...sm,
                  after_snapshot: {
                    value: parsed,
                    period_from: periodFrom || null,
                    period_to: periodTo || null,
                    source: 'manual',
                  },
                }
              : sm
          })
        }
      }
      return api<GrowthAction>(`/api/v1/growth/actions/${encodeURIComponent(measureAction.action_id)}/measure`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    },
    onSuccess: (updated) => {
      invalidate()
      setMeasuredResult(updated)
      onSaved?.(updated)
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Não foi possível registrar a medição.'),
  })

  if (!open) return null

  const availableSecondaryPresets = METRIC_PRESETS.filter(
    (m) => m.key !== metricKey && !secondaryKeys.includes(m.key),
  )

  const addSecondaryMetric = () => {
    if (secondaryKeys.length >= 3 || availableSecondaryPresets.length === 0) return
    setSecondaryKeys((prev) => [...prev, availableSecondaryPresets[0].key])
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (isMeasure) {
      measureMutation.mutate()
      return
    }
    if (!title.trim() || !hypothesis.trim()) {
      setError('Preencha o título da ação e a hipótese que deseja testar.')
      return
    }
    if (budgetReserved.trim() && parsePtNumber(budgetReserved) === null) {
      setError('Informe um orçamento alocado válido.')
      return
    }
    if (budgetSpent.trim() && parsePtNumber(budgetSpent) === null) {
      setError('Informe um gasto realizado válido.')
      return
    }
    saveMutation.mutate()
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-overlay p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="growth-modal-title"
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <span className="text-xs font-bold tracking-wider text-faint uppercase">
              {isMeasure ? 'Medição de resultado' : isEdit ? 'Editar ação de Growth' : 'Ação de Growth'}
            </span>
            <h2 id="growth-modal-title" className="m-0 mt-0.5 text-lg font-bold text-ink">
              {isMeasure ? measureAction?.title : isEdit ? editAction?.title : 'Nova ação com hipótese mensurável'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="rounded-md p-1.5 text-muted hover:bg-surface-subtle hover:text-ink"
          >
            <X size={18} />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {!isMeasure ? (
            <>
              <label className="flex flex-col gap-1 text-sm font-semibold text-text">
                Título da ação
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Baixar ACOS de SKU-123 abaixo de 18%"
                  className="rounded-md border border-line bg-canvas px-3 py-2 text-sm font-normal text-ink outline-none focus:border-info"
                  required
                />
              </label>

              <label className="flex flex-col gap-1 text-sm font-semibold text-text">
                Hipótese (o que esperamos mudar e por quê)
                <textarea
                  value={hypothesis}
                  onChange={(e) => setHypothesis(e.target.value)}
                  rows={2}
                  placeholder="Ex.: Reduzindo o lance nos termos amplos, mantemos volume e recuperamos margem pós-Ads."
                  className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink outline-none focus:border-info"
                  required
                />
              </label>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Alavanca
                  <select
                    value={lever}
                    onChange={(e) => setLever(e.target.value as GrowthLever)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  >
                    {(Object.keys(LEVER_LABELS) as GrowthLever[]).map((k) => (
                      <option key={k} value={k}>{LEVER_LABELS[k]}</option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Prioridade
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as GrowthPriority)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  >
                    {(Object.keys(PRIORITY_LABELS) as GrowthPriority[]).map((k) => (
                      <option key={k} value={k}>{PRIORITY_LABELS[k]}</option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Status
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as GrowthStatus)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  >
                    {(Object.keys(STATUS_LABELS) as GrowthStatus[]).map((k) => (
                      <option key={k} value={k}>{STATUS_LABELS[k]}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Alvo
                  <select
                    value={targetType}
                    onChange={(e) => setTargetType(e.target.value as 'sku' | 'campanha' | 'conta')}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  >
                    <option value="sku">SKU</option>
                    <option value="campanha">Campanha</option>
                    <option value="conta">Conta inteira</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-semibold text-muted md:col-span-2">
                  Identificador (SKU ou nome da campanha)
                  <input
                    value={targetType === 'conta' ? 'CONTA' : targetId}
                    disabled={targetType === 'conta'}
                    onChange={(e) => setTargetId(e.target.value)}
                    placeholder={targetType === 'sku' ? 'Ex.: SKU-101' : 'Nome exato da campanha'}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink disabled:opacity-60"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted sm:col-span-2">
                  Métrica principal (Antes/Depois)
                  <select
                    value={metricKey}
                    onChange={(e) => {
                      const nextKey = e.target.value
                      setMetricKey(nextKey)
                      setSecondaryKeys((prev) => prev.filter((k) => k !== nextKey))
                    }}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  >
                    {METRIC_PRESETS.map((m) => (
                      <option key={m.key} value={m.key}>{m.label}</option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Meta (opcional)
                  <input
                    type="text"
                    inputMode="decimal"
                    value={targetValue}
                    onChange={(e) => setTargetValue(e.target.value)}
                    placeholder="Ex.: 3,50"
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                  />
                </label>
              </div>

              {/* Supporting Metrics (up to 3) */}
              <div className="rounded-lg border border-line bg-bg p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-text">Métricas de apoio / guardrail ({secondaryKeys.length}/3)</span>
                    <p className="m-0 text-xs text-muted">Acompanhe até 3 métricas secundárias para garantir que o ganho não destrua margem ou ACOS.</p>
                  </div>
                  <button
                    type="button"
                    disabled={secondaryKeys.length >= 3}
                    onClick={addSecondaryMetric}
                    className="secondary-button whitespace-nowrap !px-2.5 !py-1 !text-xs disabled:opacity-45"
                  >
                    <Plus size={12} /> Adicionar
                  </button>
                </div>

                {secondaryKeys.length > 0 && (
                  <div className="mt-2.5 flex flex-col gap-2">
                    {secondaryKeys.map((sk, idx) => (
                      <div key={`${sk}-${idx}`} className="flex items-center gap-2">
                        <select
                          aria-label={`Métrica de apoio ${idx + 1}`}
                          value={sk}
                          onChange={(e) => {
                            const nextVal = e.target.value
                            setSecondaryKeys((prev) => prev.map((item, i) => (i === idx ? nextVal : item)))
                          }}
                          className="flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
                        >
                          {METRIC_PRESETS.filter((m) => m.key !== metricKey && (m.key === sk || !secondaryKeys.includes(m.key))).map((m) => (
                            <option key={m.key} value={m.key}>{m.label}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          aria-label="Remover métrica de apoio"
                          onClick={() => setSecondaryKeys((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded p-1.5 text-faint hover:bg-negative-soft hover:text-negative"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Orçamento alocado (R$ — planejado)
                  <input
                    type="text"
                    inputMode="decimal"
                    value={budgetReserved}
                    onChange={(e) => setBudgetReserved(e.target.value)}
                    placeholder="Ex.: 500,00"
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Gasto realizado (R$ — efetivo)
                  <input
                    type="text"
                    inputMode="decimal"
                    value={budgetSpent}
                    onChange={(e) => setBudgetSpent(e.target.value)}
                    placeholder="Ex.: 320,00"
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                  />
                </label>
              </div>

              {liveBudgetWarning && (
                <Callout tone="warning" title="Alerta de orçamento mensal">
                  <p className="m-0 text-xs">{liveBudgetWarning}</p>
                </Callout>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Responsável
                  <input
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Prazo de revisão
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  />
                </label>
              </div>

              {isEdit && (
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Aprendizados e decisão final
                  <textarea
                    value={learnings}
                    onChange={(e) => setLearnings(e.target.value)}
                    rows={2}
                    placeholder="O que foi validado, o que replicar ou corrigir na próxima rodada"
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  />
                </label>
              )}

              {!isEdit && (
                <p className="m-0 rounded-md bg-surface-2 px-3 py-2 text-xs text-muted">
                  O valor atual de linha de base (Antes) da métrica principal e das métricas de apoio é capturado automaticamente das planilhas importadas
                  {period.from && period.to ? ` (${period.from} a ${period.to})` : ''} quando disponível.
                </p>
              )}
            </>
          ) : (
            <>
              <div className="rounded-lg border border-line bg-bg p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted">Linha de base (Antes) · {measureAction?.metric_label}</span>
                  <strong className="tabular-nums text-ink">
                    {formatActionMetric(measureAction?.before_snapshot?.value, measureAction?.metric_unit ?? 'currency')}
                  </strong>
                </div>
                {measureAction?.before_snapshot?.period_from && (
                  <p className="m-0 mt-1 text-xs text-muted">
                    Período base: {measureAction.before_snapshot.period_from} a {measureAction.before_snapshot.period_to ?? '—'}
                    {measureAction.before_snapshot.sample_size != null ? ` · amostra ${measureAction.before_snapshot.sample_size}` : ''}
                  </p>
                )}
              </div>

              <div className="flex gap-2" role="group" aria-label="Origem da medição">
                <button
                  type="button"
                  onClick={() => setMeasureMode('auto')}
                  className={`flex-1 rounded-md border px-3 py-2 text-sm font-semibold ${
                    measureMode === 'auto' ? 'border-info bg-info-soft text-info' : 'border-line bg-canvas text-muted'
                  }`}
                >
                  Puxar dos relatórios
                </button>
                <button
                  type="button"
                  onClick={() => setMeasureMode('manual')}
                  className={`flex-1 rounded-md border px-3 py-2 text-sm font-semibold ${
                    measureMode === 'manual' ? 'border-info bg-info-soft text-info' : 'border-line bg-canvas text-muted'
                  }`}
                >
                  Informar manualmente
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Início do período (Depois)
                  <input
                    type="date"
                    value={periodFrom}
                    onChange={(e) => setPeriodFrom(e.target.value)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Fim do período (Depois)
                  <input
                    type="date"
                    value={periodTo}
                    onChange={(e) => setPeriodTo(e.target.value)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  />
                </label>
              </div>

              {measureMode === 'manual' && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                      Valor Depois ({measureAction?.metric_label})
                      <input
                        type="text"
                        inputMode="decimal"
                        value={manualValue}
                        onChange={(e) => setManualValue(e.target.value)}
                        placeholder="Ex.: 2,85"
                        className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                        required
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                      Amostra (visitas/ped.)
                      <input
                        type="number"
                        min="0"
                        value={manualSample}
                        onChange={(e) => setManualSample(e.target.value)}
                        placeholder="Opcional"
                        className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                      Conversões (se taxa)
                      <input
                        type="number"
                        min="0"
                        value={manualConversions}
                        onChange={(e) => setManualConversions(e.target.value)}
                        placeholder="Opcional"
                        className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                      />
                    </label>
                  </div>

                  {(measureAction?.secondary_metrics ?? []).length > 0 && (
                    <div className="rounded-lg border border-line bg-bg p-3">
                      <span className="text-xs font-bold text-text">Métricas de apoio (Depois)</span>
                      <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        {measureAction!.secondary_metrics.map((sm) => (
                          <label key={sm.metric_key} className="flex flex-col gap-1 text-xs font-semibold text-muted">
                            {sm.metric_label}
                            <input
                              type="text"
                              inputMode="decimal"
                              value={manualSecondaryValues[sm.metric_key] ?? ''}
                              onChange={(e) =>
                                setManualSecondaryValues((prev) => ({ ...prev, [sm.metric_key]: e.target.value }))
                              }
                              placeholder={`Antes: ${formatActionMetric(sm.before_snapshot?.value, sm.metric_unit)}`}
                              className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs font-normal text-ink tabular-nums"
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Gasto realizado nesta ação (R$)
                  <input
                    type="text"
                    inputMode="decimal"
                    value={budgetSpent}
                    onChange={(e) => setBudgetSpent(e.target.value)}
                    placeholder="Opcional"
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink tabular-nums"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                  Novo status após medir
                  <select
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as GrowthStatus)}
                    className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                  >
                    <option value="em_medicao">{STATUS_LABELS.em_medicao}</option>
                    <option value="concluida">{STATUS_LABELS.concluida}</option>
                    <option value="em_execucao">{STATUS_LABELS.em_execucao}</option>
                    <option value="descartada">{STATUS_LABELS.descartada}</option>
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Aprendizado / conclusão da campanha
                <textarea
                  value={learnings}
                  onChange={(e) => setLearnings(e.target.value)}
                  rows={2}
                  placeholder="O que este resultado ensinou para as próximas ações?"
                  className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
                />
              </label>

              {measuredResult && (
                <div className="rounded-lg border border-line bg-bg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                      {measuredResult.comparison.outcome === 'improved' ? (
                        <CheckCircle2 size={16} className="text-positive" />
                      ) : measuredResult.comparison.outcome === 'worsened' ? (
                        <AlertTriangle size={16} className="text-negative" />
                      ) : (
                        <HelpCircle size={16} className="text-warning" />
                      )}
                      {measuredResult.comparison.verdict_pt}
                    </span>
                    <StatusPill tone={outcomeTone(measuredResult.comparison.outcome)}>
                      {measuredResult.comparison.delta_pct !== null
                        ? `${measuredResult.comparison.delta_pct > 0 ? '+' : ''}${measuredResult.comparison.delta_pct}%`
                        : 'Medido'}
                    </StatusPill>
                  </div>
                  <p className="m-0 mt-1 text-xs text-muted">{measuredResult.comparison.explanation_pt}</p>
                  <p className="m-0 mt-1 text-xs font-semibold tabular-nums text-text">
                    {formatActionMetric(measuredResult.before_snapshot?.value, measuredResult.metric_unit)} →{' '}
                    {formatActionMetric(measuredResult.after_snapshot?.value, measuredResult.metric_unit)}
                  </p>
                  {(measuredResult.secondary_metrics ?? []).length > 0 && (
                    <div className="mt-2 flex flex-col gap-1 border-t border-line pt-2 text-xs">
                      {measuredResult.secondary_metrics.map((sm) => (
                        <div key={sm.metric_key} className="flex items-center justify-between gap-2 tabular-nums">
                          <span className="text-muted">{sm.metric_label}</span>
                          <span>
                            {formatActionMetric(sm.before_snapshot?.value, sm.metric_unit)} →{' '}
                            <strong>{formatActionMetric(sm.after_snapshot?.value, sm.metric_unit)}</strong>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
            Observações
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Link da campanha, restrição de estoque ou contexto"
              className="rounded-md border border-line bg-bg px-3 py-2 text-sm font-normal text-ink"
            />
          </label>

          {error && (
            <p className="m-0 rounded-md border border-negative bg-negative-soft px-3 py-2 text-xs font-semibold text-negative">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <button type="button" className="secondary-button" onClick={onClose}>
              {measuredResult ? 'Fechar' : 'Cancelar'}
            </button>
            <button
              type="submit"
              className="primary-button"
              disabled={saveMutation.isPending || measureMutation.isPending}
            >
              {isMeasure
                ? measureMutation.isPending ? 'Calculando…' : 'Salvar medição'
                : saveMutation.isPending
                  ? 'Salvando…'
                  : isEdit
                    ? 'Salvar alterações'
                    : 'Criar ação'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
