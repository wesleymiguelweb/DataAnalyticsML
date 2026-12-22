import type { CatalogStore } from './catalogStore'
import type { SalesLine } from './mlParsers'
import {
  HISTORICAL_CHANNEL_LABELS,
  normalizeEanKey,
  normalizeSkuKey,
  type CatalogMatchContext,
  type HistoricalDailyFact,
  type HistoricalMlChannel,
} from './yoyHistorical'
import type { YoYStore } from './yoyStore'

import { buildYoYDiagnosis, UNKNOWN_BRAND, type YoYDiagnosis } from './yoyDiagnosis'

export type YoYComparisonMode = 'same_window' | 'month_run_rate' | 'quarterly_seasonal'
export type YoYChannelFilter = 'all' | HistoricalMlChannel
export type YoYListingTierFilter = 'all' | 'classic' | 'premium'
export type YoYLogisticFilter = 'all' | 'full' | 'non_full'

export type YoYKpi = {
  id: string
  label: string
  currentValue: number | null
  priorValue: number | null
  projectedValue: number | null
  deltaAbs: number | null
  deltaPct: number | null
  deltaUnit: 'pct' | 'pp'
  unit: 'currency' | 'count' | 'percent'
  qualityStatus: 'complete' | 'partial' | 'unavailable'
  note: string | null
}

export type YoYAlert = {
  id: string
  severity: 'critical' | 'warning' | 'opportunity'
  category: 'revenue_drop' | 'channel_share' | 'sku_churn' | 'missing_cogs' | 'growth'
  title: string
  detail: string
  targetType: 'canal' | 'marca' | 'sku' | 'conta'
  targetId: string | null
  targetLabel: string
  deltaLabel: string
  actionHint: string
}

export type YoYSeriesPoint = {
  key: string
  label: string
  priorRevenue: number
  currentRevenue: number | null
  projectedRevenue: number | null
  priorOrders: number
  currentOrders: number | null
  priorUnits: number
  currentUnits: number | null
  isSeasonalPeak: boolean
}

export type YoYWaterfallStep = {
  id: string
  label: string
  value: number
  kind: 'base' | 'delta' | 'total'
  note: string
}

export type YoYChannelRow = {
  channel: HistoricalMlChannel
  label: string
  priorRevenue: number
  priorOrders: number
  priorUnits: number
  priorSharePct: number
  currentRevenue: number | null
  currentOrders: number | null
  currentSharePct: number | null
  deltaRevenue: number | null
  deltaPct: number | null
  deltaSharePp: number | null
  splitAvailable: boolean
}

export type YoYBrandRow = {
  brand: string
  priorRevenue: number
  priorUnits: number
  priorSharePct: number
  currentRevenue: number
  currentUnits: number
  deltaRevenue: number
  deltaPct: number | null
  skuCountPrior: number
  skuCountActiveCurrent: number
  status: 'scaling' | 'stable' | 'declining' | 'absent_current' | 'new_current'
}

export type YoYSkuRow = {
  sku: string
  internalSku: string | null
  ean: string
  ncm: string | null
  description: string
  brand: string
  matchStatus: 'matched_sku' | 'matched_ean' | 'only_prior' | 'only_current' | 'unlinked_mlb'
  matchLabel: string
  isLinked: boolean
  hasCogs: boolean
  erpStock: number | null
  meliFullStock: number | null
  fullSharePct: number | null
  premiumSharePct: number | null
  classicSharePct: number | null
  sources: string[]
  gaps: string[]
  priorRevenue: number
  priorUnits: number
  currentRevenue: number
  currentUnits: number
  deltaRevenue: number
  deltaPct: number | null
  priorSharePct: number
  topChannel: HistoricalMlChannel | null
  quadrant: 'alavanca' | 'recuperacao' | 'churn_risco' | 'oportunidade'
}

export type YoYRecommendedAction = {
  sourceKey: string
  category: 'recuperacao' | 'reativacao' | 'share_full' | 'escala' | 'cadastro_cmv'
  priority: 'alta' | 'media' | 'baixa'
  lever: 'ads' | 'preco' | 'promocao' | 'estoque' | 'cadastro' | 'cmv' | 'orcamento'
  targetType: 'sku' | 'campanha' | 'conta'
  targetId: string | null
  targetLabel: string
  title: string
  hypothesis: string
  metricKey: string
  metricLabel: string
  metricUnit: 'currency' | 'percent' | 'count'
  direction: 'higher' | 'lower'
  baselineValue: number | null
  targetValue: number | null
  impactRevenueEstimate: number | null
  promotedActionId: string | null
}

export type YoYGoalSimulationInput = {
  priorYear?: number | null
  growthTargetPct: number
  targetTicket?: number | null
  targetFullSharePct: number
  plannedAdsPct: number
  channel?: YoYChannelFilter
}

export type YoYGoalSimulationResult = {
  priorYear: number
  priorAnnualRevenue: number
  priorAnnualOrders: number
  priorAnnualUnits: number
  priorAvgTicket: number
  priorFullSharePct: number
  targetAnnualRevenue: number
  targetDeltaRevenue: number
  targetAvgTicket: number
  targetAnnualOrders: number
  targetAnnualUnits: number
  targetDailyAvgRevenue: number
  targetFullRevenue: number
  targetClassicRevenue: number
  plannedAdsAnnualBudget: number
  isEstimate: true
  assumptionsNote: string
  monthlyPlan: Array<{
    month: string // MM
    label: string
    priorRevenue: number
    priorSharePct: number
    targetRevenue: number
    targetDailyAvg: number
    targetUnits: number
    targetFullRevenue: number
    targetAdsBudget: number
    isSeasonalPeak: boolean
  }>
}

export type YoYComparisonResponse = {
  hasHistoricalData: boolean
  availableYears: number[]
  priorYear: number | null
  mode: YoYComparisonMode
  channelFilter: YoYChannelFilter
  listingTierFilter: YoYListingTierFilter
  logisticFilter: YoYLogisticFilter
  brandFilter: string | null
  search: string
  currentWindow: { from: string; to: string; days: number; elapsedDays: number; totalDaysInMonth: number }
  priorWindow: { from: string; to: string; days: number }
  currentDataAvailable: boolean
  currentChannelSplitAvailable: boolean
  modalityCoverage: {
    hasListingTier: boolean
    hasLogisticType: boolean
    unlinkedCurrentRows: number
    unlinkedCurrentRevenue: number
  }
  availableBrands: string[]
  currency: 'BRL'
  dataAsOfPrior: string | null
  dataAsOfCurrent: string | null
  batchSummary: {
    fileName: string
    sheetName: string
    importedAt: string
    dateFrom: string
    dateTo: string
    rowsValidMl: number
    duplicateKeys: number
    otherChannelsSkipped: number
  } | null
  kpis: YoYKpi[]
  financialUnavailableNote: string
  alerts: YoYAlert[]
  series: YoYSeriesPoint[]
  waterfall: YoYWaterfallStep[]
  channels: YoYChannelRow[]
  brands: YoYBrandRow[]
  skus: YoYSkuRow[]
  skuTotalCount: number
  recommendations: YoYRecommendedAction[]
  seasonalCurve: Array<{ month: string; label: string; revenue: number; sharePct: number; isPeak: boolean }>
  diagnosis: YoYDiagnosis | null
}

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const MONTH_LABELS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function daysBetweenInclusive(from: string, to: string): number {
  const f = Date.parse(`${from}T00:00:00Z`)
  const t = Date.parse(`${to}T00:00:00Z`)
  if (!Number.isFinite(f) || !Number.isFinite(t) || t < f) return 1
  return Math.floor((t - f) / 86400000) + 1
}

function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate()
}

