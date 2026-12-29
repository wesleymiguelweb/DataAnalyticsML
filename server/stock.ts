import crypto from 'node:crypto'
import path from 'node:path'
import { stockIndex, type StockInfo, type StockMap } from './brandAllocation'
import { skuKeyOf as skuKey } from './brands'
import { digits, recognized, shiftDay } from './costs'
import { readJsonState, writeJsonState } from './localFile'
import type { StoreSnapshot } from './mlAnalytics'
import type { SalesLine } from './mlParsers'

/** Estoque informado à mão, dias até faltar e anúncio que parou de vender (docs/contracts/stock_risk.md). */
export const STOCK_RULES = {
  /** Janela do ritmo de venda e mínimo de unidades nela para calcular os dias. */
  window_days: 28, min_units: 5,
  /** Prazo de reposição usado até a pessoa informar o dela, e folga acima dele que ainda pede atenção. */
  default_lead_days: 14, margin_days: 7,
  /** Dias de venda que a compra sugerida cobre depois de chegar. */
  cover_days: 30,
  /** Parou de vender: unidades nos 28 dias anteriores, dias sem venda e chance máxima de ser acaso. */
  stopped_units: 14, stopped_days: 7, stopped_chance: 0.01,
  /** Voltou a menos de um quarto do ritmo nas duas semanas seguintes = continuou parado. */
  stopped_after_days: 14, stopped_rate: 0.25,
} as const

type Entry = { id: string; sku: string; quantity: number | null; observed_on: string; created_at: string }
type Ledger = { entries: Entry[]; lead: Array<{ days: number; created_at: string }> }
const FILE = process.env.STOCK_FILE ?? path.resolve(process.cwd(), 'data/stock.json')
let ledger: Ledger | null = null
const book = (): Ledger => {
  if (ledger) return ledger
  const raw = readJsonState(FILE)
  return (ledger = { entries: Array.isArray(raw?.entries) ? (raw.entries as Entry[]) : [], lead: Array.isArray(raw?.lead) ? (raw.lead as Ledger['lead']) : [] })
}
const persist = () => writeJsonState(FILE, { version: 1, ...book() })
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v

/** Última contagem de cada SKU. Quantidade nula desfaz a digitada e volta a valer a do relatório. */
export function manualStock(): Array<{ sku: string; quantity: number; observed_on: string }> {
  const last = new Map<string, Entry>()
  for (const e of book().entries) {
    const old = last.get(skuKey(e.sku))
    if (!old || e.quantity === null || old.quantity === null || e.observed_on >= old.observed_on) last.set(skuKey(e.sku), e)
  }
  return [...last.values()].flatMap((e) => (e.quantity === null ? [] : [{ sku: e.sku, quantity: e.quantity, observed_on: e.observed_on }]))
}
export const leadDays = () => ({ days: book().lead.at(-1)?.days ?? STOCK_RULES.default_lead_days, informed: book().lead.length > 0 })

function readQuantity(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null
  const text = String(raw).trim()
  // Milhar com ponto ("1.200") é quantidade; decimal não é: unidade não se divide.
  const n = /^\d{1,3}(\.\d{3})+$/.test(text) ? Number(text.replace(/\./g, '')) : Number(text.replace(',', '.'))
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new Error('A quantidade precisa ser um número inteiro, zero ou maior.')
  return n
}
function readDay(raw: unknown, today: string): string {
  if (!isDay(raw)) throw new Error('Informe a data da contagem.')
  if (raw > today) throw new Error('A data da contagem não pode ser no futuro.')
  return raw
}
const add = (sku: string, quantity: number | null, observed_on: string): Entry => ({ id: `est-${crypto.randomUUID()}`, sku, quantity, observed_on, created_at: new Date().toISOString() })
/** SKU como está nas vendas ou no cadastro; o digitado só é aceito se existir em um dos dois. */
type Known = ReadonlyMap<string, string>

