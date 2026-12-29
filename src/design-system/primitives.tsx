import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, MinusCircle } from 'lucide-react'
import {
  formatMoney,
  formatMultiple,
  formatPercent,
  type DecimalString,
} from '../lib/format'

import { C } from '../lib/chartTheme'
export type Tone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info' | 'violet'

export function Money({
  value,
  currency = 'BRL',
  tone = 'neutral',
  className = '',
  unavailable = '—',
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
  unavailable = '—',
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

/**
 * Nome de uma medida, dimensão ou fonte com a explicação do glossário ao passar o mouse.
 * O nome vem de metrics/glossary.yml (frontend/contracts/glossary.ts): a tela não inventa nome próprio.
 * Sem explicação, mostra só o nome, sem sublinhado que prometa uma dica inexistente.
 */
export function Term({ name, description }: { name: string; description?: string | null }) {
  if (!description) return <>{name}</>
  return (
    <span title={description} className="cursor-help underline decoration-faint decoration-dotted underline-offset-2">
      {name}
    </span>
  )
}

export function MetricCard({
  label,
  about,
  value,
  hint,
  tone = 'neutral',
  badge,
  icon,
}: {
  label: string
  /** Explicação do glossário, mostrada ao passar o mouse sobre o nome. */
  about?: string
  value: ReactNode
  hint?: ReactNode
  tone?: Tone
  badge?: ReactNode
  icon?: ReactNode
}) {
  return (
    <article className={`ds-metric-card ds-tone-${tone}`}>
      <div className="ds-metric-card__head">
        <span className="ds-metric-card__label"><Term name={label} description={about} /></span>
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
  partial: { label: 'Cobertura parcial', tone: 'warning' },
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
  alert = false,
}: {
  tone?: Tone
  title: string
  children: ReactNode
  icon?: ReactNode
  /**
   * `role="alert"` para falha que exige ação (erro de carregamento/execução). Opt-in de propósito:
   * o tom negativo também carrega insights ("gasto em anúncios que não venderam"), que não são erro.
   */
  alert?: boolean
}) {
  const fallback = tone === 'positive'
    ? <CheckCircle2 size={16} />
    : tone === 'warning' || tone === 'negative'
      ? <AlertTriangle size={16} />
      : <Info size={16} />
  return (
    <div className={`ds-callout ds-callout--${tone}`} role={alert ? 'alert' : undefined}>
      <span className="ds-callout__icon">{icon ?? fallback}</span>
      <div>
        <strong className="ds-callout__title">{title}</strong>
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

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (next: T) => void
  ariaLabel?: string
}) {
  return (
    <div className="cg-segmented" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? 'is-active' : ''}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function FrostedEmpty({
  label,
  ghost,
  action,
  icon,
}: {
  label: string
  ghost?: ReactNode
  action?: () => void
  icon?: ReactNode
}) {
  return (
    <div className="cg-frosted-wrap">
      {ghost && <div className="cg-frosted-ghost" aria-hidden="true">{ghost}</div>}
      <div className="cg-frosted-pill">
        {action ? (
          <button type="button" onClick={action}>
            {icon}
            <span>{label}</span>
          </button>
        ) : (
          <span>
            {icon}
            <span>{label}</span>
          </span>
        )}
      </div>
    </div>
  )
}

export function LollipopChart({
  points,
  color = C.lime,
}: {
  points: Array<{ label?: string; value: number | null }>
  color?: string
}) {
  const numeric = points.map((p) => (p.value == null ? 0 : Math.max(0, p.value)))
  const max = Math.max(...numeric, 1)
  return (
    <div className="cg-lollipop" aria-hidden="true">
      {points.map((point, index) => {
        const val = point.value == null ? 0 : Math.max(0, point.value)
        const heightPct = point.value == null ? 24 : Math.max(18, Math.round((val / max) * 100))
        return (
          <div className="cg-lollipop__col" key={`${point.label ?? index}-${index}`} title={point.label}>
            <div className="cg-lollipop__stem" style={{ height: `${heightPct}%` }}>
              <span
                className="cg-lollipop__dot"
                style={{ background: point.value == null ? C.n300 : color }}
              />
            </div>
            <span className="cg-lollipop__bar" />
            {point.label && <span className="cg-lollipop__label">{point.label}</span>}
          </div>
        )
      })}
    </div>
  )
}
