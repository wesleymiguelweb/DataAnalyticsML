import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, MinusCircle } from 'lucide-react'
import {
  formatMoney,
  formatMultiple,
  formatPercent,
  type DecimalString,
} from '../lib/format'

export type Tone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info' | 'violet'

export function Money({
  value,
  currency = 'BRL',
  tone = 'neutral',
  className = '',
  unavailable = 'Indisponível',
}: {
  value: DecimalString | null | undefined
  currency?: string
  tone?: Tone | 'auto'
  className?: string
  unavailable?: string
}) {
  const resolvedTone = tone === 'auto'
    ? (value?.startsWith('-') ? 'negative' : 'positive')
    : tone
  return (
    <span className={`ds-number ds-number--${resolvedTone} ${className}`.trim()}>
      {formatMoney(value, currency, unavailable)}
    </span>
  )
}

export function Percent({
  value,
  decimals = 1,
  signed = false,
  tone = 'neutral',
  className = '',
  unavailable = 'Indisponível',
}: {
  value: DecimalString | null | undefined
  decimals?: number
  signed?: boolean
  tone?: Tone | 'auto'
  className?: string
  unavailable?: string
}) {
  const resolvedTone = tone === 'auto'
    ? (value?.startsWith('-') ? 'negative' : 'positive')
    : tone
  return (
    <span className={`ds-number ds-number--${resolvedTone} ${className}`.trim()}>
      {formatPercent(value, { decimals, signed, unavailable })}
    </span>
  )
}

export function Multiple({
  value,
  tone = 'neutral',
  className = '',
}: {
  value: DecimalString | null | undefined
  tone?: Tone
  className?: string
}) {
  return (
    <span className={`ds-number ds-number--${tone} ${className}`.trim()}>
      {formatMultiple(value)}
    </span>
  )
}

export function MetricCard({
  label,
  value,
  hint,
  tone = 'neutral',
  badge,
  icon,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: Tone
  badge?: ReactNode
  icon?: ReactNode
}) {
  return (
    <article className={`ds-metric-card ds-tone-${tone}`}>
      <div className="ds-metric-card__head">
        <span className="ds-metric-card__label">{label}</span>
        {icon && <span className="ds-metric-card__icon">{icon}</span>}
      </div>
      <div className="ds-metric-card__value">{value}</div>
      {hint && <div className="ds-metric-card__hint">{hint}</div>}
      {badge && <div className="ds-metric-card__badge">{badge}</div>}
    </article>
  )
}

export function StatusPill({
  tone = 'neutral',
  children,
  title,
}: {
  tone?: Tone
  children: ReactNode
  title?: string
}) {
  return <span className={`ds-pill ds-pill--${tone}`} title={title}>{children}</span>
}

const STATE_LABELS: Record<string, { label: string; tone: Tone }> = {
  complete_actual: { label: 'Completo', tone: 'positive' },
  partial_actual: { label: 'Cobertura parcial', tone: 'warning' },
  manual_completed: { label: 'Completado manualmente', tone: 'info' },
  estimated: { label: 'Estimado', tone: 'violet' },
  unavailable: { label: 'Indisponível', tone: 'neutral' },
}

export function DataStateBadge({ state }: { state: string }) {
  const meta = STATE_LABELS[state] ?? { label: state, tone: 'neutral' as Tone }
  return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
}

export function SourceNote({
  children,
  title,
}: {
  children: ReactNode
  title?: string
}) {
  return (
    <span className="ds-source-note" title={title}>
      <Info size={12} aria-hidden="true" />
      {children}
    </span>
  )
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="ds-section-heading">
      <div>
        {eyebrow && <span className="ds-eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="ds-section-heading__actions">{actions}</div>}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string
  description: string
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="ds-empty">
      <div className="ds-empty__icon">{icon ?? <MinusCircle size={22} />}</div>
      <strong>{title}</strong>
      <p>{description}</p>
      {action}
    </div>
  )
}

export function Callout({
  tone = 'info',
  title,
  children,
  icon,
}: {
  tone?: Tone
  title: string
  children: ReactNode
  icon?: ReactNode
}) {
  const fallback = tone === 'positive'
    ? <CheckCircle2 size={16} />
    : tone === 'warning' || tone === 'negative'
      ? <AlertTriangle size={16} />
      : <Info size={16} />
  return (
    <div className={`ds-callout ds-callout--${tone}`}>
      <span className="ds-callout__icon">{icon ?? fallback}</span>
      <div>
        <strong>{title}</strong>
        <div className="ds-callout__body">{children}</div>
      </div>
    </div>
  )
}

export function DefinitionRow({
  label,
  value,
  formula,
  source,
  children,
}: {
  label: string
  value?: ReactNode
  formula: string
  source: string
  children?: ReactNode
}) {
  return (
    <details className="ds-definition">
      <summary>
        <span>{label}</span>
        {value && <span className="ds-definition__value">{value}</span>}
      </summary>
      <div className="ds-definition__body">
        <code>{formula}</code>
        <p>{source}</p>
        {children}
      </div>
    </details>
  )
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="ds-skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} style={{ width: `${92 - index * 13}%` }} />
      ))}
    </div>
  )
}
