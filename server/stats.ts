/**
 * Pure, zero-dependency statistical utilities for Mercado Livre seller analytics.
 * Designed to avoid acting on noise: every comparison reports sample size,
 * confidence interval, p-value approximation, and a plain-language PT-BR verdict.
 */

export type ProportionTestResult = {
  rate_before_pct: number | null
  rate_after_pct: number | null
  diff_pp: number | null
  relative_pct: number | null
  ci95_low_pp: number | null
  ci95_high_pp: number | null
  z_score: number | null
  p_value: number | null
  significant: boolean
  sample_ok: boolean
  min_sample_required: number
  verdict: 'improved' | 'worsened' | 'inconclusive' | 'insufficient_sample'
  verdict_pt: string
  explanation_pt: string
}

export type WilsonInterval = {
  rate_pct: number
  low_pct: number
  high_pct: number
  half_width_pp: number
}

export type MetricSnapshot = {
  value: number | null
  sample_size?: number | null
  conversions?: number | null
  period_from?: string | null
  period_to?: string | null
  source?: string | null
  captured_at?: string | null
  note?: string | null
}

export type SnapshotComparison = {
  before_value: number | null
  after_value: number | null
  delta_abs: number | null
  delta_pct: number | null
  direction: 'higher' | 'lower'
  outcome: 'improved' | 'worsened' | 'neutral' | 'inconclusive' | 'insufficient_sample' | 'incomplete'
  significant: boolean | null
  p_value: number | null
  ci95_low: number | null
  ci95_high: number | null
  sample_before: number | null
  sample_after: number | null
  verdict_pt: string
  explanation_pt: string
}

const MIN_TRIALS = 30
const MIN_EXPECTED_CELL = 5

/** Standard normal CDF using Abramowitz & Stegun error function approximation (max error ~1.5e-7). */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x)
  return 0.5 * (1 + sign * erf)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

/** Wilson 95% score confidence interval for a binomial proportion (returned in percentage points 0..100). */
export function wilsonInterval(successes: number, trials: number, z = 1.959963984540054): WilsonInterval | null {
  if (!Number.isFinite(successes) || !Number.isFinite(trials) || trials <= 0 || successes < 0 || successes > trials) {
    return null
  }
  const p = successes / trials
  const z2 = z * z
  const denom = 1 + z2 / trials
  const center = (p + z2 / (2 * trials)) / denom
  const half = (z / denom) * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))
  const low = Math.max(0, center - half) * 100
  const high = Math.min(1, center + half) * 100
  return {
    rate_pct: round2(p * 100),
    low_pct: round2(low),
    high_pct: round2(high),
    half_width_pp: round2(((high - low) / 2)),
  }
}

/**
 * Two-proportion z-test comparing Before (x1/n1) vs After (x2/n2).
 * `direction` defines whether a higher rate is better ('higher', e.g. conversion/CTR)
 * or a lower rate is better ('lower', e.g. cancellation/return/ACOS).
 */
