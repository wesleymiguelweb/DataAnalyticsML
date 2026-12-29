import { periodWeek } from './adsPeriods'
import type {
  AdsRow,
  CampaignPlacementRow,
  CampaignSummaryRow,
  ListingPerfRow,
  PromoRecRow,
  SalesLine,
  TopSalesRow,
  TrafficRow,
} from './mlParsers'
import type { mlStore } from './mlStore'

export type DataFrameSnapshot = ReturnType<typeof mlStore.getStateSnapshot>

export type ColumnDtype = 'currency' | 'percent' | 'count' | 'multiple' | 'date' | 'text' | 'score'

export type DataFrameKey =
  | 'by_month'
  | 'by_week'
  | 'by_listing'
  | 'vendas'
  | 'ads_anuncio'
  | 'campanhas'
  | 'ads_vendas'
  | 'trafego'
  | 'publicacoes'
  | 'evolucao'
  | 'top_vendas'
  | 'promocoes_sugeridas'

export const DATAFRAME_KEYS: readonly DataFrameKey[] = [
  'by_month',
  'by_week',
  'by_listing',
  'vendas',
  'ads_anuncio',
  'campanhas',
  'ads_vendas',
  'trafego',
  'publicacoes',
  'evolucao',
  'top_vendas',
  'promocoes_sugeridas',
] as const

export type ColumnSchema = {
  key: string
  label: string
  dtype: ColumnDtype
  additive?: boolean
  align: 'left' | 'right'
  description?: string
}

export type DfRow = Record<string, string | number | null>

export type MissingStat = {
  key: string
  label: string
  dtype: ColumnDtype
  missing: number
  missing_pct: string
}

export type PreprocessingReport = {
  dataset: DataFrameKey
  label: string
  grain: string
  kind: 'unified' | 'standardized'
  rows_in: number
  rows_out: number
  duplicates_removed: number
  total_cells: number
  null_cells: number
  completeness_pct: string | null
  outliers_total: number
  date_range: { from: string; to: string } | null
  missing_by_column: MissingStat[]
  columns: ColumnSchema[]
  notes: string[]
}

export type EdaColumnStat = {
  key: string
  label: string
  dtype: ColumnDtype
  additive: boolean
  n: number
  missing: number
  missing_pct: string
  sum: string | null
  mean: string | null
  median: string | null
  std: string | null
  min: string | null
  p25: string | null
  p75: string | null
  p90: string | null
  max: string | null
  iqr: string | null
  outlier_count: number
}

export type CorrelationCell = {
  x: string
  x_label: string
  y: string
  y_label: string
  n: number
  pearson_r: string | null
  spearman_rho: string | null
  strength: 'muito forte' | 'forte' | 'moderada' | 'fraca' | 'nula' | 'insuficiente'
  direction: 'positiva' | 'negativa' | 'neutra' | 'insuficiente'
}

export type RegressionModel = {
  id: string
  label: string
  dataset: DataFrameKey
  x_key: string
  x_label: string
  y_key: string
  y_label: string
  status: 'ok' | 'insufficient_data'
  n: number
  slope: string | null
  intercept: string | null
  r2: string | null
  pearson_r: string | null
  equation: string | null
  interpretation: string
}

export type TrendForecast = {
  status: 'ok' | 'insufficient_history'
  metric_label: string
  periods_used: number
  next_period: string | null
  last_period: string | null
  last_value: string | null
  projected_value: string | null
  band_low: string | null
  band_high: string | null
  slope_per_month: string | null
  r2: string | null
  rse: string | null
  direction: 'alta' | 'estavel' | 'queda' | 'insuficiente'
  note: string
}

export type WilsonInterval = {
  id: string
  label: string
  successes: number
  trials: number
  rate_pct: string | null
  ci_low_pct: string | null
  ci_high_pct: string | null
  margin_pp: string | null
  status: 'ok' | 'unavailable'
  note: string
}

export type ConcentrationStat = {
  id: string
  label: string
  dtype: ColumnDtype
  status: 'ok' | 'unavailable'
  total_entities: number
  entities_for_80pct: number
  pct_entities_for_80pct: string | null
  top1_share_pct: string | null
  top5_share_pct: string | null
  hhi: string | null
  classification: 'pulverizado' | 'moderado' | 'concentrado' | 'indisponivel'
  note: string
}

export type InsightItem = {
  id: string
  category: 'qualidade' | 'concentracao' | 'ads' | 'conversao' | 'tendencia' | 'correlacao'
  tone: 'positive' | 'info' | 'warning' | 'negative'
  headline: string
  evidence: string
  action: string
  source_vars: string[]
}

export type OutputVariable = {
  id: string
  group: 'base' | 'vendas' | 'ads' | 'qualidade' | 'modelagem'
  label: string
  value: string | null
  dtype: ColumnDtype
  status: 'ok' | 'partial' | 'unavailable'
  formula: string
  source: string
  n: number | null
  hint: string
  tone: 'neutral' | 'positive' | 'negative' | 'warning' | 'info'
}

type BuiltDataFrame = {
  key: DataFrameKey
  label: string
  grain: string
  kind: 'unified' | 'standardized'
  columns: ColumnSchema[]
  rows: DfRow[]
  preprocessing: PreprocessingReport
  eda: EdaColumnStat[]
}

export type DataFrameEdaPayload = {
  schema_version: string
  store_version: number
  period_independent: true
  generated_at: string
  active_batches: number
  total_rows_standardized: number
  total_duplicates_removed: number
  total_outliers_flagged: number
  global_completeness_pct: string | null
  date_range_global: { from: string; to: string } | null
  caveat: string
  variables: OutputVariable[]
  datasets: Array<{
    key: DataFrameKey
    label: string
    grain: string
    kind: 'unified' | 'standardized'
    rows_in: number
    rows_out: number
    duplicates_removed: number
    null_cells: number
    completeness_pct: string | null
    outliers_total: number
    date_range: { from: string; to: string } | null
    columns: ColumnSchema[]
    missing_by_column: MissingStat[]
    eda: EdaColumnStat[]
    notes: string[]
  }>
  correlations: {
    by_month: { dataset: 'by_month'; n_max: number; variables: Array<{ key: string; label: string }>; pairs: CorrelationCell[] }
    by_listing: { dataset: 'by_listing'; n_max: number; variables: Array<{ key: string; label: string }>; pairs: CorrelationCell[] }
  }
  models: {
    regressions: RegressionModel[]
    trend_forecast: TrendForecast
    wilson_intervals: WilsonInterval[]
    concentration: ConcentrationStat[]
  }
  insights: InsightItem[]
}

export type DataFrameStatusSummary = {
  store_version: number
  schema_version: string
  period_independent: true
  total_rows_standardized: number
  total_duplicates_removed: number
  global_completeness_pct: string | null
  unified_datasets: {
    by_month: number
    by_week: number
    by_listing: number
  }
  variables_count: number
  insights_count: number
  generated_at: string
}

const SCHEMA_VERSION = '2.0.0'

// --- Numeric helpers ---

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function fmtDec(v: number | null | undefined, digits = 2): string | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null
  return v.toFixed(digits)
}

function fmtInt(v: number | null | undefined): string | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null
  return String(Math.round(v))
}

function fmtByDtype(v: number | null | undefined, dtype: ColumnDtype): string | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null
  if (dtype === 'count') return fmtInt(v)
  if (dtype === 'currency' || dtype === 'percent' || dtype === 'multiple' || dtype === 'score') return fmtDec(v, 2)
  return fmtDec(v, 4)
}

function parseMaybeNumber(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

function mean(vals: number[]): number | null {
  if (vals.length === 0) return null
  let s = 0
  for (const v of vals) s += v
  return s / vals.length
}

function sampleStd(vals: number[], avg: number): number | null {
  if (vals.length < 2) return null
  let sq = 0
  for (const v of vals) {
    const d = v - avg
    sq += d * d
  }
  return Math.sqrt(sq / (vals.length - 1))
}

function weekStartMonday(isoDate: string): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10)
  const dow = dt.getUTCDay()
  const shift = dow === 0 ? -6 : 1 - dow
  dt.setUTCDate(dt.getUTCDate() + shift)
  return dt.toISOString().slice(0, 10)
}

function nextMonthKey(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  if (m === 12) return `${y + 1}-01`
  return `${y}-${String(m + 1).padStart(2, '0')}`
}

function normalizeKey(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function minMaxDate(dates: Array<string | null | undefined>): { from: string; to: string } | null {
  let min: string | null = null
  let max: string | null = null
  for (const d of dates) {
    if (!d || d.length < 7) continue
    const norm = d.length === 7 ? `${d}-01` : d.slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(norm)) continue
    if (!min || norm < min) min = norm
    if (!max || norm > max) max = norm
  }
  return min && max ? { from: min, to: max } : null
}

function ranks(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v)
  const out = new Array<number>(values.length)
  let i = 0
  while (i < indexed.length) {
    let j = i
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) j += 1
    const avgRank = (i + j) / 2 + 1
    for (let k = i; k <= j; k += 1) out[indexed[k].i] = avgRank
    i = j + 1
  }
  return out
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 3 || n !== ys.length) return null
  const mx = mean(xs)
  const my = mean(ys)
  if (mx === null || my === null) return null
  let num = 0
  let dx2 = 0
  let dy2 = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    num += dx * dy
    dx2 += dx * dx
    dy2 += dy * dy
  }
  const denom = Math.sqrt(dx2 * dy2)
  if (denom === 0 || !Number.isFinite(denom)) return null
  return Math.max(-1, Math.min(1, num / denom))
}

function spearman(xs: number[], ys: number[]): number | null {
  if (xs.length < 3 || xs.length !== ys.length) return null
  return pearson(ranks(xs), ranks(ys))
}

function strengthOf(r: number | null): CorrelationCell['strength'] {
  if (r === null) return 'insuficiente'
  const a = Math.abs(r)
  if (a >= 0.85) return 'muito forte'
  if (a >= 0.65) return 'forte'
  if (a >= 0.35) return 'moderada'
  if (a >= 0.15) return 'fraca'
  return 'nula'
}

function directionOf(r: number | null): CorrelationCell['direction'] {
  if (r === null) return 'insuficiente'
  if (r >= 0.15) return 'positiva'
  if (r <= -0.15) return 'negativa'
  return 'neutra'
}

function wilson95(id: string, label: string, successes: number, trials: number, note: string): WilsonInterval {
  if (trials <= 0) {
    return {
      id,
      label,
      successes: 0,
      trials: 0,
      rate_pct: null,
      ci_low_pct: null,
      ci_high_pct: null,
      margin_pp: null,
      status: 'unavailable',
      note: 'Sem denominador válido na base importada.',
    }
  }
  const z = 1.96
  const p = Math.max(0, Math.min(1, successes / trials))
  const denom = 1 + (z * z) / trials
  const center = (p + (z * z) / (2 * trials)) / denom
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * trials)) / trials)) / denom
  const low = Math.max(0, (center - half) * 100)
  const high = Math.min(100, (center + half) * 100)
  return {
    id,
    label,
    successes: Math.round(successes),
    trials: Math.round(trials),
    rate_pct: fmtDec(p * 100, 2),
    ci_low_pct: fmtDec(low, 2),
    ci_high_pct: fmtDec(high, 2),
    margin_pp: fmtDec((high - low) / 2, 2),
    status: 'ok',
    note,
  }
}

