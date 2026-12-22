export type HistoricalMlChannel = 'ml_classic' | 'ml_full' | 'ml_02'
export type YoYComparisonMode = 'same_window' | 'month_run_rate' | 'quarterly_seasonal'
export type YoYChannelFilter = 'all' | HistoricalMlChannel
export type YoYListingTierFilter = 'all' | 'classic' | 'premium'
export type YoYLogisticFilter = 'all' | 'full' | 'non_full'
export type YoYChecklistCategory = 'recuperacao' | 'escala' | 'share_full' | 'estoque' | 'cadastro_cmv'

export type HistoricalColumnKey =
  | 'order_id'
  | 'date'
  | 'month'
  | 'channel'
  | 'ean'
  | 'sku'
  | 'description'
  | 'brand'
  | 'qty'
  | 'unit_price'
  | 'total'

export type HistoricalColumnMapping = Record<HistoricalColumnKey, number | null>

export type SheetSummary = {
  name: string
  index: number
  headerRow: number
  headers: string[]
  sampleRows: string[][]
  suggestedMapping: HistoricalColumnMapping
  mlChannelsDetected: string[]
  otherChannelsDetected: string[]
  isLikelySalesBase: boolean
}

export type HistoricalInspectResult = {
  fileName: string
  fileSizeBytes: number
  fileHash: string
  detectedFormat: 'xlsx' | 'csv'
  extensionMismatch: boolean
  sheets: SheetSummary[]
  recommendedSheet: string
  warnings: string[]
}

export type HistoricalPreviewResult = {
  fileName: string
  fileHash: string
  detectedFormat: 'xlsx' | 'csv'
  sheetName: string
  year: number
  dateFrom: string | null
  dateTo: string | null
  rowsRead: number
  rowsValidMl: number
  rowsIgnoredOtherChannel: number
  rowsInvalid: number
  rowsMissingSku: number
  rowsMissingEan: number
  rowsMissingCachedFormula: number
  duplicateOrderSkuChannelKeys: number
  uniqueOrders: number
  uniqueSkus: number
  totalUnits: number
  totalGrossRevenueCents: number
  byChannel: Array<{
    channel: HistoricalMlChannel
    label: string
    rows: number
    orders: number
    units: number
    revenueCents: number
    sharePct: number
  }>
  otherChannelsCount: Array<{ rawChannel: string; rows: number; revenueCents: number }>
  sampleMlRows: Array<{
    rowNumber: number
    orderId: string
    date: string
    rawChannel: string
    channel: HistoricalMlChannel
    sku: string
    ean: string
    brand: string
    description: string
    qty: number
    totalCents: number
  }>
  matchSummary: {
    matchedBySku: number
    matchedByEan: number
    unmatched: number
    totalHistoricalSkus: number
    coveragePct: number
    withCogsCount: number
  }
  warnings: string[]
  canCommit: boolean
  mappingUsed: HistoricalColumnMapping
  headers: string[]
}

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
  internalSku?: string | null
  ean: string
  ncm?: string | null
  description: string
  brand: string
  matchStatus: 'matched_sku' | 'matched_ean' | 'only_prior' | 'only_current' | 'unlinked_mlb'
  matchLabel?: string
  isLinked?: boolean
  hasCogs: boolean
  erpStock?: number | null
  meliFullStock?: number | null
  fullSharePct?: number | null
  premiumSharePct?: number | null
  classicSharePct?: number | null
  sources?: string[]
  gaps?: string[]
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

export type YoYDiagnosisProduct = {
  sku: string
  ean: string
  description: string
  brand: string
  priorRevenue: number
  currentRevenue: number
  deltaRevenue: number
  deltaPct: number | null
  priorUnits: number
  currentUnits: number
  shareOfLossPct: number
  volumeEffect: number | null
  priceEffect: number | null
  driver: 'sem_venda' | 'volume' | 'preco'
}

export type YoYDiagnosisGroup = {
  key: string
  label: string
  priorRevenue: number
  currentRevenue: number
  deltaRevenue: number
  deltaPct: number | null
}

export type YoYDiagnosis = {
  statements: Array<{
    context: 'conta' | 'cancelamento' | 'mes' | 'canal' | 'marca' | 'produto' | 'confiabilidade'
    title: string
    detail: string
  }>
  baseIncludesCancelled: boolean
  priorYearIsComplete?: boolean
  scenarios: Array<Omit<YoYDiagnosisGroup, 'key'> & { id: string }>
  products: {
    byValue: YoYDiagnosisProduct[]
    byPct: YoYDiagnosisProduct[]
    stopped: YoYDiagnosisProduct[]
    pctMinPriorRevenue: number
    totalLoss: number
    totalGain: number
    decliningCount: number
    countForHalfLoss: number
  }
  brands: YoYDiagnosisGroup[]
  channels: YoYDiagnosisGroup[]
  months: YoYDiagnosisGroup[]
  unlinkedCurrentRevenue: number
  unlinkedCurrentSharePct: number
  pending: Array<{ id: string; title: string; impact: string; request: string }>
}

export type YoYComparisonResponse = {
  hasHistoricalData: boolean
  availableYears: number[]
  priorYear: number | null
  mode: YoYComparisonMode
  channelFilter: YoYChannelFilter
  listingTierFilter?: YoYListingTierFilter
  logisticFilter?: YoYLogisticFilter
  brandFilter: string | null
  search: string
  currentWindow: { from: string; to: string; days: number; elapsedDays: number; totalDaysInMonth: number }
  priorWindow: { from: string; to: string; days: number }
  currentDataAvailable: boolean
  currentChannelSplitAvailable: boolean
  modalityCoverage?: {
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
  diagnosis?: YoYDiagnosis | null
  seasonalCurve: Array<{ month: string; label: string; revenue: number; sharePct: number; isPeak: boolean }>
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
    month: string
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

export type YoYChecklistItem = {
  id: string
  weekKey: string
  title: string
  description: string
  category: YoYChecklistCategory
  targetType: 'sku' | 'marca' | 'canal' | 'conta'
  targetId: string | null
  targetLabel: string
  goalMetric: string | null
  done: boolean
  doneAt: string | null
  linkedGrowthActionId: string | null
  createdAt: string
  updatedAt: string
}

export const CHANNEL_FILTER_LABELS: Record<YoYChannelFilter, string> = {
  all: 'Todos ML',
  ml_classic: 'Fora do Full',
  ml_full: 'Meli Full',
  ml_02: 'ML 02',
}

export const CATEGORY_LABELS: Record<YoYChecklistCategory, string> = {
  recuperacao: 'Recuperação',
  escala: 'Escala',
  share_full: 'Share Full',
  estoque: 'Estoque',
  cadastro_cmv: 'CMV / Cadastro',
}

export const COLUMN_FIELD_LABELS: Record<HistoricalColumnKey, string> = {
  order_id: 'Pedido',
  date: 'Data / Dados',
  month: 'Mês',
  channel: 'Canal *',
  ean: 'EAN',
  sku: 'SKU / Produto',
  description: 'Descrição',
  brand: 'Marca',
  qty: 'Quantidade',
  unit_price: 'Preço unit.',
  total: 'Total *',
}