export function saveStock(body: Record<string, unknown>, known: Known, today: string): { saved: Entry } {
  const sku = known.get(skuKey(typeof body.sku === 'string' ? body.sku : ''))
  if (!sku) throw new Error('SKU não encontrado nas vendas nem no cadastro.')
  const saved = add(sku, readQuantity(body.quantity), readDay(body.observed_on, today))
  book().entries.push(saved)
  persist()
  return { saved }
}

/** Colado de planilha: uma linha por SKU, código e quantidade separados por tabulação, ponto e vírgula ou espaço. */
export function saveStockText(body: Record<string, unknown>, known: Known, today: string): { saved: number; rejected: Array<{ line: number; text: string; reason: string }> } {
  const day = readDay(body.observed_on, today)
  const lines = String(body.text ?? '').split(/\r?\n/).slice(0, 5000)
  const rejected: Array<{ line: number; text: string; reason: string }> = []
  const entries = new Map<string, Entry>()
  lines.forEach((raw, i) => {
    const text = raw.trim()
    if (!text) return
    const m = /^(.*?)[\t;]\s*([^\t;]*)$/.exec(text) ?? /^(\S.*?)\s+(\S+)$/.exec(text)
    const bad = (reason: string) => rejected.push({ line: i + 1, text: text.slice(0, 80), reason })
    if (!m) return void bad('Falta a quantidade.')
    const sku = known.get(skuKey(m[1]))
    // Cabeçalho da planilha não é erro.
    if (!sku) return void (i === 0 && !/\d/.test(m[2]) ? undefined : bad('SKU não encontrado nas vendas nem no cadastro.'))
    try {
      const quantity = readQuantity(m[2])
      if (quantity === null) return void bad('Falta a quantidade.')
      if (entries.has(skuKey(sku))) bad('SKU repetido: valeu a última linha.')
      entries.set(skuKey(sku), add(sku, quantity, day))
    } catch (err) { bad(err instanceof Error ? err.message : 'Quantidade inválida.') }
  })
  if (entries.size > 0) { book().entries.push(...entries.values()); persist() }
  return { saved: entries.size, rejected }
}

export function saveLead(body: Record<string, unknown>): { days: number } {
  const days = Number(body.days)
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('O prazo de reposição precisa ser de 1 a 365 dias.')
  book().lead.push({ days, created_at: new Date().toISOString() })
  persist()
  return { days }
}

export function knownSkus(lines: readonly SalesLine[], catalog: ReadonlyArray<{ internalSku: string }>): Map<string, string> {
  const out = new Map<string, string>()
  for (const p of catalog) if (p.internalSku) out.set(skuKey(p.internalSku), p.internalSku.trim())
  for (const l of lines) if (l.sku) out.set(skuKey(l.sku), l.sku.trim())
  return out
}

/** Estoque de cada SKU na data dos dados: a última contagem menos o que foi vendido depois dela. Reposição só entra em nova contagem. */
export function currentStock(lines: readonly SalesLine[], products: Parameters<typeof stockIndex>[0], top: Parameters<typeof stockIndex>[1], asOf: string): StockMap {
  const copies = new Map<StockInfo, StockInfo>()
  const copy = (v: StockInfo) => { const c = copies.get(v) ?? { ...v, counted: v.stock }; copies.set(v, c); return c }
  const index = new Map([...stockIndex(products, top, asOf, manualStock())].map(([k, v]) => [k, copy(v)]))
  for (const l of lines) {
    if (!l.sku || l.order_date > asOf || !recognized(l)) continue
    const e = index.get(skuKey(l.sku))
    if (e && e.stock !== null && e.day && l.order_date > e.day) e.stock = Math.max(0, e.stock - l.units)
  }
  return index
}

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const d1 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(1))
type Status = 'zerado' | 'repor_ja' | 'atencao' | 'folga' | 'poucas_vendas' | 'sem_estoque'
const ORDER: Status[] = ['zerado', 'repor_ja', 'atencao', 'sem_estoque', 'folga', 'poucas_vendas']