function buildOls(
  id: string,
  label: string,
  dataset: DataFrameKey,
  rows: DfRow[],
  xKey: string,
  xLabel: string,
  yKey: string,
  yLabel: string,
): RegressionModel {
  const xs: number[] = []
  const ys: number[] = []
  for (const r of rows) {
    const xv = parseMaybeNumber(r[xKey])
    const yv = parseMaybeNumber(r[yKey])
    if (xv !== null && yv !== null) {
      xs.push(xv)
      ys.push(yv)
    }
  }
  const n = xs.length
  if (n < 3) {
    return {
      id,
      label,
      dataset,
      x_key: xKey,
      x_label: xLabel,
      y_key: yKey,
      y_label: yLabel,
      status: 'insufficient_data',
      n,
      slope: null,
      intercept: null,
      r2: null,
      pearson_r: null,
      equation: null,
      interpretation: `Apenas ${n} observação(ões) pareadas; mínimo de 3 para regressão linear.`,
    }
  }
  const mx = mean(xs)!
  const my = mean(ys)!
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    sxx += dx * dx
    sxy += dx * dy
    syy += dy * dy
  }
  if (sxx === 0 || syy === 0) {
    return {
      id,
      label,
      dataset,
      x_key: xKey,
      x_label: xLabel,
      y_key: yKey,
      y_label: yLabel,
      status: 'insufficient_data',
      n,
      slope: null,
      intercept: null,
      r2: null,
      pearson_r: null,
      equation: null,
      interpretation: 'Variância zero em uma das variáveis; regressão não estimável.',
    }
  }
  const slope = sxy / sxx
  const intercept = my - slope * mx
  const r = sxy / Math.sqrt(sxx * syy)
  const r2 = Math.max(0, Math.min(1, r * r))
  const sign = intercept >= 0 ? '+' : '−'
  const equation = `ŷ = ${slope.toFixed(2)}·x ${sign} ${Math.abs(intercept).toFixed(2)}`
  const pctExplained = (r2 * 100).toFixed(1)
  const interpretation =
    `Em n=${n}, cada +1 unidade em ${xLabel} associa-se a ${slope >= 0 ? '+' : ''}${slope.toFixed(2)} em ${yLabel} (R² = ${pctExplained}%). Associação estatística não comprova causalidade.`
  return {
    id,
    label,
    dataset,
    x_key: xKey,
    x_label: xLabel,
    y_key: yKey,
    y_label: yLabel,
    status: 'ok',
    n,
    slope: fmtDec(slope, 4),
    intercept: fmtDec(intercept, 2),
    r2: fmtDec(r2 * 100, 2),
    pearson_r: fmtDec(r, 4),
    equation,
    interpretation,
  }
}

function buildTrendForecast(byMonthRows: DfRow[]): TrendForecast {
  const series: Array<{ period: string; value: number }> = []
  for (const row of byMonthRows) {
    const p = typeof row.month === 'string' ? row.month : null
    const v = parseMaybeNumber(row.gross_ml)
    if (p && v !== null && v > 0) series.push({ period: p, value: v })
  }
  series.sort((a, b) => a.period.localeCompare(b.period))
  if (series.length < 3) {
    return {
      status: 'insufficient_history',
      metric_label: 'Faturamento bruto ML (mensal)',
      periods_used: series.length,
      last_period: series.at(-1)?.period ?? null,
      next_period: series.at(-1) ? nextMonthKey(series.at(-1)!.period) : null,
      last_value: series.at(-1) ? fmtDec(series.at(-1)!.value, 2) : null,
      projected_value: null,
      band_low: null,
      band_high: null,
      slope_per_month: null,
      r2: null,
      rse: null,
      direction: 'insuficiente',
      note: `Apenas ${series.length} mês(es) com venda bruta válida; mínimo de 3 meses para projetar tendência.`,
    }
  }
  const n = series.length
  const xs = series.map((_, i) => i)
  const ys = series.map((s) => s.value)
  const mx = mean(xs)!
  const my = mean(ys)!
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    sxx += dx * dx
    sxy += dx * dy
    syy += dy * dy
  }
  const slope = sxx > 0 ? sxy / sxx : 0
  const intercept = my - slope * mx
  let sse = 0
  for (let i = 0; i < n; i += 1) {
    const pred = intercept + slope * xs[i]
    const err = ys[i] - pred
    sse += err * err
  }
  const r2 = syy > 0 ? Math.max(0, Math.min(1, 1 - sse / syy)) : 0
  const dof = Math.max(1, n - 2)
  const rse = Math.sqrt(sse / dof)
  const nextX = n
  const proj = Math.max(0, intercept + slope * nextX)
  const bandHalf = 1.96 * rse
  const last = series[n - 1]
  const relSlope = my > 0 ? slope / my : 0
  const direction: TrendForecast['direction'] =
    relSlope > 0.02 ? 'alta' : relSlope < -0.02 ? 'queda' : 'estavel'
  return {
    status: 'ok',
    metric_label: 'Faturamento bruto ML (mensal)',
    periods_used: n,
    last_period: last.period,
    next_period: nextMonthKey(last.period),
    last_value: fmtDec(last.value, 2),
    projected_value: fmtDec(proj, 2),
    band_low: fmtDec(Math.max(0, proj - bandHalf), 2),
    band_high: fmtDec(proj + bandHalf, 2),
    slope_per_month: fmtDec(slope, 2),
    r2: fmtDec(r2 * 100, 2),
    rse: fmtDec(rse, 2),
    direction,
    note: `Regressão linear temporal sobre ${n} mês(es) completos/ativos. Faixa de ±1,96·RSE assume estacionariedade de erro; meses parciais podem puxar a inclinação.`,
  }
}

function buildConcentration(
  id: string,
  label: string,
  dtype: ColumnDtype,
  rows: DfRow[],
  valueKey: string,
): ConcentrationStat {
  const vals: number[] = []
  let total = 0
  for (const r of rows) {
    const v = parseMaybeNumber(r[valueKey])
    if (v !== null && v > 0) {
      vals.push(v)
      total += v
    }
  }
  if (vals.length === 0 || total <= 0) {
    return {
      id,
      label,
      dtype,
      status: 'unavailable',
      total_entities: 0,
      entities_for_80pct: 0,
      pct_entities_for_80pct: null,
      top1_share_pct: null,
      top5_share_pct: null,
      hhi: null,
      classification: 'indisponivel',
      note: 'Sem valores positivos suficientes para medir concentração.',
    }
  }
  vals.sort((a, b) => b - a)
  let acc = 0
  let count80 = 0
  let hhi = 0
  for (const v of vals) {
    const share = v / total
    hhi += (share * 100) * (share * 100)
    if (acc < 0.8) {
      acc += share
      count80 += 1
    }
  }
  const top1 = (vals[0] / total) * 100
  const top5 = (vals.slice(0, 5).reduce((s, v) => s + v, 0) / total) * 100
  const pct80 = (count80 / vals.length) * 100
  const classification: ConcentrationStat['classification'] =
    hhi >= 2500 ? 'concentrado' : hhi >= 1500 ? 'moderado' : 'pulverizado'
  return {
    id,
    label,
    dtype,
    status: 'ok',
    total_entities: vals.length,
    entities_for_80pct: count80,
    pct_entities_for_80pct: fmtDec(pct80, 1),
    top1_share_pct: fmtDec(top1, 1),
    top5_share_pct: fmtDec(top5, 1),
    hhi: fmtInt(hhi),
    classification,
    note: `${count80} de ${vals.length} itens (${pct80.toFixed(1)}%) concentram 80% do total. HHI = ${Math.round(hhi)} (${classification}).`,
  }
}

// --- Core dataset builder (Preprocessing + EDA) ---

function finalizeDataFrame(params: {
  key: DataFrameKey
  label: string
  grain: string
  kind: 'unified' | 'standardized'
  columns: ColumnSchema[]
  rowsIn: number
  duplicatesRemoved: number
  rows: DfRow[]
  dateField?: string
  notes?: string[]
}): BuiltDataFrame {
  const { key, label, grain, kind, columns, rowsIn, duplicatesRemoved, rows, dateField, notes = [] } = params
  const rowsOut = rows.length
  const totalCells = rowsOut * columns.length
  let nullCells = 0
  let outliersTotal = 0
  const missingByColumn: MissingStat[] = []
  const eda: EdaColumnStat[] = []

  for (const col of columns) {
    let missing = 0
    const numericVals: number[] = []
    for (const r of rows) {
      const val = r[col.key]
      if (val === null || val === undefined || val === '') {
        missing += 1
        nullCells += 1
      } else if (col.dtype !== 'text' && col.dtype !== 'date') {
        const parsed = parseMaybeNumber(val)
        if (parsed === null) {
          missing += 1
          nullCells += 1
        } else {
          numericVals.push(parsed)
        }
      }
    }
    const missingPct = rowsOut > 0 ? (missing / rowsOut) * 100 : 0
    missingByColumn.push({
      key: col.key,
      label: col.label,
      dtype: col.dtype,
      missing,
      missing_pct: fmtDec(missingPct, 1) ?? '0.0',
    })

    if (col.dtype !== 'text' && col.dtype !== 'date' && numericVals.length > 0) {
      const sorted = [...numericVals].sort((a, b) => a - b)
      const q1 = quantile(sorted, 0.25)
      const med = quantile(sorted, 0.5)
      const q3 = quantile(sorted, 0.75)
      const p90 = quantile(sorted, 0.9)
      const avg = mean(numericVals)
      const sd = avg !== null ? sampleStd(numericVals, avg) : null
      const iqr = q1 !== null && q3 !== null ? q3 - q1 : null
      let outlierCount = 0
      if (q1 !== null && q3 !== null && iqr !== null && iqr > 0) {
        const lo = q1 - 1.5 * iqr
        const hi = q3 + 1.5 * iqr
        for (const v of numericVals) {
          if (v < lo || v > hi) outlierCount += 1
        }
      }
      outliersTotal += outlierCount
      let sumVal: number | null = null
      if (col.additive) {
        sumVal = 0
        for (const v of numericVals) sumVal += v
      }
      eda.push({
        key: col.key,
        label: col.label,
        dtype: col.dtype,
        additive: Boolean(col.additive),
        n: numericVals.length,
        missing,
        missing_pct: fmtDec(missingPct, 1) ?? '0.0',
        sum: sumVal !== null ? fmtByDtype(sumVal, col.dtype) : null,
        mean: fmtByDtype(avg, col.dtype),
        median: fmtByDtype(med, col.dtype),
        std: fmtByDtype(sd, col.dtype),
        min: fmtByDtype(sorted[0], col.dtype),
        p25: fmtByDtype(q1, col.dtype),
        p75: fmtByDtype(q3, col.dtype),
        p90: fmtByDtype(p90, col.dtype),
        max: fmtByDtype(sorted[sorted.length - 1], col.dtype),
        iqr: fmtByDtype(iqr, col.dtype),
        outlier_count: outlierCount,
      })
    }
  }

  const completeness = totalCells > 0 ? ((totalCells - nullCells) / totalCells) * 100 : null
  const dateRange = dateField ? minMaxDate(rows.map((r) => (typeof r[dateField] === 'string' ? (r[dateField] as string) : null))) : null

  return {
    key,
    label,
    grain,
    kind,
    columns,
    rows,
    preprocessing: {
      dataset: key,
      label,
      grain,
      kind,
      rows_in: rowsIn,
      rows_out: rowsOut,
      duplicates_removed: duplicatesRemoved,
      total_cells: totalCells,
      null_cells: nullCells,
      completeness_pct: fmtDec(completeness, 1),
      outliers_total: outliersTotal,
      date_range: dateRange,
      missing_by_column: missingByColumn,
      columns,
      notes,
    },
    eda,
  }
}