export function proportionZTest(
  x1: number,
  n1: number,
  x2: number,
  n2: number,
  direction: 'higher' | 'lower' = 'higher',
  alpha = 0.05,
): ProportionTestResult {
  if (
    !Number.isFinite(x1) || !Number.isFinite(n1) ||
    !Number.isFinite(x2) || !Number.isFinite(n2) ||
    n1 <= 0 || n2 <= 0 || x1 < 0 || x2 < 0 || x1 > n1 || x2 > n2
  ) {
    return {
      rate_before_pct: null,
      rate_after_pct: null,
      diff_pp: null,
      relative_pct: null,
      ci95_low_pp: null,
      ci95_high_pp: null,
      z_score: null,
      p_value: null,
      significant: false,
      sample_ok: false,
      min_sample_required: MIN_TRIALS,
      verdict: 'insufficient_sample',
      verdict_pt: 'Dados inválidos ou amostra vazia',
      explanation_pt: 'Informe contagens não negativas com total maior que zero nos dois períodos.',
    }
  }

  const p1 = x1 / n1
  const p2 = x2 / n2
  const diff = p2 - p1
  const diffPp = round2(diff * 100)
  const relPct = p1 > 0 ? round2((diff / p1) * 100) : null

  // Unpooled standard error for 95% confidence interval
  const seUnpooled = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2)
  const zCrit = 1.959963984540054
  const ciLowPp = round2((diff - zCrit * seUnpooled) * 100)
  const ciHighPp = round2((diff + zCrit * seUnpooled) * 100)

  const pooled = (x1 + x2) / (n1 + n2)
  const minExpected = Math.min(n1 * pooled, n1 * (1 - pooled), n2 * pooled, n2 * (1 - pooled))
  const sampleOk = n1 >= MIN_TRIALS && n2 >= MIN_TRIALS && (minExpected >= MIN_EXPECTED_CELL || (x1 === 0 && x2 === 0))

  if (!sampleOk) {
    return {
      rate_before_pct: round2(p1 * 100),
      rate_after_pct: round2(p2 * 100),
      diff_pp: diffPp,
      relative_pct: relPct,
      ci95_low_pp: ciLowPp,
      ci95_high_pp: ciHighPp,
      z_score: null,
      p_value: null,
      significant: false,
      sample_ok: false,
      min_sample_required: MIN_TRIALS,
      verdict: 'insufficient_sample',
      verdict_pt: 'Amostra insuficiente',
      explanation_pt: `Aguarde mais volume antes de decidir (mín. ${MIN_TRIALS} ocorrências por período e ao menos ${MIN_EXPECTED_CELL} eventos esperados).`,
    }
  }

  const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2))
  if (sePooled === 0) {
    return {
      rate_before_pct: round2(p1 * 100),
      rate_after_pct: round2(p2 * 100),
      diff_pp: 0,
      relative_pct: 0,
      ci95_low_pp: 0,
      ci95_high_pp: 0,
      z_score: 0,
      p_value: 1,
      significant: false,
      sample_ok: true,
      min_sample_required: MIN_TRIALS,
      verdict: 'inconclusive',
      verdict_pt: 'Sem mudança observada',
      explanation_pt: 'As duas amostras tiveram exatamente a mesma taxa.',
    }
  }

  const zScore = diff / sePooled
  const pVal = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(zScore)))))
  const significant = pVal < alpha
  const isPositiveMove = direction === 'higher' ? diff > 0 : diff < 0

  if (!significant) {
    return {
      rate_before_pct: round2(p1 * 100),
      rate_after_pct: round2(p2 * 100),
      diff_pp: diffPp,
      relative_pct: relPct,
      ci95_low_pp: ciLowPp,
      ci95_high_pp: ciHighPp,
      z_score: round2(zScore),
      p_value: round4(pVal),
      significant: false,
      sample_ok: true,
      min_sample_required: MIN_TRIALS,
      verdict: 'inconclusive',
      verdict_pt: 'Inconclusivo — pode ser variação normal',
      explanation_pt: `Diferença de ${diffPp > 0 ? '+' : ''}${diffPp} p.p. (IC 95%: ${ciLowPp} a ${ciHighPp} p.p.) não atingiu significância estatística (p = ${round4(pVal)}).`,
    }
  }

  return {
    rate_before_pct: round2(p1 * 100),
    rate_after_pct: round2(p2 * 100),
    diff_pp: diffPp,
    relative_pct: relPct,
    ci95_low_pp: ciLowPp,
    ci95_high_pp: ciHighPp,
    z_score: round2(zScore),
    p_value: round4(pVal),
    significant: true,
    sample_ok: true,
    min_sample_required: MIN_TRIALS,
    verdict: isPositiveMove ? 'improved' : 'worsened',
    verdict_pt: isPositiveMove ? 'Diferença provável (melhora)' : 'Diferença provável (piora)',
    explanation_pt: `Mudança de ${diffPp > 0 ? '+' : ''}${diffPp} p.p. com 95% de confiança entre ${ciLowPp} e ${ciHighPp} p.p. (p = ${round4(pVal)}).`,
  }
}

