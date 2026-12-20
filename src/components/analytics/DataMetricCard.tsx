import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { StatusPill, type Tone } from '../../design-system/primitives'

export type DataVariableDtype = 'currency' | 'percent' | 'count' | 'multiple' | 'date' | 'text' | 'score'

export type DataOutputVariable = {
  id: string
  group: 'base' | 'vendas' | 'ads' | 'qualidade' | 'modelagem'
  label: string
  value: string | null
  dtype: DataVariableDtype
  status: 'ok' | 'partial' | 'unavailable'
  formula: string
  source: string
  n: number | null
  hint: string
  tone: 'neutral' | 'positive' | 'negative' | 'warning' | 'info'
}

export function formatTypedValue(
  value: string | number | null | undefined,
  dtype: DataVariableDtype,
  currency = 'BRL',
): string {
  if (value === null || value === undefined || value === '') return '—'
  const str = String(value)
  if (dtype === 'currency') return formatMoney(str, currency)
  if (dtype === 'percent') return formatPercent(str, { decimals: 2 })
  if (dtype === 'multiple') return formatMultiple(str)
  if (dtype === 'count') {
    const n = Number(value)
    return Number.isFinite(n) ? formatInteger(Math.round(n)) : '—'
  }
  if (dtype === 'score') {
    const n = Number(value)
    return Number.isFinite(n) ? new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(n) : '—'
  }
  if (dtype === 'date') {
    if (/^\d{4}-\d{2}$/.test(str)) {
      const [y, m] = str.split('-')
      return `${m}/${y}`
    }
    return formatDate(str)
  }
  return str
}

const VALUE_TONE_CLASS: Record<DataOutputVariable['tone'], string> = {
  neutral: 'text-ink',
  positive: 'text-positive',
  negative: 'text-negative',
  warning: 'text-warning',
  info: 'text-info',
}

const STATUS_BADGE: Record<DataOutputVariable['status'], { label: string; tone: Tone }> = {
  ok: { label: 'OK', tone: 'positive' },
  partial: { label: 'Parcial', tone: 'warning' },
  unavailable: { label: 'Sem base', tone: 'neutral' },
}

/**
 * Reusable dynamic metric card backed by a standardized DataFrame output variable.
 * Keeps PT-BR decimal-safe formatting, tabular-nums alignment, provenance tooltip,
 * and explicit missing-data handling (never renders null as 0).
 */
export function DataMetricCard({
  variable,
  currency = 'BRL',
  compact = false,
}: {
  variable: DataOutputVariable
  currency?: string
  compact?: boolean
}) {
  const badge = STATUS_BADGE[variable.status]
  const displayValue = variable.status === 'unavailable' && variable.value == null
    ? '—'
    : formatTypedValue(variable.value, variable.dtype, currency)

  const tooltip = [
    `Fonte: ${variable.source}`,
    `Fórmula: ${variable.formula}`,
    variable.n != null ? `Amostra (n): ${formatInteger(variable.n)}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <article
      className={
        'flex min-w-0 flex-col justify-between rounded-lg border border-line bg-surface transition-colors hover:border-line-strong ' +
        (compact ? 'gap-1 p-3' : 'gap-2 p-3.5')
      }
      title={tooltip}
      data-variable-id={variable.id}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-bold tracking-wide text-faint uppercase leading-tight">
          {variable.label}
        </span>
        <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
      </div>

      <div
        className={
          `font-bold tracking-tight tabular-nums whitespace-nowrap overflow-hidden text-ellipsis ${VALUE_TONE_CLASS[variable.tone]} ` +
          (compact ? 'text-lg leading-tight' : 'text-xl leading-tight')
        }
      >
        {displayValue}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] leading-snug text-muted">
        <span className="min-w-0 truncate">{variable.hint}</span>
        {variable.n != null && variable.n > 0 && (
          <span className="shrink-0 font-semibold text-faint tabular-nums">n={formatInteger(variable.n)}</span>
        )}
      </div>
    </article>
  )
}