type Item = { sku: string; title: string | null; listings: Set<string>; units: number; revenue: number; first: string; last: string }
export type StockQuery = { asOf: string; stock: StockMap; lead: { days: number; informed: boolean }; status?: string; search?: string; page?: number; pageSize?: number }

/** Uma linha por SKU vendido nos últimos 28 dias, com o que falta para o estoque acabar. */
export function stockRows(data: Pick<StoreSnapshot, 'salesLines'>, opts: Pick<StockQuery, 'asOf' | 'stock' | 'lead'>) {
  const { asOf, lead } = opts
  const from = shiftDay(asOf, -(STOCK_RULES.window_days - 1))
  const items = new Map<string, Item>()
  let noSku = 0
  for (const l of data.salesLines) {
    if (l.order_date > asOf || !recognized(l)) continue
    const inside = l.order_date >= from
    if (!l.sku) { if (inside) noSku += l.line_amount ?? 0; continue }
    const key = skuKey(l.sku)
    const e = items.get(key) ?? { sku: l.sku.trim(), title: null, listings: new Set<string>(), units: 0, revenue: 0, first: l.order_date, last: '' }
    if (l.order_date < e.first) e.first = l.order_date
    if (l.order_date >= e.last) { e.last = l.order_date; e.title = l.title ?? e.title }
    if (inside) { e.units += l.units; e.revenue += l.line_amount ?? 0; if (l.listing_id) e.listings.add(`MLB${digits(l.listing_id)}`) }
    items.set(key, e)
  }
  const rows = [...items].filter(([, e]) => e.units > 0).map(([key, e]) => {
    const info = opts.stock.get(key)
    const now = info?.stock ?? null
    const counted = info?.counted ?? now
    // Produto novo: o ritmo é o dos dias em que ele existiu, não de 28.
    const days = Math.max(STOCK_RULES.stopped_days, Math.min(STOCK_RULES.window_days, Math.round((Date.parse(asOf) - Date.parse(e.first)) / 86_400_000) + 1))
    const pace = e.units / days
    const enough = e.units >= STOCK_RULES.min_units
    const wide = 1.28 * Math.sqrt(e.units)
    const left = now === null || !enough ? null : now / pace
    const range = now === null || !enough ? null : { min: now / ((e.units + wide) / days), max: e.units > wide ? now / ((e.units - wide) / days) : null }
    const status: Status = now === null ? 'sem_estoque' : now === 0 ? 'zerado' : left === null ? 'poucas_vendas' : left <= lead.days ? 'repor_ja' : range!.min <= lead.days + STOCK_RULES.margin_days ? 'atencao' : 'folga'
    const daily = e.revenue / days
    const lost = left === null ? null : Math.max(0, lead.days - left) * daily
    const target = lead.days + STOCK_RULES.cover_days
    return {
      key, sku: e.sku, title: e.title, listings: e.listings.size, status, units: e.units, revenue: e.revenue, pace, now, left, range, daily, lost,
      counted, counted_on: counted === null ? null : info?.day ?? null, source: counted === null ? null : info?.source ?? null, sold_after: now === null || counted === null ? 0 : counted - now, last_sale: e.last,
      runs_out_on: left === null ? null : shiftDay(asOf, Math.floor(left)), buy: now === null || !enough ? null : Math.max(0, Math.ceil(pace * target - now)),
    }
  })
  return { rows, from, noSku }
}
export type StockRow = ReturnType<typeof stockRows>['rows'][number]