/** Compares a Before and After GrowthAction snapshot safely. */
export function compareMetricSnapshot(
  before: MetricSnapshot | null | undefined,
  after: MetricSnapshot | null | undefined,
  direction: 'higher' | 'lower' = 'higher',
  unit: 'currency' | 'percent' | 'multiple' | 'count' | 'days' = 'currency',
): SnapshotComparison {
  const bVal = before?.value ?? null
  const aVal = after?.value ?? null
  if (bVal === null || aVal === null) {
    return {
      before_value: bVal,
      after_value: aVal,
      delta_abs: null,
      delta_pct: null,
      direction,
      outcome: 'incomplete',
      significant: null,
      p_value: null,
      ci95_low: null,
      ci95_high: null,
      sample_before: before?.sample_size ?? null,
      sample_after: after?.sample_size ?? null,
      verdict_pt: aVal === null ? 'Aguardando medição (Depois)' : 'Sem linha de base (Antes)',
      explanation_pt: aVal === null
        ? 'Registre o resultado após executar a ação para calcular o retorno.'
        : 'Informe o valor anterior para medir a variação real.',
    }
  }

  const deltaAbs = round2(aVal - bVal)
  const deltaPct = bVal !== 0 ? round2((deltaAbs / Math.abs(bVal)) * 100) : null

  // If unit is percent and both snapshots carry conversion/sample counts, run full proportion z-test
  if (
    unit === 'percent' &&
    before?.conversions != null && before?.sample_size != null &&
    after?.conversions != null && after?.sample_size != null
  ) {
    const z = proportionZTest(
      before.conversions,
      before.sample_size,
      after.conversions,
      after.sample_size,
      direction,
    )
    return {
      before_value: bVal,
      after_value: aVal,
      delta_abs: deltaAbs,
      delta_pct: deltaPct,
      direction,
      outcome: z.verdict,
      significant: z.significant,
      p_value: z.p_value,
      ci95_low: z.ci95_low_pp,
      ci95_high: z.ci95_high_pp,
      sample_before: before.sample_size,
      sample_after: after.sample_size,
      verdict_pt: z.verdict_pt,
      explanation_pt: z.explanation_pt,
    }
  }

  if (deltaAbs === 0) {
    return {
      before_value: bVal,
      after_value: aVal,
      delta_abs: 0,
      delta_pct: 0,
      direction,
      outcome: 'neutral',
      significant: false,
      p_value: null,
      ci95_low: null,
      ci95_high: null,
      sample_before: before?.sample_size ?? null,
      sample_after: after?.sample_size ?? null,
      verdict_pt: 'Sem alteração no indicador',
      explanation_pt: 'O valor medido permaneceu igual à linha de base.',
    }
  }

  const sampleLow =
    (before?.sample_size != null && before.sample_size < 10) ||
    (after?.sample_size != null && after.sample_size < 10)
  if (sampleLow) {
    return {
      before_value: bVal,
      after_value: aVal,
      delta_abs: deltaAbs,
      delta_pct: deltaPct,
      direction,
      outcome: 'insufficient_sample',
      significant: false,
      p_value: null,
      ci95_low: null,
      ci95_high: null,
      sample_before: before?.sample_size ?? null,
      sample_after: after?.sample_size ?? null,
      verdict_pt: 'Amostra pequena — trate como preliminar',
      explanation_pt: 'Poucos pedidos/eventos no período medido para confirmar tendência com segurança.',
    }
  }

  const improved = direction === 'higher' ? deltaAbs > 0 : deltaAbs < 0
  return {
    before_value: bVal,
    after_value: aVal,
    delta_abs: deltaAbs,
    delta_pct: deltaPct,
    direction,
    outcome: improved ? 'improved' : 'worsened',
    significant: null,
    p_value: null,
    ci95_low: null,
    ci95_high: null,
    sample_before: before?.sample_size ?? null,
    sample_after: after?.sample_size ?? null,
    verdict_pt: improved ? 'Melhora observada' : 'Queda observada',
    explanation_pt: deltaPct !== null
      ? `Variação de ${deltaPct > 0 ? '+' : ''}${deltaPct}% contra a linha de base.`
      : `Variação absoluta de ${deltaAbs > 0 ? '+' : ''}${deltaAbs}.`,
  }
}

/** Safe stock coverage in days from stock quantity and sales velocity. Returns null when velocity is missing or zero. */
export function daysOfStock(stock: number | null | undefined, unitsSold: number, daysInPeriod: number): number | null {
  if (stock == null || !Number.isFinite(stock) || stock < 0) return null
  if (!Number.isFinite(unitsSold) || unitsSold <= 0 || !Number.isFinite(daysInPeriod) || daysInPeriod <= 0) return null
  const daily = unitsSold / daysInPeriod
  if (daily <= 0) return null
  return round2(stock / daily)
}
