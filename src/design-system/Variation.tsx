import type { DecimalString } from '../lib/format'
import { variationTenths } from './variationMath'

/**
 * Variação contra o período anterior, no formato das referências: seta, percentual (ou pontos
 * percentuais) e o rótulo do período de comparação.
 *
 * A conta vive em `variationMath` (inteiros escalados sobre as strings decimais da API). Sem período
 * anterior comparável (ausente ou base zero), não renderiza nada — variação inventada a partir de zero
 * seria um número falso.
 */
export function Variation({
  current,
  previous,
  kind = 'relative',
  inverse = false,
  suffix,
}: {
  current: DecimalString | null | undefined
  previous: DecimalString | null | undefined
  /** `relative`: variação percentual; `points`: diferença em pontos percentuais (para taxas). */
  kind?: 'relative' | 'points'
  /** Para gasto, ACOS e TACOS, subir é ruim: a cor inverte sem mudar a seta. */
  inverse?: boolean
  /** Período de comparação, ex.: "nov/2026". */
  suffix?: string
}) {
  const tenths = variationTenths(current, previous, kind)
  if (tenths == null) return null
  if (tenths === 0) {
    return (
      <span className="text-xs whitespace-nowrap text-muted">
        sem variação{suffix ? <> vs {suffix}</> : null}
      </span>
    )
  }
  const up = tenths > 0
  const good = inverse ? !up : up
  const magnitude = `${Math.floor(Math.abs(tenths) / 10)},${Math.abs(tenths) % 10}`
  return (
    <span
      className={`text-xs font-semibold whitespace-nowrap tabular ${good ? 'text-positive' : 'text-negative'}`}
      title={suffix ? `Comparação com ${suffix}` : undefined}
    >
      <span aria-hidden="true">{up ? '▲' : '▼'} </span>
      {magnitude}
      {kind === 'points' ? ' p.p.' : '%'}
      {suffix ? <span className="font-normal text-muted"> vs {suffix}</span> : null}
    </span>
  )
}
