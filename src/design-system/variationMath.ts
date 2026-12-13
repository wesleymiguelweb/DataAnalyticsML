import type { DecimalString } from '../lib/format'

/**
 * Variação entre duas strings decimais da API, sem passar por `Number`.
 *
 * Os valores são lidos como inteiros escalados (BigInt) e a razão é arredondada em décimos:
 * relativa em décimos de percentual, pontos em décimos de ponto percentual.
 */

type Scaled = { units: bigint; scale: number }

function parseDecimal(value: string): Scaled | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match) return null
  const [, sign, whole, fraction = ''] = match
  const units = BigInt(`${whole}${fraction}`) * (sign === '-' ? -1n : 1n)
  return { units, scale: fraction.length }
}

function align(a: Scaled, b: Scaled): [bigint, bigint] {
  const scale = Math.max(a.scale, b.scale)
  return [a.units * 10n ** BigInt(scale - a.scale), b.units * 10n ** BigInt(scale - b.scale)]
}

/** Diferença atual − anterior, em décimos (de % na relativa; de p.p. em `points`). `null` sem comparação válida. */
export function variationTenths(
  current: DecimalString | null | undefined,
  previous: DecimalString | null | undefined,
  kind: 'relative' | 'points',
): number | null {
  if (current == null || previous == null) return null
  const cur = parseDecimal(current)
  const prev = parseDecimal(previous)
  if (!cur || !prev) return null
  const [c, p] = align(cur, prev)
  const diff = c - p
  if (kind === 'points') {
    const scale = Math.max(cur.scale, prev.scale)
    const numerator = diff * 10n
    const denominator = 10n ** BigInt(scale)
    return Number((numerator * 2n + (numerator < 0n ? -denominator : denominator)) / (2n * denominator))
  }
  if (p === 0n) return null
  const numerator = diff * 1000n
  const negative = (numerator < 0n) !== (p < 0n)
  const absNum = numerator < 0n ? -numerator : numerator
  const absDen = p < 0n ? -p : p
  const rounded = (absNum * 2n + absDen) / (2n * absDen)
  return Number(negative ? -rounded : rounded)
}