function buildCorrelationBlock<T extends 'by_month' | 'by_listing'>(
  dataset: T,
  rows: DfRow[],
  vars: Array<{ key: string; label: string }>,
): { dataset: T; n_max: number; variables: Array<{ key: string; label: string }>; pairs: CorrelationCell[] } {
  const pairs: CorrelationCell[] = []
  let nMax = 0
  for (let i = 0; i < vars.length; i += 1) {
    for (let j = i + 1; j < vars.length; j += 1) {
      const a = vars[i]
      const b = vars[j]
      const xs: number[] = []
      const ys: number[] = []
      for (const r of rows) {
        const xv = parseMaybeNumber(r[a.key])
        const yv = parseMaybeNumber(r[b.key])
        if (xv !== null && yv !== null) {
          xs.push(xv)
          ys.push(yv)
        }
      }
      if (xs.length > nMax) nMax = xs.length
      const pr = pearson(xs, ys)
      const sr = spearman(xs, ys)
      pairs.push({
        x: a.key,
        x_label: a.label,
        y: b.key,
        y_label: b.label,
        n: xs.length,
        pearson_r: fmtDec(pr, 3),
        spearman_rho: fmtDec(sr, 3),
        strength: strengthOf(pr),
        direction: directionOf(pr),
      })
    }
  }
  return { dataset, n_max: nMax, variables: vars, pairs }
}

// --- Full DataFrame pipeline builder (memoized by store.version) ---

type CachedPipeline = {
  storeVersion: number
  payload: DataFrameEdaPayload
  frames: Map<DataFrameKey, BuiltDataFrame>
}

let cached: CachedPipeline | null = null

function dedupeSales(lines: SalesLine[]): { unique: SalesLine[]; dupes: number } {
  const seen = new Set<string>()
  const out: SalesLine[] = []
  let dupes = 0
  for (const l of lines) {
    const k = `${l.order_number}|${l.listing_id ?? ''}|${l.sku ?? ''}|${l.order_date}`
    if (seen.has(k)) {
      dupes += 1
      continue
    }
    seen.add(k)
    out.push(l)
  }
  return { unique: out, dupes }
}

function dedupeAds(rows: AdsRow[]): { unique: AdsRow[]; dupes: number } {
  const seen = new Set<string>()
  const out: AdsRow[] = []
  let dupes = 0
  for (const r of rows) {
    if (!r.has_activity) continue
    const k = `${r.period_start}|${r.period_end}|${normalizeKey(r.campaign)}|${r.ad_id}`
    if (seen.has(k)) {
      dupes += 1
      continue
    }
    seen.add(k)
    out.push(r)
  }
  return { unique: out, dupes }
}

function dedupeTraffic(rows: TrafficRow[]): { unique: TrafficRow[]; dupes: number } {
  const seen = new Set<string>()
  const out: TrafficRow[] = []
  let dupes = 0
  for (const r of rows) {
    const k = `${r.grain}|${r.period_date}`
    if (seen.has(k)) {
      dupes += 1
      continue
    }
    seen.add(k)
    out.push(r)
  }
  return { unique: out, dupes }
}

function dedupeListingPerf(rows: ListingPerfRow[]): { unique: ListingPerfRow[]; dupes: number } {
  const seen = new Set<string>()
  const out: ListingPerfRow[] = []
  let dupes = 0
  for (const r of rows) {
    const k = `${r.period_start}|${r.period_end}|${r.listing_id}|${r.variation ?? ''}`
    if (seen.has(k)) {
      dupes += 1
      continue
    }
    seen.add(k)
    out.push(r)
  }
  return { unique: out, dupes }
}

function dedupeCampaignSummary(rows: CampaignSummaryRow[]): { unique: CampaignSummaryRow[]; dupes: number } {
  const seen = new Set<string>()
  const out: CampaignSummaryRow[] = []
  let dupes = 0
  for (const r of rows) {
    const k = `${normalizeKey(r.campaign)}|${r.week_from}|${r.week_to}`
    if (seen.has(k)) {
      dupes += 1
      continue
    }
    seen.add(k)
    out.push(r)
  }
  return { unique: out, dupes }
}

function dedupeCampaignPlacement(rows: CampaignPlacementRow[]): { unique: CampaignPlacementRow[]; dupes: number } {
  const seen = new Set<string>()
  const out: CampaignPlacementRow[] = []
  let dupes = 0
  for (const r of rows) {
    const k = `${normalizeKey(r.campaign)}|${r.week_from}|${r.week_to}|${normalizeKey(r.page)}|${normalizeKey(r.placement)}`
    if (seen.has(k)) {
      dupes += 1
      continue
    }
    seen.add(k)
    out.push(r)
  }
  return { unique: out, dupes }
}