function shiftYear(dateStr: string, deltaYears: number): string {
  const [yS, mS, dS] = dateStr.split('-')
  const y = Number(yS) + deltaYears
  const m = Number(mS)
  const d = Math.min(Number(dS), daysInMonth(y, m))
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function round2(val: number): number {
  return Math.round(val * 100) / 100
}

function round1(val: number): number {
  return Math.round(val * 10) / 10
}

function pctDelta(current: number, prior: number): number | null {
  if (prior <= 0) return null
  return round1(((current - prior) / prior) * 100)
}

function sumOrdersMap(
  map: Record<string, Record<string, number>>,
  from: string,
  to: string,
  channelFilter: YoYChannelFilter,
  isMonthlyKey: boolean,
): number {
  let total = 0
  const fromKey = isMonthlyKey ? from.slice(0, 7) : from
  const toKey = isMonthlyKey ? to.slice(0, 7) : to
  const chKey = channelFilter === 'all' ? 'all' : channelFilter
  for (const [k, chMap] of Object.entries(map)) {
    if (k >= fromKey && k <= toKey) {
      total += chMap[chKey] ?? 0
    }
  }
  return total
}

function isCancelled(line: SalesLine): boolean {
  return line.status_norm === 'cancelada' || line.status_norm === 'devolvida'
}

export function buildCatalogContext(
  salesLines: readonly SalesLine[],
  skuCostsMap: Map<string, number>,
  catalogStore?: CatalogStore,
): CatalogMatchContext {
  const knownSkus = new Set<string>()
  const knownEans = new Map<string, string>()
  const skusWithCogs = new Set<string>()

  if (catalogStore) {
    for (const p of catalogStore.getAllProducts()) {
      knownSkus.add(p.internalSku)
      if (p.ean) knownEans.set(normalizeEanKey(p.ean), p.internalSku)
      for (const alias of p.aliases ?? []) {
        const normAlias = normalizeEanKey(alias)
        if (normAlias) knownEans.set(normAlias, p.internalSku)
      }
    }
  }

  for (const line of salesLines) {
    const sku = normalizeSkuKey(line.sku)
    if (sku) knownSkus.add(sku)
    if (catalogStore && line.sku) {
      const resolved = catalogStore.resolveIdentifier({ sku: line.sku, listingId: line.listing_id })
      if (resolved.internalSku) {
        knownSkus.add(resolved.internalSku)
        const eanNorm = normalizeEanKey(resolved.ean ?? line.sku)
        if (eanNorm && !knownEans.has(eanNorm)) knownEans.set(eanNorm, resolved.internalSku)
      }
    }
  }
  for (const [skuKey, cost] of skuCostsMap.entries()) {
    const norm = normalizeSkuKey(skuKey)
    if (norm && cost > 0) {
      knownSkus.add(norm)
      skusWithCogs.add(norm)
    }
  }
  return { knownSkus, knownEans, skusWithCogs }
}

function buildCurrentWindow(
  salesLines: readonly SalesLine[],
  isExcluded: (line: SalesLine) => boolean,
  mode: YoYComparisonMode,
  requestedFrom?: string | null,
  requestedTo?: string | null,
): { from: string; to: string; days: number; elapsedDays: number; totalDaysInMonth: number; maxSalesDate: string | null } {
  const validDates = salesLines
    .filter((l) => !isExcluded(l) && l.order_date)
    .map((l) => l.order_date)
    .sort()
  const maxSalesDate = validDates.length > 0 ? validDates[validDates.length - 1] : null
  const minSalesDate = validDates.length > 0 ? validDates[0] : null

  const fallbackEnd = maxSalesDate ?? new Date().toISOString().slice(0, 10)
  let from = requestedFrom && /^\d{4}-\d{2}-\d{2}$/.test(requestedFrom) ? requestedFrom : ''
  let to = requestedTo && /^\d{4}-\d{2}-\d{2}$/.test(requestedTo) ? requestedTo : ''

  if (mode === 'month_run_rate') {
    const refDate = to || fallbackEnd
    const [yS, mS] = refDate.split('-')
    const y = Number(yS)
    const m = Number(mS)
    const totalD = daysInMonth(y, m)
    from = `${yS}-${mS}-01`
    const monthEnd = `${yS}-${mS}-${String(totalD).padStart(2, '0')}`
    const monthSalesMax = validDates.filter((d) => d.startsWith(`${yS}-${mS}`)).pop() ?? null
    const cappedTo = to && to.startsWith(`${yS}-${mS}`) ? to : monthSalesMax ?? monthEnd
    to = cappedTo < from ? from : cappedTo
    const elapsedDays = daysBetweenInclusive(from, to)
    return { from, to, days: elapsedDays, elapsedDays, totalDaysInMonth: totalD, maxSalesDate }
  }

  if (mode === 'quarterly_seasonal') {
    const refYear = Number((to || fallbackEnd).slice(0, 4))
    from = `${refYear}-01-01`
    // Ano até a última venda importada: comparar 12 meses com um ano em curso infla a queda.
    const yearEnd = `${refYear}-12-31`
    to = maxSalesDate && maxSalesDate.startsWith(String(refYear)) ? maxSalesDate : yearEnd
    if (requestedTo && requestedTo.startsWith(String(refYear)) && requestedTo < to) to = requestedTo
    const days = daysBetweenInclusive(from, to)
    return { from, to, days, elapsedDays: days, totalDaysInMonth: 31, maxSalesDate }
  }

  if (!from || !to) {
    to = fallbackEnd
    if (minSalesDate && minSalesDate.slice(0, 7) === to.slice(0, 7)) {
      from = `${to.slice(0, 7)}-01`
    } else {
      const endMs = Date.parse(`${to}T00:00:00Z`)
      from = new Date(endMs - 29 * 86400000).toISOString().slice(0, 10)
    }
  }
  if (from > to) [from, to] = [to, from]
  const days = daysBetweenInclusive(from, to)
  const [yS, mS] = to.split('-')
  return { from, to, days, elapsedDays: days, totalDaysInMonth: daysInMonth(Number(yS), Number(mS)), maxSalesDate }
}

export function computeYoYComparison(params: {
  yoyStore: YoYStore
  catalogStore?: CatalogStore
  salesLines: readonly SalesLine[]
  skuCostsMap: Map<string, number>
  mode?: YoYComparisonMode
  priorYear?: number | null
  channel?: YoYChannelFilter
  listingTier?: YoYListingTierFilter
  logisticType?: YoYLogisticFilter
  brand?: string | null
  search?: string | null
  from?: string | null
  to?: string | null
  hasCurrentAds?: boolean
  /** Com "ano até a data": usa o ano anterior inteiro, mesmo que o atual ainda esteja em curso. */
  priorFullYear?: boolean
}): YoYComparisonResponse {
  const { yoyStore, catalogStore, salesLines, skuCostsMap } = params
  const mode: YoYComparisonMode =
    params.mode === 'month_run_rate' || params.mode === 'quarterly_seasonal' ? params.mode : 'same_window'
  // Logística e canal são a mesma dimensão nas duas bases. O filtro vale para os dois anos.
  const requestedChannel: YoYChannelFilter =
    params.channel === 'ml_classic' || params.channel === 'ml_full' || params.channel === 'ml_02' ? params.channel : 'all'
  const channelFilter: YoYChannelFilter =
    requestedChannel !== 'all'
      ? requestedChannel
      : params.logisticType === 'full'
        ? 'ml_full'
        : params.logisticType === 'non_full'
          ? 'ml_classic'
          : 'all'
  // A base anterior não traz tipo de anúncio: filtrar só o ano atual criaria queda falsa.
  const listingTierFilter: YoYListingTierFilter = 'all'
  const logisticFilter: YoYLogisticFilter =
    params.logisticType === 'full' || params.logisticType === 'non_full' ? params.logisticType : 'all'
  const brandFilter = params.brand && params.brand.trim() && params.brand !== 'all' ? params.brand.trim() : null
  const search = (params.search ?? '').trim()
  const searchLower = search.toLowerCase()

  const batches = yoyStore.listBatches()
  const availableYears = [...new Set(batches.map((b) => b.year))].sort((a, b) => b - a)
  const priorYear = params.priorYear && availableYears.includes(params.priorYear) ? params.priorYear : availableYears[0] ?? null

  // Mesma regra dos dois lados: se a base anterior inclui cancelados, o ano atual também inclui.
  const baseIncludesCancelled = yoyStore.getBaseIncludesCancelled()
  const isExcluded = (line: SalesLine) => !baseIncludesCancelled && isCancelled(line)
  const curWin = buildCurrentWindow(salesLines, isExcluded, mode, params.from, params.to)

  if (!priorYear) {
    return {
      hasHistoricalData: false,
      availableYears: [],
      priorYear: null,
      mode,
      channelFilter,
      listingTierFilter,
      logisticFilter,
      brandFilter,
      search,
      currentWindow: {
        from: curWin.from,
        to: curWin.to,
        days: curWin.days,
        elapsedDays: curWin.elapsedDays,
        totalDaysInMonth: curWin.totalDaysInMonth,
      },
      priorWindow: { from: shiftYear(curWin.from, -1), to: shiftYear(curWin.to, -1), days: curWin.days },
      currentDataAvailable: salesLines.length > 0,
      currentChannelSplitAvailable: false,
      modalityCoverage: {
        hasListingTier: false,
        hasLogisticType: false,
        unlinkedCurrentRows: 0,
        unlinkedCurrentRevenue: 0,
      },
      availableBrands: [],
      currency: 'BRL',
      dataAsOfPrior: null,
      dataAsOfCurrent: curWin.maxSalesDate,
      batchSummary: null,
      kpis: [],
      financialUnavailableNote:
        'Importe a base histórica de 2025 para liberar a comparação anual, alertas de queda, simulador de meta e plano de ação.',
      alerts: [],
      series: [],
      waterfall: [],
      channels: [],
      brands: [],
      skus: [],
      skuTotalCount: 0,
      recommendations: [],
      seasonalCurve: [],
      diagnosis: null,
    }
  }

  const combined = yoyStore.getCombinedForYear(priorYear)
  const latestBatch = combined.batches[0] ?? null
  const allBrandsSet = new Set<string>()
  for (const f of combined.facts) allBrandsSet.add(f.brand)
  const availableBrands = [...allBrandsSet].sort((a, b) => a.localeCompare(b, 'pt-BR'))

  const priorFullYear = mode === 'quarterly_seasonal' && params.priorFullYear === true
  const samePeriodPriorTo = `${priorYear}${curWin.to.slice(4)}`

  // Determine exact prior comparison window
  const priorMonthPrefix = `${priorYear}-${curWin.from.slice(5, 7)}`
  const priorFrom =
    mode === 'quarterly_seasonal'
      ? `${priorYear}-01-01`
      : mode === 'month_run_rate'
        ? `${priorMonthPrefix}-01`
        : `${priorYear}${curWin.from.slice(4)}`
  const priorTo =
    priorFullYear
      ? `${priorYear}-12-31`
      : mode === 'month_run_rate'
        ? `${priorMonthPrefix}-${String(daysInMonth(priorYear, Number(curWin.from.slice(5, 7)))).padStart(2, '0')}`
        : (() => {
            const m = Number(curWin.to.slice(5, 7))
            const d = Math.min(Number(curWin.to.slice(8, 10)), daysInMonth(priorYear, m))
            return `${priorYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
          })()
  const priorDays = daysBetweenInclusive(priorFrom, priorTo)

  // Real seasonal curve over entire prior year (respecting channel/brand filter)
  const seasonalRevenueCents = Array<number>(12).fill(0)
  for (const f of combined.facts) {
    if (channelFilter !== 'all' && f.channel !== channelFilter) continue
    if (brandFilter && f.brand !== brandFilter) continue
    const idx = Number(f.month.slice(5, 7)) - 1
    if (idx >= 0 && idx < 12) seasonalRevenueCents[idx] += f.revenueCents
  }
  const annualPriorCents = seasonalRevenueCents.reduce((a, b) => a + b, 0)
  const avgMonthlyCents = annualPriorCents / 12
  const seasonalCurve = seasonalRevenueCents.map((cents, i) => ({
    month: String(i + 1).padStart(2, '0'),
    label: MONTH_LABELS[i],
    revenue: round2(cents / 100),
    sharePct: annualPriorCents > 0 ? round1((cents / annualPriorCents) * 100) : 0,
    isPeak: avgMonthlyCents > 0 && cents >= avgMonthlyCents * 1.15,
  }))
  const peakMonthSet = new Set(seasonalCurve.filter((m) => m.isPeak).map((m) => m.month))

  // Filter prior facts inside comparison window
  const matchFactFilter = (f: HistoricalDailyFact) => {
    if (brandFilter && f.brand !== brandFilter) return false
    if (searchLower) {
      const hay = `${f.sku} ${f.description} ${f.brand} ${f.ean}`.toLowerCase()
      if (!hay.includes(searchLower)) return false
    }
    return true
  }

  // Channel-level totals for prior period (always respecting brand/search, ignoring channelFilter so share works)
  const priorByChannel: Record<HistoricalMlChannel, { cents: number; units: number }> = {
    ml_classic: { cents: 0, units: 0 },
    ml_full: { cents: 0, units: 0 },
    ml_02: { cents: 0, units: 0 },
  }
  let priorTotalAllChannelsCents = 0
  let samePeriodPriorCents = 0
  const priorSkuMap = new Map<
    string,
    {
      sku: string
      ean: string
      description: string
      brand: string
      cents: number
      units: number
      byChannel: Record<HistoricalMlChannel, number>
    }
  >()
  const priorBrandMap = new Map<string, { cents: number; units: number; skus: Set<string> }>()
  const priorDailyMap = new Map<string, { cents: number; units: number }>()
  const priorMonthlyMap = new Map<string, { cents: number; units: number }>()

  const priorFullMonthlyMap = new Map<string, { cents: number; units: number }>()

  for (const f of combined.facts) {
    if (!matchFactFilter(f)) continue
    if (channelFilter === 'all' || f.channel === channelFilter) {
      const full = priorFullMonthlyMap.get(f.month.slice(5, 7)) ?? { cents: 0, units: 0 }
      full.cents += f.revenueCents
      full.units += f.units
      priorFullMonthlyMap.set(f.month.slice(5, 7), full)
    }
    if (f.date < priorFrom || f.date > priorTo) continue

    priorByChannel[f.channel].cents += f.revenueCents
    priorByChannel[f.channel].units += f.units
    priorTotalAllChannelsCents += f.revenueCents

    if (channelFilter !== 'all' && f.channel !== channelFilter) continue
    if (f.date <= samePeriodPriorTo) samePeriodPriorCents += f.revenueCents

    const sEntry = priorSkuMap.get(f.sku) ?? {
      sku: f.sku,
      ean: f.ean,
      description: f.description,
      brand: f.brand,
      cents: 0,
      units: 0,
      byChannel: { ml_classic: 0, ml_full: 0, ml_02: 0 },
    }
    sEntry.cents += f.revenueCents
    sEntry.units += f.units
    sEntry.byChannel[f.channel] += f.revenueCents
    if (!sEntry.ean && f.ean) sEntry.ean = f.ean
    if (!sEntry.description && f.description) sEntry.description = f.description
    priorSkuMap.set(f.sku, sEntry)

    const bEntry = priorBrandMap.get(f.brand) ?? { cents: 0, units: 0, skus: new Set() }
    bEntry.cents += f.revenueCents
    bEntry.units += f.units
    bEntry.skus.add(f.sku)
    priorBrandMap.set(f.brand, bEntry)

    const dEntry = priorDailyMap.get(f.date) ?? { cents: 0, units: 0 }
    dEntry.cents += f.revenueCents
    dEntry.units += f.units
    priorDailyMap.set(f.date, dEntry)

    const mKey = f.month.slice(5, 7)
    const mEntry = priorMonthlyMap.get(mKey) ?? { cents: 0, units: 0 }
    mEntry.cents += f.revenueCents
    mEntry.units += f.units
    priorMonthlyMap.set(mKey, mEntry)
  }

  let priorRevenueCents = 0
  let priorUnits = 0
  for (const s of priorSkuMap.values()) {
    priorRevenueCents += s.cents
    priorUnits += s.units
  }
  const canUseExactOrderCounts = !brandFilter && !searchLower
  const priorOrders = canUseExactOrderCounts
    ? mode === 'month_run_rate'
      ? sumOrdersMap(combined.monthlyOrdersByChannel, priorFrom, priorTo, channelFilter, true)
      : sumOrdersMap(combined.dailyOrdersByChannel, priorFrom, priorTo, channelFilter, false)
    : priorUnits // Fallback label handled transparently if filtered by brand/search

  // Build full-year EAN -> internal SKU fallback map from historical facts (ERP catalog still wins!)
  const priorEanToSku = new Map<string, string>()
  const priorMetaBySku = new Map<string, { ean: string; brand: string; description: string }>()
  for (const f of combined.facts) {
    const skuNorm = normalizeSkuKey(f.sku)
    if (!skuNorm) continue
    const eanNorm = normalizeEanKey(f.ean)
    if (eanNorm) {
      if (!priorEanToSku.has(eanNorm)) priorEanToSku.set(eanNorm, skuNorm)
      const trimmed = eanNorm.replace(/^0+/, '')
      if (trimmed.length >= 8 && !priorEanToSku.has(trimmed)) priorEanToSku.set(trimmed, skuNorm)
    }
    const prev = priorMetaBySku.get(skuNorm)
    if (!prev) {
      priorMetaBySku.set(skuNorm, { ean: f.ean || '', brand: f.brand, description: f.description })
    } else {
      if (!prev.ean && f.ean) prev.ean = f.ean
      if (!prev.description && f.description) prev.description = f.description
    }
  }

  // Filter current ML sales lines & bridge EAN -> canonical internal SKU
  let hasListingTier = false
  let hasLogisticType = false
  for (const line of salesLines) {
    if (isExcluded(line)) continue
    if (!line.order_date || line.order_date < curWin.from || line.order_date > curWin.to) continue
    if (line.listing_tier === 'classic' || line.listing_tier === 'premium') hasListingTier = true
    if (line.logistic_type === 'full' || line.logistic_type === 'non_full') hasLogisticType = true
  }

  const currentSkuMap = new Map<
    string,
    {
      key: string
      internalSku: string | null
      ean: string
      title: string
      brand: string | null
      ncm: string | null
      erpStock: number | null
      meliFullStock: number | null
      isLinked: boolean
      matchViaEan: boolean
      matchViaSku: boolean
      catalogOrigin: string | null
      cents: number
      units: number
      fullCents: number
      nonFullCents: number
      premiumCents: number
      classicCents: number
    }
  >()
  const currentByChannel: Record<HistoricalMlChannel, { cents: number; orders: Set<string>; units: number }> = {
    ml_classic: { cents: 0, orders: new Set(), units: 0 },
    ml_full: { cents: 0, orders: new Set(), units: 0 },
    ml_02: { cents: 0, orders: new Set(), units: 0 },
  }
  const currentDailyMap = new Map<string, { cents: number; units: number; orders: Set<string> }>()
  const currentMonthlyMap = new Map<string, { cents: number; units: number; orders: Set<string> }>()
  const currentOrdersSet = new Set<string>()
  const currentChannelSplitDetected = hasLogisticType
  let currentRevenueCents = 0
  let currentUnits = 0
  let currentLinesMatched = 0
  let cancelledCurrentCents = 0
  let currentAllChannelsCents = 0
  let unlinkedCurrentRows = 0
  let unlinkedCurrentCents = 0

  for (const line of salesLines) {
    if (!line.order_date || line.order_date < curWin.from || line.order_date > curWin.to) continue

    // Resolve canonical identity: CatalogStore (ERP > hist) -> 2025 EAN bridge -> MLB sem vínculo
    let resolvedKey = ''
    let resolvedInternalSku: string | null = null
    let resolvedEan = ''
    let resolvedBrand: string | null = null
    let resolvedNcm: string | null = null
    let resolvedErpStock: number | null = null
    let resolvedFullStock: number | null = null
    let resolvedOrigin: string | null = null
    let isLinked = false
    let matchViaEan = false
    let matchViaSku = false

    if (catalogStore) {
      const res = catalogStore.resolveIdentifier(
        { sku: line.sku, listingId: line.listing_id },
        priorEanToSku,
      )
      resolvedKey = res.key
      resolvedInternalSku = res.internalSku
      resolvedEan = res.ean ?? ''
      resolvedBrand = res.brand
      resolvedNcm = res.ncm
      resolvedErpStock = res.erpStock
      resolvedFullStock = res.meliFullStock
      resolvedOrigin = res.origin
      isLinked = res.isLinked
      matchViaEan = res.matchStatus === 'matched_ean'
      matchViaSku = res.matchStatus === 'matched_sku'
    } else {
      const rawSku = normalizeSkuKey(line.sku)
      const rawEan = normalizeEanKey(line.sku)
      const eanHit = rawEan ? priorEanToSku.get(rawEan) ?? priorEanToSku.get(rawEan.replace(/^0+/, '')) : undefined
      if (eanHit) {
        resolvedKey = eanHit
        resolvedInternalSku = eanHit
        resolvedEan = rawEan
        resolvedOrigin = 'historical_2025'
        isLinked = true
        matchViaEan = true
      } else if (rawSku && priorMetaBySku.has(rawSku)) {
        resolvedKey = rawSku
        resolvedInternalSku = rawSku
        resolvedEan = priorMetaBySku.get(rawSku)?.ean ?? ''
        resolvedOrigin = 'historical_2025'
        isLinked = true
        matchViaSku = true
      } else if (line.listing_id) {
        const mlb = line.listing_id.toUpperCase().replace(/[^A-Z0-9]/g, '')
        resolvedKey = mlb.startsWith('MLB') ? mlb : `MLB${mlb}`
        resolvedEan = rawEan
        isLinked = false
      } else {
        resolvedKey = rawSku || rawEan || 'SEM-ID'
        resolvedEan = rawEan
        isLinked = false
      }
    }

    const priorSkuInfo = priorSkuMap.get(resolvedKey) ?? priorMetaBySku.get(resolvedKey)
    const inferredBrand = resolvedBrand ?? priorSkuInfo?.brand ?? UNKNOWN_BRAND
    if (brandFilter && inferredBrand !== brandFilter) continue
    if (searchLower) {
      const hay = `${resolvedKey} ${resolvedInternalSku ?? ''} ${resolvedEan} ${line.sku ?? ''} ${line.listing_id ?? ''} ${line.title ?? ''} ${inferredBrand}`.toLowerCase()
      if (!hay.includes(searchLower)) continue
    }

    const lineCents = Math.round((line.line_amount ?? 0) * 100)
    // Mesmo recorte do ano anterior. Sem coluna de logística (ou na conta 02, que não tem
    // origem atual) não há par comparável: fica indisponível, nunca o total da conta.
    const inChannel =
      channelFilter === 'all' ||
      (channelFilter === 'ml_full' && line.logistic_type === 'full') ||
      (channelFilter === 'ml_classic' && line.logistic_type === 'non_full')
    if (isCancelled(line)) {
      if (inChannel) cancelledCurrentCents += lineCents
      if (isExcluded(line)) continue
    }
    // A abertura por canal usa a conta toda, para a participação não virar 100% no filtro.
    currentAllChannelsCents += lineCents
    if (hasLogisticType && (line.logistic_type === 'full' || line.logistic_type === 'non_full')) {
      const chBucket: HistoricalMlChannel = line.logistic_type === 'full' ? 'ml_full' : 'ml_classic'
      currentByChannel[chBucket].cents += lineCents
      currentByChannel[chBucket].units += line.units
      if (line.order_number) currentByChannel[chBucket].orders.add(line.order_number)
    }
    if (!inChannel) continue
    currentLinesMatched++
    currentRevenueCents += lineCents
    currentUnits += line.units
    if (line.order_number) currentOrdersSet.add(line.order_number)
    if (!isLinked) {
      unlinkedCurrentRows++
      unlinkedCurrentCents += lineCents
    }

    const sCur = currentSkuMap.get(resolvedKey) ?? {
      key: resolvedKey,
      internalSku: resolvedInternalSku,
      ean: resolvedEan,
      title: line.title ?? '',
      brand: inferredBrand,
      ncm: resolvedNcm,
      erpStock: resolvedErpStock,
      meliFullStock: resolvedFullStock,
      isLinked,
      matchViaEan,
      matchViaSku,
      catalogOrigin: resolvedOrigin,
      cents: 0,
      units: 0,
      fullCents: 0,
      nonFullCents: 0,
      premiumCents: 0,
      classicCents: 0,
    }
    sCur.cents += lineCents
    sCur.units += line.units
    if (line.logistic_type === 'full') sCur.fullCents += lineCents
    else if (line.logistic_type === 'non_full') sCur.nonFullCents += lineCents
    if (line.listing_tier === 'premium') sCur.premiumCents += lineCents
    else if (line.listing_tier === 'classic') sCur.classicCents += lineCents
    if (!sCur.title && line.title) sCur.title = line.title
    if (!sCur.ean && resolvedEan) sCur.ean = resolvedEan
    if (sCur.erpStock === null && resolvedErpStock !== null) sCur.erpStock = resolvedErpStock
    if (sCur.meliFullStock === null && resolvedFullStock !== null) sCur.meliFullStock = resolvedFullStock
    if (matchViaEan) sCur.matchViaEan = true
    if (matchViaSku) sCur.matchViaSku = true
    if (isLinked) sCur.isLinked = true
    currentSkuMap.set(resolvedKey, sCur)

    const dCur = currentDailyMap.get(line.order_date) ?? { cents: 0, units: 0, orders: new Set() }
    dCur.cents += lineCents
    dCur.units += line.units
    if (line.order_number) dCur.orders.add(line.order_number)
    currentDailyMap.set(line.order_date, dCur)

    const mKey = line.order_date.slice(5, 7)
    const mCur = currentMonthlyMap.get(mKey) ?? { cents: 0, units: 0, orders: new Set() }
    mCur.cents += lineCents
    mCur.units += line.units
    if (line.order_number) mCur.orders.add(line.order_number)
    currentMonthlyMap.set(mKey, mCur)
  }

  const currentDataAvailable = currentLinesMatched > 0
  const currentOrders = currentOrdersSet.size
  const runRateFactor =
    mode === 'month_run_rate' && curWin.elapsedDays > 0 && curWin.elapsedDays < curWin.totalDaysInMonth
      ? curWin.totalDaysInMonth / curWin.elapsedDays
      : 1

  const currentFullSharePct =
    currentChannelSplitDetected && currentAllChannelsCents > 0
      ? round1((currentByChannel.ml_full.cents / currentAllChannelsCents) * 100)
      : null

  const priorRevenue = round2(priorRevenueCents / 100)
  const currentRevenue = currentDataAvailable ? round2(currentRevenueCents / 100) : null
  const projectedRevenue =
    currentDataAvailable && mode === 'month_run_rate' ? round2((currentRevenueCents * runRateFactor) / 100) : null

  const effectiveCurrentRevForDelta = projectedRevenue ?? currentRevenue
  const priorAvgTicket = priorOrders > 0 ? round2(priorRevenue / priorOrders) : null
  const currentAvgTicket = currentDataAvailable && currentOrders > 0 ? round2((currentRevenue ?? 0) / currentOrders) : null

  const priorFullSharePct =
    priorTotalAllChannelsCents > 0 ? round1((priorByChannel.ml_full.cents / priorTotalAllChannelsCents) * 100) : 0

  // KPI strip
  const kpis: YoYKpi[] = [
    {
      id: 'gross_revenue',
      label: mode === 'month_run_rate' ? 'Receita bruta (ritmo vs 2025)' : 'Receita bruta ML',
      currentValue: currentRevenue,
      priorValue: priorRevenue,
      projectedValue: projectedRevenue,
      deltaAbs: effectiveCurrentRevForDelta !== null ? round2(effectiveCurrentRevForDelta - priorRevenue) : null,
      deltaPct: effectiveCurrentRevForDelta !== null ? pctDelta(effectiveCurrentRevForDelta, priorRevenue) : null,
      deltaUnit: 'pct',
      unit: 'currency',
      qualityStatus: currentDataAvailable ? (mode === 'month_run_rate' && runRateFactor > 1 ? 'partial' : 'complete') : 'partial',
      note:
        !currentDataAvailable
          ? channelFilter === 'ml_02'
            ? `Não há vendas atuais identificadas como conta 02; exibindo só ${priorYear}.`
            : channelFilter !== 'all' && !hasLogisticType
              ? `O relatório atual não separa Full; exibindo só ${priorYear}.`
              : `Sem vendas atuais importadas neste período; exibindo só ${priorYear}.`
          : mode === 'month_run_rate' && runRateFactor > 1
            ? `Projeção linear com base em ${curWin.elapsedDays} de ${curWin.totalDaysInMonth} dias do mês.`
            : priorFullYear && curWin.to.slice(5) < '12-31'
              ? `${priorYear} inteiro contra ${curWin.to.slice(0, 4)} até ${curWin.to.slice(8, 10)}/${curWin.to.slice(5, 7)}.`
              : baseIncludesCancelled
              ? 'Com cancelados e devolvidos nos dois anos.'
              : 'Sem cancelados e devolvidos nos dois anos.',
    },
    {
      id: 'orders_units',
      label: canUseExactOrderCounts ? 'Pedidos únicos ML' : 'Unidades vendidas',
      currentValue: currentDataAvailable ? (canUseExactOrderCounts ? currentOrders : currentUnits) : null,
      priorValue: canUseExactOrderCounts ? priorOrders : priorUnits,
      projectedValue:
        currentDataAvailable && mode === 'month_run_rate' && runRateFactor > 1
          ? Math.round((canUseExactOrderCounts ? currentOrders : currentUnits) * runRateFactor)
          : null,
      deltaAbs: currentDataAvailable
        ? Math.round(
            (canUseExactOrderCounts ? currentOrders : currentUnits) * (mode === 'month_run_rate' ? runRateFactor : 1) -
              (canUseExactOrderCounts ? priorOrders : priorUnits),
          )
        : null,
      deltaPct: currentDataAvailable
        ? pctDelta(
            (canUseExactOrderCounts ? currentOrders : currentUnits) * (mode === 'month_run_rate' ? runRateFactor : 1),
            canUseExactOrderCounts ? priorOrders : priorUnits,
          )
        : null,
      deltaUnit: 'pct',
      unit: 'count',
      qualityStatus: currentDataAvailable ? 'complete' : 'partial',
      note: canUseExactOrderCounts ? `${priorUnits.toLocaleString('pt-BR')} un. em ${priorYear}` : 'Filtrado por marca/busca',
    },
    {
      id: 'avg_ticket',
      label: canUseExactOrderCounts ? 'Ticket médio por pedido' : 'Preço médio por unidade',
      currentValue: currentDataAvailable
        ? canUseExactOrderCounts
          ? currentAvgTicket
          : currentUnits > 0
            ? round2((currentRevenue ?? 0) / currentUnits)
            : null
        : null,
      priorValue: canUseExactOrderCounts
        ? priorAvgTicket
        : priorUnits > 0
          ? round2(priorRevenue / priorUnits)
          : null,
      projectedValue: null,
      deltaAbs:
        currentDataAvailable && priorAvgTicket !== null && currentAvgTicket !== null && canUseExactOrderCounts
          ? round2(currentAvgTicket - priorAvgTicket)
          : null,
      deltaPct:
        currentDataAvailable && priorAvgTicket !== null && currentAvgTicket !== null && canUseExactOrderCounts
          ? pctDelta(currentAvgTicket, priorAvgTicket)
          : null,
      deltaUnit: 'pct',
      unit: 'currency',
      qualityStatus: currentDataAvailable ? 'complete' : 'partial',
      note: 'Receita bruta dividida pelo total de pedidos únicos do canal.',
    },
    {
      id: 'full_share',
      label: 'Participação Meli Full',
      currentValue: currentFullSharePct,
      priorValue: priorFullSharePct,
      projectedValue: null,
      deltaAbs: currentFullSharePct !== null ? round1(currentFullSharePct - priorFullSharePct) : null,
      deltaPct: currentFullSharePct !== null ? round1(currentFullSharePct - priorFullSharePct) : null,
      deltaUnit: 'pp',
      unit: 'percent',
      qualityStatus: currentFullSharePct !== null ? 'complete' : 'unavailable',
      note:
        currentFullSharePct !== null
          ? 'Participação real calculada pela coluna de logística da base ML atual.'
          : 'O relatório padrão de vendas atual não trouxe coluna de logística (Full vs Não-Full); exibindo mix histórico de 2025.',
    },
  ]

  // Time series
  const series: YoYSeriesPoint[] = []
  if (mode === 'quarterly_seasonal') {
    for (let i = 0; i < 12; i++) {
      const mStr = String(i + 1).padStart(2, '0')
      // Meses depois do corte não entram nos indicadores; aparecem cheios como referência sazonal.
      const p =
        (mStr > curWin.to.slice(5, 7) ? priorFullMonthlyMap.get(mStr) : priorMonthlyMap.get(mStr)) ?? { cents: 0, units: 0 }
      const c = currentMonthlyMap.get(mStr) ?? null
      series.push({
        key: mStr,
        label: MONTH_LABELS[i],
        priorRevenue: round2(p.cents / 100),
        currentRevenue: c ? round2(c.cents / 100) : null,
        projectedRevenue: null,
        priorOrders: canUseExactOrderCounts
          ? mStr === curWin.to.slice(5, 7)
            ? sumOrdersMap(combined.dailyOrdersByChannel, `${priorYear}-${mStr}-01`, priorFullYear ? `${priorYear}-${mStr}-31` : priorTo, channelFilter, false)
            : combined.monthlyOrdersByChannel[`${priorYear}-${mStr}`]?.[channelFilter === 'all' ? 'all' : channelFilter] ?? 0
          : 0,
        currentOrders: c ? c.orders.size : null,
        priorUnits: p.units,
        currentUnits: c ? c.units : null,
        isSeasonalPeak: peakMonthSet.has(mStr),
      })
    }
  } else if (mode === 'month_run_rate') {
    const mStr = curWin.from.slice(5, 7)
    const mNum = Number(mStr)
    const totalD = curWin.totalDaysInMonth
    let cumPrior = 0
    let cumCur = 0
    const dailyRunRate = curWin.elapsedDays > 0 ? currentRevenueCents / curWin.elapsedDays : 0
    for (let day = 1; day <= totalD; day++) {
      const dStr = String(day).padStart(2, '0')
      const pKey = `${priorYear}-${mStr}-${dStr}`
      const cKey = `${curWin.from.slice(0, 4)}-${mStr}-${dStr}`
      const p = priorDailyMap.get(pKey)
      const c = currentDailyMap.get(cKey)
      cumPrior += p?.cents ?? 0
      if (day <= curWin.elapsedDays) cumCur += c?.cents ?? 0
      series.push({
        key: dStr,
        label: `${dStr}/${mStr}`,
        priorRevenue: round2(cumPrior / 100),
        currentRevenue: currentDataAvailable && day <= curWin.elapsedDays ? round2(cumCur / 100) : null,
        projectedRevenue: currentDataAvailable && day >= curWin.elapsedDays ? round2((dailyRunRate * day) / 100) : null,
        priorOrders: canUseExactOrderCounts
          ? combined.dailyOrdersByChannel[pKey]?.[channelFilter === 'all' ? 'all' : channelFilter] ?? 0
          : 0,
        currentOrders: c ? c.orders.size : null,
        priorUnits: p?.units ?? 0,
        currentUnits: c ? c.units : null,
        isSeasonalPeak: peakMonthSet.has(String(mNum).padStart(2, '0')),
      })
    }
  } else {
    // same_window daily series aligned by day index
    const startMs = Date.parse(`${curWin.from}T00:00:00Z`)
    const pStartMs = Date.parse(`${priorFrom}T00:00:00Z`)
    for (let i = 0; i < curWin.days; i++) {
      const cDate = new Date(startMs + i * 86400000).toISOString().slice(0, 10)
      const pDate = new Date(pStartMs + i * 86400000).toISOString().slice(0, 10)
      const p = priorDailyMap.get(pDate)
      const c = currentDailyMap.get(cDate)
      series.push({
        key: cDate,
        label: `${cDate.slice(8, 10)}/${cDate.slice(5, 7)}`,
        priorRevenue: round2((p?.cents ?? 0) / 100),
        currentRevenue: currentDataAvailable ? round2((c?.cents ?? 0) / 100) : null,
        projectedRevenue: null,
        priorOrders: canUseExactOrderCounts
          ? combined.dailyOrdersByChannel[pDate]?.[channelFilter === 'all' ? 'all' : channelFilter] ?? 0
          : 0,
        currentOrders: c ? c.orders.size : null,
        priorUnits: p?.units ?? 0,
        currentUnits: c ? c.units : null,
        isSeasonalPeak: peakMonthSet.has(cDate.slice(5, 7)),
      })
    }
  }

  // Channel breakdown
  const channels: YoYChannelRow[] = (['ml_classic', 'ml_full', 'ml_02'] as HistoricalMlChannel[]).map((ch) => {
    const pCents = priorByChannel[ch].cents
    const pOrders = canUseExactOrderCounts
      ? mode === 'month_run_rate'
        ? sumOrdersMap(combined.monthlyOrdersByChannel, priorFrom, priorTo, ch, true)
        : sumOrdersMap(combined.dailyOrdersByChannel, priorFrom, priorTo, ch, false)
      : 0
    const splitAvailable = currentChannelSplitDetected && (ch === 'ml_full' || ch === 'ml_classic')
    const cCents = splitAvailable ? currentByChannel[ch].cents : null
    const cRev = cCents !== null ? round2(cCents / 100) : null
    const pRev = round2(pCents / 100)
    const cShare =
      cCents !== null && currentAllChannelsCents > 0 ? round1((cCents / currentAllChannelsCents) * 100) : null
    const pShare = priorTotalAllChannelsCents > 0 ? round1((pCents / priorTotalAllChannelsCents) * 100) : 0
    return {
      channel: ch,
      label: HISTORICAL_CHANNEL_LABELS[ch],
      priorRevenue: pRev,
      priorOrders: pOrders,
      priorUnits: priorByChannel[ch].units,
      priorSharePct: pShare,
      currentRevenue: cRev,
      currentOrders: splitAvailable ? currentByChannel[ch].orders.size : null,
      currentSharePct: cShare,
      deltaRevenue: cRev !== null ? round2(cRev - pRev) : null,
      deltaPct: cRev !== null ? pctDelta(cRev, pRev) : null,
      deltaSharePp: cShare !== null ? round1(cShare - pShare) : null,
      splitAvailable,
    }
  })

  // SKU match matrix (SKU interno -> EAN bridge -> only_prior / only_current / unlinked_mlb)
  const allSkuKeys = new Set<string>([...priorSkuMap.keys(), ...currentSkuMap.keys()])
  const skus: YoYSkuRow[] = []
  let skuNewRevenue = 0
  let skuLostRevenue = 0
  let commonVolumeEffect = 0
  let commonTicketEffect = 0

  for (const skuKey of allSkuKeys) {
    const p = priorSkuMap.get(skuKey)
    const c = currentSkuMap.get(skuKey)
    const catalogProd = catalogStore?.getProduct(skuKey) ?? null

    const pRev = p ? round2(p.cents / 100) : 0
    const cRev = c ? round2(c.cents / 100) : 0
    const delta = round2(cRev - pRev)
    const hasCogs = skuCostsMap.has(skuKey) && (skuCostsMap.get(skuKey) ?? 0) > 0

    let matchStatus: YoYSkuRow['matchStatus'] = 'only_prior'
    let matchLabel = 'Só 2025'
    let isLinked = true
    if (p && c) {
      if (c.matchViaEan) {
        matchStatus = 'matched_ean'
        matchLabel = 'Vínculo por EAN'
      } else {
        matchStatus = 'matched_sku'
        matchLabel = 'Vínculo por SKU interno'
      }
    } else if (!p && c) {
      if (!c.isLinked) {
        matchStatus = 'unlinked_mlb'
        matchLabel = 'Sem vínculo interno'
        isLinked = false
      } else {
        matchStatus = 'only_current'
        matchLabel = c.matchViaEan ? 'Vínculo por EAN (só atual)' : 'Só atual'
      }
    } else if (p && !c) {
      matchStatus = 'only_prior'
      matchLabel = 'Só 2025'
    }

    if (currentDataAvailable) {
      if (matchStatus === 'only_current' || matchStatus === 'unlinked_mlb') skuNewRevenue += cRev
      else if (matchStatus === 'only_prior') skuLostRevenue -= pRev
      else if (p && c && p.units > 0 && c.units > 0) {
        const pUnitPrice = pRev / p.units
        const cUnitPrice = cRev / c.units
        commonVolumeEffect += (c.units - p.units) * pUnitPrice
        commonTicketEffect += (cUnitPrice - pUnitPrice) * c.units
      }
    }

    let topChannel: HistoricalMlChannel | null = null
    if (p) {
      const sorted = (['ml_classic', 'ml_full', 'ml_02'] as HistoricalMlChannel[]).sort(
        (a, b) => p.byChannel[b] - p.byChannel[a],
      )
      topChannel = p.byChannel[sorted[0]] > 0 ? sorted[0] : null
    }

    const sharePct = priorRevenue > 0 ? round1((pRev / priorRevenue) * 100) : 0
    let quadrant: YoYSkuRow['quadrant'] = 'alavanca'
    if (matchStatus === 'only_current' || matchStatus === 'unlinked_mlb') quadrant = 'oportunidade'
    else if (matchStatus === 'only_prior' || (currentDataAvailable && cRev < pRev * 0.5)) quadrant = 'churn_risco'
    else if (currentDataAvailable && cRev < pRev) quadrant = 'recuperacao'
    else if (!currentDataAvailable && sharePct >= 1) quadrant = 'alavanca'

    const erpStock = c?.erpStock ?? catalogProd?.erpStock ?? null
    const meliFullStock = c?.meliFullStock ?? catalogProd?.meliFullStock ?? null
    const ncm = c?.ncm ?? catalogProd?.ncm ?? null
    const ean = c?.ean || p?.ean || catalogProd?.ean || ''
    const internalSku = isLinked ? (c?.internalSku ?? catalogProd?.internalSku ?? (p ? skuKey : null)) : null

    const fullTotalMod = c ? c.fullCents + c.nonFullCents : 0
    const tierTotalMod = c ? c.premiumCents + c.classicCents : 0
    const fullSharePct =
      fullTotalMod > 0
        ? round1((c!.fullCents / fullTotalMod) * 100)
        : p && p.cents > 0
          ? round1((p.byChannel.ml_full / p.cents) * 100)
          : null
    const premiumSharePct = tierTotalMod > 0 ? round1((c!.premiumCents / tierTotalMod) * 100) : null
    const classicSharePct = tierTotalMod > 0 ? round1((c!.classicCents / tierTotalMod) * 100) : null

    const sources: string[] = []
    if (p) sources.push(`Histórico ${priorYear}`)
    if (c) sources.push('Vendas ML atual')
    if (catalogProd?.origin === 'erp_import') sources.push('ERP')
    const gaps: string[] = []
    if (!isLinked) gaps.push('Sem vínculo interno')
    if (!hasCogs) gaps.push('Sem CMV')
    if (erpStock === null) gaps.push('Sem estoque ERP')
    if (meliFullStock === null) gaps.push('Sem estoque Full')
    if (c && !hasLogisticType) gaps.push('Logística atual indisponível')

    skus.push({
      sku: skuKey,
      internalSku,
      ean,
      ncm,
      description: catalogProd?.description || p?.description || c?.title || skuKey,
      brand: catalogProd?.brand || p?.brand || c?.brand || UNKNOWN_BRAND,
      matchStatus,
      matchLabel,
      isLinked,
      hasCogs,
      erpStock,
      meliFullStock,
      fullSharePct,
      premiumSharePct,
      classicSharePct,
      sources,
      gaps,
      priorRevenue: pRev,
      priorUnits: p?.units ?? 0,
      currentRevenue: cRev,
      currentUnits: c?.units ?? 0,
      deltaRevenue: delta,
      deltaPct: pRev > 0 ? pctDelta(cRev, pRev) : null,
      priorSharePct: sharePct,
      topChannel,
      quadrant,
    })
  }
  skus.sort((a, b) => (currentDataAvailable ? Math.abs(b.deltaRevenue) - Math.abs(a.deltaRevenue) : b.priorRevenue - a.priorRevenue))

  // Brands aggregation
  const brandCurMap = new Map<string, { cents: number; units: number; activeSkus: Set<string> }>()
  for (const s of skus) {
    if (s.currentRevenue > 0 || s.currentUnits > 0) {
      const b = brandCurMap.get(s.brand) ?? { cents: 0, units: 0, activeSkus: new Set() }
      b.cents += Math.round(s.currentRevenue * 100)
      b.units += s.currentUnits
      b.activeSkus.add(s.sku)
      brandCurMap.set(s.brand, b)
    }
  }
  const allBrandNames = new Set<string>([...priorBrandMap.keys(), ...brandCurMap.keys()])
  const brands: YoYBrandRow[] = [...allBrandNames].map((brand) => {
    const p = priorBrandMap.get(brand)
    const c = brandCurMap.get(brand)
    const pRev = p ? round2(p.cents / 100) : 0
    const cRev = c ? round2(c.cents / 100) : 0
    const delta = round2(cRev - pRev)
    const dPct = pctDelta(cRev, pRev)
    let status: YoYBrandRow['status'] = 'stable'
    if (!p && c) status = 'new_current'
    else if (p && (!c || cRev === 0)) status = 'absent_current'
    else if (dPct !== null && dPct >= 5) status = 'scaling'
    else if (dPct !== null && dPct <= -10) status = 'declining'

    return {
      brand,
      priorRevenue: pRev,
      priorUnits: p?.units ?? 0,
      priorSharePct: priorRevenue > 0 ? round1((pRev / priorRevenue) * 100) : 0,
      currentRevenue: cRev,
      currentUnits: c?.units ?? 0,
      deltaRevenue: delta,
      deltaPct: dPct,
      skuCountPrior: p?.skus.size ?? 0,
      skuCountActiveCurrent: c?.activeSkus.size ?? 0,
      status,
    }
  })
  brands.sort((a, b) => b.priorRevenue - a.priorRevenue || b.currentRevenue - a.currentRevenue)

  // Waterfall decomposition (reconciles cleanly to currentRevenue - priorRevenue!)
  const waterfall: YoYWaterfallStep[] = []
  if (currentDataAvailable && currentRevenue !== null) {
    const diffTotal = round2(currentRevenue - priorRevenue)
    const volRounded = round2(commonVolumeEffect)
    const priceRounded = round2(commonTicketEffect)
    const newRounded = round2(skuNewRevenue)
    const lostRounded = round2(skuLostRevenue)
    const residual = round2(diffTotal - (volRounded + priceRounded + newRounded + lostRounded))
    waterfall.push(
      { id: 'base', label: `Base ${priorYear}`, value: priorRevenue, kind: 'base', note: baseIncludesCancelled ? 'Receita bruta, com cancelados e devolvidos' : 'Receita bruta do período de referência' },
      { id: 'volume', label: 'Volume SKUs ativos', value: volRounded, kind: 'delta', note: 'Efeito quantidade nos itens presentes nos dois anos' },
      { id: 'ticket', label: 'Preço médio SKUs', value: priceRounded, kind: 'delta', note: 'Efeito preço unitário nos itens comparáveis' },
      { id: 'new_skus', label: 'SKUs novos', value: newRounded, kind: 'delta', note: 'Receita de itens sem venda no período de 2025' },
      { id: 'lost_skus', label: 'SKUs sem venda', value: lostRounded, kind: 'delta', note: 'Receita de 2025 que ainda não girou em 2026' },
    )
    if (Math.abs(residual) >= 1) {
      waterfall.push({ id: 'mix', label: 'Ajuste de arredond.', value: residual, kind: 'delta', note: 'Resíduo de reconciliação' })
    }
    waterfall.push({ id: 'total', label: 'Atual', value: currentRevenue, kind: 'total', note: 'Receita bruta atual no recorte selecionado' })
  } else {
    // When no current ML lines exist yet, show the 2025 composition waterfall by ML channel
    waterfall.push(
      { id: 'ml_classic', label: 'Fora do Full', value: round2(priorByChannel.ml_classic.cents / 100), kind: 'delta', note: 'Contribuição em 2025' },
      { id: 'ml_full', label: 'Meli Full', value: round2(priorByChannel.ml_full.cents / 100), kind: 'delta', note: 'Contribuição em 2025' },
      { id: 'ml_02', label: 'ML 02', value: round2(priorByChannel.ml_02.cents / 100), kind: 'delta', note: 'Contribuição em 2025' },
      { id: 'total', label: `Total ML ${priorYear}`, value: round2(priorTotalAllChannelsCents / 100), kind: 'total', note: 'Receita consolidada ML' },
    )
  }

  // Alerts
  const alerts: YoYAlert[] = []
  if (currentDataAvailable && currentRevenue !== null) {
    const revDeltaPct = pctDelta(effectiveCurrentRevForDelta ?? currentRevenue, priorRevenue)
    if (revDeltaPct !== null && revDeltaPct <= -10) {
      alerts.push({
        id: 'alert-rev-drop',
        severity: 'critical',
        category: 'revenue_drop',
        title: `Queda de receita ML de ${Math.abs(revDeltaPct).toFixed(1)}% vs ${priorYear}`,
        detail: `Diferença de R$ ${(priorRevenue - (effectiveCurrentRevForDelta ?? currentRevenue)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} abaixo do mesmo período de ${priorYear}.`,
        targetType: 'conta',
        targetId: null,
        targetLabel: 'Mercado Livre',
        deltaLabel: `${revDeltaPct.toFixed(1)}%`,
        actionHint: 'Priorizar SKUs perdidos e revisão de estoque/campanhas nas marcas líderes.',
      })
    } else if (revDeltaPct !== null && revDeltaPct >= 10) {
      alerts.push({
        id: 'alert-rev-grow',
        severity: 'opportunity',
        category: 'growth',
        title: `Crescimento de +${revDeltaPct.toFixed(1)}% vs ${priorYear}`,
        detail: 'Ritmo acima do período de referência; proteja estoque dos itens de maior giro.',
        targetType: 'conta',
        targetId: null,
        targetLabel: 'Mercado Livre',
        deltaLabel: `+${revDeltaPct.toFixed(1)}%`,
        actionHint: 'Reforçar abastecimento Full para evitar ruptura.',
      })
    }

    const lostTopSkus = skus.filter((s) => s.matchStatus === 'only_prior' && s.priorRevenue >= 5000).slice(0, 2)
    for (const s of lostTopSkus) {
      alerts.push({
        id: `alert-sku-lost-${s.sku}`,
        severity: 'warning',
        category: 'sku_churn',
        title: `SKU campeão sem giro: ${s.sku}`,
        detail: `Gerou R$ ${s.priorRevenue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} em ${priorYear} (${s.brand}) e não aparece no recorte atual.`,
        targetType: 'sku',
        targetId: s.sku,
        targetLabel: s.sku,
        deltaLabel: '−100%',
        actionHint: 'Checar estoque, pausa de anúncio ou alteração de SKU/código.',
      })
    }
  } else {
    alerts.push({
      id: 'alert-no-current',
      severity: 'warning',
      category: 'channel_share',
      title: `Base ${priorYear} pronta — importe vendas atuais para comparar desvios`,
      detail: `Participação histórica: Full ${priorFullSharePct.toFixed(1)}% · fora do Full ${(100 - priorFullSharePct - (priorTotalAllChannelsCents > 0 ? round1((priorByChannel.ml_02.cents / priorTotalAllChannelsCents) * 100) : 0)).toFixed(1)}%.`,
      targetType: 'conta',
      targetId: null,
      targetLabel: 'Mercado Livre',
      deltaLabel: `${priorFullSharePct.toFixed(1)}% Full`,
      actionHint: 'Suba o relatório de Vendas ML atual na tela de Importar planilhas.',
    })
  }

  const topNoCogs = skus.filter((s) => !s.hasCogs && s.priorRevenue > 0).length
  if (topNoCogs > 0) {
    alerts.push({
      id: 'alert-missing-cogs',
      severity: 'warning',
      category: 'missing_cogs',
      title: `${topNoCogs.toLocaleString('pt-BR')} SKUs de ${priorYear} ainda sem CMV cadastrado`,
      detail: 'Sem custo unitário, o app exibe receita bruta mas mantém margem líquida indisponível.',
      targetType: 'conta',
      targetId: null,
      targetLabel: 'Catálogo CMV',
      deltaLabel: `${topNoCogs} pendentes`,
      actionHint: 'Subir planilha de custos em Custos e despesas.',
    })
  }

  const diagnosis =
    currentDataAvailable && currentRevenue !== null
      ? buildYoYDiagnosis({
          priorYear,
          currentYear: Number(curWin.to.slice(0, 4)),
          from: curWin.from,
          to: curWin.to,
          priorRevenue,
          priorUnits,
          currentRevenue,
          currentUnits,
          baseIncludesCancelled,
          samePeriodPriorRevenue: priorFullYear && curWin.to.slice(5) < '12-31' ? round2(samePeriodPriorCents / 100) : null,
          cancelledCurrentRevenue: round2(cancelledCurrentCents / 100),
          accountWithoutCurrentRevenue: channelFilter === 'all' ? round2(priorByChannel.ml_02.cents / 100) : 0,
          unlinkedCurrentRevenue: round2(unlinkedCurrentCents / 100),
          products: skus,
          channels: channelFilter === 'all'
            ? channels.map((c) => ({ key: c.channel, label: c.label, priorRevenue: c.priorRevenue, currentRevenue: c.currentRevenue }))
            : [],
          months: [...new Set([...priorMonthlyMap.keys(), ...currentMonthlyMap.keys()])].sort().map((key) => ({
            key,
            label: MONTH_NAMES[Number(key) - 1],
            priorRevenue: round2((priorMonthlyMap.get(key)?.cents ?? 0) / 100),
            currentRevenue: round2((currentMonthlyMap.get(key)?.cents ?? 0) / 100),
          })),
          hasCosts: skuCostsMap.size > 0,
          hasCurrentAds: params.hasCurrentAds === true,
        })
      : null

  // Action recommendations (idempotent sourceKey)
  const promotedMap = yoyStore.getPromotedKeysMap()
  const recommendations: YoYRecommendedAction[] = []

  const topPriorOrDropping = currentDataAvailable
    ? skus.filter((s) => s.quadrant === 'churn_risco' || s.quadrant === 'recuperacao').slice(0, 6)
    : skus.slice(0, 5)

  for (const s of topPriorOrDropping) {
    const isLost = currentDataAvailable && s.matchStatus === 'only_prior'
    const key = `yoy-${priorYear}-${isLost ? 'reactivate' : currentDataAvailable ? 'recover' : 'protect'}-${s.sku}`
    recommendations.push({
      sourceKey: key,
      category: isLost ? 'reativacao' : currentDataAvailable ? 'recuperacao' : 'escala',
      priority: s.priorSharePct >= 3 || s.priorRevenue >= 20000 ? 'alta' : 'media',
      lever: isLost ? 'estoque' : s.hasCogs ? 'ads' : 'cmv',
      targetType: 'sku',
      targetId: s.sku,
      targetLabel: `${s.sku} · ${s.brand}`,
      title: isLost
        ? `Reativar SKU ${s.sku} (R$ ${s.priorRevenue.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} em ${priorYear})`
        : currentDataAvailable
          ? `Recuperar queda em ${s.sku} (${s.deltaPct !== null ? `${s.deltaPct.toFixed(1)}%` : 'queda'})`
          : `Proteger líder de ${priorYear}: ${s.sku}`,
      hypothesis: isLost
        ? `SKU faturou R$ ${s.priorRevenue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} em ${priorYear} (${s.priorUnits} un.) e está parado no recorte atual. Reativar anúncio e validar estoque recupera receita.`
        : `Item representa ${s.priorSharePct.toFixed(1)}% da receita ML de ${priorYear}. ${s.hasCogs ? 'Revisar preço, conversão e verba de Ads.' : 'Completar CMV antes de acelerar mídia.'}`,
      metricKey: 'net_revenue',
      metricLabel: 'Receita bruta ML',
      metricUnit: 'currency',
      direction: 'higher',
      baselineValue: currentDataAvailable ? s.currentRevenue : s.priorRevenue,
      targetValue: round2(s.priorRevenue * 1.1),
      impactRevenueEstimate: currentDataAvailable ? Math.max(0, round2(s.priorRevenue - s.currentRevenue)) : round2(s.priorRevenue * 0.1),
      promotedActionId: promotedMap[key] ?? null,
    })
  }

  // Brand-level share/full defense recommendation
  const topBrand = brands[0]
  if (topBrand && priorFullSharePct >= 15) {
    const key = `yoy-${priorYear}-share-full-${channelFilter}`
    recommendations.push({
      sourceKey: key,
      category: 'share_full',
      priority: 'alta',
      lever: 'estoque',
      targetType: 'conta',
      targetId: null,
      targetLabel: 'Meli Full',
      title: `Planejar envio Meli Full para manter share acima de ${Math.round(priorFullSharePct)}%`,
      hypothesis: `Em ${priorYear}, o Full representou ${priorFullSharePct.toFixed(1)}% do faturamento ML. Garantir cobertura de 30–45 dias nos SKUs curva A antes dos picos sazonais protege conversão e frete.`,
      metricKey: 'net_revenue',
      metricLabel: 'Receita bruta ML',
      metricUnit: 'currency',
      direction: 'higher',
      baselineValue: round2(priorByChannel.ml_full.cents / 100),
      targetValue: round2((priorByChannel.ml_full.cents / 100) * 1.15),
      impactRevenueEstimate: round2((priorByChannel.ml_full.cents / 100) * 0.15),
      promotedActionId: promotedMap[key] ?? null,
    })
  }

  if (topNoCogs > 0) {
    const key = `yoy-${priorYear}-missing-cogs-batch`
    recommendations.push({
      sourceKey: key,
      category: 'cadastro_cmv',
      priority: 'alta',
      lever: 'cmv',
      targetType: 'conta',
      targetId: null,
      targetLabel: 'Custos e despesas',
      title: `Cadastrar CMV dos ${Math.min(50, topNoCogs)} maiores SKUs de ${priorYear}`,
      hypothesis: 'Sem CMV, a comparação anual fica restrita a receita bruta. Cadastrar os 50 líderes libera análise real de margem e ACOS de equilíbrio.',
      metricKey: 'contribution_margin_pct',
      metricLabel: 'Cobertura de CMV',
      metricUnit: 'percent',
      direction: 'higher',
      baselineValue: null,
      targetValue: 80,
      impactRevenueEstimate: null,
      promotedActionId: promotedMap[key] ?? null,
    })
  }

  return {
    hasHistoricalData: true,
    availableYears,
    priorYear,
    mode,
    channelFilter,
    listingTierFilter,
    logisticFilter,
    brandFilter,
    search,
    currentWindow: {
      from: curWin.from,
      to: curWin.to,
      days: curWin.days,
      elapsedDays: curWin.elapsedDays,
      totalDaysInMonth: curWin.totalDaysInMonth,
    },
    priorWindow: { from: priorFrom, to: priorTo, days: priorDays },
    currentDataAvailable,
    currentChannelSplitAvailable: currentChannelSplitDetected,
    modalityCoverage: {
      hasListingTier,
      hasLogisticType,
      unlinkedCurrentRows,
      unlinkedCurrentRevenue: round2(unlinkedCurrentCents / 100),
    },
    availableBrands,
    currency: 'BRL',
    dataAsOfPrior: latestBatch?.dateTo ?? null,
    dataAsOfCurrent: curWin.maxSalesDate,
    batchSummary: latestBatch
      ? {
          fileName: latestBatch.fileName,
          sheetName: latestBatch.sheetName,
          importedAt: latestBatch.importedAt,
          dateFrom: latestBatch.dateFrom,
          dateTo: latestBatch.dateTo,
          rowsValidMl: latestBatch.rowsValidMl,
          duplicateKeys: latestBatch.duplicateOrderSkuChannelKeys,
          otherChannelsSkipped: latestBatch.otherChannelsSkipped,
        }
      : null,
    kpis,
    financialUnavailableNote:
      'A base histórica de 2025 traz receita comercial bruta. Margem líquida, tarifas, frete e ACOS de 2025 permanecem indisponíveis até importação de custos/mídia compatíveis.',
    alerts,
    series,
    waterfall,
    channels,
    brands: brands.slice(0, 40),
    skus: skus.slice(0, 120),
    skuTotalCount: skus.length,
    recommendations,
    seasonalCurve,
    diagnosis,
  }
}

export function simulateYoYGoal(yoyStore: YoYStore, input: YoYGoalSimulationInput): YoYGoalSimulationResult {
  const years = [...new Set(yoyStore.listBatches().map((b) => b.year))].sort((a, b) => b - a)
  const priorYear = input.priorYear && years.includes(input.priorYear) ? input.priorYear : years[0]
  if (!priorYear) {
    throw new Error('Importe uma base histórica antes de simular metas anuais.')
  }

  const channelFilter: YoYChannelFilter =
    input.channel === 'ml_classic' || input.channel === 'ml_full' || input.channel === 'ml_02' ? input.channel : 'all'

  const combined = yoyStore.getCombinedForYear(priorYear)
  const monthlyCents = Array<number>(12).fill(0)
  const monthlyUnits = Array<number>(12).fill(0)
  let fullCents = 0
  let totalAllCents = 0

  for (const f of combined.facts) {
    totalAllCents += f.revenueCents
    if (f.channel === 'ml_full') fullCents += f.revenueCents
    if (channelFilter !== 'all' && f.channel !== channelFilter) continue
    const idx = Number(f.month.slice(5, 7)) - 1
    if (idx >= 0 && idx < 12) {
      monthlyCents[idx] += f.revenueCents
      monthlyUnits[idx] += f.units
    }
  }

  const priorAnnualCents = monthlyCents.reduce((a, b) => a + b, 0)
  const priorAnnualUnits = monthlyUnits.reduce((a, b) => a + b, 0)
  const priorAnnualOrders = sumOrdersMap(
    combined.monthlyOrdersByChannel,
    `${priorYear}-01-01`,
    `${priorYear}-12-31`,
    channelFilter,
    true,
  )
  const priorAnnualRevenue = round2(priorAnnualCents / 100)
  const priorAvgTicket = priorAnnualOrders > 0 ? round2(priorAnnualRevenue / priorAnnualOrders) : 0
  const priorUnitPrice = priorAnnualUnits > 0 ? priorAnnualRevenue / priorAnnualUnits : 0
  const priorFullSharePct = totalAllCents > 0 ? round1((fullCents / totalAllCents) * 100) : 0

  const growthFactor = 1 + input.growthTargetPct / 100
  const targetAnnualRevenue = round2(priorAnnualRevenue * growthFactor)
  const targetDeltaRevenue = round2(targetAnnualRevenue - priorAnnualRevenue)
  const targetAvgTicket = input.targetTicket && input.targetTicket > 0 ? round2(input.targetTicket) : priorAvgTicket
  const targetAnnualOrders = targetAvgTicket > 0 ? Math.ceil(targetAnnualRevenue / targetAvgTicket) : 0
  const priceRatio = priorAvgTicket > 0 && targetAvgTicket > 0 ? targetAvgTicket / priorAvgTicket : 1
  const targetAnnualUnits = priorUnitPrice > 0 ? Math.ceil(targetAnnualRevenue / (priorUnitPrice * priceRatio)) : 0
  const avgMonthly = priorAnnualCents / 12
  const clampedFullShare = Math.min(100, Math.max(0, input.targetFullSharePct))
  const clampedAdsPct = Math.min(50, Math.max(0, input.plannedAdsPct))

  const monthlyPlan = monthlyCents.map((cents, i) => {
    const share = priorAnnualCents > 0 ? cents / priorAnnualCents : 1 / 12
    const mRev = round2(targetAnnualRevenue * share)
    const days = daysInMonth(priorYear + 1, i + 1)
    const mUnits = priorAnnualUnits > 0 ? Math.ceil(targetAnnualUnits * (monthlyUnits[i] / priorAnnualUnits)) : Math.ceil(targetAnnualUnits / 12)
    return {
      month: String(i + 1).padStart(2, '0'),
      label: MONTH_LABELS[i],
      priorRevenue: round2(cents / 100),
      priorSharePct: round1(share * 100),
      targetRevenue: mRev,
      targetDailyAvg: round2(mRev / days),
      targetUnits: mUnits,
      targetFullRevenue: round2((mRev * clampedFullShare) / 100),
      targetAdsBudget: round2((mRev * clampedAdsPct) / 100),
      isSeasonalPeak: avgMonthly > 0 && cents >= avgMonthly * 1.15,
    }
  })

  return {
    priorYear,
    priorAnnualRevenue,
    priorAnnualOrders,
    priorAnnualUnits,
    priorAvgTicket,
    priorFullSharePct,
    targetAnnualRevenue,
    targetDeltaRevenue,
    targetAvgTicket,
    targetAnnualOrders,
    targetAnnualUnits,
    targetDailyAvgRevenue: round2(targetAnnualRevenue / 365),
    targetFullRevenue: round2((targetAnnualRevenue * clampedFullShare) / 100),
    targetClassicRevenue: round2((targetAnnualRevenue * (100 - clampedFullShare)) / 100),
    plannedAdsAnnualBudget: round2((targetAnnualRevenue * clampedAdsPct) / 100),
    isEstimate: true,
    assumptionsNote: `Estimativa de planejamento distribuída pela curva sazonal real de ${priorYear}. A verba de Ads de ${clampedAdsPct.toFixed(1)}% é um teto planejado (não substitui gasto efetivo nem margem real).`,
    monthlyPlan,
  }
}
