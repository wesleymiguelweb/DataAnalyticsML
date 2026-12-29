import express, { type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_UPLOAD_BYTES, type Hints } from './server/mlParsers'
import { buildActionQueue, cancelRule, decideAction, saveRule, undoAction, type QueueInput } from './server/actionQueue'
import { buildAdsForecast } from './server/adsForecast'
import { buildAdsFunnel } from './server/adsFunnel'
import { buildStockRisk, buildStopped, currentStock, knownSkus, leadDays, manualStock, saveLead, saveStock, saveStockText } from './server/stock'
import { buildAdsReadiness, buildSaleProblems, minimumRoas, saveChecklist } from './server/strategy'
import { cancelAdjustment, fromJournal, saveAdjustment, saveGoal } from './server/adsTuning'
import { buildAdsExports } from './server/adsExports'
import { buildBrandAllocation } from './server/brandAllocation'
import { mlStore } from './server/mlStore'
import { planningStore, readSpreadsheetRows } from './server/planningStore'
import { proportionZTest, wilsonInterval } from './server/stats'
import { labSqlEngine } from './server/labSql'
import { HISTORY_START, PROFILE, RATE_FIELDS, buildCostImpact, buildCostProducts, costHeadline, isCostKey, readCostValue, type RateField } from './server/costs'
import { buildDataQuality } from './server/dataQuality'
import { buildNetResult, readNetFilters } from './server/netResult'
import { buildIndirectFlows, buildOriginProducts, buildSalesOrigin } from './server/salesOrigin'
import {
  inspectHistoricalFile,
  processHistoricalFile,
  type HistoricalColumnKey,
  type HistoricalPreviewOptions,
} from './server/yoyHistorical'
import { yoyStore, type YoYChecklistCategory } from './server/yoyStore'
import {
  buildCatalogContext,
  computeYoYComparison,
  simulateYoYGoal,
  type YoYChannelFilter,
  type YoYComparisonMode,
  type YoYListingTierFilter,
  type YoYLogisticFilter,
} from './server/yoyAnalytics'
import { catalogStore, type CatalogOrigin } from './server/catalogStore'
import {
  MAX_ERP_UPLOAD_BYTES,
  parseErpCatalogFile,
  type ErpColumnMapping,
} from './server/catalogParser'
import {
  budgetStore,
  buildAllocationRecommendation,
  buildAnalysisTemplates,
  buildBusinessIntelligence,
  buildCockpit,
  acosLimits,
  buildCpcControl,
  buildIndicatorReview,
  buildIntelligenceSkills,
  buildQuickOptions,
  getAdsAssumptions,
  runAnalysisTemplate,
  runQuickAnalysis,
  saveAcosTargets,
  saveAdsAssumptions,
} from './server/mlAnalytics'
import {
  getDataFrameEda,
  getDataFramePreview,
  getDataFrameStatusSummary,
} from './server/mlDataframe'
import { buildBrandBudget } from './server/brandBudget'
import { brandCaps } from './server/brandCap'
import { buildGoalBudget, type GoalBudgetInput, type Plan } from './server/goalBudget'
import { registerAdsSettings } from './server/adsSettingsApi'
import { adsSettings, alignType } from './server/adsSettings'
import { duringRequest, subscribeState } from './server/stateEvents'
import { buildBrandPlan, compareBrandPlan } from './server/brandPlan'
import { buildProjection } from './server/projection'
import { buildSourceReconciliation } from './server/sourceReconciliation'
import { calculateProductScenario } from './server/productCalculator'
import { settingsStore as sharedSettings, type SettingsStore } from './server/settingsStore'
import { lastSaveFailure, saveFailureCount } from './server/localFile'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = Number(process.env.PORT) || 3000
// Uso local: só este computador acessa. O app não tem senha e guarda dados de venda; para abrir na rede, defina HOST.
const HOST = process.env.HOST?.trim() || '127.0.0.1'
const IS_PROD = process.env.NODE_ENV === 'production' || process.argv.includes('--production')

function readJsonFixture<T = Record<string, unknown>>(relPath: string, fallback: T): T {
  try {
    const full = path.join(__dirname, relPath)
    return JSON.parse(fs.readFileSync(full, 'utf-8')) as T
  } catch {
    return fallback
  }
}

/** Roteiro fixo de análise da Rotina semanal (textos e ordem dos passos, sem números). */
const routinePlan = (() => {
  const plan = readJsonFixture<{ plan?: unknown }>('src/features/routine/__fixtures__/routine_week.json', {}).plan
  return Array.isArray(plan) ? plan : []
})()

// --- In-memory state mirroring backend/app/main.py seed data ---

type AnalysisInput = {
  id: string
  workspace_id: string
  profile_id: string
  title: string
  analysis_type: string
  campaign_id: string | null
  campaign_name: string | null
  ad_id: string | null
  ad_title: string | null
  sku: string | null
  currency_code: string
  period_start: string | null
  period_end: string | null
  data_origin: string
  listing_type: string
  sale_price: number
  fixed_fee_per_unit: number
  platform_fee_percent: number
  cogs: number
  packaging_cost: number
  seller_shipping: number
  tax_rate_percent: number
  returns_units: number
  returns_amount: number
  organic_units: number
  organic_revenue: number
  organic_impressions: number
  organic_clicks: number
  ads_units: number
  current_spend: number
  current_revenue: number
  ads_impressions: number
  ads_clicks: number
  target_acos_percent: number
  suggested_budget: number
  lost_impression_share_budget: number
  lost_impression_share_rank: number
  analyst_notes: string
  status: string
  updated_at: string
}

const fmt = (n: number, places = 2): string => (Number.isFinite(n) ? n.toFixed(places) : '0.00')

function computeAnalysis(a: AnalysisInput) {
  const totalUnits = a.organic_units + a.ads_units
  const totalGrossRevenue = a.organic_revenue + a.current_revenue
  const totalNetRevenue = Math.max(0, totalGrossRevenue - a.returns_amount)
  const totalFees = totalUnits * (a.fixed_fee_per_unit + (a.sale_price * a.platform_fee_percent) / 100)
  const totalCogs = totalUnits * a.cogs
  const totalPackaging = totalUnits * a.packaging_cost
  const totalShipping = totalUnits * a.seller_shipping
  const totalTaxes = (totalNetRevenue * a.tax_rate_percent) / 100
  const contributionBeforeAds = totalNetRevenue - totalFees - totalCogs - totalPackaging - totalShipping - totalTaxes
  const contributionAfterAds = contributionBeforeAds - a.current_spend
  const acos = a.current_revenue > 0 ? (a.current_spend / a.current_revenue) * 100 : 0
  const tacos = totalNetRevenue > 0 ? (a.current_spend / totalNetRevenue) * 100 : 0
  const roas = a.current_spend > 0 ? a.current_revenue / a.current_spend : 0
  const breakEvenAcos = a.current_revenue > 0 ? (contributionBeforeAds / a.current_revenue) * 100 : 0
  const marginPct = totalNetRevenue > 0 ? (contributionAfterAds / totalNetRevenue) * 100 : 0
  const adsSharePct = totalGrossRevenue > 0 ? (a.current_revenue / totalGrossRevenue) * 100 : 0

  let healthCluster: 'champion' | 'drain' | 'opportunity_budget' | 'opportunity_rank' = 'champion'
  let recommendedAction = 'Manter performance e monitorar ACOS.'
  if (contributionAfterAds < 0 || acos > breakEvenAcos) {
    healthCluster = 'drain'
    recommendedAction = 'Reduzir gasto de Ads, revisar preço ou ajustar modalidade.'
  } else if (a.lost_impression_share_budget >= 15) {
    healthCluster = 'opportunity_budget'
    recommendedAction = 'Aumentar orçamento diário para capturar impressões perdidas.'
  } else if (a.lost_impression_share_rank >= 10) {
    healthCluster = 'opportunity_rank'
    recommendedAction = 'Otimizar título, preço ou lance para melhorar posicionamento.'
  }

  return {
    id: a.id,
    workspace_id: a.workspace_id,
    profile_id: a.profile_id,
    title: a.title,
    analysis_type: a.analysis_type,
    campaign_id: a.campaign_id,
    campaign_name: a.campaign_name,
    ad_id: a.ad_id,
    ad_title: a.ad_title,
    sku: a.sku,
    currency_code: a.currency_code,
    period_start: a.period_start,
    period_end: a.period_end,
    data_origin: a.data_origin,
    listing_type: a.listing_type,
    sale_price: fmt(a.sale_price),
    fixed_fee_per_unit: fmt(a.fixed_fee_per_unit),
    platform_fee_percent: fmt(a.platform_fee_percent),
    cogs: fmt(a.cogs),
    packaging_cost: fmt(a.packaging_cost),
    seller_shipping: fmt(a.seller_shipping),
    tax_rate_percent: fmt(a.tax_rate_percent),
    returns_units: a.returns_units,
    returns_amount: fmt(a.returns_amount),
    organic_units: a.organic_units,
    organic_revenue: fmt(a.organic_revenue),
    organic_impressions: a.organic_impressions,
    organic_clicks: a.organic_clicks,
    ads_units: a.ads_units,
    current_spend: fmt(a.current_spend),
    current_revenue: fmt(a.current_revenue),
    ads_impressions: a.ads_impressions,
    ads_clicks: a.ads_clicks,
    target_acos_percent: fmt(a.target_acos_percent),
    suggested_budget: fmt(a.suggested_budget),
    lost_impression_share_budget: fmt(a.lost_impression_share_budget, 1),
    lost_impression_share_rank: fmt(a.lost_impression_share_rank, 1),
    current_acos_percent: fmt(acos),
    break_even_acos_percent: fmt(breakEvenAcos),
    current_roas_multiple: fmt(roas),
    tacos_percent: fmt(tacos),
    contribution_before_ads: fmt(contributionBeforeAds),
    contribution_after_ads: fmt(contributionAfterAds),
    total_gross_revenue: fmt(totalGrossRevenue),
    total_net_revenue: fmt(totalNetRevenue),
    total_packaging: fmt(totalPackaging),
    contribution_margin_percent: fmt(marginPct),
    ads_revenue_share_percent: fmt(adsSharePct),
    health_cluster: healthCluster,
    recommended_action: recommendedAction,
    analyst_notes: a.analyst_notes,
    status: a.status,
    updated_at: a.updated_at,
  }
}

const nowIso = () => new Date().toISOString()

const settingsStore = sharedSettings as unknown as SettingsStore<AnalysisInput>

mlStore.useAdsSettings(() => adsSettings.view())
mlStore.useCosts(() => planningStore.costBook(settingsStore.companyProfile))

/** Imposto e embalagem têm vigência e vivem nas entradas de custo; o perfil mostra o valor em uso hoje. */
const profileWithCosts = (): Record<string, unknown> => {
  const book = planningStore.costBook(settingsStore.companyProfile)
  const day = mlStore.getStateSnapshot().dataRange.vendas?.to ?? nowIso().slice(0, 10)
  const text = (v: number | null) => (v === null ? null : v.toFixed(2))
  return { ...settingsStore.companyProfile, effective_tax_rate_percent: text(book.taxPct(day)), packaging_cost: text(book.packaging(day)) }
}

const toNum = (v: unknown, fallback = 0): number => {
  if (v === null || v === undefined || v === '') return fallback
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : fallback
}

// --- Express App ---

const ALLOWED_EXTS = new Set(['.xlsx', '.xlsm', '.csv'])

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase()
    if (!ALLOWED_EXTS.has(ext)) {
      return cb(new Error('Formato não suportado. Envie arquivos .xlsx, .xlsm ou .csv.'))
    }
    cb(null, true)
  },
})

const parseFormHints = (body: Record<string, unknown> | undefined): Hints => {
  if (!body) return {}
  const hints: Hints = {}
  if (typeof body.period_start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.period_start.trim())) {
    hints.period_start = body.period_start.trim()
  }
  if (typeof body.period_end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.period_end.trim())) {
    hints.period_end = body.period_end.trim()
  }
  if (typeof body.captured_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.captured_on.trim())) {
    hints.captured_on = body.captured_on.trim()
  }
  return hints
}

const app = express()
app.use(express.json({ limit: '5mb' }))

// Quem grava avisa: a aba que gravou recebe o cabeçalho e recalcula tudo; as outras recebem o evento.
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET') return next()
  const client = req.header('X-Client-Id') ?? null
  duringRequest(client, () => { if (!res.headersSent) res.setHeader('X-State-Changed', '1') }, next)
})

// Alteração que não chegou ao disco se perde ao fechar o app: a resposta precisa dizer isso, não "salvo".
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET') return next()
  const before = saveFailureCount()
  const send = res.json.bind(res)
  res.json = (body: unknown) => {
    if (saveFailureCount() === before || res.statusCode >= 400) return send(body)
    res.status(507)
    return send({ detail: `A alteração não foi gravada em disco e será perdida ao fechar o app (${lastSaveFailure()}). Verifique espaço e permissão da pasta data.` })
  }
  next()
})
// Planilhas do vendedor guardadas em public/ não são páginas do app.
app.use('/assets/aistudio', (_req: Request, res: Response) => {
  res.status(404).end()
})

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', database: mlStore.getPersistence(), version: '0.4.0', live: mlStore.getSummaryCounts(), runtime: 'node-local', last_save_failure: lastSaveFailure() })
})

// Auth (local transparent mode by default)
app.get('/api/v1/auth/status', (_req: Request, res: Response) => {
  res.json({
    enabled: false,
    authenticated: false,
    operators: 0,
    production: false,
    admin_missing: false,
    principal: null,
  })
})
app.post('/api/v1/auth/login', (req: Request, res: Response) => {
  res.json({ operator_id: String(req.body?.operator_id || 'admin'), name: 'Operador', role: 'admin' })
})
app.post('/api/v1/auth/logout', (_req: Request, res: Response) => {
  res.json({ ok: true })
})
app.get('/api/v1/auth/operators', (_req: Request, res: Response) => {
  res.json({ items: [] })
})
app.get('/api/v1/auth/workspaces', (_req: Request, res: Response) => {
  res.json({ items: [{ id: 'ws_principal', workspace_id: 'ws_principal', name: 'Loja Principal' }] })
})