function buildPipeline(snapshot: DataFrameSnapshot): CachedPipeline {
  const storeVersion = (snapshot as { version?: number }).version ?? 0
  if (cached && cached.storeVersion === storeVersion) {
    return cached
  }

  const frames = new Map<DataFrameKey, BuiltDataFrame>()

  // 1. Standardized base DataFrames (independent of UI period filter)
  const salesDedup = dedupeSales(snapshot.salesLines)
  const adsDedup = dedupeAds(snapshot.adsRows)
  const trafficDedup = dedupeTraffic(snapshot.trafficRows)
  const listingDedup = dedupeListingPerf(snapshot.listingPerfRows)
  const campSumDedup = dedupeCampaignSummary(snapshot.campaignSummaryRows)
  const campPlaceDedup = dedupeCampaignPlacement(snapshot.campaignPlacementRows)
  const bizMonths = snapshot.businessRows.filter((r) => r.row_kind === 'month')

  // --- vendas ---
  const vendasCols: ColumnSchema[] = [
    { key: 'order_date', label: 'Data', dtype: 'date', align: 'left' },
    { key: 'order_number', label: 'Pedido', dtype: 'text', align: 'left' },
    { key: 'listing_id', label: 'Anúncio', dtype: 'text', align: 'left' },
    { key: 'sku', label: 'SKU', dtype: 'text', align: 'left' },
    { key: 'status_norm', label: 'Status', dtype: 'text', align: 'left' },
    { key: 'units', label: 'Unid.', dtype: 'count', additive: true, align: 'right' },
    { key: 'line_amount', label: 'Valor bruto', dtype: 'currency', additive: true, align: 'right' },
    { key: 'sale_fee', label: 'Tarifa', dtype: 'currency', additive: true, align: 'right' },
    { key: 'shipping_cost', label: 'Frete', dtype: 'currency', additive: true, align: 'right' },
    { key: 'refund_amount', label: 'Devolução', dtype: 'currency', additive: true, align: 'right' },
    { key: 'ml_total', label: 'Total ML', dtype: 'currency', additive: true, align: 'right' },
  ]
  const vendasRows: DfRow[] = salesDedup.unique.map((l) => ({
    order_date: l.order_date,
    order_number: l.order_number,
    listing_id: l.listing_id,
    sku: l.sku,
    status_norm: l.status_norm,
    units: l.units,
    line_amount: fmtDec(l.line_amount, 2),
    sale_fee: fmtDec(l.sale_fee, 2),
    shipping_cost: fmtDec(l.shipping_cost, 2),
    refund_amount: fmtDec(l.refund_amount, 2),
    ml_total: fmtDec(l.ml_total, 2),
  }))
  frames.set(
    'vendas',
    finalizeDataFrame({
      key: 'vendas',
      label: 'Vendas (itens)',
      grain: 'pedido × anúncio × SKU',
      kind: 'standardized',
      columns: vendasCols,
      rowsIn: snapshot.salesLines.length,
      duplicatesRemoved: salesDedup.dupes,
      rows: vendasRows,
      dateField: 'order_date',
      notes: ['Dados pessoais do comprador removidos na entrada; chaves deduplicadas por pedido, anúncio, SKU e data.'],
    }),
  )

  // --- ads_anuncio ---
  const adsCols: ColumnSchema[] = [
    { key: 'period_start', label: 'Início', dtype: 'date', align: 'left' },
    { key: 'campaign', label: 'Campanha', dtype: 'text', align: 'left' },
    { key: 'ad_id', label: 'Anúncio', dtype: 'text', align: 'left' },
    { key: 'impressions', label: 'Impressões', dtype: 'count', additive: true, align: 'right' },
    { key: 'clicks', label: 'Cliques', dtype: 'count', additive: true, align: 'right' },
    { key: 'spend', label: 'Investimento', dtype: 'currency', additive: true, align: 'right' },
    { key: 'attributed_revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'total_orders', label: 'Vendas Ads', dtype: 'count', additive: true, align: 'right' },
    { key: 'ctr_pct', label: 'CTR', dtype: 'percent', align: 'right' },
    { key: 'cpc', label: 'CPC', dtype: 'currency', align: 'right' },
    { key: 'acos_pct', label: 'ACOS', dtype: 'percent', align: 'right' },
    { key: 'roas', label: 'ROAS', dtype: 'multiple', align: 'right' },
  ]
  const adsDfRows: DfRow[] = adsDedup.unique.map((r) => ({
    period_start: r.period_start,
    campaign: r.campaign,
    ad_id: r.ad_id,
    impressions: r.impressions,
    clicks: r.clicks,
    spend: fmtDec(r.spend, 2),
    attributed_revenue: fmtDec(r.attributed_revenue, 2),
    total_orders: r.total_orders,
    ctr_pct: r.impressions > 0 ? fmtDec((r.clicks / r.impressions) * 100, 2) : null,
    cpc: r.clicks > 0 ? fmtDec(r.spend / r.clicks, 2) : null,
    acos_pct: r.attributed_revenue > 0 ? fmtDec((r.spend / r.attributed_revenue) * 100, 2) : null,
    roas: r.spend > 0 ? fmtDec(r.attributed_revenue / r.spend, 2) : null,
  }))
  frames.set(
    'ads_anuncio',
    finalizeDataFrame({
      key: 'ads_anuncio',
      label: 'Product Ads (anúncio)',
      grain: 'período × campanha × anúncio',
      kind: 'standardized',
      columns: adsCols,
      rowsIn: snapshot.adsRows.length,
      duplicatesRemoved: adsDedup.dupes,
      rows: adsDfRows,
      dateField: 'period_start',
      notes: ['Somente anúncios com atividade; razões (CTR, CPC, ACOS, ROAS) não são somadas diretamente em agregações.'],
    }),
  )

  // --- campanhas ---
  const usingSummary = campSumDedup.unique.length > 0
  const campCols: ColumnSchema[] = usingSummary
    ? [
        { key: 'week_from', label: 'Início do período', dtype: 'date', align: 'left' },
        { key: 'campaign', label: 'Campanha', dtype: 'text', align: 'left' },
        { key: 'impressions', label: 'Impressões', dtype: 'count', additive: true, align: 'right' },
        { key: 'clicks', label: 'Cliques', dtype: 'count', additive: true, align: 'right' },
        { key: 'spend', label: 'Investimento', dtype: 'currency', additive: true, align: 'right' },
        { key: 'revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
        { key: 'orders', label: 'Vendas', dtype: 'count', additive: true, align: 'right' },
        { key: 'roas', label: 'ROAS', dtype: 'multiple', align: 'right' },
      ]
    : [
        { key: 'week_from', label: 'Início do período', dtype: 'date', align: 'left' },
        { key: 'campaign', label: 'Campanha', dtype: 'text', align: 'left' },
        { key: 'placement', label: 'Espaço', dtype: 'text', align: 'left' },
        { key: 'impressions', label: 'Impressões', dtype: 'count', additive: true, align: 'right' },
        { key: 'clicks', label: 'Cliques', dtype: 'count', additive: true, align: 'right' },
        { key: 'spend', label: 'Investimento', dtype: 'currency', additive: true, align: 'right' },
        { key: 'revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
        { key: 'orders', label: 'Vendas', dtype: 'count', additive: true, align: 'right' },
        { key: 'roas', label: 'ROAS', dtype: 'multiple', align: 'right' },
      ]
  const campRows: DfRow[] = usingSummary
    ? campSumDedup.unique.map((r) => ({
        week_from: r.week_from,
        campaign: r.campaign,
        impressions: r.impressions,
        clicks: r.clicks,
        spend: fmtDec(r.spend, 2),
        revenue: fmtDec(r.revenue, 2),
        orders: r.orders,
        roas: r.spend > 0 ? fmtDec(r.revenue / r.spend, 2) : null,
      }))
    : campPlaceDedup.unique.map((r) => ({
        week_from: r.week_from,
        campaign: r.campaign,
        placement: r.placement,
        impressions: r.impressions,
        clicks: r.clicks,
        spend: fmtDec(r.spend, 2),
        revenue: fmtDec(r.revenue, 2),
        orders: r.orders,
        roas: r.spend > 0 ? fmtDec(r.revenue / r.spend, 2) : null,
      }))
  frames.set(
    'campanhas',
    finalizeDataFrame({
      key: 'campanhas',
      label: usingSummary ? 'Campanhas (resumo semanal)' : 'Campanhas (por espaço)',
      grain: usingSummary ? 'campanha × semana' : 'campanha × semana × espaço',
      kind: 'standardized',
      columns: campCols,
      rowsIn: usingSummary ? snapshot.campaignSummaryRows.length : snapshot.campaignPlacementRows.length,
      duplicatesRemoved: usingSummary ? campSumDedup.dupes : campPlaceDedup.dupes,
      rows: campRows,
      dateField: 'week_from',
      notes: [
        usingSummary
          ? 'Fonte principal: resumo semanal de campanhas (nunca somado com relatório por espaço para evitar duplicidade).'
          : 'Fonte principal: relatório semanal por espaço de exibição.',
      ],
    }),
  )

  // --- ads_vendas ---
  const adsSalesCols: ColumnSchema[] = [
    { key: 'period_start', label: 'Início', dtype: 'date', align: 'left' },
    { key: 'campaign_name', label: 'Campanha', dtype: 'text', align: 'left' },
    { key: 'sponsored_id', label: 'Patrocinado', dtype: 'text', align: 'left' },
    { key: 'sold_id', label: 'Vendido', dtype: 'text', align: 'left' },
    { key: 'same_listing', label: 'Mesmo anúncio', dtype: 'text', align: 'left' },
    { key: 'orders', label: 'Vendas', dtype: 'count', additive: true, align: 'right' },
    { key: 'revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
  ]
  const adsSalesDfRows: DfRow[] = snapshot.adsSalesRows.map((r) => ({
    period_start: r.period_start,
    campaign_name: r.campaign_name,
    sponsored_id: r.sponsored_id,
    sold_id: r.sold_id,
    same_listing: r.same_listing ? 'Sim' : 'Cruzada',
    orders: r.orders,
    revenue: fmtDec(r.revenue, 2),
  }))
  frames.set(
    'ads_vendas',
    finalizeDataFrame({
      key: 'ads_vendas',
      label: 'Vendas por publicidade',
      grain: 'patrocinado × vendido',
      kind: 'standardized',
      columns: adsSalesCols,
      rowsIn: snapshot.adsSalesRows.length,
      duplicatesRemoved: 0,
      rows: adsSalesDfRows,
      dateField: 'period_start',
      notes: ['Separa receita do próprio anúncio patrocinado de vendas cruzadas (halo).'],
    }),
  )

  // --- trafego ---
  const trafficCols: ColumnSchema[] = [
    { key: 'period_date', label: 'Data', dtype: 'date', align: 'left' },
    { key: 'grain', label: 'Grão', dtype: 'text', align: 'left' },
    { key: 'visits_unique', label: 'Visitas únicas', dtype: 'count', additive: true, align: 'right' },
    { key: 'sales_count', label: 'Vendas ML', dtype: 'count', additive: true, align: 'right' },
    { key: 'units', label: 'Unid.', dtype: 'count', additive: true, align: 'right' },
    { key: 'gross', label: 'Vendas brutas', dtype: 'currency', additive: true, align: 'right' },
    { key: 'conversion_pct', label: 'Conversão', dtype: 'percent', align: 'right' },
  ]
  const trafficDfRows: DfRow[] = trafficDedup.unique.map((r) => ({
    period_date: r.period_date,
    grain: r.grain === 'day' ? 'Dia' : 'Mês',
    visits_unique: r.visits_unique,
    sales_count: r.sales_count,
    units: r.units,
    gross: fmtDec(r.gross, 2),
    conversion_pct:
      r.visits_unique && r.visits_unique > 0 && r.sales_count !== null
        ? fmtDec((r.sales_count / r.visits_unique) * 100, 2)
        : null,
  }))
  frames.set(
    'trafego',
    finalizeDataFrame({
      key: 'trafego',
      label: 'Tráfego e visitas',
      grain: 'dia ou mês',
      kind: 'standardized',
      columns: trafficCols,
      rowsIn: snapshot.trafficRows.length,
      duplicatesRemoved: trafficDedup.dupes,
      rows: trafficDfRows,
      dateField: 'period_date',
    }),
  )

  // --- publicacoes ---
  const pubCols: ColumnSchema[] = [
    { key: 'period_start', label: 'Início', dtype: 'date', align: 'left' },
    { key: 'listing_id', label: 'Anúncio', dtype: 'text', align: 'left' },
    { key: 'sku', label: 'SKU', dtype: 'text', align: 'left' },
    { key: 'visits_unique', label: 'Visitas', dtype: 'count', additive: true, align: 'right' },
    { key: 'sales_count', label: 'Vendas', dtype: 'count', additive: true, align: 'right' },
    { key: 'units', label: 'Unid.', dtype: 'count', additive: true, align: 'right' },
    { key: 'gross', label: 'Vendas brutas', dtype: 'currency', additive: true, align: 'right' },
    { key: 'conversion_sales_pct', label: 'Conv. vendas', dtype: 'percent', align: 'right' },
  ]
  const pubDfRows: DfRow[] = listingDedup.unique.map((r) => ({
    period_start: r.period_start,
    listing_id: r.listing_id,
    sku: r.sku,
    visits_unique: r.visits_unique,
    sales_count: r.sales_count,
    units: r.units,
    gross: fmtDec(r.gross, 2),
    conversion_sales_pct: fmtDec(r.conversion_sales_pct, 2),
  }))
  frames.set(
    'publicacoes',
    finalizeDataFrame({
      key: 'publicacoes',
      label: 'Desempenho de publicações',
      grain: 'período × anúncio × variação',
      kind: 'standardized',
      columns: pubCols,
      rowsIn: snapshot.listingPerfRows.length,
      duplicatesRemoved: listingDedup.dupes,
      rows: pubDfRows,
      dateField: 'period_start',
    }),
  )

  // --- evolucao ---
  const evoCols: ColumnSchema[] = [
    { key: 'label', label: 'Mês', dtype: 'date', align: 'left' },
    { key: 'visits', label: 'Visitas', dtype: 'count', additive: true, align: 'right' },
    { key: 'unique_buyers', label: 'Compradores', dtype: 'count', additive: true, align: 'right' },
    { key: 'sales_count', label: 'Vendas', dtype: 'count', additive: true, align: 'right' },
    { key: 'gross', label: 'Vendas brutas', dtype: 'currency', additive: true, align: 'right' },
    { key: 'avg_ticket', label: 'Ticket médio', dtype: 'currency', align: 'right' },
    { key: 'conversion_pct', label: 'Conversão', dtype: 'percent', align: 'right' },
    { key: 'repurchase_pct', label: 'Recompra', dtype: 'percent', align: 'right' },
  ]
  const evoDfRows: DfRow[] = bizMonths.map((r) => ({
    label: r.label,
    visits: r.visits,
    unique_buyers: r.unique_buyers,
    sales_count: r.sales_count,
    gross: fmtDec(r.gross, 2),
    avg_ticket: fmtDec(r.avg_ticket, 2),
    conversion_pct: fmtDec(r.conversion_pct, 2),
    repurchase_pct: fmtDec(r.repurchase_pct, 2),
  }))
  frames.set(
    'evolucao',
    finalizeDataFrame({
      key: 'evolucao',
      label: 'Evolução do negócio',
      grain: 'mês',
      kind: 'standardized',
      columns: evoCols,
      rowsIn: bizMonths.length,
      duplicatesRemoved: 0,
      rows: evoDfRows,
      dateField: 'label',
    }),
  )

  // --- top_vendas ---
  const topSalesRaw: TopSalesRow[] = snapshot.topSalesRows ?? []
  const topSalesCols: ColumnSchema[] = [
    { key: 'captured_on', label: 'Data', dtype: 'date', align: 'left' },
    { key: 'seller', label: 'Seller', dtype: 'text', align: 'left' },
    { key: 'sku', label: 'SKU', dtype: 'text', align: 'left' },
    { key: 'description', label: 'Descrição', dtype: 'text', align: 'left' },
    { key: 'stock', label: 'Estoque', dtype: 'count', align: 'right' },
    { key: 'units', label: 'Qtde', dtype: 'count', additive: true, align: 'right' },
    { key: 'gross', label: 'Total', dtype: 'currency', additive: true, align: 'right' },
  ]
  const topSalesDfRows: DfRow[] = topSalesRaw.map((r) => ({
    captured_on: r.captured_on,
    seller: r.seller,
    sku: r.sku,
    description: r.description,
    stock: r.stock,
    units: r.units,
    gross: fmtDec(r.gross, 2),
  }))
  frames.set(
    'top_vendas',
    finalizeDataFrame({
      key: 'top_vendas',
      label: 'Top Vendas por SKU',
      grain: 'sku',
      kind: 'standardized',
      columns: topSalesCols,
      rowsIn: topSalesRaw.length,
      duplicatesRemoved: 0,
      rows: topSalesDfRows,
      dateField: 'captured_on',
      notes: ['Ranking por SKU com estoque atual. Usado para enriquecer produtos sem join por título.'],
    }),
  )

  // --- promocoes_sugeridas ---
  const promoRaw: PromoRecRow[] = snapshot.promoRecRows ?? []
  const promoCols: ColumnSchema[] = [
    { key: 'captured_on', label: 'Data', dtype: 'date', align: 'left' },
    { key: 'item_id', label: 'Anúncio (MLB)', dtype: 'text', align: 'left' },
    { key: 'raw_item_id', label: 'ID original', dtype: 'text', align: 'left' },
    { key: 'seller_amount', label: 'Valor vendedor', dtype: 'currency', align: 'right' },
  ]
  const promoDfRows: DfRow[] = promoRaw.map((r) => ({
    captured_on: r.captured_on,
    item_id: r.item_id,
    raw_item_id: r.raw_item_id,
    seller_amount: fmtDec(r.seller_amount, 2),
  }))
  frames.set(
    'promocoes_sugeridas',
    finalizeDataFrame({
      key: 'promocoes_sugeridas',
      label: 'Recomendações de Promoções',
      grain: 'anúncio (MLB)',
      kind: 'standardized',
      columns: promoCols,
      rowsIn: promoRaw.length,
      duplicatesRemoved: 0,
      rows: promoDfRows,
      dateField: 'captured_on',
      notes: ['Candidatos exportados da planilha de recomendações por rentabilidade do Mercado Livre.'],
    }),
  )

  // 2. Unified cross-dataset DataFrames (strictly pre-aggregated to same grain — zero fan-out)

  // --- by_month ---
  type MonthAgg = {
    salesOrders: Set<string>
    units: number
    grossMl: number
    hasSales: boolean
    cancelledVal: number
    returnedVal: number
    netValid: number
    adsSpend: number
    adsRev: number
    adsClicks: number
    adsImp: number
    adsOrders: number
    hasAds: boolean
    visits: number | null
    bizGross: number | null
    bizSales: number | null
    bizBuyers: number | null
    bizRepurchase: number | null
    bizCanceledVal: number | null
    bizReturnedVal: number | null
  }
  const monthMap = new Map<string, MonthAgg>()
  const ensureMonth = (ym: string): MonthAgg => {
    let e = monthMap.get(ym)
    if (!e) {
      e = {
        salesOrders: new Set<string>(),
        units: 0,
        grossMl: 0,
        hasSales: false,
        cancelledVal: 0,
        returnedVal: 0,
        netValid: 0,
        adsSpend: 0,
        adsRev: 0,
        adsClicks: 0,
        adsImp: 0,
        adsOrders: 0,
        hasAds: false,
        visits: null,
        bizGross: null,
        bizSales: null,
        bizBuyers: null,
        bizRepurchase: null,
        bizCanceledVal: null,
        bizReturnedVal: null,
      }
      monthMap.set(ym, e)
    }
    return e
  }

  for (const l of salesDedup.unique) {
    const e = ensureMonth(l.order_month)
    e.hasSales = true
    e.salesOrders.add(l.order_number)
    const amt = l.line_amount ?? 0
    e.grossMl += amt
    if (l.status_norm === 'cancelada') {
      e.cancelledVal += amt
    } else if (l.status_norm === 'devolvida') {
      e.returnedVal += amt > 0 ? amt : Math.abs(l.refund_amount ?? 0)
    } else {
      e.netValid += amt
      e.units += l.units
    }
  }

  // Only attribute ads rows directly to month when report starts and ends in the same month (no blind split!)
  const multiMonthAdsSkipped = new Set<string>()
  for (const r of adsDedup.unique) {
    const mStart = r.period_start.slice(0, 7)
    const mEnd = r.period_end.slice(0, 7)
    if (mStart !== mEnd) {
      multiMonthAdsSkipped.add(`${r.period_start}..${r.period_end}`)
      continue
    }
    const e = ensureMonth(mStart)
    e.hasAds = true
    e.adsSpend += r.spend
    e.adsRev += r.attributed_revenue
    e.adsClicks += r.clicks
    e.adsImp += r.impressions
    e.adsOrders += r.total_orders
  }

  // Traffic prefers monthly grain when present for that month, otherwise sums daily rows
  const monthlyTrafficMonths = new Set<string>()
  for (const r of trafficDedup.unique) {
    if (r.grain === 'month') {
      const ym = r.period_date.slice(0, 7)
      monthlyTrafficMonths.add(ym)
      const e = ensureMonth(ym)
      if (isNum(r.visits_unique)) e.visits = r.visits_unique
    }
  }
  for (const r of trafficDedup.unique) {
    if (r.grain === 'day') {
      const ym = r.period_date.slice(0, 7)
      if (monthlyTrafficMonths.has(ym)) continue
      const e = ensureMonth(ym)
      if (isNum(r.visits_unique)) e.visits = (e.visits ?? 0) + r.visits_unique
    }
  }

  for (const r of bizMonths) {
    if (!/^\d{4}-\d{2}/.test(r.label)) continue
    const ym = r.label.slice(0, 7)
    const e = ensureMonth(ym)
    if (isNum(r.gross)) e.bizGross = r.gross
    if (isNum(r.sales_count)) e.bizSales = r.sales_count
    if (isNum(r.unique_buyers)) e.bizBuyers = r.unique_buyers
    if (isNum(r.repurchase_pct)) e.bizRepurchase = r.repurchase_pct
    if (isNum(r.canceled_value)) e.bizCanceledVal = r.canceled_value
    if (isNum(r.returned_value)) e.bizReturnedVal = r.returned_value
    if (e.visits === null && isNum(r.visits)) e.visits = r.visits
  }

  const byMonthCols: ColumnSchema[] = [
    { key: 'month', label: 'Mês', dtype: 'date', align: 'left' },
    { key: 'gross_ml', label: 'Bruto ML', dtype: 'currency', additive: true, align: 'right' },
    { key: 'cancelled_val', label: 'Canceladas', dtype: 'currency', additive: true, align: 'right' },
    { key: 'returned_val', label: 'Devolvidas', dtype: 'currency', additive: true, align: 'right' },
    { key: 'net_valid', label: 'Líquido válido', dtype: 'currency', additive: true, align: 'right' },
    { key: 'orders', label: 'Pedidos', dtype: 'count', additive: true, align: 'right' },
    { key: 'visits', label: 'Visitas', dtype: 'count', additive: true, align: 'right' },
    { key: 'ads_spend', label: 'Gasto Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'ads_revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'acos_pct', label: 'ACOS', dtype: 'percent', align: 'right' },
    { key: 'tacos_pct', label: 'TACOS', dtype: 'percent', align: 'right' },
    { key: 'roas', label: 'ROAS', dtype: 'multiple', align: 'right' },
    { key: 'conversion_pct', label: 'Conversão', dtype: 'percent', align: 'right' },
    { key: 'repurchase_pct', label: 'Recompra', dtype: 'percent', align: 'right' },
  ]
  const byMonthNotes = [
    'Cruzamento pré-agregado no grão mensal (sem fan-out entre fatos).',
    'Bruto ML prioriza Relatório de Vendas quando presente, ou Evolução do Negócio.',
  ]
  if (multiMonthAdsSkipped.size > 0) {
    byMonthNotes.push(
      `Períodos de Ads multimês não rateados automaticamente entre meses: ${[...multiMonthAdsSkipped].join(', ')}.`,
    )
  }

  const sortedMonths = [...monthMap.keys()].sort((a, b) => a.localeCompare(b))
  const byMonthRows: DfRow[] = sortedMonths.map((ym) => {
    const e = monthMap.get(ym)!
    const gross = e.hasSales ? e.grossMl : e.bizGross
    const cancelled = e.hasSales ? e.cancelledVal : e.bizCanceledVal
    const returned = e.hasSales ? e.returnedVal : e.bizReturnedVal
    const netValid = e.hasSales
      ? e.netValid
      : gross !== null && (cancelled !== null || returned !== null)
        ? Math.max(0, gross - (cancelled ?? 0) - (returned ?? 0))
        : null
    const orders = e.hasSales ? e.salesOrders.size : e.bizSales
    const tacosBase = netValid !== null && netValid > 0 ? netValid : gross !== null && gross > 0 ? gross : null
    return {
      month: ym,
      gross_ml: fmtDec(gross, 2),
      cancelled_val: fmtDec(cancelled, 2),
      returned_val: fmtDec(returned, 2),
      net_valid: fmtDec(netValid, 2),
      orders: orders !== null ? Math.round(orders) : null,
      visits: e.visits !== null ? Math.round(e.visits) : null,
      ads_spend: e.hasAds ? fmtDec(e.adsSpend, 2) : null,
      ads_revenue: e.hasAds ? fmtDec(e.adsRev, 2) : null,
      acos_pct: e.hasAds && e.adsRev > 0 ? fmtDec((e.adsSpend / e.adsRev) * 100, 2) : null,
      tacos_pct: e.hasAds && tacosBase !== null ? fmtDec((e.adsSpend / tacosBase) * 100, 2) : null,
      roas: e.hasAds && e.adsSpend > 0 ? fmtDec(e.adsRev / e.adsSpend, 2) : null,
      conversion_pct: e.visits !== null && e.visits > 0 && orders !== null ? fmtDec((orders / e.visits) * 100, 2) : null,
      repurchase_pct: fmtDec(e.bizRepurchase, 2),
    }
  })

  frames.set(
    'by_month',
    finalizeDataFrame({
      key: 'by_month',
      label: 'Unificado · Mensal',
      grain: 'mês (YYYY-MM)',
      kind: 'unified',
      columns: byMonthCols,
      rowsIn: byMonthRows.length,
      duplicatesRemoved: 0,
      rows: byMonthRows,
      dateField: 'month',
      notes: byMonthNotes,
    }),
  )

  // --- by_week ---
  type WeekAgg = {
    orders: Set<string>
    grossMl: number
    netValid: number
    hasSales: boolean
    spend: number
    rev: number
    clicks: number
    imp: number
    adsOrders: number
    hasAds: boolean
  }
  const weekMap = new Map<string, WeekAgg>()
  const ensureWeek = (wk: string): WeekAgg => {
    let w = weekMap.get(wk)
    if (!w) {
      w = { orders: new Set(), grossMl: 0, netValid: 0, hasSales: false, spend: 0, rev: 0, clicks: 0, imp: 0, adsOrders: 0, hasAds: false }
      weekMap.set(wk, w)
    }
    return w
  }
  for (const l of salesDedup.unique) {
    const wk = weekStartMonday(l.order_date)
    const w = ensureWeek(wk)
    w.hasSales = true
    w.orders.add(l.order_number)
    const amt = l.line_amount ?? 0
    w.grossMl += amt
    if (l.status_norm !== 'cancelada' && l.status_norm !== 'devolvida') w.netValid += amt
  }
  if (usingSummary) {
    for (const r of campSumDedup.unique) {
      const week = periodWeek(r.week_from, r.week_to)
      if (!week) continue
      const w = ensureWeek(week)
      w.hasAds = true
      w.spend += r.spend
      w.rev += r.revenue
      w.clicks += r.clicks
      w.imp += r.impressions
      w.adsOrders += r.orders ?? 0
    }
  } else {
    for (const r of campPlaceDedup.unique) {
      const week = periodWeek(r.week_from, r.week_to)
      if (!week) continue
      const w = ensureWeek(week)
      w.hasAds = true
      w.spend += r.spend
      w.rev += r.revenue
      w.clicks += r.clicks
      w.imp += r.impressions
      w.adsOrders += r.orders
    }
  }

  const byWeekCols: ColumnSchema[] = [
    { key: 'week_start', label: 'Semana', dtype: 'date', align: 'left' },
    { key: 'gross_ml', label: 'Bruto ML', dtype: 'currency', additive: true, align: 'right' },
    { key: 'net_valid', label: 'Líquido válido', dtype: 'currency', additive: true, align: 'right' },
    { key: 'orders', label: 'Pedidos', dtype: 'count', additive: true, align: 'right' },
    { key: 'ads_spend', label: 'Gasto Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'ads_revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'ctr_pct', label: 'CTR', dtype: 'percent', align: 'right' },
    { key: 'cpc', label: 'CPC', dtype: 'currency', align: 'right' },
    { key: 'roas', label: 'ROAS', dtype: 'multiple', align: 'right' },
    { key: 'acos_pct', label: 'ACOS', dtype: 'percent', align: 'right' },
  ]
  const sortedWeeks = [...weekMap.keys()].sort((a, b) => a.localeCompare(b))
  const byWeekRows: DfRow[] = sortedWeeks.map((wk) => {
    const w = weekMap.get(wk)!
    return {
      week_start: wk,
      gross_ml: w.hasSales ? fmtDec(w.grossMl, 2) : null,
      net_valid: w.hasSales ? fmtDec(w.netValid, 2) : null,
      orders: w.hasSales ? w.orders.size : null,
      ads_spend: w.hasAds ? fmtDec(w.spend, 2) : null,
      ads_revenue: w.hasAds ? fmtDec(w.rev, 2) : null,
      ctr_pct: w.hasAds && w.imp > 0 ? fmtDec((w.clicks / w.imp) * 100, 2) : null,
      cpc: w.hasAds && w.clicks > 0 ? fmtDec(w.spend / w.clicks, 2) : null,
      roas: w.hasAds && w.spend > 0 ? fmtDec(w.rev / w.spend, 2) : null,
      acos_pct: w.hasAds && w.rev > 0 ? fmtDec((w.spend / w.rev) * 100, 2) : null,
    }
  })
  frames.set(
    'by_week',
    finalizeDataFrame({
      key: 'by_week',
      label: 'Unificado · Semanal',
      grain: 'semana (segunda-feira)',
      kind: 'unified',
      columns: byWeekCols,
      rowsIn: byWeekRows.length,
      duplicatesRemoved: 0,
      rows: byWeekRows,
      dateField: 'week_start',
      notes: ['Agrupa vendas e campanhas semanais pela segunda-feira ISO da semana.'],
    }),
  )

  // --- by_listing ---
  type ListingAgg = {
    listingId: string
    title: string | null
    sku: string | null
    salesUnits: number
    grossSales: number
    hasSales: boolean
    adsSpend: number
    adsRev: number
    adsClicks: number
    adsImp: number
    adsOrders: number
    hasAds: boolean
    perfVisits: number
    perfSales: number
    perfGross: number
    hasPerf: boolean
  }
  const listingMap = new Map<string, ListingAgg>()
  const ensureListing = (id: string, title?: string | null, sku?: string | null): ListingAgg => {
    let e = listingMap.get(id)
    if (!e) {
      e = {
        listingId: id,
        title: title ?? null,
        sku: sku ?? null,
        salesUnits: 0,
        grossSales: 0,
        hasSales: false,
        adsSpend: 0,
        adsRev: 0,
        adsClicks: 0,
        adsImp: 0,
        adsOrders: 0,
        hasAds: false,
        perfVisits: 0,
        perfSales: 0,
        perfGross: 0,
        hasPerf: false,
      }
      listingMap.set(id, e)
    } else {
      if (!e.title && title) e.title = title
      if (!e.sku && sku) e.sku = sku
    }
    return e
  }

  for (const l of salesDedup.unique) {
    if (!l.listing_id) continue
    const e = ensureListing(l.listing_id, l.title, l.sku)
    e.hasSales = true
    if (l.status_norm !== 'cancelada' && l.status_norm !== 'devolvida') {
      e.salesUnits += l.units
      e.grossSales += l.line_amount ?? 0
    }
  }
  for (const r of adsDedup.unique) {
    const e = ensureListing(r.ad_id, r.title, null)
    e.hasAds = true
    e.adsSpend += r.spend
    e.adsRev += r.attributed_revenue
    e.adsClicks += r.clicks
    e.adsImp += r.impressions
    e.adsOrders += r.total_orders
  }
  // Prevent double-counting overlapping ml_listing_performance reports (e.g., 30-day + full-year):
  // select the single widest period snapshot (tie-broken by most rows).
  const perfPeriodMap = new Map<string, ListingPerfRow[]>()
  for (const r of listingDedup.unique) {
    const pk = `${r.period_start}|${r.period_end}`
    const arr = perfPeriodMap.get(pk) ?? []
    arr.push(r)
    perfPeriodMap.set(pk, arr)
  }
  const perfPeriods = [...perfPeriodMap.entries()].map(([pk, rows]) => {
    const [from, to] = pk.split('|')
    const spanDays = Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1)
    return { pk, from, to, spanDays, rows }
  })
  perfPeriods.sort((a, b) => b.spanDays - a.spanDays || b.rows.length - a.rows.length)
  const chosenPerf = perfPeriods[0] ?? null
  const listingPerfForJoin = chosenPerf ? chosenPerf.rows : []
  for (const r of listingPerfForJoin) {
    const e = ensureListing(r.listing_id, r.title, r.sku)
    e.hasPerf = true
    e.perfVisits += r.visits_unique ?? 0
    e.perfSales += r.sales_count ?? 0
    e.perfGross += r.gross ?? 0
  }

  const stockBySku = new Map<string, number | null>()
  for (const r of topSalesRaw) {
    const key = normalizeKey(r.sku)
    if (!key) continue
    if (!stockBySku.has(key) && r.stock !== null) stockBySku.set(key, r.stock)
  }

  const byListingCols: ColumnSchema[] = [
    { key: 'listing_id', label: 'Anúncio (MLB)', dtype: 'text', align: 'left' },
    { key: 'title', label: 'Título', dtype: 'text', align: 'left' },
    { key: 'sku', label: 'SKU', dtype: 'text', align: 'left' },
    { key: 'stock', label: 'Estoque', dtype: 'count', align: 'right' },
    { key: 'gross_ml', label: 'Vendas brutas', dtype: 'currency', additive: true, align: 'right' },
    { key: 'visits', label: 'Visitas', dtype: 'count', additive: true, align: 'right' },
    { key: 'ads_impressions', label: 'Impressões', dtype: 'count', additive: true, align: 'right' },
    { key: 'ads_clicks', label: 'Cliques', dtype: 'count', additive: true, align: 'right' },
    { key: 'ads_spend', label: 'Gasto Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'ads_revenue', label: 'Receita Ads', dtype: 'currency', additive: true, align: 'right' },
    { key: 'ads_orders', label: 'Vendas Ads', dtype: 'count', additive: true, align: 'right' },
    { key: 'acos_pct', label: 'ACOS', dtype: 'percent', align: 'right' },
    { key: 'roas', label: 'ROAS', dtype: 'multiple', align: 'right' },
    { key: 'tacos_pct', label: 'TACOS', dtype: 'percent', align: 'right' },
    { key: 'conversion_pct', label: 'Conversão', dtype: 'percent', align: 'right' },
  ]

  const byListingRows: DfRow[] = [...listingMap.values()]
    .map((e) => {
      const gross = e.hasSales ? e.grossSales : e.hasPerf ? e.perfGross : null
      const visits = e.hasPerf && e.perfVisits > 0 ? e.perfVisits : null
      const salesCount = e.hasPerf ? e.perfSales : null
      const stock = e.sku ? (stockBySku.get(normalizeKey(e.sku)) ?? null) : null
      return {
        listing_id: e.listingId,
        title: e.title ?? e.listingId,
        sku: e.sku,
        stock,
        gross_ml: fmtDec(gross, 2),
        visits,
        ads_impressions: e.hasAds ? e.adsImp : null,
        ads_clicks: e.hasAds ? e.adsClicks : null,
        ads_spend: e.hasAds ? fmtDec(e.adsSpend, 2) : null,
        ads_revenue: e.hasAds ? fmtDec(e.adsRev, 2) : null,
        ads_orders: e.hasAds ? e.adsOrders : null,
        acos_pct: e.hasAds && e.adsRev > 0 ? fmtDec((e.adsSpend / e.adsRev) * 100, 2) : null,
        roas: e.hasAds && e.adsSpend > 0 ? fmtDec(e.adsRev / e.adsSpend, 2) : null,
        tacos_pct: e.hasAds && gross !== null && gross > 0 ? fmtDec((e.adsSpend / gross) * 100, 2) : null,
        conversion_pct: visits !== null && salesCount !== null ? fmtDec((salesCount / visits) * 100, 2) : null,
      }
    })
    .sort((a, b) => (parseMaybeNumber(b.gross_ml) ?? parseMaybeNumber(b.ads_revenue) ?? -1) - (parseMaybeNumber(a.gross_ml) ?? parseMaybeNumber(a.ads_revenue) ?? -1))

  frames.set(
    'by_listing',
    finalizeDataFrame({
      key: 'by_listing',
      label: 'Unificado · Anúncio / SKU',
      grain: 'anúncio (MLB)',
      kind: 'unified',
      columns: byListingCols,
      rowsIn: byListingRows.length,
      duplicatesRemoved: 0,
      rows: byListingRows,
      notes: [
        'Junta Vendas, Product Ads e Desempenho de Publicações pré-agregados por código MLB (sem fan-out e sem join por título).',
        ...(chosenPerf && perfPeriods.length > 1
          ? [`Publicações: selecionado o maior recorte único (${chosenPerf.from} a ${chosenPerf.to}, ${chosenPerf.rows.length} linhas) para evitar dupla contagem entre ${perfPeriods.length} arquivos sobrepostos.`]
          : []),
      ],
    }),
  )

  // 3. Cross-variable Correlations
  const corrMonth = buildCorrelationBlock('by_month', byMonthRows, [
    { key: 'gross_ml', label: 'Bruto ML' },
    { key: 'orders', label: 'Pedidos' },
    { key: 'visits', label: 'Visitas' },
    { key: 'ads_spend', label: 'Gasto Ads' },
    { key: 'ads_revenue', label: 'Receita Ads' },
    { key: 'conversion_pct', label: 'Conversão %' },
  ])
  const corrListing = buildCorrelationBlock('by_listing', byListingRows, [
    { key: 'gross_ml', label: 'Vendas brutas' },
    { key: 'visits', label: 'Visitas' },
    { key: 'ads_impressions', label: 'Impressões' },
    { key: 'ads_clicks', label: 'Cliques' },
    { key: 'ads_spend', label: 'Gasto Ads' },
    { key: 'ads_revenue', label: 'Receita Ads' },
    { key: 'ads_orders', label: 'Vendas Ads' },
  ])

  // 4. Mathematical Modeling
  const regressions: RegressionModel[] = [
    buildOls('reg_spend_rev', 'Retorno marginal de Ads', 'ads_anuncio', adsDfRows, 'spend', 'Investimento (R$)', 'attributed_revenue', 'Receita Ads (R$)'),
    buildOls('reg_clicks_orders', 'Eficiência de cliques', 'ads_anuncio', adsDfRows, 'clicks', 'Cliques', 'total_orders', 'Vendas Ads'),
    buildOls('reg_imp_clicks', 'Atratividade do anúncio (CTR)', 'ads_anuncio', adsDfRows, 'impressions', 'Impressões', 'clicks', 'Cliques'),
    buildOls('reg_visits_gross', 'Conversão financeira de visitas', 'by_listing', byListingRows, 'visits', 'Visitas únicas', 'gross_ml', 'Vendas brutas (R$)'),
  ]
  const trendForecast = buildTrendForecast(byMonthRows)

  // Wilson 95% confidence intervals
  const totalAdsImp = adsDedup.unique.reduce((s, r) => s + r.impressions, 0)
  const totalAdsClicks = adsDedup.unique.reduce((s, r) => s + r.clicks, 0)
  const totalAdsOrders = adsDedup.unique.reduce((s, r) => s + r.total_orders, 0)
  const totalSalesLines = salesDedup.unique.length
  const totalCancelledLines = salesDedup.unique.filter((l) => l.status_norm === 'cancelada').length
  const totalReturnedLines = salesDedup.unique.filter((l) => l.status_norm === 'devolvida').length
  const totalListingVisits = listingPerfForJoin.reduce((s, r) => s + (r.visits_unique ?? 0), 0)
  const totalListingSales = listingPerfForJoin.reduce((s, r) => s + (r.sales_count ?? 0), 0)

  const wilsonIntervals: WilsonInterval[] = [
    wilson95('wi_ctr', 'CTR de Product Ads', totalAdsClicks, totalAdsImp, 'Taxa de cliques sobre impressões totais (IC 95% Wilson).'),
    wilson95('wi_cvr_ads', 'Conversão de Ads', totalAdsOrders, totalAdsClicks, 'Pedidos atribuídos sobre cliques em Ads (IC 95% Wilson).'),
    wilson95('wi_cvr_pub', 'Conversão de Publicações', totalListingSales, totalListingVisits, 'Vendas sobre visitas únicas em publicações (IC 95% Wilson).'),
    wilson95('wi_cancel', 'Taxa de Cancelamento', totalCancelledLines, totalSalesLines, 'Linhas canceladas sobre total de itens de venda (IC 95% Wilson).'),
    wilson95('wi_return', 'Taxa de Devolução', totalReturnedLines, totalSalesLines, 'Linhas devolvidas sobre total de itens de venda (IC 95% Wilson).'),
  ]

  const concentration: ConcentrationStat[] = [
    buildConcentration('conc_listing_rev', 'Vendas brutas por anúncio', 'currency', byListingRows, 'gross_ml'),
    buildConcentration('conc_listing_spend', 'Investimento Ads por anúncio', 'currency', byListingRows, 'ads_spend'),
    buildConcentration('conc_listing_ads_rev', 'Receita Ads por anúncio', 'currency', byListingRows, 'ads_revenue'),
  ]

  // 5. Global Preprocessing Totals
  const standardizedFrames = [...frames.values()].filter((f) => f.kind === 'standardized')
  const totalRowsStandardized = standardizedFrames.reduce((s, f) => s + f.rows.length, 0)
  const totalDupes = standardizedFrames.reduce((s, f) => s + f.preprocessing.duplicates_removed, 0)
  const totalOutliers = standardizedFrames.reduce((s, f) => s + f.preprocessing.outliers_total, 0)
  const totalCells = standardizedFrames.reduce((s, f) => s + f.preprocessing.total_cells, 0)
  const totalNullCells = standardizedFrames.reduce((s, f) => s + f.preprocessing.null_cells, 0)
  const globalCompleteness = totalCells > 0 ? ((totalCells - totalNullCells) / totalCells) * 100 : null

  const allDates: Array<string | null> = []
  for (const f of standardizedFrames) {
    if (f.preprocessing.date_range) {
      allDates.push(f.preprocessing.date_range.from, f.preprocessing.date_range.to)
    }
  }
  const dateRangeGlobal = minMaxDate(allDates)

  // Global aggregate metrics for Variables Registry
  const totalAdsSpend = adsDedup.unique.reduce((s, r) => s + r.spend, 0)
  const totalAdsRev = adsDedup.unique.reduce((s, r) => s + r.attributed_revenue, 0)
  const hasAdsData = adsDedup.unique.length > 0
  const hasSalesData = salesDedup.unique.length > 0
  const grossMlTotal = hasSalesData
    ? salesDedup.unique.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    : bizMonths.length > 0
      ? bizMonths.reduce((s, b) => s + (b.gross ?? 0), 0)
      : null
  const netValidTotal = hasSalesData
    ? salesDedup.unique
        .filter((l) => l.status_norm !== 'cancelada' && l.status_norm !== 'devolvida')
        .reduce((s, l) => s + (l.line_amount ?? 0), 0)
    : null
  const cancelledValTotal = hasSalesData
    ? salesDedup.unique
        .filter((l) => l.status_norm === 'cancelada')
        .reduce((s, l) => s + (l.line_amount ?? 0), 0)
    : null
  const returnedValTotal = hasSalesData
    ? salesDedup.unique
        .filter((l) => l.status_norm === 'devolvida')
        .reduce((s, l) => s + (l.refund_amount !== null ? l.refund_amount : l.line_amount ?? 0), 0)
    : null
  const globalRoas = hasAdsData && totalAdsSpend > 0 ? totalAdsRev / totalAdsSpend : null
  const globalAcos = hasAdsData && totalAdsRev > 0 ? (totalAdsSpend / totalAdsRev) * 100 : null
  const globalCpc = hasAdsData && totalAdsClicks > 0 ? totalAdsSpend / totalAdsClicks : null
  const globalCtr = hasAdsData && totalAdsImp > 0 ? (totalAdsClicks / totalAdsImp) * 100 : null
  const globalTacos =
    hasAdsData && grossMlTotal !== null && grossMlTotal > 0 ? (totalAdsSpend / grossMlTotal) * 100 : null
  const spendRevReg = regressions[0]
  const listingConc = concentration[0]

  // 6. Output Variables Registry (reusable by dynamic UI cards)
  const variables: OutputVariable[] = [
    {
      id: 'df_rows_total',
      group: 'base',
      label: 'Registros no DataFrame',
      value: fmtInt(totalRowsStandardized),
      dtype: 'count',
      status: totalRowsStandardized > 0 ? 'ok' : 'unavailable',
      formula: 'SUM(linhas padronizadas sem duplicatas)',
      source: 'Pipeline DataFrame v' + SCHEMA_VERSION,
      n: snapshot.activeBatches.length,
      hint: `${snapshot.activeBatches.length} lote(s) ativo(s) · independente do período`,
      tone: totalRowsStandardized > 0 ? 'info' : 'neutral',
    },
    {
      id: 'df_completeness',
      group: 'qualidade',
      label: 'Completude da base',
      value: fmtDec(globalCompleteness, 1),
      dtype: 'percent',
      status: globalCompleteness === null ? 'unavailable' : globalCompleteness >= 90 ? 'ok' : 'partial',
      formula: '(células preenchidas ÷ total de células) × 100',
      source: 'Pré-processamento global',
      n: totalCells,
      hint: `${totalDupes} duplicata(s) removida(s) · ${totalOutliers} outlier(s) IQR`,
      tone: globalCompleteness === null ? 'neutral' : globalCompleteness >= 90 ? 'positive' : 'warning',
    },
    {
      id: 'gross_ml_total',
      group: 'vendas',
      label: 'Bruto ML (base inteira)',
      value: fmtDec(grossMlTotal, 2),
      dtype: 'currency',
      status: grossMlTotal !== null ? 'ok' : 'unavailable',
      formula: 'SUM(valor bruto dos itens de venda)',
      source: hasSalesData ? 'vendas' : bizMonths.length > 0 ? 'evolucao' : '—',
      n: hasSalesData ? salesDedup.unique.length : bizMonths.length || null,
      hint: hasSalesData ? 'Inclui canceladas e devolvidas para bater com o ML' : 'Origem: Evolução do negócio',
      tone: grossMlTotal !== null ? 'positive' : 'neutral',
    },
    {
      id: 'net_valid_total',
      group: 'vendas',
      label: 'Líquido válido',
      value: fmtDec(netValidTotal, 2),
      dtype: 'currency',
      status: netValidTotal !== null ? 'ok' : 'unavailable',
      formula: 'Bruto ML − canceladas − devolvidas',
      source: 'vendas',
      n: hasSalesData ? salesDedup.unique.filter((l) => l.status_norm !== 'cancelada' && l.status_norm !== 'devolvida').length : null,
      hint: cancelledValTotal !== null ? `Canceladas: R$ ${cancelledValTotal.toFixed(2)} · Devolv.: R$ ${(returnedValTotal ?? 0).toFixed(2)}` : 'Importe Relatório de Vendas',
      tone: netValidTotal !== null ? 'positive' : 'neutral',
    },
    {
      id: 'ads_spend_total',
      group: 'ads',
      label: 'Investimento em Ads',
      value: hasAdsData ? fmtDec(totalAdsSpend, 2) : null,
      dtype: 'currency',
      status: hasAdsData ? 'ok' : 'unavailable',
      formula: 'SUM(gasto efetivo dos anúncios com atividade)',
      source: 'ads_anuncio',
      n: hasAdsData ? adsDedup.unique.length : null,
      hint: globalCpc !== null ? `CPC médio: R$ ${globalCpc.toFixed(2)}` : 'Sem cliques atribuídos',
      tone: hasAdsData ? 'info' : 'neutral',
    },
    {
      id: 'ads_roas_global',
      group: 'ads',
      label: 'ROAS real (somatório)',
      value: fmtDec(globalRoas, 2),
      dtype: 'multiple',
      status: globalRoas !== null ? 'ok' : 'unavailable',
      formula: 'SUM(receita Ads) ÷ SUM(investimento Ads)',
      source: 'ads_anuncio',
      n: hasAdsData ? adsDedup.unique.length : null,
      hint: globalAcos !== null ? `ACOS: ${globalAcos.toFixed(2)}% · CTR: ${(globalCtr ?? 0).toFixed(2)}%` : 'Sem receita atribuída',
      tone: globalRoas === null ? 'neutral' : globalRoas >= 8 ? 'positive' : globalRoas >= 4 ? 'info' : 'warning',
    },
    {
      id: 'ads_acos_global',
      group: 'ads',
      label: 'ACOS real (somatório)',
      value: fmtDec(globalAcos, 2),
      dtype: 'percent',
      status: globalAcos !== null ? 'ok' : 'unavailable',
      formula: 'SUM(investimento Ads) ÷ SUM(receita Ads) × 100',
      source: 'ads_anuncio',
      n: hasAdsData ? adsDedup.unique.length : null,
      hint: globalTacos !== null ? `TACOS (base): ${globalTacos.toFixed(2)}%` : 'Sem venda bruta para TACOS',
      tone: globalAcos === null ? 'neutral' : globalAcos <= 12 ? 'positive' : globalAcos <= 20 ? 'warning' : 'negative',
    },
    {
      id: 'model_spend_rev_r2',
      group: 'modelagem',
      label: 'R² Ads (gasto → receita)',
      value: spendRevReg.r2,
      dtype: 'percent',
      status: spendRevReg.status === 'ok' ? 'ok' : 'unavailable',
      formula: 'Regressão linear OLS: Receita Ads ~ Investimento',
      source: 'ads_anuncio',
      n: spendRevReg.n,
      hint: spendRevReg.slope !== null ? `Inclinação: +${Number(spendRevReg.slope).toFixed(2)} R$/R$ investido` : 'Histórico insuficiente',
      tone: spendRevReg.r2 === null ? 'neutral' : Number(spendRevReg.r2) >= 60 ? 'positive' : 'warning',
    },
    {
      id: 'pareto_80_pct',
      group: 'modelagem',
      label: 'Concentração Pareto 80%',
      value: listingConc.pct_entities_for_80pct,
      dtype: 'percent',
      status: listingConc.status === 'ok' ? 'ok' : 'unavailable',
      formula: '(% de anúncios que geram 80% do bruto ML)',
      source: 'by_listing',
      n: listingConc.total_entities || null,
      hint: listingConc.status === 'ok' ? `${listingConc.entities_for_80pct} de ${listingConc.total_entities} anúncios · HHI ${listingConc.hhi}` : 'Sem anúncios suficientes',
      tone: listingConc.classification === 'concentrado' ? 'warning' : listingConc.status === 'ok' ? 'info' : 'neutral',
    },
    {
      id: 'forecast_next_month',
      group: 'modelagem',
      label: 'Projeção próximo mês',
      value: trendForecast.projected_value,
      dtype: 'currency',
      status: trendForecast.status === 'ok' ? 'partial' : 'unavailable',
      formula: 'Tendência linear mensal (OLS) + banda ±1,96·RSE',
      source: 'by_month',
      n: trendForecast.periods_used || null,
      hint: trendForecast.status === 'ok' ? `${trendForecast.next_period} · tendência de ${trendForecast.direction}` : 'Exige ≥ 3 meses de histórico',
      tone: trendForecast.direction === 'alta' ? 'positive' : trendForecast.direction === 'queda' ? 'negative' : 'neutral',
    },
  ]

  // 7. Deterministic Insights (evidence-backed, zero hallucination)
  const insights: InsightItem[] = []

  if (totalRowsStandardized === 0) {
    insights.push({
      id: 'ins_empty',
      category: 'qualidade',
      tone: 'info',
      headline: 'Nenhum lote ativo publicado no DataFrame',
      evidence: 'O pipeline está pronto e aguardando importação de relatórios .xlsx ou .csv do Mercado Livre.',
      action: 'Acesse Dados › Importar relatórios e publique seus arquivos para ativar pré-processamento, EDA e modelagem.',
      source_vars: ['df_rows_total'],
    })
  } else {
    if (totalDupes > 0 || totalOutliers > 0) {
      insights.push({
        id: 'ins_preproc',
        category: 'qualidade',
        tone: totalDupes > 0 ? 'warning' : 'info',
        headline: `Pré-processamento limpou ${totalDupes} duplicata(s) e marcou ${totalOutliers} outlier(s) IQR`,
        evidence: `Base padronizada com ${totalRowsStandardized.toLocaleString('pt-BR')} registros em ${standardizedFrames.length} tabelas e completude global de ${globalCompleteness !== null ? globalCompleteness.toFixed(1).replace('.', ',') : '—'}%.`,
        action: 'Revise colunas com ausência elevada antes de tomar decisões de margem; valores ausentes nunca viram zero.',
        source_vars: ['df_rows_total', 'df_completeness'],
      })
    }

    if (listingConc.status === 'ok') {
      insights.push({
        id: 'ins_pareto',
        category: 'concentracao',
        tone: listingConc.classification === 'concentrado' ? 'warning' : 'info',
        headline: `${listingConc.entities_for_80pct} anúncio(s) (${listingConc.pct_entities_for_80pct?.replace('.', ',')}%) geram 80% do faturamento`,
        evidence: `Índice HHI = ${listingConc.hhi} (${listingConc.classification}). Top 1 = ${listingConc.top1_share_pct?.replace('.', ',')}%; Top 5 = ${listingConc.top5_share_pct?.replace('.', ',')}%.`,
        action:
          listingConc.classification === 'concentrado'
            ? 'Proteja estoque, preço e reputação dos líderes e teste expansão controlada nos anúncios de cauda média.'
            : 'Boa diversificação de receita; concentre otimizações de conversão nos anúncios com alto volume de visitas.',
        source_vars: ['pareto_80_pct'],
      })
    }

    if (spendRevReg.status === 'ok' && spendRevReg.r2 !== null && spendRevReg.slope !== null) {
      const slopeN = Number(spendRevReg.slope)
      const r2N = Number(spendRevReg.r2)
      insights.push({
        id: 'ins_ads_ols',
        category: 'ads',
        tone: r2N >= 60 && slopeN >= 5 ? 'positive' : r2N < 30 ? 'warning' : 'info',
        headline: `Regressão Ads: cada R$ 1,00 investido associa-se a R$ ${slopeN.toFixed(2).replace('.', ',')} em receita atribuída`,
        evidence: `Modelo OLS sobre n=${spendRevReg.n.toLocaleString('pt-BR')} anúncios com atividade (${spendRevReg.equation}), explicando R² = ${r2N.toFixed(1).replace('.', ',')}% da variância.`,
        action:
          r2N >= 60
            ? 'A relação gasto → receita é previsível; escale campanhas que operam abaixo do ACOS de equilíbrio.'
            : 'Há alta dispersão entre anúncios: separe vencedores de drenos no grão de anúncio antes de aumentar verba.',
        source_vars: ['model_spend_rev_r2', 'ads_roas_global'],
      })
    }

    if (trendForecast.status === 'ok' && trendForecast.projected_value && trendForecast.slope_per_month) {
      const dirWord = trendForecast.direction === 'alta' ? 'crescimento' : trendForecast.direction === 'queda' ? 'retração' : 'estabilidade'
      insights.push({
        id: 'ins_trend',
        category: 'tendencia',
        tone: trendForecast.direction === 'alta' ? 'positive' : trendForecast.direction === 'queda' ? 'negative' : 'info',
        headline: `Tendência mensal de ${dirWord} projeta R$ ${Number(trendForecast.projected_value).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} para ${trendForecast.next_period}`,
        evidence: `Inclinação linear de R$ ${Number(trendForecast.slope_per_month).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês sobre ${trendForecast.periods_used} meses (R² = ${trendForecast.r2?.replace('.', ',')}%). Faixa 95%: R$ ${Number(trendForecast.band_low).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} a R$ ${Number(trendForecast.band_high).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`,
        action: 'Confirme se o último mês está completo antes de ajustar compras ou metas mensais.',
        source_vars: ['forecast_next_month'],
      })
    }

    // Best significant correlation across listing/month
    const strongCorr = [...corrListing.pairs, ...corrMonth.pairs]
      .filter((c) => c.pearson_r !== null && c.n >= 5 && Math.abs(Number(c.pearson_r)) >= 0.5)
      .sort((a, b) => Math.abs(Number(b.pearson_r)) - Math.abs(Number(a.pearson_r)))[0]
    if (strongCorr) {
      insights.push({
        id: 'ins_corr',
        category: 'correlacao',
        tone: 'info',
        headline: `Correlação ${strongCorr.strength} (${strongCorr.direction}) entre ${strongCorr.x_label} e ${strongCorr.y_label}`,
        evidence: `Pearson r = ${strongCorr.pearson_r} · Spearman ρ = ${strongCorr.spearman_rho} (n=${strongCorr.n}). Correlação não implica causalidade.`,
        action: 'Use este cruzamento para priorizar hipóteses de teste controlado em preço, tráfego ou orçamento.',
        source_vars: ['df_rows_total'],
      })
    }

    const cancelWi = wilsonIntervals.find((w) => w.id === 'wi_cancel')
    if (cancelWi && cancelWi.status === 'ok' && cancelWi.rate_pct !== null && Number(cancelWi.rate_pct) >= 5) {
      insights.push({
        id: 'ins_cancel',
        category: 'conversao',
        tone: 'warning',
        headline: `Taxa de cancelamento em ${cancelWi.rate_pct}% exige monitoramento`,
        evidence: `${cancelWi.successes} de ${cancelWi.trials} itens cancelados (IC 95%: ${cancelWi.ci_low_pct}% a ${cancelWi.ci_high_pct}%).`,
        action: 'Investigue ruptura de estoque, prazo de despacho e descrição de variações nos anúncios afetados.',
        source_vars: ['net_valid_total'],
      })
    }
  }

  const payload: DataFrameEdaPayload = {
    schema_version: SCHEMA_VERSION,
    store_version: storeVersion,
    period_independent: true,
    generated_at: new Date().toISOString(),
    active_batches: snapshot.activeBatches.length,
    total_rows_standardized: totalRowsStandardized,
    total_duplicates_removed: totalDupes,
    total_outliers_flagged: totalOutliers,
    global_completeness_pct: fmtDec(globalCompleteness, 1),
    date_range_global: dateRangeGlobal,
    caveat:
      'Todos os cálculos são determinísticos, rastreáveis e independentes do filtro de período da interface. Valores ausentes (ex.: CMV, impostos) permanecem indisponíveis em vez de zero. Correlação e regressão indicam associação estatística, não causalidade comprovada.',
    variables,
    datasets: [...frames.values()].map((f) => ({
      key: f.key,
      label: f.label,
      grain: f.grain,
      kind: f.kind,
      rows_in: f.preprocessing.rows_in,
      rows_out: f.preprocessing.rows_out,
      duplicates_removed: f.preprocessing.duplicates_removed,
      null_cells: f.preprocessing.null_cells,
      completeness_pct: f.preprocessing.completeness_pct,
      outliers_total: f.preprocessing.outliers_total,
      date_range: f.preprocessing.date_range,
      columns: f.columns,
      missing_by_column: f.preprocessing.missing_by_column,
      eda: f.eda,
      notes: f.preprocessing.notes,
    })),
    correlations: {
      by_month: corrMonth,
      by_listing: corrListing,
    },
    models: {
      regressions,
      trend_forecast: trendForecast,
      wilson_intervals: wilsonIntervals,
      concentration,
    },
    insights,
  }

  cached = { storeVersion, payload, frames }
  return cached
}

export function getDataFrameEda(snapshot: DataFrameSnapshot): DataFrameEdaPayload {
  return buildPipeline(snapshot).payload
}

export function getDataFrameStatusSummary(snapshot: DataFrameSnapshot): DataFrameStatusSummary {
  const { payload, frames } = buildPipeline(snapshot)
  return {
    store_version: payload.store_version,
    schema_version: payload.schema_version,
    period_independent: true,
    total_rows_standardized: payload.total_rows_standardized,
    total_duplicates_removed: payload.total_duplicates_removed,
    global_completeness_pct: payload.global_completeness_pct,
    unified_datasets: {
      by_month: frames.get('by_month')?.rows.length ?? 0,
      by_week: frames.get('by_week')?.rows.length ?? 0,
      by_listing: frames.get('by_listing')?.rows.length ?? 0,
    },
    variables_count: payload.variables.length,
    insights_count: payload.insights.length,
    generated_at: payload.generated_at,
  }
}

export function getDataFramePreview(
  snapshot: DataFrameSnapshot,
  params: {
    dataset?: string
    page?: number
    page_size?: number
    sort?: string
    dir?: string
  },
): Record<string, unknown> {
  const { frames, payload } = buildPipeline(snapshot)
  const rawKey = (params.dataset || 'by_month') as DataFrameKey
  const key: DataFrameKey = DATAFRAME_KEYS.includes(rawKey) ? rawKey : 'by_month'
  const frame = frames.get(key)!
  const pageSize = Math.max(1, Math.min(100, Math.floor(params.page_size || 25)))
  const page = Math.max(1, Math.floor(params.page || 1))
  const validCols = new Set(frame.columns.map((c) => c.key))
  const sortKey = params.sort && validCols.has(params.sort) ? params.sort : frame.columns[0]?.key ?? ''
  const sortCol = frame.columns.find((c) => c.key === sortKey)
  const sortDir = params.dir === 'asc' ? 1 : -1

  const sortedRows = [...frame.rows].sort((a, b) => {
    const va = a[sortKey]
    const vb = b[sortKey]
    if (va === null || va === undefined) return 1
    if (vb === null || vb === undefined) return -1
    if (sortCol && sortCol.dtype !== 'text' && sortCol.dtype !== 'date') {
      const na = parseMaybeNumber(va)
      const nb = parseMaybeNumber(vb)
      if (na === null && nb === null) return 0
      if (na === null) return 1
      if (nb === null) return -1
      return (na - nb) * sortDir
    }
    return String(va).localeCompare(String(vb), 'pt-BR') * sortDir
  })

  const start = (page - 1) * pageSize
  const total = sortedRows.length
  return {
    schema_version: payload.schema_version,
    store_version: payload.store_version,
    period_independent: true,
    dataset: frame.key,
    label: frame.label,
    grain: frame.grain,
    kind: frame.kind,
    columns: frame.columns,
    rows: sortedRows.slice(start, start + pageSize),
    total,
    page,
    page_size: pageSize,
    total_pages: Math.max(1, Math.ceil(total / pageSize)),
    has_more: start + pageSize < total,
    sort: { by: sortKey, dir: sortDir === 1 ? 'asc' : 'desc' },
    generated_at: payload.generated_at,
  }
}