export function buildStockRisk(data: Pick<StoreSnapshot, 'salesLines'>, opts: StockQuery): Record<string, unknown> {
  const calculated_at = new Date().toISOString()
  if (data.salesLines.length === 0) return { status: 'unavailable', reason: 'Importe a planilha de Vendas: o ritmo de cada produto vem dela.', calculated_at }
  const { rows, from, noSku } = stockRows(data, opts)
  const known = rows.filter((r) => r.now !== null)
  const revenue = rows.reduce((t, r) => t + r.revenue, 0)
  const count = (s: Status) => rows.filter((r) => r.status === s).length
  const q = (opts.search ?? '').trim().toLowerCase()
  const shown = rows.filter((r) => (!opts.status || opts.status === 'todos' || r.status === opts.status) && (!q || r.sku.toLowerCase().includes(q) || (r.title ?? '').toLowerCase().includes(q)))
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (b.lost ?? 0) - (a.lost ?? 0) || b.revenue - a.revenue || a.sku.localeCompare(b.sku))
  const pageSize = Math.min(100, Math.max(1, opts.pageSize ?? 25))
  const page = Math.min(Math.max(1, opts.page ?? 1), Math.max(1, Math.ceil(shown.length / pageSize)))
  const lost = rows.reduce((t, r) => t + (r.lost ?? 0), 0)
  const late = count('zerado') + count('repor_ja')
  const informedPct = revenue > 0 ? (known.reduce((t, r) => t + r.revenue, 0) / revenue) * 100 : 0
  const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const headline = known.length === 0 ? 'Informe o estoque para saber o que vai faltar.'
    : late === 0 ? `Nenhum dos ${known.length} produtos com estoque informado acaba antes de a reposição chegar.`
      : `${late} ${late === 1 ? 'produto acaba' : 'produtos acabam'} antes de a reposição chegar: ${brl(lost)} em vendas em risco.`
  return {
    status: 'ok', calculated_at, headline, data_as_of: opts.asOf, currency_code: 'BRL', window: { from, to: opts.asOf, days: STOCK_RULES.window_days }, rules: STOCK_RULES, lead: opts.lead,
    totals: {
      skus: rows.length, informed: known.length, informed_revenue_pct: revenue > 0 ? d1(informedPct) : null, revenue: m2(revenue), no_sku_revenue: m2(noSku),
      lost_revenue: known.length > 0 ? m2(lost) : null, counts: Object.fromEntries(ORDER.map((s) => [s, count(s)])),
    },
    rows: shown.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
      sku: r.sku, title: r.title, listings: r.listings, status: r.status, units: r.units, revenue: m2(r.revenue), pace_per_day: m2(r.pace), stock_now: r.now, counted: r.counted, counted_on: r.counted_on, source: r.source, sold_after: r.sold_after,
      days_left: d1(r.left), days_min: d1(r.range?.min ?? null), days_max: d1(r.range?.max ?? null), runs_out_on: r.runs_out_on, lost_revenue: m2(r.lost), buy_units: r.buy, last_sale: r.last_sale,
      /** Régua de 0 a 100 na tela: 100 = prazo de reposição mais 30 dias de venda. */
      bar_pct: r.left === null ? null : Math.round(Math.min(1, r.left / (opts.lead.days + STOCK_RULES.cover_days)) * 100),
    })),
    page, page_size: pageSize, filtered_total: shown.length, total: rows.length, has_more: page * pageSize < shown.length, lead_bar_pct: Math.round((opts.lead.days / (opts.lead.days + STOCK_RULES.cover_days)) * 100),
  }
}