// Server-Sent Events stream with live import notifications
app.get('/api/v1/events/stream', (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.write(': connected\n\n')
  const unsubscribe = mlStore.subscribe((event) => {
    try {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    } catch {
      // Ignore write failures on closing sockets
    }
  })
  const stopState = subscribeState((event) => { res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`) })
  const timer = setInterval(() => {
    res.write(': keep-alive\n\n')
  }, 25_000)
  req.on('close', () => {
    clearInterval(timer)
    unsubscribe()
    stopState()
  })
})

// Multipart Mercado Livre report upload: preview & commit (persistido em data/ml-reports-state.json)
app.post('/api/v1/ml-reports/preview', upload.single('file'), async (req: Request, res: Response) => {
  if (!req.file?.buffer) {
    return res.status(422).json({ detail: 'Nenhum arquivo enviado.' })
  }
  try {
    const hints = parseFormHints(req.body as Record<string, unknown> | undefined)
    const preview = await mlStore.previewReport(req.file.buffer, req.file.originalname, hints)
    return res.json(preview)
  } catch (err) {
    console.error('Preview error:', err)
    const msg = err instanceof Error ? err.message : 'Falha ao ler o arquivo.'
    return res.status(422).json({ detail: `Não foi possível ler o arquivo: ${msg}` })
  }
})

app.post('/api/v1/ml-reports/commit', upload.single('file'), async (req: Request, res: Response) => {
  if (!req.file?.buffer) {
    return res.status(422).json({ detail: 'Nenhum arquivo enviado.' })
  }
  const confirm = String((req.body as Record<string, unknown> | undefined)?.confirm ?? '').toLowerCase()
  if (confirm !== 'true' && confirm !== '1') {
    return res.status(422).json({ detail: 'Confirmação obrigatória (confirm=true) para publicar o lote.' })
  }
  try {
    const hints = parseFormHints(req.body as Record<string, unknown> | undefined)
    const outcome = await mlStore.commitReport(req.file.buffer, req.file.originalname, hints)
    if (!outcome.ok) {
      return res.status(outcome.status).json({ detail: outcome.detail })
    }
    const dataframeStatus = getDataFrameStatusSummary(mlStore.getStateSnapshot())
    return res.json({ ...outcome.data, dataframe_status: dataframeStatus })
  } catch (err) {
    console.error('Commit error:', err)
    const msg = err instanceof Error ? err.message : 'Falha ao publicar o arquivo.'
    return res.status(422).json({ detail: `Não foi possível publicar o arquivo: ${msg}` })
  }
})

// Company profile & pricing calculators
app.get('/api/v1/company/profile', (_req: Request, res: Response) => {
  res.json(profileWithCosts())
})
app.put('/api/v1/company/profile', (req: Request, res: Response) => {
  try {
    const patch = { ...((req.body ?? {}) as Record<string, unknown>) }
    const rates = [['effective_tax_rate_percent', 'effective_tax_rate_percent'], ['packaging_cost', 'packaging_cost_per_unit']] as const
    const now = profileWithCosts()
    const pending: Array<() => void> = []
    for (const [name, field] of rates) {
      if (!(name in patch)) continue
      const raw = patch[name]
      if (raw === null || raw === undefined || raw === '') {
        pending.push(() => planningStore.clearCost(field, PROFILE))
        patch[name] = null
        continue
      }
      const value = readCostValue(raw, RATE_FIELDS[field].label, RATE_FIELDS[field].max)
      delete patch[name]
      // Sem data nesta tela: o valor vale para todo o histórico. Mudança a partir de um dia é em Custos e impacto.
      if (value !== now[name]) pending.push(() => planningStore.saveRate(field, value, HISTORY_START))
    }
    for (const run of pending) run()
    settingsStore.updateCompanyProfile(patch)
    res.json(profileWithCosts())
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Valor inválido.' })
  }
})
app.post('/api/v1/company/pricing/product-calculator', (req: Request, res: Response) => {
  try {
    res.json(calculateProductScenario((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Cenário inválido.' })
  }
})
app.get('/api/v1/company/pricing/category-fees', (_req: Request, res: Response) => {
  // O relatório Ventas/Vendas BR não traz a categoria do anúncio: não há taxa por categoria para derivar.
  res.json({ status: 'unavailable', reason: 'A planilha de vendas não traz a categoria do anúncio.', items: [], total: 0 })
})
app.post('/api/v1/company/pricing/markup', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const unitCost = toNum(b.unit_cost ?? b.cogs, 50)
  const targetMargin = toNum(b.target_margin_percent, 15) / 100
  const feePct = toNum(b.platform_fee_percent, 16) / 100
  const taxPct = toNum(b.tax_rate_percent, 6) / 100
  const denom = 1 - (targetMargin + feePct + taxPct)
  const multiplier = denom > 0 ? 1 / denom : null
  const price = multiplier !== null ? unitCost * multiplier : null
  res.json({
    status: multiplier !== null ? 'ok' : 'invalid',
    inputs: b,
    rates: {
      platform_fee_percent: fmt(feePct * 100),
      tax_rate_percent: fmt(taxPct * 100),
      target_margin_percent: fmt(targetMargin * 100),
    },
    markup_multiplier: multiplier !== null ? fmt(multiplier, 4) : null,
    recommended_unit_price: price !== null ? fmt(price) : null,
    dre: null,
    warnings: [],
    formula: 'Preço = Custo / (1 - Tarifa - Imposto - Margem)',
  })
})
app.get('/api/v1/company/dre', (req: Request, res: Response) => {
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  res.json(
    mlStore.getCompanyDre({
      periodFrom,
      periodTo,
      companyProfile: settingsStore.companyProfile,
      planningStore,
    }),
  )
})

// Analyses CRUD
app.get('/api/v1/analyses', (req: Request, res: Response) => {
  const cluster = typeof req.query.cluster === 'string' ? req.query.cluster : null
  const status = typeof req.query.status === 'string' ? req.query.status : null
  const computed = settingsStore.analyses.map(computeAnalysis)
  const filtered = computed.filter((item) => (!cluster || item.health_cluster === cluster) && (!status || item.status === status))
  res.json(filtered)
})
app.get('/api/v1/analyses/:id', (req: Request, res: Response) => {
  const found = settingsStore.analyses.find((a) => a.id === req.params.id)
  if (!found) return res.status(404).json({ detail: 'Análise não encontrada.' })
  res.json(computeAnalysis(found))
})
app.post('/api/v1/analyses', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const created: AnalysisInput = {
    id: `an-${Date.now()}`,
    workspace_id: String(b.workspace_id || 'ws_principal'),
    profile_id: 'loja_oficial',
    title: String(b.title || 'Nova análise'),
    analysis_type: String(b.analysis_type || 'diagnostic'),
    campaign_id: b.campaign_id ? String(b.campaign_id) : null,
    campaign_name: b.campaign_name ? String(b.campaign_name) : null,
    ad_id: b.ad_id ? String(b.ad_id) : null,
    ad_title: b.ad_title ? String(b.ad_title) : null,
    sku: b.sku ? String(b.sku) : null,
    currency_code: String(b.currency_code || 'BRL'),
    period_start: b.period_start ? String(b.period_start) : null,
    period_end: b.period_end ? String(b.period_end) : null,
    data_origin: 'manual_entry',
    listing_type: String(b.listing_type || 'premium'),
    sale_price: toNum(b.sale_price),
    fixed_fee_per_unit: toNum(b.fixed_fee_per_unit),
    platform_fee_percent: toNum(b.platform_fee_percent, 16),
    cogs: toNum(b.cogs),
    packaging_cost: toNum(b.packaging_cost),
    seller_shipping: toNum(b.seller_shipping),
    tax_rate_percent: toNum(b.tax_rate_percent, 6),
    returns_units: toNum(b.returns_units),
    returns_amount: toNum(b.returns_amount),
    organic_units: toNum(b.organic_units),
    organic_revenue: toNum(b.organic_revenue),
    organic_impressions: toNum(b.organic_impressions),
    organic_clicks: toNum(b.organic_clicks),
    ads_units: toNum(b.ads_units),
    current_spend: toNum(b.current_spend),
    current_revenue: toNum(b.current_revenue),
    ads_impressions: toNum(b.ads_impressions),
    ads_clicks: toNum(b.ads_clicks),
    target_acos_percent: toNum(b.target_acos_percent, 12),
    suggested_budget: toNum(b.suggested_budget),
    lost_impression_share_budget: toNum(b.lost_impression_share_budget),
    lost_impression_share_rank: toNum(b.lost_impression_share_rank),
    analyst_notes: String(b.analyst_notes || ''),
    status: String(b.status || 'approved'),
    updated_at: nowIso(),
  }
  settingsStore.analyses.unshift(created)
  settingsStore.save()
  res.status(201).json(computeAnalysis(created))
})
app.put('/api/v1/analyses/:id', (req: Request, res: Response) => {
  const idx = settingsStore.analyses.findIndex((a) => a.id === req.params.id)
  if (idx === -1) return res.status(404).json({ detail: 'Análise não encontrada.' })
  const current = settingsStore.analyses[idx]
  const b = (req.body ?? {}) as Record<string, unknown>
  const numericKeys = new Set([
    'sale_price', 'fixed_fee_per_unit', 'platform_fee_percent', 'cogs', 'packaging_cost', 'seller_shipping',
    'tax_rate_percent', 'returns_units', 'returns_amount', 'organic_units', 'organic_revenue',
    'organic_impressions', 'organic_clicks', 'ads_units', 'current_spend', 'current_revenue',
    'ads_impressions', 'ads_clicks', 'target_acos_percent', 'suggested_budget',
    'lost_impression_share_budget', 'lost_impression_share_rank',
  ])
  const updated: Record<string, unknown> = { ...current, updated_at: nowIso() }
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined) continue
    updated[k] = numericKeys.has(k) ? toNum(v) : v
  }
  settingsStore.analyses[idx] = updated as AnalysisInput
  settingsStore.save()
  res.json(computeAnalysis(settingsStore.analyses[idx]))
})
app.delete('/api/v1/analyses/:id', (req: Request, res: Response) => {
  const before = settingsStore.analyses.length
  settingsStore.analyses = settingsStore.analyses.filter((a) => a.id !== req.params.id)
  settingsStore.save()
  if (settingsStore.analyses.length === before) return res.status(404).json({ detail: 'Análise não encontrada.' })
  res.json({ deleted: true })
})

// Diagnostics summary
app.get('/api/v1/diagnostics/summary', (_req: Request, res: Response) => {
  const computed = settingsStore.analyses.map(computeAnalysis)
  const totalNet = computed.reduce((s, i) => s + Number(i.total_net_revenue), 0)
  const totalOrg = computed.reduce((s, i) => s + Number(i.organic_revenue), 0)
  const totalAds = computed.reduce((s, i) => s + Number(i.current_revenue), 0)
  const totalSpend = computed.reduce((s, i) => s + Number(i.current_spend), 0)
  const totalContrib = computed.reduce((s, i) => s + Number(i.contribution_after_ads), 0)
  const totalBefore = computed.reduce((s, i) => s + Number(i.contribution_before_ads), 0)
  const acos = totalAds > 0 ? (totalSpend / totalAds) * 100 : null
  const tacos = totalNet > 0 ? (totalSpend / totalNet) * 100 : null
  const roas = totalSpend > 0 ? totalAds / totalSpend : null
  const margin = totalNet > 0 ? (totalContrib / totalNet) * 100 : null
  const beAcos = totalAds > 0 ? (totalBefore / totalAds) * 100 : null

  res.json({
    total_analyses: computed.length,
    total_net_revenue: fmt(totalNet),
    total_organic_revenue: fmt(totalOrg),
    total_ads_revenue: fmt(totalAds),
    total_spend: fmt(totalSpend),
    total_contribution_after_ads: fmt(totalContrib),
    total_returns: fmt(computed.reduce((s, i) => s + Number(i.returns_amount), 0)),
    total_packaging: fmt(computed.reduce((s, i) => s + Number(i.total_packaging), 0)),
    average_acos: acos !== null ? fmt(acos) : null,
    average_tacos: tacos !== null ? fmt(tacos) : null,
    average_roas: roas !== null ? fmt(roas) : null,
    average_margin: margin !== null ? fmt(margin) : null,
    global_acos_percent: acos !== null ? fmt(acos) : null,
    global_tacos_percent: tacos !== null ? fmt(tacos) : null,
    break_even_acos_percent: beAcos !== null ? fmt(beAcos) : null,
    counts_by_cluster: {
      champions: computed.filter((i) => i.health_cluster === 'champion').length,
      drains: computed.filter((i) => i.health_cluster === 'drain').length,
      opportunity_budget: computed.filter((i) => i.health_cluster === 'opportunity_budget').length,
      opportunity_rank: computed.filter((i) => i.health_cluster === 'opportunity_rank').length,
    },
  })
})

// Promotion simulator
app.post('/api/v1/promotions/simulate', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const names = {
    original_price: 'preço original', cogs: 'custo do produto', platform_fee_percent: 'tarifa', seller_shipping: 'frete', packaging_cost: 'embalagem',
    tax_rate_percent: 'imposto', min_company_margin_percent: 'margem mínima', proposed_discount_percent: 'desconto', marketplace_cofunded_percent: 'parte paga pelo Mercado Livre',
  }
  const given = (key: keyof typeof names): number => (b[key] === null || b[key] === undefined || b[key] === '' ? NaN : Number(b[key]))
  const missing = (Object.keys(names) as Array<keyof typeof names>).filter((key) => !(given(key) >= 0))
  if (missing.length) return res.status(422).json({ detail: `Falta informar: ${missing.map((key) => names[key]).join(', ')}. Se não há custo, digite 0.` })
  const originalPrice = given('original_price')
  const cogs = given('cogs')
  const feePct = given('platform_fee_percent')
  const shipping = given('seller_shipping')
  const packaging = given('packaging_cost')
  const taxPct = given('tax_rate_percent')
  const discountPct = given('proposed_discount_percent')
  const cofundedPct = given('marketplace_cofunded_percent')
  const minMarginPct = given('min_company_margin_percent')
  const promoPrice = originalPrice * (1 - discountPct / 100)
  const sellerPrice = originalPrice * (1 - Math.max(0, discountPct - cofundedPct) / 100)
  const origFixed = originalPrice < 79 ? 6 : 0
  const promoFixed = promoPrice < 79 ? 6 : 0
  const origProfit = originalPrice - cogs - packaging - shipping - origFixed - (originalPrice * (feePct + taxPct)) / 100
  const promoProfit = sellerPrice - cogs - packaging - shipping - promoFixed - (promoPrice * (feePct + taxPct)) / 100
  const origMargin = originalPrice > 0 ? (origProfit / originalPrice) * 100 : 0
  const promoMargin = promoPrice > 0 ? (promoProfit / promoPrice) * 100 : 0
  const denom = 1 - (feePct + taxPct + minMarginPct) / 100
  const minAllowed = denom > 0 ? (cogs + packaging + shipping + (promoPrice < 79 ? 6 : 0)) / denom : 0
  const beIncrease = promoProfit > 0 && origProfit > 0 ? ((origProfit / promoProfit) - 1) * 100 : null
  const trap = originalPrice >= 79 && promoPrice < 79
  const verdict = promoMargin >= minMarginPct ? 'aprovada' : promoProfit > 0 ? 'atencao' : 'reprovada'
  return res.json({
    sku_or_title: String(b.sku_or_title || 'Produto em Análise'),
    proposed_promo_price: fmt(promoPrice),
    effective_seller_price: fmt(sellerPrice),
    original_margin_percent: fmt(origMargin),
    promo_margin_percent: fmt(promoMargin),
    min_allowed_promo_price: fmt(minAllowed),
    breakeven_volume_increase_percent: beIncrease !== null ? fmt(beIncrease) : null,
    has_fixed_fee_trap: trap,
    verdict,
    verdict_badge: verdict === 'aprovada' ? 'Aprovada' : verdict === 'atencao' ? 'Atenção' : 'Reprovada',
    rationale: trap
      ? 'Atenção: o desconto reduz o preço abaixo de R$ 79,00 e ativa taxa fixa por unidade.'
      : promoMargin >= minMarginPct
        ? 'Promoção mantém a margem acima do piso configurado.'
        : 'Promoção pressiona a margem abaixo da meta mínima definida.',
  })
})

app.get('/api/v1/promotions/recommendations', (req: Request, res: Response) => {
  res.json(
    mlStore.getPromoRecommendations({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.page_size) || 25,
      onlyMissingCogs: req.query.only_missing_cogs === 'true' || req.query.only_missing_cogs === '1',
      companyProfile: settingsStore.companyProfile,
      planningStore,
    }),
  )
})

// Management & Analytics endpoints backed by live mlStore (empty state when there is nothing imported)
app.get('/api/v1/management/story', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  const live = mlStore.getStory(month, { periodFrom, periodTo, planningStore })
  if (live) {
    return res.json({ ...live, data_mode: 'live', is_sample: false })
  }
  return res.json({ status: 'empty', message: 'Importe a planilha de vendas em Dados › Importar planilhas para ver a história do mês.', calculated_at: nowIso() })
})
app.get('/api/v1/management/routine', (req: Request, res: Response) => {
  const cadence = typeof req.query.cadence === 'string' ? req.query.cadence : 'week'
  const align = typeof req.query.align === 'string' ? req.query.align : null
  const anchor = typeof req.query.anchor === 'string' ? req.query.anchor : null
  res.json(mlStore.getRoutine({ cadence, align, anchor, plan: routinePlan }))
})
app.get('/api/v1/management/monthly-adjustments', (_req: Request, res: Response) => {
  res.json({ items: planningStore.listMonthlyAdjustments() })
})
app.put('/api/v1/management/monthly-adjustments', (req: Request, res: Response) => {
  try {
    const saved = planningStore.upsertMonthlyAdjustment((req.body ?? {}) as Record<string, unknown>)
    res.json(saved)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Ajuste mensal inválido.' })
  }
})
app.delete('/api/v1/management/monthly-adjustments/:month', (req: Request, res: Response) => {
  const removed = planningStore.removeMonthlyAdjustment(String(req.params.month))
  if (!removed) return res.status(404).json({ detail: 'Ajuste mensal não encontrado.' })
  res.json({ deleted: true, month: String(req.params.month) })
})
app.get('/api/v1/management/costs', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  res.json(planningStore.getGeneralCostsOverview(month))
})
app.post('/api/v1/management/costs', (req: Request, res: Response) => {
  try {
    res.json(planningStore.upsertGeneralCost((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao salvar custo geral.' })
  }
})
const costPeriod = (req: Request) => {
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  return { from: day(req.query.period_from), to: day(req.query.period_to) }
}
/** Grava e devolve o antes e o depois dos indicadores no mesmo período. */
const changeCost = (req: Request, res: Response, write: (validFrom: string) => void) => {
  try {
    const period = costPeriod(req)
    const raw = (req.body as Record<string, unknown> | undefined)?.valid_from
    if (raw != null && raw !== '' && !(typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)))) throw new Error('Data inválida: use dia, mês e ano.')
    const before = costHeadline(mlStore.getStateSnapshot(), period)
    write(typeof raw === 'string' && raw ? raw : HISTORY_START)
    res.json({ saved: true, before, after: costHeadline(mlStore.getStateSnapshot(), period) })
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Custo inválido.' })
  }
}
app.get('/api/v1/costs/impact', (req: Request, res: Response) => {
  res.json(buildCostImpact(mlStore.getStateSnapshot(), costPeriod(req)))
})
app.get('/api/v1/costs/products', (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  res.json(buildCostProducts(mlStore.getStateSnapshot(), {
    ...costPeriod(req), search: text(req.query.search), show: text(req.query.show), page: Number(req.query.page) || 1, pageSize: Number(req.query.page_size) || 25,
  }))
})
app.put('/api/v1/costs/products/:key', (req: Request, res: Response) => {
  const key = String(req.params.key).trim()
  const value = (req.body as Record<string, unknown> | undefined)?.unit_cost
  changeCost(req, res, (validFrom) => {
    if (!isCostKey(key)) throw new Error('Informe o SKU ou o número do anúncio.')
    if (value === null || value === '') planningStore.clearCost('sku_unit_cost', key)
    else planningStore.saveUnitCost(key, value, validFrom)
  })
})
app.put('/api/v1/costs/rates/:field', (req: Request, res: Response) => {
  const field = String(req.params.field)
  const value = (req.body as Record<string, unknown> | undefined)?.value
  changeCost(req, res, (validFrom) => {
    if (!Object.hasOwn(RATE_FIELDS, field)) throw new Error('Este custo não existe.')
    if (value === null || value === '') {
      planningStore.clearCost(field, PROFILE)
      if (field === 'effective_tax_rate_percent') settingsStore.updateCompanyProfile({ effective_tax_rate_percent: null })
      if (field === 'packaging_cost_per_unit') settingsStore.updateCompanyProfile({ packaging_cost: null })
    } else planningStore.saveRate(field as RateField, value, validFrom)
  })
})
app.post('/api/v1/costs/extras', (req: Request, res: Response) => {
  changeCost(req, res, (validFrom) => { planningStore.saveExtraCost(null, (req.body ?? {}) as Record<string, unknown>, validFrom) })
})
app.put('/api/v1/costs/extras/:id', (req: Request, res: Response) => {
  changeCost(req, res, (validFrom) => { planningStore.saveExtraCost(String(req.params.id), (req.body ?? {}) as Record<string, unknown>, validFrom) })
})
app.delete('/api/v1/costs/extras/:id', (req: Request, res: Response) => {
  changeCost(req, res, () => planningStore.clearCost('extra_cost', String(req.params.id)))
})
app.get('/api/v1/net/result', (req: Request, res: Response) => {
  try {
    res.json(buildNetResult(mlStore.getStateSnapshot(), { ...costPeriod(req), by: typeof req.query.by === 'string' ? req.query.by : undefined, filters: readNetFilters(req.query.f) }))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Recorte inválido.' })
  }
})
app.get('/api/v1/sales/origin', (req: Request, res: Response) => {
  res.json({ ...buildSalesOrigin(mlStore.getStateSnapshot(), costPeriod(req)), flows: buildIndirectFlows(mlStore.getStateSnapshot(), costPeriod(req)) })
})
app.get('/api/v1/sales/origin/products', (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  res.json(buildOriginProducts(mlStore.getStateSnapshot(), {
    ...costPeriod(req), search: text(req.query.search), show: text(req.query.show), page: Number(req.query.page) || 1, pageSize: Number(req.query.page_size) || 25,
  }))
})
app.get('/api/v1/data/quality', (_req: Request, res: Response) => {
  res.json(buildDataQuality(mlStore.getStateSnapshot()))
})
app.get('/api/v1/management/costs/missing-skus', (_req: Request, res: Response) => {
  res.json(mlStore.getMissingCostSkus(planningStore))
})
app.post('/api/v1/management/costs/sku-upload', upload.single('file'), async (req: Request, res: Response) => {
  if (!req.file?.buffer) {
    return res.status(422).json({ detail: 'Nenhum arquivo enviado.' })
  }
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const validFrom = typeof b.valid_from === 'string' ? b.valid_from.trim() : HISTORY_START
    const mode = b.mode === 'commit' ? 'commit' : 'preview'
    const snap = mlStore.getStateSnapshot()
    const soldSkus = new Set<string>([
      ...snap.salesLines.map((l) => l.sku).filter((s): s is string => Boolean(s)),
      ...snap.topSalesRows.map((t) => t.sku).filter((s): s is string => Boolean(s)),
    ])
    const result = await planningStore.processSkuCostUpload(
      req.file.buffer,
      req.file.originalname,
      validFrom,
      mode,
      soldSkus,
    )
    return res.json(result)
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao processar custos de SKU.' })
  }
})
app.get('/api/v1/management/cpc', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  const acosMax = typeof req.query.acos_max === 'string' ? req.query.acos_max : null
  const inc = typeof req.query.incrementalidade === 'string' ? req.query.incrementalidade : null
  // Mês fechado: a recomendação é a que valia no fim dele. Mês corrente: a mais recente.
  const last = mlStore.getStateSnapshot().dataRange.ads.at(-1)?.to.slice(0, 7)
  const to = month && last && month < last ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) : null
  const plan = mlStore.getAdjustmentPlan(to, fromJournal(planningStore.listBrandActions()), acosLimits({ acos_max: acosMax, incrementalidade: inc }))
  res.json(buildCpcControl(mlStore.getStateSnapshot(), { month, acos_max: acosMax, incrementalidade: inc }, plan))
})
app.put('/api/v1/management/ads-targets', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    res.json(saveAcosTargets(body.items))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Meta inválida.' })
  }
})
app.put('/api/v1/management/ads-assumptions', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    res.json(saveAdsAssumptions(body))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Premissa inválida.' })
  }
})
app.post('/api/v1/management/ads-minimum-roas', (req: Request, res: Response) => {
  try {
    res.json(minimumRoas((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Valores inválidos.' })
  }
})
app.get('/api/v1/management/sale-problems', (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
  res.json(buildSaleProblems(mlStore.getStateSnapshot(), text(req.query.period_from), text(req.query.period_to)))
})
app.get('/api/v1/management/ads-readiness', (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  res.json(buildAdsReadiness(mlStore.getStateSnapshot(), {
    from: text(req.query.period_from), to: text(req.query.period_to), group: text(req.query.group), search: text(req.query.search),
    page: Number(req.query.page) || 1, pageSize: Number(req.query.page_size) || 25,
  }))
})
app.put('/api/v1/management/ads-readiness/:listingId', (req: Request, res: Response) => {
  try {
    res.json(saveChecklist(String(req.params.listingId), (req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Resposta inválida.' })
  }
})
const today = () => new Date().toLocaleDateString('sv-SE')
/** Estoque de hoje na data dos dados: contagem mais nova (digitada ou de relatório) menos o que saiu depois. */
const stockNow = (asOf: string) => {
  const data = mlStore.getStateSnapshot()
  return currentStock(data.salesLines, catalogStore.getAllProducts(), data.topSalesRows, asOf)
}
const lastSale = () => mlStore.getDataRange().vendas?.to ?? today()
/** Só o digitado, já com a baixa das vendas: completa Produtos e SKUs onde o relatório não informa. */
const typedStock = () => {
  const now = stockNow(lastSale())
  return manualStock().flatMap((m) => { const e = now.get(m.sku.trim().toUpperCase()); return e?.source === 'manual' && e.stock !== null ? [{ ...m, quantity: e.stock }] : [] })
}
app.get('/api/v1/management/stock-risk', (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const asOf = lastSale()
  const stock = stockNow(asOf)
  const data = mlStore.getStateSnapshot()
  res.json({ ...buildStockRisk(data, { asOf, stock, lead: leadDays(), status: text(req.query.status), search: text(req.query.search), page: Number(req.query.page) || 1, pageSize: Number(req.query.page_size) || 25 }), stopped: buildStopped(data, asOf, stock) })
})
const stockWrite = (run: (known: Map<string, string>, body: Record<string, unknown>) => unknown) => (req: Request, res: Response) => {
  try {
    res.json(run(knownSkus(mlStore.getStateSnapshot().salesLines, catalogStore.getAllProducts()), (req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Estoque inválido.' })
  }
}
app.post('/api/v1/management/stock', stockWrite((known, body) => saveStock(body, known, today())))
app.post('/api/v1/management/stock/paste', stockWrite((known, body) => saveStockText(body, known, today())))
app.put('/api/v1/management/stock/lead', stockWrite((_, body) => saveLead(body)))
app.get('/api/v1/management/ads-forecast', (req: Request, res: Response) => {
  res.json(buildAdsForecast(mlStore.getStateSnapshot(), costPeriod(req).to))
})
app.get('/api/v1/management/ads-funnel', (req: Request, res: Response) => {
  const { from, to } = costPeriod(req)
  res.json(buildAdsFunnel(mlStore.getStateSnapshot(), from, to))
})
app.get('/api/v1/management/ads-adjustments', (req: Request, res: Response) => {
  res.json(mlStore.getAdjustmentPlan(typeof req.query.period_to === 'string' && req.query.period_to ? req.query.period_to : null, fromJournal(planningStore.listBrandActions())))
})
app.post('/api/v1/management/ads-adjustments', (req: Request, res: Response) => {
  try {
    res.json(saveAdjustment((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Ajuste inválido.' })
  }
})
app.put('/api/v1/management/ads-adjustments/goal', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const saved = saveGoal(body)
    alignType(adsSettings, String(body.campaign).trim(), body.goal)
    res.json(saved)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Objetivo inválido.' })
  }
})
app.delete('/api/v1/management/ads-adjustments/:id', (req: Request, res: Response) => {
  if (!cancelAdjustment(String(req.params.id))) return res.status(404).json({ detail: 'Ajuste não encontrado.' })
  return res.json({ canceled: String(req.params.id) })
})
app.get('/api/v1/management/ads-intelligence', (req: Request, res: Response) => {
  const report = typeof req.query.report === 'string' ? req.query.report : null
  const live = mlStore.getAdsIntelligence(report)
  res.json(live ?? { status: 'sem_dados', version: '1', periods: [], ads: [], coverage: [], how_to_read: [] })
})
app.get('/api/v1/management/ads-intelligence/ads', (req: Request, res: Response) => {
  const params = Object.fromEntries(
    Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : undefined]),
  )
  const live = mlStore.getAdsIntelligencePage(params)
  res.json(
    live ?? {
      items: [],
      total: 0,
      filtered_total: 0,
      page: 1,
      page_size: Number(params.page_size) || 25,
      total_pages: 1,
      has_more: false,
      sort: params.sort || 'spend',
      tie_breaker: 'ad_id ASC',
    },
  )
})
app.get('/api/v1/analytics/account-trend', (req: Request, res: Response) => {
  const month = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}$/.test(v) ? v : null)
  const live = mlStore.getAccountTrend({ base: month(req.query.base), target: month(req.query.target) })
  res.json(live ?? {
    status: 'unavailable',
    reason: 'Importe o relatório Desempenho dos produtos, por mês (Métricas › Desempenho dos produtos › Exportar). A planilha de vendas não traz visitas nem conversão.',
    calculated_at: nowIso(),
    months: [],
    rules: {},
  })
})
app.get('/api/v1/analytics/source-reconciliation', (_req: Request, res: Response) => {
  res.json(buildSourceReconciliation(mlStore.getStateSnapshot()))
})
app.get('/api/v1/analytics/business-evolution', (_req: Request, res: Response) => {
  res.json(mlStore.getBusinessEvolution() ?? { status: 'empty', months: [], price_bands: [], buyer_types: [], calculated_at: nowIso() })
})
app.get('/api/v1/analytics/cockpit', (req: Request, res: Response) => {
  res.json(
    buildCockpit(mlStore.getStateSnapshot(), {
      granularity: typeof req.query.granularity === 'string' ? req.query.granularity : 'month',
      date_from: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
      date_to: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
      workspace_id: typeof req.query.workspace_id === 'string' ? req.query.workspace_id : undefined,
      profile_id: typeof req.query.profile_id === 'string' ? req.query.profile_id : undefined,
    }),
  )
})
app.get('/api/v1/analytics/business-intelligence', (_req: Request, res: Response) => {
  res.json(buildBusinessIntelligence(mlStore.getStateSnapshot()))
})
app.get('/api/v1/analytics/indicator-review', (req: Request, res: Response) => {
  res.json(buildIndicatorReview(mlStore.getStateSnapshot(), Number(req.query.weeks) || 4))
})
app.get('/api/v1/analytics/quick/options', (_req: Request, res: Response) => {
  res.json(buildQuickOptions())
})
app.post('/api/v1/analytics/quick', (req: Request, res: Response) => {
  res.json(runQuickAnalysis(mlStore.getStateSnapshot(), (req.body ?? {}) as Record<string, unknown>))
})
app.get('/api/v1/analytics/templates', (_req: Request, res: Response) => {
  res.json(buildAnalysisTemplates())
})
app.post('/api/v1/analytics/run', (req: Request, res: Response) => {
  res.json(runAnalysisTemplate(mlStore.getStateSnapshot(), (req.body ?? {}) as Record<string, unknown>))
})
app.get('/api/v1/analytics/dataframe/eda', (_req: Request, res: Response) => {
  res.json(getDataFrameEda(mlStore.getStateSnapshot()))
})
app.get('/api/v1/analytics/dataframe/preview', (req: Request, res: Response) => {
  res.json(
    getDataFramePreview(mlStore.getStateSnapshot(), {
      dataset: typeof req.query.dataset === 'string' ? req.query.dataset : 'by_month',
      page: Number(req.query.page) || 1,
      page_size: Number(req.query.page_size) || 25,
      sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
      dir: typeof req.query.dir === 'string' ? req.query.dir : undefined,
    }),
  )
})
app.get('/api/v1/analytics/conversion-funnel', (req: Request, res: Response) => {
  res.json(
    mlStore.getConversionFunnel({
      date_from: typeof req.query.date_from === 'string' ? req.query.date_from : undefined,
      date_to: typeof req.query.date_to === 'string' ? req.query.date_to : undefined,
    }),
  )
})
app.get('/api/v1/analytics/financial-overview', (req: Request, res: Response) => {
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  res.json(mlStore.getFinancialOverview({ periodFrom, periodTo, planningStore, companyProfile: settingsStore.companyProfile }))
})
app.get('/api/v1/analytics/admin-overview', (req: Request, res: Response) => {
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  res.json(mlStore.getAdminOverview({ periodFrom, periodTo, planningStore, companyProfile: settingsStore.companyProfile }))
})
app.patch('/api/v1/analytics/admin-overview/decisions/:id', (req: Request, res: Response) => {
  res.json({ status: 'ok', id: String(req.params.id), updated: true })
})
app.get('/api/v1/analytics/deviations', (req: Request, res: Response) => {
  const dimension = typeof req.query.dimension === 'string' ? req.query.dimension : 'sku'
  res.json(mlStore.getDeviations(dimension))
})
app.get('/api/v1/analytics/imported-summary', (req: Request, res: Response) => {
  const datasetType = typeof req.query.dataset_type === 'string' ? req.query.dataset_type : 'order_items'
  res.json(mlStore.getImportedSummary(datasetType))
})
app.get('/api/v1/management/reconciliation', (_req: Request, res: Response) => {
  res.json(mlStore.getSourceReconciliation())
})
app.get('/api/v1/analytics/period-dre', (req: Request, res: Response) => {
  const granularity = typeof req.query.granularity === 'string' ? req.query.granularity : 'month'
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  res.json(mlStore.getPeriodDre({ granularity, periodFrom, periodTo, companyProfile: settingsStore.companyProfile, planningStore }))
})
app.get('/api/v1/analytics/order-dre', (req: Request, res: Response) => {
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  res.json(mlStore.getOrderDre({ periodFrom, periodTo, companyProfile: settingsStore.companyProfile, planningStore }))
})
app.get('/api/v1/analytics/account-health', (req: Request, res: Response) => {
  const periodFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const periodTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  res.json(mlStore.getAccountHealth({ periodFrom, periodTo, planningStore }))
})
app.get('/api/v1/skus/portfolio', (req: Request, res: Response) => {
  res.json(
    mlStore.getSkuPortfolio(
      {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        signal: typeof req.query.signal === 'string' ? req.query.signal : undefined,
        source: typeof req.query.source === 'string' ? req.query.source : undefined,
        listingTier: typeof req.query.listing_tier === 'string' ? req.query.listing_tier : undefined,
        logisticType: typeof req.query.logistic_type === 'string' ? req.query.logistic_type : undefined,
        linkStatus: typeof req.query.link_status === 'string' ? req.query.link_status : undefined,
        cluster: typeof req.query.cluster === 'string' ? req.query.cluster : null,
        sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
        order: typeof req.query.order === 'string' ? req.query.order : undefined,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.page_size) || 25,
        periodFrom: typeof req.query.period_from === 'string' ? req.query.period_from : null,
        periodTo: typeof req.query.period_to === 'string' ? req.query.period_to : null,
      },
      { companyProfile: settingsStore.companyProfile, planningStore, catalogStore, manualStock: typedStock() },
    ),
  )
})
app.get('/api/v1/skus/:sku', (req: Request, res: Response) => {
  const detail = mlStore.getSkuDetail(String(req.params.sku), {
    companyProfile: settingsStore.companyProfile,
    planningStore,
    catalogStore,
    manualStock: typedStock(),
    periodFrom: typeof req.query.period_from === 'string' ? req.query.period_from : null,
    periodTo: typeof req.query.period_to === 'string' ? req.query.period_to : null,
  })
  if (!detail) return res.status(404).json({ detail: 'SKU não encontrado no recorte atual.' })
  return res.json(detail)
})

// --- Master Product Catalog (ERP De-Para & Meli Full Stock) ---

const erpUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ERP_UPLOAD_BYTES, files: 1 },
})

function parseErpMappingField(raw: unknown): Partial<ErpColumnMapping> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>
    if (!obj || typeof obj !== 'object') return null
    const allowed: Array<keyof ErpColumnMapping> = [
      'internalSku',
      'ean',
      'ncm',
      'brand',
      'description',
      'retailPrice',
      'erpStock',
      'meliFullStock',
    ]
    const out: Partial<ErpColumnMapping> = {}
    for (const k of allowed) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) {
        const v = obj[k]
        out[k] = typeof v === 'string' && v.trim() ? v.trim() : null
      }
    }
    return out
  } catch {
    return null
  }
}

app.get('/api/v1/catalog/status', (_req: Request, res: Response) => {
  return res.json(catalogStore.getStatus())
})

app.get('/api/v1/catalog/products', (req: Request, res: Response) => {
  const qStr = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined)
  const originRaw = qStr('origin')
  const origin: 'all' | CatalogOrigin =
    originRaw === 'erp_import' || originRaw === 'historical_2025' ? originRaw : 'all'
  const stockRaw = qStr('stock_filter')
  const stockFilter =
    stockRaw === 'erp_rupture' || stockRaw === 'full_rupture' || stockRaw === 'missing_ean' ? stockRaw : 'all'
  return res.json(
    catalogStore.listProducts({
      search: qStr('search'),
      brand: qStr('brand'),
      origin,
      stockFilter,
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.page_size) || 50,
    }),
  )
})

app.get('/api/v1/catalog/conflicts', (_req: Request, res: Response) => {
  return res.json({ items: catalogStore.listConflicts() })
})

app.post('/api/v1/catalog/import/preview', erpUpload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ detail: 'Envie um arquivo CSV ou XLSX do ERP.' })
    const customMapping = parseErpMappingField(req.body?.mapping)
    const { preview } = await parseErpCatalogFile(
      req.file.buffer,
      req.file.originalname || 'catalogo_erp.xlsx',
      customMapping,
    )
    return res.json(preview)
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao pré-visualizar planilha do ERP.' })
  }
})

app.post('/api/v1/catalog/import/commit', erpUpload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ detail: 'Envie um arquivo CSV ou XLSX do ERP.' })
    const customMapping = parseErpMappingField(req.body?.mapping)
    const capturedAtRaw = typeof req.body?.captured_at === 'string' ? req.body.captured_at.trim() : ''
    const capturedAt = /^\d{4}-\d{2}-\d{2}$/.test(capturedAtRaw) ? capturedAtRaw : new Date().toISOString().slice(0, 10)
    const { preview, rows } = await parseErpCatalogFile(
      req.file.buffer,
      req.file.originalname || 'catalogo_erp.xlsx',
      customMapping,
    )
    if (!preview.canCommit || rows.length === 0) {
      return res.status(422).json({
        detail: preview.warnings[0] ?? 'A planilha ERP não contém produtos válidos com código interno.',
        preview,
      })
    }
    const batch = catalogStore.upsertErpProducts({
      fileName: req.file.originalname || 'catalogo_erp.xlsx',
      capturedAt,
      rows,
      ignoredMarketplaceColumns: preview.ignoredMarketplaceColumns,
    })
    return res.status(201).json({ batch, status: catalogStore.getStatus(), preview })
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao importar catálogo do ERP.' })
  }
})

app.post('/api/v1/catalog/sync-historical', (_req: Request, res: Response) => {
  const batches = yoyStore.listBatches()
  const years = [...new Set(batches.map((b) => b.year))].sort((a, b) => b - a)
  if (years.length === 0) {
    return res.status(400).json({ detail: 'Nenhuma base histórica de 2025 foi importada ainda.' })
  }
  const latestYear = years[0]
  const combined = yoyStore.getCombinedForYear(latestYear)
  const batch = catalogStore.syncFromHistorical2025(
    combined.facts.map((f) => ({
      sku: f.sku,
      ean: f.ean,
      brand: f.brand,
      description: f.description,
      date: f.date,
    })),
  )
  return res.json({ batch, year: latestYear, status: catalogStore.getStatus() })
})

app.delete('/api/v1/catalog/products/:sku', (req: Request, res: Response) => {
  const deleted = catalogStore.deleteProduct(String(req.params.sku))
  if (!deleted) return res.status(404).json({ detail: 'Produto não encontrado no catálogo.' })
  return res.json({ deleted: true, status: catalogStore.getStatus() })
})

// --- Growth Actions, Opportunities, Real Budget & Statistical Comparison ---

app.get('/api/v1/growth/actions', (req: Request, res: Response) => {
  const search = typeof req.query.search === 'string' ? req.query.search : null
  const status = typeof req.query.status === 'string' ? req.query.status : null
  const lever = typeof req.query.lever === 'string' ? req.query.lever : null
  const priority = typeof req.query.priority === 'string' ? req.query.priority : null
  const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : null
  const targetId = typeof req.query.target_id === 'string' ? req.query.target_id : null
  const includeDiscarded = req.query.include_discarded !== 'false'
  res.json({
    items: planningStore.listGrowthActions({ search, status, lever, priority, outcome, targetId, includeDiscarded }),
    summary: planningStore.getGrowthSummary(),
  })
})

function buildBudgetWarning(month: string | null | undefined, reservedNext: number): string | null {
  const overview = mlStore.getGrowthBudgetOverview({ month: month ?? null, planningStore }) as {
    monthly_budget?: number | null
    free_balance?: number | null
    spend_actual?: number | null
  }
  if (overview.monthly_budget == null) return null
  const availableAfterSpend = overview.monthly_budget - (overview.spend_actual ?? 0)
  if (reservedNext > availableAfterSpend) {
    const over = (reservedNext - Math.max(0, availableAfterSpend)).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    })
    return `Atenção: a verba alocada nas ações ativas ultrapassa o saldo mensal livre em ${over}. A ação foi salva com alerta.`
  }
  return null
}

app.post('/api/v1/growth/actions', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const targetType = body.target_type === 'sku' || body.target_type === 'campanha' ? body.target_type : 'conta'
    const targetId = typeof body.target_id === 'string' && body.target_id.trim() ? body.target_id.trim() : null
    const metricKey = typeof body.metric_key === 'string' && body.metric_key.trim() ? body.metric_key.trim() : 'net_revenue'
    const periodFrom = typeof body.period_from === 'string' ? body.period_from : null
    const periodTo = typeof body.period_to === 'string' ? body.period_to : null

    let beforeSnapshot = body.before_snapshot
    if (!beforeSnapshot && (targetType === 'conta' || targetId)) {
      const auto = mlStore.captureEntityMetricSnapshot({
        targetType,
        targetId,
        metricKey,
        periodFrom,
        periodTo,
        planningStore,
        companyProfile: settingsStore.companyProfile,
      })
      if (auto) beforeSnapshot = auto
    }

    // Auto-capture baseline snapshots for supporting metrics (up to 3) when absent
    let secondaryMetrics = body.secondary_metrics
    if (Array.isArray(secondaryMetrics) && (targetType === 'conta' || targetId)) {
      secondaryMetrics = secondaryMetrics.map((raw) => {
        if (!raw || typeof raw !== 'object') return raw
        const m = raw as Record<string, unknown>
        if (m.before_snapshot || typeof m.metric_key !== 'string') return m
        const auto = mlStore.captureEntityMetricSnapshot({
          targetType,
          targetId,
          metricKey: m.metric_key,
          periodFrom,
          periodTo,
          planningStore,
          companyProfile: settingsStore.companyProfile,
        })
        return auto ? { ...m, before_snapshot: auto } : m
      })
    }

    const created = planningStore.createGrowthAction({
      ...body,
      before_snapshot: beforeSnapshot,
      ...(secondaryMetrics !== undefined ? { secondary_metrics: secondaryMetrics } : {}),
    })
    const budgetWarning = buildBudgetWarning(
      periodTo?.slice(0, 7) ?? periodFrom?.slice(0, 7) ?? null,
      planningStore.getActiveGrowthBudgetReserved(),
    )
    res.status(201).json(budgetWarning ? { ...created, budget_warning: budgetWarning } : created)
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : 'Erro ao criar ação de growth.' })
  }
})

app.patch('/api/v1/growth/actions/:id', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const updated = planningStore.updateGrowthAction(String(req.params.id), body)
    if (!updated) return res.status(404).json({ detail: 'Ação de growth não encontrada.' })
    const budgetWarning =
      body.budget_reserved !== undefined || body.status !== undefined
        ? buildBudgetWarning(null, planningStore.getActiveGrowthBudgetReserved())
        : null
    res.json(budgetWarning ? { ...updated, budget_warning: budgetWarning } : updated)
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : 'Erro ao atualizar ação.' })
  }
})

app.post('/api/v1/growth/actions/:id/measure', (req: Request, res: Response) => {
  try {
    const existing = planningStore.getGrowthAction(String(req.params.id))
    if (!existing) return res.status(404).json({ detail: 'Ação de growth não encontrada.' })
    const body = (req.body ?? {}) as Record<string, unknown>
    const periodFrom = typeof body.period_from === 'string' ? body.period_from : null
    const periodTo = typeof body.period_to === 'string' ? body.period_to : null

    let afterSnapshot = body.after_snapshot
    if (!afterSnapshot) {
      const auto = mlStore.captureEntityMetricSnapshot({
        targetType: existing.target_type,
        targetId: existing.target_id,
        metricKey: existing.metric_key,
        periodFrom,
        periodTo,
        planningStore,
        companyProfile: settingsStore.companyProfile,
      })
      if (!auto) {
        return res.status(422).json({
          detail: 'Não há dados suficientes para medir automaticamente este período. Informe o valor manualmente.',
        })
      }
      afterSnapshot = auto
    }

    // Measure secondary metrics (from payload manual overrides or auto-capture)
    let secondaryPatch: unknown = undefined
    if (Array.isArray(body.secondary_metrics)) {
      secondaryPatch = body.secondary_metrics.map((raw) => {
        if (!raw || typeof raw !== 'object') return raw
        const m = raw as Record<string, unknown>
        if (m.after_snapshot) return m
        if (typeof m.metric_key !== 'string') return m
        const auto = mlStore.captureEntityMetricSnapshot({
          targetType: existing.target_type,
          targetId: existing.target_id,
          metricKey: m.metric_key,
          periodFrom,
          periodTo,
          planningStore,
          companyProfile: settingsStore.companyProfile,
        })
        return auto ? { ...m, after_snapshot: auto } : m
      })
    } else if (existing.secondary_metrics.length > 0 && !body.after_snapshot) {
      secondaryPatch = existing.secondary_metrics.map((sm) => {
        const auto = mlStore.captureEntityMetricSnapshot({
          targetType: existing.target_type,
          targetId: existing.target_id,
          metricKey: sm.metric_key,
          periodFrom,
          periodTo,
          planningStore,
          companyProfile: settingsStore.companyProfile,
        })
        return auto ? { ...sm, after_snapshot: auto } : sm
      })
    }

    const nextStatus =
      body.status === 'concluida' || body.status === 'em_medicao' || body.status === 'em_execucao' || body.status === 'descartada'
        ? body.status
        : 'em_medicao'
    const updated = planningStore.updateGrowthAction(existing.action_id, {
      after_snapshot: afterSnapshot,
      ...(body.before_snapshot ? { before_snapshot: body.before_snapshot } : {}),
      ...(secondaryPatch !== undefined ? { secondary_metrics: secondaryPatch } : {}),
      ...(body.budget_spent !== undefined ? { budget_spent: body.budget_spent } : {}),
      ...(body.learnings !== undefined ? { learnings: body.learnings } : {}),
      status: nextStatus,
      notes: body.notes !== undefined ? body.notes : existing.notes,
    })
    res.json(updated)
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : 'Erro ao medir ação.' })
  }
})

app.delete('/api/v1/growth/actions/:id', (req: Request, res: Response) => {
  const ok = planningStore.deleteGrowthAction(String(req.params.id))
  if (!ok) return res.status(404).json({ detail: 'Ação de growth não encontrada.' })
  res.json({ deleted: true, action_id: String(req.params.id) })
})

/** Verba por marca é a parte cara da fila: refaz só quando os dados, a configuração ou o estoque mudam. */
let allocationCache: { key: string; rows: Array<Record<string, unknown>> } | null = null
function queueInput(): QueueInput {
  const data = mlStore.getStateSnapshot()
  const asOf = lastSale()
  const stock = stockNow(asOf)
  const key = JSON.stringify([data.version, asOf, data.brands, data.campaignInfo, [...stock].map(([k, v]) => [k, v.stock])])
  if (allocationCache?.key !== key) {
    const capFor = brandCaps((data.dataRange.ads.at(-1)?.to ?? asOf).slice(0, 7))
    const of = (brand?: string) => buildBrandAllocation(data, { brand, budget: null, budgetOf: (b) => capFor(b).amount, stock })
    const first = of()
    const others = ((first.brands ?? []) as Array<{ brand: string }>).map((b) => b.brand).filter((b) => b !== first.brand)
    allocationCache = { key, rows: [first, ...others.map(of)] }
  }
  return {
    data, asOf, today: today(), stock, lead: leadDays(), stopped: buildStopped(data, asOf, stock) as unknown as QueueInput['stopped'], problems: buildSaleProblems(data, null, null) as unknown as QueueInput['problems'],
    plan: mlStore.getAdjustmentPlan(null, fromJournal(planningStore.listBrandActions())) as unknown as QueueInput['plan'], allocations: allocationCache.rows as unknown as QueueInput['allocations'],
  }
}
const queueWrite = (run: (body: Record<string, unknown>) => unknown) => (req: Request, res: Response) => {
  try {
    res.json(run((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Não foi possível gravar.' })
  }
}
app.get('/api/v1/growth/queue', (req: Request, res: Response) => {
  res.json(buildActionQueue(queueInput(), { kind: typeof req.query.kind === 'string' ? req.query.kind : undefined, page: Number(req.query.page) || 1, pageSize: Number(req.query.page_size) || 10 }))
})
app.post('/api/v1/growth/queue/decisions', queueWrite((body) => decideAction(queueInput(), body)))
app.delete('/api/v1/growth/queue/decisions/:id', (req: Request, res: Response) => {
  if (!undoAction(String(req.params.id))) return res.status(404).json({ detail: 'Registro não encontrado.' })
  return res.json({ canceled: String(req.params.id) })
})
app.post('/api/v1/growth/rules', queueWrite((body) => saveRule(body, new Set(mlStore.getStateSnapshot().campaignSummaryRows.map((r) => r.campaign)))))
app.delete('/api/v1/growth/rules/:id', (req: Request, res: Response) => {
  if (!cancelRule(String(req.params.id))) return res.status(404).json({ detail: 'Regra não encontrada.' })
  return res.json({ canceled: String(req.params.id) })
})

app.get('/api/v1/growth/budget-overview', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  res.json(mlStore.getGrowthBudgetOverview({ month, planningStore }))
})

app.post('/api/v1/stats/compare', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const x1 = Number(body.conversions_before)
  const n1 = Number(body.sample_before)
  const x2 = Number(body.conversions_after)
  const n2 = Number(body.sample_after)
  const direction = body.direction === 'lower' ? 'lower' : 'higher'
  const test = proportionZTest(x1, n1, x2, n2, direction)
  const ciBefore = wilsonInterval(x1, n1)
  const ciAfter = wilsonInterval(x2, n2)
  res.json({ ...test, ci_before: ciBefore, ci_after: ciAfter })
})
app.get('/api/v1/management/summary', (req: Request, res: Response) => {
  const pFrom = typeof req.query.period_from === 'string' ? req.query.period_from : null
  const pTo = typeof req.query.period_to === 'string' ? req.query.period_to : null
  const live = mlStore.getManagementSummary(pFrom, pTo, planningStore)
  if (live) return res.json(live)
  const today = nowIso().slice(0, 7)
  const monthOf = (offset: number) => {
    const first = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + offset, 1))
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0))
    return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10), label: first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }), days: last.getUTCDate() }
  }
  res.json({
    status: 'empty',
    message: 'Importe planilhas CSV/XLSX do Mercado Livre para visualizar o resumo consolidado.',
    period: monthOf(0),
    previous_period: monthOf(-1),
    period_source: 'mes_da_ultima_venda',
    kpis: {},
    ads: { spend: null, attributed_revenue: null, acos: null, tacos: null, aligned: false, coverage: null, excluded_periods: [] },
    margin: { repasse_ml: null, repasse_pct: null, left_after_ads_before_cost: null, left_after_ads_before_cost_pct: null, note: '' },
    weeks: [],
    products: { gains: [], drops: [] },
    spend_without_sales: [],
    spend_without_sales_status: 'unavailable',
    spend_without_sales_reason: null,
    spend_without_sales_total: null,
    spend_without_sales_count: null,
    spend_without_sales_judged_total: null,
    spend_without_sales_judged_count: null,
    spend_without_sales_min_clicks: null,
    budget: { month: today, totals: { budget: null, spend: null, projection: null, pct_used: null, status: 'sem_dados' }, coverage: { days: 0, to: null, complete: false } },
    actions: [],
    data_gaps: [],
  })
})
app.get('/api/v1/management/dashboard', (req: Request, res: Response) => {
  res.json(
    mlStore.getManagementDashboard({
      month: typeof req.query.month === 'string' ? req.query.month : undefined,
      brand: typeof req.query.brand === 'string' ? req.query.brand : undefined,
      campaign: typeof req.query.campaign === 'string' ? req.query.campaign : undefined,
      planningStore,
    }),
  )
})
registerAdsSettings(app, { settings: adsSettings, store: mlStore, upload: upload.single('file'), readSheet: readSpreadsheetRows })
app.get('/api/v1/management/ads-budget', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  const live = mlStore.getAdsBudget(month)
  if (live) return res.json(live)
  const today = month ?? nowIso().slice(0, 7)
  const [year, monthNo] = today.split('-').map(Number)
  res.json({
    month: today,
    days_in_month: new Date(Date.UTC(year, monthNo, 0)).getUTCDate(),
    ads_coverage: { days: 0, to: null, complete: false },
    previous_month: new Date(Date.UTC(year, monthNo - 2, 1)).toISOString().slice(0, 7),
    rows: [],
    totals: {
      budget: null, campaign_budget_sum: null, account_budget: null, spend: null, projection: null,
      pct_used: null, projection_pct: null, attributed_revenue: null, acos: null,
      sales_in_ads_days: null, tacos: null, previous_month_spend: null, status: 'sem_dados',
    },
    rules: {},
    warnings: [],
  })
})
app.get('/api/v1/analytics/period-story', (_req: Request, res: Response) => {
  const live = mlStore.getPeriodStory()
  if (live) return res.json(live)
  res.json({
    status: 'empty',
    headline: {
      title: 'Resumo do período ainda sem planilhas importadas',
      subtitle: 'Importe relatórios CSV/XLSX do Mercado Livre para gerar a narrativa completa do período.',
    },
    chapters: [],
    next_steps: [
      { id: 'import', title: 'Importar planilhas', detail: 'Envie vendas ou relatórios de Ads para habilitar os capítulos.', view: 'import' },
    ],
    calculated_at: nowIso(),
  })
})
app.get('/api/v1/management/campaign-diagnosis', (req: Request, res: Response) => {
  const weeks = Math.max(1, Number(req.query.weeks) || 4)
  const live = mlStore.getCampaignDiagnosis(weeks, fromJournal(planningStore.listBrandActions()))
  if (live) return res.json(live)
  res.json({
    status: 'sem_dados',
    period: null,
    weeks_used: 0,
    days_used: 0,
    weeks_excluded_partial: [],
    data_as_of: null,
    calculated_at: nowIso(),
    source: 'in-memory',
    cap_month: null,
    money_source: 'ads_report',
    reconciliation: null,
    totals: null,
    verdicts: [],
    share: { rows_with_share: 0, rows_without_share: 0, classes: [] },
    campaigns: [],
    how_to_read: [],
  })
})
app.get('/api/v1/management/weekly-indicators', (req: Request, res: Response) => {
  const weeks = Math.max(1, Number(req.query.weeks) || 8)
  const live = mlStore.getWeeklyIndicators(weeks)
  if (live) return res.json(live)
  res.json({
    status: 'sem_dados',
    regular: true,
    weeks: [],
    excluded_partial: [],
    indicators: [],
    data_as_of: null,
    calculated_at: nowIso(),
    source: 'in-memory',
    how_to_read: [],
  })
})
app.get('/api/v1/management/brand-budget', (req: Request, res: Response) => {
  try {
    const month = typeof req.query.month === 'string' ? req.query.month : null
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
    }
    return res.json(buildBrandBudget(mlStore.getStateSnapshot(), { month }))
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Falha ao ler a verba por marca.' })
  }
})
app.post('/api/v1/management/brand-budget/simulate', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const month = String(body.month ?? '')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : []
    return res.json(buildBrandBudget(mlStore.getStateSnapshot(), { month, rulesOverride: items }))
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Falha ao simular a verba.' })
  }
})
app.get('/api/v1/management/brand-budget/history', (req: Request, res: Response) => {
  const month = String(req.query.month ?? '')
  const brand = String(req.query.brand ?? '')
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
  return res.json({
    month,
    brand,
    versions: planningStore.listBrandRuleHistory(month, brand).map((r) => ({
      cap_amount: r.cap_amount,
      cap_mode: r.cap_mode ?? 'fixed',
      cap_pct: r.cap_pct ?? null,
      floor_pct: r.floor_pct,
      floor_base: r.floor_base,
      target_revenue: r.target_revenue,
      floor_amount: r.floor_amount,
      valid_from: r.valid_from,
      valid_to: r.valid_to,
      author: r.author,
      created_at: r.created_at,
    })),
  })
})
app.put('/api/v1/management/brand-budget', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const month = String(body.month ?? '')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
    const validToRaw = body.valid_to
    const validTo = validToRaw === null || validToRaw === undefined || validToRaw === '' ? null : String(validToRaw)
    if (validTo !== null && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(validTo) || validTo < month)) {
      return res.status(422).json({ detail: 'Vigência inválida: o mês final é AAAA-MM e não vem antes do inicial.' })
    }
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : []
    if (!items.length) return res.status(422).json({ detail: 'Nenhuma regra enviada para salvar.' })
    for (const item of items) {
      const name = String(item.brand ?? '').trim()
      if (!name || name.toLowerCase() === 'sem marca') {
        return res.status(422).json({ detail: 'Informe a marca dos anúncios antes de dar regra a "Sem marca".' })
      }
      if (item.cap_mode === 'goal_pct') {
        const pct = Number(String(item.cap_pct ?? '').replace(',', '.'))
        if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return res.status(422).json({ detail: `${name}: informe a verba em % da meta, entre 0 e 100.` })
      }
      const floorPctRaw = item.floor_pct
      const floorBase = typeof item.floor_base === 'string' ? item.floor_base : null
      if (floorPctRaw !== null && floorPctRaw !== undefined && floorPctRaw !== '') {
        const pct = Number(String(floorPctRaw).replace(',', '.'))
        if (!Number.isFinite(pct) || pct < 0 || pct > 100 || !['mes_anterior', 'mes_atual', 'meta'].includes(floorBase ?? 'mes_anterior')) {
          return res.status(422).json({ detail: `Base do piso de ${name} inválida.` })
        }
        if ((floorBase ?? 'mes_anterior') === 'meta' && (item.target_revenue === null || item.target_revenue === undefined || item.target_revenue === '')) {
          return res.status(422).json({ detail: `Piso de ${name} sobre meta: informe a meta de faturamento.` })
        }
      }
    }
    const saved = planningStore.saveBrandBudgetRules({ month, valid_to: validTo, items, author: 'Operador' })
    const result = buildBrandBudget(mlStore.getStateSnapshot(), { month })
    return res.json({ saved, ...result })
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Falha ao salvar as regras.' })
  }
})
app.put('/api/v1/management/revenue-goal', (req: Request, res: Response) => {
  try {
    res.json({ saved: settingsStore.saveRevenueGoal((req.body ?? {}) as Record<string, unknown>) })
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Meta inválida.' })
  }
})
const projectMonth = () => buildProjection(mlStore.getStateSnapshot(), {
  revenueGoal: (month) => settingsStore.getRevenueGoal(month),
  minMarginPct: settingsStore.getMinMargin(),
}) as unknown as GoalBudgetInput['projection']
app.get('/api/v1/management/projection', (_req: Request, res: Response) => {
  try {
    return res.json(projectMonth())
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Falha ao projetar o mês.' })
  }
})
app.get('/api/v1/management/goal-budget', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' && req.query.month ? req.query.month : null
  if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
  try {
    const data = mlStore.getStateSnapshot()
    const projection = projectMonth()
    const chosen = month ?? projection.month
    return res.json(buildGoalBudget({
      data, projection, month: chosen, goal: settingsStore.getRevenueGoal(chosen), rows: mlStore.campaignRows(), capOf: brandCaps(chosen),
      plan: mlStore.getAdjustmentPlan(null, fromJournal(planningStore.listBrandActions())) as unknown as Plan,
      budget: buildBrandBudget(data, { month: chosen }) as unknown as GoalBudgetInput['budget'],
    }))
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Falha ao calcular a verba.' })
  }
})
app.get('/api/v1/management/brand-allocation', (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const typed = text(req.query.budget)
  const budget = typed === undefined ? null : Number(typed.replace(',', '.'))
  if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return res.status(422).json({ detail: 'Verba inválida: use um número maior ou igual a zero.' })
  const data = mlStore.getStateSnapshot()
  const to = text(req.query.period_to)
  const asOf = to ?? data.dataRange.all?.to ?? new Date().toISOString().slice(0, 10)
  const month = text(req.query.month) ?? (data.dataRange.ads.at(-1)?.to ?? asOf).slice(0, 7)
  const capFor = brandCaps(month)
  return res.json(buildBrandAllocation(data, {
    brand: text(req.query.brand), budget, to, role: text(req.query.role), search: text(req.query.search), page: Number(req.query.page) || 1, pageSize: Number(req.query.page_size) || 25,
    budgetOf: (brand) => capFor(brand).amount,
    stock: stockNow(asOf),
  }))
})
app.get('/api/v1/data/ads-exports', (_req: Request, res: Response) => {
  res.json(buildAdsExports(mlStore.getStateSnapshot(), new Date().toLocaleDateString('sv-SE')))
})
app.get('/api/v1/management/brand-plan', (req: Request, res: Response) => {
  try {
    const plan = buildBrandPlan(mlStore.getStateSnapshot(), {
      month: typeof req.query.month === 'string' ? req.query.month : null,
      brand: typeof req.query.brand === 'string' ? req.query.brand : null,
      mode: typeof req.query.mode === 'string' ? req.query.mode : null,
      targetAcos: req.query.target_acos ?? null,
      maxAcos: req.query.max_acos ?? null,
      goalRevenue: req.query.goal_revenue ?? null,
      budgetOverride: req.query.budget ?? null,
    })
    return res.json(plan)
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao montar o plano.' })
  }
})
app.post('/api/v1/management/brand-plan', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const month = String(body.month ?? '')
    const brand = String(body.brand ?? '').trim()
    const mode = String(body.mode ?? 'retorno')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
    if (!brand) return res.status(422).json({ detail: 'Informe a marca do plano.' })
    if (!['retorno', 'escala'].includes(mode)) return res.status(422).json({ detail: 'Modo inválido: use retorno ou escala.' })
    const plan = buildBrandPlan(mlStore.getStateSnapshot(), {
      month,
      brand,
      mode,
      targetAcos: body.target_acos_pct ?? null,
      maxAcos: body.max_acos_pct ?? null,
      goalRevenue: body.goal_revenue ?? null,
      budgetOverride: body.budget_amount ?? null,
    }) as Record<string, unknown>
    const { saved: _ignoredSaved, unmapped_shared: _ignoredUnmapped, ...payload } = plan as Record<string, unknown> & { saved?: unknown; unmapped_shared?: unknown }
    const budgetAmount = ((payload.budget as Record<string, unknown> | undefined)?.amount as string | null) ?? null
    const acosBlock = (payload.acos as Record<string, unknown> | undefined) ?? {}
    const goalBlock = (payload.goal as Record<string, unknown> | null | undefined) ?? null
    const saved = planningStore.saveBrandPlan({
      plan_id: typeof body.plan_id === 'string' ? body.plan_id : null,
      month,
      brand,
      mode,
      status: typeof body.status === 'string' ? body.status : 'rascunho',
      note: typeof body.note === 'string' ? body.note : null,
      author: 'Operador',
      budget_amount: budgetAmount,
      target_acos_pct: (acosBlock.target_acos_pct as string | null) ?? null,
      max_acos_pct: (acosBlock.max_acos_pct as string | null) ?? null,
      goal_revenue: goalBlock?.revenue ? String(goalBlock.revenue) : null,
      totals: (payload.totals as Record<string, unknown>) ?? {},
      days: (payload.days as Record<string, unknown>) ?? {},
      payload,
    })
    return res.json({ saved, plan: payload })
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao salvar o plano.' })
  }
})
app.get('/api/v1/management/brand-plan/saved', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  const brand = typeof req.query.brand === 'string' ? req.query.brand : null
  return res.json({
    plans: planningStore.listBrandPlans(month, brand).map((p) => ({
      plan_id: p.plan_id,
      version: p.version,
      month: p.month,
      brand: p.brand,
      mode: p.mode,
      status: p.status,
      status_label: p.status === 'aprovado' ? 'Aprovado' : p.status === 'arquivado' ? 'Arquivado' : 'Rascunho',
      note: p.note,
      author: p.author,
      created_at: p.created_at,
      budget_amount: p.budget_amount,
      totals: p.totals,
      days: p.days,
    })),
  })
})
app.get('/api/v1/management/brand-plan/:planId', (req: Request, res: Response) => {
  const plan = planningStore.getBrandPlan(String(req.params.planId))
  if (!plan) return res.status(404).json({ detail: 'Plano não encontrado neste workspace.' })
  const payload = plan.payload as Record<string, unknown>
  return res.json({
    plan: {
      plan_id: plan.plan_id,
      version: plan.version,
      month: plan.month,
      brand: plan.brand,
      mode: plan.mode,
      status: plan.status,
      status_label: plan.status === 'aprovado' ? 'Aprovado' : plan.status === 'arquivado' ? 'Arquivado' : 'Rascunho',
      note: plan.note,
      author: plan.author,
      created_at: plan.created_at,
      budget_amount: plan.budget_amount,
      totals: plan.totals,
      days: plan.days,
      payload,
    },
    comparison: compareBrandPlan(payload, mlStore.getStateSnapshot()),
  })
})
app.delete('/api/v1/management/brand-plan/:planId', (req: Request, res: Response) => {
  const changed = planningStore.deleteBrandPlan(String(req.params.planId))
  if (!changed) return res.status(404).json({ detail: 'Plano não encontrado.' })
  return res.json({ deleted: String(req.params.planId) })
})
const BRAND_ACTION_KINDS: Record<string, string> = {
  orcamento: 'Orçamento diário',
  roas: 'ROAS objetivo',
  pausar: 'Pausar campanha',
  reativar: 'Reativar campanha',
  anuncio: 'Novo anúncio',
  outro: 'Outro',
}
app.get('/api/v1/management/brand-actions', (req: Request, res: Response) => {
  const month = typeof req.query.month === 'string' ? req.query.month : null
  const brand = typeof req.query.brand === 'string' ? req.query.brand : null
  return res.json({
    actions: planningStore.listBrandActions(month, brand).map((a) => ({
      ...a,
      kind_label: BRAND_ACTION_KINDS[a.kind] ?? a.kind,
    })),
  })
})
app.post('/api/v1/management/brand-actions', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const month = String(body.month ?? '')
    const brand = String(body.brand ?? '').trim()
    const kind = String(body.kind ?? 'orcamento')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(422).json({ detail: 'Mês inválido: use AAAA-MM.' })
    if (!brand) return res.status(422).json({ detail: 'Informe a marca da ação.' })
    if (!(kind in BRAND_ACTION_KINDS)) return res.status(422).json({ detail: 'Tipo de ação inválido.' })
    const effectiveRaw = body.effective_date
    const effective = effectiveRaw === null || effectiveRaw === undefined || effectiveRaw === '' ? null : String(effectiveRaw)
    if (effective !== null && !/^\d{4}-\d{2}-\d{2}$/.test(effective)) {
      return res.status(422).json({ detail: 'Data da ação inválida: use AAAA-MM-DD.' })
    }
    const saved = planningStore.saveBrandAction({
      action_id: typeof body.action_id === 'string' ? body.action_id : null,
      month,
      brand,
      campaign: typeof body.campaign === 'string' && body.campaign.trim() ? body.campaign.trim() : null,
      kind,
      amount: body.amount === null || body.amount === undefined || body.amount === '' ? null : String(body.amount),
      note: typeof body.note === 'string' ? body.note : null,
      effective_date: effective,
      status: body.status === 'planejada' ? 'planejada' : 'aplicada',
      author: 'Operador',
    })
    return res.json({ saved })
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : 'Falha ao registrar a ação.' })
  }
})
app.delete('/api/v1/management/brand-actions/:actionId', (req: Request, res: Response) => {
  const changed = planningStore.deleteBrandAction(String(req.params.actionId))
  if (!changed) return res.status(404).json({ detail: 'Ação não encontrada.' })
  return res.json({ deleted: String(req.params.actionId) })
})
app.get('/api/v1/management/ads-assumptions', (_req: Request, res: Response) => {
  res.json(getAdsAssumptions(mlStore.getStateSnapshot()))
})
app.get('/api/v1/analytics/weekly-notes', (_req: Request, res: Response) => {
  res.json({ items: settingsStore.weeklyNotes })
})
app.post('/api/v1/analytics/weekly-notes', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>
  const entry = {
    id: settingsStore.weeklyNotes.length + 1,
    week_start: String(b.week_start || new Date().toISOString().slice(0, 10)),
    note: String(b.note || b.text || ''),
    author: 'Operador',
    created_at: nowIso(),
  }
  settingsStore.weeklyNotes.unshift(entry)
  settingsStore.save()
  res.status(201).json(entry)
})
app.get('/api/v1/datasets/batches', (req: Request, res: Response) => {
  const page = Number(req.query.page) || 1
  const pageSize = Number(req.query.page_size) || 25
  res.json(mlStore.getBatches(page, pageSize))
})
app.post('/api/v1/datasets/batches/:id/rollback', upload.none(), (req: Request, res: Response) => {
  const reason = String((req.body as Record<string, unknown> | undefined)?.reason ?? 'lote incorreto')
  const outcome = mlStore.rollbackBatch(String(req.params.id), reason)
  if (!outcome.ok) {
    return res.status(outcome.status).json({ detail: outcome.detail })
  }
  return res.json({ ok: true, batch_id: outcome.batch.batch_id, status: outcome.batch.status })
})
app.get('/api/v1/planning/catalogs', (_req: Request, res: Response) => {
  res.json(planningStore.getCatalogs())
})
app.get('/api/v1/planning/targets', (_req: Request, res: Response) => res.json({ items: planningStore.listTargets() }))
app.post('/api/v1/planning/targets', (req: Request, res: Response) => {
  try {
    res.status(201).json(planningStore.createTarget((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Meta inválida.' })
  }
})
/** Editar e arquivar seguem o mesmo contrato: 404 quando não existe, 422 com o motivo quando o valor é inválido. */
const editable = (path: string, what: string, update: (id: string, body: Record<string, unknown>) => unknown, archive: (id: string) => boolean) => {
  app.put(`${path}/:id`, (req: Request, res: Response) => {
    try {
      const saved = update(String(req.params.id), (req.body ?? {}) as Record<string, unknown>)
      if (!saved) return res.status(404).json({ detail: `${what} não encontrada ou já arquivada.` })
      return res.json(saved)
    } catch (err) {
      return res.status(422).json({ detail: err instanceof Error ? err.message : 'Valor inválido.' })
    }
  })
  app.delete(`${path}/:id`, (req: Request, res: Response) => {
    try {
      if (!archive(String(req.params.id))) return res.status(404).json({ detail: `${what} não encontrada ou já arquivada.` })
      return res.json({ archived: String(req.params.id) })
    } catch (err) {
      return res.status(422).json({ detail: err instanceof Error ? err.message : 'Não foi possível arquivar.' })
    }
  })
}
editable('/api/v1/planning/targets', 'Meta', (id, body) => planningStore.updateTarget(id, body), (id) => planningStore.archiveTarget(id))
editable('/api/v1/planning/guardrails', 'Regra', (id, body) => planningStore.updateGuardrail(id, body), (id) => planningStore.archiveGuardrail(id))
editable('/api/v1/advertising/budgets/pools', 'Verba', (id, body) => budgetStore.updatePool(id, body), (id) => budgetStore.archivePool(id))
app.delete('/api/v1/advertising/budgets/allocations/:id', (req: Request, res: Response) => {
  try {
    if (!budgetStore.removeAllocation(String(req.params.id))) return res.status(404).json({ detail: 'Alocação não encontrada.' })
    return res.json({ removed: String(req.params.id) })
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Não foi possível remover.' })
  }
})
app.get('/api/v1/planning/guardrails', (_req: Request, res: Response) => res.json({ items: planningStore.listGuardrails() }))
app.post('/api/v1/planning/guardrails', (req: Request, res: Response) => {
  try {
    res.status(201).json(planningStore.createGuardrail((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Regra inválida.' })
  }
})
app.get('/api/v1/planning/manual-entries', (_req: Request, res: Response) => res.json({ items: planningStore.listManualEntries() }))
app.post('/api/v1/planning/manual-entries', (req: Request, res: Response) => {
  try {
    res.status(201).json(planningStore.createManualEntry((req.body ?? {}) as Record<string, unknown>, false))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Entrada manual inválida.' })
  }
})
app.post('/api/v1/planning/manual-entries/:id/approve', (req: Request, res: Response) => {
  const approved = planningStore.approveManualEntry(String(req.params.id))
  if (!approved) return res.status(404).json({ detail: 'Entrada manual não encontrada.' })
  res.json(approved)
})
app.get('/api/v1/planning/quarantine', (_req: Request, res: Response) => res.json({ items: planningStore.listQuarantine() }))
app.post('/api/v1/planning/quarantine', (req: Request, res: Response) => {
  try {
    res.status(201).json(planningStore.createQuarantine((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Quarentena inválida.' })
  }
})
app.post('/api/v1/planning/quarantine/:id/resolve', (req: Request, res: Response) => {
  const note = String((req.body as { note?: string } | undefined)?.note ?? 'Corrigido pelo operador')
  const resolved = planningStore.resolveQuarantine(String(req.params.id), note)
  if (!resolved) return res.status(404).json({ detail: 'Registro em quarentena não encontrado.' })
  res.json(resolved)
})
app.get('/api/v1/intelligence/skills', (_req: Request, res: Response) => res.json(buildIntelligenceSkills()))
app.get('/api/v1/intelligence/memory', (_req: Request, res: Response) => res.json({ items: [] }))
app.get('/api/v1/lab/catalog', (_req: Request, res: Response) => {
  try {
    res.json(labSqlEngine.getCatalog())
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : 'Erro ao obter catálogo.' })
  }
})
app.post('/api/v1/lab/query', (req: Request, res: Response) => {
  try {
    const { sql, limit } = (req.body ?? {}) as { sql?: string; limit?: number }
    if (!sql || typeof sql !== 'string') {
      return res.status(422).json({ detail: 'Consulta SQL obrigatória.' })
    }
    const result = labSqlEngine.executeQuery(sql, limit)
    res.json(result)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro na execução do SQL.' })
  }
})
app.post('/api/v1/lab/profile', (req: Request, res: Response) => {
  try {
    const { sql } = (req.body ?? {}) as { sql?: string }
    if (!sql || typeof sql !== 'string') {
      return res.status(422).json({ detail: 'Consulta SQL obrigatória para análise de perfil.' })
    }
    const prof = labSqlEngine.profileQuery(sql)
    res.json(prof)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro na geração de perfil.' })
  }
})
app.post('/api/v1/lab/export', (req: Request, res: Response) => {
  try {
    const { sql } = (req.body ?? {}) as { sql?: string }
    if (!sql || typeof sql !== 'string') {
      return res.status(422).json({ detail: 'Consulta SQL obrigatória para exportação.' })
    }
    const csv = labSqlEngine.exportCsv(sql)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="laboratorio_consulta.csv"')
    res.send(csv)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro na exportação CSV.' })
  }
})
app.get('/api/v1/admin/backup/status', (_req: Request, res: Response) => res.json({ enabled: false, last_backup: null, count: 0 }))
app.get('/api/v1/admin/audit', (_req: Request, res: Response) => res.json({ items: [], total: 0, page: 1, page_size: 25, total_pages: 1 }))
app.get('/api/v1/advertising/budgets/pools', (req: Request, res: Response) => {
  const ws = typeof req.query.workspace_id === 'string' ? req.query.workspace_id : undefined
  res.json({ items: budgetStore.getPools(ws) })
})
app.post('/api/v1/advertising/budgets/pools', (req: Request, res: Response) => {
  try {
    res.status(201).json(budgetStore.createPool((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao criar envelope.' })
  }
})
app.get('/api/v1/advertising/budgets/plans', (req: Request, res: Response) => {
  const poolId = typeof req.query.budget_pool_id === 'string' ? req.query.budget_pool_id : undefined
  res.json({ items: budgetStore.getPlans(poolId) })
})
app.post('/api/v1/advertising/budgets/plans', (req: Request, res: Response) => {
  try {
    res.status(201).json(budgetStore.createPlan((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao criar plano.' })
  }
})
app.get('/api/v1/advertising/budgets/allocations', (req: Request, res: Response) => {
  const planId = typeof req.query.budget_plan_id === 'string' ? req.query.budget_plan_id : undefined
  const campAllocId = typeof req.query.campaign_allocation_id === 'string' ? req.query.campaign_allocation_id : undefined
  res.json({ items: budgetStore.getAllocations(planId, campAllocId) })
})
app.post('/api/v1/advertising/budgets/allocations', (req: Request, res: Response) => {
  try {
    res.status(201).json(budgetStore.allocate((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao alocar verba.' })
  }
})
app.post('/api/v1/advertising/budgets/allocations/:id/transfer', (req: Request, res: Response) => {
  try {
    res.json(budgetStore.transfer(String(req.params.id), (req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao transferir verba.' })
  }
})
app.post('/api/v1/advertising/budgets/allocations/:id/release', (req: Request, res: Response) => {
  try {
    res.json(budgetStore.release(String(req.params.id), (req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao liberar verba.' })
  }
})
app.get('/api/v1/advertising/budgets/spend', (req: Request, res: Response) => {
  const campAllocId = typeof req.query.campaign_allocation_id === 'string' ? req.query.campaign_allocation_id : undefined
  res.json({ items: budgetStore.getSpend(campAllocId) })
})
app.post('/api/v1/advertising/budgets/spend', (req: Request, res: Response) => {
  try {
    res.status(201).json(budgetStore.recordSpend((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Erro ao registrar gasto.' })
  }
})
app.get('/api/v1/advertising/budgets/summary', (req: Request, res: Response) => {
  const ws = typeof req.query.workspace_id === 'string' ? req.query.workspace_id : undefined
  const poolId = typeof req.query.pool_id === 'string' ? req.query.pool_id : undefined
  res.json(budgetStore.getSummary(ws, poolId))
})
app.get('/api/v1/advertising/budgets/ledger', (req: Request, res: Response) => {
  const poolId = typeof req.query.pool_id === 'string' ? req.query.pool_id : undefined
  const items = budgetStore.getLedger(poolId)
  res.json({ items, total: items.length, page: 1, page_size: Math.max(25, items.length), total_pages: 1 })
})
app.get('/api/v1/advertising/budgets/recommendation', (req: Request, res: Response) => {
  res.json(
    buildAllocationRecommendation(mlStore.getStateSnapshot(), {
      envelope_amount: typeof req.query.envelope_amount === 'string' ? req.query.envelope_amount : undefined,
      test_reserve_percent: typeof req.query.test_reserve_percent === 'string' ? req.query.test_reserve_percent : undefined,
      currency_code: typeof req.query.currency_code === 'string' ? req.query.currency_code : undefined,
    }),
  )
})
app.put('/api/v1/listings/inputs', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    if (body.field !== 'unit_cost') return res.status(409).json({ detail: 'A tarifa e as taxas vêm da planilha de vendas; aqui só o custo do produto é digitado.' })
    const [from, to] = String(body.period ?? '').split('_')
    const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
    const row = mlStore.getStateSnapshot().listingPerfRows.find((r) => r.period_start === from && r.period_end === to
      && digits(r.listing_id) === digits(body.listing_id) && (r.variation ?? null) === (body.variation ?? null))
    if (!row) return res.status(404).json({ detail: 'Anúncio não encontrado neste período.' })
    // Sem SKU no relatório, o custo fica no próprio anúncio.
    const entry = planningStore.saveUnitCost(row.sku?.trim().toUpperCase() || `MLB${digits(row.listing_id)}`, body.value, from)
    return res.json({ saved: true, value: entry.value, valid_from: entry.valid_from })
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Custo inválido.' })
  }
})
app.get('/api/v1/listings/performance', (req: Request, res: Response) => {
  const params = Object.fromEntries(
    Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' ? v : undefined]),
  )
  res.json(mlStore.getListingPerformance(params))
})
app.get('/api/v1/query/catalog', (_req: Request, res: Response) => {
  res.json(mlStore.getQueryCatalog())
})
app.post('/api/v1/query', (req: Request, res: Response) => {
  try {
    res.json(mlStore.runFreeQuery((req.body ?? {}) as Record<string, unknown>))
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Consulta inválida.' })
  }
})
app.post('/api/v1/query/export', (req: Request, res: Response) => {
  try {
    const csv = mlStore.exportFreeQueryCsv((req.body ?? {}) as Record<string, unknown>)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="consulta.csv"')
    res.send(csv)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Exportação inválida.' })
  }
})
app.get('/api/v1/ml-reports/inbox', (_req: Request, res: Response) => res.json({
  enabled: false,
  reason: 'A pasta de entrada automática ainda não existe nesta versão local. Importe os arquivos pela tela acima.',
}))

// --- YoY Historical Base & Action Plan Endpoints ---
function parseYoYOptions(raw: unknown): HistoricalPreviewOptions & { replaceYear?: boolean } {
  if (!raw) return {}
  let obj: Record<string, unknown> = {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>
    } catch {
      return {}
    }
  } else if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>
  }
  const mappingRaw = obj.mapping && typeof obj.mapping === 'object' ? (obj.mapping as Record<string, unknown>) : null
  const mapping: Partial<Record<HistoricalColumnKey, number | null>> | null = mappingRaw
    ? Object.fromEntries(
        Object.entries(mappingRaw).map(([k, v]) => [k, typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null]),
      )
    : null
  return {
    sheetName: typeof obj.sheetName === 'string' && obj.sheetName.trim() ? obj.sheetName.trim() : null,
    headerRow: typeof obj.headerRow === 'number' && Number.isInteger(obj.headerRow) && obj.headerRow >= 1 ? obj.headerRow : null,
    mapping,
    includeRawChannels: Array.isArray(obj.includeRawChannels)
      ? obj.includeRawChannels.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : null,
    year: typeof obj.year === 'number' && Number.isInteger(obj.year) && obj.year >= 2000 && obj.year <= 2100 ? obj.year : null,
    decimalSeparator: obj.decimalSeparator === '.' ? '.' : ',',
    replaceYear: obj.replaceYear !== false,
  }
}

app.get('/api/v1/yoy/status', (_req: Request, res: Response) => {
  const batches = yoyStore.listBatches()
  res.json({
    hasHistoricalData: batches.length > 0,
    availableYears: [...new Set(batches.map((b) => b.year))].sort((a, b) => b - a),
    batches,
    checklistPendingCount: yoyStore.listChecklist().filter((i) => !i.done).length,
  })
})

app.post('/api/v1/yoy/import/inspect', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ detail: 'Envie um arquivo XLSX ou CSV.' })
    const result = await inspectHistoricalFile(req.file.buffer, req.file.originalname || 'base_historica.xlsx')
    return res.json(result)
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Não foi possível inspecionar o arquivo.' })
  }
})

app.post('/api/v1/yoy/import/preview', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ detail: 'Envie um arquivo XLSX ou CSV.' })
    const opts = parseYoYOptions(req.body?.options)
    const catalog = buildCatalogContext(mlStore.getRawSalesLines(), planningStore.getApprovedSkuCostsMap(), catalogStore)
    const { preview } = await processHistoricalFile(
      req.file.buffer,
      req.file.originalname || 'base_historica.xlsx',
      opts,
      catalog,
      'preview',
    )
    return res.json(preview)
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao pré-visualizar a planilha.' })
  }
})

app.post('/api/v1/yoy/import/commit', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ detail: 'Envie um arquivo XLSX ou CSV.' })
    const opts = parseYoYOptions(req.body?.options)
    const catalog = buildCatalogContext(mlStore.getRawSalesLines(), planningStore.getApprovedSkuCostsMap(), catalogStore)
    const { preview, commitData } = await processHistoricalFile(
      req.file.buffer,
      req.file.originalname || 'base_historica.xlsx',
      opts,
      catalog,
      'commit',
    )
    if (!commitData || !preview.canCommit) {
      return res.status(422).json({ detail: preview.warnings[0] ?? 'A planilha não contém linhas válidas do Mercado Livre.', preview })
    }
    const batch = yoyStore.commitBatch(commitData, opts.replaceYear !== false)
    return res.status(201).json({ batch, preview })
  } catch (err) {
    return res.status(422).json({ detail: err instanceof Error ? err.message : 'Falha ao gravar base histórica.' })
  }
})

app.patch('/api/v1/yoy/settings', (req: Request, res: Response) => {
  const value = (req.body as Record<string, unknown> | undefined)?.baseIncludesCancelled
  if (typeof value !== 'boolean') return res.status(400).json({ detail: 'Informe baseIncludesCancelled como true ou false.' })
  yoyStore.setBaseIncludesCancelled(value)
  return res.json({ baseIncludesCancelled: value })
})

app.delete('/api/v1/yoy/batches/:batchId', (req: Request, res: Response) => {
  const ok = yoyStore.deleteBatch(String(req.params.batchId))
  if (!ok) return res.status(404).json({ detail: 'Lote histórico não encontrado.' })
  return res.json({ deleted: true })
})

app.get('/api/v1/yoy/comparison', (req: Request, res: Response) => {
  const qStr = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : null)
  const modeRaw = qStr('mode')
  const mode: YoYComparisonMode =
    modeRaw === 'month_run_rate' || modeRaw === 'quarterly_seasonal' ? modeRaw : 'same_window'
  const chRaw = qStr('channel')
  const channel: YoYChannelFilter =
    chRaw === 'ml_classic' || chRaw === 'ml_full' || chRaw === 'ml_02' ? chRaw : 'all'
  const tierRaw = qStr('listing_tier')
  const listingTier: YoYListingTierFilter =
    tierRaw === 'classic' || tierRaw === 'premium' ? tierRaw : 'all'
  const logRaw = qStr('logistic_type')
  const logisticType: YoYLogisticFilter =
    logRaw === 'full' || logRaw === 'non_full' ? logRaw : 'all'
  const priorYearRaw = Number(qStr('prior_year') ?? '')
  const result = computeYoYComparison({
    yoyStore,
    catalogStore,
    salesLines: mlStore.getRawSalesLines(),
    skuCostsMap: planningStore.getApprovedSkuCostsMap(),
    mode,
    priorYear: Number.isInteger(priorYearRaw) && priorYearRaw >= 2000 ? priorYearRaw : null,
    channel,
    listingTier,
    logisticType,
    brand: qStr('brand'),
    search: qStr('search'),
    from: qStr('from'),
    to: qStr('to'),
    priorFullYear: qStr('prior_full_year') === 'true',
    hasCurrentAds: mlStore.getRawAdsRows().length > 0 || mlStore.getRawCampaignSummaryRows().length > 0,
  })
  return res.json(result)
})

app.post('/api/v1/yoy/simulate', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const growthTargetPct = Number(body.growthTargetPct)
    const targetFullSharePct = Number(body.targetFullSharePct)
    const plannedAdsPct = Number(body.plannedAdsPct)
    if (!Number.isFinite(growthTargetPct) || !Number.isFinite(targetFullSharePct) || !Number.isFinite(plannedAdsPct)) {
      return res.status(400).json({ detail: 'Informe parâmetros numéricos válidos para simular a meta.' })
    }
    const chRaw = typeof body.channel === 'string' ? body.channel : 'all'
    const channel: YoYChannelFilter =
      chRaw === 'ml_classic' || chRaw === 'ml_full' || chRaw === 'ml_02' ? chRaw : 'all'
    const result = simulateYoYGoal(yoyStore, {
      priorYear: typeof body.priorYear === 'number' ? body.priorYear : null,
      growthTargetPct,
      targetTicket: typeof body.targetTicket === 'number' && body.targetTicket > 0 ? body.targetTicket : null,
      targetFullSharePct,
      plannedAdsPct,
      channel,
    })
    return res.json(result)
  } catch (err) {
    return res.status(400).json({ detail: err instanceof Error ? err.message : 'Erro ao simular meta anual.' })
  }
})

app.post('/api/v1/yoy/actions/promote', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const items = Array.isArray(body.items) ? body.items : []
    if (items.length === 0) return res.status(400).json({ detail: 'Selecione ao menos uma recomendação.' })

    const created: Array<{ sourceKey: string; actionId: string; status: 'created' | 'existing' }> = []
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const sourceKey = typeof item.sourceKey === 'string' ? item.sourceKey.trim() : ''
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      const hypothesis = typeof item.hypothesis === 'string' ? item.hypothesis.trim() : ''
      if (!sourceKey || !title || !hypothesis) continue

      const existingId = yoyStore.getPromotedActionId(sourceKey)
      if (existingId && planningStore.getGrowthAction(existingId)) {
        created.push({ sourceKey, actionId: existingId, status: 'existing' })
        continue
      }

      const action = planningStore.createGrowthAction({
        title,
        hypothesis,
        lever: typeof item.lever === 'string' ? item.lever : 'estoque',
        target_type: item.targetType === 'sku' || item.targetType === 'campanha' ? item.targetType : 'conta',
        target_id: typeof item.targetId === 'string' ? item.targetId : null,
        target_label: typeof item.targetLabel === 'string' ? item.targetLabel : 'Mercado Livre',
        metric_key: typeof item.metricKey === 'string' ? item.metricKey : 'net_revenue',
        metric_label: typeof item.metricLabel === 'string' ? item.metricLabel : 'Receita bruta ML',
        metric_unit: typeof item.metricUnit === 'string' ? item.metricUnit : 'currency',
        direction: item.direction === 'lower' ? 'lower' : 'higher',
        target_value: typeof item.targetValue === 'number' ? item.targetValue : null,
        priority: item.priority === 'alta' || item.priority === 'baixa' ? item.priority : 'media',
        status: 'ideia',
        before_snapshot:
          typeof item.baselineValue === 'number'
            ? {
                value: item.baselineValue,
                source: 'yoy_historical_2025',
                captured_at: nowIso(),
                note: 'Linha de base da Central YoY',
              }
            : null,
        notes: `Gerada pela Central YoY (${sourceKey}).`,
      })
      yoyStore.recordPromotedAction(sourceKey, action.action_id)
      created.push({ sourceKey, actionId: action.action_id, status: 'created' })
    }
    return res.status(201).json({ promoted: created })
  } catch (err) {
    return res.status(400).json({ detail: err instanceof Error ? err.message : 'Erro ao enviar ações para o quadro de Growth.' })
  }
})

app.get('/api/v1/yoy/checklist', (req: Request, res: Response) => {
  const weekKey = typeof req.query.week === 'string' && req.query.week.trim() ? req.query.week.trim() : null
  const items = yoyStore.listChecklist(weekKey)
  return res.json({ items, total: items.length, done: items.filter((i) => i.done).length })
})

app.post('/api/v1/yoy/checklist', (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>
    const validCategories = new Set<YoYChecklistCategory>(['recuperacao', 'escala', 'share_full', 'estoque', 'cadastro_cmv'])
    const cat = typeof body.category === 'string' && validCategories.has(body.category as YoYChecklistCategory)
      ? (body.category as YoYChecklistCategory)
      : 'recuperacao'
    const item = yoyStore.createChecklistItem({
      weekKey: typeof body.weekKey === 'string' ? body.weekKey : null,
      title: typeof body.title === 'string' ? body.title : '',
      description: typeof body.description === 'string' ? body.description : '',
      category: cat,
      targetType:
        body.targetType === 'sku' || body.targetType === 'marca' || body.targetType === 'canal'
          ? body.targetType
          : 'conta',
      targetId: typeof body.targetId === 'string' ? body.targetId : null,
      targetLabel: typeof body.targetLabel === 'string' ? body.targetLabel : null,
      goalMetric: typeof body.goalMetric === 'string' ? body.goalMetric : null,
      linkedGrowthActionId: typeof body.linkedGrowthActionId === 'string' ? body.linkedGrowthActionId : null,
    })
    return res.status(201).json(item)
  } catch (err) {
    return res.status(400).json({ detail: err instanceof Error ? err.message : 'Erro ao criar tarefa semanal.' })
  }
})

app.patch('/api/v1/yoy/checklist/:id', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const updated = yoyStore.updateChecklistItem(String(req.params.id), {
    ...(typeof body.title === 'string' ? { title: body.title } : {}),
    ...(typeof body.description === 'string' ? { description: body.description } : {}),
    ...(typeof body.done === 'boolean' ? { done: body.done } : {}),
    ...(body.goalMetric === null || typeof body.goalMetric === 'string' ? { goalMetric: body.goalMetric } : {}),
    ...(body.linkedGrowthActionId === null || typeof body.linkedGrowthActionId === 'string'
      ? { linkedGrowthActionId: body.linkedGrowthActionId }
      : {}),
  })
  if (!updated) return res.status(404).json({ detail: 'Tarefa não encontrada.' })
  return res.json(updated)
})

app.delete('/api/v1/yoy/checklist/:id', (req: Request, res: Response) => {
  const deleted = yoyStore.deleteChecklistItem(String(req.params.id))
  if (!deleted) return res.status(404).json({ detail: 'Tarefa não encontrada.' })
  return res.json({ deleted: true })
})

// Safe fallback for remaining API endpoints
app.use('/api', (req: Request, res: Response) => {
  // Responder "vazio" aqui faria a tela dizer que não há dados quando o que falta é a função.
  return res.status(501).json({
    detail: `Esta função ainda não existe na versão local (${req.method} ${req.path}).`,
  })
})

// Multer & API error middleware so oversized/invalid uploads always return clean JSON
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err)
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ detail: 'Arquivo excede o limite de 60 MB.' })
    }
    return res.status(422).json({ detail: `Erro no envio do arquivo: ${err.message}` })
  }
  if (req.path.startsWith('/api/')) {
    const msg = err instanceof Error ? err.message : 'Erro interno ao processar a requisição.'
    return res.status(422).json({ detail: msg })
  }
  return next(err)
})

async function start() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: HOST === '127.0.0.1' ? ['localhost', '127.0.0.1'] : true },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  } else {
    const distDir = path.join(__dirname, 'dist')
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      console.error('A versão de produção ainda não foi gerada. Rode: npm run build')
      process.exit(1)
    }
    app.use(express.static(distDir))
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  const server = app.listen(PORT, HOST, () => {
    const shown = HOST === '127.0.0.1' || HOST === '0.0.0.0' ? 'localhost' : HOST
    console.log(`Dash Analytics em http://${shown}:${PORT} (${IS_PROD ? 'produção' : 'desenvolvimento'})`)
  })
  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(err.code === 'EADDRINUSE'
      ? `A porta ${PORT} já está em uso. Feche a outra janela do app ou inicie com outra porta (PORT=3001).`
      : `Falha ao abrir o servidor: ${err.message}`)
    process.exit(1)
  })
}

start().catch((err) => {
  console.error('Failed to start server:', err)
  process.exit(1)
})
