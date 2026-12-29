import { preserveUnreadable, reportSaveFailure } from './localFile'
import { stateChanged } from './stateEvents'
import { ACCOUNT_LIMIT, NO_ADS_SETTINGS, type AdsSettingsView } from './adsSettings'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  type ReportColumns,
  normalizeListingTier,
  normalizeLogisticType,
  parseMlReport,
  ratioStr,
  round2,
  str2,
  str4,
  type AdsIdleRow,
  type AdsRow,
  type AdsSalesRow,
  type BusinessRow,
  type CampaignPlacementRow,
  type CampaignSummaryRow,
  type Hints,
  type ListingPerfRow,
  type MlListingTier,
  type MlLogisticType,
  type ParsedReport,
  type PromoRecRow,
  type ReportKind,
  type SaleProblemRow,
  type SalesLine,
  type TopSalesRow,
  type TrafficRow,
} from './mlParsers'
import {
  catalogStore as defaultCatalogStore,
  normalizeMlbCode,
  type CatalogMatchStatus,
  type CatalogOrigin,
  type CatalogStore,
} from './catalogStore'
import { CostBook, adsMargins, costGap, digits as costDigits, summarize, type Summary } from './costs'
import { tacosParts, accountAds, campaignWeeks, distinctPeriods, periodFits, periodWeek, planOverlap, type AccountAds, type Period } from './adsPeriods'
import { buildAdjustmentPlan, type Adjustment } from './adsTuning'
import type { MonthlyAdjustment, PlanningStore } from './planningStore'
import { daysOfStock, type MetricSnapshot } from './stats'

export type BatchRecord = {
  batch_id: string
  dataset_type: ReportKind
  label: string
  file_name: string
  file_hash: string
  sheet: string
  period_start: string | null
  period_end: string | null
  period_source: 'file' | 'informed' | 'file_name' | 'data'
  rows_read: number
  rows_valid: number
  rows_quarantined: number
  status: 'active' | 'rolled_back' | 'superseded'
  created_at: string
  rolled_back_at: string | null
  rollback_reason: string | null
  traffic_grain?: 'day' | 'month'
  listing_sold_only?: boolean
  periods: Array<{ from: string; to: string }>
  /** Colunas lidas: comparadas com as do próximo arquivo do mesmo tipo. */
  columns_read?: string[]
  columns?: ReportColumns
}

export type StoreEvent = {
  type: 'import.committed' | 'import.rolled_back'
  batch_id: string
  kind: ReportKind
  timestamp: string
}

type StoreListener = (event: StoreEvent) => void

const MONTHS_PT = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

const MONTHS_SHORT_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

const STATUS_LABELS_PT: Record<string, string> = {
  entregue: 'Entregue / Concluída',
  cancelada: 'Cancelada',
  devolvida: 'Devolvida / Reembolsada',
  outro: 'Em andamento / Outro',
}

function nowIso(): string {
  return new Date().toISOString()
}

function daysBetweenInclusive(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0
  return Math.floor((b - a) / 86_400_000) + 1
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-')
  const idx = Number(m) - 1
  if (!y || idx < 0 || idx > 11) return ym
  return `${MONTHS_PT[idx]} de ${y}`
}

function fmtBrMoney(v: number): string {
  return `R$ ${round2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fmtBrPct(v: number): string {
  return `${round2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
}

function fmtBrDate(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso
}

function monthShortLabel(ym: string): string {
  const [y, m] = ym.split('-')
  const idx = Number(m) - 1
  if (!y || idx < 0 || idx > 11) return ym
  return `${MONTHS_SHORT_PT[idx]}/${y.slice(2)}`
}

function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return 30
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function prevMonthKey(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  if (m === 1) return `${y - 1}-12`
  return `${y}-${String(m - 1).padStart(2, '0')}`
}

function monthBounds(ym: string): { from: string; to: string; days: number } {
  const d = daysInMonth(ym)
  return { from: `${ym}-01`, to: `${ym}-${String(d).padStart(2, '0')}`, days: d }
}

function rangesOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  return aFrom <= bTo && bFrom <= aTo
}

const shiftDate = (iso: string, delta: number): string => {
  const dt = new Date(`${iso}T12:00:00Z`)
  dt.setUTCDate(dt.getUTCDate() + delta)
  return dt.toISOString().slice(0, 10)
}

function weekStartMonday(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`)
  const dow = dt.getUTCDay() // 0 Sun..6 Sat
  const shift = dow === 0 ? -6 : 1 - dow
  dt.setUTCDate(dt.getUTCDate() + shift)
  return dt.toISOString().slice(0, 10)
}

function wilsonCiPct(successes: number, trials: number): [string | null, string | null] {
  if (trials <= 0) return [null, null]
  const z = 1.96
  const p = Math.max(0, Math.min(1, successes / trials))
  const denom = 1 + (z * z) / trials
  const center = (p + (z * z) / (2 * trials)) / denom
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * trials)) / trials)) / denom
  const low = Math.max(0, (center - half) * 100)
  const high = Math.min(100, (center + half) * 100)
  return [str2(low), str2(high)]
}

function pctChange(curr: number, prev: number): string | null {
  if (!Number.isFinite(curr) || !Number.isFinite(prev) || prev === 0) return null
  return str2(((curr - prev) / Math.abs(prev)) * 100)
}

function ppChange(curr: number | null, prev: number | null): string | null {
  if (curr === null || prev === null) return null
  return str2(curr - prev)
}

function normalizeText(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function isCancelledOrReturned(status: SalesLine['status_norm']): boolean {
  return status === 'cancelada' || status === 'devolvida'
}

// --- Store state (memória + persistência local dos lotes publicados) ---

type MlStorePersistedState = {
  version?: unknown
  store_version?: unknown
  batches?: unknown
  salesLines?: unknown
  trafficRows?: unknown
  listingPerfRows?: unknown
  businessRows?: unknown
  adsRows?: unknown
  campaignSummaryRows?: unknown
  campaignPlacementRows?: unknown
  adsSalesRows?: unknown
  topSalesRows?: unknown
  promoRecRows?: unknown
  adsIdleRows?: unknown
  saleProblemRows?: unknown
}

/** Relatórios que o Mercado Ads exporta por dia, semana, mês ou total: cada um guarda um único recorte por data. */
const ADS_KINDS = ['ml_ads', 'ml_ads_sales', 'ml_campaigns', 'ml_campaign_summary'] as const
type AdsKind = (typeof ADS_KINDS)[number]
type AdsPeriodRow = AdsRow | AdsSalesRow | CampaignPlacementRow | CampaignSummaryRow

const isAdsKind = (kind: string): kind is AdsKind => (ADS_KINDS as readonly string[]).includes(kind)
const periodId = (p: Period) => `${p.from}|${p.to}`
const periodOf = (row: AdsPeriodRow): Period =>
  'week_from' in row ? { from: row.week_from, to: row.week_to } : { from: row.period_start, to: row.period_end }
const parsedAdsRows = (parsed: ParsedReport): AdsPeriodRow[] =>
  parsed.ads_rows ?? parsed.ads_sales_rows ?? parsed.campaign_placement_rows ?? parsed.campaign_summary_rows ?? []
/** Fora do intervalo não vira zero: diz qual recorte existe e como exportar. */
const coarseAdsNote = (coarse: Period[]) =>
  coarse.length === 0 ? null : `Há relatório de Ads de ${coarse.slice(0, 2).map((p) => `${fmtBrDate(p.from)} a ${fmtBrDate(p.to)}`).join(' e ')}, agrupado de um jeito que não separa este período. Exporte o Relatório de campanha por dia para analisar qualquer intervalo.`

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item),
  )
}

export class MlStore {
  private batches: BatchRecord[] = []
  private salesLines: SalesLine[] = []
  private trafficRows: TrafficRow[] = []
  private listingPerfRows: ListingPerfRow[] = []
  private businessRows: BusinessRow[] = []
  private adsRows: AdsRow[] = []
  private campaignSummaryRows: CampaignSummaryRow[] = []
  private campaignPlacementRows: CampaignPlacementRow[] = []
  private adsSalesRows: AdsSalesRow[] = []
  private topSalesRows: TopSalesRow[] = []
  private promoRecRows: PromoRecRow[] = []
  private adsIdleRows: AdsIdleRow[] = []
  private saleProblemRows: SaleProblemRow[] = []
  private listeners = new Set<StoreListener>()
  private version = 0
  private readonly stateFile: string | null

  constructor(options?: { stateFile?: string | null }) {
    this.stateFile = options?.stateFile ?? null
    if (this.stateFile) {
      this.loadStateFromDisk()
    }
  }

  /** Restaura os lotes já publicados (mesma regra do planningStore: arquivo corrompido é ignorado). */
  private loadStateFromDisk() {
    if (!this.stateFile) return
    try {
      if (!fs.existsSync(this.stateFile)) return
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf-8')) as MlStorePersistedState
      if (!parsed || typeof parsed !== 'object') return
      this.batches = asRecordArray(parsed.batches) as BatchRecord[]
      this.salesLines = asRecordArray(parsed.salesLines) as SalesLine[]
      this.trafficRows = asRecordArray(parsed.trafficRows) as TrafficRow[]
      this.listingPerfRows = asRecordArray(parsed.listingPerfRows) as ListingPerfRow[]
      this.businessRows = asRecordArray(parsed.businessRows) as BusinessRow[]
      this.adsRows = asRecordArray(parsed.adsRows) as AdsRow[]
      this.campaignSummaryRows = asRecordArray(parsed.campaignSummaryRows) as CampaignSummaryRow[]
      this.campaignPlacementRows = asRecordArray(parsed.campaignPlacementRows) as CampaignPlacementRow[]
      this.adsSalesRows = asRecordArray(parsed.adsSalesRows) as AdsSalesRow[]
      this.topSalesRows = asRecordArray(parsed.topSalesRows) as TopSalesRow[]
      this.promoRecRows = asRecordArray(parsed.promoRecRows) as PromoRecRow[]
      this.adsIdleRows = asRecordArray(parsed.adsIdleRows) as AdsIdleRow[]
      this.saleProblemRows = asRecordArray(parsed.saleProblemRows) as SaleProblemRow[]
      const storedVersion = Number(parsed.store_version)
      this.version = Number.isFinite(storedVersion) && storedVersion > 0 ? Math.trunc(storedVersion) : 0
      if (Number(parsed.version ?? 0) < 3) this.repairOlderState()
    } catch (err) {
      preserveUnreadable(this.stateFile, err)
    }
  }

  /**
   * Corrige lotes gravados por versões anteriores: receita direta/indireta trocada no Relatório de
   * campanha, visita do anúncio repetida em cada variação e recortes do mesmo período somados.
   */
  private repairOlderState(): void {
    if (this.campaignSummaryRows.some((r) => r.direct_revenue !== null) && this.campaignSummaryRows.every((r) => r.indirect_revenue === null)) {
      for (const r of this.campaignSummaryRows) {
        r.indirect_revenue = r.direct_revenue
        r.direct_revenue = r.indirect_revenue === null ? null : round2(r.revenue - r.indirect_revenue)
      }
    }
    const counted = new Set<string>()
    for (const r of this.listingPerfRows) {
      const key = `${r.batch_id}|${r.listing_id}`
      r.listing_visits ??= r.visits_unique
      if (counted.has(key)) r.visits_unique = null
      counted.add(key)
    }
    for (const kind of ADS_KINDS) {
      const oldestFirst = [...this.activeBatches(kind)].reverse()
      const byBatch = new Map(oldestFirst.map((b) => [b.batch_id, this.adsPeriodRows(kind).filter((r) => r.batch_id === b.batch_id)]))
      this.keepAdsRows(kind, () => false)
      const kept: BatchRecord[] = []
      for (const b of oldestFirst) {
        const rows = byBatch.get(b.batch_id) ?? []
        const plan = planOverlap(distinctPeriods(this.adsPeriodRows(kind), periodOf), distinctPeriods(rows, periodOf))
        const out = new Set([...plan.drop, ...plan.conflicts.map((c) => c.stored)].map(periodId))
        const conflicts = plan.conflicts.map((c) => c.stored)
        this.keepAdsRows(kind, (r) => !out.has(periodId(periodOf(r))) && !conflicts.some((c) => periodOf(r).from <= c.to && periodOf(r).to >= c.from))
        const skip = new Set(plan.skip.map(periodId))
        this.pushAdsRows(kind, rows.filter((r) => !skip.has(periodId(periodOf(r)))))
        kept.push(b)
      }
      for (const b of kept) this.syncBatchPeriods(b)
    }
  }

  private adsPeriodRows(kind: AdsKind): AdsPeriodRow[] {
    if (kind === 'ml_ads') return this.adsRows
    if (kind === 'ml_ads_sales') return this.adsSalesRows
    return kind === 'ml_campaigns' ? this.campaignPlacementRows : this.campaignSummaryRows
  }

  private keepAdsRows(kind: AdsKind, keep: (row: AdsPeriodRow) => boolean): void {
    if (kind === 'ml_ads') this.adsRows = this.adsRows.filter(keep)
    else if (kind === 'ml_ads_sales') this.adsSalesRows = this.adsSalesRows.filter(keep)
    else if (kind === 'ml_campaigns') this.campaignPlacementRows = this.campaignPlacementRows.filter(keep)
    else this.campaignSummaryRows = this.campaignSummaryRows.filter(keep)
  }

  private pushAdsRows(kind: AdsKind, rows: AdsPeriodRow[]): void {
    const target = this.adsPeriodRows(kind)
    for (const row of rows) target.push(row)
  }

  /** O lote passa a declarar só os períodos que ainda responde; sem nenhum, foi substituído. */
  private syncBatchPeriods(batch: BatchRecord): void {
    const left = distinctPeriods(this.adsPeriodRows(batch.dataset_type as AdsKind).filter((r) => r.batch_id === batch.batch_id), periodOf)
      .sort((a, b) => a.from.localeCompare(b.from))
    if (left.length === 0) {
      batch.status = 'superseded'
      this.adsIdleRows = this.adsIdleRows.filter((r) => r.batch_id !== batch.batch_id)
      return
    }
    batch.periods = left
    batch.period_start = left[0].from
    batch.period_end = left.map((p) => p.to).sort().at(-1)!
  }

  private saveStateToDisk() {
    if (!this.stateFile) return
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
      const payload = JSON.stringify({
        version: 3,
        saved_at: new Date().toISOString(),
        store_version: this.version,
        batches: this.batches,
        salesLines: this.salesLines,
        trafficRows: this.trafficRows,
        listingPerfRows: this.listingPerfRows,
        businessRows: this.businessRows,
        adsRows: this.adsRows,
        campaignSummaryRows: this.campaignSummaryRows,
        campaignPlacementRows: this.campaignPlacementRows,
        adsSalesRows: this.adsSalesRows,
        topSalesRows: this.topSalesRows,
        promoRecRows: this.promoRecRows,
        adsIdleRows: this.adsIdleRows,
        saleProblemRows: this.saleProblemRows,
      })
      const tmp = `${this.stateFile}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
      fs.writeFileSync(tmp, payload, 'utf-8')
      fs.renameSync(tmp, this.stateFile)
    } catch (err) {
      reportSaveFailure(this.stateFile, err)
    }
    stateChanged()
  }

  getPersistence(): string {
    return this.stateFile ? 'local-file' : 'in-memory'
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(event: StoreEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // Ignore disconnected SSE listeners
      }
    }
  }

  getVersion(): number {
    return this.version
  }

  getRawSalesLines(): readonly SalesLine[] {
    return this.salesLines
  }

  getRawTrafficRows(): readonly TrafficRow[] {
    return this.trafficRows
  }

  getRawListingPerfRows(): readonly ListingPerfRow[] {
    return this.listingPerfRows
  }

  getRawBusinessRows(): readonly BusinessRow[] {
    return this.businessRows
  }

  getRawAdsRows(): readonly AdsRow[] {
    return this.adsRows
  }

  getRawCampaignSummaryRows(): readonly CampaignSummaryRow[] {
    return this.campaignSummaryRows
  }

  getRawCampaignPlacementRows(): readonly CampaignPlacementRow[] {
    return this.campaignPlacementRows
  }

  getRawAdsSalesRows(): readonly AdsSalesRow[] {
    return this.adsSalesRows
  }

  getRawTopSalesRows(): readonly TopSalesRow[] {
    return this.topSalesRows
  }

  getRawPromoRecRows(): readonly PromoRecRow[] {
    return this.promoRecRows
  }

  private tacosPct(account: AccountAds, lines: readonly SalesLine[]): number | null {
    return tacosParts(account, lines, this.getDataRange().vendas).pct
  }

  /**
   * Campanha × período. Sem o relatório de campanhas, o de espaços traz gasto, receita e ROAS objetivo da mesma campanha;
   * o que só existe no primeiro (parcela de impressões, direta e indireta) fica nulo.
   */
  private campaignRows(): CampaignSummaryRow[] {
    if (this.campaignSummaryRows.length > 0 || this.campaignPlacementRows.length === 0) return this.campaignSummaryRows
    const byKey = new Map<string, CampaignSummaryRow>()
    for (const r of this.campaignPlacementRows) {
      const key = `${r.campaign}|${r.week_from}|${r.week_to}`
      const row = byKey.get(key)
      if (row) {
        row.impressions += r.impressions
        row.clicks += r.clicks
        row.spend += r.spend
        row.revenue += r.revenue
        row.orders = (row.orders ?? 0) + r.orders
      } else {
        byKey.set(key, {
          batch_id: r.batch_id, campaign: r.campaign, status: r.status, daily_budget: r.daily_budget, roas_target: r.roas_target, week_from: r.week_from, week_to: r.week_to,
          impressions: r.impressions, clicks: r.clicks, spend: r.spend, revenue: r.revenue, orders: r.orders, direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null,
          units: null, share_won: null, share_lost_budget: null, share_lost_rank: null, share_top_search: null, shares_note: 'Parcela de impressões só existe no relatório de campanhas.',
        })
      }
    }
    return [...byKey.values()]
  }

  private accountAds(from?: string | null, to?: string | null): AccountAds {
    return accountAds({ campaignSummaryRows: this.campaignSummaryRows, campaignPlacementRows: this.campaignPlacementRows, adsRows: this.adsRows }, from, to)
  }

  private adsCoverSales(account: AccountAds, lines: readonly SalesLine[]): boolean {
    return account.facts.length > 0 && lines.every((l) => account.days.has(l.order_date))
  }

  private activeBatches(kind?: ReportKind): BatchRecord[] {
    return this.batches.filter((b) => b.status === 'active' && (!kind || b.dataset_type === kind))
  }

  private findSameHashActive(hash: string, kind: ReportKind): BatchRecord | undefined {
    return this.batches.find((b) => b.status === 'active' && b.dataset_type === kind && b.file_hash === hash)
  }

  /** Colunas que o último arquivo do mesmo tipo trazia e este não: o indicador que depende delas fica sem dado. */
  private missingColumns(parsed: ParsedReport): string[] {
    const previous = [...this.activeBatches(parsed.detected)].sort((a, b) => b.created_at.localeCompare(a.created_at)).find((b) => b.columns_read)
    const key = (name: string) => normalizeText(name)
    const present = new Set((parsed.columns?.read ?? []).map(key))
    return parsed.columns ? (previous?.columns_read ?? []).filter((name) => !present.has(key(name))) : []
  }

  private analyzeChanges(parsed: ParsedReport): {
    changes: Record<string, unknown>
    blocking?: string
    supersedeBatchIds: string[]
  } {
    const sameFile = this.findSameHashActive(parsed.file_hash, parsed.detected)
    const supersedeBatchIds: string[] = []
    const existing = this.activeBatches(parsed.detected)

    if (parsed.detected === 'ml_sales') {
      const existingKeys = new Set(this.salesLines.map((l) => `${l.order_number}|${l.listing_id ?? ''}|${l.sku ?? ''}`))
      const incoming = parsed.sales_lines ?? []
      let newItems = 0
      let updatedItems = 0
      for (const line of incoming) {
        const key = `${line.order_number}|${line.listing_id ?? ''}|${line.sku ?? ''}`
        if (existingKeys.has(key)) updatedItems += 1
        else newItems += 1
      }
      return {
        changes: {
          new_items: newItems,
          updated_items: updatedItems,
          same_file_already_published: Boolean(sameFile),
          rule: 'Vendas são atualizadas por número de venda e anúncio. Publicar o mesmo arquivo de novo não duplica pedidos.',
        },
        supersedeBatchIds: sameFile ? [sameFile.batch_id] : [],
      }
    }

    if (isAdsKind(parsed.detected)) {
      if (sameFile) {
        return {
          changes: {
            already_published_same_period: true,
            same_file_already_published: true,
            rule: 'Este exato arquivo já está publicado; publicar novamente não duplica registros.',
          },
          supersedeBatchIds: [],
        }
      }
      const incoming = distinctPeriods(parsedAdsRows(parsed), periodOf)
      const plan = planOverlap(distinctPeriods(this.adsPeriodRows(parsed.detected), periodOf), incoming)
      const span = (periods: Period[]) => ({ from: periods.map((p) => p.from).sort()[0], to: periods.map((p) => p.to).sort().at(-1)! })
      const text = (p: Period) => `${fmtBrDate(p.from)} a ${fmtBrDate(p.to)}`
      const base = { same_file_already_published: false, replaces_periods: plan.drop.length ? [span(plan.drop)] : [], already_published_same_period: plan.drop.length > 0 }
      if (plan.conflicts.length > 0) {
        const c = plan.conflicts[0]
        return {
          changes: { ...base, conflicting_periods: plan.conflicts.map((x) => x.stored), rule: 'O mesmo gasto não pode entrar por dois recortes diferentes.' },
          blocking: `O arquivo traz ${text(c.incoming)} e já há dados de ${text(c.stored)} em outro recorte: juntar os dois contaria os dias em comum duas vezes. Exporte o relatório por dia cobrindo os dois períodos, ou reverta o lote anterior em Dados › Lotes.`,
          supersedeBatchIds: [],
        }
      }
      if (plan.skip.length > 0 && plan.skip.length === incoming.length) {
        return {
          changes: { ...base, skipped_periods: plan.skip, rule: 'Vale o recorte mais detalhado: dia, depois semana, mês e total.' },
          blocking: `Nada a publicar: ${text(span(plan.skip))} já está na base com mais detalhe. Este arquivo é o mesmo gasto agrupado em períodos maiores, e somar os dois duplicaria o valor.`,
          supersedeBatchIds: [],
        }
      }
      return {
        changes: {
          ...base,
          skipped_periods: plan.skip,
          rule: plan.drop.length
            ? `Substitui ${text(span(plan.drop))}, que estava com o mesmo detalhe ou menos. Dias fora desse trecho continuam na base.`
            : 'Os dados serão adicionados ao histórico sem sobreposição.',
        },
        supersedeBatchIds: [],
      }
    }

    if (parsed.detected === 'ml_sale_problems') {
      return {
        changes: {
          same_file_already_published: Boolean(sameFile),
          rule: 'Substitui os cancelamentos e reclamações das vendas feitas no período do arquivo; os de fora continuam.',
        },
        supersedeBatchIds: [],
      }
    }

    if (parsed.detected === 'ml_traffic') {
      const grain = parsed.traffic_grain ?? 'day'
      const replaces: Array<{ from: string; to: string }> = []
      for (const b of existing) {
        if ((b.traffic_grain ?? 'day') === grain && parsed.period && b.period_start && b.period_end) {
          if (rangesOverlap(parsed.period.from, parsed.period.to, b.period_start, b.period_end)) {
            replaces.push({ from: b.period_start, to: b.period_end })
            supersedeBatchIds.push(b.batch_id)
          }
        }
      }
      return {
        changes: {
          same_file_already_published: Boolean(sameFile),
          replaces_periods: replaces,
          rule:
            grain === 'day'
              ? 'Cada dia do desempenho dos produtos substitui o valor anterior da mesma data.'
              : 'Cada mês do desempenho dos produtos substitui o valor anterior do mesmo mês.',
        },
        supersedeBatchIds: sameFile ? [] : supersedeBatchIds,
      }
    }

    if (parsed.detected === 'ml_listing_performance') {
      const pFrom = parsed.period?.from
      const pTo = parsed.period?.to
      const replaces: Array<{ from: string; to: string }> = []
      for (const b of existing) {
        if (b.period_start === pFrom && b.period_end === pTo) {
          replaces.push({ from: b.period_start, to: b.period_end })
          supersedeBatchIds.push(b.batch_id)
        }
      }
      return {
        changes: {
          same_file_already_published: Boolean(sameFile),
          replaces_periods: replaces,
          rule: 'Desempenho das publicações é salvo por anúncio, variação e período exportado.',
        },
        supersedeBatchIds: sameFile ? [] : supersedeBatchIds,
      }
    }

    if (parsed.detected === 'ml_business_evolution') {
      for (const b of existing) {
        supersedeBatchIds.push(b.batch_id)
      }
      return {
        changes: {
          same_file_already_published: Boolean(sameFile),
          rule: 'Evolução do negócio substitui a fotografia anterior de meses, faixas de preço e tipos de comprador.',
        },
        supersedeBatchIds: sameFile ? [] : supersedeBatchIds,
      }
    }

    if (parsed.detected === 'ml_top_sales') {
      for (const b of existing) {
        supersedeBatchIds.push(b.batch_id)
      }
      return {
        changes: {
          same_file_already_published: Boolean(sameFile),
          rule: 'Top Vendas substitui o retrato anterior de estoque e ranking de vendas por SKU.',
        },
        supersedeBatchIds: sameFile ? [] : supersedeBatchIds,
      }
    }

    if (parsed.detected === 'ml_promo_recommendations') {
      for (const b of existing) {
        supersedeBatchIds.push(b.batch_id)
      }
      return {
        changes: {
          same_file_already_published: Boolean(sameFile),
          rule: 'Recomendações de promoções substitui a lista anterior de anúncios elegíveis.',
        },
        supersedeBatchIds: sameFile ? [] : supersedeBatchIds,
      }
    }

    return {
      changes: {
        same_file_already_published: Boolean(sameFile),
        rule: 'Pronto para publicar.',
      },
      supersedeBatchIds: [],
    }
  }

  private checkAgainstSales(parsed: ParsedReport): { days_compared: number; days_matching: number; message: string } | null {
    if (parsed.detected !== 'ml_traffic' || !parsed.traffic_rows?.length || this.salesLines.length === 0) {
      return null
    }
    const salesByDay = new Map<string, number>()
    for (const line of this.salesLines) {
      if (isCancelledOrReturned(line.status_norm)) continue
      salesByDay.set(line.order_date, (salesByDay.get(line.order_date) ?? 0) + (line.line_amount ?? 0))
    }
    const trafficDays = parsed.traffic_rows.filter((r) => r.grain === 'day' && r.gross !== null)
    let compared = 0
    let matching = 0
    for (const row of trafficDays) {
      if (!salesByDay.has(row.period_date)) continue
      compared += 1
      const sVal = salesByDay.get(row.period_date) ?? 0
      const tVal = row.gross ?? 0
      if (Math.abs(sVal - tVal) <= Math.max(5, tVal * 0.05)) matching += 1
    }
    if (compared === 0) {
      return {
        days_compared: 0,
        days_matching: 0,
        message: 'Ainda não há vendas no mesmo intervalo de dias para cruzar com as visitas.',
      }
    }
    return {
      days_compared: compared,
      days_matching: matching,
      message: `${matching} de ${compared} dias comparados com Vendas BR ficaram próximos (tolerância de 5%, pois Métricas inclui canceladas).`,
    }
  }

  private checkAgainstCampaigns(parsed: ParsedReport): {
    status: 'confere' | 'diverge' | 'sem_base'
    campaigns_compared: number
    campaigns_matching: number
    message: string
  } {
    if (parsed.detected !== 'ml_ads_sales' || !parsed.ads_sales_rows?.length || this.campaignSummaryRows.length === 0) {
      return {
        status: 'sem_base',
        campaigns_compared: 0,
        campaigns_matching: 0,
        message: 'Publique também o Relatório de campanha do mesmo período para conferir a receita atribuída por campanha.',
      }
    }
    const pFrom = parsed.period?.from
    const pTo = parsed.period?.to
    const campByName = new Map<string, number>()
    for (const row of this.campaignSummaryRows) {
      if (!periodFits(pFrom, pTo, row.week_from, row.week_to)) continue
      const k = normalizeText(row.campaign)
      campByName.set(k, (campByName.get(k) ?? 0) + row.revenue)
    }
    const adsByName = new Map<string, number>()
    for (const row of parsed.ads_sales_rows) {
      const k = normalizeText(row.campaign_name)
      adsByName.set(k, (adsByName.get(k) ?? 0) + row.revenue)
    }
    let compared = 0
    let matching = 0
    for (const [k, rev] of adsByName) {
      if (!campByName.has(k)) continue
      compared += 1
      const cRev = campByName.get(k) ?? 0
      if (Math.abs(rev - cRev) <= Math.max(1, cRev * 0.02)) matching += 1
    }
    if (compared === 0) {
      return {
        status: 'sem_base',
        campaigns_compared: 0,
        campaigns_matching: 0,
        message: 'Nenhuma campanha em comum no mesmo período para reconciliar.',
      }
    }
    const status = matching === compared ? 'confere' : 'diverge'
    return {
      status,
      campaigns_compared: compared,
      campaigns_matching: matching,
      message:
        status === 'confere'
          ? `Receita atribuída conferiu em ${matching} de ${compared} campanhas com o Relatório de campanha.`
          : `${matching} de ${compared} campanhas conferiram com o Relatório de campanha (pode haver diferença de janela de atribuição).`,
    }
  }

  private removeRowsForBatch(batchId: string): void {
    this.salesLines = this.salesLines.filter((r) => r.batch_id !== batchId)
    this.trafficRows = this.trafficRows.filter((r) => r.batch_id !== batchId)
    this.listingPerfRows = this.listingPerfRows.filter((r) => r.batch_id !== batchId)
    this.businessRows = this.businessRows.filter((r) => r.batch_id !== batchId)
    this.adsRows = this.adsRows.filter((r) => r.batch_id !== batchId)
    this.campaignSummaryRows = this.campaignSummaryRows.filter((r) => r.batch_id !== batchId)
    this.campaignPlacementRows = this.campaignPlacementRows.filter((r) => r.batch_id !== batchId)
    this.adsSalesRows = this.adsSalesRows.filter((r) => r.batch_id !== batchId)
    this.topSalesRows = this.topSalesRows.filter((r) => r.batch_id !== batchId)
    this.promoRecRows = this.promoRecRows.filter((r) => r.batch_id !== batchId)
    this.adsIdleRows = this.adsIdleRows.filter((r) => r.batch_id !== batchId)
    this.saleProblemRows = this.saleProblemRows.filter((r) => r.batch_id !== batchId)
  }

  private markSuperseded(batchId: string): void {
    const b = this.batches.find((x) => x.batch_id === batchId)
    if (b && b.status === 'active') {
      b.status = 'superseded'
    }
    this.removeRowsForBatch(batchId)
  }

  // --- Public upload API ---

  async previewReport(buffer: Buffer, fileName: string, hints: Hints = {}): Promise<Record<string, unknown>> {
    const parsed = await parseMlReport(buffer, fileName, hints)
    if (parsed.detected === null) {
      return {
        detected: null,
        recognized_as: parsed.recognized_as,
        recognized_status: parsed.recognized_status,
        message: parsed.message,
        supported: parsed.supported,
      }
    }

    const { changes, blocking } = this.analyzeChanges(parsed)
    const base: Record<string, unknown> = {
      detected: parsed.detected,
      label: parsed.label,
      label_description: parsed.label_description,
      period: parsed.period,
      period_source: parsed.period_source,
      needs: parsed.needs,
      rows_read: parsed.rows_read,
      rows_valid: parsed.rows_valid,
      rows_quarantined: parsed.rows_quarantined,
      rows_without_activity: parsed.rows_without_activity,
      quarantine_reasons: parsed.quarantine_reasons,
      warnings: parsed.warnings,
      columns: parsed.columns && { ...parsed.columns, missing: this.missingColumns(parsed) },
      changes,
      blocking,
      ...parsed.preview_stats,
    }

    if (parsed.detected === 'ml_traffic') {
      base.grain = parsed.traffic_grain ?? 'day'
      const check = this.checkAgainstSales(parsed)
      if (check) base.check_against_sales = check
    }
    if (parsed.detected === 'ml_ads_sales') {
      base.check_against_campaigns = this.checkAgainstCampaigns(parsed)
    }
    if (parsed.detected === 'ml_listing_performance') {
      base.sold_only = Boolean(parsed.listing_sold_only)
    }
    if (parsed.needs?.length) {
      base.message =
        'O relatório foi reconhecido, mas não traz o período no cabeçalho nem no nome do arquivo. Informe as datas para continuar.'
    }

    return base
  }

  async commitReport(
    buffer: Buffer,
    fileName: string,
    hints: Hints = {},
  ): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; detail: string }> {
    const parsed = await parseMlReport(buffer, fileName, hints)
    if (parsed.detected === null) {
      return { ok: false, status: 422, detail: parsed.message }
    }
    if (parsed.needs?.length) {
      return { ok: false, status: 422, detail: 'Informe o período do relatório antes de publicar.' }
    }

    const sameFile = this.findSameHashActive(parsed.file_hash, parsed.detected)
    if (sameFile) {
      return {
        ok: true,
        data: {
          batch_id: sameFile.batch_id,
          kind: sameFile.dataset_type,
          idempotent: true,
          rows_valid: sameFile.rows_valid,
          rows_quarantined: sameFile.rows_quarantined,
          period:
            sameFile.period_start && sameFile.period_end
              ? { from: sameFile.period_start, to: sameFile.period_end }
              : undefined,
          warnings: parsed.warnings,
        },
      }
    }

    const { blocking, supersedeBatchIds } = this.analyzeChanges(parsed)
    if (blocking) {
      return { ok: false, status: 422, detail: blocking }
    }

    const batchId = `batch-${parsed.detected.replace('ml_', '')}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`

    // Remove superseded batches first (same period / longer same month / snapshot)
    for (const oldId of supersedeBatchIds) {
      this.markSuperseded(oldId)
    }

    if (parsed.detected === 'ml_sales' && parsed.sales_lines) {
      const incomingKeys = new Set(parsed.sales_lines.map((l) => `${l.order_number}|${l.listing_id ?? ''}|${l.sku ?? ''}`))
      this.salesLines = this.salesLines.filter((l) => !incomingKeys.has(`${l.order_number}|${l.listing_id ?? ''}|${l.sku ?? ''}`))
      for (const row of parsed.sales_lines) {
        this.salesLines.push({ ...row, batch_id: batchId })
      }
    } else if (parsed.detected === 'ml_traffic' && parsed.traffic_rows) {
      const grain = parsed.traffic_grain ?? 'day'
      const incomingDates = new Set(parsed.traffic_rows.map((r) => `${grain}|${r.period_date}`))
      this.trafficRows = this.trafficRows.filter((r) => !incomingDates.has(`${r.grain}|${r.period_date}`))
      for (const row of parsed.traffic_rows) {
        this.trafficRows.push({ ...row, batch_id: batchId })
      }
    } else if (parsed.detected === 'ml_listing_performance' && parsed.listing_perf_rows) {
      const incomingKeys = new Set(
        parsed.listing_perf_rows.map((r) => `${r.period_start}|${r.period_end}|${r.listing_id}|${r.variation ?? ''}`),
      )
      this.listingPerfRows = this.listingPerfRows.filter(
        (r) => !incomingKeys.has(`${r.period_start}|${r.period_end}|${r.listing_id}|${r.variation ?? ''}`),
      )
      for (const row of parsed.listing_perf_rows) {
        this.listingPerfRows.push({ ...row, batch_id: batchId })
      }
    } else if (parsed.detected === 'ml_business_evolution' && parsed.business_rows) {
      this.businessRows = parsed.business_rows.map((row) => ({ ...row, batch_id: batchId }))
    } else if (isAdsKind(parsed.detected)) {
      const kind = parsed.detected
      const incoming = parsedAdsRows(parsed)
      const plan = planOverlap(distinctPeriods(this.adsPeriodRows(kind), periodOf), distinctPeriods(incoming, periodOf))
      const drop = new Set(plan.drop.map(periodId))
      const skip = new Set(plan.skip.map(periodId))
      this.keepAdsRows(kind, (r) => !drop.has(periodId(periodOf(r))))
      this.pushAdsRows(kind, incoming.filter((r) => !skip.has(periodId(periodOf(r)))).map((r) => ({ ...r, batch_id: batchId })))
      if (kind === 'ml_ads' && parsed.period) {
        const { from, to } = parsed.period
        this.adsIdleRows = this.adsIdleRows.filter((r) => r.period_end < from || r.period_start > to)
        for (const row of parsed.ads_idle_rows ?? []) this.adsIdleRows.push({ ...row, batch_id: batchId })
      }
      for (const b of this.activeBatches(kind)) this.syncBatchPeriods(b)
    } else if (parsed.detected === 'ml_sale_problems' && parsed.sale_problem_rows && parsed.period) {
      const { from, to } = parsed.period
      this.saleProblemRows = this.saleProblemRows.filter((r) => r.sale_date < from || r.sale_date > to)
      for (const row of parsed.sale_problem_rows) this.saleProblemRows.push({ ...row, batch_id: batchId })
      for (const b of this.activeBatches('ml_sale_problems')) {
        if (!this.saleProblemRows.some((r) => r.batch_id === b.batch_id)) b.status = 'superseded'
      }
    } else if (parsed.detected === 'ml_top_sales' && parsed.top_sales_rows) {
      this.topSalesRows = parsed.top_sales_rows.map((row) => ({ ...row, batch_id: batchId }))
    } else if (parsed.detected === 'ml_promo_recommendations' && parsed.promo_rec_rows) {
      this.promoRecRows = parsed.promo_rec_rows.map((row) => ({ ...row, batch_id: batchId }))
    }

    const record: BatchRecord = {
      batch_id: batchId,
      dataset_type: parsed.detected,
      label: parsed.label,
      file_name: parsed.file_name,
      file_hash: parsed.file_hash,
      columns_read: parsed.columns?.read,
      columns: parsed.columns,
      sheet: parsed.sheet,
      period_start: parsed.period?.from ?? null,
      period_end: parsed.period?.to ?? null,
      period_source: parsed.period_source,
      rows_read: parsed.rows_read,
      rows_valid: parsed.rows_valid,
      rows_quarantined: parsed.rows_quarantined,
      status: 'active',
      created_at: nowIso(),
      rolled_back_at: null,
      rollback_reason: null,
      traffic_grain: parsed.traffic_grain,
      listing_sold_only: parsed.listing_sold_only,
      periods: parsed.periods,
    }
    this.renameCampaigns()
    this.batches.unshift(record)
    if (isAdsKind(record.dataset_type) && this.adsPeriodRows(record.dataset_type).some((r) => r.batch_id === batchId)) this.syncBatchPeriods(record)
    this.version += 1
    this.saveStateToDisk()

    this.emit({
      type: 'import.committed',
      batch_id: batchId,
      kind: parsed.detected,
      timestamp: record.created_at,
    })

    return {
      ok: true,
      data: {
        batch_id: batchId,
        kind: parsed.detected,
        idempotent: false,
        rows_valid: parsed.rows_valid,
        rows_quarantined: parsed.rows_quarantined,
        period: parsed.period ?? undefined,
        warnings: parsed.warnings,
      },
    }
  }

  rollbackBatch(
    batchId: string,
    reason: string,
  ): { ok: true; batch: BatchRecord } | { ok: false; status: number; detail: string } {
    const found = this.batches.find((b) => b.batch_id === batchId)
    if (!found) {
      return { ok: false, status: 404, detail: 'Lote não encontrado.' }
    }
    if (found.status !== 'active') {
      return { ok: false, status: 422, detail: 'Este lote já foi revertido ou substituído.' }
    }
    this.removeRowsForBatch(batchId)
    found.status = 'rolled_back'
    found.rolled_back_at = nowIso()
    found.rollback_reason = reason || 'lote incorreto'
    this.version += 1
    this.saveStateToDisk()

    this.emit({
      type: 'import.rolled_back',
      batch_id: batchId,
      kind: found.dataset_type,
      timestamp: found.rolled_back_at,
    })

    return { ok: true, batch: found }
  }

  // --- Batches & data range ---

  getBatches(page = 1, pageSize = 25): Record<string, unknown> {
    const safePage = Math.max(1, page)
    const safeSize = Math.max(1, Math.min(200, pageSize))
    const total = this.batches.length
    const totalPages = Math.max(1, Math.ceil(total / safeSize))
    const start = (safePage - 1) * safeSize
    const items = this.batches.slice(start, start + safeSize).map((b) => ({
      batch_id: b.batch_id,
      dataset_type: b.dataset_type,
      label: b.label,
      file_name: b.file_name,
      status: b.status,
      rows_read: b.rows_read,
      rows_valid: b.rows_valid,
      rows_quarantined: b.rows_quarantined,
      period_start: b.period_start,
      period_end: b.period_end,
      created_at: b.created_at,
      rolled_back_at: b.rolled_back_at,
      rollback_reason: b.rollback_reason,
    }))
    const activeTypes = [...new Set(this.batches.filter((b) => b.status === 'active').map((b) => b.dataset_type))]
    return { items, active_types: activeTypes, total, page: safePage, page_size: safeSize, total_pages: totalPages }
  }

  hasAnyLive(): boolean {
    return this.activeBatches().length > 0
  }

  hasSales(): boolean {
    return this.salesLines.length > 0
  }

  hasAds(): boolean {
    return this.adsRows.length > 0
  }

  hasTraffic(): boolean {
    return this.trafficRows.length > 0
  }

  hasCampaignSummary(): boolean {
    return this.campaignSummaryRows.length > 0
  }

  hasListingPerf(): boolean {
    return this.listingPerfRows.length > 0
  }

  hasBusiness(): boolean {
    return this.businessRows.length > 0
  }

  hasTopSales(): boolean {
    return this.topSalesRows.length > 0
  }

  hasPromoRecommendations(): boolean {
    return this.promoRecRows.length > 0
  }

  getDataRange(): {
    vendas: { from: string; to: string } | null
    ads: Array<{ from: string; to: string }>
    all: { from: string; to: string } | null
  } {
    let salesFrom: string | null = null
    let salesTo: string | null = null
    let allFrom: string | null = null
    let allTo: string | null = null
    const pushDate = (d: string | null | undefined) => {
      if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return
      if (!allFrom || d < allFrom) allFrom = d
      if (!allTo || d > allTo) allTo = d
    }

    for (const l of this.salesLines) {
      if (!salesFrom || l.order_date < salesFrom) salesFrom = l.order_date
      if (!salesTo || l.order_date > salesTo) salesTo = l.order_date
      pushDate(l.order_date)
    }

    for (const r of this.adsRows) {
      pushDate(r.period_start)
      pushDate(r.period_end)
    }
    for (const r of this.campaignSummaryRows) {
      pushDate(r.week_from)
      pushDate(r.week_to)
    }
    for (const r of this.campaignPlacementRows) {
      pushDate(r.week_from)
      pushDate(r.week_to)
    }
    for (const r of this.trafficRows) {
      pushDate(r.period_date)
      if (r.grain === 'month') pushDate(monthBounds(r.period_date.slice(0, 7)).to)
    }
    for (const r of this.listingPerfRows) {
      pushDate(r.period_start)
      pushDate(r.period_end)
    }
    for (const r of this.businessRows) {
      pushDate(r.period_start)
      pushDate(r.period_end)
    }
    for (const r of this.topSalesRows) pushDate(r.captured_on)
    for (const r of this.promoRecRows) pushDate(r.captured_on)

    // Um intervalo por trecho contínuo medido, venha o relatório por dia, semana, mês ou total.
    const adsPeriods: Array<{ from: string; to: string }> = []
    for (const day of [...this.accountAds().days].sort()) {
      const last = adsPeriods.at(-1)
      if (last && shiftDate(last.to, 1) === day) last.to = day
      else adsPeriods.push({ from: day, to: day })
    }

    return {
      vendas: salesFrom && salesTo ? { from: salesFrom, to: salesTo } : null,
      ads: adsPeriods,
      all: allFrom && allTo ? { from: allFrom, to: allTo } : null,
    }
  }

  private costSource: (() => CostBook) | null = null
  private adsSettingsSource: () => AdsSettingsView = () => NO_ADS_SETTINGS

  private costs(): CostBook {
    return this.costSource?.() ?? new CostBook()
  }

  /** Custos informados pelo usuário entram em toda leitura feita sobre o retrato da base. */
  useCosts(source: () => CostBook): void {
    this.costSource = source
  }

  /** O que a pessoa informou sobre campanhas, marcas e limites. */
  useAdsSettings(source: () => AdsSettingsView): void {
    this.adsSettingsSource = source
    this.renameCampaigns()
  }

  /**
   * Campanha renomeada no Mercado Ads: o histórico do nome antigo passa a ser lido com o atual em todas as telas.
   * O nome do arquivo fica em `campaign_raw`, então desmarcar devolve a linha como veio.
   */
  renameCampaigns(): void {
    const { current } = this.adsSettingsSource().campaigns
    const rename = (row: { campaign: string | null; campaign_raw?: string }) => {
      const raw = row.campaign_raw ?? row.campaign
      if (raw === null) return
      const name = current.get(raw) ?? raw
      row.campaign = name
      if (name === raw) delete row.campaign_raw
      else row.campaign_raw = raw
    }
    for (const rows of [this.adsRows, this.campaignSummaryRows, this.campaignPlacementRows, this.adsIdleRows]) rows.forEach(rename)
    for (const row of this.adsSalesRows as Array<AdsSalesRow & { campaign_raw?: string }>) {
      const raw = row.campaign_raw ?? row.campaign_name
      const name = current.get(raw) ?? raw
      row.campaign_name = name
      if (name === raw) delete row.campaign_raw
      else row.campaign_raw = raw
    }
  }

  /** Nomes como vieram nos arquivos, com o último dia visto e os lotes em que aparecem. */
  campaignNames(): Array<{ name: string; current: string; last_seen: string | null; batches: Set<string> }> {
    const out = new Map<string, { name: string; current: string; last_seen: string | null; batches: Set<string> }>()
    const see = (row: { campaign?: string | null; campaign_name?: string; campaign_raw?: string; batch_id?: string }, last: string) => {
      const shown = row.campaign ?? row.campaign_name
      const name = row.campaign_raw ?? shown
      if (!name || !shown) return
      const e = out.get(name) ?? { name, current: shown, last_seen: null, batches: new Set<string>() }
      if (e.last_seen === null || last > e.last_seen) e.last_seen = last
      if (row.batch_id) e.batches.add(row.batch_id)
      out.set(name, e)
    }
    for (const r of this.campaignSummaryRows) see(r, r.week_to)
    for (const r of this.campaignPlacementRows) see(r, r.week_to)
    for (const r of this.adsRows) see(r, r.period_end)
    return [...out.values()].sort((a, b) => (b.last_seen ?? '').localeCompare(a.last_seen ?? '') || a.name.localeCompare(b.name, 'pt-BR'))
  }

  getStateSnapshot() {
    return {
      costs: this.costs(),
      brands: this.adsSettingsSource().brands,
      campaignInfo: this.adsSettingsSource().campaigns,
      version: this.version,
      batches: this.batches,
      activeBatches: this.activeBatches(),
      salesLines: this.salesLines,
      trafficRows: this.trafficRows,
      listingPerfRows: this.listingPerfRows,
      businessRows: this.businessRows,
      adsRows: this.adsRows,
      campaignSummaryRows: this.campaignSummaryRows,
      campaignPlacementRows: this.campaignPlacementRows,
      adsSalesRows: this.adsSalesRows,
      topSalesRows: this.topSalesRows,
      promoRecRows: this.promoRecRows,
      adsIdleRows: this.adsIdleRows,
      saleProblemRows: this.saleProblemRows,
      dataRange: this.getDataRange(),
    }
  }

  // --- Management Summary ---

  private computeMonthBreakdown(ym: string, adjustment?: MonthlyAdjustment | null): {
    month: string
    label: string
    source: 'ml_sales' | 'ml_business_evolution' | 'manual_adjustment' | 'unavailable'
    gross_ml: string | null
    net_valid: string | null
    net_pct: string | null
    cancelled_orders: number | null
    cancelled_amount: string | null
    cancelled_pct: string | null
    returned_orders: number | null
    returned_amount: string | null
    returned_pct: string | null
    orders_all: number | null
    orders_valid: number | null
    units_all: number | null
    units_valid: number | null
    price_per_unit: string | null
    omitted_cancels_returns: boolean
    adjusted: boolean
    adjustment_note: string | null
    note: string
  } {
    const lines = this.salesLines.filter((l) => l.order_month === ym)
    if (lines.length > 0) {
      const active = lines.filter((l) => !isCancelledOrReturned(l.status_norm))
      const cancelled = lines.filter((l) => l.status_norm === 'cancelada')
      const returned = lines.filter((l) => l.status_norm === 'devolvida')
      let grossMl = round2(lines.reduce((s, l) => s + (l.line_amount ?? 0), 0))
      let cancelledAmt = round2(cancelled.reduce((s, l) => s + (l.line_amount ?? 0), 0))
      let returnedAmt = round2(
        returned.reduce((s, l) => s + ((l.line_amount ?? 0) > 0 ? (l.line_amount ?? 0) : Math.abs(l.refund_amount ?? 0)), 0),
      )
      let cancelledOrders = new Set(cancelled.map((l) => l.order_number)).size
      let returnedOrders = new Set(returned.map((l) => l.order_number)).size
      const ordersAll = new Set(lines.map((l) => l.order_number)).size
      const unitsAll = Math.round(lines.reduce((s, l) => s + l.units, 0))
      let netValid = round2(active.reduce((s, l) => s + (l.line_amount ?? 0), 0))
      let ordersValid = new Set(active.map((l) => l.order_number)).size
      let unitsValid = Math.round(active.reduce((s, l) => s + l.units, 0))

      const hasAdj = Boolean(adjustment)
      if (adjustment) {
        if (adjustment.gross_ml !== null) grossMl = round2(adjustment.gross_ml)
        if (adjustment.cancelled_orders !== null) cancelledOrders = Math.round(adjustment.cancelled_orders)
        if (adjustment.cancelled_amount !== null) cancelledAmt = round2(adjustment.cancelled_amount)
        if (adjustment.returned_orders !== null) returnedOrders = Math.round(adjustment.returned_orders)
        if (adjustment.returned_amount !== null) returnedAmt = round2(adjustment.returned_amount)
        netValid = round2(Math.max(0, grossMl - cancelledAmt - returnedAmt))
        ordersValid = Math.max(0, ordersAll - cancelledOrders - returnedOrders)
        unitsValid = ordersAll > 0 ? Math.round((unitsAll * ordersValid) / ordersAll) : unitsAll
      }
      const ppu = unitsValid > 0 ? netValid / unitsValid : unitsAll > 0 ? grossMl / unitsAll : null
      return {
        month: ym,
        label: monthLabel(ym),
        source: 'ml_sales',
        gross_ml: str2(grossMl),
        net_valid: str2(netValid),
        net_pct: grossMl > 0 ? str2((netValid / grossMl) * 100) : null,
        cancelled_orders: cancelledOrders,
        cancelled_amount: str2(cancelledAmt),
        cancelled_pct: grossMl > 0 ? str2((cancelledAmt / grossMl) * 100) : null,
        returned_orders: returnedOrders,
        returned_amount: str2(returnedAmt),
        returned_pct: grossMl > 0 ? str2((returnedAmt / grossMl) * 100) : null,
        orders_all: ordersAll,
        orders_valid: ordersValid,
        units_all: unitsAll,
        units_valid: unitsValid,
        price_per_unit: ppu !== null ? str2(ppu) : null,
        omitted_cancels_returns: false,
        adjusted: hasAdj,
        adjustment_note: adjustment?.note ?? null,
        note: hasAdj
          ? `Ajuste manual aplicado${adjustment?.note ? ` (${adjustment.note})` : ''} sobre Vendas BR.`
          : 'Conciliação sobre Vendas BR: Vendas Brutas ML inclui canceladas e devolvidas; líquido exclui ambas.',
      }
    }

    const biz = this.businessRows.find((r) => r.row_kind === 'month' && r.label === ym)
    if (biz && (biz.gross !== null || adjustment?.gross_ml !== null)) {
      const grossMl = round2(adjustment?.gross_ml ?? biz.gross ?? 0)
      const allZeroOrNull =
        (biz.canceled_value ?? 0) === 0 &&
        (biz.returned_value ?? 0) === 0 &&
        (biz.canceled_count ?? 0) === 0 &&
        (biz.returned_count ?? 0) === 0
      const hasCancelReturnAdj = Boolean(
        adjustment &&
          (adjustment.cancelled_amount !== null ||
            adjustment.returned_amount !== null ||
            adjustment.cancelled_orders !== null ||
            adjustment.returned_orders !== null),
      )
      const omitted = !hasCancelReturnAdj && allZeroOrNull && grossMl > 0

      const cancelledOrders = adjustment?.cancelled_orders ?? Math.round(biz.canceled_count ?? 0)
      const returnedOrders = adjustment?.returned_orders ?? Math.round(biz.returned_count ?? 0)
      const cancelledAmt = omitted
        ? null
        : adjustment?.cancelled_amount !== null && adjustment?.cancelled_amount !== undefined
          ? round2(adjustment.cancelled_amount)
          : biz.canceled_value !== null
            ? round2(biz.canceled_value)
            : null
      const returnedAmt = omitted
        ? null
        : adjustment?.returned_amount !== null && adjustment?.returned_amount !== undefined
          ? round2(adjustment.returned_amount)
          : biz.returned_value !== null
            ? round2(biz.returned_value)
            : null
      const netValid =
        omitted || (cancelledAmt === null && returnedAmt === null)
          ? null
          : round2(Math.max(0, grossMl - (cancelledAmt ?? 0) - (returnedAmt ?? 0)))
      const ordersAll = Math.round(biz.sales_count ?? 0)
      const ordersValid = omitted ? ordersAll : Math.max(0, ordersAll - cancelledOrders - returnedOrders)
      const unitsAll = Math.round(biz.units ?? 0)
      const unitsValid = omitted
        ? unitsAll
        : ordersValid > 0 && ordersAll > 0
          ? Math.round((unitsAll * ordersValid) / ordersAll)
          : unitsAll
      const ppu = unitsAll > 0 ? grossMl / unitsAll : null
      return {
        month: ym,
        label: monthLabel(ym),
        source: 'ml_business_evolution',
        gross_ml: str2(grossMl),
        net_valid: netValid !== null ? str2(netValid) : null,
        net_pct: netValid !== null && grossMl > 0 ? str2((netValid / grossMl) * 100) : null,
        // Zerado pelo Mercado Livre é desconhecido, não zero.
        cancelled_orders: omitted ? null : cancelledOrders,
        cancelled_amount: cancelledAmt !== null ? str2(cancelledAmt) : null,
        cancelled_pct: cancelledAmt !== null && grossMl > 0 ? str2((cancelledAmt / grossMl) * 100) : null,
        returned_orders: omitted ? null : returnedOrders,
        returned_amount: returnedAmt !== null ? str2(returnedAmt) : null,
        returned_pct: returnedAmt !== null && grossMl > 0 ? str2((returnedAmt / grossMl) * 100) : null,
        orders_all: ordersAll,
        orders_valid: omitted ? null : ordersValid,
        units_all: unitsAll,
        units_valid: omitted ? null : unitsValid,
        price_per_unit: ppu !== null ? str2(ppu) : null,
        omitted_cancels_returns: omitted,
        adjusted: Boolean(adjustment),
        adjustment_note: adjustment?.note ?? null,
        note: omitted
          ? adjustment
            ? 'Cancelamentos e devoluções seguem não informados neste mês. Use "Editar ajuste" para informar os valores reais (ou 0 para confirmar zero).'
            : 'Evolução do Negócio trouxe cancelamentos e devoluções zerados/omitidos pelo ML neste mês. Use "Ajustar mês" para informar os valores reais ou importe Vendas BR.'
          : adjustment
            ? `Ajuste manual aplicado${adjustment.note ? ` (${adjustment.note})` : ''} sobre Evolução do Negócio.`
            : 'Conciliação via Evolução do Negócio (ML). Importe Vendas BR para detalhar pedido a pedido.',
      }
    }

    if (adjustment && adjustment.gross_ml !== null) {
      const grossMl = round2(adjustment.gross_ml)
      const cancelledOrders = adjustment.cancelled_orders !== null ? Math.round(adjustment.cancelled_orders) : null
      const returnedOrders = adjustment.returned_orders !== null ? Math.round(adjustment.returned_orders) : null
      const cancelledAmt = adjustment.cancelled_amount !== null ? round2(adjustment.cancelled_amount) : null
      const returnedAmt = adjustment.returned_amount !== null ? round2(adjustment.returned_amount) : null
      const netValid =
        cancelledAmt !== null || returnedAmt !== null
          ? round2(Math.max(0, grossMl - (cancelledAmt ?? 0) - (returnedAmt ?? 0)))
          : null
      return {
        month: ym,
        label: monthLabel(ym),
        source: 'manual_adjustment',
        gross_ml: str2(grossMl),
        net_valid: netValid !== null ? str2(netValid) : null,
        net_pct: netValid !== null && grossMl > 0 ? str2((netValid / grossMl) * 100) : null,
        cancelled_orders: cancelledOrders,
        cancelled_amount: cancelledAmt !== null ? str2(cancelledAmt) : null,
        cancelled_pct: cancelledAmt !== null && grossMl > 0 ? str2((cancelledAmt / grossMl) * 100) : null,
        returned_orders: returnedOrders,
        returned_amount: returnedAmt !== null ? str2(returnedAmt) : null,
        returned_pct: returnedAmt !== null && grossMl > 0 ? str2((returnedAmt / grossMl) * 100) : null,
        orders_all: null,
        orders_valid: null,
        units_all: null,
        units_valid: null,
        price_per_unit: null,
        omitted_cancels_returns: false,
        adjusted: true,
        adjustment_note: adjustment.note,
        note: `Ajuste manual aplicado${adjustment.note ? ` (${adjustment.note})` : ''}.`,
      }
    }

    return {
      month: ym,
      label: monthLabel(ym),
      source: 'unavailable',
      gross_ml: null,
      net_valid: null,
      net_pct: null,
      cancelled_orders: null,
      cancelled_amount: null,
      cancelled_pct: null,
      returned_orders: null,
      returned_amount: null,
      returned_pct: null,
      orders_all: null,
      orders_valid: null,
      units_all: null,
      units_valid: null,
      price_per_unit: null,
      omitted_cancels_returns: false,
      adjusted: false,
      adjustment_note: null,
      note: 'Sem base de Vendas BR ou Evolução do Negócio neste mês.',
    }
  }

  private getBreakdownMonths(planningStore?: PlanningStore): string[] {
    const set = new Set<string>()
    for (const l of this.salesLines) set.add(l.order_month)
    for (const r of this.businessRows) {
      if (r.row_kind === 'month' && /^\d{4}-\d{2}$/.test(r.label)) set.add(r.label)
    }
    if (planningStore) {
      for (const adj of planningStore.listMonthlyAdjustments()) {
        if (/^\d{4}-\d{2}$/.test(adj.month)) set.add(adj.month)
      }
    }
    return [...set].sort((a, b) => b.localeCompare(a))
  }

  getManagementSummary(
    periodFrom?: string | null,
    periodTo?: string | null,
    planningStore?: PlanningStore,
  ): Record<string, unknown> | null {
    if (
      this.salesLines.length === 0 &&
      this.adsRows.length === 0 &&
      this.businessRows.length === 0 &&
      this.campaignSummaryRows.length === 0 &&
      this.campaignPlacementRows.length === 0
    ) {
      return null
    }

    const range = this.getDataRange()
    let from: string
    let to: string
    let periodSource: 'escolhido' | 'mes_da_ultima_venda' = 'mes_da_ultima_venda'

    if (periodFrom && periodTo) {
      from = periodFrom
      to = periodTo
      periodSource = 'escolhido'
    } else if (range.vendas?.to) {
      const ym = range.vendas.to.slice(0, 7)
      const bounds = monthBounds(ym)
      from = bounds.from
      to = bounds.to
    } else if (range.ads.length > 0) {
      // Mês do último dia de Ads: o relatório pode cobrir vários meses, e a tela compara mês com mês.
      const bounds = monthBounds(range.ads[range.ads.length - 1].to.slice(0, 7))
      from = bounds.from
      to = bounds.to
    } else {
      const bizMonths = this.businessRows.filter((r) => r.row_kind === 'month' && /^\d{4}-\d{2}$/.test(r.label)).map((r) => r.label).sort()
      const ym = bizMonths[bizMonths.length - 1] ?? this.campaignSummaryRows[0]?.week_to.slice(0, 7) ?? new Date().toISOString().slice(0, 7)
      const bounds = monthBounds(ym)
      from = bounds.from
      to = bounds.to
    }

    const curDays = daysBetweenInclusive(from, to)
    const curYm = from.slice(0, 7)
    const prevYm = prevMonthKey(curYm)
    const prevBounds = this.previousMonthWindow(curYm, from, to)

    const salesIn = (f: string, t: string) => this.salesLines.filter((l) => l.order_date >= f && l.order_date <= t)
    const curSales = salesIn(from, to)
    const prevSales = salesIn(prevBounds.from, prevBounds.to)

    const aggSales = (lines: SalesLine[]) => {
      const active = lines.filter((l) => !isCancelledOrReturned(l.status_norm))
      const cancelled = lines.filter((l) => l.status_norm === 'cancelada')
      const returned = lines.filter((l) => l.status_norm === 'devolvida')
      const grossMl = lines.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const gross = active.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const cancelledAmount = cancelled.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const returnedAmount = returned.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const cancelledOrders = new Set(cancelled.map((l) => l.order_number)).size
      const returnedOrders = new Set(returned.map((l) => l.order_number)).size
      const ordersAll = new Set(lines.map((l) => l.order_number)).size
      const unitsAll = lines.reduce((s, l) => s + l.units, 0)
      const fees = active.reduce((s, l) => s + (l.sale_fee ?? 0), 0)
      const shipping = active.reduce((s, l) => s + (l.shipping_cost ?? 0), 0)
      const refunds = lines.reduce((s, l) => s + (l.refund_amount ?? 0), 0)
      const mlTotal = active.reduce((s, l) => s + (l.ml_total ?? ((l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0))), 0)
      const orders = new Set(active.map((l) => l.order_number)).size
      const units = active.reduce((s, l) => s + l.units, 0)
      const cancelledLines = cancelled.length + returned.length
      const cancelRate = ordersAll > 0 ? ((cancelledOrders + returnedOrders) / ordersAll) * 100 : null
      const ticket = orders > 0 ? gross / orders : null
      const pricePerUnit = unitsAll > 0 ? grossMl / unitsAll : null
      const feePct = gross > 0 ? (fees / gross) * 100 : null
      const shipPct = gross > 0 ? (shipping / gross) * 100 : null
      const repassePct = gross > 0 ? (mlTotal / gross) * 100 : null
      const daysCovered = new Set(lines.map((l) => l.order_date)).size
      const adSalesLines = active.filter((l) => l.ad_sale === true)
      const adKnown = active.some((l) => l.ad_sale !== null)
      const adRevenue = adKnown ? adSalesLines.reduce((s, l) => s + (l.line_amount ?? 0), 0) : null
      const adSharePct = adKnown && gross > 0 ? ((adRevenue ?? 0) / gross) * 100 : null
      return {
        grossMl,
        gross,
        cancelledAmount,
        returnedAmount,
        cancelledOrders,
        returnedOrders,
        ordersAll,
        unitsAll,
        pricePerUnit,
        fees,
        shipping,
        refunds,
        mlTotal,
        orders,
        units,
        cancelledLines,
        cancelRate,
        ticket,
        feePct,
        shipPct,
        repassePct,
        daysCovered,
        adRevenue,
        adSharePct,
      }
    }

    const cur = aggSales(curSales)
    const prev = aggSales(prevSales)
    const hasPrev = prevSales.length > 0

    // Ads aligned with current period
    const adsInPeriod = this.adsRows.filter((r) => periodFits(from, to, r.period_start, r.period_end))
    const account = this.accountAds(from, to)
    const adsSpend = account.facts.length > 0 ? account.spend : null
    const adsRev = account.facts.length > 0 ? account.revenue : null
    const acos = adsSpend !== null && adsRev !== null && adsRev > 0 ? (adsSpend / adsRev) * 100 : null
    const tacos = this.tacosPct(account, curSales)
    const adsAligned = adsSpend !== null && this.adsCoverSales(account, curSales)

    // Left after ads before product cost
    // Gasto que cobre só parte dos dias (ou nenhum) não fecha a conta "depois de Ads".
    const leftAfterAds = curSales.length > 0 && adsSpend !== null && adsAligned ? cur.mlTotal - adsSpend : null
    const leftAfterAdsPct = leftAfterAds !== null && cur.gross > 0 ? (leftAfterAds / cur.gross) * 100 : null

    // Weeks breakdown
    const weekMap = new Map<string, SalesLine[]>()
    for (const l of curSales) {
      if (isCancelledOrReturned(l.status_norm)) continue
      const ws = weekStartMonday(l.order_date)
      const list = weekMap.get(ws) ?? []
      list.push(l)
      weekMap.set(ws, list)
    }
    const weeks = [...weekMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ws, lines]) => {
        const g = lines.reduce((s, l) => s + (l.line_amount ?? 0), 0)
        const o = new Set(lines.map((l) => l.order_number)).size
        const d = new Set(lines.map((l) => l.order_date)).size
        return {
          week_start: ws,
          days: d,
          partial: d < 7,
          faturamento_bruto: str2(g),
          pedidos: String(o),
          ticket_medio: o > 0 ? str2(g / o) : null,
        }
      })

    // Top gains / drops by listing_id vs previous period
    const byListing = (lines: SalesLine[]) => {
      const m = new Map<string, { title: string | null; rev: number }>()
      for (const l of lines) {
        if (isCancelledOrReturned(l.status_norm)) continue
        const id = l.listing_id ?? l.sku ?? l.title ?? 'sem-id'
        const e = m.get(id) ?? { title: l.title, rev: 0 }
        e.rev += l.line_amount ?? 0
        if (!e.title && l.title) e.title = l.title
        m.set(id, e)
      }
      return m
    }
    const curByL = byListing(curSales)
    const prevByL = byListing(prevSales)
    const allIds = new Set([...curByL.keys(), ...prevByL.keys()])
    const movers = [...allIds].map((id) => {
      const c = curByL.get(id)?.rev ?? 0
      const p = prevByL.get(id)?.rev ?? 0
      return {
        listing_id: id,
        title: curByL.get(id)?.title ?? prevByL.get(id)?.title ?? null,
        current: str2(c),
        previous: str2(p),
        change_abs: str2(c - p),
        change_pct: p > 0 ? str2(((c - p) / p) * 100) : null,
        _diff: c - p,
      }
    })
    const gains = movers
      .filter((m) => m._diff > 0)
      .sort((a, b) => b._diff - a._diff)
      .slice(0, 5)
      .map(({ _diff: _, ...rest }) => rest)
    const drops = movers
      .filter((m) => m._diff < 0)
      .sort((a, b) => a._diff - b._diff)
      .slice(0, 5)
      .map(({ _diff: _, ...rest }) => rest)

    // Ads spend without sales (aggregated by listing_id to avoid duplicate listing rows across batches/weeks)
    const noSaleByListing = new Map<string, { listing_id: string; title: string | null; spend: number; clicks: number; orders: number; rev: number }>()
    for (const r of adsInPeriod) {
      const prevRow = noSaleByListing.get(r.ad_id) ?? {
        listing_id: r.ad_id,
        title: r.title,
        spend: 0,
        clicks: 0,
        orders: 0,
        rev: 0,
      }
      prevRow.title = prevRow.title ?? r.title
      prevRow.spend += r.spend
      prevRow.clicks += r.clicks
      prevRow.orders += r.total_orders
      prevRow.rev += r.attributed_revenue
      noSaleByListing.set(r.ad_id, prevRow)
    }
    const spendNoSale = [...noSaleByListing.values()]
      .filter((r) => r.spend > 0 && r.orders === 0 && r.rev === 0)
      .sort((a, b) => b.spend - a.spend)
    const spendNoSaleTotal = spendNoSale.reduce((s, r) => s + r.spend, 0)
    const minClicks = 25
    const judgedNoSale = spendNoSale.filter((r) => r.clicks >= minClicks)
    const judgedNoSaleTotal = judgedNoSale.reduce((s, r) => s + r.spend, 0)

    // Data gaps
    const dataGaps: Array<Record<string, unknown>> = []
    if (this.salesLines.length === 0) {
      dataGaps.push({
        id: 'vendas',
        title: 'Sem relatório de Vendas BR',
        detail: 'Importe a planilha de Vendas BR para calcular faturamento, repasse e evolução semanal.',
        blocks: 'Faturamento, pedidos, ticket e margem',
        view: 'import',
        action: 'Importar vendas',
        suggested_period: null,
      })
    }
    if (this.adsRows.length === 0) {
      dataGaps.push({
        id: 'ads',
        title: 'Sem relatório de Product Ads por anúncio',
        detail: 'Importe o relatório de anúncios patrocinados para medir ACOS, TACOS e gasto sem venda.',
        blocks: 'ACOS, TACOS e desperdício',
        view: 'import',
        action: 'Importar Ads',
        suggested_period: null,
      })
    }
    if (this.trafficRows.length === 0) {
      dataGaps.push({
        id: 'trafego',
        title: 'Sem relatório de Desempenho dos produtos',
        detail: 'Importe o relatório de visitas para acompanhar taxa de conversão e tendência da conta.',
        blocks: 'Visitas e conversão',
        view: 'import',
        action: 'Importar visitas',
        suggested_period: null,
      })
    }

    const actions: Array<Record<string, unknown>> = []
    if (judgedNoSale.length > 0) {
      actions.push({
        id: 'ads-waste',
        area: 'Publicidade',
        title: `Revisar ${judgedNoSale.length} anúncio(s) com gasto sem venda`,
        detail: `Total de ${fmtBrMoney(judgedNoSaleTotal)} investidos em anúncios com ${minClicks}+ cliques sem pedido atribuído.`,
        view: 'ads-intel',
      })
    }
    if (cur.cancelRate !== null && cur.cancelRate > 5) {
      actions.push({
        id: 'cancels',
        area: 'Operação',
        title: `Taxa de cancelamento/devolução em ${fmtBrPct(cur.cancelRate)}`,
        detail: 'Verifique motivos de cancelamento e devolução nos produtos com maior impacto.',
        view: 'queries',
      })
    }
    if (dataGaps.length > 0) {
      actions.push({
        id: 'gaps',
        area: 'Dados',
        title: `Completar ${dataGaps.length} fonte(s) pendente(s)`,
        detail: 'Envie as demais planilhas do Mercado Livre para desbloquear todos os indicadores.',
        view: 'import',
      })
    }

    const makeKpi = (
      currVal: number | null,
      prevVal: number | null,
      unit: string,
      isPp = false,
      asInt = false,
    ) => ({
      current: currVal === null ? null : asInt ? String(Math.round(currVal)) : str2(currVal),
      previous: !hasPrev || prevVal === null ? null : asInt ? String(Math.round(prevVal)) : str2(prevVal),
      unit,
      change_pct: isPp || !hasPrev || currVal === null || prevVal === null ? null : pctChange(currVal, prevVal),
      change_abs: !hasPrev || currVal === null || prevVal === null ? null : asInt ? String(Math.round(currVal - prevVal)) : str2(currVal - prevVal),
      change_pp: isPp && hasPrev ? ppChange(currVal, prevVal) : null,
    })

    const adsDays = [...account.days].sort()
    const adsFrom = adsDays[0] ?? null
    const adsTo = adsDays.at(-1) ?? null
    const daysCoveredAds = adsDays.length

    const curBd = curSales.length > 0 ? null : this.computeMonthBreakdown(curYm, planningStore?.getMonthlyAdjustment(curYm))
    const prevBd = prevSales.length > 0 ? null : this.computeMonthBreakdown(prevYm, planningStore?.getMonthlyAdjustment(prevYm))
    const effGrossMl = curSales.length ? cur.grossMl : curBd?.gross_ml ? Number(curBd.gross_ml) : null
    const effPrevGrossMl = prevSales.length ? prev.grossMl : prevBd?.gross_ml ? Number(prevBd.gross_ml) : null
    const effNet = curSales.length ? cur.gross : curBd?.net_valid ? Number(curBd.net_valid) : null
    const effPrevNet = prevSales.length ? prev.gross : prevBd?.net_valid ? Number(prevBd.net_valid) : null
    const effCancOrders = curSales.length ? cur.cancelledOrders : curBd && curBd.source !== 'unavailable' && !curBd.omitted_cancels_returns ? curBd.cancelled_orders : null
    const effPrevCancOrders = prevSales.length ? prev.cancelledOrders : prevBd && prevBd.source !== 'unavailable' && !prevBd.omitted_cancels_returns ? prevBd.cancelled_orders : null
    const effCancVal = curSales.length ? cur.cancelledAmount : curBd?.cancelled_amount ? Number(curBd.cancelled_amount) : null
    const effPrevCancVal = prevSales.length ? prev.cancelledAmount : prevBd?.cancelled_amount ? Number(prevBd.cancelled_amount) : null
    const effRetOrders = curSales.length ? cur.returnedOrders : curBd && curBd.source !== 'unavailable' && !curBd.omitted_cancels_returns ? curBd.returned_orders : null
    const effPrevRetOrders = prevSales.length ? prev.returnedOrders : prevBd && prevBd.source !== 'unavailable' && !prevBd.omitted_cancels_returns ? prevBd.returned_orders : null
    const effRetVal = curSales.length ? cur.returnedAmount : curBd?.returned_amount ? Number(curBd.returned_amount) : null
    const effPrevRetVal = prevSales.length ? prev.returnedAmount : prevBd?.returned_amount ? Number(prevBd.returned_amount) : null
    const effOrders = curSales.length ? cur.orders : curBd && curBd.source !== 'unavailable' ? curBd.orders_valid : null
    const effPrevOrders = prevSales.length ? prev.orders : prevBd && prevBd.source !== 'unavailable' ? prevBd.orders_valid : null
    const effUnitsAll = curSales.length ? cur.unitsAll : curBd && curBd.source !== 'unavailable' ? curBd.units_all : null
    const effPrevUnitsAll = prevSales.length ? prev.unitsAll : prevBd && prevBd.source !== 'unavailable' ? prevBd.units_all : null
    const effPpu = cur.pricePerUnit ?? (curBd?.price_per_unit ? Number(curBd.price_per_unit) : null)
    const effPrevPpu = prev.pricePerUnit ?? (prevBd?.price_per_unit ? Number(prevBd.price_per_unit) : null)
    const effTicket = cur.ticket ?? (effNet && effOrders && effOrders > 0 ? effNet / effOrders : null)
    const effPrevTicket = prev.ticket ?? (effPrevNet && effPrevOrders && effPrevOrders > 0 ? effPrevNet / effPrevOrders : null)
    const effCancelRate =
      cur.cancelRate ??
      (curBd && curBd.orders_all && curBd.cancelled_orders !== null && curBd.returned_orders !== null
        ? ((curBd.cancelled_orders + curBd.returned_orders) / curBd.orders_all) * 100
        : null)
    const effPrevCancelRate =
      prev.cancelRate ??
      (prevBd && prevBd.orders_all && prevBd.cancelled_orders !== null && prevBd.returned_orders !== null
        ? ((prevBd.cancelled_orders + prevBd.returned_orders) / prevBd.orders_all) * 100
        : null)
    const effHasPrev = hasPrev || (prevBd !== null && prevBd.source !== 'unavailable')
    const effTacos = tacos ?? (curSales.length === 0 && adsSpend !== null && effNet && effNet > 0 ? (adsSpend / effNet) * 100 : null)

    const makeEffKpi = (
      currVal: number | null,
      prevVal: number | null,
      unit: string,
      isPp = false,
      asInt = false,
    ) => ({
      current: currVal === null ? null : asInt ? String(Math.round(currVal)) : str2(currVal),
      previous: !effHasPrev || prevVal === null ? null : asInt ? String(Math.round(prevVal)) : str2(prevVal),
      unit,
      change_pct: isPp || !effHasPrev || currVal === null || prevVal === null ? null : pctChange(currVal, prevVal),
      change_abs: !effHasPrev || currVal === null || prevVal === null ? null : asInt ? String(Math.round(currVal - prevVal)) : str2(currVal - prevVal),
      change_pp: isPp && effHasPrev ? ppChange(currVal, prevVal) : null,
    })

    const costSum = summarize(curSales.filter((l) => !isCancelledOrReturned(l.status_norm)), this.costs())
    const costNote = costSum.units > 0 ? costGap(costSum) : null
    return {
      status: 'ok',
      period: { from, to, label: monthLabel(curYm), days: curDays },
      previous_period: { from: prevBounds.from, to: prevBounds.to, label: prevBounds.aligned ? prevBounds.label : monthLabel(prevYm), days: prevBounds.days },
      period_source: periodSource,
      kpis: {
        faturamento_bruto: makeEffKpi(effGrossMl, effPrevGrossMl, 'currency'),
        faturamento_liquido: makeEffKpi(effNet, effPrevNet, 'currency'),
        vendas_canceladas_qtd: makeEffKpi(effCancOrders, effPrevCancOrders, 'count', false, true),
        vendas_canceladas_valor: makeEffKpi(effCancVal, effPrevCancVal, 'currency'),
        vendas_devolvidas_qtd: makeEffKpi(effRetOrders, effPrevRetOrders, 'count', false, true),
        vendas_devolvidas_valor: makeEffKpi(effRetVal, effPrevRetVal, 'currency'),
        unidades_vendidas: makeEffKpi(effUnitsAll, effPrevUnitsAll, 'count', false, true),
        preco_medio_unidade: makeEffKpi(effPpu, effPrevPpu, 'currency'),
        pedidos: makeEffKpi(effOrders, effPrevOrders, 'count', false, true),
        ticket_medio: makeEffKpi(effTicket, effPrevTicket, 'currency'),
        tarifa_pct: makeKpi(cur.feePct, prev.feePct, 'percent', true),
        frete_pct: makeKpi(cur.shipPct, prev.shipPct, 'percent', true),
        cancelamento_pct: makeEffKpi(effCancelRate, effPrevCancelRate, 'percent', true),
        repasse_pct: makeKpi(cur.repassePct, prev.repassePct, 'percent', true),
        tacos: makeKpi(effTacos, null, 'percent', true),
        acos: makeKpi(acos, null, 'percent', true),
      },
      ml_breakdown: (() => {
        const adj = planningStore?.getMonthlyAdjustment(curYm)
        if (curSales.length > 0 && !adj) {
          const cancelledPct = cur.grossMl > 0 ? (cur.cancelledAmount / cur.grossMl) * 100 : null
          const returnedPct = cur.grossMl > 0 ? (cur.returnedAmount / cur.grossMl) * 100 : null
          const netPct = cur.grossMl > 0 ? (cur.gross / cur.grossMl) * 100 : null
          return {
            month: curYm,
            label: monthLabel(curYm),
            source: 'ml_sales',
            gross_ml: str2(cur.grossMl),
            net_valid: str2(cur.gross),
            net_pct: netPct !== null ? str2(netPct) : null,
            cancelled_orders: cur.cancelledOrders,
            cancelled_amount: str2(cur.cancelledAmount),
            cancelled_pct: cancelledPct !== null ? str2(cancelledPct) : null,
            returned_orders: cur.returnedOrders,
            returned_amount: str2(cur.returnedAmount),
            returned_pct: returnedPct !== null ? str2(returnedPct) : null,
            orders_all: cur.ordersAll,
            orders_valid: cur.orders,
            units_all: Math.round(cur.unitsAll),
            units_valid: Math.round(cur.units),
            // Acompanha as vendas líquidas no cartão: líquido ÷ unidades válidas.
            price_per_unit: cur.units > 0 ? str2(cur.gross / cur.units) : null,
            omitted_cancels_returns: false,
            adjusted: false,
            adjustment_note: null,
            note: 'Bruto ML inclui vendas canceladas e devolvidas. Canceladas, devolvidas e líquido (válido) são exibidos separadamente.',
          }
        }
        return this.computeMonthBreakdown(curYm, adj)
      })(),
      monthly_breakdown: this.getBreakdownMonths(planningStore).map((ym) =>
        this.computeMonthBreakdown(ym, planningStore?.getMonthlyAdjustment(ym)),
      ),
      ads: {
        spend: adsSpend !== null ? str2(adsSpend) : null,
        attributed_revenue: adsRev !== null ? str2(adsRev) : null,
        acos: acos !== null ? str2(acos) : null,
        tacos: tacos !== null ? str2(tacos) : null,
        aligned: adsAligned,
        coverage: adsFrom && adsTo ? { from: adsFrom, to: adsTo } : null,
        excluded_periods: account.coarse,
        source: account.source,
        note: coarseAdsNote(account.coarse),
      },
      margin: {
        repasse_ml: curSales.length ? str2(cur.mlTotal) : null,
        repasse_pct: cur.repassePct !== null ? str2(cur.repassePct) : null,
        left_after_ads_before_cost: leftAfterAds !== null ? str2(leftAfterAds) : null,
        left_after_ads_before_cost_pct: leftAfterAdsPct !== null ? str2(leftAfterAdsPct) : null,
        note: costNote ? `Repasse do Mercado Livre antes de imposto e produto. ${costNote}` : 'Repasse do Mercado Livre antes de imposto e produto. O lucro está em Custos e impacto.',
      },
      weeks,
      products: { gains, drops },
      spend_without_sales: spendNoSale.slice(0, 20).map((r) => ({
        listing_id: r.listing_id,
        title: r.title,
        spend: str2(r.spend),
        clicks: String(r.clicks),
        enough_clicks: r.clicks >= minClicks,
      })),
      spend_without_sales_status: adsInPeriod.length > 0 ? 'evaluated' : 'unavailable',
      spend_without_sales_reason: adsInPeriod.length > 0 ? null : 'Nenhum relatório de anúncios patrocinados cabe inteiro neste período. Exporte por mês ou por dia para ver por anúncio.',
      spend_without_sales_total: adsInPeriod.length > 0 ? str2(spendNoSaleTotal) : null,
      spend_without_sales_count: adsInPeriod.length > 0 ? spendNoSale.length : null,
      spend_without_sales_judged_total: adsInPeriod.length > 0 ? str2(judgedNoSaleTotal) : null,
      spend_without_sales_judged_count: adsInPeriod.length > 0 ? judgedNoSale.length : null,
      spend_without_sales_min_clicks: adsInPeriod.length > 0 ? String(minClicks) : null,
      budget: {
        month: curYm,
        totals: {
          budget: null,
          spend: adsSpend !== null ? str2(adsSpend) : null,
          projection:
            adsSpend !== null && daysCoveredAds > 0
              ? str2((adsSpend / daysCoveredAds) * daysInMonth(curYm))
              : null,
          pct_used: null,
          status: adsSpend !== null ? 'sem_orcamento' : 'sem_dados',
        },
        coverage: {
          days: daysCoveredAds,
          to: adsTo,
          complete: daysCoveredAds >= daysInMonth(curYm),
        },
      },
      actions,
      data_gaps: dataGaps,
      sales_scope: {
        current: {
          complete: cur.daysCovered >= Math.max(1, curDays - 2),
          days: curDays,
          days_covered: cur.daysCovered,
          head_missing: false,
          tail_missing: cur.daysCovered < curDays,
          holes: false,
          reference_failed: false,
          reasons: cur.daysCovered < curDays ? [`${cur.daysCovered} de ${curDays} dias com vendas registradas.`] : [],
        },
        previous: {
          complete: prev.daysCovered >= Math.max(1, prevBounds.days - 2),
          days: prevBounds.days,
          days_covered: prev.daysCovered,
          head_missing: false,
          tail_missing: prev.daysCovered < prevBounds.days,
          holes: false,
          reference_failed: false,
          reasons: [],
        },
      },
      comparison: {
        basis: 'soma',
        available: hasPrev,
        current_days: curDays,
        current_days_covered: cur.daysCovered,
      },
    }
  }

  // --- StoryView (Executive Story) ---

  /**
   * Mês em aberto compara com os mesmos dias do mês anterior: 21 dias contra 30 mostraria queda que é só calendário.
   */
  private previousMonthWindow(ym: string, from: string, to: string): { from: string; to: string; days: number; label: string; aligned: boolean } {
    const prevYm = prevMonthKey(ym)
    const prev = monthBounds(prevYm)
    const name = MONTHS_PT[Number(prevYm.slice(5, 7)) - 1] ?? prevYm
    const cur = monthBounds(ym)
    const last = this.getDataRange().vendas?.to ?? null
    const open = from === cur.from && to === cur.to && last !== null && last >= cur.from && last < cur.to
    if (!open) return { ...prev, label: name, aligned: false }
    const day = Math.min(Number(last.slice(8, 10)), prev.days)
    return { from: prev.from, to: `${prevYm}-${String(day).padStart(2, '0')}`, days: day, label: `1 a ${day} de ${name}`, aligned: true }
  }

  getStory(
    month?: string | null,
    opts?: { periodFrom?: string | null; periodTo?: string | null; planningStore?: PlanningStore },
  ): Record<string, unknown> | null {
    const planningStore = opts?.planningStore
    if (
      this.salesLines.length === 0 &&
      this.adsRows.length === 0 &&
      this.businessRows.length === 0 &&
      this.campaignPlacementRows.length === 0 &&
      this.campaignSummaryRows.length === 0
    ) {
      return null
    }

    const range = this.getDataRange()
    const bizLatestYm = this.businessRows
      .filter((r) => r.row_kind === 'month' && /^\d{4}-\d{2}$/.test(r.label))
      .map((r) => r.label)
      .sort()
      .slice(-1)[0]
    const periodHintYm = opts?.periodTo && /^\d{4}-\d{2}/.test(opts.periodTo) ? opts.periodTo.slice(0, 7) : null
    const targetMonth =
      month && /^\d{4}-\d{2}$/.test(month)
        ? month
        : periodHintYm ??
          range.vendas?.to?.slice(0, 7) ??
          range.ads[range.ads.length - 1]?.to.slice(0, 7) ??
          bizLatestYm ??
          new Date().toISOString().slice(0, 7)
    const bounds = monthBounds(targetMonth)
    const prevYm = prevMonthKey(targetMonth)
    const prevBounds = this.previousMonthWindow(targetMonth, bounds.from, bounds.to)

    const curSales = this.salesLines.filter((l) => l.order_date >= bounds.from && l.order_date <= bounds.to)
    const prevSales = this.salesLines.filter((l) => l.order_date >= prevBounds.from && l.order_date <= prevBounds.to)
    const activeCur = curSales.filter((l) => !isCancelledOrReturned(l.status_norm))
    const activePrev = prevSales.filter((l) => !isCancelledOrReturned(l.status_norm))

    const gross = activeCur.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    const fees = activeCur.reduce((s, l) => s + (l.sale_fee ?? 0), 0)
    const shipping = activeCur.reduce((s, l) => s + (l.shipping_cost ?? 0), 0)
    const mlTotal = activeCur.reduce((s, l) => s + (l.ml_total ?? ((l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0))), 0)
    const orders = new Set(activeCur.map((l) => l.order_number)).size
    const units = activeCur.reduce((s, l) => s + l.units, 0)
    const ticket = orders > 0 ? gross / orders : 0

    const prevGross = activePrev.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    const prevOrders = new Set(activePrev.map((l) => l.order_number)).size
    const prevUnits = activePrev.reduce((s, l) => s + l.units, 0)
    const prevTicket = prevOrders > 0 ? prevGross / prevOrders : 0
    const prevMlTotal = activePrev.reduce((s, l) => s + (l.ml_total ?? ((l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0))), 0)

    const repassePct = gross > 0 ? (mlTotal / gross) * 100 : null
    const prevRepassePct = prevGross > 0 ? (prevMlTotal / prevGross) * 100 : null

    const adsIn = this.adsRows.filter((r) => periodFits(bounds.from, bounds.to, r.period_start, r.period_end))
    const listingSpend = adsIn.reduce((s, r) => s + r.spend, 0)
    const listingRev = adsIn.reduce((s, r) => s + r.attributed_revenue, 0)
    const account = this.accountAds(bounds.from, bounds.to)
    const hasAds = account.facts.length > 0
    const adsSpend = account.spend
    const adsRev = account.revenue
    const acos = adsRev > 0 ? (adsSpend / adsRev) * 100 : null
    const tacos = this.tacosPct(account, curSales)

    const book = this.costs()
    const costSum = summarize(activeCur, book)
    const gap = activeCur.length > 0 ? costGap(costSum) : null
    const dec2 = (v: number | null) => (v !== null ? str2(v) : null)

    // Weeks
    const wMap = new Map<string, SalesLine[]>()
    for (const l of activeCur) {
      const ws = weekStartMonday(l.order_date)
      const list = wMap.get(ws) ?? []
      list.push(l)
      wMap.set(ws, list)
    }
    const weeks = [...wMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ws, lines]) => {
        const g = lines.reduce((s, l) => s + (l.line_amount ?? 0), 0)
        const o = new Set(lines.map((l) => l.order_number)).size
        const d = new Set(lines.map((l) => l.order_date)).size
        return {
          week_start: ws,
          days: d,
          partial: d < 7,
          faturamento_bruto: str2(g),
          pedidos: String(o),
          ticket_medio: o > 0 ? str2(g / o) : '0.00',
        }
      })

    // Pareto of ads spend vs attributed revenue
    const byAd = new Map<string, { spend: number; rev: number; clicks: number; orders: number; title: string | null }>()
    for (const r of adsIn) {
      const e = byAd.get(r.ad_id) ?? { spend: 0, rev: 0, clicks: 0, orders: 0, title: r.title }
      e.spend += r.spend
      e.rev += r.attributed_revenue
      e.clicks += r.clicks
      e.orders += r.total_orders
      byAd.set(r.ad_id, e)
    }
    const adsSorted = [...byAd.values()].sort((a, b) => b.rev - a.rev)
    let cumSpend = 0
    let cumRev = 0
    let marker90: { spend_pct: string; revenue_pct: string; listings: number } | null = null
    const points = adsSorted.map((a, idx) => {
      cumSpend += a.spend
      cumRev += a.rev
      const sp = listingSpend > 0 ? (cumSpend / listingSpend) * 100 : 0
      const rp = listingRev > 0 ? (cumRev / listingRev) * 100 : 0
      if (!marker90 && rp >= 90) {
        marker90 = { spend_pct: str2(sp), revenue_pct: str2(rp), listings: idx + 1 }
      }
      return { spend_pct: str2(sp), revenue_pct: str2(rp) }
    })
    const noSaleAds = adsSorted.filter((a) => a.spend > 0 && a.rev === 0)
    const noSaleSpend = noSaleAds.reduce((s, a) => s + a.spend, 0)
    const judgedAds = noSaleAds.filter((a) => a.clicks >= 25)
    const totalClicks = adsIn.reduce((s, r) => s + r.clicks, 0)
    const totalOrders = adsIn.reduce((s, r) => s + r.total_orders, 0)

    // Campaigns rollup
    const margins = adsMargins(this.getStateSnapshot(), bounds.from, bounds.to)
    const campMap = new Map<string, { spend: number; rev: number }>()
    for (const r of account.facts) {
      const e = campMap.get(r.campaign) ?? { spend: 0, rev: 0 }
      e.spend += r.spend
      e.rev += r.revenue
      campMap.set(r.campaign, e)
    }
    const campaigns = [...campMap.entries()]
      .sort((a, b) => b[1].spend - a[1].spend)
      .slice(0, 12)
      .map(([campaign, v]) => {
        const cAcos = v.rev > 0 ? (v.spend / v.rev) * 100 : null
        // Com custo informado, o limite é o da margem da campanha; sem ele, a referência geral.
        const limit = margins.campaigns.get(campaign)?.breakEven ?? null
        return {
          campaign,
          spend: str2(v.spend),
          acos: cAcos !== null ? str2(cAcos) : null,
          acos_max: limit !== null ? str2(limit) : null,
          action: cAcos === null ? 'acompanhar' : cAcos <= (limit !== null ? limit * 0.6 : 15) ? 'manter' : cAcos > (limit ?? 25) ? 'revisar' : 'acompanhar',
        }
      })

    // Volume / ticket decomposition
    const hasPrev = activePrev.length > 0 && prevOrders > 0 && prevTicket > 0
    const volumeEffect = hasPrev ? (orders - prevOrders) * prevTicket : 0
    const ticketEffect = hasPrev ? orders * (ticket - prevTicket) : 0
    const curUpo = orders > 0 ? units / orders : 0
    const prevUpo = prevOrders > 0 ? prevUnits / prevOrders : 0
    const curPpu = units > 0 ? gross / units : 0
    const prevPpu = prevUnits > 0 ? prevGross / prevUnits : 0

    // Top gains / drops
    const sumByListing = (lines: SalesLine[]) => {
      const m = new Map<string, { title: string; rev: number }>()
      for (const l of lines) {
        const id = l.listing_id ?? l.sku ?? l.title ?? 'sem-id'
        const e = m.get(id) ?? { title: l.title ?? id, rev: 0 }
        e.rev += l.line_amount ?? 0
        m.set(id, e)
      }
      return m
    }
    const curL = sumByListing(activeCur)
    const prevL = sumByListing(activePrev)
    const movers = [...new Set([...curL.keys(), ...prevL.keys()])].map((id) => {
      const c = curL.get(id)?.rev ?? 0
      const p = prevL.get(id)?.rev ?? 0
      return {
        listing_id: id,
        title: curL.get(id)?.title ?? prevL.get(id)?.title ?? id,
        current: str2(c),
        previous: str2(p),
        change_abs: str2(c - p),
        change_pct: p > 0 ? str2(((c - p) / p) * 100) : null,
        _d: c - p,
      }
    })
    const gains = movers.filter((m) => m._d > 0).sort((a, b) => b._d - a._d).slice(0, 5).map(({ _d: _, ...r }) => r)
    const drops = movers.filter((m) => m._d < 0).sort((a, b) => a._d - b._d).slice(0, 5).map(({ _d: _, ...r }) => r)

    const curDaysCovered = new Set(curSales.map((l) => l.order_date)).size
    const prevDaysCovered = new Set(prevSales.map((l) => l.order_date)).size
    const latestBatch = this.activeBatches()[0]
    // Mês em aberto sem dia faltando até a última venda está em dia com o calendário, não incompleto.
    const openUntil = prevBounds.aligned && range.vendas && curDaysCovered === Number(range.vendas.to.slice(8, 10)) ? range.vendas.to : null
    const dataAsOf = range.vendas?.to ?? range.ads[range.ads.length - 1]?.to ?? bounds.to

    // O lote importado por último pode ser o mais antigo no calendário: vale o maior período ativo.
    const lastDay = (kind: ReportKind) => this.activeBatches(kind).map((b) => b.period_end ?? '').sort().at(-1) || null
    const sources = [
      { id: 'vendas', label: 'Vendas', to: range.vendas?.to ?? null, imported_at: this.activeBatches('ml_sales')[0]?.created_at ?? null },
      { id: 'ads', label: 'Ads por anúncio', to: range.ads[range.ads.length - 1]?.to ?? null, imported_at: this.activeBatches('ml_ads')[0]?.created_at ?? null },
      { id: 'campanhas', label: 'Campanhas', to: lastDay('ml_campaign_summary'), imported_at: this.activeBatches('ml_campaign_summary')[0]?.created_at ?? null },
      { id: 'trafego', label: 'Visitas', to: lastDay('ml_traffic'), imported_at: this.activeBatches('ml_traffic')[0]?.created_at ?? null, status: this.hasTraffic() ? 'ok' : 'unavailable' },
    ]

    const bd = this.computeMonthBreakdown(targetMonth, planningStore?.getMonthlyAdjustment(targetMonth))
    const prevBd = this.computeMonthBreakdown(prevYm, planningStore?.getMonthlyAdjustment(prevYm))
    const effGross = curSales.length > 0 ? gross : bd.gross_ml ? Number(bd.gross_ml) : 0
    const effNet = curSales.length > 0 ? gross : bd.net_valid ? Number(bd.net_valid) : null
    const effOrders = curSales.length > 0 ? orders : bd.orders_valid || bd.orders_all || 0
    const effTicket = effOrders > 0 ? (curSales.length > 0 ? ticket : effNet !== null ? effNet / effOrders : effGross / effOrders) : 0
    // Sem planilha de vendas, o mês só vai até o último dia dos outros relatórios.
    const reportDays = dataAsOf < bounds.to ? Math.max(0, daysBetweenInclusive(bounds.from, dataAsOf)) : bounds.days
    const trafficDays = this.trafficRows.some((r) => r.grain === 'month' && r.period_date.startsWith(targetMonth))
      ? daysBetweenInclusive(bounds.from, [bounds.to, lastDay('ml_traffic') ?? bounds.to].sort()[0])
      : new Set(this.trafficRows.filter((r) => r.period_date.startsWith(targetMonth)).map((r) => r.period_date)).size
    const tacosDenom = effNet ?? (bd.gross_ml ? Number(bd.gross_ml) : 0)
    const effTacos = curSales.length === 0 && effNet !== null && tacosDenom > 0 && hasAds ? (adsSpend / tacosDenom) * 100 : tacos
    const effPrevGross = prevSales.length > 0 ? prevGross : prevBd.gross_ml ? Number(prevBd.gross_ml) : 0
    const effHasPrev = hasPrev || (prevBd.source !== 'unavailable' && effPrevGross > 0)

    const grossTitle =
      activeCur.length > 0
        ? `Faturamento líquido de ${MONTHS_PT[Number(targetMonth.slice(5, 7)) - 1]}: R$ ${gross.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} em ${orders.toLocaleString('pt-BR')} pedidos`
        : bd.gross_ml
          ? `Vendas Brutas ML de ${MONTHS_PT[Number(targetMonth.slice(5, 7)) - 1]}: R$ ${effGross.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} em ${effOrders} pedidos`
          : `Investimento em Ads de R$ ${adsSpend.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

    const subtitleParts = []
    if (activeCur.length > 0) subtitleParts.push(`Ticket médio de ${fmtBrMoney(ticket)} e repasse de ${repassePct !== null ? fmtBrPct(repassePct) : '—'}.`)
    else if (bd.gross_ml && effNet !== null) subtitleParts.push(`Vendas líquidas de ${fmtBrMoney(effNet)} (${bd.cancelled_orders} canceladas, ${bd.returned_orders} devolvidas).`)
    else if (bd.gross_ml && bd.omitted_cancels_returns) subtitleParts.push('Canceladas e devolvidas não informadas pelo ML neste relatório; use "Ajustar mês" abaixo.')
    if (hasAds) subtitleParts.push(`Ads investiu ${fmtBrMoney(adsSpend)} (${effTacos !== null ? `TACOS ${fmtBrPct(effTacos)}` : `ACOS ${acos !== null ? fmtBrPct(acos) : '—'}`}).`)

    return {
      status: 'ok',
      month: targetMonth,
      data_as_of: dataAsOf,
      imported_at: latestBatch?.created_at ?? nowIso(),
      calculated_at: nowIso(),
      sources,
      label: monthLabel(targetMonth),
      previous_label: prevBounds.label,
      comparison: {
        basis: 'soma',
        current_days: bounds.days,
        current_days_covered: curSales.length > 0 ? curDaysCovered : reportDays,
        previous_days: prevBounds.days,
        previous_days_covered: prevDaysCovered,
        available: effHasPrev,
      },
      headline: { title: grossTitle, subtitle: subtitleParts.join(' ') },
      sales_complete: openUntil !== null || curSales.length > 0 ? openUntil !== null || curDaysCovered >= Math.max(1, bounds.days - 2) : bd.source === 'ml_business_evolution',
      sales_scope: {
        open_until: openUntil,
        complete: curSales.length > 0 ? openUntil !== null || curDaysCovered >= Math.max(1, bounds.days - 2) : bd.source === 'ml_business_evolution',
        days: bounds.days,
        days_covered: curSales.length > 0 ? curDaysCovered : bd.source === 'ml_business_evolution' ? reportDays : 0,
        head_missing: false,
        tail_missing: curSales.length > 0 ? curDaysCovered < bounds.days : bd.source !== 'ml_business_evolution',
        holes: false,
        reference_failed: false,
        reference: null,
        reasons: [],
      },
      ml_breakdown: bd,
      monthly_breakdown: this.getBreakdownMonths(planningStore).map((ym) =>
        this.computeMonthBreakdown(ym, planningStore?.getMonthlyAdjustment(ym)),
      ),
      kpis: {
        gross: curSales.length > 0
          ? { value: str2(gross), change_pct: hasPrev ? pctChange(gross, prevGross) : null, basis: 'soma' }
          : { value: bd.gross_ml, status: bd.gross_ml ? 'account_report' : 'incomplete', change_pct: effHasPrev ? pctChange(effGross, effPrevGross) : null, basis: 'soma' },
        orders: { value: effOrders > 0 ? String(effOrders) : null, change_pct: hasPrev ? pctChange(orders, prevOrders) : null, basis: 'soma' },
        ticket: { value: effOrders > 0 ? str2(effTicket) : null, change_pct: hasPrev ? pctChange(ticket, prevTicket) : null },
        repasse_pct: { value: repassePct !== null ? str2(repassePct) : null, change_pp: hasPrev ? ppChange(repassePct, prevRepassePct) : null },
        tacos: { value: effTacos !== null ? str2(effTacos) : null, change_pp: null },
        acos: { value: acos !== null ? str2(acos) : null, change_pp: null },
      },
      chapters: {
        happened: {
          text: [
            activeCur.length > 0
              ? `Foram registrados ${orders.toLocaleString('pt-BR')} pedidos válidos somando ${fmtBrMoney(gross)} em ${curDaysCovered} dia(s) coberto(s).`
              : bd.gross_ml
                ? `Evolução do Negócio registrou ${fmtBrMoney(effGross)} em Vendas Brutas ML e ${effOrders} pedidos válidos em ${monthLabel(targetMonth)}.`
                : 'Nenhum relatório de vendas publicado neste mês ainda.',
          ],
          weeks,
        },
        why: {
          text: [
            hasPrev
              ? `Comparado a ${prevBounds.label}, o efeito de volume foi de ${fmtBrMoney(volumeEffect)} e o de ticket foi de ${fmtBrMoney(ticketEffect)}.`
              : 'Publique o mês anterior para decompor o crescimento em volume e ticket.',
          ],
          decomposition: {
            available: hasPrev,
            unit: 'BRL',
            start: str2(prevGross),
            volume_effect: str2(volumeEffect),
            ticket_effect: str2(ticketEffect),
            end: str2(gross),
            total_change: str2(gross - prevGross),
            driver: Math.abs(volumeEffect) >= Math.abs(ticketEffect) ? 'volume' : 'ticket',
            orders_change_pct: hasPrev ? pctChange(orders, prevOrders) : null,
            ticket_change_pct: hasPrev ? pctChange(ticket, prevTicket) : null,
            ticket_now: str2(ticket),
            ticket_before: str2(prevTicket),
            ticket_parts: {
              units_per_order: str2(curUpo),
              units_per_order_before: str2(prevUpo),
              units_per_order_change_pct: hasPrev ? pctChange(curUpo, prevUpo) : null,
              price_per_unit: str2(curPpu),
              price_per_unit_before: str2(prevPpu),
              price_per_unit_change_pct: hasPrev ? pctChange(curPpu, prevPpu) : null,
            },
          },
          traffic: {
            current: {
              status: this.hasTraffic() ? 'ok' : 'unavailable',
              source: this.hasTraffic() ? 'ml_traffic' : null,
              days_total: bounds.days,
              days_covered: Math.max(0, trafficDays),
              note: this.hasTraffic() ? 'Dados carregados do relatório de desempenho dos produtos.' : 'Importe o relatório de desempenho dos produtos para ver visitas.',
            },
            previous: { status: 'unavailable', source: null, days_total: prevBounds.days, days_covered: 0, note: '' },
            available: this.hasTraffic(),
          },
          gains,
          drops,
        },
        flow: (() => {
          const cancAmt = curSales
            .filter((l) => l.status_norm === 'cancelada')
            .reduce((s, l) => s + (l.line_amount ?? 0), 0)
          const retAmt = curSales
            .filter((l) => l.status_norm === 'devolvida')
            .reduce((s, l) => s + ((l.line_amount ?? 0) > 0 ? (l.line_amount ?? 0) : Math.abs(l.refund_amount ?? 0)), 0)
          const grossMl = gross + cancAmt + retAmt
          if (grossMl <= 0) {
            return { text: [], steps: [] }
          }
          const canc100 = (cancAmt / grossMl) * 100
          const ret100 = (retAmt / grossMl) * 100
          const fee100 = (fees / grossMl) * 100
          const ship100 = (shipping / grossMl) * 100
          const rep100 = (mlTotal / grossMl) * 100
          const adsWhole = hasAds && this.adsCoverSales(account, curSales)
          const ads100 = adsWhole ? (adsSpend / grossMl) * 100 : 0
          const tax100 = costSum.tax !== null ? (costSum.tax / grossMl) * 100 : null
          const goods100 = costSum.goods !== null ? ((costSum.goods + costSum.extras) / grossMl) * 100 : null
          const closed = tax100 !== null && goods100 !== null
          return {
            text: [
              `De cada R$ 100 em Vendas Brutas ML, ${fmtBrMoney((cancAmt + retAmt) * 100 / grossMl)} saem em cancelamentos e devoluções, ${fmtBrMoney(fees * 100 / grossMl)} em tarifa e ${fmtBrMoney(shipping * 100 / grossMl)} em frete, chegando ${fmtBrMoney(mlTotal * 100 / grossMl)} na sua conta.`,
              ...(adsWhole ? [`Product Ads consome mais ${fmtBrMoney(adsSpend * 100 / grossMl)}, restando ${fmtBrMoney(rep100 - ads100)} antes de imposto e produto.`] : []),
              ...(closed ? [`Imposto leva ${fmtBrMoney(tax100)} e o produto ${fmtBrMoney(goods100)}: ${rep100 - ads100 - tax100 - goods100 >= 0 ? 'sobram' : 'faltam'} ${fmtBrMoney(Math.abs(rep100 - ads100 - tax100 - goods100))} de cada R$ 100 ${adsWhole ? 'depois' : 'antes'} dos Ads${costSum.status === 'estimated' ? ' (estimativa com o custo padrão)' : ''}.`] : []),
            ],
            steps: [
              { id: 'faturamento', label: 'Vendas Brutas ML', value: '100.00', kind: 'total' },
              { id: 'cancelamentos', label: 'Cancelamentos e devoluções', value: str2(-(canc100 + ret100)), kind: 'out' },
              { id: 'tarifa', label: 'Tarifas ML', value: str2(-fee100), kind: 'out' },
              { id: 'frete', label: 'Frete vendedor', value: str2(-ship100), kind: 'out' },
              { id: 'repasse', label: 'Chega na sua conta', value: str2(rep100), kind: 'total' },
              ...(adsWhole
                ? [{ id: 'ads', label: 'Product Ads', value: str2(-ads100), kind: 'out' }]
                : []),
              { id: 'imposto', label: tax100 !== null ? 'Imposto' : 'Imposto (não informado)', value: tax100 !== null ? str2(-tax100) : null, kind: tax100 !== null ? 'out' : 'unknown' },
              { id: 'cmv', label: goods100 !== null ? (costSum.extras > 0 ? 'Produto, embalagem e outros custos' : 'Produto e embalagem') : 'Custo do produto (falta informar)', value: goods100 !== null ? str2(-goods100) : null, kind: goods100 !== null ? 'out' : 'unknown' },
              { id: 'sobra', label: closed ? (adsWhole ? 'Lucro depois dos Ads' : 'Lucro antes dos Ads') : 'Antes do que falta informar', value: str2(rep100 - ads100 - (tax100 ?? 0) - (goods100 ?? 0)), kind: 'total' },
            ],
          }
        })(),
        ads: {
          text: [
            hasAds
              ? `Foram investidos ${fmtBrMoney(adsSpend)} em ${new Set(account.facts.map((r) => r.campaign)).size} campanha(s), gerando ${fmtBrMoney(adsRev)} em vendas atribuídas${account.days.size < bounds.days ? ` nos ${account.days.size} dias com relatório` : ''}. Fonte: ${account.source}.`
              : coarseAdsNote(account.coarse) ?? 'Nenhum relatório de Product Ads encontrado para este mês.',
            ...(hasAds && adsIn.length > 0 && listingSpend > 0 && Math.abs(adsSpend - listingSpend) / adsSpend > 0.005
              ? [`Por anúncio, o Mercado Livre detalha ${fmtBrMoney(listingSpend)} (${fmtBrPct((listingSpend / adsSpend) * 100)} do gasto); o resto só existe no nível da campanha.`]
              : []),
          ],
          pareto: {
            points: points.slice(0, 60),
            marker_90: marker90,
            listings: adsSorted.length,
            no_sale_listings: noSaleAds.length,
            no_sale_spend: adsSorted.length > 0 ? str2(noSaleSpend) : null,
            no_sale_spend_pct: listingSpend > 0 ? str2((noSaleSpend / listingSpend) * 100) : null,
            no_sale_judged_listings: judgedAds.length,
            no_sale_judged_spend: adsSorted.length === 0 ? null : str2(judgedAds.reduce((s, a) => s + a.spend, 0)),
            no_sale_judged_organic_listings: 0,
            min_clicks: '25',
            ads_conversion_pct: totalClicks > 0 ? str2((totalOrders / totalClicks) * 100) : null,
          },
          suggestion_basis: null,
          campaigns,
        },
        brands: { text: ['Agrupamento por marca ainda não configurado.'], rows: [] },
        actions: {
          items: [
            ...(noSaleAds.length > 0
              ? [
                  {
                    id: 'review-waste',
                    impact: str2(noSaleSpend),
                    impact_label: 'Gasto sem venda atribuída',
                    title: `Revisar ${noSaleAds.length} anúncio(s) sem venda em Ads`,
                    detail: 'Verifique clique, preço e conversão antes de manter o investimento.',
                    view: 'ads-intel',
                    rank: 1,
                  },
                ]
              : []),
            {
              id: 'open-queries',
              impact: null,
              impact_label: null,
              title: 'Explorar dados nas Consultas livres',
              detail: 'Filtre e cruze vendas e anúncios diretamente sobre os lotes publicados.',
              view: 'queries',
              rank: 2,
            },
          ],
        },
        trust: {
          items: gap ? [{ id: 'custos', title: 'Lucro do mês ainda não fecha', detail: gap, blocks: 'Lucro, margem e ACOS de equilíbrio', view: 'costs', action: 'Informar custos' }] : [],
          assumptions: {
            tax_regime: null,
            tax_rate: dec2(book.taxPct(bounds.to)),
            min_margin: dec2(book.minMargin()),
            packaging: dec2(book.packaging(bounds.to)),
            cost_coverage_pct: str2(costSum.coveragePct ?? 0),
          },
        },
      },
      currency: 'BRL',
    }
  }

  // --- PeriodStory (simplified narrative chapters) ---

  getPeriodStory(): Record<string, unknown> | null {
    if (!this.hasAnyLive()) return null
    const active = this.activeBatches()
    const range = this.getDataRange()
    const chapters: Array<{ id: string; title: string; status: string; text: string; evidence: Array<{ label: string; value: string }> }> = []

    if (this.hasSales()) {
      const valid = this.salesLines.filter((l) => !isCancelledOrReturned(l.status_norm))
      const gross = valid.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const orders = new Set(valid.map((l) => l.order_number)).size
      chapters.push({
        id: 'vendas',
        title: 'Vendas BR',
        status: 'ok',
        text: `Foram importados ${orders.toLocaleString('pt-BR')} pedidos válidos com faturamento líquido de ${fmtBrMoney(gross)}.`,
        evidence: [
          { label: 'Período', value: range.vendas ? `${fmtBrDate(range.vendas.from)} a ${fmtBrDate(range.vendas.to)}` : '—' },
          { label: 'Pedidos', value: orders.toLocaleString('pt-BR') },
          { label: 'Faturamento', value: fmtBrMoney(gross) },
        ],
      })
    }
    if (this.hasAds()) {
      const { spend, revenue: rev } = this.accountAds()
      const detailed = this.adsRows.reduce((s, r) => s + r.spend, 0)
      chapters.push({
        id: 'ads',
        title: 'Product Ads',
        status: 'ok',
        text: `O investimento somado em anúncios patrocinados foi de ${fmtBrMoney(spend)}, com ${fmtBrMoney(rev)} em receita atribuída.`,
        evidence: [
          { label: 'Investimento', value: fmtBrMoney(spend) },
          ...(detailed > 0 && Math.abs(detailed - spend) > 1 ? [{ label: 'Detalhado por anúncio', value: fmtBrMoney(detailed) }] : []),
          { label: 'Receita atribuída', value: fmtBrMoney(rev) },
          { label: 'ACOS', value: rev > 0 ? fmtBrPct((spend / rev) * 100) : '—' },
        ],
      })
    }
    if (this.hasCampaignSummary()) {
      const camps = new Set(this.campaignSummaryRows.map((r) => r.campaign)).size
      const spend = this.campaignSummaryRows.reduce((s, r) => s + r.spend, 0)
      chapters.push({
        id: 'campanhas',
        title: 'Diagnóstico de campanhas',
        status: 'ok',
        text: `${camps} campanha(s) analisadas com participação de impressões e retorno por período.`,
        evidence: [
          { label: 'Campanhas', value: String(camps) },
          { label: 'Investimento nestas campanhas', value: fmtBrMoney(spend) },
        ],
      })
    }
    if (this.hasTraffic()) {
      const visits = this.trafficRows.reduce((s, r) => s + (r.visits_unique ?? 0), 0)
      const sales = this.trafficRows.reduce((s, r) => s + (r.sales_count ?? 0), 0)
      chapters.push({
        id: 'trafego',
        title: 'Visitas e conversão',
        status: 'ok',
        text: `O relatório de desempenho dos produtos trouxe ${Math.round(visits).toLocaleString('pt-BR')} visitas únicas e ${Math.round(sales).toLocaleString('pt-BR')} vendas.`,
        evidence: [
          { label: 'Visitas únicas', value: String(Math.round(visits)) },
          { label: 'Conversão', value: visits > 0 ? `${str2((sales / visits) * 100)}%` : '—' },
        ],
      })
    }

    return {
      status: 'ok',
      headline: {
        title: `${active.length} lote(s) ativo(s) prontos para análise`,
        subtitle: 'Os capítulos abaixo consolidam os relatórios importados.',
      },
      chapters,
      next_steps: [
        { id: 'summary', title: 'Abrir Resumo do período', detail: 'Compare KPIs, semanas e top variações.', view: 'summary' },
        { id: 'queries', title: 'Abrir Consultas livres', detail: 'Explore vendas e Ads por dimensão.', view: 'queries' },
      ],
      calculated_at: nowIso(),
    }
  }

  // --- Account Trend (from ml_traffic) ---

  /** Vendas por mês no formato do relatório da conta: sem ele, só visitas e conversão deixam de existir. */
  private salesAsTraffic(): TrafficRow[] {
    const last = this.getDataRange().vendas?.to ?? ''
    const months = new Map<string, SalesLine[]>()
    for (const l of this.salesLines) months.set(l.order_month, [...(months.get(l.order_month) ?? []), l])
    return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([ym, lines]) => ({
      batch_id: lines[0].batch_id, grain: 'month', period_date: `${ym}-01`, visits_unique: null, visits_total: null, likes: null, intent_visitors: null, intent_units: null, intent_count: null, intent_value: null,
      sales_count: new Set(lines.map((l) => l.order_number)).size, buyers: null, units: lines.reduce((s, l) => s + l.units, 0), gross: lines.reduce((s, l) => s + (l.line_amount ?? 0), 0),
      partial: ym === last.slice(0, 7) && Number(last.slice(8)) < daysInMonth(ym),
    }))
  }

  getAccountTrend(): Record<string, unknown> | null {
    const traffic = this.trafficRows.length > 0 ? this.trafficRows : this.salesAsTraffic()
    if (traffic.length === 0) return null
    const fromSales = this.trafficRows.length === 0

    // Group by month YYYY-MM; prefer monthly row if present, else sum daily rows
    const byMonth = new Map<string, { grain: 'day' | 'month'; rows: TrafficRow[] }>()
    for (const r of traffic) {
      const ym = r.period_date.slice(0, 7)
      const existing = byMonth.get(ym)
      if (!existing) {
        byMonth.set(ym, { grain: r.grain, rows: [r] })
      } else if (r.grain === 'month' && existing.grain === 'day') {
        byMonth.set(ym, { grain: 'month', rows: [r] })
      } else if (existing.grain === r.grain) {
        existing.rows.push(r)
      }
    }

    const sortedMonths = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b))
    const rawMonths = sortedMonths.map(([ym, group]) => {
      const rows = group.rows
      const sumOpt = (fn: (r: TrafficRow) => number | null): number | null => {
        const vals = rows.map(fn).filter((v): v is number => v !== null)
        return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) : null
      }
      const visitsUnique = sumOpt((r) => r.visits_unique)
      const visitsTotal = sumOpt((r) => r.visits_total)
      const salesCount = sumOpt((r) => r.sales_count)
      const buyers = sumOpt((r) => r.buyers)
      const units = sumOpt((r) => r.units)
      const gross = sumOpt((r) => r.gross)
      const intentVisitors = sumOpt((r) => r.intent_visitors)
      const intentCount = sumOpt((r) => r.intent_count)
      const dInM = daysInMonth(ym)
      const dCovered = group.grain === 'month' ? (rows[0].partial ? Math.max(1, dInM - 1) : dInM) : new Set(rows.map((r) => r.period_date)).size
      const partial = group.grain === 'month' ? rows[0].partial : dCovered < dInM
      const conv = visitsUnique && visitsUnique > 0 && salesCount !== null ? (salesCount / visitsUnique) * 100 : null
      const [ciLow, ciHigh] = visitsUnique && salesCount !== null ? wilsonCiPct(salesCount, visitsUnique) : [null, null]
      const ticket = salesCount && salesCount > 0 && gross !== null ? gross / salesCount : null
      const ups = salesCount && salesCount > 0 && units !== null ? units / salesCount : null
      const ppu = units && units > 0 && gross !== null ? gross / units : null
      const intentPct = visitsUnique && visitsUnique > 0 && intentVisitors !== null ? (intentVisitors / visitsUnique) * 100 : null
      const intentPerBuyer = buyers && buyers > 0 && intentCount !== null ? intentCount / buyers : null

      return {
        month: ym,
        label: monthShortLabel(ym),
        source: group.grain === 'month' ? 'mes' : 'dia',
        status: partial ? 'partial' : 'complete',
        partial_reason: partial ? 'Mês em andamento ou cobertura incompleta de dias.' : null,
        days_in_month: dInM,
        days_covered: dCovered,
        visits_unique: visitsUnique !== null ? String(Math.round(visitsUnique)) : null,
        visits_total: visitsTotal !== null ? String(Math.round(visitsTotal)) : null,
        sales_count: salesCount !== null ? String(Math.round(salesCount)) : null,
        buyers: buyers !== null ? String(Math.round(buyers)) : null,
        units: units !== null ? String(Math.round(units)) : null,
        gross: gross !== null ? str2(gross) : null,
        conversion_pct: conv !== null ? str2(conv) : null,
        conversion_ci_low_pct: ciLow,
        conversion_ci_high_pct: ciHigh,
        ticket: ticket !== null ? str2(ticket) : null,
        units_per_sale: ups !== null ? ups.toFixed(3) : null,
        price_per_unit: ppu !== null ? str2(ppu) : null,
        intent_pct: intentPct !== null ? str2(intentPct) : null,
        intent_per_buyer: intentPerBuyer !== null ? str2(intentPerBuyer) : null,
        intent_status: intentPct !== null ? 'ok' : 'unavailable',
        ads: null,
        _raw: { visitsUnique, salesCount, units, gross, conv, ticket, ppu, ups },
      }
    })

    const base = rawMonths[0]
    const idxStr = (val: number | null, baseVal: number | null): string | null =>
      val !== null && baseVal !== null && baseVal > 0 ? ((val / baseVal) * 100).toFixed(1) : null

    const months = rawMonths.map(({ _raw, ...rest }) => ({
      ...rest,
      index: {
        visits: idxStr(_raw.visitsUnique, base?._raw.visitsUnique ?? null),
        conversion: idxStr(_raw.conv, base?._raw.conv ?? null),
        ticket: idxStr(_raw.ticket, base?._raw.ticket ?? null),
        price_per_unit: idxStr(_raw.ppu, base?._raw.ppu ?? null),
        gross: idxStr(_raw.gross, base?._raw.gross ?? null),
      },
    }))

    const completeMonths = rawMonths.filter((m) => m.status === 'complete')
    const partialMonths = rawMonths.filter((m) => m.status === 'partial').map((m) => m.month)
    const totGross = rawMonths.reduce((s, m) => s + (m._raw.gross ?? 0), 0)
    const totSales = rawMonths.reduce((s, m) => s + (m._raw.salesCount ?? 0), 0)
    const totUnits = rawMonths.reduce((s, m) => s + (m._raw.units ?? 0), 0)
    const totVisits = rawMonths.reduce((s, m) => s + (m._raw.visitsUnique ?? 0), 0)

    const buildComparison = (a: (typeof rawMonths)[number], b: (typeof rawMonths)[number]) => {
      const chg = (x: number | null, y: number | null) => ({
        base: x !== null ? str2(x) : null,
        target: y !== null ? str2(y) : null,
        diff: x !== null && y !== null ? str2(y - x) : null,
        pct: x !== null && y !== null ? pctChange(y, x) : null,
        bound: null,
      })
      const gDiff = a._raw.gross !== null && b._raw.gross !== null ? b._raw.gross - a._raw.gross : null
      return {
        base: a.month,
        target: b.month,
        base_label: a.label,
        target_label: b.label,
        status: a.month === b.month ? 'unavailable' : 'ok',
        bound: null,
        reasons: [],
        changes: {
          gross: chg(a._raw.gross, b._raw.gross),
          sales_count: chg(a._raw.salesCount, b._raw.salesCount),
          units: chg(a._raw.units, b._raw.units),
          visits_unique: chg(a._raw.visitsUnique, b._raw.visitsUnique),
          conversion_pct: chg(a._raw.conv, b._raw.conv),
          ticket: chg(a._raw.ticket, b._raw.ticket),
          price_per_unit: chg(a._raw.ppu, b._raw.ppu),
          units_per_sale: chg(a._raw.ups, b._raw.ups),
        },
        decomposition: {
          status: gDiff !== null ? 'ok' : 'unavailable',
          method: 'simples',
          base_gross: a._raw.gross !== null ? str2(a._raw.gross) : null,
          target_gross: b._raw.gross !== null ? str2(b._raw.gross) : null,
          change: gDiff !== null ? str2(gDiff) : null,
          factors: [],
          rounding: '0.00',
          steps: [],
        },
      }
    }

    const lastComp = completeMonths.length >= 2 ? completeMonths[completeMonths.length - 1] : rawMonths[rawMonths.length - 1]
    const prevComp = completeMonths.length >= 2 ? completeMonths[completeMonths.length - 2] : rawMonths[0]
    const peak = rawMonths.reduce((p, m) => ((m._raw.gross ?? 0) > (p._raw.gross ?? 0) ? m : p), rawMonths[0])

    return {
      status: 'ok',
      currency: 'BRL',
      currency_code: 'BRL',
      calculated_at: nowIso(),
      data_as_of: (fromSales ? this.getDataRange().vendas?.to : this.activeBatches('ml_traffic').map((b) => b.period_end ?? '').sort().at(-1)) || traffic.map((r) => r.period_date).sort().at(-1),
      source: {
        label: fromSales ? 'Planilha de vendas (Mercado Livre)' : 'Relatório Métricas do desempenho dos seus produtos (Mercado Livre)',
        note: fromSales
          ? 'Vendas brutas, incluindo canceladas e devolvidas. Visitas e conversão dependem do relatório de desempenho dos produtos.'
          : 'Dado agregado do Mercado Livre importado: vendas brutas incluem canceladas e devolvidas.',
      },
      coverage: {
        from: rawMonths[0].month,
        to: rawMonths[rawMonths.length - 1].month,
        months: rawMonths.length,
        complete: completeMonths.length,
        partial: partialMonths,
      },
      totals: {
        gross: rawMonths.some((m) => m._raw.gross !== null) ? str2(totGross) : null,
        sales_count: String(Math.round(totSales)),
        units: String(Math.round(totUnits)),
        includes_partial: partialMonths.length > 0,
        conversion_pct: totVisits > 0 ? str2((totSales / totVisits) * 100) : null,
        ticket: totSales > 0 && rawMonths.some((m) => m._raw.gross !== null) ? str2(totGross / totSales) : null,
        complete_months: completeMonths.length,
      },
      comparison: buildComparison(prevComp, lastComp),
      from_peak: buildComparison(peak, lastComp),
      intent: { break_from: null, below_buyers: [] },
      insights: [
        {
          id: 'coverage',
          tone: 'neutral',
          text: `${rawMonths.length} mês(es) importado(s) ${fromSales ? 'da planilha de vendas' : 'do relatório Desempenho dos produtos'} (${completeMonths.length} completo(s)).`,
        },
      ],
      rules: {
        decomposition: 'Efeitos calculados sobre os meses completos comparados.',
        partial: 'Meses em andamento são marcados como parciais.',
        intent: 'Intenção de compra usa visitantes únicos como base.',
        tacos_gross: 'TACOS usa receita total do período.',
        ads_share: 'Participação de Ads exige relatório no mesmo mês.',
        conversion_ci: 'Intervalo de confiança de 95% (Wilson).',
      },
      months,
    }
  }

  // --- Ads Intelligence (from ml_ads) ---

  private getAdsPeriods(): Array<{ from: string; to: string; rows: number }> {
    const map = new Map<string, { from: string; to: string; rows: number }>()
    for (const r of this.adsRows) {
      if (!r.has_activity) continue
      const k = `${r.period_start}_${r.period_end}`
      const e = map.get(k) ?? { from: r.period_start, to: r.period_end, rows: 0 }
      e.rows += 1
      map.set(k, e)
    }
    return [...map.values()].sort((a, b) => a.from.localeCompare(b.from))
  }

  private buildScoredAdRows(filterPeriod?: string | null) {
    const active = this.adsRows.filter((r) => {
      if (!r.has_activity) return false
      if (filterPeriod && filterPeriod !== 'todos') {
        const key = `${r.period_start}_${r.period_end}`
        if (key !== filterPeriod) return false
      }
      return true
    })

    // Campaign CVR baseline
    const campStats = new Map<string, { clicks: number; orders: number }>()
    for (const r of active) {
      const e = campStats.get(r.campaign) ?? { clicks: 0, orders: 0 }
      e.clicks += r.clicks
      e.orders += r.total_orders
      campStats.set(r.campaign, e)
    }

    const totalSpend = active.reduce((s, r) => s + r.spend, 0)
    const totalRev = active.reduce((s, r) => s + r.attributed_revenue, 0)
    const accountRoas = totalSpend > 0 ? totalRev / totalSpend : 0

    return active.map((r) => {
      const camp = campStats.get(r.campaign)
      const campCvr = camp && camp.clicks > 0 ? camp.orders / camp.clicks : 0
      const roas = r.spend > 0 ? r.attributed_revenue / r.spend : null
      const cvr = r.clicks > 0 ? (r.total_orders / r.clicks) * 100 : null
      const cpc = r.clicks > 0 ? r.spend / r.clicks : null
      const ticket = r.total_orders > 0 ? r.attributed_revenue / r.total_orders : null
      const expected = campCvr * r.clicks
      const clicksToConclude = campCvr > 0 ? Math.ceil(3 / campCvr) : null
      const clicksMissing = clicksToConclude !== null ? Math.max(0, clicksToConclude - r.clicks) : null
      const stopLoss = clicksToConclude !== null && cpc !== null ? clicksToConclude * cpc : null

      let verdict = 'normal'
      let verdictLabel = 'Dentro da média'
      let action = 'Manter e acompanhar.'
      let evidence = `${r.clicks} cliques, ${r.total_orders} venda(s).`

      if (r.total_orders === 0 && r.spend > 0) {
        if (r.clicks >= 25 || (expected >= 2 && r.total_orders === 0)) {
          verdict = 'parar'
          verdictLabel = 'Candidato a pausar'
          action = 'Pausar ou revisar preço/oferta deste anúncio.'
          evidence = `Gastou ${fmtBrMoney(r.spend)} em ${r.clicks} cliques sem vender (esperado ~${expected.toFixed(1)}).`
        } else {
          verdict = 'aguardar'
          verdictLabel = 'Aguardar mais cliques'
          action = 'Ainda com poucos cliques para concluir.'
          evidence = `${r.clicks} clique(s) até agora; faltam ${clicksMissing ?? 'alguns'} para avaliar com segurança.`
        }
      } else if (roas !== null && roas >= Math.max(5, accountRoas * 1.3) && r.total_orders >= 2) {
        verdict = 'destaque'
        verdictLabel = 'Destaque'
        action = 'Proteger estoque e avaliar mais verba.'
        evidence = `ROAS de ${str2(roas)}x acima da média da conta (${str2(accountRoas)}x).`
      } else if (roas !== null && accountRoas > 0 && roas < accountRoas * 0.6 && r.clicks >= 20) {
        verdict = 'abaixo'
        verdictLabel = 'Abaixo da conta'
        action = 'Revisar margem, preço ou lances da campanha.'
        evidence = `ROAS de ${str2(roas)}x abaixo da média da conta (${str2(accountRoas)}x).`
      }

      const statusNorm = normalizeText(r.status)
      const statusGroup =
        statusNorm.startsWith('ativ') || statusNorm === 'active'
          ? 'ativo'
          : statusNorm.includes('paus') || statusNorm === 'paused'
            ? 'pausado'
            : 'outro'

      return {
        key: `${r.campaign}|${r.ad_id}|${r.period_start}`,
        campaign: r.campaign,
        ad_id: r.ad_id,
        title: r.title,
        status: r.status,
        status_group: statusGroup,
        impressions: r.impressions,
        clicks: r.clicks,
        orders: r.total_orders,
        spend: str2(r.spend),
        revenue: str2(r.attributed_revenue),
        roas: roas !== null ? str2(roas) : null,
        roas_shrunk: roas,
        cvr_percent: cvr !== null ? str2(cvr) : null,
        cpc: cpc !== null ? str2(cpc) : null,
        ticket: ticket !== null ? str2(ticket) : null,
        expected_orders: Number.isFinite(expected) ? Number(expected.toFixed(2)) : null,
        campaign_cvr_percent: campCvr > 0 ? Number((campCvr * 100).toFixed(2)) : null,
        p_value_low: null,
        p_value_high: null,
        verdict,
        verdict_label: verdictLabel,
        action,
        evidence,
        clicks_to_conclude: clicksToConclude,
        clicks_missing: clicksMissing,
        stop_loss_spend: stopLoss !== null ? str2(stopLoss) : null,
        highlight: verdict === 'destaque',
        cluster: null,
        _spend: r.spend,
        _rev: r.attributed_revenue,
      }
    })
  }

  getAdsIntelligence(report?: string | null): Record<string, unknown> | null {
    if (this.adsRows.length === 0) return null
    const periods = this.getAdsPeriods()
    const scored = this.buildScoredAdRows(report)
    const activeRows = this.adsRows.filter((r) => {
      if (!r.has_activity) return false
      if (report && report !== 'todos' && `${r.period_start}_${r.period_end}` !== report) return false
      return true
    })

    const totalSpend = activeRows.reduce((s, r) => s + r.spend, 0)
    const totalRev = activeRows.reduce((s, r) => s + r.attributed_revenue, 0)
    const totalImp = activeRows.reduce((s, r) => s + r.impressions, 0)
    const totalClicks = activeRows.reduce((s, r) => s + r.clicks, 0)
    const totalOrders = activeRows.reduce((s, r) => s + r.total_orders, 0)
    const uniqueAds = new Set(activeRows.map((r) => r.ad_id)).size
    const uniqueCampaigns = new Set(activeRows.map((r) => r.campaign)).size

    const pFrom = activeRows.length ? activeRows.reduce((m, r) => (r.period_start < m ? r.period_start : m), activeRows[0].period_start) : null
    const pTo = activeRows.length ? activeRows.reduce((m, r) => (r.period_end > m ? r.period_end : m), activeRows[0].period_end) : null

    // Concentration curve
    const sortedByRev = [...scored].sort((a, b) => b._rev - a._rev)
    let cumRev = 0
    let cumSpend = 0
    let adsFor80: number | null = null
    const step = Math.max(1, Math.floor(sortedByRev.length / 20))
    const curve: Array<{ ads_pct: number; revenue_pct: number; spend_pct: number }> = []
    sortedByRev.forEach((item, idx) => {
      cumRev += item._rev
      cumSpend += item._spend
      if (adsFor80 === null && totalRev > 0 && cumRev / totalRev >= 0.8) adsFor80 = idx + 1
      if (idx % step === 0 || idx === sortedByRev.length - 1) {
        curve.push({
          ads_pct: Number((((idx + 1) / sortedByRev.length) * 100).toFixed(1)),
          revenue_pct: totalRev > 0 ? Number(((cumRev / totalRev) * 100).toFixed(1)) : 0,
          spend_pct: totalSpend > 0 ? Number(((cumSpend / totalSpend) * 100).toFixed(1)) : 0,
        })
      }
    })
    const top10 = sortedByRev.slice(0, 10)
    const zeroRows = scored.filter((r) => (r.orders ?? 0) === 0 && r._spend > 0)
    const zeroSpend = zeroRows.reduce((s, r) => s + r._spend, 0)

    // By status
    const stMap = new Map<string, { rows: number; spend: number; rev: number }>()
    for (const r of scored) {
      const k = r.status_group
      const e = stMap.get(k) ?? { rows: 0, spend: 0, rev: 0 }
      e.rows += 1
      e.spend += r._spend
      e.rev += r._rev
      stMap.set(k, e)
    }
    const statusLabel: Record<string, string> = { ativo: 'Ativo', pausado: 'Pausado', outro: 'Outro' }
    const byStatus = [...stMap.entries()].map(([status, v]) => ({
      status,
      label: statusLabel[status] ?? status,
      rows: v.rows,
      spend: str2(v.spend),
      spend_share_pct: totalSpend > 0 ? str2((v.spend / totalSpend) * 100) : null,
      revenue: str2(v.rev),
      roas: v.spend > 0 ? str2(v.rev / v.spend) : null,
    }))

    // By campaign
    const campMap = new Map<string, AdsRow[]>()
    for (const r of activeRows) {
      const list = campMap.get(r.campaign) ?? []
      list.push(r)
      campMap.set(r.campaign, list)
    }
    const campaigns = [...campMap.entries()]
      .map(([campaign, rows]) => {
        const s = rows.reduce((a, r) => a + r.spend, 0)
        const rv = rows.reduce((a, r) => a + r.attributed_revenue, 0)
        const imp = rows.reduce((a, r) => a + r.impressions, 0)
        const clk = rows.reduce((a, r) => a + r.clicks, 0)
        const ord = rows.reduce((a, r) => a + r.total_orders, 0)
        const roas = s > 0 ? rv / s : null
        const acctRoas = totalSpend > 0 ? totalRev / totalSpend : 0
        return {
          campaign,
          ads: new Set(rows.map((r) => r.ad_id)).size,
          rows: rows.length,
          impressions: imp,
          clicks: clk,
          orders: ord,
          spend: str2(s),
          revenue: str2(rv),
          roas: roas !== null ? str2(roas) : null,
          acos_percent: rv > 0 ? str2((s / rv) * 100) : null,
          cpc: clk > 0 ? str2(s / clk) : null,
          ctr_percent: imp > 0 ? str2((clk / imp) * 100) : null,
          cvr_percent: clk > 0 ? str2((ord / clk) * 100) : null,
          ticket: ord > 0 ? str2(rv / ord) : null,
          spend_share_pct: totalSpend > 0 ? str2((s / totalSpend) * 100) : null,
          revenue_share_pct: totalRev > 0 ? str2((rv / totalRev) * 100) : null,
          roas_ci: null,
          cvr_ci_percent: null,
          roas_vs_account:
            roas === null || acctRoas === 0
              ? 'indisponivel'
              : roas >= acctRoas * 1.1
                ? 'acima'
                : roas <= acctRoas * 0.9
                  ? 'abaixo'
                  : 'indistinguivel',
          factors: null,
          _spend: s,
        }
      })
      .sort((a, b) => b._spend - a._spend)
      .map(({ _spend: _, ...rest }) => rest)

    // Verdicts summary
    const vDefs: Array<{ code: string; label: string; meaning: string }> = [
      { code: 'destaque', label: 'Destaque', meaning: 'Retorno acima da média da conta com volume relevante.' },
      { code: 'parar', label: 'Candidato a pausar', meaning: 'Gasto sem venda com volume suficiente de cliques.' },
      { code: 'aguardar', label: 'Aguardar mais cliques', meaning: 'Ainda sem cliques suficientes para concluir.' },
      { code: 'abaixo', label: 'Abaixo da conta', meaning: 'ROAS abaixo da média da conta com volume de cliques.' },
      { code: 'normal', label: 'Dentro da média', meaning: 'Desempenho alinhado ao restante da conta.' },
    ]
    const verdicts = vDefs.map((def) => {
      const grp = scored.filter((r) => r.verdict === def.code)
      const s = grp.reduce((a, r) => a + r._spend, 0)
      return {
        code: def.code,
        label: def.label,
        meaning: def.meaning,
        rows: grp.length,
        spend: str2(s),
        spend_share_pct: totalSpend > 0 ? str2((s / totalSpend) * 100) : null,
        rows_still_running: grp.filter((r) => r.status_group === 'ativo').length,
      }
    })

    const wasteByVerdict = ['parar', 'aguardar'].map((code) => {
      const grp = zeroRows.filter((r) => r.verdict === code)
      const running = grp.filter((r) => r.status_group === 'ativo')
      const s = grp.reduce((a, r) => a + r._spend, 0)
      return {
        code,
        label: vDefs.find((v) => v.code === code)?.label ?? code,
        rows: grp.length,
        spend: str2(s),
        spend_share_pct: totalSpend > 0 ? str2((s / totalSpend) * 100) : null,
        spend_still_running: str2(running.reduce((a, r) => a + r._spend, 0)),
        rows_still_running: running.length,
      }
    })

    const runningEv = zeroRows.filter((r) => r.verdict === 'parar' && r.status_group === 'ativo')
    const outOfAir = zeroRows.filter((r) => r.status_group !== 'ativo')
    const inconc = zeroRows.filter((r) => r.verdict === 'aguardar')
    const highlights = scored
      .filter((r) => r.highlight)
      .sort((a, b) => b._rev - a._rev)
      .slice(0, 10)
      .map(({ _spend: _, _rev: __, ...r }) => r)

    // Reconciliation against campaign summary report if present
    let reconciliation: Record<string, unknown> = {
      status: 'sem_base',
      message: 'Publique o Relatório de campanha do mesmo período para reconciliar os totais.',
      campaigns_compared: 0,
      campaigns_matching: 0,
    }
    if (this.campaignSummaryRows.length > 0 && pFrom && pTo) {
      const campIn = this.campaignSummaryRows.filter((c) => periodFits(pFrom, pTo, c.week_from, c.week_to))
      if (campIn.length > 0) {
        const cSpend = campIn.reduce((s, r) => s + r.spend, 0)
        const cRev = campIn.reduce((s, r) => s + r.revenue, 0)
        const spendGap = totalSpend - cSpend
        const revGap = totalRev - cRev
        const close = Math.abs(spendGap) <= Math.max(2, cSpend * 0.02) && Math.abs(revGap) <= Math.max(2, cRev * 0.02)
        reconciliation = {
          status: close ? 'confere' : 'diverge',
          message: close
            ? 'Totais do relatório por anúncio conferem com o Relatório de campanha (tolerância de 2%).'
            : 'Há diferença entre o relatório por anúncio e o Relatório de campanha no mesmo período.',
          campaigns_compared: campIn.length,
          campaigns_matching: close ? campIn.length : 0,
          spend: {
            ads: str2(totalSpend),
            campaigns: str2(cSpend),
            gap: str2(spendGap),
            gap_pct: cSpend > 0 ? str2((spendGap / cSpend) * 100) : null,
          },
          revenue: {
            ads: str2(totalRev),
            campaigns: str2(cRev),
            gap: str2(revGap),
            gap_pct: cRev > 0 ? str2((revGap / cRev) * 100) : null,
          },
        }
      }
    }

    return {
      status: 'ok',
      version: 'in-memory-1',
      currency_code: 'BRL',
      period: {
        from: pFrom,
        to: pTo,
        days: pFrom && pTo ? daysBetweenInclusive(pFrom, pTo) : null,
        scope: report && report !== 'todos' ? 'periodo' : 'todos',
      },
      periods,
      totals: {
        ads: uniqueAds,
        rows: scored.length,
        campaigns: uniqueCampaigns,
        impressions: totalImp,
        clicks: totalClicks,
        orders: totalOrders,
        spend: str2(totalSpend),
        revenue: str2(totalRev),
        roas: totalSpend > 0 ? str2(totalRev / totalSpend) : null,
        acos_percent: totalRev > 0 ? str2((totalSpend / totalRev) * 100) : null,
        cpc: totalClicks > 0 ? str2(totalSpend / totalClicks) : null,
        ctr_percent: totalImp > 0 ? str2((totalClicks / totalImp) * 100) : null,
        cvr_percent: totalClicks > 0 ? str2((totalOrders / totalClicks) * 100) : null,
        ticket: totalOrders > 0 ? str2(totalRev / totalOrders) : null,
        orders_known: true,
      },
      reconciliation,
      concentration: {
        status: scored.length > 0 && totalRev > 0 ? 'ok' : 'indisponivel',
        ads: uniqueAds,
        ads_for_80_percent_revenue: adsFor80,
        ads_for_80_percent_revenue_share_pct: adsFor80 && uniqueAds > 0 ? str2((adsFor80 / uniqueAds) * 100) : null,
        top10_revenue_share_pct: totalRev > 0 ? str2((top10.reduce((s, r) => s + r._rev, 0) / totalRev) * 100) : null,
        top10_spend_share_pct: totalSpend > 0 ? str2((top10.reduce((s, r) => s + r._spend, 0) / totalSpend) * 100) : null,
        ads_without_revenue: zeroRows.length,
        spend_without_revenue: str2(zeroSpend),
        spend_without_revenue_share_pct: totalSpend > 0 ? str2((zeroSpend / totalSpend) * 100) : null,
        curve,
      },
      by_status: byStatus,
      campaigns,
      waste: {
        zero_order_rows: zeroRows.length,
        zero_order_spend: str2(zeroSpend),
        zero_order_spend_share_pct: totalSpend > 0 ? str2((zeroSpend / totalSpend) * 100) : null,
        by_verdict: wasteByVerdict,
        running_with_evidence: {
          rows: runningEv.length,
          spend: str2(runningEv.reduce((a, r) => a + r._spend, 0)),
          spend_share_pct: totalSpend > 0 ? str2((runningEv.reduce((a, r) => a + r._spend, 0) / totalSpend) * 100) : null,
        },
        already_out_of_air: {
          rows: outOfAir.length,
          spend: str2(outOfAir.reduce((a, r) => a + r._spend, 0)),
        },
        still_inconclusive: {
          rows: inconc.length,
          spend: str2(inconc.reduce((a, r) => a + r._spend, 0)),
          clicks_missing: inconc.reduce((a, r) => a + (r.clicks_missing ?? 0), 0),
          cost_to_conclude: str2(inconc.reduce((a, r) => a + (r.stop_loss_spend ? Number(r.stop_loss_spend) : 0), 0)),
        },
        without_baseline: { rows: 0, spend: '0.00' },
        tested_rows: scored.length,
        text: `${zeroRows.length} anúncio(s) tiveram gasto sem venda atribuída, somando ${fmtBrMoney(zeroSpend)}.`,
      },
      verdicts,
      story: [
        {
          id: 'overview',
          tone: 'info',
          title: `Investimento de ${fmtBrMoney(totalSpend)} com retorno bruto de ${fmtBrMoney(totalRev)}`,
          text: `ROAS médio de ${totalSpend > 0 ? str2(totalRev / totalSpend) : '—'}x e ACOS de ${totalRev > 0 ? str2((totalSpend / totalRev) * 100) : '—'}% em ${uniqueAds} anúncio(s) com atividade.`,
          section: 'totals',
          cut: null,
        },
        ...(zeroRows.length > 0
          ? [
              {
                id: 'waste',
                tone: 'warning',
                title: `${zeroRows.length} anúncio(s) com gasto sem venda`,
                text: `Somam ${fmtBrMoney(zeroSpend)} (${totalSpend > 0 ? str2((zeroSpend / totalSpend) * 100) : '0.00'}% do investimento).`,
                section: 'waste',
                cut: 'waste',
              },
            ]
          : []),
      ],
      highlights: {
        rows: highlights.length,
        spend: str2(highlights.reduce((s, r) => s + Number(r.spend), 0)),
        top: highlights,
        rule: 'ROAS acima da média da conta com pelo menos 2 vendas atribuídas.',
      },
      profiles: { status: 'poucos_dados', rows: scored.length, reason: 'Agrupamento automático disponível no backend analítico completo.' },
      terms: { status: 'indisponivel', reason: 'Análise lexical de títulos disponível no backend analítico completo.', items: [] },
      coverage: [
        {
          type: 'ml_ads',
          label: 'Product Ads por anúncio',
          status: 'disponivel',
          where: 'Relatório importado',
          note: `${activeRows.length} linhas ativas em ${uniqueCampaigns} campanha(s).`,
        },
        {
          type: 'ml_campaign_summary',
          label: 'Relatório de campanha',
          status: this.hasCampaignSummary() ? 'disponivel' : 'indisponivel',
          where: 'Relatório de campanha',
          note: this.hasCampaignSummary() ? 'Usado para reconciliação.' : 'Não importado ainda.',
        },
      ],
      how_to_read: [
        'Razões (ROAS, ACOS, CTR, CPC, CVR) são sempre calculadas a partir dos somatórios do período.',
        'Retorno atribuído representa receita bruta de mídia, não lucro líquido.',
      ],
      ads_total: uniqueAds,
      data_as_of: pTo,
      calculated_at: nowIso(),
      source: 'in-memory',
    }
  }

  getAdsIntelligencePage(params: Record<string, string | undefined>): Record<string, unknown> | null {
    if (this.adsRows.length === 0) return null
    const allRows = this.buildScoredAdRows(params.report)
    const totalAll = allRows.length
    let items = allRows

    const cut = params.cut || 'all'
    if (cut === 'waste') items = items.filter((r) => (r.orders ?? 0) === 0 && r._spend > 0)
    else if (cut === 'stop') items = items.filter((r) => r.verdict === 'parar')
    else if (cut === 'wait') items = items.filter((r) => r.verdict === 'aguardar')
    else if (cut === 'below') items = items.filter((r) => r.verdict === 'abaixo')
    else if (cut === 'highlight') items = items.filter((r) => r.highlight)
    else if (cut === 'gone') items = items.filter((r) => r.status_group !== 'ativo')
    else if (cut.startsWith('verdict:')) items = items.filter((r) => r.verdict === cut.slice(8))

    if (params.campaign) items = items.filter((r) => r.campaign === params.campaign)
    if (params.status) items = items.filter((r) => r.status_group === params.status)
    if (params.q) {
      const q = normalizeText(params.q)
      items = items.filter(
        (r) => normalizeText(r.title).includes(q) || normalizeText(r.ad_id).includes(q) || normalizeText(r.campaign).includes(q),
      )
    }

    const sort = params.sort || 'spend'
    const dir = params.direction === 'asc' ? 1 : -1
    items.sort((a, b) => {
      let diff = 0
      if (sort === 'revenue') diff = (a._rev - b._rev) * dir
      else if (sort === 'roas') diff = ((a.roas_shrunk ?? -1) - (b.roas_shrunk ?? -1)) * dir
      else if (sort === 'clicks') diff = (a.clicks - b.clicks) * dir
      else if (sort === 'orders') diff = ((a.orders ?? 0) - (b.orders ?? 0)) * dir
      else diff = (a._spend - b._spend) * dir
      return diff !== 0 ? diff : a.ad_id.localeCompare(b.ad_id)
    })

    const page = Math.max(1, Number(params.page) || 1)
    const pageSize = Math.max(1, Math.min(200, Number(params.page_size) || 25))
    const filteredTotal = items.length
    const start = (page - 1) * pageSize
    const slice = items.slice(start, start + pageSize).map((row) => {
      const copy = { ...row } as Record<string, unknown>
      delete copy._spend
      delete copy._rev
      return copy
    })
    return {
      items: slice,
      total: totalAll,
      filtered_total: filteredTotal,
      page,
      page_size: pageSize,
      total_pages: Math.max(1, Math.ceil(filteredTotal / pageSize)),
      has_more: start + slice.length < filteredTotal,
      sort,
      tie_breaker: 'ad_id ASC',
    }
  }

  // --- Campaign Diagnosis (from ml_campaign_summary) ---

  getAdjustmentPlan(to?: string | null, journal: readonly Adjustment[] = []): Record<string, unknown> {
    return buildAdjustmentPlan(this.getStateSnapshot(), this.campaignRows(), { to, journal })
  }

  getCampaignDiagnosis(weeksLimit = 4): Record<string, unknown> | null {
    const source = this.campaignRows()
    if (source.length === 0) return null

    const rows = campaignWeeks(source)
    const weekKeys = [...new Set(rows.map((r) => `${r.week_from}_${r.week_to}`))]
      .sort()
      .slice(-Math.max(1, weeksLimit))
    const periodSet = new Set(weekKeys)
    const used = rows.filter((r) => periodSet.has(`${r.week_from}_${r.week_to}`))
    const pFrom = used.reduce((m, r) => (r.week_from < m ? r.week_from : m), used[0].week_from)
    const pTo = used.reduce((m, r) => (r.week_to > m ? r.week_to : m), used[0].week_to)
    const daysUsed = daysBetweenInclusive(pFrom, pTo)

    const byCamp = new Map<string, CampaignSummaryRow[]>()
    for (const r of used) {
      const list = byCamp.get(r.campaign) ?? []
      list.push(r)
      byCamp.set(r.campaign, list)
    }

    const totalSpend = used.reduce((s, r) => s + r.spend, 0)
    const totalRev = used.reduce((s, r) => s + r.revenue, 0)
    let rowsWithShare = 0
    let rowsWithoutShare = 0
    const globalShareCounts = new Map<string, { rows: number; spend: number }>()
    const margins = adsMargins(this.getStateSnapshot(), pFrom, pTo)

    const campaigns = [...byCamp.entries()].map(([campaign, list]) => {
      const spend = list.reduce((s, r) => s + r.spend, 0)
      const rev = list.reduce((s, r) => s + r.revenue, 0)
      const roas = spend > 0 ? rev / spend : null
      const acos = rev > 0 ? (spend / rev) * 100 : null
      const latest = [...list].sort((a, b) => b.week_to.localeCompare(a.week_to))[0]
      const target = latest.roas_target
      const breakEven = margins.campaigns.get(campaign)?.breakEven ?? null

      let roasVsTarget: 'acima' | 'perto' | 'abaixo' | 'sem_objetivo' | 'indisponivel' = 'indisponivel'
      let roasPctOfTarget: string | null = null
      if (roas !== null && target && target > 0) {
        const pct = (roas / target) * 100
        roasPctOfTarget = str2(pct)
        roasVsTarget = pct >= 105 ? 'acima' : pct >= 85 ? 'perto' : 'abaixo'
      } else if (roas !== null) {
        roasVsTarget = 'sem_objetivo'
      }

      const cShare = new Map<string, { rows: number; spend: number }>()
      let cWith = 0
      let cWithout = 0
      for (const r of list) {
        if (r.share_lost_budget === null && r.share_lost_rank === null) {
          cWithout += 1
          rowsWithoutShare += 1
          continue
        }
        cWith += 1
        rowsWithShare += 1
        const lb = r.share_lost_budget ?? 0
        const lr = r.share_lost_rank ?? 0
        const code = lb > lr && lb >= 15 ? 'orcamento' : lr >= 15 ? 'classificacao' : 'sem_gargalo'
        const ce = cShare.get(code) ?? { rows: 0, spend: 0 }
        ce.rows += 1
        ce.spend += r.spend
        cShare.set(code, ce)
        const ge = globalShareCounts.get(code) ?? { rows: 0, spend: 0 }
        ge.rows += 1
        ge.spend += r.spend
        globalShareCounts.set(code, ge)
      }

      const budgetLost = cShare.get('orcamento')?.rows ?? 0
      const rankLost = cShare.get('classificacao')?.rows ?? 0
      const limit = cWith === 0 ? 'indisponivel' : budgetLost > rankLost ? 'orcamento' : rankLost > budgetLost ? 'classificacao' : 'sem_gargalo'

      let verdict = 'manter'
      let verdictLabel = 'Manter e acompanhar'
      let action = 'Manter configuração atual e monitorar semanalmente.'
      if (spend === 0) {
        verdict = 'sem_gasto'
        verdictLabel = 'Sem gasto'
        action = 'Campanha sem investimento no período.'
      } else if (rev === 0) {
        verdict = 'sem_venda'
        verdictLabel = 'Sem venda'
        action = 'Revisar anúncios participantes, preço e ROAS objetivo.'
      } else if (breakEven !== null && acos !== null && acos > breakEven) {
        verdict = 'prejuizo'
        verdictLabel = 'Dá prejuízo'
        action = 'Subir o ROAS objetivo ou rever preço e custo: a venda por Ads custa mais do que deixa.'
      } else if (roasVsTarget === 'abaixo') {
        verdict = 'abaixo_do_objetivo'
        verdictLabel = 'Abaixo do objetivo'
        action = 'Ajustar lances/ROAS objetivo ou pausar anúncios drenando verba.'
      } else if (limit === 'orcamento' && (roasVsTarget === 'acima' || roasVsTarget === 'perto' || roasVsTarget === 'sem_objetivo')) {
        verdict = 'candidata_a_verba'
        verdictLabel = 'Candidata a mais verba'
        action = 'Aumentar orçamento diário gradualmente para capturar impressões perdidas.'
      } else if (limit === 'classificacao') {
        verdict = 'limitada_por_classificacao'
        verdictLabel = 'Limitada por classificação'
        action = 'Melhorar relevância, oferta ou revisar ROAS objetivo antes de aumentar verba.'
      }

      const codes: Array<'orcamento' | 'classificacao' | 'sem_gargalo'> = ['orcamento', 'classificacao', 'sem_gargalo']
      return {
        campaign,
        status: latest.status,
        daily_budget: latest.daily_budget !== null ? str2(latest.daily_budget) : null,
        roas_target: target !== null ? str2(target) : null,
        monthly_cap: latest.daily_budget !== null ? str2(latest.daily_budget * 30.4) : null,
        weeks: list.length,
        days: list.reduce((s, r) => s + daysBetweenInclusive(r.week_from, r.week_to), 0),
        spend: str2(spend),
        attributed_revenue: str2(rev),
        roas: roas !== null ? str2(roas) : null,
        acos_percent: acos !== null ? str2(acos) : null,
        roas_vs_target: roasVsTarget,
        roas_pct_of_target: roasPctOfTarget,
        share: {
          limit,
          weeks_with_share: cWith,
          weeks_without_share: cWithout,
          classes: codes.map((code) => ({
            code,
            rows: cShare.get(code)?.rows ?? 0,
            spend_pct: spend > 0 ? str2(((cShare.get(code)?.spend ?? 0) / spend) * 100) : null,
          })),
        },
        verdict,
        verdict_label: verdictLabel,
        action,
        evidence: [
          `Gasto: ${fmtBrMoney(spend)} · Receita atribuída: ${fmtBrMoney(rev)}`,
          ...(roas !== null ? [`ROAS: ${str2(roas)}x${target ? ` (objetivo ${str2(target)}x)` : ''}`] : []),
          ...(breakEven !== null && acos !== null ? [`ACOS: ${fmtBrPct(acos)} · equilíbrio: ${fmtBrPct(breakEven)} (custo em ${fmtBrPct(margins.campaigns.get(campaign)?.coveragePct ?? 0)} da receita)`] : []),
          ...(latest.share_lost_budget !== null ? [`Perda por orçamento: ${str2(latest.share_lost_budget)}%`] : []),
          ...(latest.share_lost_rank !== null ? [`Perda por classificação: ${str2(latest.share_lost_rank)}%`] : []),
        ],
        _spend: spend,
      }
    }).sort((a, b) => b._spend - a._spend)

    const verdictMap = new Map<string, { label: string; campaigns: number; spend: number }>()
    for (const c of campaigns) {
      const e = verdictMap.get(c.verdict) ?? { label: c.verdict_label, campaigns: 0, spend: 0 }
      e.campaigns += 1
      e.spend += c._spend
      verdictMap.set(c.verdict, e)
    }

    const codes: Array<'orcamento' | 'classificacao' | 'sem_gargalo'> = ['orcamento', 'classificacao', 'sem_gargalo']
    return {
      status: 'ok',
      period: { from: pFrom, to: pTo },
      weeks_used: weekKeys.length,
      days_used: daysUsed,
      weeks_excluded_partial: [],
      data_as_of: pTo,
      calculated_at: nowIso(),
      source: 'campaign_report',
      cap_month: pTo.slice(0, 7),
      money_source: 'campaign_report',
      reconciliation: null,
      totals: {
        campaigns: campaigns.length,
        spend: str2(totalSpend),
        attributed_revenue: str2(totalRev),
        roas: totalSpend > 0 ? str2(totalRev / totalSpend) : null,
        acos_percent: totalRev > 0 ? str2((totalSpend / totalRev) * 100) : null,
      },
      verdicts: [...verdictMap.entries()].map(([code, v]) => ({
        code,
        label: v.label,
        campaigns: v.campaigns,
        spend_pct: totalSpend > 0 ? str2((v.spend / totalSpend) * 100) : null,
      })),
      share: {
        rows_with_share: rowsWithShare,
        rows_without_share: rowsWithoutShare,
        classes: codes.map((code) => ({
          code,
          rows: globalShareCounts.get(code)?.rows ?? 0,
          spend_pct: totalSpend > 0 ? str2(((globalShareCounts.get(code)?.spend ?? 0) / totalSpend) * 100) : null,
        })),
      },
      campaigns: campaigns.map(({ _spend: _, ...rest }) => rest),
      how_to_read: [
        'Cada campanha é classificada pelo retorno (ROAS) contra o objetivo e pela participação de impressões perdida.',
        'Participação de impressões não é aditiva entre campanhas; os resumos contam linhas e fatia de gasto.',
      ],
    }
  }

  // --- Weekly Indicators (from ml_campaign_summary + ml_sales) ---

  getWeeklyIndicators(weeksLimit = 8): Record<string, unknown> | null {
    const source = this.campaignRows()
    if (source.length === 0) return null
    const periodKeys = [...new Set(campaignWeeks(source).map((r) => `${r.week_from}_${r.week_to}`))]
      .sort()
      .slice(-Math.max(1, weeksLimit))

    const salesRange = this.getDataRange().vendas
    const buckets = periodKeys.map((pk) => {
      const [from, to] = pk.split('_')
      const account = this.accountAds(from, to)
      const { facts: rows, spend, revenue: rev, impressions: imp, clicks, orders } = account
      const days = daysBetweenInclusive(from, to)
      const grossSales = this.salesLines
        .filter((l) => !isCancelledOrReturned(l.status_norm) && l.order_date >= from && l.order_date <= to)
        .reduce((s, l) => s + (l.line_amount ?? 0), 0)
      // Semana que passa da última venda importada não tem faturamento comparável.
      const hasGross = salesRange !== null && from >= salesRange.from && to <= salesRange.to
      return {
        from,
        to,
        days,
        campaigns: new Set(rows.map((r) => r.campaign)).size,
        spend,
        rev,
        imp,
        clicks,
        orders,
        grossSales: hasGross ? grossSales : null,
        roas: spend > 0 ? rev / spend : null,
        acos: rev > 0 ? (spend / rev) * 100 : null,
        tacos: this.tacosPct(account, this.salesLines),
        ctr: imp > 0 ? (clicks / imp) * 100 : null,
        cpc: clicks > 0 ? spend / clicks : null,
        cvr: clicks > 0 ? (orders / clicks) * 100 : null,
      }
    })

    const regular = buckets.every((b) => b.days === 7)
    const buildInd = (
      id: string,
      label: string,
      unit: 'currency' | 'percent' | 'multiple' | 'count',
      better: 'up' | 'down' | null,
      additive: boolean,
      vals: Array<number | null>,
    ) => {
      const formatted = vals.map((v) => (v === null ? null : unit === 'count' ? String(Math.round(v)) : str2(v)))
      const changes = vals.map((v, i) => {
        if (i === 0 || v === null || vals[i - 1] === null) return null
        if (additive && buckets[i].days !== buckets[i - 1].days) return null
        if (unit === 'percent') return ppChange(v, vals[i - 1])
        return pctChange(v, vals[i - 1]!)
      })
      const perDay = additive
        ? vals.map((v, i) => (v !== null && buckets[i].days > 0 ? str2(v / buckets[i].days) : null))
        : null
      return { id, label, unit, better, additive, values: formatted, changes, per_day: perDay }
    }

    return {
      status: 'ok',
      regular,
      weeks: buckets.map((b, i) => ({
        from: b.from,
        to: b.to,
        days: b.days,
        campaigns: b.campaigns,
        comparable_with_previous: i > 0 && b.days === buckets[i - 1].days,
      })),
      excluded_partial: [],
      indicators: [
        buildInd('gross_sales', 'Faturamento líquido (Vendas BR)', 'currency', 'up', true, buckets.map((b) => b.grossSales)),
        buildInd('spend', 'Investimento Ads', 'currency', null, true, buckets.map((b) => b.spend)),
        buildInd('attributed_revenue', 'Receita atribuída', 'currency', 'up', true, buckets.map((b) => b.rev)),
        buildInd('tacos', 'TACOS', 'percent', 'down', false, buckets.map((b) => b.tacos)),
        buildInd('roas', 'ROAS', 'multiple', 'up', false, buckets.map((b) => b.roas)),
        buildInd('acos', 'ACOS', 'percent', 'down', false, buckets.map((b) => b.acos)),
        buildInd('impressions', 'Impressões', 'count', 'up', true, buckets.map((b) => b.imp)),
        buildInd('clicks', 'Cliques', 'count', 'up', true, buckets.map((b) => b.clicks)),
        buildInd('ctr', 'CTR', 'percent', 'up', false, buckets.map((b) => b.ctr)),
        buildInd('cpc', 'CPC', 'currency', 'down', false, buckets.map((b) => b.cpc)),
        buildInd('orders', 'Pedidos Ads', 'count', 'up', true, buckets.map((b) => b.orders)),
        buildInd('cvr', 'CVR', 'percent', 'up', false, buckets.map((b) => b.cvr)),
      ],
      data_as_of: buckets[buckets.length - 1]?.to ?? null,
      calculated_at: nowIso(),
      source: 'campaign_report',
      how_to_read: [
        'As razões (ROAS, ACOS, CTR, CPC, CVR) são recalculadas sobre os somatórios de cada período.',
        'Quando os períodos não têm exatamente 7 dias, os gráficos exibem média por dia para os totais.',
      ],
    }
  }

  // --- Ads Budget (from ml_ads + ml_campaign_summary + ml_sales) ---

  /** Limite que a pessoa planeja por campanha contra o gasto dos relatórios. O orçamento diário do Mercado Ads é só referência. */
  getAdsBudget(month?: string | null): Record<string, unknown> | null {
    const range = this.getDataRange()
    const targetMonth = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
      ? month
      : range.ads.at(-1)?.to.slice(0, 7) ?? this.campaignSummaryRows[0]?.week_to.slice(0, 7) ?? new Date().toISOString().slice(0, 7)
    const limits = this.adsSettingsSource().limits(targetMonth)
    if (!this.hasAds() && !this.hasCampaignSummary() && limits.size === 0) return null
    const { names: labels } = this.adsSettingsSource().campaigns
    const bounds = monthBounds(targetMonth)
    const previous = prevMonthKey(targetMonth)
    const spendOf = (key: string) => {
      const b = monthBounds(key)
      const account = this.accountAds(b.from, b.to)
      const by = new Map<string, { spend: number; rev: number }>()
      for (const r of account.facts) {
        const e = by.get(r.campaign) ?? { spend: 0, rev: 0 }
        e.spend += r.spend
        e.rev += r.revenue
        by.set(r.campaign, e)
      }
      return { account, by }
    }
    const { account, by } = spendOf(targetMonth)
    const before = spendOf(previous)
    const daily = new Map<string, number>()
    const latest = new Map<string, string>()
    for (const r of this.campaignSummaryRows) {
      if (r.daily_budget === null || r.week_to < (latest.get(r.campaign) ?? '')) continue
      daily.set(r.campaign, r.daily_budget)
      latest.set(r.campaign, r.week_to)
    }
    const days = account.days.size
    const done = days >= bounds.days
    const factor = days > 0 ? bounds.days / days : null
    const pace = (limit: number | null, spend: number, projection: number | null): string => {
      if (days === 0) return limit === null ? 'sem_verba' : 'sem_dados'
      if (limit === null) return 'sem_verba'
      if (spend > limit) return 'estourou'
      if (projection === null) return 'sem_ritmo'
      if (limit === 0) return 'no_ritmo'
      return projection / limit > 1.05 ? 'acima_do_ritmo' : projection / limit < 0.8 ? 'abaixo_do_ritmo' : 'no_ritmo'
    }
    const amountOf = (key: string): number | null => {
      const raw = limits.get(key)?.amount ?? null
      return raw === null ? null : Number(raw)
    }
    const pctOf = (part: number | null, whole: number | null) => (part !== null && whole !== null && whole > 0 ? str2((part / whole) * 100) : null)
    const names = new Set([...by.keys(), ...before.by.keys(), ...[...limits.keys()].filter((k) => k !== ACCOUNT_LIMIT && amountOf(k) !== null)])
    const rows = [...names].map((campaign) => {
      const now = by.get(campaign) ?? { spend: 0, rev: 0 }
      const limit = amountOf(campaign)
      const projection = factor !== null ? now.spend * factor : null
      const perDay = daily.get(campaign) ?? null
      const entry = limits.get(campaign)
      return {
        campaign,
        display_name: labels.get(campaign) ?? null,
        budget: limit !== null ? str2(limit) : null,
        daily_budget: perDay !== null ? str2(perDay) : null,
        platform_budget: perDay !== null ? str2(perDay * bounds.days) : null,
        spend: days > 0 ? str2(now.spend) : null,
        pct_used: days > 0 ? pctOf(now.spend, limit) : null,
        projection: projection !== null ? str2(projection) : null,
        projection_pct: pctOf(projection, limit),
        attributed_revenue: days > 0 ? str2(now.rev) : null,
        acos: now.rev > 0 ? str2((now.spend / now.rev) * 100) : null,
        previous_month_spend: before.by.has(campaign) ? str2(before.by.get(campaign)!.spend) : before.account.days.size > 0 ? '0.00' : null,
        status: pace(limit, now.spend, projection),
        budget_updated_at: entry?.created_at ?? null,
        budget_author: entry?.author ?? null,
      }
    }).sort((a, b) => Number(b.spend ?? 0) - Number(a.spend ?? 0) || Number(b.budget ?? 0) - Number(a.budget ?? 0) || a.campaign.localeCompare(b.campaign, 'pt-BR'))

    const total = (list: Iterable<{ spend: number; rev: number }>, f: 'spend' | 'rev') => [...list].reduce((s, v) => s + v[f], 0)
    const spend = total(by.values(), 'spend')
    const revenue = total(by.values(), 'rev')
    const typed = rows.filter((r) => r.budget !== null)
    const sum = typed.length > 0 ? typed.reduce((s, r) => s + Number(r.budget), 0) : null
    const accountLimit = amountOf(ACCOUNT_LIMIT)
    const plan = accountLimit ?? sum
    const projection = factor !== null ? spend * factor : null
    // Soma de limites só se compara com o gasto das campanhas que têm limite; o limite da conta, com o gasto todo.
    const partial = accountLimit === null && typed.length > 0 && rows.some((r) => r.budget === null && Number(r.spend ?? 0) > 0)
    const compared = partial ? typed.reduce((s, r) => s + (by.get(r.campaign)?.spend ?? 0), 0) : spend
    const comparedProjection = factor !== null ? compared * factor : null
    const { sales, pct: tacos } = tacosParts(account, this.salesLines, range.vendas)
    const coverageTo = [...account.days].sort().at(-1) ?? null
    const platform = rows.filter((r) => r.platform_budget !== null && by.has(r.campaign)).reduce((s, r) => s + Number(r.platform_budget), 0)
    const warnings: string[] = []
    if (days === 0) warnings.push(coarseAdsNote(account.coarse) ?? `Nenhum relatório de Ads publicado dentro de ${fmtBrDate(bounds.from)} a ${fmtBrDate(bounds.to)}. Exporte o Product Ads do mês, do dia 1º até ontem.`)
    else if (!done) warnings.push(`Gasto até ${fmtBrDate(coverageTo!)} (${days} de ${bounds.days} dias). A projeção leva o gasto médio por dia até o fim do mês; é estimativa, não gasto.`)
    if (partial) warnings.push(`${typed.length} de ${rows.filter((r) => Number(r.spend ?? 0) > 0 || r.budget !== null).length} campanhas têm limite. O percentual usado compara só o gasto delas (${fmtBrMoney(compared)}) com a soma dos limites.`)
    if (accountLimit !== null && sum !== null && Math.abs(accountLimit - sum) >= 0.01) {
      warnings.push(`O limite da conta (${fmtBrMoney(accountLimit)}) é diferente da soma das campanhas (${fmtBrMoney(sum)}). A situação do total usa o limite da conta.`)
    }

    return {
      month: targetMonth,
      days_in_month: bounds.days,
      ads_coverage: { days, to: coverageTo, complete: done },
      previous_month: previous,
      rows,
      totals: {
        budget: plan !== null ? str2(plan) : null,
        campaign_budget_sum: sum !== null ? str2(sum) : null,
        account_budget: accountLimit !== null ? str2(accountLimit) : null,
        platform_budget: platform > 0 ? str2(platform) : null,
        spend: days > 0 ? str2(spend) : null,
        projection: projection !== null ? str2(projection) : null,
        /** Gasto e projeção que entram na comparação com `budget`: diferente do total quando só parte das campanhas tem limite. */
        compared_spend: days > 0 && plan !== null ? str2(compared) : null,
        compared_projection: plan !== null && comparedProjection !== null ? str2(comparedProjection) : null,
        limit_scope: plan === null ? null : partial ? 'campanhas_com_limite' : 'conta',
        pct_used: days > 0 ? pctOf(compared, plan) : null,
        projection_pct: pctOf(comparedProjection, plan),
        attributed_revenue: days > 0 ? str2(revenue) : null,
        acos: revenue > 0 ? str2((spend / revenue) * 100) : null,
        sales_in_ads_days: sales > 0 ? str2(sales) : null,
        tacos: tacos !== null ? str2(tacos) : null,
        previous_month_spend: before.account.days.size > 0 ? str2(total(before.by.values(), 'spend')) : null,
        status: pace(plan, compared, comparedProjection),
      },
      rules: {
        acima_do_ritmo: 'projeção mais de 5% acima do limite',
        abaixo_do_ritmo: 'projeção abaixo de 80% do limite',
        estourou: 'gasto já passou do limite',
      },
      warnings,
    }
  }

  // --- Listing Performance (from ml_listing_performance) ---

  getListingPerformance(params: Record<string, string | undefined>): Record<string, unknown> {
    if (this.listingPerfRows.length === 0) {
      return {
        items: [],
        total: 0,
        page: 1,
        page_size: 25,
        total_pages: 1,
        available: false,
        reason: 'Publique o relatório Desempenho das publicações para ver visitas, vendas e conversão por anúncio.',
        periods: [],
        notes: [],
        calculated_at: nowIso(),
      }
    }

    const periodMap = new Map<string, { period_start: string; period_end: string; rows: number }>()
    for (const r of this.listingPerfRows) {
      const k = `${r.period_start}_${r.period_end}`
      const e = periodMap.get(k) ?? { period_start: r.period_start, period_end: r.period_end, rows: 0 }
      e.rows += 1
      periodMap.set(k, e)
    }
    const periods = [...periodMap.values()].sort((a, b) => b.period_end.localeCompare(a.period_end))
    const selectedKey = params.period || `${periods[0].period_start}_${periods[0].period_end}`
    const [selFrom, selTo] = selectedKey.split('_')

    const baseRows = this.listingPerfRows.filter((r) => r.period_start === selFrom && r.period_end === selTo)
    const minVisits = 20
    const totVisits = baseRows.reduce((s, r) => s + (r.visits_unique ?? 0), 0)
    const totSales = baseRows.reduce((s, r) => s + (r.sales_count ?? 0), 0)
    const totUnits = baseRows.reduce((s, r) => s + (r.units ?? 0), 0)
    const totGross = baseRows.reduce((s, r) => s + (r.gross ?? 0), 0)
    const avgConv = totVisits > 0 ? (totSales / totVisits) * 100 : null

    const sellingListings = new Set(baseRows.filter((r) => (r.sales_count ?? 0) > 0).map((r) => r.listing_id))
    const countListings = (test: (r: ListingPerfRow) => boolean) => new Set(baseRows.filter(test).map((r) => r.listing_id)).size
    const segmentsCount: Record<string, number> = {
      vendem: 0,
      trafego_sem_venda: 0,
      pouco_trafego: 0,
      sem_visita: 0,
      sem_dados: 0,
      converte_acima_media: 0,
      experiencia_ruim: 0,
    }

    const book = this.costs()
    const periodLines = new Map<string, SalesLine[]>()
    for (const l of this.salesLines) {
      if (isCancelledOrReturned(l.status_norm) || !l.listing_id || !selFrom || !selTo || l.order_date < selFrom || l.order_date > selTo) continue
      const list = periodLines.get(costDigits(l.listing_id))
      if (list) list.push(l)
      else periodLines.set(costDigits(l.listing_id), [l])
    }
    const rowsPerListing = new Map<string, number>()
    for (const r of baseRows) rowsPerListing.set(r.listing_id, (rowsPerListing.get(r.listing_id) ?? 0) + 1)

    const skuListings = new Map<string, Set<string>>()
    for (const r of baseRows) if (r.sku) skuListings.set(r.sku, (skuListings.get(r.sku) ?? new Set<string>()).add(r.listing_id))
    /** Custo aceita digitação; tarifa e taxas vêm da venda. Sem venda no período não há tarifa a mostrar. */
    const listingInputs = (sku: string | null, listingId: string, lines: SalesLine[] | undefined) => {
      const typed = (sku ? book.entry('sku_unit_cost', sku, selTo) : null) ?? book.entry('sku_unit_cost', `MLB${costDigits(listingId)}`, selTo) ?? book.entry('sku_unit_cost', costDigits(listingId), selTo)
      const sold = lines ? summarize(lines, book) : null
      const rate = sold && sold.revenue > 0 ? (Math.abs(sold.fees) / sold.revenue) * 100 : null
      const sheet = { source: 'planilha', valid_from: null, editable: false }
      const noSale = { value: null, source: null, valid_from: null, editable: false, included: false, locked_reason: 'Sem venda no período: a tarifa aparece com a primeira venda.' }
      return {
        unit_cost: { value: typed?.value ?? null, source: typed ? 'manual' : null, valid_from: typed?.valid_from ?? null, editable: true, locked_reason: null, included: false, shared_with: sku ? skuListings.get(sku)?.size ?? 1 : 1 },
        fee_rate: rate !== null ? { ...sheet, value: str2(rate), included: false, locked_reason: 'A planilha de vendas já traz a tarifa deste anúncio.' } : noSale,
        fixed_fee: rate !== null ? { ...sheet, value: null, included: true, locked_reason: 'Já incluída na tarifa da planilha de vendas (tarifa + taxas).' } : noSale,
      }
    }

    const enriched = baseRows.map((r, idx) => {
      const lines = periodLines.get(costDigits(r.listing_id))
      const result = lines && rowsPerListing.get(r.listing_id) === 1 ? summarize(lines, book) : null
      const statusNorm = normalizeText(r.status)
      const active = r.status ? statusNorm === 'ativa' : null
      // A visita é do anúncio: a mesma em todas as variações dele.
      const v = r.listing_visits ?? r.visits_unique
      const sc = r.sales_count
      const conv = v !== null && v > 0 && sc !== null ? (sc / v) * 100 : r.conversion_sales_pct
      const convReliable = v !== null && v >= minVisits
      const expBad = normalizeText(r.experience).includes('ruim') || normalizeText(r.experience).includes('baixa')

      let segment: 'vendem' | 'trafego_sem_venda' | 'pouco_trafego' | 'sem_visita' | 'sem_dados' = 'sem_dados'
      if (v === null && sc === null) segment = 'sem_dados'
      else if (sellingListings.has(r.listing_id)) segment = 'vendem'
      else if (v !== null && v === 0) segment = 'sem_visita'
      else if (v !== null && v >= minVisits) segment = 'trafego_sem_venda'
      else segment = 'pouco_trafego'

      const aboveAvg = avgConv !== null && conv !== null && sc !== null && sc >= 2 && convReliable && conv > avgConv
      segmentsCount[segment] += 1
      if (aboveAvg) segmentsCount.converte_acima_media += 1
      if (expBad) segmentsCount.experiencia_ruim += 1

      return {
        listing_id: r.listing_id,
        title: r.title,
        variation: r.variation,
        sku: r.sku,
        status: r.status,
        active,
        visits_unique: v !== null ? String(Math.round(v)) : null,
        opinions_total: r.opinions_total ?? null,
        opinions_bad: r.opinions_bad ?? null,
        sales_count: r.sales_count !== null ? String(Math.round(r.sales_count)) : null,
        units: r.units !== null ? String(Math.round(r.units)) : null,
        gross: r.gross !== null ? str2(r.gross) : null,
        conversion_pct: conv !== null ? str2(conv) : null,
        conversion_reliable: convReliable,
        experience: r.experience,
        quality: r.quality,
        segment,
        above_average: aboveAvg,
        source_row: idx + 1,
        // Venda não diz a variação: anúncio com mais de uma linha no relatório fica sem resultado por linha.
        estimated_result: result && result.contribution !== null ? str2(result.contribution) : null,
        result_missing: !lines ? ['sales'] : !result ? ['variation'] : [...(result.goods === null ? ['unit_cost'] : []), ...(result.tax === null ? ['tax'] : [])],
        economics: null,
        inputs: listingInputs(r.sku, r.listing_id, lines),
        _visits: v ?? -1,
        _gross: r.gross ?? -1,
        _sales: r.sales_count ?? -1,
        _conv: conv ?? -1,
      }
    })

    let filtered = enriched
    if (params.segment) {
      if (params.segment === 'converte_acima_media') filtered = filtered.filter((r) => r.above_average)
      else if (params.segment === 'experiencia_ruim') {
        filtered = filtered.filter((r) => normalizeText(r.experience).includes('ruim') || normalizeText(r.experience).includes('baixa'))
      } else {
        filtered = filtered.filter((r) => r.segment === params.segment)
      }
    }
    if (params.status === 'ativa') filtered = filtered.filter((r) => r.active === true)
    if (params.status === 'inativa') filtered = filtered.filter((r) => r.active === false)
    if (params.q) {
      const q = normalizeText(params.q)
      filtered = filtered.filter(
        (r) => normalizeText(r.listing_id).includes(q) || normalizeText(r.title).includes(q) || normalizeText(r.sku).includes(q),
      )
    }

    const sort = params.sort || 'gross'
    const dir = params.direction === 'asc' ? 1 : -1
    filtered.sort((a, b) => {
      if (sort === 'visits') return (a._visits - b._visits) * dir
      if (sort === 'sales') return (a._sales - b._sales) * dir
      if (sort === 'conversion') return (a._conv - b._conv) * dir
      if (sort === 'title') return (a.title ?? '').localeCompare(b.title ?? '') * dir
      return (a._gross - b._gross) * dir
    })

    const page = Math.max(1, Number(params.page) || 1)
    const pageSize = Math.max(1, Math.min(200, Number(params.page_size) || 25))
    const total = filtered.length
    const start = (page - 1) * pageSize
    const slice = filtered.slice(start, start + pageSize).map(({ _visits: _, _gross: __, _sales: ___, _conv: ____, ...r }) => r)

    const withVisits = countListings((r) => (r.visits_unique ?? 0) > 0)
    const withSales = sellingListings.size
    const visitsNoSale = baseRows.filter((r) => !sellingListings.has(r.listing_id)).reduce((s, r) => s + (r.visits_unique ?? 0), 0)

    const sortedGross = [...baseRows].filter((r) => (r.gross ?? 0) > 0).sort((a, b) => (b.gross ?? 0) - (a.gross ?? 0))
    let cum = 0
    let for80 = 0
    for (const r of sortedGross) {
      cum += r.gross ?? 0
      for80 += 1
      if (totGross > 0 && cum / totGross >= 0.8) break
    }
    const top10Gross = sortedGross.slice(0, 10).reduce((s, r) => s + (r.gross ?? 0), 0)

    return {
      items: slice,
      total,
      page,
      page_size: pageSize,
      total_pages: Math.max(1, Math.ceil(total / pageSize)),
      available: true,
      periods,
      period: { from: selFrom, to: selTo },
      kpis: {
        rows: baseRows.length,
        listings: new Set(baseRows.map((r) => r.listing_id)).size,
        listings_active: countListings((r) => normalizeText(r.status) === 'ativa'),
        listings_with_visits: withVisits,
        listings_with_sales: withSales,
        visits_unique: String(Math.round(totVisits)),
        sales_count: String(Math.round(totSales)),
        units: String(Math.round(totUnits)),
        gross: totGross > 0 ? str2(totGross) : null,
        conversion_pct: avgConv !== null ? str2(avgConv) : null,
        visits_without_sales_pct: totVisits > 0 ? str2((visitsNoSale / totVisits) * 100) : null,
        min_visits: minVisits,
      },
      result_basis: 'sales',
      segments: segmentsCount,
      segment_labels: {
        vendem: 'Vendem',
        trafego_sem_venda: 'Visita sem venda',
        pouco_trafego: 'Pouco tráfego',
        sem_visita: 'Sem visita',
        sem_dados: 'Sem dados',
        converte_acima_media: 'Acima da média',
        experiencia_ruim: 'Experiência ruim',
      },
      concentration: {
        listings_with_gross: sortedGross.length,
        listings_for_80_pct: for80,
        top_10_share_pct: totGross > 0 ? str2((top10Gross / totGross) * 100) : null,
      },
      notes: ['Dados do relatório Desempenho das publicações.'],
      data_as_of: selTo,
      calculated_at: nowIso(),
    }
  }

  // --- Query catalog & Free Query engine ---

  getQueryCatalog(): Record<string, unknown> {
    return {
      data_range: this.getDataRange(),
      vendas: {
        dimensions: [
          { id: 'mes', label: 'Mês', time: true },
          { id: 'semana', label: 'Semana (início)', time: true },
          { id: 'dia', label: 'Dia', time: true },
          { id: 'status', label: 'Situação', time: false },
          { id: 'anuncio', label: 'Anúncio', time: false },
          { id: 'sku', label: 'SKU', time: false },
          { id: 'venda_por_ads', label: 'Venda por publicidade', time: false },
          { id: 'entrega', label: 'Forma de entrega', time: false },
          { id: 'uf', label: 'Estado do comprador', time: false },
          { id: 'loja', label: 'Loja oficial', time: false },
          { id: 'tipo_anuncio', label: 'Tipo de anúncio', time: false },
          { id: 'comprador', label: 'Tipo de comprador', time: false },
          { id: 'nota_fiscal', label: 'Situação da nota fiscal', time: false },
        ],
        metrics: [
          { id: 'faturamento_bruto', label: 'Faturamento bruto', unit: 'money', help: 'Soma de todos os itens vendidos, inclusive cancelados e devolvidos. Bate com o Mercado Livre.' },
          { id: 'faturamento_liquido', label: 'Faturamento líquido', unit: 'money', help: 'Itens sem os cancelados e devolvidos. Base de ticket, tarifa, frete e repasse.' },
          { id: 'cancelado_devolvido', label: 'Cancelado/devolvido', unit: 'money', help: 'Faturamento bruto dos itens cancelados ou devolvidos.' },
          { id: 'itens', label: 'Itens', unit: 'count', help: 'Linhas de venda, em qualquer situação.' },
          { id: 'pedidos', label: 'Pedidos', unit: 'count', help: 'Pedidos únicos não cancelados.' },
          { id: 'unidades', label: 'Unidades', unit: 'count', help: 'Unidades vendidas, sem canceladas e devolvidas.' },
          { id: 'preco_medio', label: 'Preço médio por unidade', unit: 'money', help: 'Faturamento líquido dividido por unidades.' },
          { id: 'reembolsos', label: 'Reembolsos', unit: 'money', help: 'Coluna de cancelamentos e reembolsos do relatório.' },
          { id: 'ticket_medio', label: 'Ticket médio', unit: 'money', help: 'Faturamento líquido dividido por pedidos.' },
          { id: 'tarifas', label: 'Tarifas ML', unit: 'money', help: 'Tarifas cobradas pelo Mercado Livre.' },
          { id: 'tarifa_pct', label: 'Tarifa %', unit: 'percent', help: 'Tarifas divididas pelo faturamento líquido.' },
          { id: 'frete', label: 'Frete vendedor', unit: 'money', help: 'Custo de envio pago pelo vendedor.' },
          { id: 'frete_pct', label: 'Frete %', unit: 'percent', help: 'Frete dividido pelo faturamento líquido.' },
          { id: 'repasse_ml', label: 'Repasse ML', unit: 'money', help: 'Valor líquido antes de custo do produto e Ads.' },
          { id: 'repasse_pct', label: 'Repasse %', unit: 'percent', help: 'Repasse dividido pelo faturamento líquido.' },
          { id: 'cancelamento_pct', label: 'Cancelado/devolvido % (itens)', unit: 'percent', help: 'Percentual de itens cancelados ou devolvidos.' },
        ],
        filters: ['busca', 'status', 'venda_por_ads', 'sku', 'anuncio'],
      },
      ads: {
        dimensions: [
          { id: 'campanha', label: 'Campanha', time: false },
          { id: 'anuncio', label: 'Anúncio patrocinado', time: false },
          { id: 'status', label: 'Status', time: false },
          { id: 'periodo', label: 'Período', time: true },
        ],
        metrics: [
          { id: 'gasto_ads', label: 'Investimento Ads', unit: 'money', help: 'Soma do investimento efetivo.' },
          { id: 'receita_ads', label: 'Receita atribuída', unit: 'money', help: 'Soma da receita atribuída pelo Mercado Ads.' },
          { id: 'acos', label: 'ACOS %', unit: 'percent', help: 'Investimento dividido pela receita atribuída.' },
          { id: 'roas', label: 'ROAS', unit: 'ratio', help: 'Receita atribuída dividida pelo investimento.' },
          { id: 'impressoes', label: 'Impressões', unit: 'count', help: 'Total de impressões.' },
          { id: 'cliques', label: 'Cliques', unit: 'count', help: 'Total de cliques.' },
          { id: 'ctr', label: 'CTR %', unit: 'percent', help: 'Cliques divididos por impressões.' },
          { id: 'cpc', label: 'CPC', unit: 'money', help: 'Investimento dividido por cliques.' },
          { id: 'pedidos_ads', label: 'Vendas atribuídas', unit: 'count', help: 'Pedidos atribuídos.' },
          { id: 'cvr', label: 'CVR %', unit: 'percent', help: 'Pedidos divididos por cliques.' },
        ],
        filters: ['busca', 'campanha', 'status', 'anuncio'],
      },
      vendas_x_ads: {
        dimensions: [{ id: 'anuncio', label: 'Anúncio', time: false }],
        metrics: [
          { id: 'faturamento_bruto', label: 'Faturamento líquido', unit: 'money', help: 'Vendas BR do anúncio, sem canceladas e devolvidas.' },
          { id: 'gasto_ads', label: 'Investimento Ads', unit: 'money', help: 'Investimento em Product Ads.' },
          { id: 'receita_ads', label: 'Receita atribuída', unit: 'money', help: 'Receita atribuída em Ads.' },
          { id: 'tacos', label: 'TACOS %', unit: 'percent', help: 'Investimento dividido pelo faturamento do anúncio.' },
          { id: 'acos', label: 'ACOS %', unit: 'percent', help: 'Investimento dividido pela receita atribuída.' },
          { id: 'participacao_ads', label: 'Receita de Ads % do faturamento', unit: 'percent', help: 'Receita atribuída dividida pelo faturamento do anúncio. Pode passar de 100%: a atribuição inclui outros anúncios.' },
          { id: 'resultado_apos_ads', label: 'Resultado após Ads (antes do CMV)', unit: 'money', help: 'Repasse do Mercado Livre menos o gasto em Ads. Não desconta o custo do produto nem imposto.' },
        ],
        filters: ['busca', 'anuncio'],
      },
      status_labels: STATUS_LABELS_PT,
    }
  }

  /** Mesma consulta da tela, inteira (todas as páginas), com período, regra e versão no cabeçalho. */
  exportFreeQueryCsv(body: Record<string, unknown>): string {
    type Result = {
      dimensions: Array<{ id: string; label: string }>
      metrics: Array<{ id: string; label: string; help: string | null }>
      rows: Array<{ keys: Record<string, string | null>; label: string | null; values: Record<string, string | null> }>
      totals: Record<string, string | null>
      has_more: boolean
      period: { from: string | null; to: string | null }
      calculated_at: string
      warnings: string[]
    }
    const run = (page: number) => this.runFreeQuery({ ...body, page, page_size: 500 }) as unknown as Result
    const first = run(1)
    const rows = [...first.rows]
    for (let page = 2, more = first.has_more; more; page += 1) {
      const next = run(page)
      rows.push(...next.rows)
      more = next.has_more
    }
    const text = (value: string | null) => {
      if (value === null) return ''
      const safe = value.replace(/"/g, '""')
      return /^[=+\-@\t\r]/.test(safe) ? `"'${safe}"` : `"${safe}"`
    }
    const number = (value: string | null | undefined) => (value == null ? '' : value.replace('.', ','))
    const range = this.getDataRange()
    const showTitle = ['anuncio', 'sku'].includes(first.dimensions[0]?.id ?? '')
    const head = [...first.dimensions.map((d) => d.label), ...(showTitle ? ['Título'] : []), ...first.metrics.map((m) => m.label)]
    return `\uFEFF${[
      `# Período: ${first.period.from ?? range.all?.from ?? 'início'} a ${first.period.to ?? range.all?.to ?? 'fim'}`,
      `# Dados até: ${range.all?.to ?? 'N/A'} | Calculado em: ${first.calculated_at} | Versão dos dados: ${this.version} | Moeda: BRL`,
      ...first.metrics.map((m) => `# ${m.label}: ${m.help ?? ''}`),
      ...first.warnings.map((w) => `# Aviso: ${w}`),
      head.map(text).join(';'),
      ...rows.map((r) => [
        ...first.dimensions.map((d) => text(r.keys[d.id] ?? null)),
        ...(showTitle ? [text(r.label)] : []),
        ...first.metrics.map((m) => number(r.values[m.id])),
      ].join(';')),
      [...first.dimensions.map((_, i) => (i === 0 ? '"Total"' : '')), ...(showTitle ? [''] : []), ...first.metrics.map((m) => number(first.totals[m.id]))].join(';'),
    ].join('\n')}\n`
  }

  private salesInRange(from: string | null, to: string | null): boolean {
    return this.salesLines.some((l) => (!from || l.order_date >= from) && (!to || l.order_date <= to))
  }

  runFreeQuery(body: Record<string, unknown>): Record<string, unknown> {
    const dataset = String(body.dataset || 'vendas') as 'vendas' | 'ads' | 'vendas_x_ads'
    const catalog = this.getQueryCatalog() as Record<string, { dimensions: Array<{ id: string; label: string }>; metrics: Array<{ id: string; label: string; unit: string; help: string | null }> }>
    const entry = catalog[dataset] ?? catalog.vendas
    const unknown = [
      ...(Array.isArray(body.dimensions) ? body.dimensions.map(String).filter((id) => !entry.dimensions.some((d) => d.id === id)) : []),
      ...(Array.isArray(body.metrics) ? body.metrics.map(String).filter((id) => !entry.metrics.some((m) => m.id === id)) : []),
    ]
    // Campo desconhecido é erro, não silêncio: descartá-lo respondia uma pergunta diferente da que foi feita.
    if (unknown.length) throw new Error(`Campo não disponível nesta base: ${unknown.join(', ')}.`)
    const idFilter = (raw: unknown): Set<string> | null =>
      Array.isArray(raw) && raw.length ? new Set(raw.map((v) => normalizeText(String(v)))) : null
    const dimIds = Array.isArray(body.dimensions) ? body.dimensions.map(String).filter((id) => entry.dimensions.some((d) => d.id === id)) : [entry.dimensions[0].id]
    const metIds = Array.isArray(body.metrics) ? body.metrics.map(String).filter((id) => entry.metrics.some((m) => m.id === id)) : entry.metrics.slice(0, 4).map((m) => m.id)
    const pFrom = typeof body.period_from === 'string' ? body.period_from : typeof (body.period as { from?: string } | undefined)?.from === 'string' ? (body.period as { from: string }).from : null
    const pTo = typeof body.period_to === 'string' ? body.period_to : typeof (body.period as { to?: string } | undefined)?.to === 'string' ? (body.period as { to: string }).to : null
    const filters = (body.filters ?? {}) as Record<string, unknown>
    const busca = typeof filters.busca === 'string' ? normalizeText(filters.busca) : ''
    const page = Math.max(1, Number(body.page) || 1)
    const pageSize = Math.max(1, Math.min(500, Number(body.page_size) || 25))
    const skuFilter = idFilter(filters.sku)
    const adFilter = idFilter(filters.anuncio)
    const campaignFilter = idFilter(filters.campanha)
    const sortBy = typeof body.sort === 'string' && body.sort ? body.sort : metIds[0] || dimIds[0]
    const sortDir = body.sort_dir === 'asc' ? 1 : -1

    const dimMeta = dimIds.map((id) => entry.dimensions.find((d) => d.id === id)!).filter(Boolean)
    const metMeta = metIds.map((id) => entry.metrics.find((m) => m.id === id)!).filter(Boolean)

    if (dataset === 'vendas') {
      const lines = this.salesLines.filter((l) => {
        if (pFrom && l.order_date < pFrom) return false
        if (pTo && l.order_date > pTo) return false
        if (busca && !normalizeText(l.title).includes(busca) && !normalizeText(l.sku).includes(busca) && !normalizeText(l.listing_id).includes(busca) && !normalizeText(l.order_number).includes(busca)) return false
        if (Array.isArray(filters.status) && filters.status.length && !filters.status.includes(l.status_norm)) return false
        if (filters.venda_por_ads === 'sim' && l.ad_sale !== true) return false
        if (filters.venda_por_ads === 'nao' && l.ad_sale !== false) return false
        if (skuFilter && !skuFilter.has(normalizeText(l.sku))) return false
        if (adFilter && !adFilter.has(normalizeText(l.listing_id))) return false
        return true
      })

      const keyOf = (l: SalesLine) =>
        dimIds.map((id) => {
          if (id === 'mes') return l.order_month
          if (id === 'semana') return weekStartMonday(l.order_date)
          if (id === 'dia') return l.order_date
          if (id === 'status') return l.status_norm
          if (id === 'anuncio') return l.listing_id ?? 'sem-id'
          if (id === 'sku') return l.sku ?? 'sem-sku'
          if (id === 'venda_por_ads') return l.ad_sale === true ? 'sim' : l.ad_sale === false ? 'nao' : 'nd'
          if (id === 'entrega') return l.logistic_label ?? 'Não informado'
          if (id === 'uf') return l.uf ?? 'Não informado'
          if (id === 'loja') return l.store ?? 'Não informado'
          if (id === 'tipo_anuncio') return l.listing_type ?? 'Não informado'
          if (id === 'comprador') return l.buyer_type === 'empresa' ? 'Empresa' : l.buyer_type === 'pessoa' ? 'Pessoa física' : 'Não informado'
          if (id === 'nota_fiscal') return l.invoice_status ?? 'Não informado'
          return 'todos'
        })

      const calcSalesBucket = (bucket: SalesLine[]) => {
        const active = bucket.filter((l) => !isCancelledOrReturned(l.status_norm))
        const grossAll = bucket.reduce((s, l) => s + (l.line_amount ?? 0), 0)
        const gross = active.reduce((s, l) => s + (l.line_amount ?? 0), 0)
        const orders = new Set(active.map((l) => l.order_number)).size
        const units = active.reduce((s, l) => s + l.units, 0)
        const fees = active.reduce((s, l) => s + (l.sale_fee ?? 0), 0)
        const ship = active.reduce((s, l) => s + (l.shipping_cost ?? 0), 0)
        const mlTot = active.reduce((s, l) => s + (l.ml_total ?? ((l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0))), 0)
        const cancelled = bucket.filter((l) => isCancelledOrReturned(l.status_norm)).length
        const values: Record<string, string | null> = {
          faturamento_bruto: str2(grossAll),
          faturamento_liquido: str2(gross),
          cancelado_devolvido: str2(grossAll - gross),
          itens: String(bucket.length),
          reembolsos: str2(bucket.reduce((s, l) => s + Math.abs(l.refund_amount ?? 0), 0)),
          preco_medio: units > 0 ? str2(gross / units) : null,
          pedidos: String(orders),
          unidades: String(Math.round(units)),
          ticket_medio: orders > 0 ? str2(gross / orders) : null,
          tarifas: str2(fees),
          tarifa_pct: gross > 0 ? ratioStr(fees * 100, gross) : null,
          frete: str2(ship),
          frete_pct: gross > 0 ? ratioStr(ship * 100, gross) : null,
          repasse_ml: str2(mlTot),
          repasse_pct: gross > 0 ? ratioStr(mlTot * 100, gross) : null,
          cancelamento_pct: bucket.length > 0 ? str2((cancelled / bucket.length) * 100) : null,
        }
        return values
      }

      const groups = new Map<string, { keys: Record<string, string | null>; label: string | null; lines: SalesLine[] }>()
      for (const l of lines) {
        const kv = keyOf(l)
        const gKey = kv.join('\0')
        const existing = groups.get(gKey)
        if (existing) existing.lines.push(l)
        else {
          const keysObj: Record<string, string | null> = {}
          dimIds.forEach((id, i) => {
            keysObj[id] = kv[i]
          })
          const label = dimIds[0] === 'anuncio' ? l.title ?? kv[0] : dimIds[0] === 'status' ? STATUS_LABELS_PT[kv[0]] ?? kv[0] : kv[0]
          groups.set(gKey, { keys: keysObj, label, lines: [l] })
        }
      }

      const allRows = [...groups.values()].map((g) => {
        const values = calcSalesBucket(g.lines)
        const coverage = Object.fromEntries(metIds.map((m) => [m, { status: values[m] === null ? 'unavailable' : 'ok', known_lines: g.lines.length, lines: g.lines.length }]))
        return { keys: g.keys, label: g.label, values: Object.fromEntries(metIds.map((m) => [m, values[m] ?? null])), coverage }
      })

      allRows.sort((a, b) => {
        if (dimIds.includes(sortBy)) return String(a.keys[sortBy] ?? '').localeCompare(String(b.keys[sortBy] ?? '')) * sortDir
        return (Number(a.values[sortBy] ?? -Infinity) - Number(b.values[sortBy] ?? -Infinity)) * sortDir
      })

      // Sem venda importada no período o total é desconhecido, não zero.
      const totalsAll = lines.length > 0 || this.salesInRange(pFrom, pTo) ? calcSalesBucket(lines) : {}
      const totals = Object.fromEntries(metIds.map((m) => [m, totalsAll[m] ?? null]))
      const totalsCoverage = Object.fromEntries(metIds.map((m) => [m, { status: totals[m] === null ? 'unavailable' : 'ok', known_lines: lines.length, lines: lines.length }]))
      const start = (page - 1) * pageSize
      return {
        dataset,
        dimensions: dimMeta,
        metrics: metMeta,
        rows: allRows.slice(start, start + pageSize),
        totals,
        totals_coverage: totalsCoverage,
        page,
        page_size: pageSize,
        total: allRows.length,
        has_more: start + pageSize < allRows.length,
        sort: { by: sortBy, dir: sortDir === 1 ? 'asc' : 'desc' },
        period: { from: pFrom, to: pTo },
        lines_used: { vendas: lines.length, ads: 0 },
        alignment: null,
        ads_excluded_periods: [],
        warnings: lines.length === 0 ? ['Nenhum registro de Vendas BR encontrado para o período selecionado.'] : [],
        calculated_at: nowIso(),
      }
    }

    if (dataset === 'ads') {
      const rows = this.adsRows.filter((r) => {
        if (!r.has_activity) return false
        if (pFrom && pTo && !periodFits(pFrom, pTo, r.period_start, r.period_end)) return false
        if (busca && !normalizeText(r.title).includes(busca) && !normalizeText(r.ad_id).includes(busca) && !normalizeText(r.campaign).includes(busca)) return false
        if (adFilter && !adFilter.has(normalizeText(r.ad_id))) return false
        if (campaignFilter && !campaignFilter.has(normalizeText(r.campaign))) return false
        return true
      })

      const calcAdsBucket = (bucket: AdsRow[]) => {
        const s = bucket.reduce((a, r) => a + r.spend, 0)
        const rv = bucket.reduce((a, r) => a + r.attributed_revenue, 0)
        const imp = bucket.reduce((a, r) => a + r.impressions, 0)
        const clk = bucket.reduce((a, r) => a + r.clicks, 0)
        const ord = bucket.reduce((a, r) => a + r.total_orders, 0)
        return {
          gasto_ads: str2(s),
          receita_ads: str2(rv),
          acos: rv > 0 ? str2((s / rv) * 100) : null,
          roas: s > 0 ? str2(rv / s) : null,
          impressoes: String(imp),
          cliques: String(clk),
          ctr: imp > 0 ? str2((clk / imp) * 100) : null,
          cpc: clk > 0 ? str2(s / clk) : null,
          pedidos_ads: String(ord),
          cvr: clk > 0 ? str2((ord / clk) * 100) : null,
        } as Record<string, string | null>
      }

      const groups = new Map<string, { keys: Record<string, string | null>; label: string | null; rows: AdsRow[] }>()
      for (const r of rows) {
        const kv = dimIds.map((id) => {
          if (id === 'campanha') return r.campaign
          if (id === 'anuncio') return r.ad_id
          if (id === 'status') return r.status ?? 'sem-status'
          if (id === 'periodo') return `${r.period_start}_${r.period_end}`
          return 'todos'
        })
        const gKey = kv.join('\0')
        const e = groups.get(gKey)
        if (e) e.rows.push(r)
        else {
          const keysObj: Record<string, string | null> = {}
          dimIds.forEach((id, i) => {
            keysObj[id] = kv[i]
          })
          groups.set(gKey, { keys: keysObj, label: dimIds[0] === 'anuncio' ? r.title ?? kv[0] : kv[0], rows: [r] })
        }
      }

      const allRows = [...groups.values()].map((g) => {
        const values = calcAdsBucket(g.rows)
        const coverage = Object.fromEntries(metIds.map((m) => [m, { status: values[m] === null ? 'unavailable' : 'ok', known_lines: g.rows.length, lines: g.rows.length }]))
        return { keys: g.keys, label: g.label, values: Object.fromEntries(metIds.map((m) => [m, values[m] ?? null])), coverage }
      })
      allRows.sort((a, b) => {
        if (dimIds.includes(sortBy)) return String(a.keys[sortBy] ?? '').localeCompare(String(b.keys[sortBy] ?? '')) * sortDir
        return (Number(a.values[sortBy] ?? -Infinity) - Number(b.values[sortBy] ?? -Infinity)) * sortDir
      })

      const totalsAll = rows.length > 0 || this.adsRows.some((r) => periodFits(pFrom, pTo, r.period_start, r.period_end)) ? calcAdsBucket(rows) : {}
      const totals = Object.fromEntries(metIds.map((m) => [m, totalsAll[m] ?? null]))
      const totalsCoverage = Object.fromEntries(metIds.map((m) => [m, { status: totals[m] === null ? 'unavailable' : 'ok', known_lines: rows.length, lines: rows.length }]))
      const start = (page - 1) * pageSize
      return {
        dataset,
        dimensions: dimMeta,
        metrics: metMeta,
        rows: allRows.slice(start, start + pageSize),
        totals,
        totals_coverage: totalsCoverage,
        page,
        page_size: pageSize,
        total: allRows.length,
        has_more: start + pageSize < allRows.length,
        sort: { by: sortBy, dir: sortDir === 1 ? 'asc' : 'desc' },
        period: { from: pFrom, to: pTo },
        lines_used: { vendas: 0, ads: rows.length },
        alignment: null,
        ads_excluded_periods: [],
        warnings: rows.length === 0 ? ['Nenhum registro de Product Ads encontrado para o período selecionado.'] : [],
        calculated_at: nowIso(),
      }
    }

    // vendas_x_ads joined by listing_id. Gasto e venda só se comparam nos mesmos dias.
    const adsPeriods = distinctPeriods(this.adsRows.filter((r) => periodFits(pFrom, pTo, r.period_start, r.period_end)), (r) => ({ from: r.period_start, to: r.period_end }))
    const measured = (day: string) => adsPeriods.length === 0 || adsPeriods.some((p) => day >= p.from && day <= p.to)
    let unmatchedSales = 0
    const salesByAd = new Map<string, { title: string | null; gross: number; payout: number }>()
    for (const l of this.salesLines) {
      if (isCancelledOrReturned(l.status_norm) || !l.listing_id) continue
      if (pFrom && l.order_date < pFrom) continue
      if (pTo && l.order_date > pTo) continue
      if (adFilter && !adFilter.has(normalizeText(l.listing_id))) continue
      if (!measured(l.order_date)) { unmatchedSales += 1; continue }
      const e = salesByAd.get(l.listing_id) ?? { title: l.title, gross: 0, payout: 0 }
      e.gross += l.line_amount ?? 0
      e.payout += l.ml_total ?? ((l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0))
      salesByAd.set(l.listing_id, e)
    }
    const adsByAd = new Map<string, { title: string | null; spend: number; rev: number }>()
    for (const r of this.adsRows) {
      if (!r.has_activity) continue
      if (pFrom && pTo && !periodFits(pFrom, pTo, r.period_start, r.period_end)) continue
      if (adFilter && !adFilter.has(normalizeText(r.ad_id))) continue
      const e = adsByAd.get(r.ad_id) ?? { title: r.title, spend: 0, rev: 0 }
      e.spend += r.spend
      e.rev += r.attributed_revenue
      adsByAd.set(r.ad_id, e)
    }
    // Sem relatório de Ads no período o gasto é desconhecido, não zero; o mesmo vale para vendas.
    const hasAds = adsByAd.size > 0
    const hasSales = salesByAd.size > 0
    const crossValues = (gross: number, payout: number, spend: number, rev: number): Record<string, string | null> => ({
      faturamento_bruto: hasSales ? str2(gross) : null,
      gasto_ads: hasAds ? str2(spend) : null,
      receita_ads: hasAds ? str2(rev) : null,
      tacos: hasAds && gross > 0 ? str2((spend / gross) * 100) : null,
      acos: rev > 0 ? str2((spend / rev) * 100) : null,
      participacao_ads: hasAds && gross > 0 ? str2((rev / gross) * 100) : null,
      resultado_apos_ads: hasAds && hasSales ? str2(payout - spend) : null,
    })
    const ids = [...new Set([...salesByAd.keys(), ...adsByAd.keys()])]
    const allRows = ids
      .map((id) => {
        const s = salesByAd.get(id)
        const a = adsByAd.get(id)
        const vals = crossValues(s?.gross ?? 0, s?.payout ?? 0, a?.spend ?? 0, a?.rev ?? 0)
        return {
          keys: { anuncio: id },
          label: s?.title ?? a?.title ?? id,
          values: Object.fromEntries(metIds.map((m) => [m, vals[m] ?? null])),
          coverage: Object.fromEntries(metIds.map((m) => [m, { status: vals[m] === null ? 'unavailable' : 'ok', known_lines: 1, lines: 1 }])),
        }
      })
      .filter((r) => !busca || normalizeText(r.label).includes(busca) || normalizeText(r.keys.anuncio).includes(busca))
      .sort((a, b) => (Number(a.values[sortBy] ?? -Infinity) - Number(b.values[sortBy] ?? -Infinity)) * sortDir)

    const totGross = [...salesByAd.values()].reduce((s, v) => s + v.gross, 0)
    const totSpend = [...adsByAd.values()].reduce((s, v) => s + v.spend, 0)
    const totRev = [...adsByAd.values()].reduce((s, v) => s + v.rev, 0)
    const totPayout = [...salesByAd.values()].reduce((s, v) => s + v.payout, 0)
    const totVals = crossValues(totGross, totPayout, totSpend, totRev)
    const start = (page - 1) * pageSize
    return {
      dataset,
      dimensions: dimMeta,
      metrics: metMeta,
      rows: allRows.slice(start, start + pageSize),
      totals: Object.fromEntries(metIds.map((m) => [m, totVals[m] ?? null])),
      totals_coverage: Object.fromEntries(metIds.map((m) => [m, { status: totVals[m] === null ? 'unavailable' : 'ok', known_lines: allRows.length, lines: allRows.length }])),
      page,
      page_size: pageSize,
      total: allRows.length,
      has_more: start + pageSize < allRows.length,
      sort: { by: sortBy, dir: sortDir === 1 ? 'asc' : 'desc' },
      period: { from: pFrom, to: pTo },
      lines_used: { vendas: this.salesLines.length, ads: this.adsRows.length },
      alignment: null,
      ads_excluded_periods: [],
      warnings: hasAds ? (unmatchedSales > 0 ? [`${unmatchedSales.toLocaleString('pt-BR')} vendas de dias sem relatório de Ads ficaram fora: gasto e venda só se comparam nos mesmos dias.`] : []) : ['Sem relatório de Product Ads neste período: gasto, receita de Ads e razões ficam indisponíveis, não zerados.'],
      calculated_at: nowIso(),
    }
  }

  getManagementDashboard(params?: {
    month?: string | null
    brand?: string | null
    campaign?: string | null
    planningStore?: PlanningStore
  }): Record<string, unknown> {
    const monthSet = new Set<string>()
    for (const r of this.campaignSummaryRows) monthSet.add(r.week_to.slice(0, 7))
    for (const r of this.campaignPlacementRows) monthSet.add(r.week_to.slice(0, 7))
    for (const r of this.adsRows) monthSet.add(r.period_end.slice(0, 7))
    for (const l of this.salesLines) monthSet.add(l.order_month)
    for (const r of this.businessRows) {
      if (r.row_kind === 'month' && /^\d{4}-\d{2}$/.test(r.label)) monthSet.add(r.label)
    }
    const monthsAvailable = [...monthSet].sort((a, b) => b.localeCompare(a))
    if (monthsAvailable.length === 0) {
      return {
        status: 'unavailable',
        month: null,
        months_available: [],
        brand: null,
        brands_available: [],
        campaign: null,
        campaigns_available: [],
        period: null,
        data_as_of: null,
        calculated_at: nowIso(),
        kpis: { spend: null, revenue: null, roas: null, acos_pct: null, tacos_pct: null, clicks: null, orders: null },
        tacos: null,
        prev_kpis: null,
        levels: [],
        bars: [],
        trend: [],
        brands: [],
        sales_by_status: [],
        ml_breakdown: null,
        notes: [],
        source: 'in-memory',
      }
    }

    const activeMonth =
      params?.month && monthsAvailable.includes(params.month) ? params.month : monthsAvailable[0]
    const bounds = monthBounds(activeMonth)
    const prevYm = prevMonthKey(activeMonth)
    const prevBounds = monthBounds(prevYm)

    const filterBrand = params?.brand?.trim() || ''
    const filterCampaign = params?.campaign?.trim() || ''

    type CampRow = {
      campaign: string
      spend: number
      revenue: number
      clicks: number
      orders: number
      from: string
      to: string
      lost_budget_pct: number | null
      lost_rank_pct: number | null
      impressions: number
    }

    const extractCampRows = (ymBounds: { from: string; to: string }): { source: string; rows: CampRow[] } => {
      const { source, facts } = this.accountAds(ymBounds.from, ymBounds.to)
      return { source, rows: facts }
    }

    const curAccount = this.accountAds(bounds.from, bounds.to)
    const curData = extractCampRows(bounds)
    const prevData = extractCampRows(prevBounds)

    const campaignsAvailable = [...new Set(curData.rows.map((r) => r.campaign))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
    const scopedRows = curData.rows.filter((r) => (!filterCampaign || r.campaign === filterCampaign))

    const sumSpend = scopedRows.reduce((s, r) => s + r.spend, 0)
    const sumRev = scopedRows.reduce((s, r) => s + r.revenue, 0)
    const sumClicks = scopedRows.reduce((s, r) => s + r.clicks, 0)
    const sumOrders = scopedRows.reduce((s, r) => s + r.orders, 0)
    const hasAds = scopedRows.length > 0

    const breakdown = this.computeMonthBreakdown(activeMonth, params?.planningStore?.getMonthlyAdjustment(activeMonth))
    // Venda bruta inclui canceladas: como divisor, o TACOS sairia menor sem ninguém ver.
    const denomGrossOrNet = breakdown.net_valid !== null ? Number(breakdown.net_valid) : null
    // TACOS é da conta: gasto de uma campanha não se divide pela venda de toda a loja.
    const monthLines = this.salesLines.filter((l) => l.order_month === activeMonth)
    const tacosPct = filterCampaign
      ? null
      : monthLines.length > 0
        ? this.tacosPct(curAccount, monthLines)
        : hasAds && denomGrossOrNet !== null && denomGrossOrNet > 0 ? (sumSpend / denomGrossOrNet) * 100 : null

    const prevSpend = prevData.rows.reduce((s, r) => s + r.spend, 0)
    const prevRev = prevData.rows.reduce((s, r) => s + r.revenue, 0)
    const prevBreakdown = this.computeMonthBreakdown(prevYm, params?.planningStore?.getMonthlyAdjustment(prevYm))
    const prevDenom = prevBreakdown.net_valid !== null ? Number(prevBreakdown.net_valid) : null

    // Bars grouped by campaign
    const barMap = new Map<string, { spend: number; revenue: number; clicks: number; orders: number; lbSum: number; lrSum: number; shareN: number }>()
    for (const r of scopedRows) {
      const e = barMap.get(r.campaign) ?? { spend: 0, revenue: 0, clicks: 0, orders: 0, lbSum: 0, lrSum: 0, shareN: 0 }
      e.spend += r.spend
      e.revenue += r.revenue
      e.clicks += r.clicks
      e.orders += r.orders
      if (r.lost_budget_pct !== null) {
        // Participação de impressões: média ponderada, não média simples dos dias.
        e.lbSum += r.lost_budget_pct * r.impressions
        e.lrSum += (r.lost_rank_pct ?? 0) * r.impressions
        e.shareN += r.impressions
      }
      barMap.set(r.campaign, e)
    }
    const bars = [...barMap.entries()]
      .sort((a, b) => b[1].spend - a[1].spend)
      .slice(0, 12)
      .map(([camp, v]) => ({
        campaign: camp,
        brand: null,
        kind: 'product_ads',
        spend: str2(v.spend),
        revenue: str2(v.revenue),
        roas: v.spend > 0 ? str2(v.revenue / v.spend) : null,
        clicks: String(Math.round(v.clicks)),
        orders: String(Math.round(v.orders)),
        lost_budget_pct: v.shareN > 0 ? str2(v.lbSum / v.shareN) : null,
        lost_rank_pct: v.shareN > 0 ? str2(v.lrSum / v.shareN) : null,
      }))

    // Weekly trend blocks
    const blockMap = new Map<string, { from: string; to: string; spend: number; revenue: number }>()
    for (const r of scopedRows) {
      const key = periodWeek(r.from, r.to) ?? `${r.from}|${r.to}`
      const e = blockMap.get(key) ?? { from: r.from, to: r.to, spend: 0, revenue: 0 }
      if (r.from < e.from) e.from = r.from
      if (r.to > e.to) e.to = r.to
      e.spend += r.spend
      e.revenue += r.revenue
      blockMap.set(key, e)
    }
    const trend = [...blockMap.values()]
      .sort((a, b) => a.from.localeCompare(b.from))
      .map((b) => ({
        from: b.from,
        to: b.to,
        spend: str2(b.spend),
        revenue: str2(b.revenue),
        roas: b.spend > 0 ? str2(b.revenue / b.spend) : null,
      }))

    // Top ad level
    const adsInMonth = this.adsRows.filter((r) => periodFits(bounds.from, bounds.to, r.period_start, r.period_end))
    const topAd = [...adsInMonth].sort((a, b) => b.spend - a.spend)[0]
    const totalAdsSpend = adsInMonth.reduce((s, r) => s + r.spend, 0)
    const levels: Array<Record<string, unknown>> = []
    if (hasAds) {
      levels.push({
        level: 'account',
        label: 'Conta',
        name: 'Loja Principal',
        spend: str2(sumSpend),
        revenue: str2(sumRev),
        share_pct: '100.0',
        share_label: 'do mês',
        source: curData.source,
      })
    }
    if (bars.length > 0) {
      const topCamp = bars[0]
      levels.push({
        level: 'campaign',
        label: 'Campanha líder',
        name: topCamp.campaign,
        spend: topCamp.spend,
        revenue: topCamp.revenue,
        share_pct: sumSpend > 0 ? str2((Number(topCamp.spend) / sumSpend) * 100) : null,
        share_label: 'das campanhas',
        source: curData.source,
      })
    }
    if (topAd) {
      levels.push({
        level: 'ad',
        label: 'Anúncio líder',
        name: topAd.title ?? topAd.ad_id,
        spend: str2(topAd.spend),
        revenue: str2(topAd.attributed_revenue),
        share_pct: totalAdsSpend > 0 ? str2((topAd.spend / totalAdsSpend) * 100) : null,
        share_label: 'dos anúncios',
        source: 'Product Ads por anúncio',
      })
    }

    // Sales by status rows (Vendas Brutas ML, Válidas/Entregues, Canceladas, Devolvidas)
    const salesInMonth = this.salesLines.filter((l) => l.order_month === activeMonth)
    const salesByStatus: Array<Record<string, unknown>> = []
    if (salesInMonth.length > 0) {
      const valid = salesInMonth.filter((l) => !isCancelledOrReturned(l.status_norm))
      const canc = salesInMonth.filter((l) => l.status_norm === 'cancelada')
      const ret = salesInMonth.filter((l) => l.status_norm === 'devolvida')
      const totalOrdersAll = new Set(salesInMonth.map((l) => l.order_number)).size
      const totalGrossMl = salesInMonth.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const makeStatusRow = (group: string, label: string, recognized: boolean, list: SalesLine[], useRefundFallback = false) => {
        const orders = new Set(list.map((l) => l.order_number)).size
        const items = Math.round(list.reduce((s, l) => s + l.units, 0))
        const rev = list.reduce(
          (s, l) => s + (useRefundFallback && (l.line_amount ?? 0) === 0 ? Math.abs(l.refund_amount ?? 0) : (l.line_amount ?? 0)),
          0,
        )
        return {
          status_group: group,
          label,
          recognized,
          orders: String(orders),
          items,
          gross_revenue: str2(rev),
          avg_ticket: orders > 0 ? str2(rev / orders) : null,
          share_pct: totalOrdersAll > 0 ? str2((orders / totalOrdersAll) * 100) : null,
          revenue_share_pct: totalGrossMl > 0 ? str2((rev / totalGrossMl) * 100) : null,
        }
      }
      salesByStatus.push(
        makeStatusRow('valid', 'Entregues / Vendas Líquidas', true, valid),
        makeStatusRow('cancelled', 'Canceladas', false, canc),
        makeStatusRow('returned', 'Devolvidas / Reembolsadas', false, ret, true),
      )
    } else if (breakdown.source === 'ml_business_evolution' && breakdown.gross_ml !== null) {
      const ordersAll = breakdown.orders_all || 0
      const grossMlNum = Number(breakdown.gross_ml)
      const mkBiz = (group: string, label: string, recognized: boolean, ord: number | null, valStr: string | null) => {
        const v = valStr !== null ? Number(valStr) : 0
        return {
          status_group: group,
          label,
          recognized,
          orders: ord !== null ? String(ord) : null,
          items: ord,
          gross_revenue: valStr,
          avg_ticket: ord && valStr !== null ? str2(v / ord) : null,
          share_pct: ordersAll > 0 && ord !== null ? str2((ord / ordersAll) * 100) : null,
          revenue_share_pct: grossMlNum > 0 && valStr !== null ? str2((v / grossMlNum) * 100) : null,
        }
      }
      salesByStatus.push(
        mkBiz('valid', 'Vendas Líquidas (estimado sem canceladas/devolvidas)', true, breakdown.orders_valid, breakdown.net_valid),
        mkBiz('cancelled', 'Canceladas (Evolução do Negócio)', false, breakdown.cancelled_orders, breakdown.cancelled_amount),
        mkBiz('returned', 'Devolvidas (Evolução do Negócio)', false, breakdown.returned_orders, breakdown.returned_amount),
      )
    }

    const periodDates = scopedRows.flatMap((r) => [r.from, r.to]).sort()
    const dataAsOf = periodDates[periodDates.length - 1] ?? this.getDataRange().vendas?.to ?? null

    return {
      status: hasAds || salesByStatus.length > 0 ? 'ok' : 'unavailable',
      month: activeMonth,
      months_available: monthsAvailable,
      brand: filterBrand || null,
      brands_available: [],
      campaign: filterCampaign || null,
      campaigns_available: campaignsAvailable,
      period: periodDates.length > 0 ? { from: periodDates[0], to: periodDates[periodDates.length - 1] } : bounds,
      data_as_of: dataAsOf,
      calculated_at: nowIso(),
      kpis: {
        spend: hasAds ? str2(sumSpend) : null,
        revenue: hasAds ? str2(sumRev) : null,
        roas: hasAds && sumSpend > 0 ? str2(sumRev / sumSpend) : null,
        acos_pct: hasAds && sumRev > 0 ? str2((sumSpend / sumRev) * 100) : null,
        tacos_pct: tacosPct !== null ? str2(tacosPct) : null,
        clicks: hasAds ? String(Math.round(sumClicks)) : null,
        orders: hasAds ? String(Math.round(sumOrders)) : null,
      },
      tacos: tacosPct !== null
        ? {
            tacos_pct: str2(tacosPct),
            basis: breakdown.source === 'ml_sales' ? 'sales_report_recognized' : 'gross_traffic',
            basis_label: breakdown.source === 'ml_sales' ? 'vendas líquidas ML' : 'evolução do negócio',
            spend: str2(sumSpend),
            denominator: str2(denomGrossOrNet!),
            denominator_source: breakdown.source,
            partial: false,
            note: 'TACOS calculado sobre os lotes publicados no mesmo mês.',
          }
        : null,
      prev_kpis: prevData.rows.length > 0
        ? {
            month: prevYm,
            spend: str2(prevSpend),
            revenue: str2(prevRev),
            roas: prevSpend > 0 ? str2(prevRev / prevSpend) : null,
            acos_pct: prevRev > 0 ? str2((prevSpend / prevRev) * 100) : null,
            tacos_pct: prevDenom !== null && prevDenom > 0 ? str2((prevSpend / prevDenom) * 100) : null,
          }
        : null,
      levels,
      bars,
      trend,
      brands: [],
      brands_note: 'Mapeamento por marca opcional: importe ou associe marcas para segmentar o teto.',
      sales_by_status: salesByStatus,
      ml_breakdown: breakdown,
      notes: [],
      source: curData.source,
    }
  }

  getConversionFunnel(params?: { date_from?: string; date_to?: string }): Record<string, unknown> {
    const range = this.getDataRange()
    const latestMonth = this.getBreakdownMonths()[0] ?? new Date().toISOString().slice(0, 7)
    const fallbackBounds = monthBounds(latestMonth)
    const adsPeriod =
      range.ads.length > 0
        ? { from: range.ads[0].from, to: range.ads[range.ads.length - 1].to }
        : { from: null, to: null }
    const salesPeriod = range.vendas ?? { from: null, to: null }

    const pFrom = params?.date_from || adsPeriod.from || salesPeriod.from || fallbackBounds.from
    const pTo = params?.date_to || adsPeriod.to || salesPeriod.to || fallbackBounds.to

    const adsIn = this.adsRows.filter((r) => periodFits(pFrom, pTo, r.period_start, r.period_end))
    const salesIn = this.salesLines.filter((l) => l.order_date >= pFrom && l.order_date <= pTo)
    const validSales = salesIn.filter((l) => !isCancelledOrReturned(l.status_norm))
    const cancelledSales = salesIn.filter((l) => l.status_norm === 'cancelada')
    const returnedSales = salesIn.filter((l) => l.status_norm === 'devolvida')

    const imp = adsIn.reduce((s, r) => s + r.impressions, 0)
    const clicks = adsIn.reduce((s, r) => s + r.clicks, 0)
    const spend = adsIn.reduce((s, r) => s + r.spend, 0)
    const attrRev = adsIn.reduce((s, r) => s + r.attributed_revenue, 0)
    const attrOrders = adsIn.reduce((s, r) => s + r.total_orders, 0)
    const directRev = adsIn.reduce((s, r) => s + (r.direct_revenue ?? 0), 0)
    const indirectRev = adsIn.reduce((s, r) => s + (r.indirect_revenue ?? 0), 0)
    const hasSplit = adsIn.length > 0 && adsIn.every((r) => r.direct_revenue !== null && r.indirect_revenue !== null)

    const validOrders = new Set(validSales.map((l) => l.order_number)).size
    const cancOrders = new Set(cancelledSales.map((l) => l.order_number)).size
    const retOrders = new Set(returnedSales.map((l) => l.order_number)).size
    const totalOrders = new Set(salesIn.map((l) => l.order_number)).size
    const netRev = validSales.reduce((s, l) => s + (l.line_amount ?? 0), 0)

    const hasAds = adsIn.length > 0
    const hasSales = salesIn.length > 0

    // Weekly and monthly series from adsRows
    const groupSeries = (kind: 'weekly' | 'monthly') => {
      const m = new Map<string, { label: string; start: string; end: string; spend: number; rev: number; imp: number; clicks: number; orders: number }>()
      for (const r of adsIn) {
        const key = kind === 'weekly' ? `${r.period_start}|${r.period_end}` : r.period_start.slice(0, 7)
        const e = m.get(key) ?? {
          label: kind === 'weekly' ? `${r.period_start.slice(8, 10)}/${r.period_start.slice(5, 7)}–${r.period_end.slice(8, 10)}/${r.period_end.slice(5, 7)}` : monthShortLabel(key),
          start: r.period_start,
          end: r.period_end,
          spend: 0,
          rev: 0,
          imp: 0,
          clicks: 0,
          orders: 0,
        }
        if (r.period_start < e.start) e.start = r.period_start
        if (r.period_end > e.end) e.end = r.period_end
        e.spend += r.spend
        e.rev += r.attributed_revenue
        e.imp += r.impressions
        e.clicks += r.clicks
        e.orders += r.total_orders
        m.set(key, e)
      }
      return [...m.values()]
        .sort((a, b) => a.start.localeCompare(b.start))
        .map((b) => ({
          label: b.label,
          period_start: b.start,
          period_end: b.end,
          data_from: b.start,
          data_to: b.end,
          days_with_data: daysBetweenInclusive(b.start, b.end),
          spend: str2(b.spend),
          attributed_revenue: str2(b.rev),
          attributed_units: null,
          direct_attributed_units: null,
          indirect_attributed_units: null,
          direct_attributed_revenue: null,
          indirect_attributed_revenue: null,
          unallocated_attributed_revenue: null,
          revenue_split_status: 'unavailable' as const,
          acos_percent: b.rev > 0 ? str2((b.spend / b.rev) * 100) : null,
          roas_multiple: b.spend > 0 ? str2(b.rev / b.spend) : null,
          ctr_percent: b.imp > 0 ? str2((b.clicks / b.imp) * 100) : null,
          conversion_percent: b.clicks > 0 ? str2((b.orders / b.clicks) * 100) : null,
        }))
    }

    return {
      status: hasAds || hasSales ? (hasAds && hasSales ? 'complete_actual' : 'partial_actual') : 'unavailable',
      coverage_status: hasAds && hasSales ? 'complete_actual' : hasAds || hasSales ? 'partial_actual' : 'unavailable',
      workspace_id: 'ws_principal',
      profile_id: 'loja_oficial',
      period: { from: pFrom, to: pTo },
      available_period: { from: adsPeriod.from ?? salesPeriod.from, to: adsPeriod.to ?? salesPeriod.to },
      ads_source_period: adsPeriod,
      sales_source_period: salesPeriod,
      currency_code: hasAds || hasSales ? 'BRL' : null,
      mixed_currency: false,
      data_as_of: adsPeriod.to ?? salesPeriod.to ?? null,
      ads_source: hasAds ? 'imported_product_ads' : 'unavailable',
      ads_metric_grain: hasAds ? 'period' : null,
      ads_time_series: { weekly: groupSeries('weekly'), monthly: groupSeries('monthly') },
      paid: {
        impressions: hasAds ? Math.round(imp) : null,
        clicks: hasAds ? Math.round(clicks) : null,
        attributed_orders: hasAds ? Math.round(attrOrders) : null,
        attributed_units: null,
        direct_attributed_units: null,
        indirect_attributed_units: null,
        attributed_revenue: hasAds ? str2(attrRev) : null,
        direct_attributed_revenue: hasSplit ? str2(directRev) : null,
        indirect_attributed_revenue: hasSplit ? str2(indirectRev) : null,
        unallocated_attributed_revenue: hasSplit ? str2(Math.max(0, attrRev - directRev - indirectRev)) : null,
        revenue_split_status: hasSplit ? 'complete' : 'unavailable',
        spend: hasAds ? str2(spend) : null,
        ctr_percent: hasAds && imp > 0 ? str2((clicks / imp) * 100) : null,
        conversion_percent: hasAds && clicks > 0 ? str2((attrOrders / clicks) * 100) : null,
        orders_per_impression_percent: hasAds && imp > 0 ? str2((attrOrders / imp) * 100) : null,
        cpc: hasAds && clicks > 0 ? str2(spend / clicks) : null,
        acos_percent: hasAds && attrRev > 0 ? str2((spend / attrRev) * 100) : null,
        roas_multiple: hasAds && spend > 0 ? str2(attrRev / spend) : null,
        average_order_value: hasAds && attrOrders > 0 ? str2(attrRev / attrOrders) : null,
        rows: adsIn.length,
        currency_code: hasAds ? 'BRL' : null,
        mixed_currency: false,
        currency_coverage_complete: true,
      },
      published: {
        orders: hasSales ? totalOrders : null,
        recognized_orders: hasSales ? validOrders : null,
        cancelled_orders: hasSales ? cancOrders : null,
        returned_orders: hasSales ? retOrders : null,
        net_revenue: hasSales ? str2(netRev) : null,
        average_order_value: hasSales && validOrders > 0 ? str2(netRev / validOrders) : null,
        currency_code: hasSales ? 'BRL' : null,
        mixed_currency: false,
        currency_coverage_complete: true,
      },
      reconciliation: {
        attributed_orders: hasAds ? Math.round(attrOrders) : null,
        recognized_orders: hasSales ? validOrders : null,
        unattributed_orders: hasAds && hasSales ? Math.max(0, validOrders - Math.round(attrOrders)) : null,
        attributed_share_percent: hasAds && hasSales && validOrders > 0 ? str2((attrOrders / validOrders) * 100) : null,
        consistent: hasAds && hasSales ? attrOrders <= validOrders * 1.15 : null,
        note: 'Contagem atribuída pode incluir compras indiretas em janela de atribuição diferente da venda líquida.',
      },
      rate_intervals: {
        method: 'wilson_score_95',
        ctr: null,
        conversion: null,
        note: 'Calculado sobre somatórios do recorte.',
      },
      stages: hasAds
        ? [
            {
              key: 'impressions',
              label: 'Impressões',
              value: Math.round(imp),
              unit: 'count',
              available: true,
              conversion_from_previous_percent: null,
              drop_off_percent: null,
              reading: `${Math.round(imp).toLocaleString('pt-BR')} exibições pagas.`,
              action: 'Expandir orçamento ou melhorar posicionamento nos campeões.',
            },
            {
              key: 'clicks',
              label: 'Cliques',
              value: Math.round(clicks),
              unit: 'count',
              available: true,
              conversion_from_previous_percent: imp > 0 ? str2((clicks / imp) * 100) : null,
              drop_off_percent: imp > 0 ? str2(100 - (clicks / imp) * 100) : null,
              reading: `CTR de ${imp > 0 ? str2((clicks / imp) * 100) : '0.00'}%.`,
              action: 'Revisar título, foto principal e preço dos anúncios com CTR baixo.',
            },
            {
              key: 'attributed_orders',
              label: 'Vendas atribuídas',
              value: Math.round(attrOrders),
              unit: 'count',
              available: true,
              conversion_from_previous_percent: clicks > 0 ? str2((attrOrders / clicks) * 100) : null,
              drop_off_percent: clicks > 0 ? str2(100 - (attrOrders / clicks) * 100) : null,
              reading: `Conversão pós-clique de ${clicks > 0 ? str2((attrOrders / clicks) * 100) : '0.00'}%.`,
              action: 'Pausar ou reduzir lances em anúncios com 25+ cliques e zero vendas.',
            },
          ]
        : [],
      decision_highlights: [],
      unavailable_components: hasSales ? [] : ['vendas_publicadas'],
      warnings: [],
    }
  }

  getFinancialOverview(opts?: { periodFrom?: string | null; periodTo?: string | null; planningStore?: PlanningStore; companyProfile?: Record<string, unknown> }): Record<string, unknown> {
    const planningStore = opts?.planningStore
    const months = this.getBreakdownMonths(planningStore)
    const latestYm = opts?.periodTo && /^\d{4}-\d{2}/.test(opts.periodTo) ? opts.periodTo.slice(0, 7) : (months[0] ?? null)
    const bd = latestYm ? this.computeMonthBreakdown(latestYm, planningStore?.getMonthlyAdjustment(latestYm)) : null
    const bounds =
      opts?.periodFrom && opts?.periodTo
        ? { from: opts.periodFrom, to: opts.periodTo }
        : latestYm
          ? monthBounds(latestYm)
          : { from: null, to: null }
    const activeLines = bounds.from && bounds.to
      ? this.salesLines.filter((l) => l.order_date >= bounds.from! && l.order_date <= bounds.to! && !isCancelledOrReturned(l.status_norm))
      : latestYm
        ? this.salesLines.filter((l) => l.order_month === latestYm && !isCancelledOrReturned(l.status_norm))
        : []
    const grossNet = activeLines.length > 0
      ? round2(activeLines.reduce((s, l) => s + (l.line_amount ?? 0), 0))
      : bd?.net_valid
        ? Number(bd.net_valid)
        : null
    const repasse = activeLines.length > 0
      ? activeLines.reduce((s, l) => s + (l.ml_total ?? ((l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0))), 0)
      : null
    const account = this.accountAds(bounds.from, bounds.to)
    const adsSpend = account.facts.length > 0 ? account.spend : null
    const sum = summarize(activeLines, planningStore?.costBook(opts?.companyProfile ?? {}) ?? new CostBook())
    const costMissing = [...(sum.goods === null ? ['cmv_nao_informado'] : []), ...(sum.tax === null ? ['imposto_nao_informado'] : [])]
    // Sem todos os custos o número é o repasse, e a lista do que falta avisa que ainda não é margem.
    const before = repasse !== null ? sum.contribution ?? repasse : null
    const marginBeforeAds = before !== null ? str2(before) : null
    const marginAfterAds = before !== null && adsSpend !== null && this.adsCoverSales(account, activeLines) ? str2(before - adsSpend) : null
    const grossStr = bd?.gross_ml ?? null

    return {
      status: grossStr !== null || adsSpend !== null ? 'partial_actual' : 'unavailable',
      coverage_status: activeLines.length > 0 && adsSpend !== null ? 'partial_actual' : 'unavailable',
      workspace_id: 'ws_principal',
      profile_id: 'loja_oficial',
      period: { from: bounds.from, to: bounds.to, sales_from: bounds.from, sales_to: bounds.to },
      currency_code: grossStr !== null || adsSpend !== null ? 'BRL' : null,
      data_as_of: this.getDataRange().vendas?.to ?? this.getDataRange().ads.slice(-1)[0]?.to ?? null,
      calculated_at: nowIso(),
      ads_source: adsSpend !== null ? 'ml_ads' : null,
      sales_source: activeLines.length > 0 ? 'ml_sales' : bd?.source === 'ml_business_evolution' ? 'ml_business_evolution' : null,
      account_revenue_source: bd?.source !== 'unavailable' ? bd?.source ?? null : null,
      cards: [
        {
          id: 'gross_revenue',
          label: 'Vendas Brutas ML',
          value: grossStr,
          unit: 'currency',
          status: grossStr !== null ? 'complete_actual' : 'unavailable',
          formula: 'SUM(line_amount)',
          source: bd?.source ?? 'unavailable',
          note: 'Inclui canceladas e devolvidas no padrão do ML.',
          missing: grossStr === null ? ['vendas_brutas'] : [],
        },
        ...(bd?.net_valid
          ? [
              {
                id: 'net_revenue',
                label: 'Vendas Líquidas',
                value: bd.net_valid,
                unit: 'currency' as const,
                status: 'complete_actual',
                formula: 'Vendas Brutas ML − Canceladas − Devolvidas',
                source: bd.source,
                note: `Canceladas: ${bd.cancelled_amount ?? '0.00'} · Devolvidas: ${bd.returned_amount ?? '0.00'}`,
                missing: [] as string[],
              },
            ]
          : []),
      ],
      unavailable_components: activeLines.length === 0 ? ['vendas_detalhadas', 'cogs'] : sum.goods === null ? ['cogs'] : [],
      warnings: [],
      simple: {
        gross_revenue: grossStr ?? (grossNet !== null ? str2(grossNet) : null),
        margin_before_ads: marginBeforeAds,
        margin_after_ads: marginAfterAds,
        margin_before_ads_missing: marginBeforeAds === null ? ['vendas_brutas'] : costMissing,
        margin_after_ads_missing: marginAfterAds === null ? ['ads_ou_vendas'] : costMissing,
      },
    }
  }

  /** Entradas e saídas de um conjunto de vendas válidas; componente sem dado fica nulo e entra em `missing`. */
  private operationalFlow(lines: SalesLine[], book: CostBook, adsSpend: number | null) {
    const sum = summarize(lines, book)
    const before = sum.contribution !== null ? round2(sum.contribution) : null
    const orNull = (v: number | null) => (v !== null ? str2(v) : null)
    const byOrder = new Map<string, boolean>()
    for (const l of lines) byOrder.set(l.order_number, (byOrder.get(l.order_number) ?? true) && book.unitCost(l) !== null)
    const missing = [...(sum.goods === null || lines.length === 0 ? ['cogs'] : []), ...(sum.tax === null ? ['effective_tax_rate_percent'] : []), ...(adsSpend === null ? ['ads_spend'] : [])]
    return {
      inflow: str2(sum.revenue),
      cogs: lines.length > 0 ? orNull(sum.goods) : null,
      fees: str2(sum.fees),
      shipping: str2(sum.shipping),
      tax: orNull(sum.tax),
      other_net: str2(sum.adjustments - sum.extras),
      outflow: str2(sum.fees + sum.shipping + (sum.tax ?? 0) + (sum.goods ?? 0) + sum.extras),
      contribution_before_ads: orNull(before),
      ads_spend: orNull(adsSpend),
      result_after_ads: orNull(before !== null && adsSpend !== null ? before - adsSpend : null),
      orders_count: byOrder.size,
      complete_orders: [...byOrder.values()].filter(Boolean).length,
      coverage_status: missing.length ? 'partial_actual' : sum.status === 'estimated' ? 'estimated' : 'complete_actual',
      missing,
    }
  }

  getAdminOverview(opts?: { periodFrom?: string | null; periodTo?: string | null; planningStore?: PlanningStore; companyProfile?: Record<string, unknown> }): Record<string, unknown> {
    const planningStore = opts?.planningStore
    const months = this.getBreakdownMonths(planningStore)
    const latestYm = opts?.periodTo && /^\d{4}-\d{2}/.test(opts.periodTo) ? opts.periodTo.slice(0, 7) : (months[0] ?? null)
    const bd = latestYm ? this.computeMonthBreakdown(latestYm, planningStore?.getMonthlyAdjustment(latestYm)) : null
    const bounds =
      opts?.periodFrom && opts?.periodTo
        ? { from: opts.periodFrom, to: opts.periodTo }
        : latestYm
          ? monthBounds(latestYm)
          : { from: null, to: null }
    const account = this.accountAds(bounds.from, bounds.to)
    const adsSpend = account.facts.length > 0 ? account.spend : null
    const adsRev = account.facts.length > 0 ? account.revenue : null
    const acos = adsSpend !== null && adsRev !== null && adsRev > 0 ? (adsSpend / adsRev) * 100 : null

    const missingSkus = planningStore ? this.getMissingCostSkus(planningStore) : null
    const activeLines = bounds.from && bounds.to
      ? this.salesLines.filter((l) => l.order_date >= bounds.from! && l.order_date <= bounds.to! && !isCancelledOrReturned(l.status_norm))
      : []
    const book = planningStore?.costBook(opts?.companyProfile ?? {}) ?? new CostBook([], opts?.companyProfile)
    const skuSet = new Set<string>()
    let revTotal = 0
    let revKnown = 0
    const knownSkus = new Set<string>()
    for (const l of activeLines) {
      const amt = l.line_amount ?? 0
      revTotal += amt
      if (l.sku) {
        skuSet.add(l.sku.toUpperCase())
        // Custo padrão é estimativa: não conta como custo cadastrado.
        const cost = book.unitCost(l)
        if (cost !== null && cost.origin !== 'padrao') {
          knownSkus.add(l.sku.toUpperCase())
          revKnown += amt
        }
      }
    }
    const costCovPct = revTotal > 0 ? (revKnown / revTotal) * 100 : 0
    const mediaLimit = adsMargins(this.getStateSnapshot(), bounds.from, bounds.to).account.breakEven

    // Período escolhido usa as vendas dele; o resumo do mês só vale quando a janela é o próprio mês.
    const chosen = Boolean(opts?.periodFrom && opts?.periodTo)
    const wholeMonth = !chosen || (latestYm !== null && bounds.from === monthBounds(latestYm).from && bounds.to === monthBounds(latestYm).to)
    const inBounds = bounds.from && bounds.to ? this.salesLines.filter((l) => l.order_date >= bounds.from! && l.order_date <= bounds.to!) : []
    const top = !wholeMonth
      ? inBounds.length > 0
        ? { gross: str2(inBounds.reduce((sum, l) => sum + (l.line_amount ?? 0), 0)), net: str2(revTotal), orders: new Set(activeLines.map((l) => l.order_number)).size as number | null }
        : { gross: null, net: null, orders: null }
      : { gross: bd?.gross_ml ?? null, net: bd?.net_valid ?? null, orders: bd?.orders_valid ?? null }

    const flowTotal = activeLines.length > 0 ? this.operationalFlow(activeLines, book, this.adsCoverSales(account, activeLines) ? adsSpend : null) : null
    const flowWeeks = new Map<string, SalesLine[]>()
    for (const l of activeLines) {
      const week = weekStartMonday(l.order_date)
      flowWeeks.set(week, [...(flowWeeks.get(week) ?? []), l])
    }
    const flowPeriods = [...flowWeeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, lines]) => {
      const end = shiftDate(week, 6)
      // Gasto só entra na semana quando o relatório de Ads cobre os dias dela: mês não é dividido por semana.
      const ads = this.accountAds(week, end)
      return {
        key: week,
        label: `${week.slice(8, 10)}/${week.slice(5, 7)} a ${end.slice(8, 10)}/${end.slice(5, 7)}`,
        period_start: week,
        period_end: end,
        ...this.operationalFlow(lines, book, this.adsCoverSales(ads, lines) ? ads.spend : null),
      }
    })

    const readiness = [
      {
        id: 'vendas',
        label: 'Relatório de Vendas BR',
        status: this.salesLines.length > 0 ? 'complete_actual' : 'unavailable',
        coverage_percent: this.salesLines.length > 0 ? '100.00' : '0.00',
        detail: this.salesLines.length > 0 ? `${this.salesLines.length} linha(s) válidas` : 'Importe Vendas BR para margem por pedido.',
        missing_reason: this.salesLines.length > 0 ? null : 'Sem planilha de Vendas BR publicada.',
        source: 'ml_sales',
        revenue_exposed: top.net,
        action: this.salesLines.length > 0 ? null : { label: 'Importar vendas', view: 'import' },
      },
      {
        id: 'ads',
        label: 'Product Ads por anúncio',
        status: this.adsRows.length > 0 ? 'complete_actual' : 'unavailable',
        coverage_percent: this.adsRows.length > 0 ? '100.00' : '0.00',
        detail: this.adsRows.length > 0 ? `${this.adsRows.length} anúncio(s)` : 'Importe Ads por anúncio.',
        missing_reason: this.adsRows.length > 0 ? null : 'Sem planilha de Ads por anúncio.',
        source: 'ml_ads',
        revenue_exposed: adsRev !== null ? str2(adsRev) : null,
        action: this.adsRows.length > 0 ? null : { label: 'Importar Ads', view: 'import' },
      },
      {
        id: 'business',
        label: 'Evolução do negócio',
        status: this.businessRows.length > 0 ? 'complete_actual' : 'unavailable',
        coverage_percent: this.businessRows.length > 0 ? '100.00' : '0.00',
        detail: this.businessRows.length > 0 ? `${this.businessRows.filter((r) => r.row_kind === 'month').length} mês(es)` : 'Opcional para recompra e histórico.',
        missing_reason: this.businessRows.length > 0 ? null : 'Sem Evolução do Negócio.',
        source: 'ml_business_evolution',
        revenue_exposed: null,
        action: null,
      },
      {
        id: 'cogs',
        label: 'Custo do produto (CMV)',
        status: skuSet.size > 0 && knownSkus.size === skuSet.size ? 'complete_actual' : knownSkus.size > 0 ? 'partial_actual' : 'unavailable',
        coverage_percent: str2(costCovPct),
        detail:
          knownSkus.size > 0
            ? `${knownSkus.size} de ${skuSet.size} SKU(s) com custo cadastrado.`
            : 'Informe o CMV por SKU para liberar lucro líquido contábil.',
        missing_reason: knownSkus.size === skuSet.size && skuSet.size > 0 ? null : 'CMV não cadastrado para todos os SKUs.',
        source: 'manual',
        revenue_exposed: str2(Math.max(0, revTotal - revKnown)),
        action: { label: 'Preencher custos', view: 'costs' },
      },
    ]

    return {
      status: this.hasAnyLive() ? 'ok' : 'unavailable',
      workspace_id: 'ws_principal',
      profile_id: 'loja_oficial',
      period: { from: bounds.from, to: bounds.to },
      currency_code: this.hasAnyLive() ? 'BRL' : null,
      data_as_of: this.getDataRange().vendas?.to ?? this.getDataRange().ads.slice(-1)[0]?.to ?? null,
      calculated_at: nowIso(),
      sales_source: this.salesLines.length > 0 ? 'ml_sales' : this.businessRows.length > 0 ? 'ml_business_evolution' : null,
      ads_source: this.adsRows.length > 0 ? 'ml_ads' : null,
      headline: {
        status: this.hasAnyLive() ? 'ok' : 'empty',
        title: !wholeMonth && top.gross
          ? `Vendas brutas do período: R$ ${Number(top.gross).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
          : bd?.gross_ml
          ? `Vendas Brutas ML de ${bd.label}: R$ ${Number(bd.gross_ml).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
          : 'Importe as planilhas do Mercado Livre para iniciar a leitura gerencial',
        detail: !wholeMonth && top.net
          ? `Líquido válido: R$ ${Number(top.net).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, sem canceladas e devolvidas.`
          : bd?.net_valid
          ? `Líquido válido: R$ ${Number(bd.net_valid).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · Canceladas: ${bd.cancelled_orders} · Devolvidas: ${bd.returned_orders}.`
          : bd?.omitted_cancels_returns
            ? 'Cancelamentos e devoluções vieram omitidos pelo ML neste mês; informe em "Ajustar mês".'
            : 'Conecte os relatórios exportados do Mercado Livre em Dados › Importar planilhas.',
      },
      decision_count: { critical: 0, high: 0, medium: 0, info: 0, open_total: 0, done: 0, ignored: 0, total: 0 },
      decisions: [],
      bottom_line: {
        status: top.net ? 'partial_actual' : 'unavailable',
        gross_revenue: top.gross,
        net_revenue: top.net,
        known_costs: flowTotal?.outflow ?? null,
        contribution_before_ads: flowTotal?.contribution_before_ads ?? null,
        ads_spend: adsSpend !== null ? str2(adsSpend) : null,
        result_after_ads: flowTotal?.result_after_ads ?? null,
        currency_code: 'BRL',
        missing: flowTotal?.missing ?? ['cogs'],
        formula: 'Vendas Brutas ML − Canceladas − Devolvidas − Tarifas − Frete − Impostos − CMV − Ads',
        note: 'Sem CMV por SKU, os lucros finais permanecem indisponíveis em vez de estimados.',
      },
      media: {
        status: adsSpend !== null ? 'ok' : 'unavailable',
        spend: adsSpend !== null ? str2(adsSpend) : null,
        attributed_revenue: adsRev !== null ? str2(adsRev) : null,
        acos_percent: acos !== null ? str2(acos) : null,
        break_even_acos_percent: mediaLimit !== null ? str2(mediaLimit) : null,
        above_break_even: mediaLimit !== null && acos !== null ? acos > mediaLimit : null,
        note: adsSpend !== null ? 'Calculado sobre os anúncios ativos no recorte.' : 'Sem dados de Product Ads.',
      },
      cost_coverage: {
        status: skuSet.size > 0 && knownSkus.size === skuSet.size ? 'complete_actual' : knownSkus.size > 0 ? 'partial_actual' : 'unavailable',
        coverage_percent: str2(costCovPct),
        revenue_total: activeLines.length > 0 ? str2(revTotal) : top.net,
        revenue_with_known_cost: activeLines.length > 0 ? str2(revKnown) : null,
        revenue_without_known_cost: activeLines.length > 0 ? str2(Math.max(0, revTotal - revKnown)) : null,
        skus_total: activeLines.length > 0 ? skuSet.size : null,
        skus_with_known_cost: activeLines.length > 0 ? knownSkus.size : null,
        skus_without_known_cost: activeLines.length > 0 ? skuSet.size - knownSkus.size : null,
        gaps: (missingSkus?.items.slice(0, 5) ?? []).map((item) => ({
          sku: item.sku,
          label: item.product_name ?? item.sku,
          net_revenue: item.revenue,
          quantity: item.units,
          line_count: 1,
          reason: 'Sem CMV cadastrado',
        })),
        note: 'Importe ou informe os custos por SKU para habilitar a margem líquida.',
        action: { label: 'Custos gerais', view: 'costs' },
      },
      cash: {
        status: 'unavailable',
        reason_code: 'missing_settlement',
        reason: 'Datas de liberação e liquidação financeira não constam nas planilhas importadas.',
        what_unlocks: [{ field: 'settlement_date', label: 'Data de liberação', why: 'Habilita o fluxo de caixa realizado.' }],
        note: 'Fluxo comercial exibido por competência da venda.',
      },
      operational_flow: {
        status: top.net ? 'partial_actual' : 'unavailable',
        periods: flowPeriods,
        totals: {
          inflow: flowTotal?.inflow ?? top.net,
          cogs: flowTotal?.cogs ?? null,
          fees: flowTotal?.fees ?? null,
          shipping: flowTotal?.shipping ?? null,
          tax: flowTotal?.tax ?? null,
          other_net: flowTotal?.other_net ?? null,
          outflow: flowTotal?.outflow ?? null,
          contribution_before_ads: flowTotal?.contribution_before_ads ?? null,
          ads_spend: adsSpend !== null ? str2(adsSpend) : null,
          result_after_ads: flowTotal?.result_after_ads ?? null,
          orders_count: top.orders,
        },
        missing: flowTotal?.missing ?? ['cogs'],
        note: 'Semana de segunda a domingo, pela data da venda. Saídas somam só os componentes com dado.',
      },
      data_readiness: readiness,
      warnings: [],
    }
  }

  getDeviations(dimension = 'sku'): Record<string, unknown> {
    const valid = this.salesLines.filter((l) => !isCancelledOrReturned(l.status_norm))
    const all = this.salesLines
    const grossAll = all.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    const netValid = valid.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    const totalShip = valid.reduce((s, l) => s + (l.shipping_cost ?? 0), 0)
    const retAndCanc = all
      .filter((l) => isCancelledOrReturned(l.status_norm))
      .reduce((s, l) => s + ((l.line_amount ?? 0) > 0 ? (l.line_amount ?? 0) : Math.abs(l.refund_amount ?? 0)), 0)
    const adsSpend = this.adsRows.reduce((s, r) => s + r.spend, 0)

    const byKey = new Map<string, { ship: number; rev: number }>()
    for (const l of valid) {
      const k = l.sku || l.listing_id || 'sem-sku'
      const e = byKey.get(k) ?? { ship: 0, rev: 0 }
      e.ship += l.shipping_cost ?? 0
      e.rev += l.line_amount ?? 0
      byKey.set(k, e)
    }
    let cumShip = 0
    const freightPareto = [...byKey.entries()]
      .sort((a, b) => b[1].ship - a[1].ship)
      .slice(0, 10)
      .map(([entity_id, v]) => {
        cumShip += v.ship
        return {
          entity_id,
          shipping_amount: str2(v.ship),
          shipping_share_percent: v.rev > 0 ? str2((v.ship / v.rev) * 100) : null,
          cumulative_shipping_percent: totalShip > 0 ? str2((cumShip / totalShip) * 100) : null,
        }
      })

    return {
      status: all.length > 0 ? 'ok' : 'empty',
      dimension,
      coverage: { records: all.length, groups: byKey.size, with_net_revenue: valid.length },
      metrics: {
        freight_share_percent: {
          value: netValid > 0 ? str2((totalShip / netValid) * 100) : null,
          unit: 'percent',
          status: netValid > 0 ? 'ok' : 'unavailable',
          formula: 'SUM(frete vendedor) ÷ SUM(vendas líquidas)',
        },
        returns_share_percent: {
          value: grossAll > 0 ? str2((retAndCanc / grossAll) * 100) : null,
          unit: 'percent',
          status: grossAll > 0 ? 'ok' : 'unavailable',
          formula: 'SUM(canceladas + devolvidas) ÷ SUM(vendas brutas ML)',
        },
        tacos_percent: {
          value: netValid > 0 && this.adsRows.length > 0 ? str2((adsSpend / netValid) * 100) : null,
          unit: 'percent',
          status: netValid > 0 && this.adsRows.length > 0 ? 'ok' : 'unavailable',
          formula: 'SUM(gasto Ads) ÷ SUM(vendas líquidas)',
        },
        contribution_after_ads: {
          value: null,
          unit: 'currency',
          status: 'unavailable',
          formula: 'Requer CMV cadastrado por SKU',
        },
      },
      freight_histogram: [],
      freight_pareto: freightPareto,
      false_champions: [],
      deviations: [],
      interpretation: all.length > 0
        ? 'Desvios calculados sobre razões entre somatórios das linhas válidas e canceladas/devolvidas.'
        : 'Importe Vendas BR e Product Ads para analisar desvios de frete e devoluções.',
      warnings: [],
    }
  }

  getImportedSummary(datasetType: string): Record<string, unknown> {
    if (datasetType === 'order_items') {
      if (this.salesLines.length === 0) {
        return { status: 'empty', records: 0, metrics: {} }
      }
      const valid = this.salesLines.filter((l) => !isCancelledOrReturned(l.status_norm))
      const lineAmount = valid.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const units = valid.reduce((s, l) => s + l.units, 0)
      const orderCount = new Set(valid.map((l) => l.order_number)).size
      return {
        status: 'partial_actual',
        records: valid.length,
        data_origin: 'imported',
        period: this.getDataRange().vendas ?? { from: null, to: null },
        metrics: {
          line_amount: str2(lineAmount),
          units: Math.round(units),
          order_count: orderCount,
          average_item_price: units > 0 ? str2(lineAmount / units) : null,
        },
      }
    }
    if (this.adsRows.length === 0) {
      return { status: 'empty', records: 0, metrics: {} }
    }
    const imp = this.adsRows.reduce((s, r) => s + r.impressions, 0)
    const clicks = this.adsRows.reduce((s, r) => s + r.clicks, 0)
    const spend = this.adsRows.reduce((s, r) => s + r.spend, 0)
    const rev = this.adsRows.reduce((s, r) => s + r.attributed_revenue, 0)
    return {
      status: 'partial_actual',
      records: this.adsRows.length,
      data_origin: 'imported',
      metrics: {
        impressions: Math.round(imp),
        clicks: Math.round(clicks),
        spend: str2(spend),
        acos_percent: rev > 0 ? str2((spend / rev) * 100) : null,
      },
    }
  }

  getBusinessEvolution(): Record<string, unknown> | null {
    if (this.businessRows.length === 0) return null
    return {
      status: 'ok',
      months: this.businessRows.filter((r) => r.row_kind === 'month'),
      price_bands: this.businessRows.filter((r) => r.row_kind === 'price_band'),
      buyer_types: this.businessRows.filter((r) => r.row_kind === 'buyer_type'),
      calculated_at: nowIso(),
    }
  }

  getSourceReconciliation(): Record<string, unknown> {
    const active = this.activeBatches()
    return {
      status: active.length > 0 ? 'ok' : 'empty',
      batches: active.length,
      sales_lines: this.salesLines.length,
      ads_rows: this.adsRows.length,
      campaign_summary_rows: this.campaignSummaryRows.length,
      campaign_placement_rows: this.campaignPlacementRows.length,
      ads_sales_rows: this.adsSalesRows.length,
      traffic_rows: this.trafficRows.length,
      listing_perf_rows: this.listingPerfRows.length,
      business_rows: this.businessRows.length,
      top_sales_rows: this.topSalesRows.length,
      promo_rec_rows: this.promoRecRows.length,
      calculated_at: nowIso(),
    }
  }

  getSummaryCounts(): Record<string, number> {
    return {
      batches: this.activeBatches().length,
      sales_lines: this.salesLines.length,
      ads_rows: this.adsRows.length,
      campaign_summary_rows: this.campaignSummaryRows.length,
      campaign_placement_rows: this.campaignPlacementRows.length,
      ads_sales_rows: this.adsSalesRows.length,
      traffic_rows: this.trafficRows.length,
      listing_perf_rows: this.listingPerfRows.length,
      business_rows: this.businessRows.length,
      top_sales_rows: this.topSalesRows.length,
      promo_rec_rows: this.promoRecRows.length,
    }
  }

  // --- Missing SKUs for cost upload ---

  getMissingCostSkus(planningStore: PlanningStore): {
    month: string
    total: number
    revenue: string
    items: Array<{ sku: string; product_name: string | null; revenue: string; units: string }>
  } {
    const latestMonth =
      this.salesLines.map((l) => l.order_month).sort().slice(-1)[0] ??
      this.topSalesRows[0]?.captured_on.slice(0, 7) ??
      new Date().toISOString().slice(0, 7)

    const bySku = new Map<string, { sku: string; name: string | null; rev: number; units: number }>()
    const monthSales = this.salesLines.filter((l) => l.order_month === latestMonth && !isCancelledOrReturned(l.status_norm))
    for (const l of monthSales) {
      const sku = l.sku?.trim()
      if (!sku) continue
      const key = sku.toUpperCase()
      const e = bySku.get(key) ?? { sku, name: l.title, rev: 0, units: 0 }
      e.name = e.name ?? l.title
      e.rev += l.line_amount ?? 0
      e.units += l.units
      bySku.set(key, e)
    }

    if (bySku.size === 0) {
      for (const r of this.topSalesRows) {
        const sku = r.sku.trim()
        if (!sku) continue
        const key = sku.toUpperCase()
        const e = bySku.get(key) ?? { sku, name: r.description || null, rev: 0, units: 0 }
        e.name = e.name ?? (r.description || null)
        e.rev += r.gross
        e.units += r.units
        bySku.set(key, e)
      }
    }

    const missing = [...bySku.values()]
      .filter((item) => planningStore.getSkuUnitCost(item.sku) === null)
      .sort((a, b) => b.rev - a.rev)

    const totRev = missing.reduce((s, x) => s + x.rev, 0)
    return {
      month: latestMonth,
      total: missing.length,
      revenue: str2(totRev),
      items: missing.map((item) => ({
        sku: item.sku,
        product_name: item.name,
        revenue: str2(item.rev),
        units: String(Math.round(item.units)),
      })),
    }
  }

  // --- Shared helpers for Company Config, DRE, SKUs & Promotions ---

  /**
   * O que o Total do relatório inclui além de preço, tarifa e frete: bônus do ML, reembolso parcial de venda válida e
   * desconto não detalhado. Sem isso a DRE não fecha com o repasse. Positivo aumenta o resultado.
   */
  private otherMlAdjustments(active: SalesLine[]): number {
    return round2(active.reduce((s, l) => s + (l.bonus_amount ?? 0) - Math.abs(l.refund_amount ?? 0) - (l.undetailed_deduction ?? 0), 0))
  }

  private readFixedCostForMonth(ym: string, companyProfile: Record<string, unknown> = {}, planningStore: PlanningStore): number | null {
    return planningStore.costBook(companyProfile).fixedCost(ym)
  }

  private buildListingToSkuMap(): Map<string, string> {
    const m = new Map<string, string>()
    const register = (rawId: string | null | undefined, rawSku: string | null | undefined) => {
      if (!rawId || !rawSku) return
      const sku = rawSku.trim()
      if (!sku) return
      const id = rawId.trim()
      if (!m.has(id)) m.set(id, sku)
      const norm = id.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
      if (norm && !m.has(norm)) m.set(norm, sku)
      const digits = id.replace(/^MLB/i, '').replace(/\D/g, '')
      if (digits.length >= 6) {
        if (!m.has(digits)) m.set(digits, sku)
        const mlb = `MLB${digits}`
        if (!m.has(mlb)) m.set(mlb, sku)
      }
    }
    for (const l of this.salesLines) register(l.listing_id, l.sku)
    for (const r of this.listingPerfRows) register(r.listing_id, r.sku)
    return m
  }

  private lookupSkuByListing(map: Map<string, string>, rawId: string | null | undefined): string | null {
    if (!rawId) return null
    const id = rawId.trim()
    if (map.has(id)) return map.get(id)!
    const norm = id.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
    if (norm && map.has(norm)) return map.get(norm)!
    const digits = id.replace(/^MLB/i, '').replace(/\D/g, '')
    if (digits.length >= 6) {
      if (map.has(digits)) return map.get(digits)!
      const mlb = `MLB${digits}`
      if (map.has(mlb)) return map.get(mlb)!
    }
    return null
  }

  // --- DRE do mês / período (periodDreSchema) ---

  getPeriodDre(params: {
    granularity?: string
    periodFrom?: string | null
    periodTo?: string | null
    companyProfile?: Record<string, unknown>
    planningStore: PlanningStore
  }): Record<string, unknown> {
    const gran =
      params.granularity === 'quarter' || params.granularity === 'year' ? params.granularity : 'month'
    const companyProfile = params.companyProfile ?? {}
    const { planningStore } = params
    const book = planningStore.costBook(companyProfile)
    const taxRatePct = book.taxPct(params.periodTo ?? this.getDataRange().vendas?.to)
    let estimatedCost = false
    const fixedCostFallback = companyProfile.monthly_fixed_cost != null ? str2(Number(companyProfile.monthly_fixed_cost)) : null
    const range = this.getDataRange()

    const monthSet = new Set<string>()
    for (const l of this.salesLines) monthSet.add(l.order_month)
    for (const r of this.adsRows) {
      monthSet.add(r.period_start.slice(0, 7))
      monthSet.add(r.period_end.slice(0, 7))
    }
    for (const r of this.businessRows) {
      if (r.row_kind === 'month' && /^\d{4}-\d{2}$/.test(r.label)) monthSet.add(r.label)
    }
    for (const adj of planningStore.listMonthlyAdjustments()) {
      if (/^\d{4}-\d{2}$/.test(adj.month)) monthSet.add(adj.month)
    }

    let months = [...monthSet].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort((a, b) => a.localeCompare(b))
    if (params.periodFrom && params.periodTo) {
      const fYm = params.periodFrom.slice(0, 7)
      const tYm = params.periodTo.slice(0, 7)
      months = months.filter((m) => m >= fYm && m <= tYm)
    }

    const unavailableComponents = new Set<string>()
    const warnings: string[] = []
    if (taxRatePct === null) unavailableComponents.add('effective_tax_rate_percent')

    const bucketKeyOf = (ym: string) => {
      if (gran === 'year') return ym.slice(0, 4)
      if (gran === 'quarter') {
        const y = ym.slice(0, 4)
        const q = Math.ceil(Number(ym.slice(5, 7)) / 3)
        return `${y}-Q${q}`
      }
      return ym
    }
    const bucketLabelOf = (key: string) => {
      if (gran === 'year') return key
      if (gran === 'quarter') {
        const [y, q] = key.split('-Q')
        return `${q}º tri/${y}`
      }
      return monthShortLabel(key)
    }
    const bucketBounds = (key: string) => {
      if (gran === 'year') return { from: `${key}-01-01`, to: `${key}-12-31` }
      if (gran === 'quarter') {
        const [y, qStr] = key.split('-Q')
        const q = Number(qStr)
        const mStart = (q - 1) * 3 + 1
        const mEnd = q * 3
        const endYm = `${y}-${String(mEnd).padStart(2, '0')}`
        return { from: `${y}-${String(mStart).padStart(2, '0')}-01`, to: monthBounds(endYm).to }
      }
      const b = monthBounds(key)
      return { from: b.from, to: b.to }
    }

    const bucketMonths = new Map<string, string[]>()
    for (const ym of months) {
      const k = bucketKeyOf(ym)
      const arr = bucketMonths.get(k) ?? []
      arr.push(ym)
      bucketMonths.set(k, arr)
    }

    let cumFat = 0
    let cumLucro = 0
    let hasCumLucro = true
    let cumFixo = 0
    let hasCumFixo = false

    const rawSeries = [...bucketMonths.entries()].map(([key, yms]) => {
      const bBounds = bucketBounds(key)
      const lines = this.salesLines.filter((l) => yms.includes(l.order_month))
      const active = lines.filter((l) => !isCancelledOrReturned(l.status_norm))
      const daysCovered = new Set(lines.map((l) => l.order_date)).size
      const expectedDays = yms.reduce((s, ym) => s + daysInMonth(ym), 0)

      let faturamento: number | null = null
      let tarifas: number | null = null
      let frete: number | null = null
      let ajustesMl: number | null = null
      let cogs: number | null = null
      let imposto: number | null = null
      let outros = 0
      let contribAntesAds: number | null = null
      let gastoAds: number | null = null
      let custoFixo: number | null = null
      let incomplete = false
      let estimated = false
      let dataFrom: string | null = null
      let dataTo: string | null = null

      if (active.length > 0) {
        const dates = active.map((l) => l.order_date).sort()
        dataFrom = dates[0]
        dataTo = dates[dates.length - 1]
        faturamento = round2(active.reduce((s, l) => s + (l.line_amount ?? 0), 0))
        tarifas = round2(active.reduce((s, l) => s + (l.sale_fee ?? 0), 0))
        frete = round2(active.reduce((s, l) => s + (l.shipping_cost ?? 0), 0))
        ajustesMl = this.otherMlAdjustments(active)
        const sum = summarize(active, book)
        if (sum.goods !== null) cogs = round2(sum.goods)
        else unavailableComponents.add('cogs')
        if ((sum.estimatedPct ?? 0) > 0) estimatedCost = estimated = true
        imposto = sum.tax !== null ? round2(sum.tax) : null
        outros = round2(sum.extras)
        incomplete = daysCovered < Math.max(1, expectedDays - 2)
      } else {
        // Fallback across Evolução do Negócio + manual adjustments
        let bdSum = 0
        let bdHasAny = false
        for (const ym of yms) {
          const bd = this.computeMonthBreakdown(ym, planningStore.getMonthlyAdjustment(ym))
          if (bd.net_valid !== null) {
            bdSum += Number(bd.net_valid)
            bdHasAny = true
            dataFrom = dataFrom ?? monthBounds(ym).from
            dataTo = monthBounds(ym).to
          } else if (bd.gross_ml !== null && bd.omitted_cancels_returns) {
            incomplete = true
            unavailableComponents.add('cancellations')
          }
        }
        if (bdHasAny) {
          faturamento = round2(bdSum)
        } else {
          incomplete = true
        }
        unavailableComponents.add('tarifas')
        unavailableComponents.add('frete')
        unavailableComponents.add('cogs')
      }

      if (faturamento !== null && active.length === 0) {
        const rate = book.taxPct(bBounds.to)
        imposto = rate !== null ? round2(faturamento * (rate / 100)) : null
      }

      const account = this.accountAds(bBounds.from, bBounds.to)
      if (account.facts.length > 0) {
        gastoAds = round2(account.spend)
        if (active.length > 0 && !this.adsCoverSales(account, active)) incomplete = true
      }

      let fixedTotal = 0
      let hasFixedAny = false
      for (const ym of yms) {
        const f = this.readFixedCostForMonth(ym, companyProfile, planningStore)
        if (f !== null) {
          fixedTotal += f
          hasFixedAny = true
        }
      }
      if (hasFixedAny) {
        custoFixo = round2(fixedTotal)
        cumFixo += custoFixo
        hasCumFixo = true
      } else {
        unavailableComponents.add('custo_fixo')
      }

      if (faturamento !== null && cogs !== null && tarifas !== null && frete !== null && imposto !== null) {
        contribAntesAds = round2(faturamento - cogs - tarifas - frete + (ajustesMl ?? 0) - imposto - outros)
      }
      const margemContrib =
        contribAntesAds !== null && gastoAds !== null ? round2(contribAntesAds - gastoAds) : null
      const margemContribPct =
        margemContrib !== null && faturamento !== null && faturamento > 0 ? round2((margemContrib / faturamento) * 100) : null
      const lucroLiquido =
        margemContrib !== null && custoFixo !== null && !incomplete ? round2(margemContrib - custoFixo) : null
      const lucroLiquidoPct =
        lucroLiquido !== null && faturamento !== null && faturamento > 0 ? round2((lucroLiquido / faturamento) * 100) : null

      if (faturamento !== null) cumFat += faturamento
      if (lucroLiquido !== null) cumLucro += lucroLiquido
      else hasCumLucro = false

      const covStatus =
        lucroLiquido !== null
          ? estimated ? 'estimated' : 'complete_actual'
          : faturamento !== null
            ? 'partial_actual'
            : 'unavailable'

      return {
        key,
        label: bucketLabelOf(key),
        period_start: bBounds.from,
        period_end: bBounds.to,
        incomplete,
        data_from: dataFrom,
        data_to: dataTo,
        faturamento: faturamento !== null ? str2(faturamento) : null,
        margem_contribuicao: margemContrib !== null ? str2(margemContrib) : null,
        margem_contribuicao_percent: margemContribPct !== null ? str2(margemContribPct) : null,
        cogs: cogs !== null ? str2(cogs) : null,
        tarifas: tarifas !== null ? str2(tarifas) : null,
        frete: frete !== null ? str2(frete) : null,
        ajustes_ml: ajustesMl !== null ? str2(ajustesMl) : null,
        imposto_empresa: imposto !== null ? str2(imposto) : null,
        outros_custos: outros !== 0 ? str2(outros) : null,
        contribuicao_antes_ads: contribAntesAds !== null ? str2(contribAntesAds) : null,
        gasto_ads: gastoAds !== null ? str2(gastoAds) : null,
        custo_fixo: custoFixo !== null ? str2(custoFixo) : null,
        lucro_liquido: lucroLiquido !== null ? str2(lucroLiquido) : null,
        lucro_liquido_percent: lucroLiquidoPct !== null ? str2(lucroLiquidoPct) : null,
        coverage_status: covStatus,
        order_lines: lines.length,
        _fat: faturamento,
        _lucro: lucroLiquido,
        _mcPct: margemContribPct,
        acumulado: {
          faturamento: cumFat > 0 ? str2(cumFat) : null,
          lucro_liquido: hasCumLucro && months.length > 0 ? str2(cumLucro) : null,
          custo_fixo: hasCumFixo ? str2(cumFixo) : null,
        },
      }
    })

    const series = rawSeries.map((row, idx) => {
      const prev = idx > 0 ? rawSeries[idx - 1] : null
      const { _fat, _lucro, _mcPct, ...clean } = row
      return {
        ...clean,
        deltas: {
          faturamento_percent:
            prev && prev._fat !== null && _fat !== null ? pctChange(_fat, prev._fat) : null,
          lucro_percent:
            prev && prev._lucro !== null && _lucro !== null ? pctChange(_lucro, prev._lucro) : null,
          margem_contribuicao_points:
            prev && prev._mcPct !== null && _mcPct !== null ? ppChange(_mcPct, prev._mcPct) : null,
        },
      }
    })

    const latest = rawSeries[rawSeries.length - 1] ?? null
    const prevLatest = rawSeries.length > 1 ? rawSeries[rawSeries.length - 2] : null
    const totalMc = rawSeries.every((r) => r.margem_contribuicao !== null) && rawSeries.length > 0
      ? round2(rawSeries.reduce((s, r) => s + Number(r.margem_contribuicao ?? 0), 0))
      : null
    const totalFat = cumFat > 0 ? round2(cumFat) : null

    if (estimatedCost) warnings.push('Parte do custo do produto usa o custo padrão em % do preço: o resultado é estimado até você informar o custo de cada produto.')
    if (unavailableComponents.has('cogs')) {
      warnings.push('Cadastre ou importe o custo unitário (CMV) dos SKUs em Financeiro › Custos e impacto para liberar contribuição e lucro líquido.')
    }

    return {
      status: series.some((s) => s.coverage_status === 'complete_actual')
        ? 'complete_actual'
        : series.some((s) => s.coverage_status === 'estimated')
          ? 'estimated'
        : series.length > 0
          ? 'partial_actual'
          : 'unavailable',
      coverage_status: series.some((s) => s.coverage_status === 'complete_actual')
        ? 'complete_actual'
        : series.some((s) => s.coverage_status === 'estimated')
          ? 'estimated'
        : series.length > 0
          ? 'partial_actual'
          : 'unavailable',
      workspace_id: 'ws_principal',
      profile_id: 'loja_oficial',
      granularity: gran,
      currency_code: 'BRL',
      tax_regime: String(companyProfile.tax_regime ?? 'not_declared'),
      effective_tax_rate_percent: taxRatePct !== null ? str2(taxRatePct) : null,
      fixed_cost_monthly: fixedCostFallback,
      period: {
        from: params.periodFrom ?? series[0]?.period_start ?? null,
        to: params.periodTo ?? series[series.length - 1]?.period_end ?? null,
      },
      data_coverage: {
        from: range.vendas?.from ?? range.all?.from ?? null,
        to: range.vendas?.to ?? range.all?.to ?? null,
      },
      kpis: {
        faturamento_acumulado: totalFat !== null ? str2(totalFat) : null,
        margem_contribuicao: totalMc !== null ? str2(totalMc) : null,
        margem_contribuicao_percent: totalMc !== null && totalFat ? str2((totalMc / totalFat) * 100) : null,
        custo_fixo_acumulado: hasCumFixo ? str2(cumFixo) : null,
        lucro_liquido: hasCumLucro && series.length > 0 ? str2(cumLucro) : null,
        lucro_liquido_percent: hasCumLucro && totalFat && series.length > 0 ? str2((cumLucro / totalFat) * 100) : null,
        comparacao: {
          faturamento_percent:
            latest && prevLatest && latest._fat !== null && prevLatest._fat !== null ? pctChange(latest._fat, prevLatest._fat) : null,
          lucro_percent:
            latest && prevLatest && latest._lucro !== null && prevLatest._lucro !== null ? pctChange(latest._lucro, prevLatest._lucro) : null,
          margem_contribuicao_points:
            latest && prevLatest && latest._mcPct !== null && prevLatest._mcPct !== null ? ppChange(latest._mcPct, prevLatest._mcPct) : null,
        },
        periodo_comparado: prevLatest ? prevLatest.label : null,
        comparacao_disponivel: Boolean(latest && prevLatest && latest._fat !== null && prevLatest._fat !== null),
      },
      series,
      unavailable_components: [...unavailableComponents],
      warnings,
    }
  }

  // --- DRE da empresa (companyDreSchema) ---

  getCompanyDre(params: {
    periodFrom?: string | null
    periodTo?: string | null
    companyProfile?: Record<string, unknown>
    planningStore: PlanningStore
  }): Record<string, unknown> {
    const companyProfile = params.companyProfile ?? {}
    const dre = this.getPeriodDre({
      granularity: 'month',
      periodFrom: params.periodFrom,
      periodTo: params.periodTo,
      companyProfile,
      planningStore: params.planningStore,
    }) as {
      series: Array<{
        faturamento: string | null
        cogs: string | null
        tarifas: string | null
        frete: string | null
        ajustes_ml: string | null
        imposto_empresa: string | null
        outros_custos?: string | null
        contribuicao_antes_ads: string | null
        gasto_ads: string | null
        margem_contribuicao: string | null
        custo_fixo: string | null
        lucro_liquido: string | null
        order_lines: number | null
      }>
      kpis: {
        faturamento_acumulado: string | null
        margem_contribuicao: string | null
        custo_fixo_acumulado: string | null
        lucro_liquido: string | null
        lucro_liquido_percent: string | null
      }
      effective_tax_rate_percent: string | null
      tax_regime: string
      unavailable_components: string[]
      warnings: string[]
    }

    const sumField = (key: 'faturamento' | 'cogs' | 'tarifas' | 'frete' | 'ajustes_ml' | 'imposto_empresa' | 'contribuicao_antes_ads' | 'gasto_ads' | 'margem_contribuicao' | 'custo_fixo' | 'lucro_liquido'): string | null => {
      const vals = dre.series.map((s) => s[key]).filter((v): v is string => v !== null)
      if (vals.length === 0 || vals.length < dre.series.length) return null
      return str2(vals.reduce((acc, v) => acc + Number(v), 0))
    }

    const fat = dre.kpis.faturamento_acumulado
    const cogs = sumField('cogs')
    const fees = sumField('tarifas')
    const ship = sumField('frete')
    const adjustments = sumField('ajustes_ml')
    const tax = sumField('imposto_empresa')
    const ads = sumField('gasto_ads')
    const fixo = dre.kpis.custo_fixo_acumulado
    const contribAfterAds = dre.kpis.margem_contribuicao
    const profit = dre.kpis.lucro_liquido
    const profitPct = dre.kpis.lucro_liquido_percent
    const guardrailVal =
      companyProfile.min_margin_guardrail_percent != null
        ? str2(Number(companyProfile.min_margin_guardrail_percent))
        : null
    const guardrailStatus =
      profitPct === null || guardrailVal === null
        ? 'unavailable'
        : Number(profitPct) >= Number(guardrailVal)
          ? 'ok'
          : 'below_guardrail'

    const lines = [
      { key: 'net_revenue', label: 'Receita líquida reconhecida', amount: fat, formula: 'Vendas válidas no período', source: this.salesLines.length > 0 ? 'ml_sales' : 'ml_business_evolution', status: fat !== null ? 'ok' : 'unavailable' },
      { key: 'cogs', label: 'Custo dos produtos (CMV)', amount: cogs, formula: 'SUM(unidades × CMV unitário)', source: 'planning_costs', status: cogs !== null ? 'ok' : 'unavailable' },
      { key: 'sale_fee', label: 'Tarifas do canal (ML)', amount: fees, formula: 'SUM(tarifa de venda)', source: 'ml_sales', status: fees !== null ? 'ok' : 'unavailable' },
      { key: 'shipping', label: 'Frete do vendedor', amount: ship, formula: 'SUM(custo de envio)', source: 'ml_sales', status: ship !== null ? 'ok' : 'unavailable' },
      { key: 'ml_adjustments', label: 'Outros ajustes do Mercado Livre', amount: adjustments, formula: 'Bônus − reembolsos parciais − descontos não detalhados', source: 'ml_sales', status: adjustments !== null ? 'ok' : 'unavailable' },
      { key: 'tax', label: 'Imposto efetivo da empresa', amount: tax, formula: 'Receita líquida × Alíquota efetiva', source: 'company_profile', status: tax !== null ? 'ok' : 'unavailable' },
      { key: 'ads_spend', label: 'Investimento em Product Ads', amount: ads, formula: 'SUM(investimento Ads)', source: 'ml_ads', status: ads !== null ? 'ok' : 'unavailable' },
      { key: 'contribution_after_ads', label: 'Margem de contribuição pós-Ads', amount: contribAfterAds, formula: 'Receita − CMV − Tarifas − Frete + Outros ajustes − Imposto − Ads', source: 'calculated', status: contribAfterAds !== null ? 'ok' : 'unavailable' },
      { key: 'fixed_costs', label: 'Custos fixos / operacionais', amount: fixo, formula: 'Custos gerais vigentes no período', source: 'planning_costs', status: fixo !== null ? 'ok' : 'unavailable' },
      { key: 'company_profit', label: 'Lucro líquido da empresa', amount: profit, formula: 'Contribuição pós-Ads − Custos fixos', source: 'calculated', status: profit !== null ? 'ok' : 'unavailable' },
    ]

    const recordsAnalyzed = dre.series.reduce((s, r) => s + (r.order_lines ?? 0), 0)
    return {
      context: {
        tax_regime: dre.tax_regime,
        effective_tax_rate_percent: dre.effective_tax_rate_percent,
        currency_code: 'BRL',
        timezone: String(companyProfile.timezone ?? 'America/Sao_Paulo'),
        records_analyzed: recordsAnalyzed,
      },
      lines,
      totals: {
        channel_contribution_after_ads: contribAfterAds,
        company_profit: profit,
        company_margin_percent: profitPct,
        channel_tax_amount: tax,
        company_tax_amount: tax,
        difference_vs_channel: fixo !== null ? str2(-Number(fixo)) : null,
      },
      guardrail: {
        min_margin_percent: guardrailVal,
        company_margin_percent: profitPct,
        status: guardrailStatus,
      },
      reconciliation: {
        formula: 'Lucro empresa = Margem de contribuição pós-Ads − Custos gerais fixos',
        note: profit !== null
          ? 'DRE consolidada a partir dos relatórios publicados e custos cadastrados.'
          : 'Complete as vendas detalhadas e o CMV dos SKUs para fechar o lucro líquido.',
      },
      warnings: dre.warnings,
      status: profit !== null ? 'complete_actual' : fat !== null ? 'partial_actual' : 'incomplete',
    }
  }

  // --- SKUs Portfolio & Detail (skuPortfolioSchema & skuDetailSchema) ---

  private computeSkuAggregates(params: {
    periodFrom?: string | null
    periodTo?: string | null
    companyProfile?: Record<string, unknown>
    planningStore: PlanningStore
    catalogStore?: CatalogStore
    listingTierFilter?: 'all' | 'classic' | 'premium'
    logisticFilter?: 'all' | 'full' | 'non_full'
  }) {
    const { periodFrom, periodTo, planningStore } = params
    const catalog = params.catalogStore ?? defaultCatalogStore
    const listingTierFilter = params.listingTierFilter ?? 'all'
    const logisticFilter = params.logisticFilter ?? 'all'
    const companyProfile = params.companyProfile ?? {}
    const book = planningStore.costBook(companyProfile)
    const listingToSku = this.buildListingToSkuMap()
    const range = this.getDataRange()
    const effFrom = periodFrom ?? range.vendas?.from ?? range.ads[0]?.from ?? null
    const effTo = periodTo ?? range.vendas?.to ?? range.ads[range.ads.length - 1]?.to ?? null

    const salesInPeriod = this.salesLines.filter(
      (l) => (!periodFrom || l.order_date >= periodFrom) && (!periodTo || l.order_date <= periodTo),
    )
    const hasListingTierData = salesInPeriod.some((l) => (l.listing_tier ?? normalizeListingTier(l.listing_type)) !== 'unknown')
    const hasLogisticData = salesInPeriod.some((l) => (l.logistic_type ?? normalizeLogisticType(l.logistic_label)) !== 'unknown')
    const salesScoped = salesInPeriod.filter((l) => {
      const tier = l.listing_tier ?? normalizeListingTier(l.listing_type)
      const log = l.logistic_type ?? normalizeLogisticType(l.logistic_label)
      if (listingTierFilter !== 'all' && tier !== listingTierFilter) return false
      if (logisticFilter !== 'all' && log !== logisticFilter) return false
      return true
    })
    const adsScoped = this.adsRows.filter(
      (r) => (!periodFrom || !periodTo || periodFits(periodFrom, periodTo, r.period_start, r.period_end)),
    )
    // Sem relatório de Ads no recorte, gasto e receita de Ads são desconhecidos, não zero.
    const adsKnown = adsScoped.length > 0
    // Gasto e venda só se comparam nos mesmos dias: Ads de 3 meses contra venda de 12 daria um TACOS falso.
    const adsDays = this.accountAds(periodFrom, periodTo).days
    const adsCoverAll = adsKnown && salesScoped.every((l) => isCancelledOrReturned(l.status_norm) || adsDays.has(l.order_date))
    const listingPerfAll = this.listingPerfRows
    const listingPeriodMeta = new Map<string, { start: string; end: string; days: number }>()
    for (const lp of listingPerfAll) {
      const key = `${lp.period_start}..${lp.period_end}`
      if (!listingPeriodMeta.has(key)) {
        listingPeriodMeta.set(key, {
          start: lp.period_start,
          end: lp.period_end,
          days: Math.max(1, daysBetweenInclusive(lp.period_start, lp.period_end)),
        })
      }
    }
    const candidateListingPeriods = [...listingPeriodMeta.entries()].filter(([, m]) =>
      !periodFrom || !periodTo || rangesOverlap(periodFrom, periodTo, m.start, m.end),
    )
    // Prefer the narrowest overlapping period (e.g. monthly 31d over annual 334d) to avoid double-counting visits/sales.
    candidateListingPeriods.sort((a, b) => a[1].days - b[1].days || b[1].end.localeCompare(a[1].end))
    const selectedListingPeriodKey = candidateListingPeriods[0]?.[0] ?? null
    const listingScoped = selectedListingPeriodKey
      ? listingPerfAll.filter((r) => `${r.period_start}..${r.period_end}` === selectedListingPeriodKey)
      : []

    const topSalesRankMap = new Map<string, number>()
    const topSalesSorted = [...this.topSalesRows].sort((a, b) => b.gross - a.gross)
    topSalesSorted.forEach((t, idx) => {
      const norm = t.sku.trim().toUpperCase()
      if (norm && !topSalesRankMap.has(norm)) topSalesRankMap.set(norm, idx + 1)
    })

    const effDays = effFrom && effTo ? Math.max(1, daysBetweenInclusive(effFrom, effTo)) : 30

    type ListingPeriodAgg = {
      period_start: string
      period_end: string
      days: number
      visits: number
      sales: number
      buyers: number
      units: number
      gross: number
      hasVisits: boolean
      hasBuyers: boolean
    }

    type ListingDetailEntry = {
      listing_id: string
      title: string
      variation: string | null
      status: string | null
      quality: string | null
      experience: string | null
      visits: number | null
      sales_count: number | null
      buyers: number | null
      units: number | null
      gross: number | null
      conversion_sales_pct: number | null
      conversion_buyers_pct: number | null
      period_start: string
      period_end: string
      period_label: string
    }

    type TopSalesSnapshot = {
      captured_on: string
      seller: string | null
      description: string | null
      stock: number | null
      units: number
      gross: number
      rank: number | null
    }

    type ModalityCell = {
      listing_tier: MlListingTier
      logistic_type: MlLogisticType
      revenue: number
      units: number
      fees: number
      shipping: number
      orders: number
    }

    type MlbMatrixRow = {
      listing_id: string
      title: string
      listing_tier: MlListingTier
      logistic_type: MlLogisticType
      logistic_label: string | null
      revenue: number
      units: number
      fees: number
      shipping: number
      visits: number | null
      sales_count: number | null
      ads_spend: number
      ads_rev: number
      status: string | null
    }

    type SkuBucket = {
      sku: string
      internalSku: string | null
      ean: string | null
      ncm: string | null
      brand: string | null
      erpRetailPriceCents: number | null
      erpStock: number | null
      meliFullStock: number | null
      catalogOrigin: CatalogOrigin | null
      catalogCapturedAt: string | null
      matchStatus: CatalogMatchStatus
      matchLabel: string
      isLinked: boolean
      titles: Set<string>
      adTitles: Set<string>
      campaigns: Set<string>
      adIds: Set<string>
      recordCount: number
      hasSalesRows: boolean
      unitsSold: number
      netUnits: number
      grossRev: number
      returnsAmt: number
      netRev: number
      fees: number
      shipping: number
      packaging: number
      taxKnown: boolean
      costEstimated: boolean
      taxes: number
      mlAdjustments: number
      cogsKnownUnits: number
      cogsMissingUnits: number
      totalCogs: number
      adsSpend: number
      adsRev: number
      /** Venda válida marcada como publicidade; nulo se alguma veio sem a marcação. */
      markedAdsRev: number | null
      /** Vendas válidas dos dias com relatório de Ads. */
      adsDayLines: SalesLine[]
      adsClicks: number
      adsImpressions: number
      adsOrders: number
      stock: number | null
      stockCapturedOn: string | null
      topSales: TopSalesSnapshot | null
      visits: number
      hasVisits: boolean
      listingOrders: number
      listingBuyers: number
      listingUnits: number
      listingGross: number
      listingQuality: string | null
      listingExperience: string | null
      listingStatus: string | null
      listingPeriodLabel: string | null
      listingPeriods: Map<string, ListingPeriodAgg>
      listingDetails: ListingDetailEntry[]
      modalityMap: Map<string, ModalityCell>
      mlbMap: Map<string, MlbMatrixRow>
      tierRevenue: { classic: number; premium: number; unknown: number }
      logisticRevenue: { full: number; non_full: number; unknown: number }
      promoEligible: boolean
      promoSellerAmount: number | null
      unitCogs: number | null
      sources: Set<string>
      lastUpdated: string | null
      adsList: Array<{
        ad_id: string
        ad_title: string
        campaign: string
        units: number
        netRev: number
        adsRev: number
        adsSpend: number
        clicks: number
        impressions: number
        orders: number
      }>
      records: Array<{
        analysis_id: string
        title: string
        ad_id: string | null
        campaign_id: string | null
        campaign_name: string | null
        updated_at: string
        data_origin: string
        status: string
      }>
    }

    const skuMap = new Map<string, SkuBucket>()
    const ensureBucket = (
      rawKey: string,
      resolved?: {
        internalSku: string | null
        ean: string | null
        ncm: string | null
        brand: string | null
        description: string | null
        retailPriceCents: number | null
        erpStock: number | null
        meliFullStock: number | null
        origin: CatalogOrigin | null
        capturedAt: string | null
        matchStatus: CatalogMatchStatus
        matchLabel: string
        isLinked: boolean
      },
    ): SkuBucket => {
      const norm = rawKey.trim().toUpperCase()
      let b = skuMap.get(norm)
      if (!b) {
        const cat = resolved ?? catalog.resolveIdentifier({ sku: rawKey })
        b = {
          sku: rawKey.trim(),
          internalSku: cat.internalSku,
          ean: cat.ean,
          ncm: cat.ncm,
          brand: cat.brand,
          erpRetailPriceCents: cat.retailPriceCents,
          erpStock: cat.erpStock,
          meliFullStock: cat.meliFullStock,
          catalogOrigin: cat.origin,
          catalogCapturedAt: cat.capturedAt,
          matchStatus: cat.matchStatus,
          matchLabel: cat.matchLabel,
          isLinked: cat.isLinked,
          titles: new Set(),
          adTitles: new Set(),
          campaigns: new Set(),
          adIds: new Set(),
          recordCount: 0,
          hasSalesRows: false,
          unitsSold: 0,
          netUnits: 0,
          grossRev: 0,
          returnsAmt: 0,
          netRev: 0,
          fees: 0,
          shipping: 0,
          packaging: 0,
          taxKnown: true,
          costEstimated: false,
          taxes: 0,
          mlAdjustments: 0,
          cogsKnownUnits: 0,
          cogsMissingUnits: 0,
          totalCogs: 0,
          adsSpend: 0,
          adsRev: 0,
          markedAdsRev: 0,
          adsDayLines: [],
          adsClicks: 0,
          adsImpressions: 0,
          adsOrders: 0,
          stock: cat.erpStock ?? cat.meliFullStock ?? null,
          stockCapturedOn: cat.capturedAt ?? null,
          topSales: null,
          visits: 0,
          hasVisits: false,
          listingOrders: 0,
          listingBuyers: 0,
          listingUnits: 0,
          listingGross: 0,
          listingQuality: null,
          listingExperience: null,
          listingStatus: null,
          listingPeriodLabel: null,
          listingPeriods: new Map(),
          listingDetails: [],
          modalityMap: new Map(),
          mlbMap: new Map(),
          tierRevenue: { classic: 0, premium: 0, unknown: 0 },
          logisticRevenue: { full: 0, non_full: 0, unknown: 0 },
          promoEligible: false,
          promoSellerAmount: null,
          unitCogs: null,
          sources: new Set(),
          lastUpdated: null,
          adsList: [],
          records: [],
        }
        if (cat.origin === 'erp_import') b.sources.add('erp_catalog')
        if (cat.description) b.titles.add(cat.description)
        skuMap.set(norm, b)
      } else if (resolved) {
        if (!b.internalSku && resolved.internalSku) {
          b.internalSku = resolved.internalSku
          b.isLinked = true
          b.matchStatus = resolved.matchStatus
          b.matchLabel = resolved.matchLabel
        }
        if (!b.ean && resolved.ean) b.ean = resolved.ean
        if (!b.ncm && resolved.ncm) b.ncm = resolved.ncm
        if (!b.brand && resolved.brand) b.brand = resolved.brand
        if (b.erpRetailPriceCents === null && resolved.retailPriceCents !== null) b.erpRetailPriceCents = resolved.retailPriceCents
        if (b.erpStock === null && resolved.erpStock !== null) b.erpStock = resolved.erpStock
        if (b.meliFullStock === null && resolved.meliFullStock !== null) b.meliFullStock = resolved.meliFullStock
        if (resolved.origin === 'erp_import') b.sources.add('erp_catalog')
      }
      return b
    }

    const ensureMlbRow = (b: SkuBucket, listingId: string | null | undefined, fallbackTitle: string): MlbMatrixRow | null => {
      const code = normalizeMlbCode(listingId) ?? (listingId?.trim().toUpperCase() || null)
      if (!code) return null
      let row = b.mlbMap.get(code)
      if (!row) {
        row = {
          listing_id: code,
          title: fallbackTitle,
          listing_tier: 'unknown',
          logistic_type: 'unknown',
          logistic_label: null,
          revenue: 0,
          units: 0,
          fees: 0,
          shipping: 0,
          visits: null,
          sales_count: null,
          ads_spend: 0,
          ads_rev: 0,
          status: null,
        }
        b.mlbMap.set(code, row)
      }
      return row
    }

    let unassignedRecords = 0
    let unassignedNetRev = 0
    let recordsWithoutSku = 0
    let recordsWithoutAdId = 0

    for (const l of salesScoped) {
      const fallbackSku = this.lookupSkuByListing(listingToSku, l.listing_id)
      const resolved = catalog.resolveIdentifier({
        sku: l.sku?.trim() || fallbackSku,
        listingId: l.listing_id,
      })
      if (!l.listing_id) recordsWithoutAdId += 1
      if (!l.sku?.trim() && !fallbackSku && !l.listing_id) {
        recordsWithoutSku += 1
        unassignedRecords += 1
        if (!isCancelledOrReturned(l.status_norm)) unassignedNetRev += l.line_amount ?? 0
        continue
      }
      if (!resolved.isLinked) recordsWithoutSku += 1
      const b = ensureBucket(resolved.key, resolved)
      b.sources.add('ml_sales')
      b.hasSalesRows = true
      b.recordCount += 1
      if (l.title) b.titles.add(l.title)
      if (l.listing_id) b.adIds.add(l.listing_id)
      const amt = l.line_amount ?? 0
      const tier = l.listing_tier ?? normalizeListingTier(l.listing_type)
      const logistic = l.logistic_type ?? normalizeLogisticType(l.logistic_label)
      b.grossRev += amt
      b.unitsSold += l.units
      if (isCancelledOrReturned(l.status_norm)) {
        b.returnsAmt += amt > 0 ? amt : Math.abs(l.refund_amount ?? 0)
      } else {
        b.netUnits += l.units
        b.netRev += amt
        b.fees += l.sale_fee ?? 0
        b.shipping += l.shipping_cost ?? 0
        b.packaging += (book.packaging(l.order_date, l.sku) ?? 0) * l.units
        const lineTax = book.tax(l)
        if (lineTax === null) b.taxKnown = false
        else b.taxes += lineTax
        b.mlAdjustments += (l.bonus_amount ?? 0) - Math.abs(l.refund_amount ?? 0) - (l.undetailed_deduction ?? 0)
        b.packaging += book.extra(l).amount
        if (l.ad_sale === null) b.markedAdsRev = null
        else if (l.ad_sale && b.markedAdsRev !== null) b.markedAdsRev += amt
        if (adsDays.has(l.order_date)) b.adsDayLines.push(l)
        b.tierRevenue[tier] += amt
        b.logisticRevenue[logistic] += amt

        const modKey = `${tier}__${logistic}`
        const cell = b.modalityMap.get(modKey) ?? {
          listing_tier: tier,
          logistic_type: logistic,
          revenue: 0,
          units: 0,
          fees: 0,
          shipping: 0,
          orders: 0,
        }
        cell.revenue += amt
        cell.units += l.units
        cell.fees += l.sale_fee ?? 0
        cell.shipping += l.shipping_cost ?? 0
        cell.orders += 1
        b.modalityMap.set(modKey, cell)

        const mlbRow = ensureMlbRow(b, l.listing_id, l.title ?? b.sku)
        if (mlbRow) {
          if (mlbRow.listing_tier === 'unknown' && tier !== 'unknown') mlbRow.listing_tier = tier
          if (mlbRow.logistic_type === 'unknown' && logistic !== 'unknown') mlbRow.logistic_type = logistic
          if (!mlbRow.logistic_label && l.logistic_label) mlbRow.logistic_label = l.logistic_label
          mlbRow.revenue += amt
          mlbRow.units += l.units
          mlbRow.fees += l.sale_fee ?? 0
          mlbRow.shipping += l.shipping_cost ?? 0
        }

        const cost = book.unitCost({ ...l, sku: b.internalSku ?? l.sku })
        if (cost !== null) {
          b.cogsKnownUnits += l.units
          b.totalCogs += cost.value * l.units
          b.costEstimated ||= cost.origin === 'padrao'
        } else {
          b.cogsMissingUnits += l.units
        }
      }
      if (!b.lastUpdated || l.order_date > b.lastUpdated) b.lastUpdated = `${l.order_date}T23:59:59Z`
      if (b.records.length < 20) {
        b.records.push({
          analysis_id: `sale-${l.order_number}-${l.listing_id ?? b.recordCount}`,
          title: l.title ?? b.sku,
          ad_id: l.listing_id,
          campaign_id: null,
          campaign_name: null,
          updated_at: `${l.order_date}T12:00:00Z`,
          data_origin: 'ml_sales',
          status: l.status_original,
        })
      }
    }

    const unassignedAds = new Set<string>()
    let unassignedAdsSpend = 0
    let unassignedAdsRev = 0
    const adCounts = new Map<string, number>()

    for (const r of adsScoped) {
      adCounts.set(r.ad_id, (adCounts.get(r.ad_id) ?? 0) + 1)
      const mappedSku = this.lookupSkuByListing(listingToSku, r.ad_id)
      const resolved = catalog.resolveIdentifier({ sku: mappedSku, listingId: r.ad_id })
      if (!mappedSku && !resolved.isLinked && !normalizeMlbCode(r.ad_id)) {
        unassignedAds.add(r.ad_id)
        unassignedAdsSpend += r.spend
        unassignedAdsRev += r.attributed_revenue
        continue
      }
      const b = ensureBucket(resolved.key, resolved)
      b.sources.add('ml_ads')
      b.adIds.add(r.ad_id)
      if (r.title) b.adTitles.add(r.title)
      if (r.campaign) b.campaigns.add(r.campaign)
      b.adsSpend += r.spend
      b.adsRev += r.attributed_revenue
      b.adsClicks += r.clicks
      b.adsImpressions += r.impressions
      b.adsOrders += r.total_orders
      const mlbRow = ensureMlbRow(b, r.ad_id, r.title ?? r.ad_id)
      if (mlbRow) {
        mlbRow.ads_spend += r.spend
        mlbRow.ads_rev += r.attributed_revenue
      }
      b.adsList.push({
        ad_id: r.ad_id,
        ad_title: r.title ?? r.ad_id,
        campaign: r.campaign,
        units: r.total_orders,
        netRev: b.netRev,
        adsRev: r.attributed_revenue,
        adsSpend: r.spend,
        clicks: r.clicks,
        impressions: r.impressions,
        orders: r.total_orders,
      })
      if (b.records.length < 40) {
        b.records.push({
          analysis_id: `ads-${r.ad_id}-${b.adsList.length}`,
          title: r.title ?? r.ad_id,
          ad_id: r.ad_id,
          campaign_id: null,
          campaign_name: r.campaign,
          updated_at: `${r.period_end}T23:59:59Z`,
          data_origin: 'ml_ads',
          status: `${r.clicks} cliques · ${fmtBrMoney(r.spend)}`,
        })
      }
    }

    // 3) Enrich ALWAYS with Top Vendas (preserving negative stock!) resolved via CatalogStore
    for (const t of this.topSalesRows) {
      if (!t.sku.trim()) continue
      const resolved = catalog.resolveIdentifier({ sku: t.sku })
      const b = ensureBucket(resolved.key, resolved)
      b.sources.add('ml_top_sales')
      if (t.description) b.titles.add(t.description)
      const signedStock = t.stock !== null ? Math.round(t.stock) : null
      if (signedStock !== null && (!b.stockCapturedOn || t.captured_on >= b.stockCapturedOn)) {
        b.stock = signedStock
        b.stockCapturedOn = t.captured_on
        if (b.erpStock === null) b.erpStock = signedStock
      }
      if (!b.topSales || t.captured_on >= b.topSales.captured_on) {
        b.topSales = {
          captured_on: t.captured_on,
          seller: t.seller,
          description: t.description,
          stock: signedStock,
          units: Math.max(0, Math.round(t.units)),
          gross: round2(t.gross),
          rank: topSalesRankMap.get(t.sku.trim().toUpperCase()) ?? null,
        }
      }
      if (!b.lastUpdated || t.captured_on > b.lastUpdated.slice(0, 10)) {
        b.lastUpdated = `${t.captured_on}T12:00:00Z`
      }
      if (b.recordCount === 0 && !b.hasSalesRows) {
        b.recordCount += 1
        b.unitsSold += t.units
        b.netUnits += t.units
        b.grossRev += t.gross
        b.netRev += t.gross
        const uc = planningStore.getSkuUnitCost(b.internalSku ?? b.sku, t.captured_on)
        if (uc !== null) {
          b.unitCogs = uc
          b.cogsKnownUnits += t.units
          b.totalCogs += uc * t.units
        } else if (t.units > 0) {
          b.cogsMissingUnits += t.units
        }
      }
      if (b.records.length < 40) {
        b.records.push({
          analysis_id: `top-${t.sku}-${t.captured_on}`,
          title: t.description ?? t.sku,
          ad_id: null,
          campaign_id: null,
          campaign_name: t.seller,
          updated_at: `${t.captured_on}T12:00:00Z`,
          data_origin: 'ml_top_sales',
          status: `Estoque ${t.stock ?? '—'} un. · #${topSalesRankMap.get(t.sku.trim().toUpperCase()) ?? '—'}`,
        })
      }
    }

    // 4a) Build multi-period conversion history across ALL imported ml_listing_performance reports
    for (const lp of listingPerfAll) {
      const fallbackSku = this.lookupSkuByListing(listingToSku, lp.listing_id)
      const resolved = catalog.resolveIdentifier({ sku: lp.sku?.trim() || fallbackSku, listingId: lp.listing_id })
      if (!resolved.key || resolved.key === 'SEM-ID') continue
      const b = ensureBucket(resolved.key, resolved)
      const pKey = `${lp.period_start}..${lp.period_end}`
      let pAgg = b.listingPeriods.get(pKey)
      if (!pAgg) {
        pAgg = {
          period_start: lp.period_start,
          period_end: lp.period_end,
          days: Math.max(1, daysBetweenInclusive(lp.period_start, lp.period_end)),
          visits: 0,
          sales: 0,
          buyers: 0,
          units: 0,
          gross: 0,
          hasVisits: false,
          hasBuyers: false,
        }
        b.listingPeriods.set(pKey, pAgg)
      }
      if (lp.visits_unique !== null) {
        pAgg.visits += Math.max(0, Math.round(lp.visits_unique))
        pAgg.hasVisits = true
      }
      if (lp.sales_count !== null) pAgg.sales += Math.max(0, Math.round(lp.sales_count))
      if (lp.buyers !== null) {
        pAgg.buyers += Math.max(0, Math.round(lp.buyers))
        pAgg.hasBuyers = true
      }
      if (lp.units !== null) pAgg.units += Math.max(0, Math.round(lp.units))
      if (lp.gross !== null) pAgg.gross += lp.gross
    }

    // 4b) Cross headline visits/conversion & per-listing publications ONLY from the narrowest selected period
    for (const lp of listingScoped) {
      const fallbackSku = this.lookupSkuByListing(listingToSku, lp.listing_id)
      const resolved = catalog.resolveIdentifier({ sku: lp.sku?.trim() || fallbackSku, listingId: lp.listing_id })
      if (!resolved.key || resolved.key === 'SEM-ID') continue
      const b = ensureBucket(resolved.key, resolved)
      b.sources.add('ml_listing_performance')
      if (lp.listing_id) b.adIds.add(lp.listing_id)
      if (lp.title) b.titles.add(lp.title)
      if (lp.visits_unique !== null) {
        b.visits += Math.max(0, Math.round(lp.visits_unique))
        b.hasVisits = true
      }
      if (lp.sales_count !== null) b.listingOrders += Math.max(0, Math.round(lp.sales_count))
      if (lp.buyers !== null) b.listingBuyers += Math.max(0, Math.round(lp.buyers))
      if (lp.units !== null) b.listingUnits += Math.max(0, Math.round(lp.units))
      if (lp.gross !== null) b.listingGross += lp.gross
      if (!b.listingQuality && lp.quality) b.listingQuality = lp.quality
      if (!b.listingExperience && lp.experience) b.listingExperience = lp.experience
      if (!b.listingStatus && lp.status) b.listingStatus = lp.status
      const mlbRow = ensureMlbRow(b, lp.listing_id, lp.title ?? b.sku)
      if (mlbRow) {
        if (lp.visits_unique !== null) mlbRow.visits = Math.max(mlbRow.visits ?? 0, Math.round(lp.visits_unique))
        if (lp.sales_count !== null) mlbRow.sales_count = (mlbRow.sales_count ?? 0) + Math.round(lp.sales_count)
        if (!mlbRow.status && lp.status) mlbRow.status = lp.status
        if (mlbRow.revenue === 0 && lp.gross !== null) mlbRow.revenue = lp.gross
        if (mlbRow.units === 0 && lp.units !== null) mlbRow.units = lp.units
      }
      const pLabel = `${fmtBrDate(lp.period_start)} a ${fmtBrDate(lp.period_end)}`
      b.listingPeriodLabel = pLabel
      const listingVisits = lp.listing_visits ?? lp.visits_unique
      b.listingDetails.push({
        listing_id: lp.listing_id,
        title: lp.title ?? b.sku,
        variation: lp.variation,
        status: lp.status,
        quality: lp.quality,
        experience: lp.experience,
        visits: listingVisits !== null ? Math.max(0, Math.round(listingVisits)) : null,
        sales_count: lp.sales_count !== null ? Math.max(0, Math.round(lp.sales_count)) : null,
        buyers: lp.buyers !== null ? Math.max(0, Math.round(lp.buyers)) : null,
        units: lp.units !== null ? Math.max(0, Math.round(lp.units)) : null,
        gross: lp.gross !== null ? round2(lp.gross) : null,
        conversion_sales_pct: listingVisits && listingVisits > 0 && lp.sales_count !== null
          ? round2((lp.sales_count / listingVisits) * 100)
          : lp.conversion_sales_pct !== null ? round2(lp.conversion_sales_pct) : null,
        conversion_buyers_pct: listingVisits && listingVisits > 0 && lp.buyers !== null
          ? round2((lp.buyers / listingVisits) * 100)
          : lp.conversion_buyers_pct !== null ? round2(lp.conversion_buyers_pct) : null,
        period_start: lp.period_start,
        period_end: lp.period_end,
        period_label: pLabel,
      })
      if (!b.lastUpdated || lp.period_end > b.lastUpdated.slice(0, 10)) {
        b.lastUpdated = `${lp.period_end}T23:59:59Z`
      }
      if (b.records.length < 40) {
        b.records.push({
          analysis_id: `pub-${lp.listing_id}-${lp.period_end}-${b.listingDetails.length}`,
          title: lp.title ?? lp.listing_id,
          ad_id: lp.listing_id,
          campaign_id: null,
          campaign_name: lp.variation,
          updated_at: `${lp.period_end}T23:59:59Z`,
          data_origin: 'ml_listing_performance',
          status: `${lp.visits_unique ?? 0} visitas · ${lp.sales_count ?? 0} venda(s)`,
        })
      }
    }

    // 5) Cross Recomendações de Promoções (matched by listing_id / raw_item_id -> SKU)
    for (const pr of this.promoRecRows) {
      const resolvedSku =
        this.lookupSkuByListing(listingToSku, pr.item_id) ??
        this.lookupSkuByListing(listingToSku, pr.raw_item_id)
      if (!resolvedSku) continue
      const b = ensureBucket(resolvedSku)
      b.sources.add('ml_promo_recommendations')
      b.promoEligible = true
      if (pr.seller_amount !== null) {
        b.promoSellerAmount = b.promoSellerAmount === null ? pr.seller_amount : Math.min(b.promoSellerAmount, pr.seller_amount)
      }
      if (b.records.length < 45) {
        b.records.push({
          analysis_id: `promo-${pr.item_id || pr.raw_item_id}-${b.records.length}`,
          title: pr.raw_item_id || pr.item_id || b.sku,
          ad_id: pr.item_id || pr.raw_item_id || null,
          campaign_id: null,
          campaign_name: null,
          updated_at: nowIso(),
          data_origin: 'ml_promo_recommendations',
          status: pr.seller_amount !== null ? `Valor vendedor ${fmtBrMoney(pr.seller_amount)}` : 'Elegível',
        })
      }
    }

    const duplicateAdIds = [...adCounts.entries()].filter(([, c]) => c > 1).map(([id]) => id)
    const refDateForCogs = effTo ?? nowIso().slice(0, 10)

    const items = [...skuMap.values()].map((b) => {
      if (b.unitCogs === null) {
        b.unitCogs = planningStore.getSkuUnitCost(b.sku, refDateForCogs)
      }
      const hasFullCogs = b.netUnits > 0 && b.cogsMissingUnits === 0 && b.totalCogs > 0
      const cogsVal = hasFullCogs ? round2(b.totalCogs) : null
      const varCostsVal =
        cogsVal !== null && b.taxKnown ? round2(cogsVal + b.packaging + b.fees + b.shipping + b.taxes - b.mlAdjustments) : null
      const contribBefore = varCostsVal !== null ? round2(b.netRev - varCostsVal) : null
      const adsDayRev = b.adsDayLines.reduce((sum, l) => sum + (l.line_amount ?? 0), 0)
      const contribAfter = contribBefore !== null && adsCoverAll ? round2(contribBefore - b.adsSpend) : null
      // Para julgar o gasto, a contribuição dos dias em que ele foi medido.
      const adsDayContrib = contribBefore === null ? null : adsCoverAll ? contribBefore : summarize(b.adsDayLines, book).contribution
      const marginPct = contribAfter !== null && b.netRev > 0 ? round2((contribAfter / b.netRev) * 100) : null
      const acosPct = b.adsRev > 0 ? round2((b.adsSpend / b.adsRev) * 100) : null
      const roas = b.adsSpend > 0 ? round2(b.adsRev / b.adsSpend) : null
      const tacosPct = adsKnown && adsDayRev > 0 ? round2((b.adsSpend / adsDayRev) * 100) : null
      const adsShare = b.markedAdsRev !== null && b.netRev > 0 ? round2((b.markedAdsRev / b.netRev) * 100) : null
      const breakEvenSpend = adsDayContrib !== null ? round2(Math.max(0, adsDayContrib)) : null
      const spendAboveBe =
        breakEvenSpend !== null ? round2(Math.max(0, b.adsSpend - breakEvenSpend)) : null
      const preDeficit = contribBefore !== null && contribBefore < 0 ? round2(Math.abs(contribBefore)) : contribBefore !== null ? 0 : null
      const postGap = contribAfter !== null && contribAfter < 0 ? round2(Math.abs(contribAfter)) : contribAfter !== null ? 0 : null

      const sortedPeriods = [...b.listingPeriods.values()].sort(
        (x, y) => x.period_start.localeCompare(y.period_start) || x.period_end.localeCompare(y.period_end),
      )
      let prevConv: number | null = null
      const conversionHistory = sortedPeriods.map((p) => {
        const convSales = p.hasVisits && p.visits > 0 ? round2((p.sales / p.visits) * 100) : null
        const convBuyers = p.hasVisits && p.visits > 0 && p.hasBuyers ? round2((p.buyers / p.visits) * 100) : null
        const deltaPp = convSales !== null && prevConv !== null ? round2(convSales - prevConv) : null
        if (convSales !== null) prevConv = convSales
        return {
          period_key: `${p.period_start}..${p.period_end}`,
          period_start: p.period_start,
          period_end: p.period_end,
          period_label: `${fmtBrDate(p.period_start)} a ${fmtBrDate(p.period_end)}`,
          days: p.days,
          visits: p.hasVisits ? p.visits : null,
          sales_count: p.sales,
          buyers: p.hasBuyers ? p.buyers : null,
          units: p.units,
          gross: str2(p.gross),
          conversion_sales_percent: convSales !== null ? str2(convSales) : null,
          conversion_buyers_percent: convBuyers !== null ? str2(convBuyers) : null,
          delta_pp: deltaPp !== null ? str2(deltaPp) : null,
          is_selected: `${p.period_start}..${p.period_end}` === selectedListingPeriodKey,
        }
      })
      const convDeltaPp =
        conversionHistory.length >= 2
          ? conversionHistory[conversionHistory.length - 1].delta_pp
          : null

      const balanceBeforeCogs =
        b.hasSalesRows && cogsVal === null && b.netRev > 0
          ? round2(b.netRev - b.fees - b.shipping + b.mlAdjustments - b.taxes - b.packaging - b.adsSpend)
          : null
      const contributionStatus: 'complete_actual' | 'estimated' | 'partial_actual' | 'unavailable' =
        contribAfter !== null ? (b.costEstimated ? 'estimated' : 'complete_actual') : b.hasSalesRows ? 'partial_actual' : 'unavailable'

      const stockDaysVal = daysOfStock(b.stock, b.netUnits > 0 ? b.netUnits : b.unitsSold, effDays)
      const conversionPct = b.hasVisits && b.visits > 0 ? round2((b.listingOrders / b.visits) * 100) : null

      let signal: 'profitable' | 'post_ads_deficit' | 'pre_ads_deficit' | 'break_even' | 'no_media' = 'no_media'
      if (contribBefore !== null) {
        if (contribBefore < 0) signal = 'pre_ads_deficit'
        else if (b.adsSpend <= 0) signal = 'no_media'
        else if (adsDayContrib !== null && adsDayContrib < b.adsSpend) signal = 'post_ads_deficit'
        else if (adsDayContrib === null || adsDayContrib === b.adsSpend) signal = 'break_even'
        else signal = 'profitable'
      } else {
        signal = b.adsSpend > 0 ? 'break_even' : 'no_media'
      }

      // Actionable scenario classification ("what, when and how to act")
      let scenario:
        | 'cut_ads'
        | 'fix_margin'
        | 'stock_risk'
        | 'scale'
        | 'fix_conversion'
        | 'promo_ready'
        | 'missing_cogs'
        | 'watch' = 'watch'
      let scenarioLabel = 'Acompanhar'
      let nextStep = 'Manter rotina de monitoramento semanal.'

      if (signal === 'pre_ads_deficit') {
        scenario = 'fix_margin'
        scenarioLabel = 'Revisar margem'
        nextStep = 'Rever preço, frete e tarifas antes de investir em mídia.'
      } else if (signal === 'post_ads_deficit') {
        scenario = 'cut_ads'
        scenarioLabel = 'Frear gasto Ads'
        nextStep = 'Reduzir investimento em Ads até voltar abaixo da margem pré-mídia.'
      } else if (stockDaysVal !== null && stockDaysVal <= 15 && b.unitsSold > 0) {
        scenario = 'stock_risk'
        scenarioLabel = 'Risco de ruptura'
        nextStep =
          stockDaysVal === 0
            ? 'Estoque zerado — repor imediatamente e evitar acelerar mídia.'
            : `Repor estoque (~${stockDaysVal.toFixed(1).replace('.', ',')} dias de cobertura); evitar acelerar mídia até repor.`
      } else if (signal === 'profitable' && adsDayContrib !== null && adsDayRev > 0 && ((adsDayContrib - b.adsSpend) / adsDayRev) * 100 >= 12 && (stockDaysVal === null || stockDaysVal >= 21)) {
        scenario = 'scale'
        scenarioLabel = 'Escalar com margem'
        nextStep = 'Aumentar verba gradualmente ou ampliar campanha de maior ROAS.'
      } else if (b.visits >= 100 && conversionPct !== null && conversionPct < 1.5) {
        scenario = 'fix_conversion'
        scenarioLabel = 'Baixa conversão'
        nextStep = 'Revisar foto, título, preço competitivo e descrição antes de comprar mais tráfego.'
      } else if (b.promoEligible) {
        scenario = 'promo_ready'
        scenarioLabel = 'Promoção sugerida'
        nextStep = 'Simular desconto no Simulador de Promoções validando o CMV.'
      } else if (cogsVal === null && (b.netRev > 0 || b.listingGross > 0)) {
        scenario = 'missing_cogs'
        scenarioLabel = 'Sem CMV'
        nextStep = 'Cadastrar o custo unitário (CMV) para liberar margem real.'
      }

      const actions: string[] = [nextStep]
      if (cogsVal === null && !actions.some((a) => a.includes('CMV'))) {
        actions.push('Cadastrar CMV unitário para liberar margem real')
      }
      if (b.promoEligible && scenario !== 'promo_ready') {
        actions.push('Item elegível na planilha de Recomendações de Promoções')
      }

      const knownTierRev = b.tierRevenue.classic + b.tierRevenue.premium
      const knownLogRev = b.logisticRevenue.full + b.logisticRevenue.non_full
      const gaps: string[] = []
      if (!b.isLinked) gaps.push('Sem vínculo interno (exibido pelo código MLB/EAN)')
      if (cogsVal === null && (b.netRev > 0 || b.listingGross > 0)) gaps.push('CMV unitário ausente')
      if (b.erpStock === null) gaps.push('Estoque ERP não informado')
      if (b.meliFullStock === null) gaps.push('Estoque Meli Full não informado')
      if (b.hasSalesRows && knownTierRev === 0) gaps.push('Tipo de anúncio (Clássico/Premium) ausente no relatório')
      if (b.hasSalesRows && knownLogRev === 0) gaps.push('Logística (Full/Não-Full) ausente no relatório de vendas')

      return {
        _bucket: b,
        _conversionHistory: conversionHistory,
        sku: b.sku,
        internal_sku: b.internalSku,
        ean: b.ean,
        ncm: b.ncm,
        brand: b.brand,
        erp_retail_price: b.erpRetailPriceCents !== null ? str2(b.erpRetailPriceCents / 100) : null,
        erp_stock: b.erpStock,
        meli_full_stock: b.meliFullStock,
        match_status: b.matchStatus,
        match_label: b.matchLabel,
        is_linked: b.isLinked,
        catalog_origin: b.catalogOrigin,
        full_share_percent: knownLogRev > 0 ? str2((b.logisticRevenue.full / knownLogRev) * 100) : null,
        premium_share_percent: knownTierRev > 0 ? str2((b.tierRevenue.premium / knownTierRev) * 100) : null,
        classic_share_percent: knownTierRev > 0 ? str2((b.tierRevenue.classic / knownTierRev) * 100) : null,
        gaps,
        display_name: [...b.titles][0] ?? [...b.adTitles][0] ?? b.sku,
        titles: [...b.titles],
        ad_titles: [...b.adTitles],
        record_count: b.recordCount,
        ad_count: b.adIds.size,
        campaign_count: b.campaigns.size,
        campaigns: [...b.campaigns],
        ad_ids: [...b.adIds],
        units_sold: Math.max(0, Math.round(b.unitsSold)),
        net_units: Math.max(0, Math.round(b.netUnits)),
        gross_revenue: salesInPeriod.length > 0 ? str2(b.grossRev) : null,
        returns_amount: str2(b.returnsAmt),
        net_revenue: salesInPeriod.length > 0 ? str2(b.netRev) : null,
        organic_revenue: b.hasSalesRows && b.markedAdsRev !== null ? str2(b.netRev - b.markedAdsRev) : null,
        ads_day_revenue: adsKnown ? str2(adsDayRev) : null,
        ads_revenue: adsKnown ? str2(b.adsRev) : null,
        ads_spend: adsKnown ? str2(b.adsSpend) : null,
        total_cogs: cogsVal !== null ? str2(cogsVal) : null,
        unit_cogs: b.unitCogs !== null ? str2(b.unitCogs) : null,
        total_packaging: str2(b.packaging),
        total_platform_fees: str2(b.fees),
        total_shipping: str2(b.shipping),
        total_taxes: b.taxKnown ? str2(b.taxes) : null,
        total_variable_costs: varCostsVal !== null ? str2(varCostsVal) : null,
        contribution_before_ads: contribBefore !== null ? str2(contribBefore) : null,
        contribution_after_ads: contribAfter !== null ? str2(contribAfter) : null,
        contribution_margin_percent: marginPct !== null ? str2(marginPct) : null,
        balance_before_cogs: balanceBeforeCogs !== null ? str2(balanceBeforeCogs) : null,
        contribution_status: contributionStatus,
        acos_percent: acosPct !== null ? str2(acosPct) : null,
        roas: roas !== null ? str2(roas) : null,
        tacos_percent: tacosPct !== null ? str2(tacosPct) : null,
        ads_revenue_share_percent: adsShare !== null ? str2(adsShare) : null,
        break_even_spend: breakEvenSpend !== null ? str2(breakEvenSpend) : null,
        spend_above_break_even: spendAboveBe !== null ? str2(spendAboveBe) : null,
        pre_ads_deficit: preDeficit !== null ? str2(preDeficit) : null,
        post_ads_gap_to_zero: postGap !== null ? str2(postGap) : null,
        stock: b.stock,
        stock_days: stockDaysVal !== null ? str2(stockDaysVal) : null,
        top_sales_rank: b.topSales?.rank ?? null,
        top_sales_captured_on: b.topSales?.captured_on ?? null,
        visits: b.hasVisits ? b.visits : null,
        conversion_percent: conversionPct !== null ? str2(conversionPct) : null,
        conversion_delta_pp: convDeltaPp,
        conversion_history_count: conversionHistory.length,
        listing_gross: b.listingGross > 0 ? str2(b.listingGross) : null,
        listing_units: b.listingUnits > 0 ? b.listingUnits : null,
        listing_sales_count: b.listingOrders > 0 ? b.listingOrders : null,
        listing_quality: b.listingQuality,
        listing_experience: b.listingExperience,
        listing_status: b.listingStatus,
        listing_period_label: b.listingPeriodLabel,
        promo_eligible: b.promoEligible,
        promo_seller_amount: b.promoSellerAmount !== null ? str2(b.promoSellerAmount) : null,
        scenario,
        scenario_label: scenarioLabel,
        recommended_next_step: nextStep,
        signal,
        health_counts: { [signal]: 1 },
        actions,
        data_origins: [...b.sources],
        source_count: b.sources.size,
        last_updated_at: b.lastUpdated,
        duplicate_ad_ids: [...b.adIds].filter((id) => (adCounts.get(id) ?? 0) > 1),
        records_without_ad_id: 0,
        records_without_sku: 0,
        abc_revenue_class: null as 'A' | 'B' | 'C' | null,
        abc_revenue_share_percent: null as string | null,
        abc_revenue_cumulative_percent: null as string | null,
        abc_units_class: null as 'A' | 'B' | 'C' | null,
        abc_units_share_percent: null as string | null,
        abc_units_cumulative_percent: null as string | null,
      }
    })

    // Assign ABC classes over net_revenue and units_sold
    const totNetAll = items.reduce((s, it) => s + Number(it.net_revenue ?? 0), 0)
    const totUnitsAll = items.reduce((s, it) => s + it.units_sold, 0)
    const byRev = [...items].sort((a, b) => Number(b.net_revenue ?? 0) - Number(a.net_revenue ?? 0))
    let cumRev = 0
    for (const it of byRev) {
      const r = Number(it.net_revenue ?? 0)
      if (totNetAll > 0 && r > 0) {
        const prevPct = (cumRev / totNetAll) * 100
        cumRev += r
        const cumPct = (cumRev / totNetAll) * 100
        it.abc_revenue_class = prevPct < 80 ? 'A' : prevPct < 95 ? 'B' : 'C'
        it.abc_revenue_share_percent = str2((r / totNetAll) * 100)
        it.abc_revenue_cumulative_percent = str2(cumPct)
      }
    }
    const byUnit = [...items].sort((a, b) => b.units_sold - a.units_sold)
    let cumU = 0
    for (const it of byUnit) {
      if (totUnitsAll > 0 && it.units_sold > 0) {
        const prevPct = (cumU / totUnitsAll) * 100
        cumU += it.units_sold
        const cumPct = (cumU / totUnitsAll) * 100
        it.abc_units_class = prevPct < 80 ? 'A' : prevPct < 95 ? 'B' : 'C'
        it.abc_units_share_percent = str2((it.units_sold / totUnitsAll) * 100)
        it.abc_units_cumulative_percent = str2(cumPct)
      }
    }

    const bucketRev = (cls: 'A' | 'B' | 'C' | null) => {
      const sub = items.filter((i) => i.abc_revenue_class === cls)
      const rev = sub.reduce((s, i) => s + Number(i.net_revenue ?? 0), 0)
      return {
        sku_count: sub.length,
        revenue: str2(rev),
        share_percent: totNetAll > 0 ? str2((rev / totNetAll) * 100) : null,
      }
    }
    const bucketUnit = (cls: 'A' | 'B' | 'C' | null) => {
      const sub = items.filter((i) => i.abc_units_class === cls)
      const u = sub.reduce((s, i) => s + i.units_sold, 0)
      return {
        sku_count: sub.length,
        units: u,
        share_percent: totUnitsAll > 0 ? str2((u / totUnitsAll) * 100) : null,
      }
    }

    const adsDayList = [...adsDays].sort()
    return {
      items,
      effFrom,
      effTo,
      adsCoverAll,
      adsPeriod: adsDayList.length > 0 ? { from: adsDayList[0], to: adsDayList[adsDayList.length - 1] } : null,
      modalityCoverage: {
        has_listing_tier: hasListingTierData,
        has_logistic_type: hasLogisticData,
        listing_tier_filter: listingTierFilter,
        logistic_filter: logisticFilter,
      },
      unassigned: {
        record_count: unassignedRecords,
        ad_count: unassignedAds.size,
        net_revenue: str2(unassignedNetRev),
        ads_revenue: str2(unassignedAdsRev),
        ads_spend: str2(unassignedAdsSpend),
        note: unassignedRecords > 0 || unassignedAds.size > 0
          ? 'Linhas ou anúncios sem SKU cadastrado ficam separados aqui até o SKU ser associado.'
          : 'Todas as linhas importadas possuem SKU identificável.',
      },
      abc: {
        revenue: { A: bucketRev('A'), B: bucketRev('B'), C: bucketRev('C'), outside: bucketRev(null) },
        units: { A: bucketUnit('A'), B: bucketUnit('B'), C: bucketUnit('C'), outside: bucketUnit(null) },
        method: 'Curva ABC 80/15/5 sobre receita líquida e unidades vendidas',
        note: 'Classificação descritiva; SKUs sem venda ficam fora da curva.',
      },
      quality: {
        status: items.length > 0 ? 'ok' : 'unavailable',
        period_status: effFrom && effTo ? 'declared' : 'not_declared',
        records_without_sku: recordsWithoutSku,
        records_without_ad_id: recordsWithoutAdId,
        duplicate_ad_ids: duplicateAdIds,
        mixed_currency: false,
        data_origins: [...new Set(items.flatMap((i) => i.data_origins))],
        notes: [
          ...(items.some((i) => i.total_cogs === null && Number(i.net_revenue ?? 0) > 0)
            ? ['Alguns SKUs com venda ainda não possuem CMV unitário cadastrado; contribuição e margem aguardam CMV.']
            : []),
          ...(items.some((i) => i.scenario === 'stock_risk')
            ? ['Há SKUs com estoque estimado para 15 dias ou menos segundo o Top Vendas.']
            : []),
          ...(this.listingPerfRows.length > 0
            ? [
                selectedListingPeriodKey && listingPeriodMeta.size > 1
                  ? `Visitas e conversão do resumo usam o recorte mais específico (${fmtBrDate(listingPeriodMeta.get(selectedListingPeriodKey)!.start)} a ${fmtBrDate(listingPeriodMeta.get(selectedListingPeriodKey)!.end)}) para evitar dupla contagem; todos os ${listingPeriodMeta.size} períodos aparecem no histórico do SKU.`
                  : 'Visitas e conversão foram cruzadas a partir de Desempenho das Publicações.',
              ]
            : []),
          ...(items.some((i) => i.data_origins.includes('ml_top_sales') && !i.data_origins.includes('ml_listing_performance') && !i.data_origins.includes('ml_sales'))
            ? ['Alguns SKUs do Top Vendas usam código interno diferente do EAN/MLB de Publicações e Ads; não há vínculo por título.']
            : []),
        ],
        analysis_record_ids: [],
        source_fields: ['sku', 'listing_id', 'line_amount', 'sale_fee', 'shipping_cost', 'spend', 'attributed_revenue', 'stock', 'visits_unique', 'conversion_sales_pct', 'promo_eligible'],
      },
    }
  }

  getSkuPortfolio(
    params: {
      search?: string
      signal?: string
      source?: string
      listingTier?: string
      logisticType?: string
      linkStatus?: string
      cluster?: string | null
      sort?: string
      order?: string
      page?: number
      pageSize?: number
      periodFrom?: string | null
      periodTo?: string | null
    },
    deps: { companyProfile?: Record<string, unknown>; planningStore: PlanningStore; catalogStore?: CatalogStore },
  ): Record<string, unknown> {
    const listingTierFilter =
      params.listingTier === 'classic' || params.listingTier === 'premium' ? params.listingTier : 'all'
    const logisticFilter =
      params.logisticType === 'full' || params.logisticType === 'non_full' ? params.logisticType : 'all'
    const linkStatusFilter =
      params.linkStatus === 'linked' || params.linkStatus === 'unlinked' ? params.linkStatus : 'all'
    const agg = this.computeSkuAggregates({
      periodFrom: params.periodFrom,
      periodTo: params.periodTo,
      companyProfile: deps.companyProfile ?? {},
      planningStore: deps.planningStore,
      catalogStore: deps.catalogStore,
      listingTierFilter,
      logisticFilter,
    })

    const search = normalizeText(params.search ?? '')
    const signalFilter = params.signal && params.signal !== 'all' ? params.signal : 'all'
    const sourceFilter = params.source && params.source !== 'all' ? params.source : 'all'
    const sort = params.sort || 'attention'
    const order = params.order === 'asc' ? 1 : -1
    const page = Math.max(1, params.page ?? 1)
    const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 25))

    const computeTotals = (list: typeof agg.items) => {
      const netRev = list.reduce((s, i) => s + Number(i.net_revenue ?? 0), 0)
      const grossRev = list.reduce((s, i) => s + Number(i.gross_revenue ?? 0), 0)
      const adsRev = list.reduce((s, i) => s + Number(i.ads_revenue ?? 0), 0)
      const adsSpend = list.reduce((s, i) => s + Number(i.ads_spend ?? 0), 0)
      const adsKnown = list.some((i) => i.ads_spend !== null)
      const adsDayRev = list.reduce((s, i) => s + Number(i.ads_day_revenue ?? 0), 0)
      const organicRev = list.every((i) => i.organic_revenue !== null || Number(i.net_revenue ?? 0) === 0) ? list.reduce((s, i) => s + Number(i.organic_revenue ?? 0), 0) : null
      const allHaveBefore = list.length > 0 && list.every((i) => i.contribution_before_ads !== null)
      const allHaveAfter = list.length > 0 && list.every((i) => i.contribution_after_ads !== null)
      const cb = allHaveBefore ? list.reduce((s, i) => s + Number(i.contribution_before_ads ?? 0), 0) : null
      const ca = allHaveAfter ? list.reduce((s, i) => s + Number(i.contribution_after_ads ?? 0), 0) : null
      const be = allHaveBefore ? list.reduce((s, i) => s + Number(i.break_even_spend ?? 0), 0) : null
      const aboveBe = allHaveBefore ? list.reduce((s, i) => s + Number(i.spend_above_break_even ?? 0), 0) : null
      const preDef = allHaveBefore ? list.reduce((s, i) => s + Number(i.pre_ads_deficit ?? 0), 0) : null
      const sigCounts: Record<string, number> = {}
      for (const it of list) sigCounts[it.signal] = (sigCounts[it.signal] ?? 0) + 1
      const adSet = new Set(list.flatMap((i) => i.ad_ids))
      const campSet = new Set(list.flatMap((i) => i.campaigns))
      const unmatchedTopSales = list.filter(
        (i) =>
          i.data_origins.includes('ml_top_sales') &&
          !i.data_origins.includes('ml_sales') &&
          !i.data_origins.includes('ml_listing_performance') &&
          !i.data_origins.includes('ml_ads'),
      ).length
      return {
        sku_count: list.length,
        record_count: list.reduce((s, i) => s + i.record_count, 0),
        ad_count: adSet.size,
        campaign_count: campSet.size,
        net_revenue: list.length === 0 || list.some((i) => i.net_revenue !== null) ? str2(netRev) : null,
        gross_revenue: list.length === 0 || list.some((i) => i.gross_revenue !== null) ? str2(grossRev) : null,
        ads_revenue: adsKnown ? str2(adsRev) : null,
        ads_spend: adsKnown ? str2(adsSpend) : null,
        contribution_before_ads: cb !== null ? str2(cb) : null,
        contribution_after_ads: ca !== null ? str2(ca) : null,
        ads_period: adsKnown && !agg.adsCoverAll ? agg.adsPeriod : null,
        contribution_margin_percent: ca !== null && netRev > 0 ? str2((ca / netRev) * 100) : null,
        acos_percent: adsRev > 0 ? str2((adsSpend / adsRev) * 100) : null,
        tacos_percent: adsKnown && adsDayRev > 0 ? str2((adsSpend / adsDayRev) * 100) : null,
        ads_revenue_share_percent: organicRev !== null && netRev > 0 && list.some((i) => i.organic_revenue !== null) ? str2(((netRev - organicRev) / netRev) * 100) : null,
        break_even_spend: be !== null ? str2(be) : null,
        spend_above_break_even: aboveBe !== null ? str2(aboveBe) : null,
        pre_ads_deficit: preDef !== null ? str2(preDef) : null,
        skus_above_capacity: list.filter((i) => Number(i.spend_above_break_even ?? 0) > 0).length,
        with_cogs_count: list.filter((i) => i.unit_cogs !== null || i.total_cogs !== null).length,
        missing_cogs_count: list.filter((i) => i.total_cogs === null && (Number(i.net_revenue ?? 0) > 0 || Number(i.listing_gross ?? 0) > 0)).length,
        with_stock_count: list.filter((i) => i.stock !== null).length,
        stockout_risk_count: list.filter((i) => i.scenario === 'stock_risk').length,
        with_visits_count: list.filter((i) => i.visits !== null).length,
        visits_total: list.reduce((s, i) => s + (i.visits ?? 0), 0),
        promo_eligible_count: list.filter((i) => i.promo_eligible).length,
        fix_conversion_count: list.filter((i) => i.scenario === 'fix_conversion').length,
        scale_count: list.filter((i) => i.scenario === 'scale').length,
        crossed_count: list.filter((i) => i.source_count >= 2).length,
        with_ads_count: list.filter((i) => i.data_origins.includes('ml_ads')).length,
        with_sales_count: list.filter((i) => i.data_origins.includes('ml_sales')).length,
        with_conversion_history_count: list.filter((i) => i.conversion_history_count >= 2).length,
        unmatched_top_sales_count: unmatchedTopSales,
        signals: sigCounts,
      }
    }

    const filtered = agg.items.filter((it) => {
      if (sourceFilter !== 'all') {
        if (sourceFilter === 'crossed' && it.source_count < 2) return false
        else if (sourceFilter === 'top_sales' && !it.data_origins.includes('ml_top_sales')) return false
        else if (sourceFilter === 'listings' && !it.data_origins.includes('ml_listing_performance')) return false
        else if (sourceFilter === 'ads' && !it.data_origins.includes('ml_ads')) return false
        else if (sourceFilter === 'sales' && !it.data_origins.includes('ml_sales')) return false
        else if (sourceFilter === 'promo' && !it.promo_eligible) return false
      }
      if (signalFilter !== 'all') {
        if (signalFilter === 'missing_cogs') {
          if (!(it.total_cogs === null && (Number(it.net_revenue ?? 0) > 0 || Number(it.listing_gross ?? 0) > 0))) return false
        } else if (signalFilter === 'stock_risk') {
          if (it.scenario !== 'stock_risk') return false
        } else if (signalFilter === 'promo_ready') {
          if (!it.promo_eligible) return false
        } else if (signalFilter === 'fix_conversion') {
          if (it.scenario !== 'fix_conversion') return false
        } else if (signalFilter === 'scale') {
          if (it.scenario !== 'scale') return false
        } else if (it.signal !== signalFilter) {
          return false
        }
      }
      if (linkStatusFilter === 'linked' && !it.is_linked) return false
      if (linkStatusFilter === 'unlinked' && it.is_linked) return false
      if (search) {
        const hay = `${it.sku} ${it.internal_sku ?? ''} ${it.ean ?? ''} ${it.ncm ?? ''} ${it.brand ?? ''} ${it.display_name} ${it.ad_ids.join(' ')} ${it.campaigns.join(' ')} ${it.scenario_label}`
        if (!normalizeText(hay).includes(search)) return false
      }
      return true
    })

    const rankAttention = (it: typeof agg.items[number]) => {
      if (it.signal === 'pre_ads_deficit') return 7
      if (it.signal === 'post_ads_deficit') return 6
      if (it.scenario === 'stock_risk') return 5
      if (it.scenario === 'fix_conversion') return 4
      if (it.signal === 'break_even') return 3
      if (it.scenario === 'scale' || it.signal === 'profitable') return 2
      return 1
    }

    filtered.sort((a, b) => {
      if (sort === 'sku') return a.sku.localeCompare(b.sku) * order
      if (sort === 'revenue') {
        const ra = Number(a.net_revenue ?? 0) || Number(a.listing_gross ?? 0)
        const rb = Number(b.net_revenue ?? 0) || Number(b.listing_gross ?? 0)
        return (ra - rb) * order
      }
      if (sort === 'contribution') return (Number(a.contribution_after_ads ?? -9999999) - Number(b.contribution_after_ads ?? -9999999)) * order
      if (sort === 'margin') return (Number(a.contribution_margin_percent ?? -999) - Number(b.contribution_margin_percent ?? -999)) * order
      if (sort === 'ads_dependence') return (Number(a.ads_revenue_share_percent ?? 0) - Number(b.ads_revenue_share_percent ?? 0)) * order
      if (sort === 'ads_spend') return (Number(a.ads_spend ?? 0) - Number(b.ads_spend ?? 0)) * order
      if (sort === 'stock') return ((a.stock ?? -1) - (b.stock ?? -1)) * order
      if (sort === 'visits') return ((a.visits ?? -1) - (b.visits ?? -1)) * order
      if (sort === 'conversion') return (Number(a.conversion_percent ?? -1) - Number(b.conversion_percent ?? -1)) * order
      const d = rankAttention(a) - rankAttention(b)
      if (d !== 0) return d * order
      const ra = Number(a.net_revenue ?? 0) || Number(a.listing_gross ?? 0)
      const rb = Number(b.net_revenue ?? 0) || Number(b.listing_gross ?? 0)
      return (ra - rb) * order
    })

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const safePage = Math.min(page, totalPages)
    const slice = filtered
      .slice((safePage - 1) * pageSize, safePage * pageSize)
      .map(({ _bucket: _, _conversionHistory: __, ...rest }) => rest)

    const allClean = agg.items.map(({ _bucket: _, _conversionHistory: __, ...rest }) => rest)
    const totals = computeTotals(agg.items)
    const filteredTotals = computeTotals(filtered)
    const context = {
      workspace_ids: ['ws_principal'],
      profile_ids: ['loja_oficial'],
      currency_code: agg.items.length > 0 ? 'BRL' : null,
      currency_codes: agg.items.length > 0 ? ['BRL'] : [],
      period: {
        from: agg.effFrom,
        to: agg.effTo,
        status: agg.effFrom && agg.effTo ? ('declared' as const) : ('not_declared' as const),
        label: agg.effFrom && agg.effTo ? `${fmtBrDate(agg.effFrom)} a ${fmtBrDate(agg.effTo)}` : 'Sem período declarado',
      },
      data_as_of: this.getDataRange().vendas?.to ?? this.getDataRange().all?.to ?? null,
      calculated_at: nowIso(),
      source: 'imported_reports',
      persistence: this.getPersistence(),
      data_origin: this.salesLines.length > 0 ? 'ml_sales' : this.topSalesRows.length > 0 ? 'ml_top_sales' : 'none',
      data_origins: agg.quality.data_origins,
      coverage_status: agg.items.length === 0 ? 'unavailable' : allClean.every((i) => i.total_cogs !== null) ? 'complete_actual' : 'partial_actual',
      metric_catalog_version: '1.0',
      grain: 'sku',
      formula_note: 'Contribuição pós-Ads = Receita líquida − CMV − Embalagem − Tarifas − Frete − Impostos − Ads.',
    }

    return {
      query: {
        search: params.search ?? '',
        signal: signalFilter,
        source: sourceFilter,
        listing_tier: listingTierFilter,
        logistic_type: logisticFilter,
        link_status: linkStatusFilter,
        cluster: params.cluster ?? null,
        sort,
        order: params.order === 'asc' ? 'asc' : 'desc',
        page: safePage,
        page_size: pageSize,
      },
      context,
      modality_coverage: agg.modalityCoverage,
      totals,
      filtered_totals: filteredTotals,
      abc: agg.abc,
      unassigned: agg.unassigned,
      items: slice,
      count: filtered.length,
      page: safePage,
      page_size: pageSize,
      total_pages: totalPages,
      facets: {
        signals: totals.signals,
        clusters: {},
        campaigns: [...new Set(agg.items.flatMap((i) => i.campaigns))].sort(),
      },
      quality: agg.quality,
    }
  }

  getSkuDetail(
    skuParam: string,
    deps: { companyProfile?: Record<string, unknown>; planningStore: PlanningStore; catalogStore?: CatalogStore; periodFrom?: string | null; periodTo?: string | null },
  ): Record<string, unknown> | null {
    const agg = this.computeSkuAggregates({
      periodFrom: paramsOrNull(deps.periodFrom),
      periodTo: paramsOrNull(deps.periodTo),
      companyProfile: deps.companyProfile ?? {},
      planningStore: deps.planningStore,
      catalogStore: deps.catalogStore,
    })
    const lookupRaw = skuParam.trim().toUpperCase()
    const resolvedParam = (deps.catalogStore ?? defaultCatalogStore).resolveIdentifier({ sku: skuParam, listingId: skuParam })
    const target = agg.items.find(
      (i) =>
        i.sku.toUpperCase() === lookupRaw ||
        (i.internal_sku && i.internal_sku.toUpperCase() === lookupRaw) ||
        (i.ean && i.ean === lookupRaw.replace(/\D/g, '')) ||
        (resolvedParam.internalSku && i.sku.toUpperCase() === resolvedParam.internalSku.toUpperCase()),
    )
    if (!target) return null
    const { _bucket: bucket, _conversionHistory: conversionHistory, ...metrics } = target
    const margins = adsMargins(this.getStateSnapshot(), paramsOrNull(deps.periodFrom), paramsOrNull(deps.periodTo))

    const netRev = Number(metrics.net_revenue ?? 0)
    const fees = Number(metrics.total_platform_fees ?? 0)
    const ship = Number(metrics.total_shipping ?? 0)
    const taxes = Number(metrics.total_taxes ?? 0)
    const pack = Number(metrics.total_packaging ?? 0)
    const cogs = metrics.total_cogs !== null ? Number(metrics.total_cogs) : null
    const adsSpend = Number(metrics.ads_spend ?? 0)

    let run = netRev
    const rows: Array<Record<string, unknown>> = [
      { key: 'net_revenue', label: 'Receita líquida', kind: 'total', start: '0.00', end: str2(netRev), amount: str2(netRev), share_of_net_revenue_percent: netRev > 0 ? '100.00' : null, formula: 'Vendas válidas do SKU', note: 'Exclui canceladas e devolvidas.' },
    ]
    const pushCost = (key: string, label: string, val: number, formula: string, note: string) => {
      const next = run - val
      rows.push({
        key,
        label,
        kind: 'cost',
        start: str2(run),
        end: str2(next),
        amount: str2(val),
        share_of_net_revenue_percent: netRev > 0 ? str2((val / netRev) * 100) : null,
        formula,
        note,
      })
      run = next
    }
    pushCost('platform_fees', 'Tarifas ML', fees, 'SUM(sale_fee)', 'Comissão e tarifa fixa do canal.')
    pushCost('shipping', 'Frete vendedor', ship, 'SUM(shipping_cost)', 'Custo de envio cobrado do vendedor.')
    pushCost('taxes', 'Impostos', taxes, 'Receita × Alíquota empresa', 'Estimativa pela alíquota configurada.')
    pushCost('packaging', 'Embalagem', pack, 'Unidades × Custo embalagem', 'Configurado no perfil da empresa.')
    if (cogs !== null) {
      pushCost('cogs', 'CMV', cogs, 'SUM(unidades × Custo SKU)', 'Custo unitário cadastrado.')
    }
    pushCost('ads_spend', 'Product Ads', adsSpend, 'SUM(gasto Ads)', 'Investimento direto dos anúncios do SKU.')

    const finalEnd = run
    rows.push({
      key: 'result',
      label: cogs !== null ? 'Contribuição pós-Ads' : 'Saldo antes de CMV',
      kind: 'subtotal',
      start: '0.00',
      end: str2(finalEnd),
      amount: str2(finalEnd),
      share_of_net_revenue_percent: netRev > 0 ? str2((finalEnd / netRev) * 100) : null,
      formula: cogs !== null ? 'Receita − Custos − Ads' : 'Receita − Tarifas − Frete − Imposto − Ads (sem CMV)',
      note: cogs !== null ? 'Resultado gerencial do SKU.' : 'Falta CMV para fechar contribuição líquida.',
    })

    const highlights: Array<Record<string, unknown>> = []
    if (cogs === null) {
      highlights.push({
        code: 'missing_cogs',
        severity: 'attention',
        title: 'CMV não cadastrado para este SKU',
        observation: 'As vendas têm receita e custos de canal, mas sem custo de compra do produto.',
        decision_support: 'Cadastre o custo unitário em Financeiro › Custos e impacto.',
      })
    }
    if (metrics.signal === 'post_ads_deficit') {
      highlights.push({
        code: 'post_ads_deficit',
        severity: 'critical',
        title: 'Ads acima da margem pré-mídia',
        observation: `Investimento de ${fmtBrMoney(adsSpend)} supera a capacidade do SKU.`,
        decision_support: 'Reduza o teto de ACOS/lance nos anúncios deste SKU e meça em Ações de Growth.',
      })
    }
    if (metrics.scenario === 'stock_risk' && metrics.stock_days !== null) {
      highlights.push({
        code: 'stock_risk',
        severity: 'critical',
        title:
          metrics.stock === 0
            ? 'Estoque zerado (0 un. · ruptura imediata)'
            : `Estoque crítico (${metrics.stock} un. · ~${Number(metrics.stock_days).toFixed(1).replace('.', ',')} dias)`,
        observation: 'No ritmo atual de vendas, este SKU pode romper em menos de 15 dias.',
        decision_support: 'Segure aceleração de mídia e planeje reposição imediatamente.',
      })
    }
    if (metrics.promo_eligible) {
      highlights.push({
        code: 'promo_ready',
        severity: 'info',
        title: 'SKU presente em Recomendações de Promoções',
        observation: 'O Mercado Livre indicou este item para campanha promocional.',
        decision_support: 'Abra o Simulador de Promoções e valide a margem com CMV antes de ativar.',
      })
    }
    if (metrics.scenario === 'fix_conversion' && metrics.visits !== null && metrics.conversion_percent !== null) {
      highlights.push({
        code: 'fix_conversion',
        severity: 'attention',
        title: `Conversão abaixo do potencial (${Number(metrics.conversion_percent).toFixed(1).replace('.', ',')}% em ${metrics.visits} visitas)`,
        observation: 'Há tráfego relevante chegando ao anúncio com baixa taxa de fechamento.',
        decision_support: 'Otimize capa, preço e título antes de aumentar investimento em Ads.',
      })
    }

    return {
      context: {
        workspace_ids: ['ws_principal'],
        profile_ids: ['loja_oficial'],
        currency_code: 'BRL',
        currency_codes: ['BRL'],
        period: { from: agg.effFrom, to: agg.effTo, status: agg.effFrom ? 'declared' : 'not_declared', label: agg.effFrom && agg.effTo ? `${fmtBrDate(agg.effFrom)} a ${fmtBrDate(agg.effTo)}` : 'Sem período' },
        data_as_of: this.getDataRange().vendas?.to ?? this.getDataRange().all?.to ?? null,
        calculated_at: nowIso(),
        source: 'imported_reports',
        persistence: this.getPersistence(),
        data_origin: this.salesLines.length > 0 ? 'ml_sales' : this.topSalesRows.length > 0 ? 'ml_top_sales' : 'ml_listing_performance',
        data_origins: metrics.data_origins,
        coverage_status: cogs !== null ? 'complete_actual' : 'partial_actual',
        metric_catalog_version: '1.0',
        grain: 'sku',
        formula_note: 'Composição do SKU baseada nos relatórios importados.',
      },
      sku: metrics.sku,
      identity: {
        sku: metrics.sku,
        internal_sku: metrics.internal_sku,
        ean: metrics.ean,
        ncm: metrics.ncm,
        brand: metrics.brand,
        erp_retail_price: metrics.erp_retail_price,
        erp_stock: metrics.erp_stock,
        meli_full_stock: metrics.meli_full_stock,
        match_status: metrics.match_status,
        match_label: metrics.match_label,
        is_linked: metrics.is_linked,
        catalog_origin: metrics.catalog_origin,
        display_name: metrics.display_name,
        titles: metrics.titles,
        ad_titles: metrics.ad_titles,
        campaigns: metrics.campaigns,
        ad_ids: metrics.ad_ids,
        record_count: metrics.record_count,
        ad_count: metrics.ad_count,
        last_updated_at: metrics.last_updated_at,
        stock: metrics.stock,
        stock_days: metrics.stock_days,
        visits: metrics.visits,
        conversion_percent: metrics.conversion_percent,
        conversion_delta_pp: metrics.conversion_delta_pp,
        promo_eligible: metrics.promo_eligible,
        promo_seller_amount: metrics.promo_seller_amount,
        unit_cogs: metrics.unit_cogs,
        scenario: metrics.scenario,
        scenario_label: metrics.scenario_label,
        recommended_next_step: metrics.recommended_next_step,
      },
      modality_summary: [...bucket.modalityMap.values()].map((m) => ({
        listing_tier: m.listing_tier,
        logistic_type: m.logistic_type,
        revenue: str2(m.revenue),
        units: Math.round(m.units),
        fees: str2(m.fees),
        shipping: str2(m.shipping),
        orders: m.orders,
      })),
      mlb_matrix: [...bucket.mlbMap.values()]
        .sort((a, b) => b.revenue - a.revenue || b.ads_spend - a.ads_spend)
        .map((m) => ({
          ...m,
          revenue: str2(m.revenue),
          fees: str2(m.fees),
          shipping: str2(m.shipping),
          ads_spend: str2(m.ads_spend),
          ads_rev: str2(m.ads_rev),
          conversion_percent: m.visits && m.visits > 0 && m.sales_count !== null ? str2((m.sales_count / m.visits) * 100) : null,
        })),
      provenance: {
        sources: metrics.data_origins,
        gaps: metrics.gaps,
        match_status: metrics.match_status,
        match_label: metrics.match_label,
        modality_coverage: agg.modalityCoverage,
        data_as_of: this.getDataRange().vendas?.to ?? this.getDataRange().all?.to ?? null,
      },
      metrics,
      conversion_history: conversionHistory,
      listings: bucket.listingDetails.map((l) => ({
        ...l,
        gross: l.gross !== null ? str2(l.gross) : null,
        conversion_sales_pct: l.conversion_sales_pct !== null ? str2(l.conversion_sales_pct) : null,
        conversion_buyers_pct: l.conversion_buyers_pct !== null ? str2(l.conversion_buyers_pct) : null,
      })),
      top_sales_snapshot: bucket.topSales
        ? {
            ...bucket.topSales,
            gross: str2(bucket.topSales.gross),
            stock_days: metrics.stock_days,
          }
        : null,
      cost_bridge: {
        rows,
        reconciles: cogs !== null,
        difference: cogs !== null ? '0.00' : null,
        rounding_note: cogs !== null ? 'Reconciliado sem diferenças.' : 'CMV não cadastrado — ponte exibida até antes de CMV.',
        definition: 'Ponte de custos do SKU no período selecionado.',
      },
      // Do NOT copy SKU-level contribution onto individual ad_id rows (AGENTS.md Rule 7.2).
      ads: bucket.adsList.map((a, idx) => ({
        analysis_id: `ad-${a.ad_id}-${idx}`,
        ad_id: a.ad_id,
        ad_title: a.ad_title,
        campaign_id: null,
        campaign_name: a.campaign,
        listing_type: 'default',
        sale_price: null,
        units: Math.round(a.units),
        net_units: Math.round(a.units),
        net_revenue: null,
        ads_revenue: str2(a.adsRev),
        ads_spend: str2(a.adsSpend),
        impressions: Math.round(a.impressions),
        clicks: Math.round(a.clicks),
        ctr_percent: a.impressions > 0 ? str2((a.clicks / a.impressions) * 100) : null,
        cpc: a.clicks > 0 ? str2(a.adsSpend / a.clicks) : null,
        ad_conversion_percent: a.clicks > 0 ? str2((a.orders / a.clicks) * 100) : null,
        contribution_before_ads: null,
        contribution_after_ads: null,
        acos_percent: a.adsRev > 0 ? str2((a.adsSpend / a.adsRev) * 100) : null,
        ...((be) => ({
          break_even_acos_percent: be !== undefined ? str2(be) : null,
          acos_above_break_even: be !== undefined && a.adsRev > 0 ? (a.adsSpend / a.adsRev) * 100 > be : null,
        }))(margins.listings.get(costDigits(a.ad_id))?.breakEven),
        tacos_percent: null,
        roas: a.adsSpend > 0 ? str2(a.adsRev / a.adsSpend) : null,
        ads_revenue_share_percent: null,
        lost_impression_share_budget: null,
        lost_impression_share_rank: null,
        health_cluster: metrics.signal,
        recommended_action: metrics.actions[0] ?? 'Acompanhar desempenho',
        data_origin: 'ml_ads',
        updated_at: nowIso(),
      })),
      decision: {
        signal: metrics.signal,
        break_even_spend: metrics.break_even_spend,
        spend_above_break_even: metrics.spend_above_break_even,
        pre_ads_deficit: metrics.pre_ads_deficit,
        post_ads_gap_to_zero: metrics.post_ads_gap_to_zero,
        ads_revenue_share_percent: metrics.ads_revenue_share_percent,
        highlights,
      },
      formulas: [
        { metric: 'tacos_percent', label: 'TACOS do SKU', formula: 'Gasto Ads ÷ Receita líquida do SKU', source_fields: 'spend, line_amount' },
        { metric: 'conversion_sales_percent', label: 'Conversão ponderada', formula: 'SUM(vendas) ÷ SUM(visitas únicas)', source_fields: 'sales_count, visits_unique' },
        { metric: 'contribution_after_ads', label: 'Contribuição pós-Ads', formula: 'Receita líquida − Custos variáveis − Ads', source_fields: 'line_amount, sale_fee, shipping_cost, cogs, spend' },
      ],
      quality: agg.quality,
      records: bucket.records,
    }
  }

  // --- Growth Measurement, Opportunity Radar & Budget Overview ---

  captureEntityMetricSnapshot(params: {
    targetType: 'sku' | 'campanha' | 'conta'
    targetId?: string | null
    metricKey: string
    periodFrom?: string | null
    periodTo?: string | null
    planningStore: PlanningStore
    companyProfile?: Record<string, unknown>
  }): MetricSnapshot | null {
    const { targetType, targetId, metricKey, periodFrom, periodTo, planningStore, companyProfile = {} } = params
    const range = this.getDataRange()
    const effFrom = periodFrom && /^\d{4}-\d{2}-\d{2}$/.test(periodFrom) ? periodFrom : range.vendas?.from ?? range.ads[0]?.from ?? null
    const effTo = periodTo && /^\d{4}-\d{2}-\d{2}$/.test(periodTo) ? periodTo : range.vendas?.to ?? range.ads[range.ads.length - 1]?.to ?? null
    const capturedAt = nowIso()

    if (targetType === 'sku' && targetId) {
      const agg = this.computeSkuAggregates({
        periodFrom: effFrom,
        periodTo: effTo,
        companyProfile,
        planningStore,
      })
      const item = agg.items.find((i) => i.sku.toUpperCase() === targetId.trim().toUpperCase())
      if (!item) return null
      const baseMeta = { period_from: agg.effFrom, period_to: agg.effTo, source: 'ml_reports', captured_at: capturedAt }
      const convCount = item.visits !== null && item.conversion_percent !== null
        ? Math.round((Number(item.conversion_percent) / 100) * item.visits)
        : null
      switch (metricKey) {
        case 'net_revenue':
          return { ...baseMeta, value: Number(item.net_revenue ?? 0), sample_size: item.units_sold || item.record_count }
        case 'conversion_rate':
          return item.conversion_percent !== null && item.visits !== null
            ? { ...baseMeta, value: Number(item.conversion_percent), sample_size: item.visits, conversions: convCount }
            : null
        case 'acos':
          return item.acos_percent !== null
            ? { ...baseMeta, value: Number(item.acos_percent), sample_size: item.ad_count }
            : null
        case 'roas':
          return item.roas !== null
            ? { ...baseMeta, value: Number(item.roas), sample_size: item.ad_count }
            : null
        case 'margin_percent':
          return item.contribution_margin_percent !== null
            ? { ...baseMeta, value: Number(item.contribution_margin_percent), sample_size: item.units_sold || item.record_count }
            : null
        case 'units_sold':
          return { ...baseMeta, value: item.units_sold, sample_size: item.record_count }
        case 'stock_days':
          return item.stock_days !== null
            ? { ...baseMeta, value: Number(item.stock_days), sample_size: item.units_sold }
            : null
        default:
          return { ...baseMeta, value: Number(item.net_revenue ?? 0), sample_size: item.units_sold || item.record_count }
      }
    }

    if (targetType === 'campanha' && targetId) {
      const needle = normalizeText(targetId)
      const facts = this.accountAds(effFrom, effTo).facts.filter((r) => normalizeText(r.campaign) === needle)
      if (facts.length === 0) return null
      const spend = facts.reduce((s, r) => s + r.spend, 0)
      const rev = facts.reduce((s, r) => s + r.revenue, 0)
      const clicks = facts.reduce((s, r) => s + r.clicks, 0)
      const impr = facts.reduce((s, r) => s + r.impressions, 0)
      const orders = facts.reduce((s, r) => s + r.orders, 0)
      const baseMeta = { period_from: effFrom, period_to: effTo, source: 'ml_ads', captured_at: capturedAt }
      switch (metricKey) {
        case 'acos':
          return rev > 0 ? { ...baseMeta, value: round2((spend / rev) * 100), sample_size: orders || clicks } : null
        case 'roas':
          return spend > 0 ? { ...baseMeta, value: round2(rev / spend), sample_size: orders || clicks } : null
        case 'conversion_rate':
          return clicks > 0 ? { ...baseMeta, value: round2((orders / clicks) * 100), sample_size: clicks, conversions: orders } : null
        case 'ctr':
          return impr > 0 ? { ...baseMeta, value: round2((clicks / impr) * 100), sample_size: impr, conversions: clicks } : null
        case 'net_revenue':
        case 'attributed_revenue':
          return { ...baseMeta, value: round2(rev), sample_size: orders }
        default:
          return spend > 0 ? { ...baseMeta, value: round2(spend), sample_size: facts.length } : null
      }
    }

    // Account-level snapshot
    const lines = this.salesLines.filter(
      (l) => (!effFrom || l.order_date >= effFrom) && (!effTo || l.order_date <= effTo),
    )
    const active = lines.filter((l) => !isCancelledOrReturned(l.status_norm))
    const cancelled = lines.filter((l) => isCancelledOrReturned(l.status_norm))
    const netRev = active.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    const units = active.reduce((s, l) => s + (l.units ?? 1), 0)
    const account = this.accountAds(effFrom, effTo)
    const { facts, spend, revenue: adsRev, clicks, orders } = account
    const baseMeta = { period_from: effFrom, period_to: effTo, source: 'ml_reports', captured_at: capturedAt }

    switch (metricKey) {
      case 'net_revenue':
        return lines.length > 0 ? { ...baseMeta, value: round2(netRev), sample_size: active.length } : null
      case 'units_sold':
        return lines.length > 0 ? { ...baseMeta, value: Math.round(units), sample_size: active.length } : null
      case 'cancel_rate':
        return lines.length > 0 ? { ...baseMeta, value: round2((cancelled.length / lines.length) * 100), sample_size: lines.length, conversions: cancelled.length } : null
      case 'acos':
        return adsRev > 0 ? { ...baseMeta, value: round2((spend / adsRev) * 100), sample_size: orders || facts.length } : null
      case 'roas':
        return spend > 0 ? { ...baseMeta, value: round2(adsRev / spend), sample_size: orders || facts.length } : null
      case 'tacos':
        return netRev > 0 && facts.length > 0 ? { ...baseMeta, value: round2(this.tacosPct(account, active) ?? 0), sample_size: active.length } : null
      case 'conversion_rate':
        return clicks > 0 ? { ...baseMeta, value: round2((orders / clicks) * 100), sample_size: clicks, conversions: orders } : null
      default:
        return lines.length > 0 ? { ...baseMeta, value: round2(netRev), sample_size: active.length } : null
    }
  }

  getGrowthOpportunities(params: {
    planningStore: PlanningStore
    companyProfile?: Record<string, unknown>
    periodFrom?: string | null
    periodTo?: string | null
  }): Record<string, unknown> {
    const agg = this.computeSkuAggregates({
      periodFrom: params.periodFrom,
      periodTo: params.periodTo,
      companyProfile: params.companyProfile ?? {},
      planningStore: params.planningStore,
    })

    type Opp = {
      opportunity_id: string
      scenario: string
      scenario_label: string
      priority: 'alta' | 'media' | 'baixa'
      lever: 'ads' | 'preco' | 'promocao' | 'estoque' | 'cadastro' | 'cmv' | 'orcamento'
      target_type: 'sku' | 'campanha' | 'conta'
      target_id: string
      target_label: string
      what: string
      why: string
      when: string
      how: string
      estimated_impact: string | null
      impact_value: number
      data_origins: string[]
      action_draft: Record<string, unknown>
    }

    const opps: Opp[] = []
    for (const item of agg.items) {
      const netRev = Number(item.net_revenue ?? 0)
      const adsSpend = Number(item.ads_spend ?? 0)
      const contribAfter = item.contribution_after_ads !== null ? Number(item.contribution_after_ads) : null
      const marginPct = item.contribution_margin_percent !== null ? Number(item.contribution_margin_percent) : null
      const preDef = item.pre_ads_deficit !== null ? Number(item.pre_ads_deficit) : 0
      const spendAboveBe = item.spend_above_break_even !== null ? Number(item.spend_above_break_even) : 0

      if (item.signal === 'pre_ads_deficit' && preDef > 0) {
        opps.push({
          opportunity_id: `opp-pre-${item.sku}`,
          scenario: 'fix_margin',
          scenario_label: 'Corrigir margem',
          priority: 'alta',
          lever: 'preco',
          target_type: 'sku',
          target_id: item.sku,
          target_label: item.display_name,
          what: `SKU vende com prejuízo antes mesmo de pagar Ads (${fmtBrMoney(preDef)} negativo).`,
          why: 'Escalar tráfego ou promoção aqui amplia a perda a cada unidade vendida.',
          when: 'Imediato — antes de qualquer investimento em mídia ou cupom.',
          how: 'Reajuste o preço, negocie CMV ou revise frete/embalagem para tornar a margem pré-Ads positiva.',
          estimated_impact: `Recuperar até ${fmtBrMoney(preDef)} no período`,
          impact_value: preDef,
          data_origins: item.data_origins,
          action_draft: {
            title: `Ajustar preço/margem de ${item.sku}`,
            hypothesis: `Corrigindo preço ou custo de ${item.sku}, a margem de contribuição volta para território positivo sem depender de corte drástico de volume.`,
            lever: 'preco',
            priority: 'alta',
            target_type: 'sku',
            target_id: item.sku,
            target_label: item.display_name,
            metric_key: 'margin_percent',
            metric_label: 'Margem de contribuição (%)',
            metric_unit: 'percent',
            direction: 'higher',
          },
        })
      } else if (item.signal === 'post_ads_deficit' && spendAboveBe > 0) {
        opps.push({
          opportunity_id: `opp-ads-${item.sku}`,
          scenario: 'cut_ads',
          scenario_label: 'Conter Ads',
          priority: 'alta',
          lever: 'ads',
          target_type: 'sku',
          target_id: item.sku,
          target_label: item.display_name,
          what: `Product Ads gastou ${fmtBrMoney(spendAboveBe)} acima da margem disponível deste SKU.`,
          why: 'O produto dá margem no orgânico, mas a mídia paga está consumindo todo o resultado.',
          when: 'Esta semana — pausar ou reduzir lance/ACOS alvo imediatamente.',
          how: 'Baixe o teto de ACOS para abaixo da margem pré-Ads e redirecione a verba economizada para SKUs lucrativos.',
          estimated_impact: `Proteger até ${fmtBrMoney(spendAboveBe)} em margem`,
          impact_value: spendAboveBe,
          data_origins: item.data_origins,
          action_draft: {
            title: `Conter ACOS/gasto de Ads em ${item.sku}`,
            hypothesis: `Reduzir o gasto de mídia de ${item.sku} para dentro do ponto de equilíbrio preserva a margem pós-Ads.`,
            lever: 'ads',
            priority: 'alta',
            target_type: 'sku',
            target_id: item.sku,
            target_label: item.display_name,
            metric_key: 'acos',
            metric_label: 'ACOS (%)',
            metric_unit: 'percent',
            direction: 'lower',
          },
        })
      }

      if (item.scenario === 'stock_risk' && item.stock !== null && item.stock_days !== null) {
        opps.push({
          opportunity_id: `opp-stk-${item.sku}`,
          scenario: 'stock_risk',
          scenario_label: 'Risco de estoque',
          priority: 'alta',
          lever: 'estoque',
          target_type: 'sku',
          target_id: item.sku,
          target_label: item.display_name,
          what:
            item.stock === 0
              ? 'Estoque zerado (0 un.) — ruptura imediata no anúncio.'
              : `Estoque em ${item.stock} un. (~${Number(item.stock_days).toFixed(1).replace('.', ',')} dias no ritmo atual de vendas).`,
          why: 'Ruptura derruba relevância orgânica e desperdiça investimento de Ads já feito.',
          when: 'Urgente — acionar reposição e segurar aceleração de mídia agora.',
          how: 'Confirme pedido ao fornecedor e evite promoções agressivas até recompor cobertura acima de 30 dias.',
          estimated_impact: `Proteger receita de ${fmtBrMoney(netRev)}`,
          impact_value: netRev * 0.5,
          data_origins: item.data_origins,
          action_draft: {
            title: `Repor estoque e segurar mídia de ${item.sku}`,
            hypothesis: `Evitando ruptura de ${item.sku}, mantemos o posicionamento orgânico e evitamos perda de faturamento.`,
            lever: 'estoque',
            priority: 'alta',
            target_type: 'sku',
            target_id: item.sku,
            target_label: item.display_name,
            metric_key: 'stock_days',
            metric_label: 'Cobertura de estoque (dias)',
            metric_unit: 'days',
            direction: 'higher',
          },
        })
      }

      if (item.scenario === 'fix_conversion' && item.visits !== null && item.conversion_percent !== null) {
        opps.push({
          opportunity_id: `opp-conv-${item.sku}`,
          scenario: 'fix_conversion',
          scenario_label: 'Baixa conversão',
          priority: 'media',
          lever: 'cadastro',
          target_type: 'sku',
          target_id: item.sku,
          target_label: item.display_name,
          what: `${item.visits} visitas com conversão de ${Number(item.conversion_percent).toFixed(1).replace('.', ',')}% (abaixo de 1,5%).`,
          why: 'O anúncio já atrai tráfego qualificado; melhorar a conversão gera vendas sem gastar mais em Ads.',
          when: 'Nos próximos 7 dias — priorize antes de aumentar verba de mídia.',
          how: 'Teste nova foto de capa, título com palavras-chave de busca, ficha técnica completa ou ajuste competitivo de preço.',
          estimated_impact: 'Ganho direto de pedidos sobre o mesmo tráfego',
          impact_value: Math.max(200, netRev * 0.25),
          data_origins: item.data_origins,
          action_draft: {
            title: `Otimizar anúncio e conversão de ${item.sku}`,
            hypothesis: `Melhorando foto de capa, título e ficha técnica de ${item.sku}, a conversão sobe mantendo o mesmo volume de visitas.`,
            lever: 'cadastro',
            priority: 'media',
            target_type: 'sku',
            target_id: item.sku,
            target_label: item.display_name,
            metric_key: 'conversion_rate',
            metric_label: 'Taxa de conversão (%)',
            metric_unit: 'percent',
            direction: 'higher',
          },
        })
      }

      if (item.scenario === 'scale' && contribAfter !== null && contribAfter > 0) {
        opps.push({
          opportunity_id: `opp-scale-${item.sku}`,
          scenario: 'scale',
          scenario_label: 'Escalar',
          priority: 'media',
          lever: 'orcamento',
          target_type: 'sku',
          target_id: item.sku,
          target_label: item.display_name,
          what: `SKU lucrativo (${marginPct !== null ? `${marginPct.toFixed(1).replace('.', ',')}%` : 'margem positiva'} pós-Ads) com faturamento de ${fmtBrMoney(netRev)}.`,
          why: 'Há folga financeira e estoque saudável para capturar mais volume com retorno positivo.',
          when: 'Quando houver saldo livre no orçamento mensal de Ads.',
          how: 'Reserve um incremento controlado de verba, aumente o limite diário por 14 dias e meça receita líquida e ACOS.',
          estimated_impact: `Potencial de crescer receita mantendo margem de ${marginPct !== null ? `${marginPct.toFixed(1).replace('.', ',')}%` : 'segurança'}`,
          impact_value: contribAfter * 0.6,
          data_origins: item.data_origins,
          action_draft: {
            title: `Escalar investimento em ${item.sku}`,
            hypothesis: `Aumentando o investimento gradual em ${item.sku}, a receita líquida cresce mantendo contribuição positiva.`,
            lever: 'orcamento',
            priority: 'media',
            target_type: 'sku',
            target_id: item.sku,
            target_label: item.display_name,
            metric_key: 'net_revenue',
            metric_label: 'Receita líquida (R$)',
            metric_unit: 'currency',
            direction: 'higher',
            budget_reserved: Math.max(150, Math.round(Math.max(adsSpend, 300) * 0.25)),
          },
        })
      }

      if (item.promo_eligible && item.signal !== 'pre_ads_deficit') {
        opps.push({
          opportunity_id: `opp-promo-${item.sku}`,
          scenario: 'promo_ready',
          scenario_label: 'Promoção sugerida',
          priority: 'baixa',
          lever: 'promocao',
          target_type: 'sku',
          target_id: item.sku,
          target_label: item.display_name,
          what: 'Elegível na planilha de Recomendações de Promoções do Mercado Livre.',
          why: 'Participar com margem segura acelera giro de estoque e relevância no ranking.',
          when: 'Após simular o desconto real no Simulador de Promoções com CMV cadastrado.',
          how: 'Valide a margem unitária após desconto e ative por janela curta (7 a 14 dias) medindo unidades vendidas.',
          estimated_impact: item.promo_seller_amount ? `Subsídio/valor vendedor: ${fmtBrMoney(Number(item.promo_seller_amount))}` : 'Aceleração de giro e conversão',
          impact_value: Math.max(100, netRev * 0.15),
          data_origins: item.data_origins,
          action_draft: {
            title: `Testar promoção recomendada em ${item.sku}`,
            hypothesis: `Entrando na promoção sugerida para ${item.sku}, as unidades vendidas crescem compensando o desconto unitário.`,
            lever: 'promocao',
            priority: 'baixa',
            target_type: 'sku',
            target_id: item.sku,
            target_label: item.display_name,
            metric_key: 'units_sold',
            metric_label: 'Unidades vendidas',
            metric_unit: 'count',
            direction: 'higher',
          },
        })
      }
    }

    const missingCogsCount = agg.items.filter((i) => i.total_cogs === null && Number(i.net_revenue ?? 0) > 0).length
    if (missingCogsCount > 0) {
      const missingRev = agg.items
        .filter((i) => i.total_cogs === null && Number(i.net_revenue ?? 0) > 0)
        .reduce((s, i) => s + Number(i.net_revenue ?? 0), 0)
      opps.unshift({
        opportunity_id: 'opp-data-cmv',
        scenario: 'missing_cogs',
        scenario_label: 'Completar CMV',
        priority: 'alta',
        lever: 'cmv',
        target_type: 'conta',
        target_id: 'CONTA',
        target_label: `${missingCogsCount} SKU${missingCogsCount === 1 ? '' : 's'} sem CMV`,
        what: `${missingCogsCount} SKU(s) com venda ainda não têm custo unitário cadastrado (${fmtBrMoney(missingRev)} em receita sem margem fechada).`,
        why: 'Sem CMV você não sabe quais produtos sustentam Ads, promoções ou aumento de verba.',
        when: 'Agora — base indispensável para decisões financeiras confiáveis.',
        how: 'Importe sua tabela de custos ou cadastre o CMV unitário em Financeiro › Custos e impacto.',
        estimated_impact: `Liberar margem real de ${fmtBrMoney(missingRev)}`,
        impact_value: missingRev,
        data_origins: this.salesLines.length > 0 ? ['ml_sales'] : ['ml_top_sales'],
        action_draft: {
          title: 'Completar CMV dos SKUs com maior faturamento',
          hypothesis: 'Com o CMV preenchido, conseguimos separar SKUs lucrativos dos deficitários e realocar verba com segurança.',
          lever: 'cmv',
          priority: 'alta',
          target_type: 'conta',
          target_id: 'CONTA',
          target_label: 'Portfólio completo',
          metric_key: 'net_revenue',
          metric_label: 'Receita líquida (R$)',
          metric_unit: 'currency',
          direction: 'higher',
        },
      })
    }

    const prioRank = { alta: 3, media: 2, baixa: 1 }
    opps.sort((a, b) => prioRank[b.priority] - prioRank[a.priority] || b.impact_value - a.impact_value)

    const byScenario: Record<string, number> = {}
    for (const o of opps) byScenario[o.scenario] = (byScenario[o.scenario] ?? 0) + 1

    return {
      period: {
        from: agg.effFrom,
        to: agg.effTo,
        label: agg.effFrom && agg.effTo ? `${fmtBrDate(agg.effFrom)} a ${fmtBrDate(agg.effTo)}` : 'Todos os dados importados',
      },
      total: opps.length,
      by_scenario: byScenario,
      items: opps.slice(0, 40),
      calculated_at: nowIso(),
    }
  }

  getGrowthBudgetOverview(params: { month?: string | null; planningStore: PlanningStore }): Record<string, unknown> {
    const budget = this.getAdsBudget(params.month)
    const reservedByActions = params.planningStore.getActiveGrowthBudgetReserved()
    const spentByActions = params.planningStore.getTotalGrowthBudgetSpent()
    const growthSummary = params.planningStore.getGrowthSummary()

    if (!budget) {
      return {
        available: false,
        month: params.month ?? nowIso().slice(0, 7),
        days_in_month: 30,
        days_covered: 0,
        monthly_budget: null,
        spend_actual: null,
        reserved_in_actions: reservedByActions,
        spent_in_actions: spentByActions,
        free_balance: null,
        daily_pace: null,
        projected_spend: null,
        projected_overage: null,
        pct_used: null,
        projection_pct: null,
        status: 'sem_dados',
        alerts: [
          {
            tone: 'info',
            title: 'Sem relatório de Ads importado',
            detail: 'Importe Product Ads (e resumo de campanhas) para acompanhar gasto real, saldo livre e projeção de fechamento.',
          },
        ],
        campaigns: [],
        growth_summary: growthSummary,
      }
    }

    const totals = (budget.totals ?? {}) as Record<string, unknown>
    const cov = (budget.ads_coverage ?? {}) as { days?: number; to?: string | null; complete?: boolean }
    const daysInMonth = Number(budget.days_in_month ?? 30)
    const daysCovered = Number(cov.days ?? 0)
    const monthlyBudget = totals.budget !== null && totals.budget !== undefined ? Number(totals.budget) : null
    const spendActual = Number(totals.compared_spend ?? totals.spend ?? 0)
    const projectedRaw = totals.compared_projection ?? totals.projection ?? null
    const projectedSpend = projectedRaw !== null ? Number(projectedRaw) : null
    const dailyPace = daysCovered > 0 ? round2(spendActual / daysCovered) : null
    const freeBalance = monthlyBudget !== null ? round2(monthlyBudget - spendActual - reservedByActions) : null
    const projectedOverage = monthlyBudget !== null && projectedSpend !== null ? round2(projectedSpend - monthlyBudget) : null
    const pctUsed = monthlyBudget !== null && monthlyBudget > 0 ? round2((spendActual / monthlyBudget) * 100) : null
    const projectionPct = monthlyBudget !== null && monthlyBudget > 0 && projectedSpend !== null ? round2((projectedSpend / monthlyBudget) * 100) : null

    let status: 'ok' | 'atencao' | 'estourado' | 'sem_orcamento' = 'sem_orcamento'
    const alerts: Array<{ tone: 'positive' | 'warning' | 'critical' | 'info'; title: string; detail: string }> = []

    if (monthlyBudget === null) {
      status = 'sem_orcamento'
      alerts.push({
        tone: 'info',
        title: 'Sem limite de gasto para o mês',
        detail: 'Defina o limite em Publicidade › Limite por campanha para ver saldo livre e alerta de estouro.',
      })
    } else if (spendActual > monthlyBudget) {
      status = 'estourado'
      alerts.push({
        tone: 'critical',
        title: 'Orçamento mensal ultrapassado',
        detail: `Gasto efetivo de ${fmtBrMoney(spendActual)} superou o limite de ${fmtBrMoney(monthlyBudget)}.`,
      })
    } else if (projectedSpend !== null && projectedSpend > monthlyBudget) {
      status = 'atencao'
      alerts.push({
        tone: 'warning',
        title: 'Ritmo acima do limite mensal',
        detail: `No passo atual (${fmtBrMoney(dailyPace ?? 0)}/dia), o mês fecha em ${fmtBrMoney(projectedSpend)} (${fmtBrMoney(projectedSpend - monthlyBudget)} acima).`,
      })
    } else if (freeBalance !== null && freeBalance < 0) {
      status = 'atencao'
      alerts.push({
        tone: 'warning',
        title: 'Verba reservada em ações excede saldo disponível',
        detail: `As ações ativas reservam ${fmtBrMoney(reservedByActions)}, mas restam ${fmtBrMoney(Math.max(0, monthlyBudget - spendActual))} após o gasto atual.`,
      })
    } else {
      status = 'ok'
      alerts.push({
        tone: 'positive',
        title: 'Orçamento sob controle',
        detail: `Há ${fmtBrMoney(freeBalance ?? 0)} livres após descontar gasto efetivo e reservas de ações ativas.`,
      })
    }

    const rows = Array.isArray(budget.rows) ? budget.rows : []
    return {
      available: true,
      month: budget.month,
      days_in_month: daysInMonth,
      days_covered: daysCovered,
      coverage_complete: Boolean(cov.complete),
      coverage_to: cov.to ?? null,
      monthly_budget: monthlyBudget,
      spend_actual: round2(spendActual),
      reserved_in_actions: reservedByActions,
      spent_in_actions: spentByActions,
      free_balance: freeBalance,
      daily_pace: dailyPace,
      projected_spend: projectedSpend,
      projected_overage: projectedOverage,
      pct_used: pctUsed,
      projection_pct: projectionPct,
      attributed_revenue: totals.attributed_revenue !== null ? Number(totals.attributed_revenue) : null,
      acos: totals.acos !== null ? Number(totals.acos) : null,
      tacos: totals.tacos !== null ? Number(totals.tacos) : null,
      status,
      alerts,
      campaigns: rows,
      growth_summary: growthSummary,
    }
  }

  // --- Order DRE & Account Health (orderDreSchema & accountHealthSchema) ---

  getOrderDre(params: {
    periodFrom?: string | null
    periodTo?: string | null
    companyProfile?: Record<string, unknown>
    planningStore: PlanningStore
  }): Record<string, unknown> {
    const companyProfile = params.companyProfile ?? {}
    const book = params.planningStore.costBook(companyProfile)
    const range = this.getDataRange()
    const lines = this.salesLines.filter(
      (l) => (!params.periodFrom || l.order_date >= params.periodFrom) && (!params.periodTo || l.order_date <= params.periodTo),
    )

    if (lines.length === 0) {
      return {
        status: 'unavailable',
        coverage_status: 'unavailable',
        currency_code: null,
        period: { from: params.periodFrom ?? null, to: params.periodTo ?? null },
        available_period: range.vendas ?? { from: null, to: null },
        metrics: {
          gross_revenue: null,
          net_revenue: null,
          discounts: null,
          sale_fee: null,
          shipping_cost: null,
          tax_amount: null,
          refund_amount: null,
          cogs: null,
          contribution_before_ads: null,
          contribution_after_ads: null,
          attributed_ads_spend: null,
          contribution_margin_before_ads: null,
          average_order_value: null,
        },
        orders: [],
        orders_total: 0,
        skus_total: 0,
        skus: [],
        unassigned: false,
        unassigned_net_revenue: null,
        mixed_currency: false,
        unavailable_components: ['sales_lines'],
        warnings: ['Importe o Relatório de Vendas BR para habilitar a DRE por pedido e SKU.'],
      }
    }

    const active = lines.filter((l) => !isCancelledOrReturned(l.status_norm))
    const grossAll = round2(lines.reduce((s, l) => s + (l.line_amount ?? 0), 0))
    const netAll = round2(active.reduce((s, l) => s + (l.line_amount ?? 0), 0))
    const feesAll = round2(active.reduce((s, l) => s + (l.sale_fee ?? 0), 0))
    const shipAll = round2(active.reduce((s, l) => s + (l.shipping_cost ?? 0), 0))
    const sumAll = summarize(active, book)
    const taxAll = sumAll.tax !== null ? round2(sumAll.tax) : null
    const otherAll = round2(sumAll.extras)
    const adjustAll = this.otherMlAdjustments(active)
    const refundAll = round2(
      lines.filter((l) => isCancelledOrReturned(l.status_norm)).reduce((s, l) => s + ((l.line_amount ?? 0) > 0 ? (l.line_amount ?? 0) : Math.abs(l.refund_amount ?? 0)), 0),
    )

    const missingCogs = active.length > 0 && sumAll.goods === null
    const cogsAll = sumAll.goods !== null ? round2(sumAll.goods) : null
    const contribBefore = cogsAll !== null && taxAll !== null ? round2(netAll - feesAll - shipAll + adjustAll - taxAll - cogsAll - otherAll) : null
    const account = this.accountAds(params.periodFrom, params.periodTo)
    const adsSpend = account.facts.length > 0 && this.adsCoverSales(account, active) ? round2(account.spend) : null
    const contribAfter = contribBefore !== null && adsSpend !== null ? round2(contribBefore - adsSpend) : null

    const buildGroups = (kind: 'order' | 'sku') => {
      const m = new Map<string, SalesLine[]>()
      for (const l of lines) {
        const k = kind === 'order' ? l.order_number : (l.sku?.trim() || l.listing_id || 'sem-sku')
        const arr = m.get(k) ?? []
        arr.push(l)
        m.set(k, arr)
      }
      return [...m.entries()]
        .map(([k, list]) => {
          const act = list.filter((x) => !isCancelledOrReturned(x.status_norm))
          const g = round2(list.reduce((s, x) => s + (x.line_amount ?? 0), 0))
          const n = round2(act.reduce((s, x) => s + (x.line_amount ?? 0), 0))
          const fee = round2(act.reduce((s, x) => s + (x.sale_fee ?? 0), 0))
          const sh = round2(act.reduce((s, x) => s + (x.shipping_cost ?? 0), 0))
          const sum: Summary = summarize(act, book)
          const tx = sum.tax !== null ? round2(sum.tax) : null
          const adj = this.otherMlAdjustments(act)
          const qty = act.reduce((s, x) => s + x.units, 0)
          const cancRev = round2(list.filter((x) => x.status_norm === 'cancelada').reduce((s, x) => s + (x.line_amount ?? 0), 0))
          const retRev = round2(list.filter((x) => x.status_norm === 'devolvida').reduce((s, x) => s + ((x.line_amount ?? 0) > 0 ? (x.line_amount ?? 0) : Math.abs(x.refund_amount ?? 0)), 0))
          const inc = act.length === 0 || sum.goods === null
          const cg = round2(sum.goods ?? 0)
          const cb = !inc && tx !== null ? round2(n - fee - sh + adj - tx - cg - sum.extras) : null
          return {
            key: k,
            entity_id: k,
            entity_type: kind,
            line_count: list.length,
            recognized_line_count: act.length,
            quantity: String(Math.round(qty)),
            gross_revenue: str2(g),
            net_revenue: str2(n),
            excluded_cancelled_revenue: str2(cancRev),
            excluded_returned_revenue: str2(retRev),
            sale_fee: str2(fee),
            shipping_cost: str2(sh),
            ml_adjustments: str2(adj),
            tax_amount: tx !== null ? str2(tx) : null,
            other_costs: sum.extras !== 0 ? str2(sum.extras) : null,
            cogs: !inc ? str2(cg) : null,
            contribution_before_ads: cb !== null ? str2(cb) : null,
            contribution_margin_before_ads: cb !== null && n > 0 ? str2((cb / n) * 100) : null,
            coverage_status: cb === null ? 'partial_actual' : sum.status === 'estimated' ? 'estimated' : 'complete_actual',
            incomplete: cb === null,
            unassigned: kind === 'sku' && k === 'sem-sku',
          }
        })
        .sort((a, b) => Number(b.net_revenue ?? 0) - Number(a.net_revenue ?? 0))
    }

    const orders = buildGroups('order')
    const skus = buildGroups('sku')
    const recognizedOrdersCount = new Set(active.map((l) => l.order_number)).size
    const dates = lines.map((l) => l.order_date).sort()

    return {
      status: contribBefore === null ? 'partial_actual' : sumAll.status === 'estimated' ? 'estimated' : 'complete_actual',
      coverage_status: contribBefore === null ? 'partial_actual' : sumAll.status === 'estimated' ? 'estimated' : 'complete_actual',
      currency_code: 'BRL',
      period: { from: params.periodFrom ?? dates[0] ?? null, to: params.periodTo ?? dates[dates.length - 1] ?? null },
      available_period: range.vendas ?? { from: dates[0] ?? null, to: dates[dates.length - 1] ?? null },
      metrics: {
        gross_revenue: str2(grossAll),
        net_revenue: str2(netAll),
        discounts: null,
        sale_fee: str2(feesAll),
        shipping_cost: str2(shipAll),
        ml_adjustments: str2(adjustAll),
        tax_amount: taxAll !== null ? str2(taxAll) : null,
        other_costs: otherAll !== 0 ? str2(otherAll) : null,
        refund_amount: str2(refundAll),
        cogs: cogsAll !== null ? str2(cogsAll) : null,
        contribution_before_ads: contribBefore !== null ? str2(contribBefore) : null,
        contribution_after_ads: contribAfter !== null ? str2(contribAfter) : null,
        attributed_ads_spend: adsSpend !== null ? str2(adsSpend) : null,
        contribution_margin_before_ads: contribBefore !== null && netAll > 0 ? str2((contribBefore / netAll) * 100) : null,
        average_order_value: recognizedOrdersCount > 0 ? str2(netAll / recognizedOrdersCount) : null,
      },
      orders: orders.slice(0, 100),
      orders_total: orders.length,
      skus_total: skus.length,
      skus: skus.slice(0, 100),
      unassigned: lines.some((l) => !l.sku),
      unassigned_net_revenue: str2(active.filter((l) => !l.sku).reduce((s, l) => s + (l.line_amount ?? 0), 0)),
      mixed_currency: false,
      unavailable_components: [...(missingCogs ? ['cogs'] : []), ...(taxAll === null ? ['effective_tax_rate_percent'] : [])],
      warnings: [],
    }
  }

  getAccountHealth(params: {
    periodFrom?: string | null
    periodTo?: string | null
    planningStore: PlanningStore
  }): Record<string, unknown> {
    const range = this.getDataRange()
    const lines = this.salesLines.filter(
      (l) => (!params.periodFrom || l.order_date >= params.periodFrom) && (!params.periodTo || l.order_date <= params.periodTo),
    )
    if (lines.length > 0) {
      const totalOrders = new Set(lines.map((l) => l.order_number)).size
      const cancelledOrders = new Set(lines.filter((l) => l.status_norm === 'cancelada').map((l) => l.order_number)).size
      const returnedOrders = new Set(lines.filter((l) => l.status_norm === 'devolvida').map((l) => l.order_number)).size
      const recognizedOrders = new Set(lines.filter((l) => !isCancelledOrReturned(l.status_norm)).map((l) => l.order_number)).size
      const cancRate = totalOrders > 0 ? (cancelledOrders / totalOrders) * 100 : 0
      const retRate = totalOrders > 0 ? (returnedOrders / totalOrders) * 100 : 0
      const score = Math.max(0, Math.min(100, 100 - cancRate * 4 - retRate * 3))
      const dates = lines.map((l) => l.order_date).sort()
      return {
        status: 'ok',
        score: str2(score),
        label: score >= 85 ? 'Saudável' : score >= 65 ? 'Atenção' : 'Crítico',
        total_orders: totalOrders,
        cancelled_orders: cancelledOrders,
        returned_orders: returnedOrders,
        recognized_orders: recognizedOrders,
        cancellation_rate_percent: str2(cancRate),
        return_rate_percent: str2(retRate),
        unavailable_components: [],
        period: { from: params.periodFrom ?? dates[0] ?? null, to: params.periodTo ?? dates[dates.length - 1] ?? null },
        available_period: range.vendas ?? { from: null, to: null },
        data_as_of: dates[dates.length - 1] ?? null,
      }
    }

    const latestYm =
      params.periodTo && /^\d{4}-\d{2}/.test(params.periodTo)
        ? params.periodTo.slice(0, 7)
        : this.getBreakdownMonths(params.planningStore)[0] ?? null
    if (latestYm) {
      const bd = this.computeMonthBreakdown(latestYm, params.planningStore.getMonthlyAdjustment(latestYm))
      if (bd.source !== 'unavailable' && bd.orders_all) {
        if (bd.cancelled_orders === null || bd.returned_orders === null) {
          return {
            status: 'partial_actual',
            score: null,
            label: 'Cancelamentos omitidos pelo ML',
            total_orders: bd.orders_all,
            cancelled_orders: null,
            returned_orders: null,
            recognized_orders: null,
            cancellation_rate_percent: null,
            return_rate_percent: null,
            unavailable_components: ['cancellations', 'returns'],
            period: monthBounds(latestYm),
            available_period: monthBounds(latestYm),
            data_as_of: monthBounds(latestYm).to,
          }
        }
        const cancRate = (bd.cancelled_orders / bd.orders_all) * 100
        const retRate = (bd.returned_orders / bd.orders_all) * 100
        const score = Math.max(0, Math.min(100, 100 - cancRate * 4 - retRate * 3))
        return {
          status: 'ok',
          score: str2(score),
          label: score >= 85 ? 'Saudável' : score >= 65 ? 'Atenção' : 'Crítico',
          total_orders: bd.orders_all,
          cancelled_orders: bd.cancelled_orders,
          returned_orders: bd.returned_orders,
          recognized_orders: bd.orders_valid,
          cancellation_rate_percent: str2(cancRate),
          return_rate_percent: str2(retRate),
          unavailable_components: [],
          period: monthBounds(latestYm),
          available_period: monthBounds(latestYm),
          data_as_of: monthBounds(latestYm).to,
        }
      }
    }

    return {
      status: 'unavailable',
      score: null,
      label: 'Sem dados',
      total_orders: null,
      cancelled_orders: null,
      returned_orders: null,
      recognized_orders: null,
      cancellation_rate_percent: null,
      return_rate_percent: null,
      unavailable_components: ['sales_lines'],
      period: { from: null, to: null },
      available_period: { from: null, to: null },
      data_as_of: null,
    }
  }

  // --- Rotina semanal / diária (routineSchema) ---

  getRoutine(params: {
    cadence?: string
    align?: string | null
    anchor?: string | null
    plan: unknown[]
  }): Record<string, unknown> {
    const cadence =
      params.cadence === 'day' || params.cadence === 'week' || params.cadence === '30' || params.cadence === '60' || params.cadence === '90'
        ? params.cadence
        : 'week'
    const align: 'weeks' | 'days' | null =
      cadence === 'day' || cadence === 'week' ? null : params.align === 'days' ? 'days' : 'weeks'
    const range = this.getDataRange()
    const today = new Date().toISOString().slice(0, 10)
    const defaultAnchor = range.vendas?.to ?? range.all?.to ?? today
    const anchor = params.anchor && /^\d{4}-\d{2}-\d{2}$/.test(params.anchor) ? params.anchor : defaultAnchor


    const lastMonday = (iso: string) => {
      const dt = new Date(`${iso}T12:00:00Z`)
      const dow = dt.getUTCDay()
      const offsetToSun = dow === 0 ? 0 : -dow
      const sun = shiftDate(iso, offsetToSun)
      return { from: shiftDate(sun, -6), to: sun, days: 7 }
    }

    let windowSpan: { from: string; to: string; days: number }
    let baselineSpans: Array<{ from: string; to: string; days: number }>

    if (cadence === 'day') {
      windowSpan = { from: anchor, to: anchor, days: 1 }
      baselineSpans = [-7, -14, -21, -28].map((d) => {
        const dt = shiftDate(anchor, d)
        return { from: dt, to: dt, days: 1 }
      })
    } else if (cadence === 'week') {
      const w = lastMonday(anchor)
      windowSpan = w
      const prevEnd = shiftDate(w.from, -1)
      baselineSpans = [{ from: shiftDate(prevEnd, -6), to: prevEnd, days: 7 }]
    } else {
      const len = Number(cadence)
      if (align === 'weeks') {
        const endW = lastMonday(anchor)
        const weeks = Math.max(1, Math.round(len / 7))
        const from = shiftDate(endW.to, -(weeks * 7 - 1))
        windowSpan = { from, to: endW.to, days: weeks * 7 }
        const prevEnd = shiftDate(from, -1)
        baselineSpans = [{ from: shiftDate(prevEnd, -(weeks * 7 - 1)), to: prevEnd, days: weeks * 7 }]
      } else {
        const from = shiftDate(anchor, -(len - 1))
        windowSpan = { from, to: anchor, days: len }
        const prevEnd = shiftDate(from, -1)
        baselineSpans = [{ from: shiftDate(prevEnd, -(len - 1)), to: prevEnd, days: len }]
      }
    }

    const coverDates = (dates: Set<string>, span: { from: string; to: string; days: number }) => {
      const missing: Array<{ from: string; to: string }> = []
      let covered = 0
      let curMissStart: string | null = null
      let prevMiss: string | null = null
      for (let i = 0; i < span.days; i++) {
        const d = shiftDate(span.from, i)
        if (dates.has(d)) {
          covered += 1
          if (curMissStart && prevMiss) missing.push({ from: curMissStart, to: prevMiss })
          curMissStart = null
          prevMiss = null
        } else {
          if (!curMissStart) curMissStart = d
          prevMiss = d
        }
      }
      if (curMissStart && prevMiss) missing.push({ from: curMissStart, to: prevMiss })
      const status: 'complete' | 'partial' | 'none' =
        covered === span.days ? 'complete' : covered > 0 ? 'partial' : 'none'
      return { status, days: span.days, days_covered: covered, missing }
    }

    const coverRangeList = (ranges: Array<{ from: string; to: string }>, span: { from: string; to: string; days: number }) => {
      const daySet = new Set<string>()
      for (let i = 0; i < span.days; i++) {
        const d = shiftDate(span.from, i)
        if (ranges.some((r) => d >= r.from && d <= r.to)) daySet.add(d)
      }
      return coverDates(daySet, span)
    }

    const trafficDayDates = new Set(this.trafficRows.filter((r) => r.grain === 'day').map((r) => r.period_date))
    const salesDates = new Set(this.salesLines.map((l) => l.order_date))
    const adsWeekRanges =
      this.campaignSummaryRows.length > 0
        ? this.campaignSummaryRows.map((r) => ({ from: r.week_from, to: r.week_to }))
        : this.campaignPlacementRows.map((r) => ({ from: r.week_from, to: r.week_to }))
    const adsListingRanges = this.adsRows.map((r) => ({ from: r.period_start, to: r.period_end }))
    const listingPerfRanges = this.listingPerfRows.map((r) => ({ from: r.period_start, to: r.period_end }))
    const trafficMonthRanges = this.trafficRows
      .filter((r) => r.grain === 'month')
      .map((r) => ({ from: r.period_date, to: monthBounds(r.period_date.slice(0, 7)).to }))

    const maxDate = (setOrRanges: Set<string> | Array<{ to: string }>): string | null => {
      if (setOrRanges instanceof Set) {
        const arr = [...setOrRanges].sort()
        return arr[arr.length - 1] ?? null
      }
      const arr = setOrRanges.map((r) => r.to).sort()
      return arr[arr.length - 1] ?? null
    }

    const combineBaseline = (fn: (s: { from: string; to: string; days: number }) => ReturnType<typeof coverDates>) => {
      const parts = baselineSpans.map(fn)
      const days = parts.reduce((s, p) => s + p.days, 0)
      const covered = parts.reduce((s, p) => s + p.days_covered, 0)
      const missing = parts.flatMap((p) => p.missing)
      const status: 'complete' | 'partial' | 'none' = covered === days ? 'complete' : covered > 0 ? 'partial' : 'none'
      return { status, days, days_covered: covered, missing }
    }

    const makeLane = (
      id: 'trafego' | 'vendas' | 'ads_semana' | 'ads_anuncio' | 'desempenho_anuncio' | 'precos' | 'conta_mes',
      label: string,
      description: string,
      grain: string,
      menu: string,
      lastDate: string | null,
      targetCov: ReturnType<typeof coverDates>,
      baseCov: ReturnType<typeof coverDates> | null,
      forceNa = false,
      note: string | null = null,
    ) => {
      const st = forceNa ? ('not_applicable' as const) : targetCov.status
      return {
        id,
        label,
        description,
        grain,
        status: st,
        target: forceNa ? { status: 'not_applicable' as const, days: 0, days_covered: 0, missing: [] } : targetCov,
        baseline: forceNa ? null : baseCov,
        last_date: lastDate,
        note,
        export: st === 'none' || st === 'partial' ? { menu, from: windowSpan.from, to: windowSpan.to } : null,
      }
    }

    const laneTrafego = makeLane(
      'trafego',
      'Desempenho dos produtos, por dia',
      'Visitas, vendas e vendas brutas da conta inteira por dia.',
      'dia',
      'Métricas › Desempenho dos produtos › Exportar › por dia',
      maxDate(trafficDayDates),
      coverDates(trafficDayDates, windowSpan),
      combineBaseline((s) => coverDates(trafficDayDates, s)),
    )
    const laneVendas = makeLane(
      'vendas',
      'Planilha de vendas',
      'Pedidos válidos, cancelamentos, tarifas e frete.',
      'dia',
      'Vendas › Exportar',
      maxDate(salesDates),
      coverDates(salesDates, windowSpan),
      combineBaseline((s) => coverDates(salesDates, s)),
    )
    const laneAdsSem = makeLane(
      'ads_semana',
      'Ads por semana',
      'Gasto, cliques e receita por semana (segunda a domingo).',
      'semana',
      'Mercado Ads › Relatórios › Campanhas, por espaço',
      maxDate(adsWeekRanges),
      coverRangeList(adsWeekRanges, windowSpan),
      combineBaseline((s) => coverRangeList(adsWeekRanges, s)),
      cadence === 'day',
    )
    const laneAdsAnuncio = makeLane(
      'ads_anuncio',
      'Ads por anúncio',
      'Gasto e receita atribuída por anúncio patrocinado.',
      'período',
      'Mercado Ads › Relatórios › Anúncios patrocinados',
      maxDate(adsListingRanges),
      coverRangeList(adsListingRanges, windowSpan),
      combineBaseline((s) => coverRangeList(adsListingRanges, s)),
      cadence === 'day',
    )
    const laneDesempenhoAnuncio = makeLane(
      'desempenho_anuncio',
      'Desempenho das publicações',
      'Visitas e conversão por anúncio.',
      'período',
      'Métricas › Desempenho das publicações',
      maxDate(listingPerfRanges),
      coverRangeList(listingPerfRanges, windowSpan),
      combineBaseline((s) => coverRangeList(listingPerfRanges, s)),
      cadence === 'day',
    )
    const lanePrecos = makeLane(
      'precos',
      'Planilha de preços',
      'Retrato do preço próprio e competitivo em outros canais.',
      'retrato',
      'Anúncios › Modificar em massa › Preços',
      null,
      // forceNa troca o estado por "não se aplica"; esta cobertura vazia nunca é exibida.
      { status: 'none', days: 0, days_covered: 0, missing: [] },
      null,
      true,
      'Importe a planilha de preços se quiser monitorar posicionamento fora do ML.',
    )
    const laneContaMes = makeLane(
      'conta_mes',
      'Desempenho dos produtos, por mês',
      'Consolidado mensal da conta.',
      'mês',
      'Métricas › Desempenho dos produtos › Exportar › por mês',
      maxDate(trafficMonthRanges),
      coverRangeList(trafficMonthRanges, windowSpan),
      combineBaseline((s) => coverRangeList(trafficMonthRanges, s)),
      cadence === 'day' || cadence === 'week',
    )

    const lanes = [laneTrafego, laneVendas, laneAdsSem, laneAdsAnuncio, laneDesempenhoAnuncio, lanePrecos, laneContaMes]

    // Readings from real data
    const calcTrafficReading = (span: { from: string; to: string }) => {
      const rows = this.trafficRows.filter((r) => r.grain === 'day' && r.period_date >= span.from && r.period_date <= span.to)
      if (rows.length === 0) return null
      const visits = rows.reduce((s, r) => s + (r.visits_unique ?? 0), 0)
      const sales = rows.reduce((s, r) => s + (r.sales_count ?? 0), 0)
      const gross = rows.reduce((s, r) => s + (r.gross ?? 0), 0)
      const conv = visits > 0 ? (sales / visits) * 100 : null
      return { visits, sales, gross, conv }
    }
    const calcSalesReading = (span: { from: string; to: string }) => {
      const rows = this.salesLines.filter((l) => l.order_date >= span.from && l.order_date <= span.to)
      if (rows.length === 0) return null
      const active = rows.filter((l) => !isCancelledOrReturned(l.status_norm))
      const net = active.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const orders = new Set(active.map((l) => l.order_number)).size
      return { net, orders }
    }
    const calcAdsReading = (span: { from: string; to: string }) => {
      const { facts, spend, revenue: rev } = this.accountAds(span.from, span.to)
      if (facts.length === 0) return null
      return {
        spend,
        rev,
        acos: rev > 0 ? (spend / rev) * 100 : null,
        roas: spend > 0 ? rev / spend : null,
      }
    }

    const tCur = calcTrafficReading(windowSpan)
    const tBase = baselineSpans.length === 1 ? calcTrafficReading(baselineSpans[0]) : null
    const sCur = calcSalesReading(windowSpan)
    const sBase = baselineSpans.length === 1 ? calcSalesReading(baselineSpans[0]) : null
    const aCur = calcAdsReading(windowSpan)
    const aBase = baselineSpans.length === 1 ? calcAdsReading(baselineSpans[0]) : null

    const mkReading = (
      id: string,
      lane: string,
      label: string,
      description: string,
      metricId: string | null,
      unit: 'money' | 'count' | 'percent' | 'multiple',
      better: 'up' | 'down' | null,
      cur: number | null,
      base: number | null,
      isPp: boolean,
      reasonIfMissing: string,
    ) => {
      const valStr = cur !== null ? (unit === 'count' ? String(Math.round(cur)) : str2(cur)) : null
      const baseStr = base !== null ? (unit === 'count' ? String(Math.round(base)) : str2(base)) : null
      let change: { kind: 'pct' | 'pp'; value: string } | null = null
      if (cur !== null && base !== null) {
        const diff = isPp ? ppChange(cur, base) : pctChange(cur, base)
        if (diff !== null) change = { kind: isPp ? 'pp' : 'pct', value: diff }
      }
      return {
        id,
        lane,
        label,
        description,
        metric_id: metricId,
        unit,
        better,
        value: valStr,
        baseline: baseStr,
        change,
        band: null,
        status: valStr !== null ? ('ok' as const) : ('unavailable' as const),
        reason: valStr === null ? reasonIfMissing : null,
      }
    }

    const readings = [
      mkReading('visits', 'trafego', 'Visitas únicas', 'Visitas da conta na janela.', 'visitas', 'count', 'up', tCur?.visits ?? null, tBase?.visits ?? null, false, 'Sem Desempenho dos produtos por dia nesta janela.'),
      mkReading('gross_ml_traffic', 'trafego', 'Vendas brutas (conta)', 'Vendas brutas no desempenho diário.', 'vendas_brutas', 'money', 'up', tCur?.gross ?? null, tBase?.gross ?? null, false, 'Sem Desempenho dos produtos por dia nesta janela.'),
      mkReading('conversion', 'trafego', 'Conversão (vendas ÷ visitas)', 'Razão entre vendas e visitas na janela.', 'conversao', 'percent', 'up', tCur?.conv ?? null, tBase?.conv ?? null, true, 'Sem Desempenho dos produtos por dia nesta janela.'),
      mkReading('net_sales', 'vendas', 'Receita líquida (Vendas BR)', 'Pedidos válidos excluindo cancelamentos e devoluções.', 'net_sales', 'money', 'up', sCur?.net ?? null, sBase?.net ?? null, false, 'Sem planilha de Vendas BR na janela.'),
      mkReading('orders_valid', 'vendas', 'Pedidos válidos', 'Pedidos únicos não cancelados.', 'order_count', 'count', 'up', sCur?.orders ?? null, sBase?.orders ?? null, false, 'Sem planilha de Vendas BR na janela.'),
      mkReading('ads_spend', 'ads_semana', 'Investimento em Ads', 'Gasto efetivo em campanhas no recorte.', 'gasto_ads', 'money', null, aCur?.spend ?? null, aBase?.spend ?? null, false, 'Sem relatório de Ads na janela.'),
      mkReading('ads_roas', 'ads_semana', 'ROAS', 'Receita atribuída dividida pelo gasto.', 'roas', 'multiple', 'up', aCur?.roas ?? null, aBase?.roas ?? null, false, 'Sem relatório de Ads na janela.'),
      mkReading('ads_acos', 'ads_semana', 'ACOS', 'Gasto dividido pela receita atribuída.', 'acos', 'percent', 'down', aCur?.acos ?? null, aBase?.acos ?? null, true, 'Sem relatório de Ads na janela.'),
    ]

    const checklist = lanes
      .filter((l) => l.export !== null)
      .map((l) => ({
        lane: l.id,
        label: l.label,
        status: l.status,
        menu: l.export!.menu,
        from: l.export!.from,
        to: l.export!.to,
      }))

    const labels: Record<string, string> = {
      day: 'Diário',
      week: 'Semanal',
      '30': '30 dias',
      '60': '60 dias',
      '90': '90 dias',
    }

    return {
      status: this.hasAnyLive() ? 'ok' : 'unavailable',
      cadence,
      cadence_label: labels[cadence],
      align,
      anchor,
      today,
      window: windowSpan,
      baseline: baselineSpans,
      window_note: cadence === 'week'
        ? 'Semana fechada de segunda a domingo comparada à semana anterior.'
        : `Janela de ${windowSpan.days} dia(s) ancorada em ${fmtBrDate(anchor)}.`,
      lanes,
      readings,
      prices: null,
      checklist,
      plan: params.plan,
      data_as_of: range.all?.to ?? null,
      calculated_at: nowIso(),
      currency: 'BRL',
      latest_complete_day: anchor,
      rules: [
        'Leitura baseada apenas nos lotes publicados na base.',
        'Razões (conversão, ACOS, ROAS) são calculadas sobre os somatórios da janela.',
        'Dados ausentes ficam marcados como indisponíveis, nunca como zero.',
      ],
    }
  }

  // --- Recomendações de Promoções (Top Vendas + Modelo Promoções) ---

  getPromoRecommendations(params: {
    search?: string
    page?: number
    pageSize?: number
    onlyMissingCogs?: boolean
    companyProfile?: Record<string, unknown>
    planningStore: PlanningStore
  }): Record<string, unknown> {
    const search = normalizeText(params.search ?? '')
    const page = Math.max(1, params.page ?? 1)
    const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 25))
    const companyProfile = params.companyProfile ?? {}
    const book = params.planningStore.costBook(companyProfile)
    const today = this.getDataRange().vendas?.to ?? nowIso().slice(0, 10)
    const taxRate = book.taxPct(today)
    const packaging = book.packaging(today)
    const minMargin =
      companyProfile.min_margin_guardrail_percent != null
        ? Number(companyProfile.min_margin_guardrail_percent)
        : null

    const salesByListing = new Map<string, { sku: string | null; title: string | null; units: number; rev: number; feeSum: number; shipSum: number; feeKnownRev: number }>()
    for (const l of this.salesLines) {
      if (isCancelledOrReturned(l.status_norm) || !l.listing_id) continue
      const e = salesByListing.get(l.listing_id) ?? { sku: l.sku, title: l.title, units: 0, rev: 0, feeSum: 0, shipSum: 0, feeKnownRev: 0 }
      e.sku = e.sku ?? l.sku
      e.title = e.title ?? l.title
      e.units += l.units
      e.rev += l.line_amount ?? 0
      if (l.sale_fee !== null && (l.line_amount ?? 0) > 0) {
        e.feeSum += l.sale_fee
        e.feeKnownRev += l.line_amount ?? 0
      }
      if (l.shipping_cost !== null) e.shipSum += l.shipping_cost
      salesByListing.set(l.listing_id, e)
    }
    const perfByListing = new Map<string, ListingPerfRow>()
    for (const r of this.listingPerfRows) {
      if (!perfByListing.has(r.listing_id)) perfByListing.set(r.listing_id, r)
    }
    const topBySku = new Map<string, TopSalesRow>()
    for (const t of this.topSalesRows) {
      const k = t.sku.trim().toUpperCase()
      if (k && !topBySku.has(k)) topBySku.set(k, t)
    }

    const enriched = this.promoRecRows.map((p) => {
      const sl = salesByListing.get(p.item_id)
      const lp = perfByListing.get(p.item_id)
      const sku = sl?.sku ?? lp?.sku ?? null
      const top = sku ? topBySku.get(sku.toUpperCase()) : undefined
      const title = sl?.title ?? lp?.title ?? top?.description ?? null
      const units = sl ? sl.units : lp?.units ?? top?.units ?? 0
      const gross = sl ? sl.rev : lp?.gross ?? top?.gross ?? 0
      const unitPrice = units > 0 && gross > 0 ? round2(gross / units) : null
      const cost = book.unitCost({ sku, listing_id: p.item_id, order_date: today, units, line_amount: gross > 0 ? gross : null })
      const cogs = cost?.value ?? null
      const feePct = sl && sl.feeKnownRev > 0 ? round2((sl.feeSum / sl.feeKnownRev) * 100) : null
      const shipUnit = sl && sl.units > 0 ? round2(sl.shipSum / sl.units) : null
      return {
        item_id: p.item_id,
        raw_item_id: p.raw_item_id,
        seller_amount: p.seller_amount !== null ? str2(p.seller_amount) : null,
        sku,
        title,
        stock: top?.stock ?? null,
        units_sold: Math.round(units),
        gross_revenue: gross > 0 ? str2(gross) : null,
        unit_price: unitPrice !== null ? str2(unitPrice) : null,
        cogs: cogs !== null ? str2(cogs) : null,
        cost_estimated: cost?.origin === 'padrao',
        platform_fee_percent: feePct !== null ? str2(feePct) : null,
        seller_shipping: shipUnit !== null ? str2(shipUnit) : null,
        packaging_cost: packaging !== null ? str2(packaging) : null,
        tax_rate_percent: taxRate !== null ? str2(taxRate) : null,
        min_company_margin_percent: minMargin !== null ? str2(minMargin) : null,
        captured_on: p.captured_on,
      }
    })

    const filtered = enriched.filter((row) => {
      if (params.onlyMissingCogs && row.cogs !== null) return false
      if (search) {
        const hay = `${row.item_id} ${row.sku ?? ''} ${row.title ?? ''}`
        if (!normalizeText(hay).includes(search)) return false
      }
      return true
    })

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const safePage = Math.min(page, totalPages)
    return {
      available: this.promoRecRows.length > 0,
      captured_on: this.promoRecRows[0]?.captured_on ?? null,
      total: enriched.length,
      filtered_total: filtered.length,
      page: safePage,
      page_size: pageSize,
      total_pages: totalPages,
      stats: {
        total_items: enriched.length,
        with_cogs: enriched.filter((r) => r.cogs !== null).length,
        with_stock: enriched.filter((r) => r.stock !== null).length,
        with_seller_amount: enriched.filter((r) => r.seller_amount !== null).length,
      },
      items: filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    }
  }
}

function paramsOrNull(v: string | null | undefined): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

export const mlStore = new MlStore({
  stateFile: process.env.ML_REPORTS_STATE_FILE ?? path.resolve(process.cwd(), 'data/ml-reports-state.json'),
})
export { round2, str4 }