/** Anúncios com venda firme que zeraram, e o que aconteceu com alertas iguais no passado da própria conta. */
export function buildStopped(data: Pick<StoreSnapshot, 'salesLines' | 'adsRows'>, asOf: string, stock: StockMap): Record<string, unknown> {
  const R = STOCK_RULES
  const lines = data.salesLines.filter((l) => l.order_date <= asOf && l.listing_id && recognized(l))
  const first = lines.reduce((m, l) => (l.order_date < m ? l.order_date : m), asOf)
  const n = Math.round((Date.parse(asOf) - Date.parse(first)) / 86_400_000) + 1
  const base = R.window_days
  const quiet = R.stopped_days
  if (n < base + quiet) return { status: 'insufficient_history', reason: `São precisos ${base + quiet} dias de vendas; há ${n}.`, rows: [], backtest: null }
  type L = { units: number[]; revenue: number[]; title: string | null; last: string; sku: string | null }
  const by = new Map<string, L>()
  const account = new Array<number>(n + 1).fill(0)
  const at = (day: string) => Math.round((Date.parse(day) - Date.parse(first)) / 86_400_000)
  for (const l of lines) {
    const id = digits(l.listing_id!)
    const e = by.get(id) ?? { units: new Array<number>(n + 1).fill(0), revenue: new Array<number>(n + 1).fill(0), title: null, last: '', sku: null }
    const i = at(l.order_date) + 1
    e.units[i] += l.units
    e.revenue[i] += l.line_amount ?? 0
    account[i] += l.units
    if (l.order_date >= e.last) { e.last = l.order_date; e.title = l.title; e.sku = l.sku }
    by.set(id, e)
  }
  const run = (a: number[]) => { for (let i = 1; i <= n; i++) a[i] += a[i - 1] }
  run(account)
  for (const e of by.values()) { run(e.units); run(e.revenue) }
  const sum = (a: number[], from: number, days: number) => a[Math.min(n, from + days)] - a[Math.max(0, from)]
  /** Vendas esperadas na semana quieta: o ritmo do anúncio corrigido pelo ritmo da conta (feriado derruba todos). */
  const expected = (e: L, cut: number) => { const b = sum(account, cut - base, base) / base; return b > 0 ? (sum(e.units, cut - base, base) / base) * (sum(account, cut, quiet) / b) : 0 }
  const alert = (e: L, cut: number) => sum(e.units, cut - base, base) >= R.stopped_units && sum(e.units, cut, quiet) === 0 && Math.exp(-expected(e, cut)) < R.stopped_chance

  let alerts = 0; let stayed = 0; let others = 0; let othersStayed = 0
  for (let cut = base; cut + quiet + R.stopped_after_days <= n; cut += quiet) {
    for (const e of by.values()) {
      const units = sum(e.units, cut - base, base)
      if (units < R.stopped_units) continue
      const slow = sum(e.units, cut + quiet, R.stopped_after_days) < (units / base) * R.stopped_after_days * R.stopped_rate
      if (alert(e, cut)) { alerts += 1; stayed += Number(slow) } else { others += 1; othersStayed += Number(slow) }
    }
  }
  const cut = n - quiet
  const inAds = new Set(data.adsRows.filter((r) => r.period_end >= shiftDay(asOf, -31)).map((r) => digits(r.ad_id)))
  const rows = [...by].filter(([, e]) => alert(e, cut)).map(([id, e]) => {
    const info = e.sku ? stock.get(skuKey(e.sku)) : undefined
    return {
      listing_id: `MLB${id}`, title: e.title, sku: e.sku, last_sale: e.last, units_before: sum(e.units, cut - base, base), expected_units: d1(expected(e, cut)), weekly_revenue: m2((sum(e.revenue, cut - base, base) / base) * 7),
      stock: info?.stock ?? null, in_ads: inAds.has(id), stock_known: info?.stock !== null && info?.stock !== undefined,
    }
  }).sort((a, b) => Number(b.weekly_revenue) - Number(a.weekly_revenue))
  return {
    status: 'ok', window: { from: shiftDay(asOf, -(quiet - 1)), to: asOf }, rows, weekly_revenue: m2(rows.reduce((t, r) => t + Number(r.weekly_revenue), 0)),
    backtest: alerts > 0 && others > 0 ? { alerts, stayed_pct: d1((stayed / alerts) * 100), others, others_stayed_pct: d1((othersStayed / others) * 100), from: first, to: asOf } : null,
  }
}
