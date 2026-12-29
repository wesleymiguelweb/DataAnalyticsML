import { CAMPAIGN_TYPES, type CampaignType } from './adsSettings'
import type { AcosLimits } from './adsTuning'
import { gapPct, gapStatus, roasGoal } from './roasGoal'
import { brandResolver } from './brands'
import { tacosParts, accountAds, accountAdsByMonth, periodFits, periodMonth, periodWeek } from './adsPeriods'
import { preserveUnreadable, reportSaveFailure } from './localFile'
import { stateChanged } from './stateEvents'
import { splitByOrigin } from './salesOrigin'
import { MIN_ADS_COVERAGE, adsMargins, costGap, digits, fixedCosts, recognized, reserveOf, summarize, type AdsMargins } from './costs'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AdsRow,
  BusinessRow,
  SalesLine,
} from './mlParsers'
import type { mlStore } from './mlStore'

export type StoreSnapshot = ReturnType<typeof mlStore.getStateSnapshot>

const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

const nowIso = () => new Date().toISOString()
const brl = (n: number | null) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function dec(n: number | null | undefined, places = 2): string | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null
  return n.toFixed(places)
}

function decReq(n: number, places = 2): string {
  return Number.isFinite(n) ? n.toFixed(places) : '0.00'
}

function pctChangeDec(cur: number | null, prev: number | null): string | null {
  if (cur === null || prev === null || !Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) return null
  return (((cur - prev) / Math.abs(prev)) * 100).toFixed(2)
}

function ppChangeDec(cur: number | null, prev: number | null): string | null {
  if (cur === null || prev === null || !Number.isFinite(cur) || !Number.isFinite(prev)) return null
  return (cur - prev).toFixed(2)
}

function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return 30
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return `${MONTHS_SHORT[m - 1] ?? m}/${String(y).slice(2)}`
}

function monthBounds(ym: string): { from: string; to: string; days: number } {
  const d = daysInMonth(ym)
  return { from: `${ym}-01`, to: `${ym}-${String(d).padStart(2, '0')}`, days: d }
}

function weekStartMonday(iso: string): string {
  const dt = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10)
  const dow = dt.getUTCDay()
  const diff = dow === 0 ? -6 : 1 - dow
  dt.setUTCDate(dt.getUTCDate() + diff)
  return dt.toISOString().slice(0, 10)
}

function addDays(iso: string, days: number): string {
  const dt = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10)
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

function daysBetweenInclusive(from: string, to: string): number {
  const a = new Date(`${from.slice(0, 10)}T00:00:00Z`).getTime()
  const b = new Date(`${to.slice(0, 10)}T00:00:00Z`).getTime()
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0
  return Math.floor((b - a) / 86400000) + 1
}

function isCanceledOrReturned(status: SalesLine['status_norm']): boolean {
  return status === 'cancelada' || status === 'devolvida'
}

function normalizeKey(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function shortDate(iso: string): string {
  return iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : iso
}

function safeFingerprint(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex')
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null
  const idx = (sorted.length - 1) * q
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

function wilsonInterval(successes: number, trials: number): { low_percent: string | null; high_percent: string | null } {
  if (trials <= 0 || successes < 0) return { low_percent: null, high_percent: null }
  const z = 1.96
  const p = Math.min(1, successes / trials)
  const z2 = z * z
  const denom = 1 + z2 / trials
  const center = (p + z2 / (2 * trials)) / denom
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials)) / denom
  return {
    low_percent: decReq(Math.max(0, center - half) * 100, 2),
    high_percent: decReq(Math.min(1, center + half) * 100, 2),
  }
}

function decisionForAd(spend: number, rev: number, clicks: number, orders: number, acosMaxPct = 15): {
  action: string
  label: string
  reason: string
} {
  if (orders <= 0 && spend > 0 && clicks >= 25) {
    return {
      action: 'pause',
      label: 'Pausar ou revisar',
      reason: `${clicks} cliques e R$ ${spend.toFixed(2)} investidos sem venda atribuída.`,
    }
  }
  if (clicks < 20 && orders === 0) {
    return {
      action: 'wait',
      label: 'Aguardar amostra',
      reason: `Apenas ${clicks} clique(s); amostra insuficiente para julgar.`,
    }
  }
  const acos = rev > 0 ? (spend / rev) * 100 : null
  if (acos !== null && acos <= acosMaxPct * 0.65) {
    return {
      action: 'scale',
      label: 'Escalar',
      reason: `ACOS de ${acos.toFixed(1)}% bem abaixo da referência (${acosMaxPct.toFixed(1)}%).`,
    }
  }
  if (acos !== null && acos > acosMaxPct) {
    return {
      action: 'reduce',
      label: 'Reduzir gasto',
      reason: `ACOS de ${acos.toFixed(1)}% acima da referência (${acosMaxPct.toFixed(1)}%).`,
    }
  }
  return {
    action: 'hold',
    label: 'Manter',
    reason: acos !== null ? `ACOS de ${acos.toFixed(1)}% dentro da faixa.` : 'Desempenho em acompanhamento.',
  }
}

// --- In-memory CPC assumptions & targets ---

const ACCOUNT_KEY = '__conta__'

type TargetHistoryEntry = {
  scope: 'conta' | 'campanha'
  scope_key: string
  acos_max_pct: string | null
  updated_at: string
}

/** Sem declaração, toda receita atribuída conta como venda nova: nenhum conselho nasce de um desconto que ninguém informou. */
const UNDECLARED_NEW_SALES = 100
const UNDECLARED = 'padrão (não declarado)'
const cpcConfigState: {
  accountAcosMaxPct: number | null
  campaignAcosMaxPct: Map<string, number>
  incrementalityPct: number
  incrementalitySource: string
  history: TargetHistoryEntry[]
} = {
  accountAcosMaxPct: null,
  campaignAcosMaxPct: new Map(),
  incrementalityPct: UNDECLARED_NEW_SALES,
  incrementalitySource: UNDECLARED,
  history: [],
}

const CPC_CONFIG_FILE =
  process.env.CPC_CONFIG_FILE ?? path.resolve(process.cwd(), 'data/cpc-config.json')

function persistCpcConfig() {
  try {
    fs.mkdirSync(path.dirname(CPC_CONFIG_FILE), { recursive: true })
    const payload = JSON.stringify({
      version: 2,
      saved_at: nowIso(),
      accountAcosMaxPct: cpcConfigState.accountAcosMaxPct,
      campaignAcosMaxPct: Object.fromEntries(cpcConfigState.campaignAcosMaxPct),
      incrementalityPct: cpcConfigState.incrementalityPct,
      incrementalitySource: cpcConfigState.incrementalitySource,
      history: cpcConfigState.history,
    })
    const tmp = `${CPC_CONFIG_FILE}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
    fs.writeFileSync(tmp, payload, 'utf-8')
    fs.renameSync(tmp, CPC_CONFIG_FILE)
  } catch (err) {
    reportSaveFailure(CPC_CONFIG_FILE, err)
  }
  stateChanged()
}

function loadCpcConfig() {
  try {
    if (!fs.existsSync(CPC_CONFIG_FILE)) return
    const parsed = JSON.parse(fs.readFileSync(CPC_CONFIG_FILE, 'utf-8')) as Record<string, unknown>
    if (typeof parsed.incrementalityPct === 'number' && Number.isFinite(parsed.incrementalityPct)) {
      cpcConfigState.incrementalityPct = parsed.incrementalityPct
    }
    if (typeof parsed.incrementalitySource === 'string') {
      cpcConfigState.incrementalitySource = parsed.incrementalitySource
    }
    // Versões antigas gravavam 50% sem ninguém ter informado.
    if (cpcConfigState.incrementalitySource === UNDECLARED) cpcConfigState.incrementalityPct = UNDECLARED_NEW_SALES
    if (parsed.accountAcosMaxPct === null || typeof parsed.accountAcosMaxPct === 'number') {
      cpcConfigState.accountAcosMaxPct = parsed.accountAcosMaxPct as number | null
    }
    const campaigns = parsed.campaignAcosMaxPct
    if (campaigns && typeof campaigns === 'object' && !Array.isArray(campaigns)) {
      for (const [key, value] of Object.entries(campaigns as Record<string, unknown>)) {
        if (typeof value === 'number' && Number.isFinite(value)) cpcConfigState.campaignAcosMaxPct.set(key, value)
      }
    }
    if (Array.isArray(parsed.history)) {
      cpcConfigState.history = parsed.history.filter(
        (item): item is TargetHistoryEntry => Boolean(item) && typeof item === 'object',
      )
    }
  } catch (err) {
    preserveUnreadable(CPC_CONFIG_FILE, err)
  }
}

loadCpcConfig()

/** O que foi digitado (ou simulado) sobre ACOS máximo e venda nova, para o Plano de ajustes. */
export function acosLimits(sim: { acos_max?: string | null; incrementalidade?: string | null } = {}): AcosLimits {
  const read = (raw: string | null | undefined, max: number) => {
    const n = raw ? Number(raw.replace(',', '.')) : NaN
    return Number.isFinite(n) && n > 0 && n <= max ? n : null
  }
  const simulated = read(sim.acos_max, 200)
  return {
    account: simulated ?? cpcConfigState.accountAcosMaxPct,
    campaigns: simulated !== null ? new Map() : cpcConfigState.campaignAcosMaxPct,
    newSalesPct: read(sim.incrementalidade, 100) ?? cpcConfigState.incrementalityPct,
  }
}

export function getAdsAssumptions(snapshot: StoreSnapshot): Record<string, unknown> {
  const latestMonth = snapshot.dataRange.vendas?.to?.slice(0, 7) ?? snapshot.dataRange.ads.at(-1)?.to.slice(0, 7) ?? '2026-11'
  const bounds = monthBounds(latestMonth)
  const salesMonth = snapshot.salesLines.filter((l) => l.order_date >= bounds.from && l.order_date <= bounds.to && !isCanceledOrReturned(l.status_norm))
  const totalRev = salesMonth.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const hasFlag = salesMonth.some((l) => l.ad_sale !== null)
  const adRev = hasFlag ? salesMonth.filter((l) => l.ad_sale === true).reduce((s, l) => s + (l.line_amount ?? 0), 0) : null
  const measured = hasFlag && totalRev > 0 && adRev !== null ? decReq((adRev / totalRev) * 100, 2) : null
  return {
    month: latestMonth,
    incrementality_pct: decReq(cpcConfigState.incrementalityPct, 2),
    incrementality_source: cpcConfigState.incrementalitySource,
    account_acos_max_pct: dec(cpcConfigState.accountAcosMaxPct, 2),
    measured_ad_sales_share_pct: measured,
    history_count: cpcConfigState.history.length,
  }
}

export function saveAdsAssumptions(body: Record<string, unknown>): { saved: number; incrementality_pct: string } {
  const raw = body.incrementality_pct
  if (raw === null || raw === undefined || raw === '') {
    cpcConfigState.incrementalityPct = UNDECLARED_NEW_SALES
    cpcConfigState.incrementalitySource = UNDECLARED
    persistCpcConfig()
    return { saved: 1, incrementality_pct: decReq(cpcConfigState.incrementalityPct, 2) }
  }
  const num = Number(String(raw).replace(',', '.'))
  if (!Number.isFinite(num) || num < 1 || num > 100) {
    throw new Error('Venda vinda de Ads inválida: informe um valor entre 1 e 100 (%).')
  }
  cpcConfigState.incrementalityPct = round2(num)
  cpcConfigState.incrementalitySource = 'informado na conta'
  persistCpcConfig()
  return { saved: 1, incrementality_pct: decReq(cpcConfigState.incrementalityPct, 2) }
}

/** Percentual digitado: `null` apaga; erro com o motivo quando não serve. */
export function acosValue(raw: unknown, label: string): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const parsed = Number(String(raw).replace(',', '.'))
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 200) throw new Error(`ACOS máximo inválido para ${label}: informe um percentual maior que zero.`)
  return round2(parsed)
}

export function saveAcosTargets(items: unknown): { saved: number } {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Nenhuma meta enviada para salvar.')
  }
  let saved = 0
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const scope = rec.scope === 'campanha' ? 'campanha' : 'conta'
    const scopeKey = String(rec.scope_key ?? ACCOUNT_KEY).trim()
    const raw = rec.acos_max_pct
    if (raw === null || raw === undefined || raw === '') {
      if (scope === 'conta') cpcConfigState.accountAcosMaxPct = null
      else cpcConfigState.campaignAcosMaxPct.delete(scopeKey)
      cpcConfigState.history.unshift({ scope, scope_key: scopeKey, acos_max_pct: null, updated_at: nowIso() })
      saved++
      continue
    }
    const parsed = acosValue(raw, scopeKey)!
    if (scope === 'conta') cpcConfigState.accountAcosMaxPct = parsed
    else cpcConfigState.campaignAcosMaxPct.set(scopeKey, parsed)
    cpcConfigState.history.unshift({ scope, scope_key: scopeKey, acos_max_pct: decReq(parsed, 2), updated_at: nowIso() })
    saved++
  }
  persistCpcConfig()
  return { saved }
}

// --- Shared ads & sales helpers ---

function getCampaignMetaMap(snapshot: StoreSnapshot): Map<string, { status: string | null; daily_budget: number | null; roas_target: number | null }> {
  const map = new Map<string, { status: string | null; daily_budget: number | null; roas_target: number | null }>()
  for (const r of snapshot.campaignSummaryRows) {
    map.set(r.campaign, {
      status: r.status ?? map.get(r.campaign)?.status ?? null,
      daily_budget: r.daily_budget ?? map.get(r.campaign)?.daily_budget ?? null,
      roas_target: r.roas_target ?? map.get(r.campaign)?.roas_target ?? null,
    })
  }
  for (const r of snapshot.campaignPlacementRows) {
    const prev = map.get(r.campaign)
    map.set(r.campaign, {
      status: prev?.status ?? r.status ?? null,
      daily_budget: prev?.daily_budget ?? r.daily_budget ?? null,
      roas_target: prev?.roas_target ?? r.roas_target ?? null,
    })
  }
  return map
}

function activeDataAsOf(snapshot: StoreSnapshot): string {
  return (
    snapshot.dataRange.vendas?.to ??
    snapshot.dataRange.ads.at(-1)?.to ??
    snapshot.trafficRows.map((t) => t.period_date).sort().at(-1) ??
    nowIso().slice(0, 10)
  )
}

function pickCampaignSpendRows(
  snapshot: StoreSnapshot,
  from?: string | null,
  to?: string | null,
): Array<{ campaign: string; week_from: string; week_to: string; impressions: number; clicks: number; spend: number; revenue: number; orders: number }> {
  return accountAds(snapshot, from, to).facts.map((r) => ({ ...r, week_from: r.from, week_to: r.to }))
}

/** ACOS usado para julgar: o digitado, depois o da margem (com custo e imposto), depois a referência geral de 15%. */
function acosLimit(snapshot: StoreSnapshot, margins: AdsMargins, from: string | null, to: string | null): { pct: number; source: 'informado' | 'margem' | 'geral' } {
  if (cpcConfigState.accountAcosMaxPct !== null) return { pct: cpcConfigState.accountAcosMaxPct, source: 'informado' }
  const be = margins.account.breakEven
  const range = snapshot.dataRange.vendas
  if (be === null || !range) return { pct: 15, source: 'geral' }
  const a = from && from > range.from ? from : range.from
  const b = to && to < range.to ? to : range.to
  const revenue = snapshot.salesLines.reduce((sum, l) => sum + (recognized(l) && l.order_date >= a && l.order_date <= b ? l.line_amount ?? 0 : 0), 0)
  return { pct: Math.max(0, be - reserveOf(snapshot.costs.minMargin(), fixedCosts(a, b, snapshot.costs).typical, revenue).pct), source: 'margem' }
}
const LIMIT_TEXT = { informado: 'ACOS máximo informado', margem: 'ACOS máximo pela margem', geral: 'Referência geral, sem custo do produto' }

// --- 1. Cockpit (GET /api/v1/analytics/cockpit) ---

export function buildCockpit(
  snapshot: StoreSnapshot,
  params: { granularity?: string; date_from?: string; date_to?: string; workspace_id?: string; profile_id?: string },
): Record<string, unknown> {
  const granularity: 'week' | 'month' = params.granularity === 'week' ? 'week' : 'month'
  const workspaceId = params.workspace_id || 'ws_principal'
  const profileId = params.profile_id || 'loja-principal'
  const dataAsOf = activeDataAsOf(snapshot)
  const calcAt = nowIso()

  const salesAll = snapshot.salesLines.filter((l) => {
    if (params.date_from && l.order_date < params.date_from) return false
    if (params.date_to && l.order_date > params.date_to) return false
    return true
  })
  const adsAll = snapshot.adsRows.filter((r) => {
    return periodFits(params.date_from, params.date_to, r.period_start, r.period_end)
  })
  const campRows = pickCampaignSpendRows(snapshot, params.date_from, params.date_to)

  const periodFrom =
    params.date_from ??
    snapshot.dataRange.ads[0]?.from ??
    snapshot.dataRange.vendas?.from ??
    null
  const periodTo =
    params.date_to ??
    snapshot.dataRange.ads.at(-1)?.to ??
    snapshot.dataRange.vendas?.to ??
    null

  const hasAds = adsAll.length > 0
  const hasCamp = campRows.length > 0
  const hasSales = salesAll.length > 0

  // Totais da conta: mesma fonte das outras telas. O relatório por anúncio detalha só parte do gasto.
  const sumCamp = (pick: (r: (typeof campRows)[number]) => number) => (hasCamp ? campRows.reduce((s, r) => s + pick(r), 0) : null)
  const paidImpressions = sumCamp((r) => r.impressions)
  const paidClicks = sumCamp((r) => r.clicks)
  const paidSpend = sumCamp((r) => r.spend)
  const paidRev = sumCamp((r) => r.revenue)
  const paidOrders = sumCamp((r) => r.orders)
  const split = snapshot.campaignSummaryRows.filter((r) => periodFits(params.date_from, params.date_to, r.week_from, r.week_to))
  const splitSum = (key: 'direct_revenue' | 'indirect_revenue') => {
    const rows: ReadonlyArray<Record<typeof key, number | null>> = split.length > 0 ? split : adsAll
    return rows.some((r) => r[key] !== null) ? rows.reduce((s, r) => s + (r[key] ?? 0), 0) : null
  }
  const directRevSum = splitSum('direct_revenue')
  const indirectRevSum = splitSum('indirect_revenue')
  const unallocRev =
    paidRev !== null && directRevSum !== null && indirectRevSum !== null
      ? Math.max(0, round2(paidRev - directRevSum - indirectRevSum))
      : null

  // Totais da conta no mesmo período declarado na tela; os meses anteriores aos Ads seguem só na série.
  const salesIn = salesAll.filter((l) => (!periodFrom || l.order_date >= periodFrom) && (!periodTo || l.order_date <= periodTo))
  const activeAll = salesAll.filter((l) => !isCanceledOrReturned(l.status_norm))
  const activeSales = salesIn.filter((l) => !isCanceledOrReturned(l.status_norm))
  const cancelledOrders = new Set(salesIn.filter((l) => l.status_norm === 'cancelada').map((l) => l.order_number)).size
  const returnedOrders = new Set(salesIn.filter((l) => l.status_norm === 'devolvida').map((l) => l.order_number)).size
  const allOrders = new Set(salesIn.map((l) => l.order_number)).size
  const recognizedOrders = new Set(activeSales.map((l) => l.order_number)).size
  const grossMl = salesIn.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const netSalesRev = activeSales.reduce((s, l) => s + (l.line_amount ?? 0), 0)

  const ctr = paidImpressions && paidClicks !== null && paidImpressions > 0 ? (paidClicks / paidImpressions) * 100 : null
  const cvr = paidClicks && paidOrders !== null && paidClicks > 0 ? (paidOrders / paidClicks) * 100 : null
  const cpc = paidClicks && paidSpend !== null && paidClicks > 0 ? paidSpend / paidClicks : null
  const acos = paidRev && paidSpend !== null && paidRev > 0 ? (paidSpend / paidRev) * 100 : null
  const roas = paidSpend && paidRev !== null && paidSpend > 0 ? paidRev / paidSpend : null
  // Gasto e venda precisam ser dos mesmos dias: fora dos dias medidos por Ads a venda não entra na conta.
  const common = tacosParts(accountAds(snapshot, params.date_from, params.date_to), salesAll, snapshot.dataRange.vendas)
  const adsDays = common.days
  const tacos = common.pct
  const margins = adsMargins(snapshot, params.date_from, params.date_to)
  const limit = acosLimit(snapshot, margins, periodFrom, periodTo)
  const acosMaxRef = limit.pct
  const salesSum = summarize(activeSales, snapshot.costs)
  const gap = activeSales.length > 0 ? costGap(salesSum) : null

  // Origem marcada venda a venda na planilha; nos dias com Ads quando há relatório, para comparar com o gasto.
  const origin = splitByOrigin(adsDays.size > 0 ? activeSales.filter((l) => adsDays.has(l.order_date)) : activeSales)
  const organicRev = origin.known ? origin.organic : null
  const paidShare = origin.adsPct
  const organicShare = origin.organicPct

  // Build series by month or week
  type Bucket = {
    key: string
    label: string
    period_start: string
    period_end: string
    impressions: number
    clicks: number
    spend: number
    rev: number
    orders: number
    /** Nulo assim que uma linha do mês não traz o detalhe: a soma do resto seria um total falso. */
    direct_orders: number | null
    indirect_orders: number | null
    sales_rev: number
    sales_in_ads: number
    /** Gasto de Ads só dos dias que a base de vendas cobre (denominador e numerador iguais). */
    spend_in_sales: number
    /** Vendas válidas do período que a planilha marca como publicidade, nos mesmos dias de sales_in_ads. */
    ad_sales: number
    origin_known: boolean
    sales_orders: number
    has_sales: boolean
    has_ads: boolean
  }
  const bucketMap = new Map<string, Bucket>()
  const ensureBucket = (key: string, start: string, end: string, label: string): Bucket => {
    let b = bucketMap.get(key)
    if (!b) {
      b = {
        key,
        label,
        period_start: start,
        period_end: end,
        impressions: 0,
        clicks: 0,
        spend: 0,
        rev: 0,
        orders: 0,
        direct_orders: 0,
        indirect_orders: 0,
        sales_rev: 0,
        sales_in_ads: 0,
        spend_in_sales: 0,
        ad_sales: 0,
        origin_known: true,
        sales_orders: 0,
        has_sales: false,
        has_ads: false,
      }
      bucketMap.set(key, b)
    }
    return b
  }

  const salesOrderTracker = new Map<string, Set<string>>()
  for (const l of activeAll) {
    const key = granularity === 'week' ? weekStartMonday(l.order_date) : l.order_month
    const b =
      granularity === 'week'
        ? ensureBucket(key, key, addDays(key, 6), shortDate(key))
        : ensureBucket(key, monthBounds(key).from, monthBounds(key).to, monthLabel(key))
    b.sales_rev += l.line_amount ?? 0
    if (adsDays.size === 0 || adsDays.has(l.order_date)) {
      b.sales_in_ads += l.line_amount ?? 0
      if (l.ad_sale === null) b.origin_known = false
      if (l.ad_sale === true) b.ad_sales += l.line_amount ?? 0
    }
    b.has_sales = true
    const s = salesOrderTracker.get(key) ?? new Set<string>()
    s.add(l.order_number)
    salesOrderTracker.set(key, s)
  }
  for (const [key, set] of salesOrderTracker.entries()) {
    const b = bucketMap.get(key)
    if (b) b.sales_orders = set.size
  }

  if (campRows.length > 0) {
    for (const r of campRows) {
      const key = granularity === 'week' ? periodWeek(r.week_from, r.week_to) : periodMonth(r.week_from, r.week_to)
      if (!key) continue
      const b =
        granularity === 'week'
          ? ensureBucket(key, key, addDays(key, 6), shortDate(key))
          : ensureBucket(key, monthBounds(key).from, monthBounds(key).to, monthLabel(key))
      b.impressions += r.impressions
      b.clicks += r.clicks
      if (snapshot.dataRange.vendas && periodFits(snapshot.dataRange.vendas.from, snapshot.dataRange.vendas.to, r.week_from, r.week_to)) {
        b.spend_in_sales += r.spend
      }
      b.spend += r.spend
      b.rev += r.revenue
      b.orders += r.orders
      // O relatório semanal não separa venda direta de indireta.
      b.direct_orders = null
      b.indirect_orders = null
      b.has_ads = true
    }
  } else {
    for (const r of adsAll) {
      const key = granularity === 'week' ? weekStartMonday(r.period_start) : r.period_start.slice(0, 7)
      const b =
        granularity === 'week'
          ? ensureBucket(key, key, addDays(key, 6), shortDate(key))
          : ensureBucket(key, monthBounds(key).from, monthBounds(key).to, monthLabel(key))
      b.impressions += r.impressions
      b.clicks += r.clicks
      b.spend += r.spend
      b.rev += r.attributed_revenue
      b.orders += r.total_orders
      b.direct_orders = b.direct_orders === null || r.direct_orders === null ? null : b.direct_orders + r.direct_orders
      b.indirect_orders = b.indirect_orders === null || r.indirect_orders === null ? null : b.indirect_orders + r.indirect_orders
      b.has_ads = true
    }
  }

  const orderedBuckets = [...bucketMap.values()].sort((a, b) => a.period_start.localeCompare(b.period_start))
  const series = orderedBuckets.map((b, idx) => {
    const prev = idx > 0 ? orderedBuckets[idx - 1] : null
    const bCtr = b.impressions > 0 ? (b.clicks / b.impressions) * 100 : null
    const bCvr = b.clicks > 0 ? (b.orders / b.clicks) * 100 : null
    const bCpc = b.clicks > 0 ? b.spend / b.clicks : null
    const bAcos = b.rev > 0 ? (b.spend / b.rev) * 100 : null
    const bRoas = b.spend > 0 ? b.rev / b.spend : null
    const bTacos = b.sales_in_ads > 0 && b.has_ads ? (b.spend_in_sales / b.sales_in_ads) * 100 : null
    const bOrg = b.sales_in_ads > 0 && b.origin_known ? b.sales_in_ads - b.ad_sales : null
    const bOrgPct = bOrg !== null ? (bOrg / b.sales_in_ads) * 100 : null
    const prevAcos = prev && prev.rev > 0 ? (prev.spend / prev.rev) * 100 : null
    const prevTacos = prev && prev.sales_in_ads > 0 && prev.has_ads ? (prev.spend_in_sales / prev.sales_in_ads) * 100 : null
    const prevOrg = prev && prev.sales_in_ads > 0 && prev.origin_known ? prev.sales_in_ads - prev.ad_sales : null
    return {
      key: b.key,
      label: b.label,
      period_start: b.period_start,
      period_end: b.period_end,
      impressions: b.has_ads ? b.impressions : null,
      clicks: b.has_ads ? b.clicks : null,
      spend: b.has_ads ? decReq(b.spend) : null,
      attributed_revenue: b.has_ads ? decReq(b.rev) : null,
      attributed_orders: b.has_ads ? b.orders : null,
      direct_orders: b.has_ads ? b.direct_orders : null,
      indirect_orders: b.has_ads ? b.indirect_orders : null,
      recognized_orders: b.sales_orders,
      published_sales_revenue: b.has_sales ? decReq(b.sales_rev) : null,
      ctr_percent: dec(bCtr),
      cvr_percent: dec(bCvr),
      cpc: dec(bCpc),
      acos_percent: dec(bAcos),
      roas: dec(bRoas),
      tacos_percent: dec(bTacos),
      account_revenue: b.has_sales ? decReq(b.sales_rev) : null,
      account_revenue_origin: b.has_sales ? 'ml_sales' : null,
      organic_revenue: dec(bOrg),
      organic_share_percent: dec(bOrgPct),
      currency: 'BRL',
      deltas: {
        attributed_revenue_percent: prev && prev.has_ads && b.has_ads ? pctChangeDec(b.rev, prev.rev) : null,
        spend_percent: prev && prev.has_ads && b.has_ads ? pctChangeDec(b.spend, prev.spend) : null,
        acos_points: ppChangeDec(bAcos, prevAcos),
        tacos_points: ppChangeDec(bTacos, prevTacos),
        organic_revenue_percent: prevOrg !== null && bOrg !== null ? pctChangeDec(bOrg, prevOrg) : null,
      },
    }
  })

  const curB = orderedBuckets.at(-1) ?? null
  const prevB = orderedBuckets.length >= 2 ? orderedBuckets.at(-2)! : null
  const compRows =
    curB && prevB
      ? [
          {
            metric_id: 'spend',
            label: 'Investimento Ads',
            unit: 'currency' as const,
            direction: 'volume' as const,
            delta_unit: 'percent' as const,
            previous: decReq(prevB.spend),
            current: decReq(curB.spend),
            delta: pctChangeDec(curB.spend, prevB.spend),
            status: 'ok',
          },
          {
            metric_id: 'attributed_revenue',
            label: 'Receita atribuída',
            unit: 'currency' as const,
            direction: 'growth' as const,
            delta_unit: 'percent' as const,
            previous: decReq(prevB.rev),
            current: decReq(curB.rev),
            delta: pctChangeDec(curB.rev, prevB.rev),
            status: 'ok',
          },
          {
            metric_id: 'acos',
            label: 'ACOS',
            unit: 'percent' as const,
            direction: 'cost' as const,
            delta_unit: 'points' as const,
            previous: prevB.rev > 0 ? decReq((prevB.spend / prevB.rev) * 100) : null,
            current: curB.rev > 0 ? decReq((curB.spend / curB.rev) * 100) : null,
            delta:
              prevB.rev > 0 && curB.rev > 0
                ? ppChangeDec((curB.spend / curB.rev) * 100, (prevB.spend / prevB.rev) * 100)
                : null,
            status: 'ok',
          },
          {
            metric_id: 'published_sales',
            label: 'Faturamento líquido',
            unit: 'currency' as const,
            direction: 'growth' as const,
            delta_unit: 'percent' as const,
            previous: prevB.has_sales ? decReq(prevB.sales_rev) : null,
            current: curB.has_sales ? decReq(curB.sales_rev) : null,
            delta: prevB.has_sales && curB.has_sales ? pctChangeDec(curB.sales_rev, prevB.sales_rev) : null,
            status: prevB.has_sales && curB.has_sales ? 'ok' : 'unavailable',
          },
        ]
      : []

  // Campaign tree from ml_ads
  const campMap = new Map<string, Map<string, { ad_id: string; title: string | null; impressions: number; clicks: number; spend: number; rev: number; orders: number }>>()
  for (const r of adsAll) {
    const adMap = campMap.get(r.campaign) ?? new Map()
    const cur = adMap.get(r.ad_id) ?? { ad_id: r.ad_id, title: r.title, impressions: 0, clicks: 0, spend: 0, rev: 0, orders: 0 }
    cur.impressions += r.impressions
    cur.clicks += r.clicks
    cur.spend += r.spend
    cur.rev += r.attributed_revenue
    cur.orders += r.total_orders
    if (!cur.title && r.title) cur.title = r.title
    adMap.set(r.ad_id, cur)
    campMap.set(r.campaign, adMap)
  }

  const salesByListing = new Map<string, number>()
  for (const l of activeSales) {
    if (!l.listing_id) continue
    salesByListing.set(l.listing_id, (salesByListing.get(l.listing_id) ?? 0) + (l.line_amount ?? 0))
  }

  const allocationRecommendations: Array<{
    ad_id: string
    campaign_id: string | null
    action: string
    label: string
    reason: string
    suggested_shift: string | null
  }> = []

  const campaigns = [...campMap.entries()]
    .map(([campName, adMap]) => {
      const adEntries = [...adMap.values()].sort((a, b) => b.spend - a.spend)
      const cSpend = adEntries.reduce((s, x) => s + x.spend, 0)
      const cRev = adEntries.reduce((s, x) => s + x.rev, 0)
      const adsOut = adEntries.slice(0, 60).map((ad) => {
        const adAcos = ad.rev > 0 ? (ad.spend / ad.rev) * 100 : null
        const adRoas = ad.spend > 0 ? ad.rev / ad.spend : null
        const adCvr = ad.clicks > 0 ? (ad.orders / ad.clicks) * 100 : null
        const adMargin = margins.listings.get(digits(ad.ad_id))?.breakEven ?? null
        const recRev = salesByListing.get(ad.ad_id) ?? null
        const dep = recRev && recRev > 0 ? Math.min(100, (ad.rev / recRev) * 100) : null
        const decision = decisionForAd(ad.spend, ad.rev, ad.clicks, ad.orders, acosMaxRef)
        if (decision.action === 'pause' || decision.action === 'scale') {
          allocationRecommendations.push({
            ad_id: ad.ad_id,
            campaign_id: campName,
            action: decision.action,
            label: decision.label,
            reason: decision.reason,
            suggested_shift: decReq(decision.action === 'pause' ? -ad.spend : ad.spend * 0.2),
          })
        }
        return {
          ad_id: ad.ad_id,
          listing_title: ad.title,
          ad_group_id: null,
          impressions: ad.impressions,
          clicks: ad.clicks,
          spend: decReq(ad.spend),
          attributed_revenue: decReq(ad.rev),
          attributed_orders: ad.orders,
          acos_percent: dec(adAcos),
          roas: dec(adRoas),
          break_even_acos_percent: dec(adMargin),
          contribution_after_ads: adMargin !== null ? decReq((ad.rev * adMargin) / 100 - ad.spend) : null,
          recognized_revenue: dec(recRev),
          conversion_percent: dec(adCvr),
          ads_dependency_percent: dec(dep),
          status: decision.action,
          has_listing_match: recRev !== null,
          decision,
        }
      })
      return {
        campaign_id: campName,
        campaign_name: campName,
        ad_group_count: 1,
        ad_count: adEntries.length,
        totals: {
          spend: decReq(cSpend),
          attributed_revenue: decReq(cRev),
          acos_percent: cRev > 0 ? decReq((cSpend / cRev) * 100) : null,
          roas: cSpend > 0 ? decReq(cRev / cSpend) : null,
        },
        ad_groups: [
          {
            ad_group_id: null,
            ad_group_name: 'Anúncios da campanha',
            totals: {
              spend: decReq(cSpend),
              attributed_revenue: decReq(cRev),
              acos_percent: cRev > 0 ? decReq((cSpend / cRev) * 100) : null,
              roas: cSpend > 0 ? decReq(cRev / cSpend) : null,
            },
            ads: adsOut,
          },
        ],
        _spend: cSpend,
      }
    })
    .sort((a, b) => b._spend - a._spend)
    .map(({ _spend: _drop, ...c }) => c)

  const uniqueAdsCount = new Set(adsAll.map((r) => r.ad_id)).size
  const funnelStages = [
    {
      key: 'impressions',
      label: 'Impressões',
      value: paidImpressions,
      unit: 'count',
      available: paidImpressions !== null,
      conversion_from_previous_percent: null,
      drop_off_percent: null,
      reading: paidImpressions !== null ? 'Volume de exibição dos anúncios patrocinados.' : 'Sem relatório de Ads importado.',
      action: 'Acompanhe participação perdida por orçamento ou classificação.',
    },
    {
      key: 'clicks',
      label: 'Cliques',
      value: paidClicks,
      unit: 'count',
      available: paidClicks !== null,
      conversion_from_previous_percent: dec(ctr),
      drop_off_percent: ctr !== null ? decReq(Math.max(0, 100 - ctr)) : null,
      reading: ctr !== null ? `CTR de ${ctr.toFixed(2)}% (cliques ÷ impressões).` : 'CTR indisponível.',
      action: 'Melhore foto principal, título e preço dos anúncios com baixo CTR.',
    },
    {
      key: 'attributed_orders',
      label: 'Vendas atribuídas',
      value: paidOrders,
      unit: 'count',
      available: paidOrders !== null,
      conversion_from_previous_percent: dec(cvr),
      drop_off_percent: cvr !== null ? decReq(Math.max(0, 100 - cvr)) : null,
      reading: cvr !== null ? `Conversão de ${cvr.toFixed(2)}% (vendas ÷ cliques).` : 'Conversão indisponível.',
      action: 'Revise anúncios com muitos cliques e nenhuma venda atribuída.',
    },
    {
      key: 'recognized_orders',
      label: 'Pedidos válidos (loja)',
      value: hasSales ? recognizedOrders : null,
      unit: 'count',
      available: hasSales,
      conversion_from_previous_percent: null,
      drop_off_percent: null,
      reading: hasSales ? `${recognizedOrders} pedidos entregues/ativos (${cancelledOrders} cancelados, ${returnedOrders} devolvidos).` : 'Importe Vendas BR.',
      action: 'Compare pedidos atribuídos com pedidos totais para acompanhar dependência de Ads.',
    },
  ]

  const highlights = []
  if (acos !== null) {
    highlights.push({
      severity: acos <= acosMaxRef ? 'positive' : 'warning',
      title: `ACOS em ${acos.toFixed(2).replace('.', ',')}%`,
      observation: `Investimento de ${brl(paidSpend)} para ${brl(paidRev)} em receita atribuída.`,
      decision_support: acos <= acosMaxRef ? 'Dentro da referência atual.' : 'Revise anúncios acima do ACOS máximo e campanhas com perda por classificação.',
    })
  }
  const zeroSaleSpend = adsAll.filter((r) => r.total_orders === 0 && r.spend > 0 && r.clicks >= 25).reduce((s, r) => s + r.spend, 0)
  if (zeroSaleSpend > 0) {
    highlights.push({
      severity: 'warning',
      title: `${brl(zeroSaleSpend)} em cliques sem venda`,
      observation: 'Anúncios com 25+ cliques e nenhuma venda atribuída no período.',
      decision_support: 'Abra Publicidade › Anúncios e filtre por "Sem venda" para pausar ou ajustar.',
    })
  }

  const unavailableComponents: string[] = []
  if (!hasSales) unavailableComponents.push('sales_report')
  if (!hasAds && !hasCamp) unavailableComponents.push('ads_report')
  if (salesSum.goods === null || !hasSales) unavailableComponents.push('cogs')

  const warnings: string[] = []
  if (!hasSales) warnings.push('Sem relatório de Vendas BR publicado: TACOS e receita orgânica ficam indisponíveis.')
  if (gap) warnings.push(`Lucro depois dos Ads indisponível. ${gap}`)
  else if (salesSum.status === 'estimated') warnings.push('Parte do lucro usa o custo padrão em % do preço: é estimativa.')
  const profitSeries = orderedBuckets.map((b) => {
    const lines = activeAll.filter((l) => l.order_date >= b.period_start && l.order_date <= b.period_end)
    const value = lines.length > 0 && lines.every((l) => adsDays.has(l.order_date)) ? summarize(lines, snapshot.costs).contribution : null
    return { label: b.label, value: value !== null ? value - b.spend_in_sales : null }
  })
  const profitKnown = profitSeries.filter((p) => p.value !== null)
  const lastProfit = profitSeries.at(-1)?.value ?? null
  const coveredMargin = salesSum.covered.contribution !== null && salesSum.covered.revenue > 0 ? (salesSum.covered.contribution / salesSum.covered.revenue) * 100 : null

  const healthDimensions = [
    {
      key: 'acos',
      label: 'Eficiência de Ads (ACOS)',
      status: acos !== null ? (acos <= acosMaxRef ? 'ok' : 'warning') : 'unavailable',
      value: dec(acos),
      unit: 'percent',
      reason: acos === null ? 'Sem relatório de Ads.' : `${LIMIT_TEXT[limit.source]}: ${acosMaxRef.toFixed(1).replace('.', ',')}%.`,
    },
    {
      key: 'tacos',
      label: 'Peso de Ads (TACOS)',
      status: tacos !== null ? (tacos <= 8 ? 'ok' : 'warning') : 'unavailable',
      value: dec(tacos),
      unit: 'percent',
      reason: tacos === null ? 'Exige Vendas BR e Ads no mesmo período.' : 'Investimento ÷ faturamento líquido.',
    },
    {
      key: 'cvr',
      label: 'Conversão de cliques',
      status: cvr !== null ? 'ok' : 'unavailable',
      value: dec(cvr),
      unit: 'percent',
      reason: cvr === null ? 'Sem cliques registrados.' : 'Vendas atribuídas ÷ cliques.',
    },
    {
      key: 'margin',
      label: 'Margem antes dos Ads',
      status: coveredMargin === null ? 'unavailable' : coveredMargin >= 0 ? 'ok' : 'warning',
      value: dec(coveredMargin),
      unit: 'percent',
      reason: coveredMargin === null ? gap ?? 'Sem vendas no período.' : `Custo do produto em ${(salesSum.coveragePct ?? 0).toFixed(0)}% das vendas.`,
    },
  ]
  // A nota desconta gasto sem venda, que só o relatório de anúncios mostra: sem ele a nota subiria por falta de dado.
  const healthScore =
    acos !== null && adsAll.length > 0
      ? Math.max(0, Math.min(100, Math.round(100 - Math.max(0, acos - 5) * 2.5 - (zeroSaleSpend > 0 ? 10 : 0))))
      : null

  // Período em aberto comparado a período inteiro: totais ainda vão crescer, só as razões comparam.
  const lastSale = snapshot.dataRange.vendas?.to
  const lastAds = snapshot.dataRange.ads.at(-1)?.to
  const brDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
  const cut = curB ? [lastSale && lastSale < curB.period_end ? `vendas até ${brDay(lastSale)}` : '', lastAds && lastAds < curB.period_end ? `Ads até ${brDay(lastAds)}` : ''].filter(Boolean) : []
  const openPeriod = curB && cut.length > 0 ? `${curB.label} está em aberto (${cut.join(', ')}): os valores em R$ ainda vão crescer; compare pelas razões, como ACOS.` : ''

  return {
    status: hasAds || hasSales || hasCamp ? 'ok' : 'empty',
    coverage_status: hasAds && hasSales ? 'partial' : hasAds || hasSales || hasCamp ? 'partial' : 'unavailable',
    workspace_id: workspaceId,
    profile_id: profileId,
    granularity,
    period: { from: periodFrom, to: periodTo },
    currency_code: 'BRL',
    data_as_of: dataAsOf,
    calculated_at: calcAt,
    ads_source: hasAds ? 'ml_ads' : hasCamp ? 'ml_campaigns' : 'unavailable',
    sales_source: hasSales ? 'ml_sales' : 'unavailable',
    account_revenue_source: hasSales ? 'ml_sales' : null,
    kpis: {
      spend: dec(paidSpend),
      attributed_revenue: dec(paidRev),
      impressions: paidImpressions,
      clicks: paidClicks,
      attributed_orders: paidOrders,
      ctr_percent: dec(ctr),
      cvr_percent: dec(cvr),
      cpc: dec(cpc),
      acos_percent: dec(acos),
      roas: dec(roas),
      tacos_percent: dec(tacos),
      gross_sales_ml: hasSales ? decReq(grossMl) : null,
      account_revenue: hasSales ? decReq(netSalesRev) : null,
      organic_revenue: dec(organicRev),
    },
    series,
    period_comparison: {
      status: compRows.length > 0 ? 'ok' : 'unavailable',
      basis: granularity,
      current: curB ? { key: curB.key, label: curB.label, period_start: curB.period_start, period_end: curB.period_end } : null,
      previous: prevB ? { key: prevB.key, label: prevB.label, period_start: prevB.period_start, period_end: prevB.period_end } : null,
      currency_code: 'BRL',
      rows: compRows,
      unavailable_components: compRows.length === 0 ? ['previous_period'] : [],
      note: compRows.length > 0 ? `Comparação entre os dois últimos períodos disponíveis.${openPeriod ? ` ${openPeriod}` : ''}` : 'Publique ao menos dois períodos para comparar.',
    },
    revenue_split: {
      status: origin.known ? 'partial' : 'unavailable',
      paid_revenue: origin.known ? dec(origin.ads) : null,
      organic_revenue: dec(organicRev),
      paid_share_percent: dec(paidShare),
      organic_share_percent: dec(organicShare),
      basis: origin.known ? 'coluna Venda por publicidade, só vendas válidas' : null,
      note: 'Cada venda válida entra uma vez, pela marcação da planilha de vendas.',
    },
    health: {
      score: healthScore !== null ? decReq(healthScore, 0) : null,
      label: healthScore === null ? (acos !== null ? 'Falta o relatório de anúncios' : 'Sem dados') : healthScore >= 75 ? 'Saudável' : healthScore >= 50 ? 'Atenção' : 'Crítico',
      status: healthScore !== null ? 'partial' : 'unavailable',
      dimensions: healthDimensions,
      unavailable_components: gap ? ['cogs'] : [],
      note: 'Índice de eficiência de mídia: não mede lucro.',
    },
    profit: {
      status: lastProfit === null ? 'unavailable' : salesSum.status === 'estimated' ? 'estimated' : 'ok',
      label: lastProfit === null ? 'Lucro depois dos Ads indisponível' : 'Lucro depois dos Ads',
      last: dec(lastProfit),
      cumulative: profitKnown.length > 0 && profitKnown.length === profitSeries.length ? decReq(profitKnown.reduce((sum, p) => sum + p.value!, 0)) : null,
      series: profitKnown.length > 0 ? profitSeries.map((p) => ({ label: p.label, lucro_liquido: dec(p.value) })) : [],
      unavailable_components: gap ? ['cogs'] : [],
      note: gap ?? 'Vendas menos tarifa, frete, imposto, produto e Ads. Não desconta os custos gerais.',
    },
    highlights,
    funnel: {
      status: hasAds || hasCamp || hasSales ? 'partial' : 'unavailable',
      coverage_status: hasAds && hasSales ? 'partial' : 'incomplete',
      workspace_id: workspaceId,
      profile_id: profileId,
      period: { from: periodFrom, to: periodTo },
      available_period: { from: periodFrom, to: periodTo },
      ads_source_period: {
        from: snapshot.dataRange.ads[0]?.from ?? null,
        to: snapshot.dataRange.ads.at(-1)?.to ?? null,
      },
      sales_source_period: {
        from: snapshot.dataRange.vendas?.from ?? null,
        to: snapshot.dataRange.vendas?.to ?? null,
      },
      currency_code: 'BRL',
      mixed_currency: false,
      data_as_of: dataAsOf,
      calculated_at: calcAt,
      ads_source: hasAds ? 'ml_ads' : hasCamp ? 'ml_campaigns' : 'unavailable',
      ads_metric_grain: hasAds ? 'ad' : hasCamp ? 'campaign' : null,
      ads_time_series: {
        weekly: granularity === 'week'
          ? series.filter((s) => s.spend !== null).map((s) => ({
              label: s.label,
              period_start: s.period_start,
              period_end: s.period_end,
              data_from: s.period_start,
              data_to: s.period_end,
              days_with_data: daysBetweenInclusive(s.period_start, s.period_end),
              spend: s.spend,
              attributed_revenue: s.attributed_revenue,
              attributed_units: null,
              direct_attributed_units: null,
              indirect_attributed_units: null,
              direct_attributed_revenue: null,
              indirect_attributed_revenue: null,
              unallocated_attributed_revenue: null,
              revenue_split_status: 'unavailable' as const,
              acos_percent: s.acos_percent,
              roas_multiple: s.roas,
              ctr_percent: s.ctr_percent,
              conversion_percent: s.cvr_percent,
            }))
          : [],
        monthly: granularity === 'month'
          ? series.filter((s) => s.spend !== null).map((s) => ({
              label: s.label,
              period_start: s.period_start,
              period_end: s.period_end,
              data_from: s.period_start,
              data_to: s.period_end,
              days_with_data: daysBetweenInclusive(s.period_start, s.period_end),
              spend: s.spend,
              attributed_revenue: s.attributed_revenue,
              attributed_units: null,
              direct_attributed_units: null,
              indirect_attributed_units: null,
              direct_attributed_revenue: null,
              indirect_attributed_revenue: null,
              unallocated_attributed_revenue: null,
              revenue_split_status: 'unavailable' as const,
              acos_percent: s.acos_percent,
              roas_multiple: s.roas,
              ctr_percent: s.ctr_percent,
              conversion_percent: s.cvr_percent,
            }))
          : [],
      },
      sales_source: hasSales ? 'ml_sales' : 'unavailable',
      paid: {
        impressions: paidImpressions,
        clicks: paidClicks,
        attributed_orders: paidOrders,
        attributed_units: null,
        direct_attributed_units: null,
        indirect_attributed_units: null,
        attributed_revenue: dec(paidRev),
        direct_attributed_revenue: dec(directRevSum),
        indirect_attributed_revenue: dec(indirectRevSum),
        unallocated_attributed_revenue: dec(unallocRev),
        revenue_split_status: directRevSum !== null && indirectRevSum !== null ? 'complete' : 'unavailable',
        spend: dec(paidSpend),
        ctr_percent: dec(ctr),
        conversion_percent: dec(cvr),
        orders_per_impression_percent: paidImpressions && paidOrders !== null && paidImpressions > 0 ? decReq((paidOrders / paidImpressions) * 100, 3) : null,
        cpc: dec(cpc),
        acos_percent: dec(acos),
        roas_multiple: dec(roas),
        average_order_value: paidOrders && paidRev !== null && paidOrders > 0 ? decReq(paidRev / paidOrders) : null,
        rows: hasAds ? adsAll.length : campRows.length,
        currency_code: 'BRL',
        mixed_currency: false,
        currency_coverage_complete: true,
      },
      published: {
        orders: hasSales ? allOrders : null,
        recognized_orders: hasSales ? recognizedOrders : null,
        cancelled_orders: hasSales ? cancelledOrders : null,
        returned_orders: hasSales ? returnedOrders : null,
        net_revenue: hasSales ? decReq(netSalesRev) : null,
        average_order_value: hasSales && recognizedOrders > 0 ? decReq(netSalesRev / recognizedOrders) : null,
        currency_code: hasSales ? 'BRL' : null,
        mixed_currency: false,
        currency_coverage_complete: true,
      },
      reconciliation: {
        attributed_orders: paidOrders,
        recognized_orders: hasSales ? recognizedOrders : null,
        unattributed_orders: hasSales && paidOrders !== null ? Math.max(0, recognizedOrders - paidOrders) : null,
        attributed_share_percent: hasSales && paidOrders !== null && recognizedOrders > 0 ? decReq((paidOrders / recognizedOrders) * 100) : null,
        consistent: hasSales && paidOrders !== null ? paidOrders <= recognizedOrders : null,
        note: 'Vendas atribuídas pelo Mercado Ads usam janela de atribuição diferente da data do pedido.',
      },
      rate_intervals: {
        method: 'wilson_95',
        ctr: paidImpressions !== null && paidClicks !== null ? wilsonInterval(paidClicks, paidImpressions) : null,
        conversion: paidClicks !== null && paidOrders !== null ? wilsonInterval(paidOrders, paidClicks) : null,
        note: 'Intervalo de confiança de 95% (Wilson) para taxas observadas.',
      },
      stages: funnelStages,
      decision_highlights: highlights,
      unavailable_components: unavailableComponents,
      warnings,
    },
    campaign_tree: {
      campaign_count: campaigns.length,
      ad_count: uniqueAdsCount,
      campaigns,
      ungrouped_ads: [],
      allocation_recommendations: allocationRecommendations.slice(0, 20),
    },
    unavailable_components: unavailableComponents,
    warnings,
  }
}

// --- 2. Business Intelligence (GET /api/v1/analytics/business-intelligence) ---

export function buildBusinessIntelligence(snapshot: StoreSnapshot): Record<string, unknown> {
  const calcAt = nowIso()
  const bizMonths = snapshot.businessRows.filter((r) => r.row_kind === 'month').sort((a, b) => a.label.localeCompare(b.label))
  const bands = snapshot.businessRows.filter((r) => r.row_kind === 'price_band')
  const buyers = snapshot.businessRows.filter((r) => r.row_kind === 'buyer_type')

  // Fallback to salesLines grouped by month if businessRows is absent
  const salesByMonth = new Map<string, SalesLine[]>()
  for (const l of snapshot.salesLines) {
    const arr = salesByMonth.get(l.order_month) ?? []
    arr.push(l)
    salesByMonth.set(l.order_month, arr)
  }

  // Monthly ads spend from campaign rows or adsRows
  const adsByMonth = new Map<string, { spend: number; rev: number; days: number; whole: boolean }>()
  for (const [month, ads] of accountAdsByMonth(snapshot)) {
    if (ads.facts.length === 0) continue
    const lastAds = snapshot.dataRange.ads.at(-1)?.to ?? ''
    const end = monthBounds(month).to
    const expected = Number((lastAds.startsWith(month) && lastAds < end ? lastAds : end).slice(8, 10))
    adsByMonth.set(month, { spend: ads.spend, rev: ads.revenue, days: ads.days.size, whole: ads.days.size >= expected })
  }

  const allMonthKeys = [
    ...new Set([...bizMonths.map((b) => b.label), ...salesByMonth.keys()]),
  ]
    .filter((k) => /^\d{4}-\d{2}$/.test(k))
    .sort()

  if (allMonthKeys.length === 0) {
    return {
      status: 'empty',
      message: 'Importe Evolução do negócio ou Vendas BR para montar a inteligência comercial.',
      calculated_at: calcAt,
      months: [],
      result: null,
      where_money_is: null,
      products: null,
      campaign_heatmap: { status: 'unavailable', reason: 'Sem dados de campanhas.', months: [], rows: [] },
      leaks: [],
      focus: [],
      trend: null,
      market_share: {
        status: 'unavailable',
        reason: 'O Mercado Livre não exporta tamanho total de mercado por categoria.',
        what_would_be_needed: ['Volume total da categoria no período'],
        do_not_confuse: 'Participação de impressões em Ads não é market share.',
      },
    }
  }

  const bizByMonth = new Map(bizMonths.map((b) => [b.label, b]))
  const monthsOut = allMonthKeys.map((ym, idx) => {
    const biz = bizByMonth.get(ym)
    const sLines = salesByMonth.get(ym) ?? []
    const activeSales = sLines.filter((l) => !isCanceledOrReturned(l.status_norm))
    const canceledSales = sLines.filter((l) => l.status_norm === 'cancelada')
    const returnedSales = sLines.filter((l) => l.status_norm === 'devolvida')
    const daysTotal = daysInMonth(ym)
    const daysCov = sLines.length > 0 ? new Set(sLines.map((l) => l.order_date)).size : biz ? daysTotal : 0
    const complete = daysCov >= Math.max(1, daysTotal - 2)

    const gross = biz?.gross ?? (sLines.length > 0 ? sLines.reduce((s, l) => s + (l.line_amount ?? 0), 0) : null)
    const ordersCount = biz?.sales_count ?? (sLines.length > 0 ? new Set(sLines.map((l) => l.order_number)).size : null)
    const units = biz?.units ?? (sLines.length > 0 ? sLines.reduce((s, l) => s + l.units, 0) : null)
    const ticket = biz?.avg_ticket ?? (ordersCount && gross !== null && ordersCount > 0 ? gross / ordersCount : null)
    const ads = adsByMonth.get(ym)
    // Ads de 4 dias contra venda de 30 daria um TACOS falso: sem o mês inteiro, fica indisponível.
    const mediaMargin = gross !== null && ads?.whole ? gross - ads.spend : null
    const tacosGross = gross && gross > 0 && ads?.whole ? (ads.spend / gross) * 100 : null

    const prevKey = idx > 0 ? allMonthKeys[idx - 1] : null
    const prevBiz = prevKey ? bizByMonth.get(prevKey) : undefined
    const prevSLines = prevKey ? salesByMonth.get(prevKey) ?? [] : []
    const prevGross = prevBiz?.gross ?? (prevSLines.length > 0 ? prevSLines.reduce((s, l) => s + (l.line_amount ?? 0), 0) : null)

    const canceledVal = biz?.canceled_value ?? (canceledSales.length > 0 ? canceledSales.reduce((s, l) => s + (l.line_amount ?? 0), 0) : null)
    const canceledCnt = biz?.canceled_count ?? (canceledSales.length > 0 ? new Set(canceledSales.map((l) => l.order_number)).size : null)
    const returnedVal = biz?.returned_value ?? (returnedSales.length > 0 ? returnedSales.reduce((s, l) => s + (l.line_amount ?? 0), 0) : null)
    const returnedCnt = biz?.returned_count ?? (returnedSales.length > 0 ? new Set(returnedSales.map((l) => l.order_number)).size : null)

    return {
      month: ym,
      label: monthLabel(ym),
      source: biz ? 'ml_business_evolution' : 'ml_sales',
      complete,
      partial_reason: complete ? null : `${daysCov} de ${daysTotal} dias cobertos`,
      days_covered: daysCov,
      days_in_month: daysTotal,
      gross: dec(gross),
      sales_count: ordersCount !== null ? String(Math.round(ordersCount)) : null,
      units: units !== null ? String(Math.round(units)) : null,
      ticket: dec(ticket),
      visits: biz?.visits !== null && biz?.visits !== undefined ? String(Math.round(biz.visits)) : null,
      conversion_pct: dec(biz?.conversion_pct ?? null),
      canceled_value: dec(canceledVal),
      canceled_count: canceledCnt !== null ? String(Math.round(canceledCnt)) : null,
      returned_value: dec(returnedVal),
      returned_count: returnedCnt !== null ? String(Math.round(returnedCnt)) : null,
      new_buyers: biz?.new_buyers !== null && biz?.new_buyers !== undefined ? String(Math.round(biz.new_buyers)) : null,
      existing_buyers: biz?.existing_buyers !== null && biz?.existing_buyers !== undefined ? String(Math.round(biz.existing_buyers)) : null,
      ads_status: ads ? 'ok' : 'unavailable',
      ads_spend: ads ? decReq(ads.spend) : null,
      ads_revenue: ads ? decReq(ads.rev) : null,
      ads_note: !ads ? 'Sem relatório de Ads para este mês.' : ads.whole ? null : `Ads cobre só ${ads.days} dia(s) do mês.`,
      media_margin: dec(mediaMargin),
      tacos_gross: dec(tacosGross),
      closed_with_ads: Boolean(complete && ads?.whole),
      change_pct: pctChangeDec(gross, prevGross),
      change_from: prevKey,
      comparable: Boolean(complete && prevKey && prevGross !== null && activeSales.length >= 0),
    }
  })

  const closedWithAds = monthsOut.filter((m) => m.complete && m.media_margin !== null)
  const totalGrossRes = closedWithAds.reduce((s, m) => s + Number(m.gross ?? 0), 0)
  const totalAdsSpend = closedWithAds.reduce((s, m) => s + Number(m.ads_spend ?? 0), 0)
  const mediaMarginTot = totalGrossRes - totalAdsSpend

  const mapShare = (rows: BusinessRow[], prefix: string) =>
    rows.map((r, i) => ({
      key: `${prefix}_${i}`,
      label: r.label,
      gross: dec(r.gross),
      share_pct: dec(r.sales_share_pct),
      buyers: r.unique_buyers !== null ? String(Math.round(r.unique_buyers)) : null,
      buyers_pct: dec(r.buyers_pct),
      conversion_pct: dec(r.conversion_pct),
      gross_per_buyer: r.unique_buyers && r.gross !== null && r.unique_buyers > 0 ? decReq(r.gross / r.unique_buyers) : null,
      sales_share_pct: dec(r.sales_share_pct),
    }))

  // Top products from salesLines or listingPerfRows
  const prodMap = new Map<string, { title: string | null; rev: number; orders: number; months: Set<string> }>()
  if (snapshot.salesLines.length > 0) {
    const orderSets = new Map<string, Set<string>>()
    for (const l of snapshot.salesLines) {
      if (isCanceledOrReturned(l.status_norm)) continue
      const id = l.listing_id ?? l.sku ?? l.title ?? 'sem-id'
      const cur = prodMap.get(id) ?? { title: l.title, rev: 0, orders: 0, months: new Set<string>() }
      cur.rev += l.line_amount ?? 0
      if (!cur.title && l.title) cur.title = l.title
      cur.months.add(l.order_month)
      prodMap.set(id, cur)
      const os = orderSets.get(id) ?? new Set<string>()
      os.add(l.order_number)
      orderSets.set(id, os)
    }
    for (const [id, set] of orderSets.entries()) {
      const p = prodMap.get(id)
      if (p) p.orders = set.size
    }
  } else {
    for (const r of snapshot.listingPerfRows) {
      const cur = prodMap.get(r.listing_id) ?? { title: r.title, rev: 0, orders: 0, months: new Set<string>() }
      cur.rev += r.gross ?? 0
      cur.orders += r.sales_count ?? 0
      if (!cur.title && r.title) cur.title = r.title
      if (r.period_start) cur.months.add(r.period_start.slice(0, 7))
      prodMap.set(r.listing_id, cur)
    }
  }

  const prodSorted = [...prodMap.entries()]
    .map(([sold_id, p]) => ({ sold_id, ...p }))
    .sort((a, b) => b.rev - a.rev)
  const totalProdRev = prodSorted.reduce((s, p) => s + p.rev, 0)
  const totalProdOrders = prodSorted.reduce((s, p) => s + p.orders, 0)
  // Contado na lista inteira: nos 20 exibidos a marca de 80% quase nunca é alcançada.
  let running = 0
  const to80 = totalProdRev > 0 ? prodSorted.findIndex((p) => (running += p.rev) / totalProdRev >= 0.8) + 1 : 0
  let cumRev = 0
  const prodRows = prodSorted.slice(0, 20).map((p, idx) => {
    cumRev += p.rev
    const cumPct = totalProdRev > 0 ? (cumRev / totalProdRev) * 100 : 0
    return {
      position: idx + 1,
      sold_id: p.sold_id,
      title: p.title,
      revenue: decReq(p.rev),
      orders: String(p.orders),
      ticket: p.orders > 0 ? decReq(p.rev / p.orders) : null,
      share_pct: totalProdRev > 0 ? decReq((p.rev / totalProdRev) * 100) : null,
      orders_share_pct: totalProdOrders > 0 ? decReq((p.orders / totalProdOrders) * 100) : null,
      cumulative_pct: decReq(cumPct),
      months: [...p.months].sort(),
      margin: null,
      margin_status: 'unavailable',
    }
  })

  // Campaign heatmap by month
  const heatCampMap = new Map<string, Map<string, number>>()
  const heatMonthSet = new Set<string>()
  for (const r of pickCampaignSpendRows(snapshot)) {
    const m = periodMonth(r.week_from, r.week_to)
    if (!m) continue
    heatMonthSet.add(m)
    const mmap = heatCampMap.get(r.campaign) ?? new Map<string, number>()
    mmap.set(m, (mmap.get(m) ?? 0) + r.spend)
    heatCampMap.set(r.campaign, mmap)
  }
  const heatMonths = [...heatMonthSet].sort()
  const monthTotals = new Map<string, number>()
  for (const m of heatMonths) {
    let t = 0
    for (const mmap of heatCampMap.values()) t += mmap.get(m) ?? 0
    monthTotals.set(m, t)
  }
  const heatRows = [...heatCampMap.entries()]
    .map(([campaign, mmap]) => {
      const total = [...mmap.values()].reduce((s, v) => s + v, 0)
      return {
        campaign,
        total: decReq(total),
        cells: heatMonths.map((m) => {
          const sp = mmap.get(m) ?? 0
          const mt = monthTotals.get(m) ?? 0
          return { month: m, spend: sp > 0 ? decReq(sp) : null, share_pct: mt > 0 && sp > 0 ? decReq((sp / mt) * 100) : null }
        }),
        _total: total,
      }
    })
    .sort((a, b) => b._total - a._total)
    .slice(0, 12)
    .map((r) => {
      const copy = { ...r } as Record<string, unknown>
      delete copy._total
      return copy
    })

  // Leaks & focus
  const leaks: Array<Record<string, unknown>> = []
  const wasteAds = snapshot.adsRows.filter((r) => r.total_orders === 0 && r.spend > 0 && r.clicks >= 25)
  const wasteSpend = wasteAds.reduce((s, r) => s + r.spend, 0)
  if (wasteSpend > 0) {
    leaks.push({
      id: 'ads_waste',
      severity: 'high',
      title: 'Gasto em anúncios sem venda',
      text: `${wasteAds.length} anúncio(s) acumularam 25+ cliques sem conversão atribuída.`,
      value: decReq(wasteSpend),
      unit: 'money',
      basis: 'observado',
      source: 'ml_ads',
      evidence: wasteAds.slice(0, 5).map((r) => ({ ad_id: r.ad_id, title: r.title, spend: decReq(r.spend), clicks: r.clicks })),
    })
  }
  const canceledTotal = snapshot.salesLines.filter((l) => l.status_norm === 'cancelada').reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const returnedTotal = snapshot.salesLines.filter((l) => l.status_norm === 'devolvida').reduce((s, l) => s + (l.line_amount ?? 0), 0)
  if (canceledTotal > 0) {
    leaks.push({
      id: 'cancellations',
      severity: 'medium',
      title: 'Vendas canceladas',
      text: 'Pedidos cancelados reduzem o faturamento líquido frente ao Bruto ML.',
      value: decReq(canceledTotal),
      unit: 'money',
      basis: 'observado',
      source: 'ml_sales',
      evidence: [],
    })
  }
  if (returnedTotal > 0) {
    leaks.push({
      id: 'returns',
      severity: 'medium',
      title: 'Vendas devolvidas',
      text: 'Devoluções registradas na planilha de vendas.',
      value: decReq(returnedTotal),
      unit: 'money',
      basis: 'observado',
      source: 'ml_sales',
      evidence: [],
    })
  }

  const focus: Array<{ id: string; title: string; text: string; source: string }> = []
  if (prodRows.length > 0 && to80 > 0) {
    focus.push({
      id: 'pareto_products',
      title: `${to80} produto(s) geram 80% da receita`,
      text: 'Proteja estoque, preço competitivo e verba de Ads nos anúncios líderes antes de escalar o restante.',
      source: snapshot.salesLines.length > 0 ? 'ml_sales' : 'ml_listing_performance',
    })
  }
  if (wasteSpend > 0) {
    focus.push({
      id: 'cut_waste',
      title: 'Cortar cliques sem venda',
      text: `Realocar até R$ ${wasteSpend.toFixed(2)} dos anúncios improdutivos para campanhas com ROAS acima do objetivo.`,
      source: 'ml_ads',
    })
  }

  const completeMonths = monthsOut.filter((m) => m.complete && m.gross !== null)
  const trendPoints = completeMonths.map((m) => ({ month: m.month, label: m.label, gross: m.gross }))
  let ups = 0
  let downs = 0
  let changeSum = 0
  let changeCnt = 0
  for (let i = 1; i < completeMonths.length; i++) {
    const prev = Number(completeMonths[i - 1].gross)
    const cur = Number(completeMonths[i].gross)
    if (cur > prev) ups++
    else if (cur < prev) downs++
    if (prev > 0) {
      changeSum += ((cur - prev) / prev) * 100
      changeCnt++
    }
  }
  const avgChg = changeCnt > 0 ? changeSum / changeCnt : null
  const closedMonths = new Set(closedWithAds.map((m) => m.month))
  const closedSum = summarize(snapshot.salesLines.filter((l) => recognized(l) && closedMonths.has(l.order_month)), snapshot.costs)
  const closedGap = closedSum.units > 0 ? costGap(closedSum) : 'Importe as vendas detalhadas desses meses.'
  const productSum = summarize(snapshot.salesLines.filter(recognized), snapshot.costs)
  const top10Rev = prodSorted.slice(0, 10).reduce((s, p) => s + p.rev, 0)

  return {
    status: 'ok',
    currency: 'BRL',
    calculated_at: calcAt,
    data_as_of: activeDataAsOf(snapshot),
    coverage: {
      from: allMonthKeys[0],
      to: allMonthKeys.at(-1)!,
      months: allMonthKeys.length,
      complete: completeMonths.length,
      partial: monthsOut.filter((m) => !m.complete).map((m) => m.month),
      sources: [...new Set(snapshot.activeBatches.map((b) => b.dataset_type))],
    },
    months: monthsOut,
    result:
      closedWithAds.length > 0
        ? {
            status: 'partial',
            basis: 'faturamento bruto menos gasto em Ads (antes de CMV, tarifa, frete e imposto)',
            months: closedWithAds.map((m) => m.month),
            months_without_ads: monthsOut.filter((m) => m.ads_spend === null).map((m) => m.month),
            gross: decReq(totalGrossRes),
            ads_spend: decReq(totalAdsSpend),
            media_margin: decReq(mediaMarginTot),
            media_margin_pct: totalGrossRes > 0 ? decReq((mediaMarginTot / totalGrossRes) * 100) : null,
            ads_share_pct: totalGrossRes > 0 ? decReq((totalAdsSpend / totalGrossRes) * 100) : null,
            ads_months: closedWithAds.length,
            contribution_after_ads: closedSum.contribution !== null ? decReq(closedSum.contribution - totalAdsSpend) : null,
            contribution_status: closedSum.contribution === null ? 'unavailable' : closedSum.status === 'estimated' ? 'estimated' : 'ok',
            unavailable_components: closedGap ? [{ id: 'cogs', label: 'Lucro depois dos Ads', short: 'Falta custo', why: closedGap, how_to_fix: 'O lucro aparece aqui assim que você informar.' }] : [],
            note: 'A sobra depois dos Ads não é lucro: não desconta tarifa, frete, imposto e produto.',
          }
        : null,
    where_money_is:
      bands.length > 0 || buyers.length > 0
        ? {
            status: 'ok',
            period: { from: bands[0]?.period_start ?? null, to: bands[0]?.period_end ?? null },
            bands: mapShare(bands, 'band'),
            buyer_types: mapShare(buyers, 'buyer'),
            note: 'Origem: relatório Evolução do negócio.',
          }
        : {
            status: 'unavailable',
            reason: 'Importe o relatório Evolução do negócio para ver faixas de preço e tipos de comprador.',
            bands: [],
            buyer_types: [],
          },
    products:
      prodRows.length > 0
        ? {
            status: 'partial_actual',
            basis: snapshot.salesLines.length > 0 ? 'ml_sales (vendas válidas)' : 'ml_listing_performance',
            rows: prodRows,
      totals: {
              products: prodSorted.length,
              revenue: decReq(totalProdRev),
              orders: String(totalProdOrders),
              shown: prodRows.length,
              top10_pct: totalProdRev > 0 ? decReq((top10Rev / totalProdRev) * 100) : null,
              products_to_80_pct: to80 > 0 ? to80 : null,
            },
            margin: {
              status: productSum.status,
              reason: costGap(productSum) ?? 'Custo e imposto informados para todas as vendas.',
              how_to_fix: 'A margem de cada produto está em Financeiro › Custos e impacto.',
            },
          }
        : null,
    campaign_heatmap:
      heatRows.length > 0
        ? {
            status: 'ok',
            basis: 'gasto mensal por campanha',
            shown: heatRows.length,
            campaigns_total: heatCampMap.size,
            months: heatMonths.map((m) => ({ month: m, label: monthLabel(m) })),
            rows: heatRows,
          }
        : { status: 'unavailable', reason: 'Importe o relatório de campanhas para exibir o mapa de calor.', months: [], rows: [] },
    leaks,
    focus,
    trend: {
      status: completeMonths.length >= 2 ? 'ok' : 'insufficient_history',
      months_complete: completeMonths.length,
      months_needed: 2,
      direction: avgChg === null ? 'estável' : avgChg > 2 ? 'alta' : avgChg < -2 ? 'baixa' : 'estável',
      avg_change_pct: dec(avgChg),
      months_up: ups,
      months_down: downs,
      points: trendPoints,
      seasonality: {
        status: completeMonths.length >= 13 ? 'ok' : 'insufficient_history',
        months_complete: completeMonths.length,
        months_needed: 13,
        reason: 'Sazonalidade ano contra ano exige ao menos 13 meses completos.',
        how_to_fix: 'Importe mais meses de vendas ou Evolução do negócio.',
      },
    },
    market_share: {
      status: 'unavailable',
      reason: 'O Mercado Livre não fornece o volume total da categoria nas planilhas exportadas.',
      what_would_be_needed: ['Faturamento total da categoria ou estudo externo de mercado'],
      do_not_confuse: 'Participação de impressões em Ads não equivale a participação de mercado.',
    },
  }
}

// --- 3. Indicator Review (GET /api/v1/analytics/indicator-review) ---

export function buildIndicatorReview(snapshot: StoreSnapshot, weeksLimit = 4): Record<string, unknown> {
  const weeks = Math.max(1, Math.min(26, Number(weeksLimit) || 4))
  const calcAt = nowIso()
  const dataAsOf = activeDataAsOf(snapshot)
  const campRows = pickCampaignSpendRows(snapshot)
  const margins = adsMargins(snapshot)
  const acosMaxRef = acosLimit(snapshot, margins, null, null).pct

  const weekMap = new Map<string, { start: string; end: string; spend: number; rev: number; clicks: number; imp: number; orders: number }>()
  for (const r of campRows) {
    // Mês ou total não é dividido por semana.
    if (addDays(r.week_from, 6) < r.week_to) continue
    const ws = weekStartMonday(r.week_from)
    const cur = weekMap.get(ws) ?? { start: ws, end: addDays(ws, 6), spend: 0, rev: 0, clicks: 0, imp: 0, orders: 0 }
    cur.spend += r.spend
    cur.rev += r.revenue
    cur.clicks += r.clicks
    cur.imp += r.impressions
    cur.orders += r.orders
    weekMap.set(ws, cur)
  }
  const sortedWeeks = [...weekMap.values()].sort((a, b) => a.start.localeCompare(b.start)).slice(-weeks)

  const weeklyHistory = sortedWeeks.map((w, idx) => {
    const prev = idx > 0 ? sortedWeeks[idx - 1] : null
    const acos = w.rev > 0 ? (w.spend / w.rev) * 100 : null
    const prevAcos = prev && prev.rev > 0 ? (prev.spend / prev.rev) * 100 : null
    const roas = w.spend > 0 ? w.rev / w.spend : null
    const prevRoas = prev && prev.spend > 0 ? prev.rev / prev.spend : null
    const cvr = w.clicks > 0 ? (w.orders / w.clicks) * 100 : null
    const prevCvr = prev && prev.clicks > 0 ? (prev.orders / prev.clicks) * 100 : null
    return {
      key: w.start,
      label: shortDate(w.start),
      period_start: w.start,
      period_end: w.end,
      note: 'Semana agregada do relatório de campanhas.',
      values: {
        spend: { label: 'Gasto Ads', unit: 'currency' as const, direction: 'cost' as const, value: decReq(w.spend), change: prev ? pctChangeDec(w.spend, prev.spend) : null, change_unit: 'percent' as const, status: 'ok' },
        attributed_revenue: { label: 'Receita atribuída', unit: 'currency' as const, direction: 'growth' as const, value: decReq(w.rev), change: prev ? pctChangeDec(w.rev, prev.rev) : null, change_unit: 'percent' as const, status: 'ok' },
        acos_percent: { label: 'ACOS', unit: 'percent' as const, direction: 'cost' as const, value: dec(acos), change: ppChangeDec(acos, prevAcos), change_unit: 'points' as const, status: acos !== null ? 'ok' : 'unavailable' },
        roas: { label: 'ROAS', unit: 'multiple' as const, direction: 'growth' as const, value: dec(roas), change: prevRoas !== null && roas !== null ? pctChangeDec(roas, prevRoas) : null, change_unit: 'percent' as const, status: roas !== null ? 'ok' : 'unavailable' },
        cvr_percent: { label: 'CVR', unit: 'percent' as const, direction: 'growth' as const, value: dec(cvr), change: ppChangeDec(cvr, prevCvr), change_unit: 'points' as const, status: cvr !== null ? 'ok' : 'unavailable' },
      },
    }
  })

  const totalSpend = campRows.reduce((s, r) => s + r.spend, 0)
  const totalRev = campRows.reduce((s, r) => s + r.revenue, 0)
  const totalOrders = campRows.reduce((s, r) => s + r.orders, 0)
  const totalAcos = totalRev > 0 ? (totalSpend / totalRev) * 100 : null
  const totalRoas = totalSpend > 0 ? totalRev / totalSpend : null
  // Orgânico: vendas válidas sem a marca de publicidade, nos dias medidos pelos Ads (ou em todos, sem relatório de Ads).
  const adsDays = accountAds(snapshot).days
  const netSalesRev = snapshot.salesLines.filter((l) => adsDays.has(l.order_date) && !isCanceledOrReturned(l.status_norm)).reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const adsOrigin = splitByOrigin(adsDays.size > 0 ? snapshot.salesLines.filter((l) => adsDays.has(l.order_date)) : snapshot.salesLines)
  const organicRev = adsOrigin.known ? adsOrigin.organic : null
  const adsDaySum = summarize(snapshot.salesLines.filter((l) => adsDays.has(l.order_date) && recognized(l)), snapshot.costs)
  const gap = adsDaySum.units > 0 ? costGap(adsDaySum) : 'Importe as vendas dos dias com Ads.'
  const adsContribution = margins.account.breakEven !== null ? (totalRev * margins.account.breakEven) / 100 - totalSpend : null
  const firstDay = [...adsDays].sort()[0]
  const lastDay = [...adsDays].sort().at(-1)
  const fixedCost = firstDay && lastDay ? fixedCosts(firstDay, lastDay, snapshot.costs).amount : null
  const operational = adsDaySum.contribution !== null && fixedCost !== null ? adsDaySum.contribution - totalSpend - fixedCost : null

  // Group campaigns
  const cMap = new Map<string, { spend: number; rev: number; orders: number; ads: AdsRow[] }>()
  for (const r of snapshot.adsRows) {
    const cur = cMap.get(r.campaign) ?? { spend: 0, rev: 0, orders: 0, ads: [] }
    cur.spend += r.spend
    cur.rev += r.attributed_revenue
    cur.orders += r.total_orders
    cur.ads.push(r)
    cMap.set(r.campaign, cur)
  }

  const campaignList = [...cMap.entries()]
    .map(([name, c]) => {
      const cAcos = c.rev > 0 ? (c.spend / c.rev) * 100 : null
      const cRoas = c.spend > 0 ? c.rev / c.spend : null
      const ownMargin = margins.campaigns.get(name)?.breakEven
      const adsSorted = [...c.ads].sort((a, b) => b.attributed_revenue - a.attributed_revenue)
      const topRevShare = c.rev > 0 && adsSorted[0] ? (adsSorted[0].attributed_revenue / c.rev) * 100 : null
      const hhi = c.rev > 0 ? adsSorted.reduce((s, a) => s + Math.pow((a.attributed_revenue / c.rev) * 100, 2), 0) : null
      return {
        campaign_id: name,
        campaign_name: name,
        ad_count: adsSorted.length,
        totals: {
          spend: decReq(c.spend),
          attributed_revenue: decReq(c.rev),
          attributed_orders: String(c.orders),
          acos_percent: dec(cAcos),
          roas: dec(cRoas),
          contribution_after_ads: ownMargin != null ? decReq((c.rev * ownMargin) / 100 - c.spend) : null,
          coverage_status: ownMargin != null ? 'estimated' : 'partial',
          unavailable_components: ownMargin != null ? [] : ['cogs'],
        },
        ads: adsSorted.slice(0, 15).map((ad) => ({
          ad_id: ad.ad_id,
          listing_title: ad.title,
          spend: decReq(ad.spend),
          attributed_revenue: decReq(ad.attributed_revenue),
          attributed_orders: String(ad.total_orders),
          acos_percent: ad.attributed_revenue > 0 ? decReq((ad.spend / ad.attributed_revenue) * 100) : null,
          roas: ad.spend > 0 ? decReq(ad.attributed_revenue / ad.spend) : null,
          cvr_percent: ad.clicks > 0 ? decReq((ad.total_orders / ad.clicks) * 100) : null,
          contribution_after_ads: ((m) => (m ? decReq((ad.attributed_revenue * m.breakEven) / 100 - ad.spend) : null))(margins.listings.get(digits(ad.ad_id))),
          spend_share_percent: c.spend > 0 ? decReq((ad.spend / c.spend) * 100) : null,
          revenue_share_percent: c.rev > 0 ? decReq((ad.attributed_revenue / c.rev) * 100) : null,
          contribution_share_percent: null,
        })),
        weekly: [],
        concentration: {
          top_ad_revenue_share_percent: dec(topRevShare),
          hhi: dec(hhi, 0),
          status: hhi !== null ? 'ok' : 'unavailable',
        },
        _spend: c.spend,
      }
    })
    .sort((a, b) => b._spend - a._spend)
    .slice(0, 15)
    .map((c) => {
      const copy = { ...c } as Record<string, unknown>
      delete copy._spend
      return copy
    })

  const adDetails = [...snapshot.adsRows]
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 30)
    .map((ad) => {
      const decn = decisionForAd(ad.spend, ad.attributed_revenue, ad.clicks, ad.total_orders, acosMaxRef)
      const adAcos = ad.attributed_revenue > 0 ? (ad.spend / ad.attributed_revenue) * 100 : null
      return {
        ad_id: ad.ad_id,
        listing_title: ad.title,
        campaign_id: ad.campaign,
        campaign_name: ad.campaign,
        ad_group_id: null,
        ad_group_name: null,
        metrics: {
          spend: decReq(ad.spend),
          attributed_revenue: decReq(ad.attributed_revenue),
          clicks: ad.clicks,
          impressions: ad.impressions,
          orders: ad.total_orders,
          acos_percent: dec(adAcos),
          roas: ad.spend > 0 ? decReq(ad.attributed_revenue / ad.spend) : null,
        },
        status: decn.action,
        has_listing_match: false,
        decision: decn,
        goals: [
          {
            metric_id: 'acos',
            label: 'ACOS',
            unit: 'percent' as const,
            actual: dec(adAcos),
            target: decReq(acosMaxRef),
            source: cpcConfigState.accountAcosMaxPct !== null ? 'informado na conta' : 'referência',
            verdict: adAcos === null ? 'unavailable' : adAcos <= acosMaxRef ? 'within' : 'above',
            status: adAcos !== null ? 'ok' : 'unavailable',
          },
        ],
      }
    })

  const bestAds = [...snapshot.adsRows]
    .filter((a) => a.attributed_revenue > 0 && a.spend > 0)
    .sort((a, b) => b.attributed_revenue - a.attributed_revenue)
    .slice(0, 5)
    .map((a) => ({
      ad_id: a.ad_id,
      listing_title: a.title,
      contribution_after_ads: null,
      acos_percent: decReq((a.spend / a.attributed_revenue) * 100),
      cvr_percent: a.clicks > 0 ? decReq((a.total_orders / a.clicks) * 100) : null,
      decision: 'Escalar/manter',
    }))
  const noReturnAds = [...snapshot.adsRows]
    .filter((a) => a.total_orders === 0 && a.spend > 0 && a.clicks >= 25)
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 10)
    .map((a) => ({
      ad_id: a.ad_id,
      listing_title: a.title,
      campaign_id: a.campaign,
      status: 'sem_venda',
    }))

  return {
    status: weeklyHistory.length > 0 || snapshot.adsRows.length > 0 ? 'ok' : 'empty',
    workspace_id: 'ws_principal',
    profile_id: 'loja-principal',
    currency_code: 'BRL',
    data_as_of: dataAsOf,
    calculated_at: calcAt,
    period: {
      from: sortedWeeks[0]?.start ?? snapshot.dataRange.ads[0]?.from ?? null,
      to: sortedWeeks.at(-1)?.end ?? snapshot.dataRange.ads.at(-1)?.to ?? null,
    },
    weeks,
    weekly_history: weeklyHistory,
    goals: [
      {
        metric_id: 'acos',
        label: 'ACOS máximo da conta',
        actual: dec(totalAcos),
        target: decReq(acosMaxRef),
        source: cpcConfigState.accountAcosMaxPct !== null ? 'informado na conta' : 'referência padrão',
        verdict: totalAcos === null ? 'unavailable' : totalAcos <= acosMaxRef ? 'within' : 'above',
        status: totalAcos !== null ? 'ok' : 'unavailable',
      },
      {
        metric_id: 'roas',
        label: 'ROAS médio',
        actual: dec(totalRoas),
        target: acosMaxRef > 0 ? decReq(100 / acosMaxRef) : null,
        source: 'derivado do ACOS máximo',
        verdict: totalRoas === null ? 'unavailable' : acosMaxRef > 0 && totalRoas >= 100 / acosMaxRef ? 'within' : 'below',
        status: totalRoas !== null ? 'ok' : 'unavailable',
      },
    ],
    campaign_goals: [],
    ad_details: adDetails,
    campaign_analysis: {
      status: campaignList.length > 0 ? 'ok' : 'unavailable',
      campaigns: campaignList,
      insights:
        noReturnAds.length > 0
          ? [
              {
                id: 'waste',
                type: 'alert',
                scope: 'account',
                entity_id: null,
                title: `${noReturnAds.length} anúncio(s) com 25+ cliques sem venda`,
                evidence: 'Base: Product Ads por anúncio.',
                suggestion: 'Revise título, foto e preço ou pause os itens improdutivos.',
                confidence: 'alta',
                status: 'active',
              },
            ]
          : [],
      note: gap ? `Análise das planilhas enviadas. ${gap}` : 'Análise das planilhas enviadas, com os custos informados.',
    },
    financial_distribution: {
      status: totalSpend > 0 ? 'partial' : 'unavailable',
      revenue_base: netSalesRev > 0 ? decReq(netSalesRev) : null,
      cost_total: totalSpend > 0 ? decReq(totalSpend) : null,
      components: [
        {
          id: 'ads_spend',
          label: 'Investimento em Ads',
          value: totalSpend > 0 ? decReq(totalSpend) : null,
          share_of_revenue_percent: netSalesRev > 0 && totalSpend > 0 ? decReq((totalSpend / netSalesRev) * 100) : null,
          status: totalSpend > 0 ? 'ok' : 'unavailable',
        },
      ],
      by_campaign: campaignList.slice(0, 10).map((c) => {
        const totals = c.totals as { spend: string; attributed_revenue: string }
        const sp = Number(totals.spend)
        const rv = Number(totals.attributed_revenue)
        return {
          campaign_id: String(c.campaign_id),
          label: String(c.campaign_name),
          spend: totals.spend,
          attributed_revenue: totals.attributed_revenue,
          share_of_ads_spend_percent: totalSpend > 0 ? decReq((sp / totalSpend) * 100) : null,
          share_of_ads_revenue_percent: totalRev > 0 ? decReq((rv / totalRev) * 100) : null,
        }
      }),
      unavailable_components: gap ? ['cogs', 'taxes'] : [],
      note: 'Exibe apenas componentes presentes nas planilhas importadas.',
    },
    references: [
      {
        metric_id: 'orders_attributed',
        label: 'Pedidos atribuídos',
        value: String(totalOrders),
        source: 'ml_ads',
        status: 'ok',
        note: 'Soma das vendas diretas e indiretas no período.',
      },
    ],
    store_view: {
      ads: {
        attributed_revenue: dec(totalRev > 0 ? totalRev : null),
        spend: dec(totalSpend > 0 ? totalSpend : null),
        contribution: dec(adsContribution),
        contribution_margin_percent: adsContribution !== null && totalRev > 0 ? decReq((adsContribution / totalRev) * 100) : null,
        status: totalSpend > 0 ? (adsContribution !== null ? 'estimated' : 'partial') : 'unavailable',
        note: adsContribution !== null
          ? `Receita atribuída × margem dos anúncios, menos o gasto. Custo em ${(margins.account.coveragePct ?? 0).toFixed(0)}% da receita atribuída.`
          : `Exige imposto e custo dos anúncios que somam ${MIN_ADS_COVERAGE}% da receita atribuída.`,
      },
      store: {
        revenue: netSalesRev > 0 ? decReq(netSalesRev) : null,
        contribution_margin_before_ads_percent: adsDaySum.contribution !== null && adsDaySum.revenue > 0 ? decReq((adsDaySum.contribution / adsDaySum.revenue) * 100) : null,
        fixed_cost: dec(fixedCost),
        operational_result: dec(operational),
        operational_margin_percent: operational !== null && adsDaySum.revenue > 0 ? decReq((operational / adsDaySum.revenue) * 100) : null,
        status: netSalesRev > 0 ? 'partial' : 'unavailable',
        note: gap ?? (fixedCost === null ? 'Cadastre os custos gerais do mês para ver o resultado operacional.' : 'Depois dos Ads e dos custos gerais dos mesmos dias.'),
      },
      organic_revenue: dec(organicRev),
      organic_share_percent: dec(adsOrigin.organicPct),
      account_revenue_source: netSalesRev > 0 ? 'ml_sales' : null,
    },
    ad_highlights: {
      best: bestAds,
      no_direct_return: noReturnAds,
      note: 'Destaques calculados a partir do desempenho observado de Product Ads.',
    },
    warnings: gap ? [`Lucro indisponível nesta leitura. ${gap}`] : [],
  }
}

// --- 4. Quick Analysis 80/20 & Analysis Workbench Templates ---

export function buildQuickOptions() {
  return {
    dimensions: [
      { id: 'sku', label: 'SKU' },
      { id: 'campaign', label: 'Campanha' },
      { id: 'ad', label: 'Anúncio' },
      { id: 'account', label: 'Visão Geral' },
    ],
    metrics: [
      { metric_id: 'net_sales', label: 'Faturamento líquido', unit: 'currency', kind: 'additive' as const },
      { metric_id: 'gross_sales_ml', label: 'Vendas brutas ML', unit: 'currency', kind: 'additive' as const },
      { metric_id: 'ads_spend', label: 'Investimento em Ads', unit: 'currency', kind: 'additive' as const },
      { metric_id: 'attributed_ads_revenue', label: 'Receita atribuída (Ads)', unit: 'currency', kind: 'additive' as const },
      { metric_id: 'clicks', label: 'Cliques (Ads)', unit: 'count', kind: 'additive' as const },
      { metric_id: 'orders', label: 'Pedidos', unit: 'count', kind: 'additive' as const },
      { metric_id: 'acos', label: 'ACOS (%)', unit: 'percent', kind: 'ratio' as const },
      { metric_id: 'roas', label: 'ROAS (x)', unit: 'multiple', kind: 'ratio' as const },
    ],
  }
}

export function runQuickAnalysis(snapshot: StoreSnapshot, body: Record<string, unknown>): Record<string, unknown> {
  const options = buildQuickOptions()
  const dimension = String(body.dimension || 'sku')
  const metricId = String(body.metric_id || 'net_sales')
  const metricDef = options.metrics.find((m) => m.metric_id === metricId) ?? options.metrics[0]
  const topN = Math.max(1, Math.min(50, Number(body.top_n) || 10))
  const dateFrom = typeof body.date_from === 'string' && body.date_from ? body.date_from : null
  const dateTo = typeof body.date_to === 'string' && body.date_to ? body.date_to : null
  const calcAt = nowIso()

  const sales = snapshot.salesLines.filter((l) => {
    if (dateFrom && l.order_date < dateFrom) return false
    if (dateTo && l.order_date > dateTo) return false
    return true
  })
  const ads = snapshot.adsRows.filter((r) => {
    return periodFits(dateFrom, dateTo, r.period_start, r.period_end)
  })

  type Acc = { entity_id: string; label: string; net_sales: number; gross_sales: number; orders: Set<string>; spend: number; rev: number; clicks: number; adsOrders: number }
  const map = new Map<string, Acc>()
  const ensure = (id: string, label: string): Acc => {
    let a = map.get(id)
    if (!a) {
      a = { entity_id: id, label, net_sales: 0, gross_sales: 0, orders: new Set(), spend: 0, rev: 0, clicks: 0, adsOrders: 0 }
      map.set(id, a)
    }
    return a
  }

  const usesAdsOnly = ['ads_spend', 'attributed_ads_revenue', 'clicks', 'acos', 'roas'].includes(metricDef.metric_id)
  if (!usesAdsOnly || dimension === 'account') {
    for (const l of sales) {
      const id =
        dimension === 'account'
          ? 'conta'
          : dimension === 'campaign'
            ? 'vendas_loja'
            : dimension === 'ad'
              ? (l.listing_id ?? l.sku ?? 'sem-id')
              : (l.sku ?? l.listing_id ?? 'sem-sku')
      const label = dimension === 'account' ? 'Loja inteira' : (l.title ?? id)
      const acc = ensure(id, label)
      acc.gross_sales += l.line_amount ?? 0
      if (!isCanceledOrReturned(l.status_norm)) {
        acc.net_sales += l.line_amount ?? 0
        acc.orders.add(l.order_number)
      }
    }
  }

  for (const r of ads) {
    const id =
      dimension === 'account'
        ? 'conta'
        : dimension === 'campaign'
          ? r.campaign
          : r.ad_id
    const label = dimension === 'account' ? 'Loja inteira' : dimension === 'campaign' ? r.campaign : (r.title ?? r.ad_id)
    const acc = ensure(id, label)
    acc.spend += r.spend
    acc.rev += r.attributed_revenue
    acc.clicks += r.clicks
    acc.adsOrders += r.total_orders
  }

  const valueOf = (a: Acc): number | null => {
    switch (metricDef.metric_id) {
      case 'net_sales': return a.net_sales
      case 'gross_sales_ml': return a.gross_sales
      case 'ads_spend': return a.spend
      case 'attributed_ads_revenue': return a.rev
      case 'clicks': return a.clicks
      case 'orders': return a.orders.size || a.adsOrders
      case 'acos': return a.rev > 0 ? (a.spend / a.rev) * 100 : null
      case 'roas': return a.spend > 0 ? a.rev / a.spend : null
      default: return a.net_sales
    }
  }

  const allEntries = [...map.values()]
    .map((a) => ({ acc: a, val: valueOf(a) }))
    .filter((x): x is { acc: Acc; val: number } => x.val !== null && Number.isFinite(x.val) && (metricDef.kind === 'ratio' ? x.acc.spend > 0 : x.val >= 0))
    .sort((a, b) => b.val - a.val)

  const positiveEntries = allEntries.filter((x) => x.val > 0)
  const totalVal =
    metricDef.kind === 'additive'
      ? allEntries.reduce((s, x) => s + x.val, 0)
      : metricDef.metric_id === 'acos'
        ? (allEntries.reduce((s, x) => s + x.acc.rev, 0) > 0 ? (allEntries.reduce((s, x) => s + x.acc.spend, 0) / allEntries.reduce((s, x) => s + x.acc.rev, 0)) * 100 : null)
        : (allEntries.reduce((s, x) => s + x.acc.spend, 0) > 0 ? allEntries.reduce((s, x) => s + x.acc.rev, 0) / allEntries.reduce((s, x) => s + x.acc.spend, 0) : null)
  const positiveTotal = metricDef.kind === 'additive' ? positiveEntries.reduce((s, x) => s + x.val, 0) : totalVal

  let cum = 0
  let entitiesFor80: number | null = null
  if (metricDef.kind === 'additive' && positiveTotal && positiveTotal > 0) {
    for (let i = 0; i < positiveEntries.length; i++) {
      cum += positiveEntries[i].val
      if (entitiesFor80 === null && cum / positiveTotal >= 0.8) {
        entitiesFor80 = i + 1
      }
    }
  }

  const shown = allEntries.slice(0, topN)
  const other = allEntries.slice(topN)
  const shownSum = shown.reduce((s, x) => s + x.val, 0)
  const otherSum = other.reduce((s, x) => s + x.val, 0)
  const topNShare = metricDef.kind === 'additive' && positiveTotal && positiveTotal > 0 ? (shownSum / positiveTotal) * 100 : null

  const rows = shown.map((x, idx) => ({
    rank: idx + 1,
    entity_id: x.acc.entity_id,
    label: x.acc.label,
    value: decReq(x.val, metricDef.unit === 'count' ? 0 : 2),
    share_percent: metricDef.kind === 'additive' && positiveTotal && positiveTotal > 0 ? decReq((x.val / positiveTotal) * 100, 2) : null,
  }))

  const sortedVals = allEntries.map((x) => x.val).sort((a, b) => a - b)
  const dataAsOf = activeDataAsOf(snapshot)
  const fp = safeFingerprint({ dimension, metricId, dateFrom, dateTo, topN, count: allEntries.length })
  const status: 'ok' | 'partial' | 'unavailable' = allEntries.length > 0 ? 'ok' : 'unavailable'

  return {
    analysis_id: `quick-${fp.slice(0, 12)}`,
    analysis_type: 'descriptive',
    template_id: 'quick_pareto',
    label_pt: `Ranking ${metricDef.label} por ${dimension}`,
    query_fingerprint: fp,
    metric_catalog_version: '2.0',
    analysis_catalog_version: '2.0',
    workspace_ids: ['ws_principal'],
    profile_ids: ['loja-principal'],
    source_ids: [...new Set(snapshot.activeBatches.map((b) => b.dataset_type))],
    period: { from: dateFrom ?? snapshot.dataRange.vendas?.from ?? null, to: dateTo ?? snapshot.dataRange.vendas?.to ?? null },
    timezone: 'America/Sao_Paulo',
    currency_code: 'BRL',
    grain: dimension,
    filters_applied: { top_n: topN, date_from: dateFrom, date_to: dateTo },
    data_as_of: dataAsOf,
    calculated_at: calcAt,
    status,
    coverage: { records_analyzed: allEntries.length, records_available: allEntries.length, is_complete: allEntries.length > 0 },
    quality: { status },
    lineage: { sources: [...new Set(snapshot.activeBatches.map((b) => b.dataset_type))] },
    methodology: { mode: 'ratio_of_sums_and_pareto_80_20' },
    metrics: [
      {
        metric_id: metricDef.metric_id,
        value: dec(totalVal, metricDef.unit === 'count' ? 0 : 2),
        unit: metricDef.unit,
        status,
        formula_version: '2.0',
        grain: dimension,
        data_as_of: dataAsOf,
        calculated_at: calcAt,
        warnings: [],
      },
    ],
    rows,
    profile: {
      entity_grain: dimension,
      entity_count: allEntries.length,
      metrics: sortedVals.length
        ? [
            {
              metric_id: metricDef.metric_id,
              unit: metricDef.unit,
              status: 'ok',
              count: sortedVals.length,
              missing: 0,
              min: dec(sortedVals[0]),
              median: dec(quantile(sortedVals, 0.5)),
              p90: dec(quantile(sortedVals, 0.9)),
              max: dec(sortedVals.at(-1)),
            },
          ]
        : [],
    },
    visuals: [],
    result: {
      interpretation:
        allEntries.length === 0
          ? 'Sem registros publicados para a dimensão e métrica selecionadas.'
          : entitiesFor80 !== null
            ? `${entitiesFor80} item(ns) concentram 80% de ${metricDef.label}.`
            : `${allEntries.length} item(ns) ranqueados por ${metricDef.label}.`,
    },
    summary: {
      dimension,
      metric_id: metricDef.metric_id,
      metric_label: metricDef.label,
      metric_kind: metricDef.kind,
      unit: metricDef.unit,
      entity_count: allEntries.length,
      rows_shown: shown.length,
      total: dec(totalVal, metricDef.unit === 'count' ? 0 : 2),
      positive_total: dec(positiveTotal, metricDef.unit === 'count' ? 0 : 2),
      top_n_share_percent: dec(topNShare),
      entities_for_80_percent: entitiesFor80,
      concentration_share_percent: dec(topNShare),
      other_count: other.length,
      other_value: metricDef.kind === 'additive' ? decReq(otherSum, metricDef.unit === 'count' ? 0 : 2) : null,
    },
    comparison: {
      status: 'unavailable',
      reason: 'Informe um recorte com período anterior disponível para comparação direta.',
      period: { from: null, to: null },
      value: null,
      delta: null,
      delta_percent: null,
    },
    year_to_date: {
      status: allEntries.length > 0 && metricDef.kind === 'additive' ? 'ok' : 'unavailable',
      reason: metricDef.kind === 'ratio' ? 'Razões não são somadas no acumulado anual.' : null,
      year: dataAsOf ? Number(dataAsOf.slice(0, 4)) : null,
      period: { from: snapshot.dataRange.vendas?.from ?? null, to: dataAsOf },
      value: metricDef.kind === 'additive' ? dec(totalVal, metricDef.unit === 'count' ? 0 : 2) : null,
      periods_covered: allEntries.length > 0 ? 1 : 0,
    },
    visual: shown.length > 0
      ? {
          visual_id: `quick-${metricDef.metric_id}`,
          kind: 'pareto',
          title: `Top ${shown.length} — ${metricDef.label}`,
          headline: entitiesFor80 !== null ? `${entitiesFor80} representam 80%` : `${shown.length} maiores`,
          reading: 'Barras em ordem decrescente com participação percentual.',
          action: 'Concentre revisão de preço, estoque e verba nos líderes.',
          guide: {
            when_to_use: 'Identificar rapidamente concentração 80/20.',
            example: 'Descobrir quais campanhas ou SKUs sustentam o faturamento.',
            avoid: 'Não misturar moedas ou períodos incompatíveis.',
          },
          status: 'ok',
          reason: null,
          unit: metricDef.unit,
          x_field: 'label',
          series: [{ key: 'value', label: metricDef.label }],
          // Acumulado sobre os valores sem arredondar; razões (ACOS, ROAS) não se acumulam.
          data: rows.map((r, i) => ({
            label: r.label, value: Number(r.value), share_percent: r.share_percent ? Number(r.share_percent) : null,
            cumulative_percent: topNShare === null ? null : dec((shown.slice(0, i + 1).reduce((t, x) => t + x.val, 0) / positiveTotal!) * 100),
          })),
          summary: { total: dec(totalVal) },
        }
      : null,
    warnings: [],
  }
}

export function buildAnalysisTemplates() {
  return {
    items: [
      { template_id: 'seller_economics_overview', analysis_type: 'descriptive', label_pt: 'Resumo econômico da conta (Bruto ML, Cancelamentos e Líquido)' },
      { template_id: 'ads_efficiency_summary', analysis_type: 'descriptive', label_pt: 'Eficiência de mídia (ACOS, ROAS e desperdício)' },
      { template_id: 'sku_margin_turnover_exploration', analysis_type: 'exploratory', label_pt: 'Concentração 80/20 por SKU e anúncio' },
      { template_id: 'profit_change_diagnosis', analysis_type: 'diagnostic', label_pt: 'Diagnóstico de campanhas e cliques sem venda' },
      { template_id: 'sku_demand_forecast', analysis_type: 'predictive', label_pt: 'Projeção de ritmo mensal (run-rate)' },
    ],
    routine_questions: [
      { question_id: 'top_skus', label: 'Quais SKUs sustentam 80% das vendas?', hint: 'Ranking de faturamento líquido por SKU.', template_id: 'sku_margin_turnover_exploration', grain: 'sku' as const },
      { question_id: 'ads_waste', label: 'Onde o Ads está gastando sem vender?', hint: 'Anúncios com cliques e zero pedido atribuído.', template_id: 'profit_change_diagnosis', grain: 'campaign' as const },
      { question_id: 'econ', label: 'Qual o Bruto ML vs Líquido?', hint: 'Separa canceladas e devolvidas.', template_id: 'seller_economics_overview', grain: 'account' as const },
      { question_id: 'forecast', label: 'Qual a projeção para o mês?', hint: 'Run-rate simples com os dias cobertos.', template_id: 'sku_demand_forecast', grain: 'account' as const },
    ],
  }
}

export function runAnalysisTemplate(snapshot: StoreSnapshot, body: Record<string, unknown>): Record<string, unknown> {
  const templates = buildAnalysisTemplates().items
  const templateId = String(body.template_id || 'seller_economics_overview')
  const tpl = templates.find((t) => t.template_id === templateId) ?? templates[0]
  const grain = String(body.grain || 'sku')
  const calcAt = nowIso()
  const dataAsOf = activeDataAsOf(snapshot)

  const sales = snapshot.salesLines
  const active = sales.filter((l) => !isCanceledOrReturned(l.status_norm))
  const cancelled = sales.filter((l) => l.status_norm === 'cancelada')
  const returned = sales.filter((l) => l.status_norm === 'devolvida')
  const grossMl = sales.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const netSales = active.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const spend = snapshot.adsRows.reduce((s, r) => s + r.spend, 0)
  const adsRev = snapshot.adsRows.reduce((s, r) => s + r.attributed_revenue, 0)
  const acos = adsRev > 0 ? (spend / adsRev) * 100 : null

  const quick = runQuickAnalysis(snapshot, {
    dimension: grain === 'campaign' ? 'campaign' : grain === 'ad' ? 'ad' : grain === 'account' ? 'account' : 'sku',
    metric_id: templateId.includes('ads') || templateId.includes('diagnosis') ? 'ads_spend' : 'net_sales',
    top_n: 15,
  })

  const cancelledValue = cancelled.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const returnedValue = returned.reduce((s, l) => s + (l.line_amount ?? 0), 0)

  // Visuais por função dos dados (famílias do catálogo data-viz): parte-todo só entra
  // quando as partes são exclusivas e não negativas; fluxo só com cliques observados.
  const visuals: Array<Record<string, unknown>> = quick.visual ? [quick.visual as Record<string, unknown>] : []
  const partValues: Array<{ label: string; value: number }> = [
    { label: 'Válidas', value: netSales },
    { label: 'Canceladas', value: cancelledValue },
    { label: 'Devolvidas', value: returnedValue },
  ]
  const partSum = partValues.reduce((s, p) => s + p.value, 0)
  if (sales.length > 0 && grossMl > 0 && partValues.every((p) => p.value >= 0) && partSum > 0) {
    visuals.push({
      visual_id: `template-${tpl.template_id}-part-to-whole`,
      kind: 'part_to_whole',
      title: 'Composição do bruto (ML)',
      headline: 'Válidas, canceladas e devolvidas somam o bruto do recorte',
      reading: 'Cada parte é exclusiva: o total é o bruto ML do mesmo recorte. Percentuais são a parte sobre esse total.',
      action: 'Revise canceladas/devolvidas quando a fatia crescer; não trate o bruto como receita líquida.',
      guide: {
        when_to_use: 'Mostrar de que partes exclusivas um total é composto.',
        example: 'Bruto ML separado em vendas válidas, canceladas e devolvidas.',
        avoid: 'Não usar para categorias sobrepostas nem para somar moedas ou períodos diferentes.',
      },
      status: 'ok',
      reason: null,
      unit: 'currency',
      x_field: 'label',
      series: [{ key: 'value', label: 'Valor (BRL)' }],
      data: partValues.map((p) => ({
        label: p.label,
        value: decReq(p.value),
        share_percent: decReq((p.value / partSum) * 100),
      })),
      summary: { total: decReq(partSum) },
    })
  }
  const flowImpressions = snapshot.adsRows.reduce((s, r) => s + (r.impressions ?? 0), 0)
  const flowClicks = snapshot.adsRows.reduce((s, r) => s + (r.clicks ?? 0), 0)
  const flowOrders = snapshot.adsRows.reduce((s, r) => s + (r.total_orders ?? 0), 0)
  if (snapshot.adsRows.length > 0 && flowClicks > 0) {
    const rate = (part: number, whole: number) => (whole > 0 ? dec((part / whole) * 100) : null)
    const stages = [
      ...(flowImpressions > 0 ? [{ label: 'Impressões', value: flowImpressions, rate_percent: null }] : []),
      { label: 'Cliques', value: flowClicks, rate_percent: rate(flowClicks, flowImpressions) },
      { label: 'Pedidos atribuídos', value: flowOrders, rate_percent: rate(flowOrders, flowClicks) },
    ]
    visuals.push({
      visual_id: `template-${tpl.template_id}-flow`,
      kind: 'funnel',
      title: 'Etapas da publicidade',
      headline: 'Impressões viram cliques; cliques viram pedidos atribuídos',
      reading: 'As barras estão na mesma escala; a porcentagem é quanto da etapa anterior chegou até ali.',
      action: 'Compare a perda entre etapas antes de aumentar verba: o gargalo pode ser clique ou conversão.',
      guide: {
        when_to_use: 'Mostrar etapas em que cada uma é parte da anterior.',
        example: 'Funil de Ads das impressões aos pedidos atribuídos.',
        avoid: 'Não ler atribuição como causalidade nem somar fluxos de janelas/monedas diferentes.',
      },
      status: 'ok',
      reason: null,
      unit: 'count',
      x_field: 'label',
      series: [{ key: 'value', label: 'Contagem' }],
      data: stages,
      summary: { impressions: flowImpressions, clicks: flowClicks, attributed_orders: flowOrders },
    })
  }

  // Bullet (atual × meta) e radar (perfil) por campanha, só quando Ads e meta observada existem.
  const campaignAgg = new Map<
    string,
    { campaign: string; spend: number; revenue: number; clicks: number; orders: number }
  >()
  for (const r of snapshot.adsRows) {
    const agg = campaignAgg.get(r.campaign) ?? { campaign: r.campaign, spend: 0, revenue: 0, clicks: 0, orders: 0 }
    agg.spend += r.spend ?? 0
    agg.revenue += r.attributed_revenue ?? 0
    agg.clicks += r.clicks ?? 0
    agg.orders += r.total_orders ?? 0
    campaignAgg.set(r.campaign, agg)
  }
  const campaignsBySpend = [...campaignAgg.values()].sort((a, b) => b.spend - a.spend)
  if (campaignsBySpend.length > 0) {
    const metaMap = getCampaignMetaMap(snapshot)
    const bulletRows = campaignsBySpend
      .map((c) => {
        const acosAtual = c.revenue > 0 ? (c.spend / c.revenue) * 100 : null
        const roasTarget = metaMap.get(c.campaign)?.roas_target ?? null
        const meta =
          cpcConfigState.campaignAcosMaxPct.get(c.campaign) ??
          cpcConfigState.accountAcosMaxPct ??
          (roasTarget && roasTarget > 0 ? 100 / roasTarget : null)
        return acosAtual !== null && meta !== null && Number.isFinite(meta)
          ? { label: c.campaign, value: decReq(acosAtual), target: decReq(meta) }
          : null
      })
      .filter((row): row is { label: string; value: string; target: string } => row !== null)
      .slice(0, 8)
    if (bulletRows.length > 0) {
      visuals.push({
        visual_id: `template-${tpl.template_id}-bullet`,
        kind: 'bullet',
        title: 'ACOS atual × meta por campanha',
        headline: 'A marca escura é a meta de ACOS; a barra é o ACOS observado',
        reading: 'Meta pela precedência: ACOS máximo da campanha, da conta, ou o equivalente ao ROAS objetivo do relatório de campanhas.',
        action: 'Barra além da marca: veja no Plano de ajustes o que mudar nessa campanha.',
        guide: {
          when_to_use: 'Comparar o valor atual com a meta declarada na mesma escala.',
          example: 'ACOS observado de cada campanha contra seu teto configurado.',
          avoid: 'Não inventar meta quando nenhuma foi configurada nem comparar metas de moedas/períodos diferentes.',
        },
        status: 'ok',
        reason: null,
        unit: 'percent',
        x_field: 'label',
        series: [{ key: 'value', label: 'ACOS atual (%)' }],
        data: bulletRows,
        summary: { campaigns_with_target: bulletRows.length },
      })
    }
    if (campaignsBySpend.length >= 2) {
      visuals.push({
        visual_id: `template-${tpl.template_id}-radar`,
        kind: 'radar',
        title: 'Perfil das maiores campanhas',
        headline: 'Gasto, receita, cliques e pedidos lado a lado por campanha',
        reading: 'Cada eixo tem unidade e escala próprias (o maior valor de cada eixo normaliza o desenho); compare o formato, não um escore único.',
        action: 'Campanha grande em gasto e pequena em pedidos é candidata a diagnóstico de clique e conversão.',
        guide: {
          when_to_use: 'Comparar várias entidades nas mesmas dimensões.',
          example: 'Perfil gasto/receita/cliques/pedidos das campanhas líderes.',
          avoid: 'Não somar os eixos nem ler o radar como nota única; unidades diferem por eixo.',
        },
        status: 'ok',
        reason: null,
        unit: 'mixed',
        x_field: 'label',
        series: [
          { key: 'spend', label: 'Gasto (BRL)' },
          { key: 'attributed_revenue', label: 'Receita atribuída (BRL)' },
          { key: 'clicks', label: 'Cliques' },
          { key: 'total_orders', label: 'Pedidos atribuídos' },
        ],
        data: campaignsBySpend.slice(0, 4).map((c) => ({
          label: c.campaign,
          spend: decReq(c.spend),
          attributed_revenue: decReq(c.revenue),
          clicks: c.clicks,
          total_orders: c.orders,
        })),
        summary: { campaigns_compared: Math.min(4, campaignsBySpend.length) },
      })
    }
  }

  const fp = safeFingerprint({ templateId, grain, count: sales.length + snapshot.adsRows.length })
  return {
    analysis_id: `run-${fp.slice(0, 12)}`,
    analysis_type: tpl.analysis_type,
    template_id: tpl.template_id,
    label_pt: tpl.label_pt,
    query_fingerprint: fp,
    metric_catalog_version: '2.0',
    analysis_catalog_version: '2.0',
    workspace_ids: ['ws_principal'],
    profile_ids: ['loja-principal'],
    source_ids: [...new Set(snapshot.activeBatches.map((b) => b.dataset_type))],
    period: { from: snapshot.dataRange.vendas?.from ?? snapshot.dataRange.ads[0]?.from ?? null, to: dataAsOf },
    timezone: 'America/Sao_Paulo',
    currency_code: 'BRL',
    grain,
    filters_applied: { sku: body.sku ?? null },
    data_as_of: dataAsOf,
    calculated_at: calcAt,
    status: sales.length > 0 || snapshot.adsRows.length > 0 ? 'partial' : 'unavailable',
    coverage: { records_analyzed: sales.length + snapshot.adsRows.length, records_available: sales.length + snapshot.adsRows.length, is_complete: true },
    quality: { basis: 'imported_reports' },
    lineage: { sources: [...new Set(snapshot.activeBatches.map((b) => b.dataset_type))] },
    methodology: { engine: 'node_semantic_layer_v2' },
    metrics: [
      { metric_id: 'gross_sales_ml', value: sales.length ? decReq(grossMl) : null, unit: 'currency', status: sales.length ? 'ok' : 'unavailable', formula_version: '2.0', grain, data_as_of: dataAsOf, calculated_at: calcAt, warnings: [] },
      { metric_id: 'net_sales', value: sales.length ? decReq(netSales) : null, unit: 'currency', status: sales.length ? 'ok' : 'unavailable', formula_version: '2.0', grain, data_as_of: dataAsOf, calculated_at: calcAt, warnings: [] },
      { metric_id: 'cancelled_value', value: sales.length ? decReq(cancelled.reduce((s, l) => s + (l.line_amount ?? 0), 0)) : null, unit: 'currency', status: sales.length ? 'ok' : 'unavailable', formula_version: '2.0', grain, data_as_of: dataAsOf, calculated_at: calcAt, warnings: [] },
      { metric_id: 'returned_value', value: sales.length ? decReq(returned.reduce((s, l) => s + (l.line_amount ?? 0), 0)) : null, unit: 'currency', status: sales.length ? 'ok' : 'unavailable', formula_version: '2.0', grain, data_as_of: dataAsOf, calculated_at: calcAt, warnings: [] },
      { metric_id: 'ads_spend', value: snapshot.adsRows.length ? decReq(spend) : null, unit: 'currency', status: snapshot.adsRows.length ? 'ok' : 'unavailable', formula_version: '2.0', grain, data_as_of: dataAsOf, calculated_at: calcAt, warnings: [] },
      { metric_id: 'acos', value: dec(acos), unit: 'percent', status: acos !== null ? 'ok' : 'unavailable', formula_version: '2.0', grain, data_as_of: dataAsOf, calculated_at: calcAt, warnings: [] },
    ],
    rows: quick.rows as Array<Record<string, unknown>>,
    profile: quick.profile,
    visuals,
    result: {
      interpretation:
        sales.length === 0 && snapshot.adsRows.length === 0
          ? 'Importe as planilhas do Mercado Livre para executar esta análise.'
          : tpl.template_id === 'sku_demand_forecast'
            ? 'Projeção simples de ritmo (run-rate) baseada nos dias observados. Para backtesting walk-forward, importe múltiplos meses.'
            : `Bruto ML de R$ ${grossMl.toFixed(2)} e líquido válido de R$ ${netSales.toFixed(2)} (canceladas e devolvidas separadas).`,
    },
    warnings: ((g) => (g ? [`Margem indisponível nesta análise. ${g}`] : []))(sales.length > 0 ? costGap(summarize(sales.filter(recognized), snapshot.costs)) : null),
  }
}

/** Receita atribuída mínima (R$) para a campanha ter limite próprio. */
const MIN_CAMPAIGN_ATTRIBUTED = 500

// --- 5. CPC & ROAS Objetivo (GET /api/v1/management/cpc) ---

type PlanItem = { campaign: string; group: string; code: string; title: string; reason: string; wave: number | null; change: { kind: string; to: string | null } | null }

/** `plan` é o Plano de ajustes: a única recomendação do app. Aqui ela só é repetida ao lado do CPC. */
export function buildCpcControl(
  snapshot: StoreSnapshot,
  params: { month?: string | null; acos_max?: string | null; incrementalidade?: string | null },
  plan: Record<string, unknown> | null = null,
): Record<string, unknown> {
  const latestMonth =
    params.month && /^\d{4}-\d{2}$/.test(params.month)
      ? params.month
      : snapshot.dataRange.ads.at(-1)?.to.slice(0, 7) ??
        snapshot.dataRange.vendas?.to.slice(0, 7) ??
        new Date().toISOString().slice(0, 7)
  const bounds = monthBounds(latestMonth)
  const campMeta = getCampaignMetaMap(snapshot)
  const campRowsUse = pickCampaignSpendRows(snapshot, bounds.from, bounds.to)
  const adsUse = snapshot.adsRows.filter((r) => periodFits(bounds.from, bounds.to, r.period_start, r.period_end))

  const grossSalesMonth = snapshot.salesLines.filter((l) => l.order_date >= bounds.from && l.order_date <= bounds.to).reduce((s, l) => s + (l.line_amount ?? 0), 0)

  const hasData = campRowsUse.length > 0 || adsUse.length > 0
  const simAcos = params.acos_max ? Number(params.acos_max.replace(',', '.')) : null
  const simInc = params.incrementalidade ? Number(params.incrementalidade.replace(',', '.')) : null
  const incPct = simInc !== null && Number.isFinite(simInc) && simInc >= 1 && simInc <= 100 ? simInc : cpcConfigState.incrementalityPct

  // Compute Pareto 80% efficiency suggested ACOS from adsUse
  const adsWithRev = adsUse.filter((a) => a.attributed_revenue > 0 && a.spend > 0).sort((a, b) => (a.spend / a.attributed_revenue) - (b.spend / b.attributed_revenue))
  const totAdsRevForRef = adsWithRev.reduce((s, a) => s + a.attributed_revenue, 0)
  const totAdsSpendForRef = adsWithRev.reduce((s, a) => s + a.spend, 0)
  let cumRevRef = 0
  let suggestedRefAcos: number | null = null
  let aboveCount = 0
  let aboveSpend = 0
  let aboveRev = 0
  for (const a of adsWithRev) {
    cumRevRef += a.attributed_revenue
    const aAcos = (a.spend / a.attributed_revenue) * 100
    if (suggestedRefAcos === null && totAdsRevForRef > 0 && cumRevRef / totAdsRevForRef >= 0.8) {
      suggestedRefAcos = round2(aAcos)
    } else if (suggestedRefAcos !== null && aAcos > suggestedRefAcos) {
      aboveCount++
      aboveSpend += a.spend
      aboveRev += a.attributed_revenue
    }
  }
  const referenceAcos = suggestedRefAcos

  // Com custo e imposto informados, o limite é o lucro: margem antes dos Ads menos o que se quer preservar.
  const book = snapshot.costs
  const margins = adsMargins(snapshot, bounds.from, bounds.to)
  const monthSales = snapshot.salesLines.filter((l) => recognized(l) && l.order_date >= bounds.from && l.order_date <= bounds.to)
  const monthMargin = summarize(monthSales, book)
  const fixedCost = monthSales.length > 0 ? fixedCosts(bounds.from, [bounds.to, snapshot.dataRange.vendas?.to ?? bounds.to].sort()[0], book).typical : null
  const reserve = reserveOf(book.minMargin(), fixedCost, monthMargin.revenue)
  const breakEven = margins.account.breakEven
  const byMargin = breakEven !== null
  if (breakEven !== null) suggestedRefAcos = round2(Math.max(0, breakEven - reserve.pct))

  // Venda vinda de Ads abaixo de 100%: o limite sobre a receita atribuída cai na mesma proporção.
  const newSales = incPct / 100
  const accountAcosMax =
    simAcos !== null && Number.isFinite(simAcos) && simAcos > 0
      ? simAcos
      : cpcConfigState.accountAcosMaxPct ?? suggestedRefAcos
  const effectiveAccountAcos = accountAcosMax !== null ? accountAcosMax * newSales : null
  const acosSource: 'simulado' | 'informado' | 'sugerido' | null =
    simAcos !== null && Number.isFinite(simAcos) && simAcos > 0
      ? 'simulado'
      : cpcConfigState.accountAcosMaxPct !== null
        ? 'informado'
        : suggestedRefAcos !== null
          ? 'sugerido'
          : null

  // Group campaigns
  const cMap = new Map<string, {
    campaign: string
    spend: number
    rev: number
    clicks: number
    imp: number
    orders: number
    days: Set<string>
    weekly: Map<string, { spend: number; rev: number; clicks: number; days: number }>
  }>()

  if (campRowsUse.length > 0) {
    for (const r of campRowsUse) {
      const c = cMap.get(r.campaign) ?? { campaign: r.campaign, spend: 0, rev: 0, clicks: 0, imp: 0, orders: 0, days: new Set(), weekly: new Map() }
      c.spend += r.spend
      c.rev += r.revenue
      c.clicks += r.clicks
      c.imp += r.impressions
      c.orders += r.orders
      const d = daysBetweenInclusive(r.week_from, r.week_to)
      for (let i = 0; i < Math.min(d, 31); i++) c.days.add(addDays(r.week_from, i))
      const wk = weekStartMonday(r.week_from)
      const w = c.weekly.get(wk) ?? { spend: 0, rev: 0, clicks: 0, days: 0 }
      w.spend += r.spend
      w.rev += r.revenue
      w.clicks += r.clicks
      w.days = Math.min(7, w.days + d)
      c.weekly.set(wk, w)
      cMap.set(r.campaign, c)
    }
  } else {
    for (const r of adsUse) {
      const c = cMap.get(r.campaign) ?? { campaign: r.campaign, spend: 0, rev: 0, clicks: 0, imp: 0, orders: 0, days: new Set(), weekly: new Map() }
      c.spend += r.spend
      c.rev += r.attributed_revenue
      c.clicks += r.clicks
      c.imp += r.impressions
      c.orders += r.total_orders
      const d = daysBetweenInclusive(r.period_start, r.period_end)
      for (let i = 0; i < Math.min(d, 31); i++) c.days.add(addDays(r.period_start, i))
      cMap.set(r.campaign, c)
    }
  }

  /** Limite pela margem da própria campanha; só vale quando ninguém digitou um valor e a receita dela é suficiente. */
  const campaignSuggestion = (campaign: string): number | null => {
    if (acosSource === 'simulado' || acosSource === 'informado' || !byMargin) return null
    const own = margins.campaigns.get(campaign)
    return own && own.breakEven !== null && own.attributed >= MIN_CAMPAIGN_ATTRIBUTED ? round2(Math.max(0, own.breakEven - reserve.pct)) : null
  }

  const campaignLimit = (campaign: string): number | null => {
    const own = cpcConfigState.campaignAcosMaxPct.get(campaign) ?? campaignSuggestion(campaign)
    return own !== null ? own * newSales : effectiveAccountAcos
  }

  // Flagged listings per campaign
  const flaggedByCamp = new Map<string, Array<Record<string, unknown>>>()
  let wastedTotal = 0
  let noSaleAll = 0
  for (const ad of adsUse) {
    if (ad.total_orders === 0 && ad.spend > 0) {
      noSaleAll += ad.spend
      if (ad.clicks >= 25) wastedTotal += ad.spend
    }
    const campMax = campaignLimit(ad.campaign)
    const adAcos = ad.attributed_revenue > 0 ? (ad.spend / ad.attributed_revenue) * 100 : null
    const adCpc = ad.clicks > 0 ? ad.spend / ad.clicks : null
    const rpc = ad.clicks > 0 ? ad.attributed_revenue / ad.clicks : null
    const cpcMax = rpc !== null && campMax !== null ? rpc * (campMax / 100) : null
    let flag: string | null = null
    let text = ''
    if (ad.total_orders === 0 && ad.clicks >= 25 && ad.spend > 0) {
      flag = 'cliques_sem_venda'
      text = `${ad.clicks} cliques sem venda atribuída.`
    } else if (campMax !== null && adAcos !== null && adAcos > campMax && ad.clicks >= 25) {
      flag = 'acos_acima'
      text = `ACOS de ${adAcos.toFixed(1)}% acima do máximo (${campMax.toFixed(1)}%).`
    } else if (cpcMax !== null && adCpc !== null && adCpc > cpcMax * 1.25 && ad.clicks >= 25) {
      flag = 'cpc_alto'
      text = `CPC de R$ ${adCpc.toFixed(2)} acima do máximo sugerido (R$ ${cpcMax.toFixed(2)}).`
    }
    if (flag) {
      const list = flaggedByCamp.get(ad.campaign) ?? []
      list.push({
        listing_id: ad.ad_id,
        title: ad.title,
        flag,
        text,
        spend: decReq(ad.spend),
        attributed_revenue: decReq(ad.attributed_revenue),
        clicks: String(ad.clicks),
        impressions: String(ad.impressions),
        orders: String(ad.total_orders),
        cpc: dec(adCpc),
        revenue_per_click: dec(rpc),
        ctr: ad.impressions > 0 ? decReq((ad.clicks / ad.impressions) * 100) : null,
        cvr: ad.clicks > 0 ? decReq((ad.total_orders / ad.clicks) * 100) : null,
        acos: dec(adAcos),
        roas: ad.spend > 0 ? decReq(ad.attributed_revenue / ad.spend) : null,
        cpc_max: dec(cpcMax),
      })
      flaggedByCamp.set(ad.campaign, list)
    }
  }

  let accSpend = 0
  let accRev = 0
  let accClicks = 0
  let accImp = 0
  let accOrders = 0
  const maxDays = new Set<string>()
  const resolver = brandResolver(snapshot)
  const { names, types, current } = snapshot.campaignInfo
  const olderNames = new Map<string, string[]>()
  for (const [old, now] of current) olderNames.set(now, [...(olderNames.get(now) ?? []), old].sort())
  /** Só sugere: 2× o ROAS mínimo (100 ÷ ACOS máximo) é rentabilidade; até o mínimo, crescimento; abaixo dele, visibilidade. */
  const suggestType = (target: number | null, acosMax: number | null): CampaignType | null => {
    if (target === null || target <= 0 || acosMax === null || acosMax <= 0) return null
    const min = 100 / acosMax
    return target >= min * 2 ? 'rentabilidade' : target >= min ? 'crescimento' : 'visibilidade'
  }

  const planItems = new Map(((plan?.campaigns ?? []) as PlanItem[]).map((i) => [i.campaign, i]))
  const planMissing = typeof plan?.reason === 'string' ? plan.reason : 'Esta campanha não está no relatório de Campanhas dos dois últimos ciclos de 14 dias.'
  const campaignsOut = [...cMap.values()]
    .map((c) => {
      accSpend += c.spend
      accRev += c.rev
      accClicks += c.clicks
      accImp += c.imp
      accOrders += c.orders
      for (const d of c.days) maxDays.add(d)
      const meta = campMeta.get(c.campaign)
      const campOverride = cpcConfigState.campaignAcosMaxPct.get(c.campaign) ?? null
      const ownMargin = margins.campaigns.get(c.campaign)
      const ownSuggestion = campaignSuggestion(c.campaign)
      const cAcosMax = campaignLimit(c.campaign)
      const cAcosSource: 'campanha' | 'conta' | 'sugerido' | 'sugerido_campanha' | null =
        campOverride !== null
          ? 'campanha'
          : ownSuggestion !== null
            ? 'sugerido_campanha'
          : cpcConfigState.accountAcosMaxPct !== null || simAcos !== null
            ? 'conta'
            : suggestedRefAcos !== null
              ? 'sugerido'
              : null
      const cpc = c.clicks > 0 ? c.spend / c.clicks : null
      const rpc = c.clicks > 0 ? c.rev / c.clicks : null
      const cpcMax = rpc !== null && cAcosMax !== null ? rpc * (cAcosMax / 100) : null
      const acos = c.rev > 0 ? (c.spend / c.rev) * 100 : null
      const roas = c.spend > 0 ? c.rev / c.spend : null
      const yieldPct = meta?.roas_target && meta.roas_target > 0 && roas !== null ? (roas / meta.roas_target) * 100 : null
      const daysCov = Math.max(1, c.days.size)
      const spendPerDay = c.spend / daysCov
      const budgetUsePct = meta?.daily_budget && meta.daily_budget > 0 ? (spendPerDay / meta.daily_budget) * 100 : null

      const advice = planItems.get(c.campaign)
      const recommendation = advice
        ? {
            action: advice.group, code: advice.code, label: advice.title, text: advice.reason, later: advice.group === 'ajustar' && advice.wave !== 1,
            ...(advice.change?.kind === 'roas' ? { suggested_roas_target: advice.change.to } : {}),
            ...(advice.change?.kind === 'orcamento' ? { suggested_daily_budget: advice.change.to } : {}),
          }
        : { action: 'sem_plano', code: 'sem_plano', label: 'Sem recomendação', text: planMissing, later: false }
      const gap = gapPct(roas, meta?.roas_target ?? null)

      const flagged = (flaggedByCamp.get(c.campaign) ?? []).sort((a, b) => Number(b.spend) - Number(a.spend))
      const suggestedType = suggestType(meta?.roas_target ?? null, cAcosMax)
      const chosenType = types.get(c.campaign) ?? null
      return {
        campaign: c.campaign,
        display_name: names.get(c.campaign) ?? null,
        brand: resolver.campaign(c.campaign),
        previous_names: olderNames.get(c.campaign) ?? [],
        campaign_type: chosenType ?? suggestedType,
        campaign_type_source: chosenType ? 'informado' : suggestedType ? 'sugerido' : null,
        suggested_type: suggestedType,
        status: meta?.status ?? null,
        daily_budget: dec(meta?.daily_budget ?? null),
        roas_target: dec(meta?.roas_target ?? null),
        acos_max: dec(cAcosMax),
        /** O que a pessoa digitou, antes da premissa de venda nova. */
        acos_max_declared: dec(campOverride),
        acos_max_source: cAcosSource,
        acos_max_suggested: dec(ownSuggestion ?? suggestedRefAcos),
        break_even_acos: dec(ownMargin?.breakEven ?? null),
        cost_coverage_pct: dec(ownMargin?.coveragePct ?? null, 0),
        surplus_after_ads_est: ownMargin && ownMargin.breakEven !== null ? decReq((c.rev * ownMargin.breakEven) / 100 - c.spend) : null,
        budget_use_pct: dec(budgetUsePct, 0),
        spend_per_day: dec(spendPerDay),
        objective_yield_pct: dec(yieldPct, 0),
        roas_gap_pct: dec(gap),
        roas_gap_status: gapStatus(gap, meta?.roas_target ?? null),
        roas_missing_revenue: gap !== null ? decReq(c.spend * meta!.roas_target! - c.rev) : null,
        spend: decReq(c.spend),
        attributed_revenue: decReq(c.rev),
        clicks: String(c.clicks),
        impressions: String(c.imp),
        orders: String(c.orders),
        cpc: dec(cpc),
        revenue_per_click: dec(rpc),
        ctr: c.imp > 0 ? decReq((c.clicks / c.imp) * 100) : null,
        cvr: c.clicks > 0 ? decReq((c.orders / c.clicks) * 100) : null,
        acos: dec(acos),
        roas: dec(roas),
        cpc_max: dec(cpcMax),
        recommendation,
        flagged_listings: flagged.slice(0, 10),
        flagged_count: flagged.length,
        wasted_spend: decReq(flagged.filter((f) => f.flag === 'cliques_sem_venda').reduce((s, f) => s + Number(f.spend), 0)),
        weekly: [...c.weekly.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([wk, w]) => ({
            week_from: wk,
            cpc: w.clicks > 0 ? decReq(w.spend / w.clicks) : null,
            spend: decReq(w.spend),
            clicks: String(w.clicks),
            roas: w.spend > 0 ? decReq(w.rev / w.spend) : null,
            days_covered: w.days,
            partial: w.days < 7,
          })),
        _spend: c.spend,
      }
    })
    .sort((a, b) => b._spend - a._spend)
    .map((c) => {
      const copy = { ...c } as Record<string, unknown>
      delete copy._spend
      return copy
    })

  const goal = roasGoal([...cMap.values()].map((c) => ({ spend: c.spend, revenue: c.rev, target: campMeta.get(c.campaign)?.roas_target ?? null })))
  // Razões por tipo saem das somas do grupo.
  const byType = [...Object.entries(CAMPAIGN_TYPES), ['sem_tipo', 'Sem tipo']].flatMap(([type, label]) => {
    const group = campaignsOut.filter((c) => (c.campaign_type ?? 'sem_tipo') === type)
    if (group.length === 0) return []
    const sum = (key: 'spend' | 'attributed_revenue' | 'clicks' | 'impressions' | 'orders') => group.reduce((t, c) => t + Number(c[key]), 0)
    const [spend, revenue, clicks, impressions, orders] = [sum('spend'), sum('attributed_revenue'), sum('clicks'), sum('impressions'), sum('orders')]
    return [{
      type, label, campaigns: group.length, active: group.filter((c) => !normalizeKey(String(c.status ?? '')).includes('paus')).length,
      spend_share_pct: accSpend > 0 ? decReq((spend / accSpend) * 100) : null, revenue_share_pct: accRev > 0 ? decReq((revenue / accRev) * 100) : null,
      spend: decReq(spend), attributed_revenue: decReq(revenue), clicks: String(clicks), impressions: String(impressions), orders: String(orders),
      cpc: clicks > 0 ? decReq(spend / clicks) : null, revenue_per_click: clicks > 0 ? decReq(revenue / clicks) : null,
      ctr: impressions > 0 ? decReq((clicks / impressions) * 100) : null, cvr: clicks > 0 ? decReq((orders / clicks) * 100) : null,
      acos: revenue > 0 ? decReq((spend / revenue) * 100) : null, roas: spend > 0 ? decReq(revenue / spend) : null, cpc_max: null,
    }]
  })

  const accCpc = accClicks > 0 ? accSpend / accClicks : null
  const accRpc = accClicks > 0 ? accRev / accClicks : null
  const accCpcMax = accRpc !== null && effectiveAccountAcos !== null ? accRpc * (effectiveAccountAcos / 100) : null
  const accAcos = accRev > 0 ? (accSpend / accRev) * 100 : null
  const accRoas = accSpend > 0 ? accRev / accSpend : null
  // Base única do app: vendas válidas dos dias em que há Ads e venda na base.
  const common = tacosParts(accountAds(snapshot, monthBounds(latestMonth).from, monthBounds(latestMonth).to), snapshot.salesLines, snapshot.dataRange.vendas)
  const tacosReal = common.pct
  const attrShare = accAcos !== null && accAcos > 0 && tacosReal !== null ? Math.min(100, (tacosReal / accAcos) * 100) : null
  const salesCoverage = monthMargin.coveragePct
  const salesMargin = monthMargin.covered.contribution !== null && monthMargin.covered.revenue > 0 ? (monthMargin.covered.contribution / monthMargin.covered.revenue) * 100 : null
  const salesMarginOk = salesMargin !== null && (salesCoverage ?? 0) >= MIN_ADS_COVERAGE
  const tacosMaxSug = byMargin
    ? salesMarginOk ? Math.max(0, salesMargin - reserve.pct) : null
    : suggestedRefAcos !== null && attrShare !== null ? suggestedRefAcos * (attrShare / 100) : null
  const adsCoverage = margins.account.coveragePct ?? 0
  const missing = [
    ...(monthSales.length > 0 && monthMargin.tax === null ? ['imposto sobre a venda'] : []),
    ...(!byMargin || adsCoverage < 95 ? ['custo do produto'] : []),
  ]
  // Quanto cada SKU sem custo pesa na receita dos Ads: a ordem que libera o cálculo mais rápido.
  const attributedById = new Map<string, number>()
  for (const r of adsUse) attributedById.set(digits(r.ad_id), (attributedById.get(digits(r.ad_id)) ?? 0) + r.attributed_revenue)
  const missingBySku = new Map<string, { sku: string; revenue: number }>()
  const seen = new Set<string>()
  for (const l of snapshot.salesLines) {
    const id = digits(l.listing_id)
    if (!l.sku || !recognized(l) || seen.has(id) || !attributedById.has(id) || (margins.salesWindow && (l.order_date < margins.salesWindow.from || l.order_date > margins.salesWindow.to))) continue
    const cost = book.unitCost(l)
    if (cost && cost.origin !== 'padrao') continue
    seen.add(id)
    const key = l.sku.trim().toUpperCase()
    const row = missingBySku.get(key) ?? { sku: l.sku.trim(), revenue: 0 }
    row.revenue += attributedById.get(id) ?? 0
    missingBySku.set(key, row)
  }
  const missingSkus = [...missingBySku.values()].filter((x) => x.revenue > 0).sort((a, b) => b.revenue - a.revenue)
  const missingRevenue = missingSkus.reduce((sum, x) => sum + x.revenue, 0)
  const unlock: typeof missingSkus = []
  let unlockRevenue = 0
  for (const row of missingSkus) {
    if (unlockRevenue >= missingRevenue * 0.8) break
    unlock.push(row)
    unlockRevenue += row.revenue
  }
  const pctText = (v: number, places = 1) => `${v.toFixed(places).replace('.', ',')}%`
  const reserveText = reserve.source === 'margem_minima' ? `menos a margem mínima de ${pctText(reserve.pct)}` : reserve.source === 'custos_fixos' ? `menos ${pctText(reserve.pct)} de custos gerais do mês` : 'sem margem mínima nem custos gerais, o limite é o lucro zero'

  return {
    month: latestMonth,
    config_as_of: activeDataAsOf(snapshot),
    simulated_acos_max: simAcos !== null ? decReq(simAcos) : null,
    incrementality_pct: decReq(incPct),
    incrementality_source: simInc !== null ? 'simulado' : cpcConfigState.incrementalitySource,
    simulated_incrementality: simInc !== null ? decReq(simInc) : null,
    ads_coverage_days: maxDays.size,
    acos_max_source: acosSource,
    suggestion: {
      basis: byMargin ? 'margem' : suggestedRefAcos !== null ? 'eficiencia' : null,
      status: byMargin ? (adsCoverage >= 95 && !margins.account.estimated ? 'complete_actual' : 'estimated') : suggestedRefAcos !== null ? 'ok' : 'unavailable',
      acos_max: dec(suggestedRefAcos),
      tacos_max: dec(tacosMaxSug),
      acos_break_even: dec(breakEven),
      tacos_break_even: byMargin && salesMarginOk ? dec(salesMargin) : null,
      acos_real: dec(accAcos),
      tacos_real: dec(tacosReal),
      attributed_share_pct: dec(attrShare),
      gross_revenue: grossSalesMonth > 0 ? decReq(grossSalesMonth) : null,
      reserve_pct: byMargin ? decReq(reserve.pct) : null,
      reserve_source: byMargin ? reserve.source : 'nenhuma',
      cost_coverage_ads_pct: decReq(adsCoverage),
      cost_coverage_sales_pct: decReq(salesCoverage ?? 0),
      contribution_margin_pct: dec(salesMargin),
      missing,
      explanation: breakEven !== null
        ? `As vendas por Ads deixam ${pctText(breakEven)} de margem antes do anúncio (ACOS de equilíbrio), ${reserveText}. O custo do produto cobre ${pctText(adsCoverage, 0)} da receita atribuída${margins.account.estimated ? ', parte dele pelo custo padrão' : ''}.${breakEven - reserve.pct <= 0 ? ' Não sobra espaço para Ads: revise preço, custo ou a margem mínima.' : ''}`
        : suggestedRefAcos !== null
          ? `Falta ${missing.join(' e ')} em pelo menos ${MIN_ADS_COVERAGE}% da receita atribuída (hoje ${pctText(adsCoverage, 0)}). Até lá a referência é de eficiência, não de lucro: 80% da receita atribuída vem de anúncios com ACOS até ${pctText(suggestedRefAcos, 2)}.`
          : 'Importe o relatório de Product Ads por anúncio para sugerir o ACOS máximo.',
      reference:
        referenceAcos !== null
          ? {
              acos: decReq(referenceAcos),
              above_count: aboveCount,
              above_spend: decReq(aboveSpend),
              above_spend_share_pct: totAdsSpendForRef > 0 ? decReq((aboveSpend / totAdsSpendForRef) * 100) : null,
              above_revenue_share_pct: totAdsRevForRef > 0 ? decReq((aboveRev / totAdsRevForRef) * 100) : null,
            }
          : null,
      unlock_skus: unlock.slice(0, 200).map((x) => ({ sku: x.sku, revenue: decReq(x.revenue) })),
      unlock_skus_count: unlock.length,
      unlock_revenue: unlock.length > 0 ? decReq(unlockRevenue) : null,
    },
    account: {
      spend: hasData ? decReq(accSpend) : null,
      attributed_revenue: hasData ? decReq(accRev) : null,
      clicks: hasData ? String(accClicks) : null,
      impressions: hasData ? String(accImp) : null,
      orders: hasData ? String(accOrders) : null,
      cpc: dec(accCpc),
      revenue_per_click: dec(accRpc),
      ctr: accImp > 0 ? decReq((accClicks / accImp) * 100) : null,
      cvr: accClicks > 0 ? decReq((accOrders / accClicks) * 100) : null,
      acos: dec(accAcos),
      roas: dec(accRoas),
      cpc_max: dec(accCpcMax),
      acos_max: dec(effectiveAccountAcos),
      acos_max_declared: dec(cpcConfigState.accountAcosMaxPct),
      acos_max_suggested: dec(suggestedRefAcos),
      objective_yield_pct: goal.real !== null && goal.gap_pct !== null ? dec(100 + Number(goal.gap_pct), 0) : null,
      sales_per_impression: accImp > 0 ? dec((accOrders / accImp) * 100, 3) : null,
      // Só o relatório de anúncios diz qual gasto não vendeu.
      wasted_spend: adsUse.length > 0 ? decReq(wastedTotal) : null,
      no_sale_spend_all: adsUse.length > 0 ? decReq(noSaleAll) : null,
    },
    roas_goal: goal,
    advice: { source: 'Plano de ajustes', data_as_of: (plan?.data_as_of as string | undefined) ?? null, available: plan?.status === 'ok' },
    by_type: byType,
    campaigns: campaignsOut,
    levers: 'No Product Ads você não define lance direto: ajuste ROAS objetivo, orçamento diário e anúncios ativos.',
    rules: {
      suggested_acos: 'Com custo e imposto: margem das vendas por Ads menos a margem a preservar. Sem custo: ACOS onde 80% da receita atribuída se concentra.',
      cpc_max: 'CPC máximo = receita por clique × ACOS máximo × venda vinda de Ads (%).',
      suggested_roas: 'A recomendação é a do Plano de ajustes: no máximo uma mudança por campanha, medida em ciclos de 14 dias.',
      incrementality: 'Venda vinda de Ads = parte da receita atribuída que não aconteceria sem o anúncio. Sem declaração vale 100%, a premissa mais otimista: só um teste de pausa mede a real.',
      campaign_type: 'Tipo sugerido pelo ROAS objetivo: 2× o ROAS mínimo ou mais = rentabilidade; entre o mínimo e 2× = crescimento; abaixo = visibilidade. O relatório não traz o tipo do Mercado Ads: informe o real.',
      surplus: 'Sobra após Ads (estimada) = receita atribuída × margem dos anúncios da campanha − investimento.',
      listing: 'Anúncios com 25+ cliques sem venda ou ACOS acima da meta entram na revisão.',
    },
    warnings: hasData
      ? ['Orçamento diário e ROAS objetivo refletem a configuração do dia da exportação do relatório.']
      : ['Importe os relatórios de Product Ads ou Campanhas por espaço para calcular CPC e ROAS objetivo.'],
  }
}

// --- 6. In-memory Budget Envelopes (Envelopes) ---

type Pool = { id: string; workspace_id: string; profile_id: string; name: string; total_amount: string; currency: string; period_start: string | null; period_end: string | null; status: string }
type Plan = { id: string; budget_pool_id: string; version: number; total_allocated: string; period_start: string; period_end: string; currency: string; status: string; approved_by: string | null }
type CampAlloc = { allocation_type: 'campaign'; id: string; budget_plan_id: string; campaign_id: string; allocated_amount: string; reserved_amount: string; currency: string; status: string }
type AdAlloc = { allocation_type: 'ad'; id: string; campaign_allocation_id: string; listing_id: string; ad_group_id: string | null; allocated_amount: string; currency: string; status: string }
type SpendRec = { id: string; campaign_allocation_id: string; ad_allocation_id: string | null; scope: string; listing_id: string | null; amount: string; currency: string; spend_date: string; recorded_by: string; notes: string }
type LedgerRec = { id: string; pool_id: string; workspace_id: string; entry_type: string; amount: string; currency: string; occurred_at: string; created_by: string; campaign_id: string | null; idempotency_key: string; notes: string; ref_id?: string }

export class BudgetStore {
  private pools: Pool[] = []
  private plans: Plan[] = []
  private campAllocs: CampAlloc[] = []
  private adAllocs: AdAlloc[] = []
  private spends: SpendRec[] = []
  private ledger: LedgerRec[] = []
  private seenKeys = new Set<string>()
  private readonly stateFile: string | null

  constructor(options?: { stateFile?: string | null }) {
    this.stateFile = options?.stateFile ?? null
    if (this.stateFile) this.loadStateFromDisk()
  }

  private loadStateFromDisk() {
    if (!this.stateFile) return
    try {
      if (!fs.existsSync(this.stateFile)) return
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf-8')) as Record<string, unknown>
      const asRows = <T,>(value: unknown): T[] =>
        Array.isArray(value)
          ? (value.filter((item) => Boolean(item) && typeof item === 'object') as T[])
          : []
      this.pools = asRows<Pool>(parsed.pools)
      this.plans = asRows<Plan>(parsed.plans)
      this.campAllocs = asRows<CampAlloc>(parsed.campAllocs)
      this.adAllocs = asRows<AdAlloc>(parsed.adAllocs)
      this.spends = asRows<SpendRec>(parsed.spends)
      this.ledger = asRows<LedgerRec>(parsed.ledger)
      this.seenKeys = new Set(
        (Array.isArray(parsed.seenKeys) ? parsed.seenKeys : []).filter(
          (item): item is string => typeof item === 'string',
        ),
      )
    } catch (err) {
      preserveUnreadable(this.stateFile, err)
    }
  }

  private saveStateToDisk() {
    if (!this.stateFile) return
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
      const payload = JSON.stringify({
        version: 2,
        saved_at: nowIso(),
        pools: this.pools,
        plans: this.plans,
        campAllocs: this.campAllocs,
        adAllocs: this.adAllocs,
        spends: this.spends,
        ledger: this.ledger,
        seenKeys: [...this.seenKeys],
      })
      const tmp = `${this.stateFile}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
      fs.writeFileSync(tmp, payload, 'utf-8')
      fs.renameSync(tmp, this.stateFile)
    } catch (err) {
      reportSaveFailure(this.stateFile, err)
    }
    stateChanged()
  }

  /** Movimento já aplicado com a mesma chave: reenvio ou duplo clique devolve o que existe, sem repetir. */
  private applied(body: Record<string, unknown>): LedgerRec | null {
    const key = String(body.idempotency_key || '')
    // A transferência grava dois lançamentos, com `-in` e `-out` no fim da chave.
    return key ? this.ledger.find((l) => l.idempotency_key === key || l.idempotency_key === `${key}-in`) ?? null : null
  }

  private log(pool: Pool, entry: Pick<LedgerRec, 'entry_type' | 'amount' | 'notes'>): void {
    this.ledger.unshift({
      id: `led-${crypto.randomUUID().slice(0, 8)}`, pool_id: pool.id, workspace_id: pool.workspace_id, currency: pool.currency, occurred_at: nowIso(),
      created_by: 'Operador', campaign_id: null, idempotency_key: crypto.randomUUID(), ...entry,
    })
  }

  /** Corrige o envelope; o razão guarda a diferença. O novo valor não pode ficar abaixo do plano vigente. */
  updatePool(id: string, body: Record<string, unknown>): Pool | null {
    const pool = this.pools.find((p) => p.id === id && p.status === 'active')
    if (!pool) return null
    const amount = 'total_amount' in body ? this.num(body.total_amount, 'Valor aprovado') : Number(pool.total_amount)
    const name = 'name' in body ? String(body.name ?? '').trim() : pool.name
    const start = 'period_start' in body ? String(body.period_start ?? '') || null : pool.period_start
    const end = 'period_end' in body ? String(body.period_end ?? '') || null : pool.period_end
    if (!name) throw new Error('Informe o nome do envelope.')
    if (start && end && start > end) throw new Error('Período inválido: o fim vem depois do início.')
    const planned = Math.max(0, ...this.plans.filter((p) => p.budget_pool_id === id && p.status === 'approved').map((p) => Number(p.total_allocated)))
    if (amount < planned - 0.001) throw new Error(`O plano vigente usa R$ ${planned.toFixed(2).replace('.', ',')}. Reduza o plano antes de reduzir o envelope.`)
    const diff = round2(amount - Number(pool.total_amount))
    Object.assign(pool, { name, total_amount: decReq(amount), period_start: start, period_end: end })
    this.log(pool, { entry_type: 'pool_updated', amount: decReq(diff), notes: `Envelope corrigido: ${name}` })
    this.saveStateToDisk()
    return pool
  }

  /** Sai das telas e continua no razão, com planos, alocações e gastos. */
  archivePool(id: string): boolean {
    const pool = this.pools.find((p) => p.id === id && p.status === 'active')
    if (!pool) return false
    pool.status = 'archived'
    this.log(pool, { entry_type: 'pool_archived', amount: '0.00', notes: `Envelope arquivado: ${pool.name}` })
    this.saveStateToDisk()
    return true
  }

  /** Alocação sem gasto pode sair do plano; com gasto, use liberar ou transferir. */
  removeAllocation(id: string): boolean {
    const alloc = this.campAllocs.find((a) => a.id === id)
    if (!alloc) return false
    if (this.spends.some((x) => x.campaign_allocation_id === id)) throw new Error('Esta campanha já tem gasto registrado. Libere ou transfira o saldo.')
    const pool = this.pools.find((p) => p.id === this.plans.find((x) => x.id === alloc.budget_plan_id)?.budget_pool_id)
    this.campAllocs = this.campAllocs.filter((a) => a.id !== id)
    this.adAllocs = this.adAllocs.filter((a) => a.campaign_allocation_id !== id)
    if (pool) this.log(pool, { entry_type: 'allocation_removed', amount: decReq(-Number(alloc.allocated_amount)), notes: `Alocação removida: ${alloc.campaign_id}` })
    this.saveStateToDisk()
    return true
  }

  private num(raw: unknown, label: string): number {
    const v = Number(String(raw ?? '').replace(',', '.'))
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${label} deve ser um valor maior que zero.`)
    return round2(v)
  }

  getPools(workspaceId?: string): Pool[] {
    return this.pools.filter((p) => p.status !== 'archived' && (!workspaceId || p.workspace_id === workspaceId))
  }

  getPlans(poolId?: string): Plan[] {
    return poolId ? this.plans.filter((p) => p.budget_pool_id === poolId) : this.plans
  }

  getAllocations(planId?: string, campaignAllocationId?: string): Array<CampAlloc | AdAlloc> {
    if (campaignAllocationId) return this.adAllocs.filter((a) => a.campaign_allocation_id === campaignAllocationId)
    if (planId) return this.campAllocs.filter((a) => a.budget_plan_id === planId)
    return []
  }

  getSpend(campaignAllocationId?: string): SpendRec[] {
    return campaignAllocationId ? this.spends.filter((s) => s.campaign_allocation_id === campaignAllocationId) : this.spends
  }

  getLedger(poolId?: string): LedgerRec[] {
    return poolId ? this.ledger.filter((l) => l.pool_id === poolId) : this.ledger
  }

  createPool(body: Record<string, unknown>): Pool {
    const key = String(body.idempotency_key || '')
    const repeated = this.pools.find((p) => p.id === this.applied(body)?.pool_id)
    if (repeated) return repeated
    const amt = this.num(body.total_amount, 'Valor aprovado')
    const pool: Pool = {
      id: `pool-${crypto.randomUUID().slice(0, 8)}`,
      workspace_id: String(body.workspace_id || 'ws_principal'),
      profile_id: String(body.profile_id || 'loja-principal'),
      name: String(body.name || 'Orçamento de Ads').trim(),
      total_amount: decReq(amt),
      currency: String(body.currency || 'BRL').toUpperCase().slice(0, 3),
      period_start: body.period_start ? String(body.period_start) : null,
      period_end: body.period_end ? String(body.period_end) : null,
      status: 'active',
    }
    this.pools.push(pool)
    this.ledger.unshift({
      id: `led-${crypto.randomUUID().slice(0, 8)}`,
      pool_id: pool.id,
      workspace_id: pool.workspace_id,
      entry_type: 'pool_created',
      amount: pool.total_amount,
      currency: pool.currency,
      occurred_at: nowIso(),
      created_by: 'Operador',
      campaign_id: null,
      idempotency_key: key || crypto.randomUUID(),
      notes: `Envelope criado: ${pool.name}`,
    })
    if (key) this.seenKeys.add(key)
    this.saveStateToDisk()
    return pool
  }

  createPlan(body: Record<string, unknown>): Plan {
    const repeated = this.plans.find((p) => p.id === this.applied(body)?.ref_id)
    if (repeated) return repeated
    const pool = this.pools.find((p) => p.id === String(body.budget_pool_id))
    if (!pool) throw new Error('Envelope não encontrado.')
    const amt = this.num(body.total_allocated, 'Valor planejado')
    if (amt > Number(pool.total_amount) + 0.001) {
      throw new Error('O valor planejado não pode exceder o envelope aprovado.')
    }
    for (const p of this.plans) {
      if (p.budget_pool_id === pool.id && p.status === 'approved') p.status = 'superseded'
    }
    const nextVer = Math.max(0, ...this.plans.filter((p) => p.budget_pool_id === pool.id).map((p) => p.version)) + 1
    const plan: Plan = {
      id: `plan-${crypto.randomUUID().slice(0, 8)}`,
      budget_pool_id: pool.id,
      version: Number(body.version) || nextVer,
      total_allocated: decReq(amt),
      period_start: String(body.period_start || pool.period_start || nowIso().slice(0, 10)),
      period_end: String(body.period_end || pool.period_end || nowIso().slice(0, 10)),
      currency: pool.currency,
      status: 'approved',
      approved_by: 'Operador',
    }
    this.plans.push(plan)
    this.ledger.unshift({
      id: `led-${crypto.randomUUID().slice(0, 8)}`,
      pool_id: pool.id,
      workspace_id: pool.workspace_id,
      entry_type: 'plan_approved',
      amount: plan.total_allocated,
      currency: pool.currency,
      occurred_at: nowIso(),
      created_by: 'Operador',
      campaign_id: null,
      idempotency_key: String(body.idempotency_key || crypto.randomUUID()),
      notes: `Plano v${plan.version} aprovado`,
      ref_id: plan.id,
    })
    this.saveStateToDisk()
    return plan
  }

  allocate(body: Record<string, unknown>): CampAlloc | AdAlloc {
    if (body.allocation_type === 'ad') {
      const parent = this.campAllocs.find((a) => a.id === String(body.campaign_allocation_id))
      if (!parent) throw new Error('Alocação de campanha não encontrada.')
      const amt = this.num(body.amount, 'Valor da subalocação')
      const already = this.adAllocs.filter((a) => a.campaign_allocation_id === parent.id).reduce((s, a) => s + Number(a.allocated_amount), 0)
      if (already + amt > Number(parent.allocated_amount) + 0.001) {
        throw new Error('Subalocação excede o limite da campanha.')
      }
      const alloc: AdAlloc = {
        allocation_type: 'ad',
        id: `adal-${crypto.randomUUID().slice(0, 8)}`,
        campaign_allocation_id: parent.id,
        listing_id: String(body.listing_id || '').trim(),
        ad_group_id: body.ad_group_id ? String(body.ad_group_id).trim() : null,
        allocated_amount: decReq(amt),
        currency: parent.currency,
        status: 'active',
      }
      this.adAllocs.push(alloc)
      this.saveStateToDisk()
      return alloc
    }
    const repeated = this.campAllocs.find((a) => a.id === this.applied(body)?.ref_id)
    if (repeated) return repeated
    const plan = this.plans.find((p) => p.id === String(body.budget_plan_id))
    if (!plan) throw new Error('Plano vigente não encontrado.')
    const pool = this.pools.find((p) => p.id === plan.budget_pool_id)!
    const amt = this.num(body.amount, 'Valor alocado')
    const already = this.campAllocs.filter((a) => a.budget_plan_id === plan.id).reduce((s, a) => s + Number(a.allocated_amount), 0)
    if (already + amt > Number(plan.total_allocated) + 0.001) {
      throw new Error('Alocação excede o total planejado neste plano.')
    }
    const alloc: CampAlloc = {
      allocation_type: 'campaign',
      id: `cal-${crypto.randomUUID().slice(0, 8)}`,
      budget_plan_id: plan.id,
      campaign_id: String(body.campaign_id || '').trim(),
      allocated_amount: decReq(amt),
      reserved_amount: '0.00',
      currency: plan.currency,
      status: 'active',
    }
    this.campAllocs.push(alloc)
    this.ledger.unshift({
      id: `led-${crypto.randomUUID().slice(0, 8)}`,
      pool_id: pool.id,
      workspace_id: pool.workspace_id,
      entry_type: 'campaign_allocated',
      amount: alloc.allocated_amount,
      currency: pool.currency,
      occurred_at: nowIso(),
      created_by: 'Operador',
      campaign_id: alloc.campaign_id,
      idempotency_key: String(body.idempotency_key || crypto.randomUUID()),
      notes: `Alocado para ${alloc.campaign_id}`,
      ref_id: alloc.id,
    })
    this.saveStateToDisk()
    return alloc
  }

  recordSpend(body: Record<string, unknown>): SpendRec {
    const repeated = this.spends.find((x) => x.id === this.applied(body)?.ref_id)
    if (repeated) return repeated
    const camp = this.campAllocs.find((a) => a.id === String(body.campaign_allocation_id))
    if (!camp) throw new Error('Campanha alocada não encontrada.')
    const plan = this.plans.find((p) => p.id === camp.budget_plan_id)!
    const pool = this.pools.find((p) => p.id === plan.budget_pool_id)!
    const amt = this.num(body.amount, 'Valor do gasto')
    const ad = body.ad_allocation_id ? this.adAllocs.find((a) => a.id === String(body.ad_allocation_id)) : undefined
    const rec: SpendRec = {
      id: `spd-${crypto.randomUUID().slice(0, 8)}`,
      campaign_allocation_id: camp.id,
      ad_allocation_id: ad?.id ?? null,
      scope: ad ? 'ad' : 'campaign_unallocated',
      listing_id: ad?.listing_id ?? null,
      amount: decReq(amt),
      currency: camp.currency,
      spend_date: String(body.spend_date || nowIso().slice(0, 10)),
      recorded_by: 'Operador',
      notes: String(body.notes || ''),
    }
    this.spends.unshift(rec)
    this.ledger.unshift({
      id: `led-${crypto.randomUUID().slice(0, 8)}`,
      pool_id: pool.id,
      workspace_id: pool.workspace_id,
      entry_type: 'spend_recorded',
      amount: rec.amount,
      currency: pool.currency,
      occurred_at: nowIso(),
      created_by: 'Operador',
      campaign_id: camp.campaign_id,
      idempotency_key: String(body.idempotency_key || crypto.randomUUID()),
      notes: rec.notes || `Gasto registrado em ${camp.campaign_id}`,
      ref_id: rec.id,
    })
    this.saveStateToDisk()
    return rec
  }

  transfer(fromAllocId: string, body: Record<string, unknown>): { ok: true } {
    if (this.applied(body)) return { ok: true }
    const src = this.campAllocs.find((a) => a.id === fromAllocId)
    if (!src) throw new Error('Campanha de origem não encontrada.')
    const target = this.campAllocs.find((a) => a.budget_plan_id === src.budget_plan_id && a.campaign_id === String(body.target_campaign_id))
    if (!target) throw new Error('Campanha de destino não encontrada no mesmo plano.')
    const amt = this.num(body.amount, 'Valor da transferência')
    if (amt > Number(src.allocated_amount)) throw new Error('Saldo insuficiente na campanha de origem.')
    src.allocated_amount = decReq(Number(src.allocated_amount) - amt)
    target.allocated_amount = decReq(Number(target.allocated_amount) + amt)
    const plan = this.plans.find((p) => p.id === src.budget_plan_id)!
    const pool = this.pools.find((p) => p.id === plan.budget_pool_id)!
    const ik = String(body.idempotency_key || crypto.randomUUID())
    const reason = String(body.reason || 'Remanejamento de verba')
    this.ledger.unshift(
      { id: `led-${crypto.randomUUID().slice(0, 8)}`, pool_id: pool.id, workspace_id: pool.workspace_id, entry_type: 'transfer_in', amount: decReq(amt), currency: pool.currency, occurred_at: nowIso(), created_by: 'Operador', campaign_id: target.campaign_id, idempotency_key: `${ik}-in`, notes: reason },
      { id: `led-${crypto.randomUUID().slice(0, 8)}`, pool_id: pool.id, workspace_id: pool.workspace_id, entry_type: 'transfer_out', amount: decReq(-amt), currency: pool.currency, occurred_at: nowIso(), created_by: 'Operador', campaign_id: src.campaign_id, idempotency_key: `${ik}-out`, notes: reason },
    )
    this.saveStateToDisk()
    return { ok: true }
  }

  release(allocId: string, body: Record<string, unknown>): { ok: true } {
    if (this.applied(body)) return { ok: true }
    const src = this.campAllocs.find((a) => a.id === allocId)
    if (!src) throw new Error('Campanha alocada não encontrada.')
    const amt = this.num(body.amount, 'Valor liberado')
    if (amt > Number(src.allocated_amount)) throw new Error('Valor maior que o saldo alocado.')
    src.allocated_amount = decReq(Number(src.allocated_amount) - amt)
    const plan = this.plans.find((p) => p.id === src.budget_plan_id)!
    const pool = this.pools.find((p) => p.id === plan.budget_pool_id)!
    this.ledger.unshift({
      id: `led-${crypto.randomUUID().slice(0, 8)}`,
      pool_id: pool.id,
      workspace_id: pool.workspace_id,
      entry_type: 'released',
      amount: decReq(-amt),
      currency: pool.currency,
      occurred_at: nowIso(),
      created_by: 'Operador',
      campaign_id: src.campaign_id,
      idempotency_key: String(body.idempotency_key || crypto.randomUUID()),
      notes: String(body.reason || 'Liberação de verba'),
    })
    this.saveStateToDisk()
    return { ok: true }
  }

  getSummary(workspaceId?: string, poolId?: string): Record<string, unknown> {
    const targetPools = this.pools.filter((p) => {
      if (p.status === 'archived') return false
      if (workspaceId && p.workspace_id !== workspaceId) return false
      if (poolId && p.id !== poolId) return false
      return true
    })
    const poolsOut = targetPools.map((pool) => {
      const approved = this.plans.filter((p) => p.budget_pool_id === pool.id && p.status === 'approved').sort((a, b) => b.version - a.version)[0]
      const campAllocList = approved ? this.campAllocs.filter((a) => a.budget_plan_id === approved.id) : []
      const funded = Number(pool.total_amount)
      const planned = approved ? Number(approved.total_allocated) : 0
      const allocated = campAllocList.reduce((s, a) => s + Number(a.allocated_amount), 0)
      const reserved = campAllocList.reduce((s, a) => s + Number(a.reserved_amount), 0)
      const effectiveSpend = campAllocList.reduce(
        (s, a) => s + this.spends.filter((sp) => sp.campaign_allocation_id === a.id).reduce((acc, x) => acc + Number(x.amount), 0),
        0,
      )
      const overCampaigns: string[] = []
      const campaigns = campAllocList.map((a) => {
        const sub = this.adAllocs.filter((x) => x.campaign_allocation_id === a.id).reduce((s, x) => s + Number(x.allocated_amount), 0)
        const sp = this.spends.filter((x) => x.campaign_allocation_id === a.id).reduce((s, x) => s + Number(x.amount), 0)
        const allocNum = Number(a.allocated_amount)
        const over = sp > allocNum + 0.001
        if (over) overCampaigns.push(a.campaign_id)
        return {
          campaign_id: a.campaign_id,
          campaign_name: a.campaign_id,
          allocated_amount: decReq(allocNum),
          suballocated_amount: decReq(sub),
          unsuballocated_amount: decReq(Math.max(0, allocNum - sub)),
          effective_spend: decReq(sp),
          remaining_balance: decReq(allocNum - sp),
          percent_consumed: allocNum > 0 ? decReq((sp / allocNum) * 100) : null,
          currency: a.currency,
          over_allocation: over,
          pacing: {
            status: allocNum > 0 ? (over ? 'acima_do_limite' : 'normal') : 'indisponivel',
            pacing_percent: allocNum > 0 ? decReq((sp / allocNum) * 100) : null,
            projected_spend: null,
            projected_over_allocation: null,
          },
        }
      })
      return {
        pool_id: pool.id,
        name: pool.name,
        currency: pool.currency,
        funded_amount: decReq(funded),
        planned_amount: decReq(planned),
        allocated_amount: decReq(allocated),
        reserved_amount: decReq(reserved),
        unplanned_amount: decReq(Math.max(0, funded - planned)),
        effective_spend: decReq(effectiveSpend),
        remaining_balance: decReq(funded - effectiveSpend),
        has_approved_plan: Boolean(approved),
        over_allocation_campaigns: overCampaigns,
        campaigns,
      }
    })
    return { as_of: nowIso(), pools: poolsOut }
  }
}

export const budgetStore = new BudgetStore({
  stateFile: process.env.BUDGET_STATE_FILE ?? path.resolve(process.cwd(), 'data/budget-state.json'),
})

export function buildAllocationRecommendation(
  snapshot: StoreSnapshot,
  params: { envelope_amount?: string; test_reserve_percent?: string; currency_code?: string },
): Record<string, unknown> {
  const envelope = Math.max(0, Number(String(params.envelope_amount ?? '0').replace(',', '.')) || 0)
  const reservePct = Math.max(0, Math.min(50, Number(String(params.test_reserve_percent ?? '10').replace(',', '.')) || 0))
  const reserveAmt = round2(envelope * (reservePct / 100))
  const distributable = Math.max(0, round2(envelope - reserveAmt))
  const currency = String(params.currency_code || 'BRL').toUpperCase().slice(0, 3)

  const campRows = pickCampaignSpendRows(snapshot)
  const agg = new Map<string, { spend: number; rev: number }>()
  if (campRows.length > 0) {
    for (const r of campRows) {
      const c = agg.get(r.campaign) ?? { spend: 0, rev: 0 }
      c.spend += r.spend
      c.rev += r.revenue
      agg.set(r.campaign, c)
    }
  } else {
    for (const r of snapshot.adsRows) {
      const c = agg.get(r.campaign) ?? { spend: 0, rev: 0 }
      c.spend += r.spend
      c.rev += r.attributed_revenue
      agg.set(r.campaign, c)
    }
  }

  const scored = [...agg.entries()]
    .map(([name, v]) => {
      const roas = v.spend > 0 ? v.rev / v.spend : 0
      const acos = v.rev > 0 ? (v.spend / v.rev) * 100 : null
      const mediaMargin = v.rev - v.spend
      const score = Math.max(0, mediaMargin > 0 ? mediaMargin * Math.min(roas, 10) : 0)
      return { name, spend: v.spend, rev: v.rev, roas, acos, mediaMargin, score }
    })
    .sort((a, b) => b.score - a.score)

  const totalScore = scored.reduce((s, c) => s + c.score, 0)
  const eligible = scored.filter((c) => c.score > 0).length
  const items = scored.map((c) => {
    const suggested = totalScore > 0 && c.score > 0 ? round2((c.score / totalScore) * distributable) : 0
    const verdict =
      c.rev <= 0 && c.spend > 0
        ? 'reduce_or_pause'
        : c.roas >= 6
          ? 'scale'
          : c.roas >= 3
            ? 'maintain'
            : 'reduce_or_pause'
    return {
      campaign_id: c.name,
      campaign_name: c.name,
      origin: campRows.length > 0 ? 'ml_campaigns' : 'ml_ads',
      current_spend: decReq(c.spend),
      attributed_revenue: decReq(c.rev),
      acos_percent: dec(c.acos),
      roas: c.spend > 0 ? decReq(c.roas) : null,
      contribution_after_ads: null,
      score: decReq(c.score),
      score_basis: 'media_gross_not_profit',
      current_allocated: null,
      effective_spend_recorded: null,
      suggested_amount: decReq(suggested),
      suggested_delta_vs_allocated: null,
      verdict,
      action:
        verdict === 'scale'
          ? 'Aumentar verba gradualmente'
          : verdict === 'maintain'
            ? 'Manter verba atual'
            : 'Revisar ou reduzir',
    }
  })

  return {
    status: items.length > 0 ? 'ok' : 'empty',
    currency_code: currency,
    calculated_at: nowIso(),
    envelope_amount: decReq(envelope),
    test_reserve_percent: decReq(reservePct),
    test_reserve_amount: decReq(reserveAmt),
    distributable_amount: decReq(distributable),
    suggested_total: decReq(items.reduce((s, i) => s + Number(i.suggested_amount), 0)),
    campaigns_considered: items.length,
    campaigns_eligible: eligible,
    warnings:
      items.length === 0
        ? ['Importe relatórios de Product Ads ou Campanhas para calcular a alocação sugerida.']
        : ['A pontuação usa receita atribuída menos gasto: não é lucro. O limite pela margem está em CPC e ROAS.'],
    items,
  }
}

export function buildIntelligenceSkills() {
  return {
    skills: [
      {
        skill_id: 'data_quality',
        name: 'Qualidade e lacunas da base',
        roles: ['qualidade_dados'],
        tools: ['reconciliation'],
        instructions: 'Objetivo: verificar cobertura de datas, lotes ativos e dados pendentes (CMV, impostos e Ads).',
      },
      {
        skill_id: 'sales_diagnosis',
        name: 'Diagnóstico de vendas e cancelamentos',
        roles: ['analista'],
        tools: ['summary', 'business_intelligence'],
        instructions: 'Objetivo: separar Bruto ML, cancelamentos, devoluções e faturamento líquido por período.',
      },
      {
        skill_id: 'ads_efficiency',
        name: 'Eficiência de Product Ads',
        roles: ['diagnostico_ads'],
        tools: ['cpc', 'ads_intelligence'],
        instructions: 'Objetivo: identificar cliques sem venda, campanhas acima do ACOS máximo e oportunidades de escala.',
      },
      {
        skill_id: 'demand_forecast',
        name: 'Projeção de ritmo mensal',
        roles: ['previsao'],
        tools: ['summary'],
        instructions: 'Objetivo: acompanhar run-rate diário e sinalizar quando o histórico é curto para previsão sazonal.',
      },
    ],
  }
}
