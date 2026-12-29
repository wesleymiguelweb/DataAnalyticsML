/**
 * Regra única de custo do app (docs/contracts/cost_impact.md). Tudo o que depende de custo do produto, imposto
 * ou embalagem lê daqui, para o valor digitado mudar todas as telas do mesmo jeito.
 */
import { accountAds, periodFits, type AccountAds } from './adsPeriods'
import type { AdsRow, SalesLine } from './mlParsers'
import type { ManualEntry } from './planningStore'

export const PROFILE = 'loja_oficial'
/** Vigência de quem escolhe "todo o histórico": vale também para vendas antigas importadas depois. */
export const HISTORY_START = '2000-01-01'
export const RATE_FIELDS = {
  effective_tax_rate_percent: { label: 'Imposto sobre a venda', unit: 'percent', max: 100 },
  packaging_cost_per_unit: { label: 'Embalagem por unidade', unit: 'currency', max: 100_000 },
  default_unit_cost_percent: { label: 'Custo padrão sobre o preço', unit: 'percent', max: 100 },
} as const
export type RateField = keyof typeof RATE_FIELDS

/** `percent`: % da venda (imposto ou taxa); `unit`: R$ por unidade; `shipment`: R$ por envio, dividido entre os itens do pacote. */
export const EXTRA_BASIS = { percent: '% da venda', unit: 'R$ por unidade', shipment: 'R$ por envio' } as const
export const DELIVERY = { flex: 'Flex', full: 'Full', coleta: 'Coleta', correios: 'Correios e agência' } as const
export const ORIGIN = { publicidade: 'Por publicidade', organica: 'Orgânica' } as const
export type Delivery = keyof typeof DELIVERY
export type Origin = keyof typeof ORIGIN
export type ExtraCostRule = { name: string; basis: keyof typeof EXTRA_BASIS; origin: Origin | null; delivery: Delivery | null }
export type ExtraCost = ExtraCostRule & { id: string; value: string; valid_from: string }

export function deliveryOf(l: Pick<SalesLine, 'logistic_label'>): Delivery | null {
  const text = (l.logistic_label ?? '').toLowerCase()
  return /\bflex\b/.test(text) ? 'flex' : /\bfull/.test(text) ? 'full' : /cole[ct]/.test(text) ? 'coleta' : /corre[io]|ponto|punto|ag[eê]ncia/.test(text) ? 'correios' : null
}
/** O Mercado Livre marca cada venda na coluna "Venda por publicidade"; sem a coluna, a origem é desconhecida. */
export const originOf = (l: Pick<SalesLine, 'ad_sale'>): Origin | null => (l.ad_sale === true ? 'publicidade' : l.ad_sale === false ? 'organica' : null)

export function readExtraCost(body: Record<string, unknown>): ExtraCostRule {
  const name = String(body.name ?? '').trim().slice(0, 60)
  if (!name) throw new Error('Dê um nome para a taxa ou custo.')
  const pick = <T extends object>(options: T, raw: unknown, what: string): keyof T | null => {
    if (raw === null || raw === undefined || raw === '') return null
    if (typeof raw !== 'string' || !Object.hasOwn(options, raw)) throw new Error(`${what} não reconhecida.`)
    return raw as keyof T
  }
  const basis = pick(EXTRA_BASIS, body.basis, 'Forma de cobrança')
  if (!basis) throw new Error('Escolha como a taxa é cobrada.')
  return { name, basis, origin: pick(ORIGIN, body.origin, 'Origem da venda'), delivery: pick(DELIVERY, body.delivery, 'Forma de entrega') }
}

type Priced = Pick<SalesLine, 'sku' | 'listing_id' | 'order_date' | 'units' | 'line_amount'> & Partial<Pick<SalesLine, 'ad_sale' | 'logistic_label' | 'shipment_items'>>
type Line = Priced & Pick<SalesLine, 'sale_fee' | 'shipping_cost' | 'bonus_amount' | 'refund_amount' | 'undetailed_deduction'>
export type FixedCost = (month: string) => number | null
export type CostOrigin = 'sku' | 'anuncio' | 'padrao'
export type UnitCost = { value: number; origin: CostOrigin; valid_from: string | null }

export const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')
const keyOf = (v: string) => v.trim().toUpperCase()
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Custos aprovados, indexados por campo e entidade. Vale a última vigência que começou até a data da venda. */
export class CostBook {
  private index = new Map<string, ManualEntry[]>()
  private extraIds: string[] = []
  private company: Record<string, unknown>
  private generalCosts: FixedCost

  constructor(entries: readonly ManualEntry[] = [], company: Record<string, unknown> = {}, generalCosts: FixedCost = () => null) {
    this.company = company
    this.generalCosts = generalCosts
    for (const e of entries) {
      if (e.status !== 'approved') continue
      const key = `${e.field_code}|${keyOf(e.entity_id)}`
      this.index.set(key, [...(this.index.get(key) ?? []), e])
    }
    this.extraIds = [...new Set(entries.filter((e) => e.status === 'approved' && e.field_code === 'extra_cost').map((e) => e.entity_id))]
    for (const list of this.index.values()) list.sort((a, b) => b.valid_from.localeCompare(a.valid_from) || b.created_at.localeCompare(a.created_at))
  }

  /** Taxas e custos criados pelo usuário, na versão vigente no dia. */
  extraCosts(date?: string | null): ExtraCost[] {
    return this.extraIds.flatMap((id) => {
      const e = this.entry('extra_cost', id, date)
      return e?.extra ? [{ ...e.extra, id, value: e.value, valid_from: e.valid_from }] : []
    })
  }

  /** O que as taxas criadas tiram desta venda: `rate` (% da venda) e `amount` (R$ por unidade ou envio). */
  extra(line: Priced): { rate: number; amount: number } {
    const out = { rate: 0, amount: 0 }
    if (this.extraIds.length === 0) return out
    const delivery = deliveryOf({ logistic_label: line.logistic_label ?? null })
    for (const x of this.extraCosts(line.order_date)) {
      if ((x.origin && x.origin !== originOf({ ad_sale: line.ad_sale ?? null })) || (x.delivery && x.delivery !== delivery)) continue
      const value = Number(x.value)
      if (x.basis === 'percent') out.rate += ((line.line_amount ?? 0) * value) / 100
      else out.amount += x.basis === 'unit' ? value * line.units : value / (line.shipment_items ?? 1)
    }
    return out
  }

  entry(field: string, entity: string, date?: string | null): ManualEntry | null {
    const day = date ?? '9999-12-31'
    return this.index.get(`${field}|${keyOf(entity)}`)?.find((e) => e.valid_from <= day && (!e.period_end || e.period_end >= day)) ?? null
  }

  private typed(line: Pick<Priced, 'sku' | 'listing_id' | 'order_date'>): UnitCost | null {
    const bySku = line.sku ? this.entry('sku_unit_cost', line.sku, line.order_date) : null
    if (bySku) return { value: Number(bySku.value), origin: 'sku', valid_from: bySku.valid_from }
    const id = digits(line.listing_id)
    const byListing = id ? this.entry('sku_unit_cost', id, line.order_date) ?? this.entry('sku_unit_cost', `MLB${id}`, line.order_date) : null
    return byListing ? { value: Number(byListing.value), origin: 'anuncio', valid_from: byListing.valid_from } : null
  }

  /** SKU, depois anúncio, depois o percentual padrão (que é estimativa e sai marcado como tal). */
  unitCost(line: Priced): UnitCost | null {
    const typed = this.typed(line)
    if (typed) return typed
    const standard = this.entry('default_unit_cost_percent', PROFILE, line.order_date)
    if (!standard || line.line_amount === null || line.units <= 0) return null
    return { value: ((line.line_amount / line.units) * Number(standard.value)) / 100, origin: 'padrao', valid_from: standard.valid_from }
  }

  /** Custos gerais do mês: os lançados ou, sem eles, o valor mensal declarado da empresa. */
  fixedCost(month: string): number | null {
    return this.generalCosts(month) ?? num(this.company.monthly_fixed_cost)
  }

  minMargin(): number | null {
    return num(this.company.min_margin_guardrail_percent)
  }

  taxPct(date?: string | null): number | null {
    const e = this.entry('effective_tax_rate_percent', PROFILE, date)
    return e ? Number(e.value) : num(this.company.effective_tax_rate_percent)
  }

  /** Nulo = não informada; a conta segue sem ela e a tela avisa. */
  packaging(date?: string | null, sku?: string | null): number | null {
    const e = (sku ? this.entry('packaging_cost_per_unit', sku, date) : null) ?? this.entry('packaging_cost_per_unit', PROFILE, date)
    return e ? Number(e.value) : num(this.company.packaging_cost)
  }

  /** Produto mais embalagem de um item vendido; nulo quando falta o custo do produto. */
  goods(line: Priced): { value: number; estimated: boolean } | null {
    const unit = this.unitCost(line)
    if (!unit) return null
    return { value: (unit.value + (this.packaging(line.order_date, line.sku) ?? 0)) * line.units, estimated: unit.origin === 'padrao' }
  }

  /** Imposto mais as taxas em % da venda criadas pelo usuário. */
  tax(line: Priced): number | null {
    const rate = this.taxPct(line.order_date)
    return rate === null ? null : ((line.line_amount ?? 0) * rate) / 100 + this.extra(line).rate
  }
}

export type Economics = {
  revenue: number
  units: number
  fees: number
  shipping: number
  /** Bônus − reembolso parcial − desconto não detalhado. */
  adjustments: number
  payout: number
  tax: number | null
  goods: number | null
  /** Custos em R$ por unidade ou por envio criados pelo usuário (ex.: entregador do Flex). */
  extras: number
  contribution: number | null
}
export type Summary = Economics & {
  /** Só os itens com custo do produto. */
  covered: Economics
  coveragePct: number | null
  estimatedPct: number | null
  status: 'complete' | 'estimated' | 'partial' | 'unavailable'
}

const zero = (): Economics => ({ revenue: 0, units: 0, fees: 0, shipping: 0, adjustments: 0, payout: 0, tax: 0, goods: 0, extras: 0, contribution: null })
const plus = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)
const close = (e: Economics): Economics => ({ ...e, contribution: e.tax !== null && e.goods !== null ? e.payout - e.tax - e.goods - e.extras : null })

export function summarize(lines: readonly Line[], book: CostBook): Summary {
  const all = zero()
  const covered = zero()
  let estimated = 0
  for (const l of lines) {
    // Item sem valor na planilha não tem receita: não trava o lucro das outras vendas por falta de custo.
    const known = book.goods(l)
    const goods = known ?? (l.line_amount === null ? { value: 0, estimated: false } : null)
    const tax = book.tax(l)
    const extras = book.extra(l).amount
    const adjustments = (l.bonus_amount ?? 0) - Math.abs(l.refund_amount ?? 0) - (l.undetailed_deduction ?? 0)
    for (const acc of known ? [all, covered] : [all]) {
      acc.revenue += l.line_amount ?? 0
      acc.units += l.units
      acc.fees += l.sale_fee ?? 0
      acc.shipping += l.shipping_cost ?? 0
      acc.adjustments += adjustments
      acc.extras += extras
      acc.payout += (l.line_amount ?? 0) - (l.sale_fee ?? 0) - (l.shipping_cost ?? 0) + adjustments
      acc.tax = plus(acc.tax, tax)
      acc.goods = plus(acc.goods, goods?.value ?? null)
    }
    if (goods?.estimated) estimated += l.line_amount ?? 0
  }
  const total = close(all)
  const share = (v: number) => (all.revenue > 0 ? (v / all.revenue) * 100 : null)
  const status = covered.units === 0 || covered.tax === null ? 'unavailable' : total.contribution === null ? 'partial' : estimated > 0 ? 'estimated' : 'complete'
  return { ...total, covered: covered.units > 0 && total.contribution !== null ? total : close(covered), coveragePct: share(covered.revenue), estimatedPct: share(estimated), status }
}

export const recognized = (l: Pick<SalesLine, 'status_norm'>) => l.status_norm !== 'cancelada' && l.status_norm !== 'devolvida'

/** Vendas pelo Flex sem custo de entrega informado: o entregador é pago por fora do Mercado Livre. */
export function flexGap(lines: readonly SalesLine[], book: CostBook): { sales: number; revenue: number } | null {
  if (book.extraCosts().some((x) => (x.basis !== 'percent' && x.delivery === 'flex') || (x.basis === 'shipment' && x.delivery === null))) return null
  const flex = lines.filter((l) => deliveryOf(l) === 'flex')
  return flex.length > 0 ? { sales: flex.length, revenue: flex.reduce((s, l) => s + (l.line_amount ?? 0), 0) } : null
}

/** O que falta para o lucro destas vendas existir; nulo quando não falta nada. */
export function costGap(sum: Summary): string | null {
  const parts = [
    ...(sum.tax === null ? ['o imposto sobre a venda'] : []),
    ...(sum.goods === null ? [sum.covered.units > 0 ? `o custo de produtos que somam ${pt(100 - (sum.coveragePct ?? 0))}% das vendas` : 'o custo dos produtos'] : []),
  ]
  return parts.length > 0 ? `Falta ${parts.join(' e ')}. Informe em Financeiro › Custos e impacto.` : null
}

const DAY = 86_400_000
export const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)

/** Abaixo disso a margem da campanha ou da conta não representa a receita dos Ads. */
export const MIN_ADS_COVERAGE = 50
const WINDOW_DAYS = 90

export type AdsMargin = { breakEven: number | null; coveragePct: number | null; attributed: number; estimated: boolean }
export type AdsMargins = {
  account: AdsMargin
  campaigns: Map<string, AdsMargin>
  /** Por número do anúncio: `pct` = margem antes dos Ads sobre a venda válida; `breakEven` = ACOS de equilíbrio. */
  listings: Map<string, { pct: number; breakEven: number; estimated: boolean }>
  /** Parte da receita declarada pelos Ads que não foi cancelada nem devolvida (0 a 1). */
  kept: number
  salesWindow: { from: string; to: string } | null
}

/**
 * ACOS de equilíbrio: margem antes dos Ads de cada anúncio, ponderada pela receita que os Ads trouxeram para ele.
 * A margem sai das vendas do período, com no mínimo 90 dias, para anúncio com pouca venda no mês não ficar sem base.
 */
export function adsMargins(
  data: { salesLines: readonly SalesLine[]; adsRows: readonly AdsRow[]; costs: CostBook; dataRange: { vendas: { from: string; to: string } | null } },
  from?: string | null,
  to?: string | null,
): AdsMargins {
  const range = data.dataRange.vendas
  const end = range ? (to && to < range.to ? to : range.to) : null
  const start = end && range ? [shiftDay(end, 1 - WINDOW_DAYS), from ?? range.from].sort()[0] : null
  const groups = new Map<string, SalesLine[]>()
  // Os Ads declaram a venda antes de cancelamentos: a margem só existe na parte que ficou.
  let marked = 0
  let markedValid = 0
  if (end && start) {
    for (const l of data.salesLines) {
      if (l.ad_sale === true && l.order_date >= start && l.order_date <= end) {
        marked += l.line_amount ?? 0
        if (recognized(l)) markedValid += l.line_amount ?? 0
      }
      if (!recognized(l) || l.order_date < start || l.order_date > end || !l.listing_id) continue
      const id = digits(l.listing_id)
      const list = groups.get(id)
      if (list) list.push(l)
      else groups.set(id, [l])
    }
  }
  const kept = marked > 0 ? markedValid / marked : 1
  const listings: AdsMargins['listings'] = new Map()
  for (const [id, lines] of groups) {
    const s = summarize(lines, data.costs)
    const pct = s.covered.contribution !== null && s.covered.revenue > 0 ? (s.covered.contribution / s.covered.revenue) * 100 : null
    if (pct !== null) listings.set(id, { pct, breakEven: pct * kept, estimated: (s.estimatedPct ?? 0) > 0 })
  }
  type Acc = { weighted: number; covered: number; whole: number; estimated: boolean }
  const fresh = (): Acc => ({ weighted: 0, covered: 0, whole: 0, estimated: false })
  const total = fresh()
  const byCampaign = new Map<string, Acc>()
  for (const r of data.adsRows) {
    if (r.attributed_revenue <= 0 || !periodFits(from, to, r.period_start, r.period_end)) continue
    const c = byCampaign.get(r.campaign) ?? fresh()
    byCampaign.set(r.campaign, c)
    const margin = listings.get(digits(r.ad_id))
    for (const acc of [total, c]) {
      acc.whole += r.attributed_revenue
      if (!margin) continue
      acc.weighted += margin.pct * r.attributed_revenue
      acc.covered += r.attributed_revenue
      acc.estimated ||= margin.estimated
    }
  }
  const done = (a: Acc): AdsMargin => {
    const coveragePct = a.whole > 0 ? (a.covered / a.whole) * 100 : null
    return { breakEven: coveragePct !== null && coveragePct >= MIN_ADS_COVERAGE ? (a.weighted / a.covered) * kept : null, coveragePct, attributed: a.whole, estimated: a.estimated }
  }
  return { account: done(total), campaigns: new Map([...byCampaign].map(([k, v]) => [k, done(v)])), listings, kept, salesWindow: start && end ? { from: start, to: end } : null }
}

/** Margem a preservar em cada venda por Ads: a mínima declarada ou, sem ela, o peso dos custos gerais. */
export function reserveOf(min: number | null, fixed: number | null, revenue: number): { pct: number; source: 'margem_minima' | 'custos_fixos' | 'nenhuma' } {
  if (min !== null) return { pct: min, source: 'margem_minima' }
  if (fixed !== null && fixed > 0 && revenue > 0) return { pct: (fixed / revenue) * 100, source: 'custos_fixos' }
  return { pct: 0, source: 'nenhuma' }
}

export type FixedCosts = {
  /** Proporcional aos dias; nulo se algum mês do intervalo não tem custo lançado (ausente não é zero). */
  amount: number | null
  missing: string[]
  /** Peso médio dos meses lançados levado ao intervalo todo: serve só para a margem de segurança dos Ads. */
  typical: number | null
}
export function fixedCosts(from: string, to: string, book: CostBook): FixedCosts {
  let sum = 0
  let known = 0
  let total = 0
  const missing: string[] = []
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = shiftDay(`${m}-28`, 4).slice(0, 7)) {
    const last = shiftDay(`${shiftDay(`${m}-28`, 4).slice(0, 7)}-01`, -1)
    const monthDays = Number(last.slice(8))
    const days = (to < last ? Number(to.slice(8)) : monthDays) - (from > `${m}-01` ? Number(from.slice(8)) : 1) + 1
    total += days
    const value = book.fixedCost(m)
    if (value === null) { missing.push(m); continue }
    known += days
    sum += (value * days) / monthDays
  }
  return { amount: known > 0 && missing.length === 0 ? sum : null, missing, typical: known > 0 ? (sum / known) * total : null }
}

// --- Leitura de impacto (GET /api/v1/costs/impact) ---

export type CostData = {
  salesLines: readonly SalesLine[]
  adsRows: readonly AdsRow[]
  campaignSummaryRows: Parameters<typeof accountAds>[0]['campaignSummaryRows']
  campaignPlacementRows: Parameters<typeof accountAds>[0]['campaignPlacementRows']
  dataRange: { vendas: { from: string; to: string } | null }
  costs: CostBook
}
type Options = { from?: string | null; to?: string | null }

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pt = (n: number, places = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const int = (n: number) => n.toLocaleString('pt-BR')
const plural = (n: number, one: string, many: string) => `${int(n)} ${n === 1 ? one : many}`

/** Sem período escolhido, vale o trecho em que há venda e Ads: fora dele o gasto não se compara com a venda. */
export function periodOf(data: CostData, opts: Options) {
  const sales = data.dataRange.vendas
  if (!sales) return null
  if (opts.from || opts.to) return { from: opts.from ?? sales.from, to: opts.to ?? sales.to, basis: 'escolhido' as const }
  const days = [...accountAds(data, sales.from, sales.to).days].sort()
  return days.length > 0 ? { from: days[0], to: days.at(-1)!, basis: 'vendas_e_ads' as const } : { ...sales, basis: 'vendas' as const }
}

export function adsFor(account: AccountAds, lines: readonly SalesLine[]): number | null {
  return account.facts.length > 0 && lines.length > 0 && lines.every((l) => account.days.has(l.order_date)) ? account.spend : null
}

type Product = { key: string; kind: 'sku' | 'anuncio'; title: string | null; listings: Set<string>; lines: SalesLine[] }
export function productsOf(lines: readonly SalesLine[]): Product[] {
  const map = new Map<string, Product>()
  for (const l of lines) {
    const sku = l.sku?.trim()
    const key = sku ? keyOf(sku) : digits(l.listing_id)
    if (!key) continue
    const p = map.get(key) ?? { key: sku || key, kind: sku ? 'sku' : 'anuncio', title: l.title, listings: new Set(), lines: [] }
    p.title ??= l.title
    if (l.listing_id) p.listings.add(digits(l.listing_id))
    p.lines.push(l)
    map.set(key, p)
  }
  return [...map.values()]
}

/** Campos que a pessoa preenche porque nenhuma planilha traz, com o valor em uso no dia. */
export function costFields(book: CostBook, day: string) {
  return {
    rates: (Object.keys(RATE_FIELDS) as RateField[]).map((field) => {
      const e = book.entry(field, PROFILE, day)
      const value = field === 'effective_tax_rate_percent' ? book.taxPct(day) : field === 'packaging_cost_per_unit' ? book.packaging(day) : e ? Number(e.value) : null
      return { field, label: RATE_FIELDS[field].label, unit: RATE_FIELDS[field].unit, value: m2(value), valid_from: e?.valid_from ?? null }
    }),
    extras: book.extraCosts(day),
    options: { basis: EXTRA_BASIS, origin: ORIGIN, delivery: DELIVERY },
  }
}

/** O resultado que muda quando um custo muda: usado na tela e no "antes e depois" de cada gravação. */
function core(data: CostData, opts: Options) {
  const period = periodOf(data, opts)
  if (!period) return null
  const lines = data.salesLines.filter((l) => recognized(l) && l.order_date >= period.from && l.order_date <= period.to)
  const sum = summarize(lines, data.costs)
  const account = accountAds(data, period.from, period.to)
  const ads = adsFor(account, lines)
  const general = fixedCosts(period.from, period.to, data.costs)
  const fixed = general.amount
  const margins = adsMargins(data, period.from, period.to)
  const reserve = reserveOf(data.costs.minMargin(), general.typical, sum.revenue)
  const afterAds = sum.contribution !== null && ads !== null ? sum.contribution - ads : null
  return { period, lines, sum, account, ads, fixed, general, margins, reserve, afterAds, profit: afterAds !== null && fixed !== null ? afterAds - fixed : null }
}

/** Números curtos para comparar antes e depois de informar um custo. */
export function costHeadline(data: CostData, opts: Options): Record<string, string | null> {
  const c = core(data, opts)
  const covered = c?.sum.covered
  return {
    coverage_pct: m2(c?.sum.coveragePct ?? null),
    contribution: m2(covered && covered.units > 0 ? covered.contribution : null),
    margin_pct: m2(covered && covered.contribution !== null && covered.revenue > 0 ? (covered.contribution / covered.revenue) * 100 : null),
    break_even_acos: m2(c?.margins.account.breakEven ?? null),
    after_ads: m2(c?.afterAds ?? null),
    profit: m2(c?.profit ?? null),
  }
}

export function buildCostImpact(data: CostData, opts: Options): Record<string, unknown> {
  const c = core(data, opts)
  if (!c || c.lines.length === 0) {
    return { status: 'unavailable', reason: c ? 'Nenhuma venda válida neste período.' : 'Importe a planilha de vendas para o app calcular o efeito dos custos.' }
  }
  const { period, sum, ads, fixed, margins, reserve, afterAds, profit } = c
  const whole = sum.contribution !== null
  // Cobertura parcial: a conta mostra só os produtos com custo, nunca extrapola para o resto.
  const scope: Economics = whole || sum.covered.units === 0 ? sum : sum.covered
  const partial = sum.status === 'partial'
  const taxKnown = sum.tax !== null
  const packaging = data.costs.packaging(period.to)
  const needFixed = c.general.typical === null ? 'custos gerais do mês' : `custos gerais de ${c.general.missing.map((m) => `${m.slice(5)}/${m.slice(0, 4)}`).join(', ')}`
  const flex = flexGap(c.lines, data.costs)
  const products = productsOf(c.lines).map((p) => ({ p, s: summarize(p.lines, data.costs) })).sort((a, b) => b.s.revenue - a.s.revenue)
  const missing = products.filter((x) => x.s.goods === null)
  const reach = (list: typeof products, share: number) => {
    let acc = 0
    const goal = sum.revenue * share
    const known = sum.covered.revenue
    if (known >= goal) return 0
    for (let i = 0; i < list.length; i++) {
      acc += list[i].s.revenue - list[i].s.covered.revenue
      if (known + acc >= goal) return i + 1
    }
    return list.length
  }
  const unpriced = c.lines.filter((l) => l.line_amount === null).length
  const to50 = reach(missing, 0.5)
  const to80 = reach(missing, 0.8)
  const losing = products.filter((x) => x.s.covered.contribution !== null && x.s.covered.units > 0 && x.s.covered.contribution < 0)
  const lossSum = losing.reduce((s, x) => s + x.s.covered.contribution!, 0)
  const acos = c.account.revenue > 0 ? (c.account.spend / c.account.revenue) * 100 : null
  const be = margins.account.breakEven
  const maxAcos = be !== null ? be - reserve.pct : null
  const pctOf = (v: number | null, base = scope.revenue) => (v !== null && base > 0 ? m2((v / base) * 100) : null)
  const step = (id: string, label: string, amount: number | null, kind: 'total' | 'out', reason?: string) => ({
    id, label, amount: m2(amount), kind, pct: pctOf(amount), status: amount === null ? 'unavailable' : sum.status === 'estimated' && ['custo', 'antes_ads', 'depois_ads', 'lucro'].includes(id) ? 'estimated' : 'ok', reason: amount === null ? reason ?? null : null,
  })
  const goodsKnown = scope.goods !== null && scope.units > 0
  const needCost = sum.covered.units === 0 ? 'custo do produto' : `custo de mais ${plural(missing.length, 'produto', 'produtos')}`
  const needTax = 'imposto sobre a venda'
  const adsReason = c.account.facts.length === 0 ? 'relatório de Ads do período' : 'relatório de Ads que cubra todos os dias com venda'
  const ladder = [
    step('venda', partial ? 'Vendas dos produtos com custo' : 'Vendas válidas', scope.revenue, 'total'),
    step('tarifa', 'Tarifa de venda', -scope.fees, 'out'),
    step('frete', 'Frete pago por você', -scope.shipping, 'out'),
    step('ajustes', 'Bônus, reembolsos parciais e descontos', scope.adjustments, 'out'),
    step('repasse', 'Repasse do Mercado Livre', scope.payout, 'total'),
    step('imposto', data.costs.extraCosts(period.to).some((x) => x.basis === 'percent') ? 'Imposto e taxas informadas' : 'Imposto', scope.tax !== null && taxKnown ? -scope.tax : null, 'out', `Informe ${needTax}.`),
    step('custo', packaging === null ? 'Custo do produto' : 'Custo do produto e embalagem', goodsKnown ? -scope.goods! : null, 'out', 'Informe o custo dos produtos.'),
    ...(scope.extras !== 0 ? [step('outros', 'Outros custos por venda', -scope.extras, 'out')] : []),
    step('antes_ads', 'Lucro antes dos Ads', goodsKnown ? scope.contribution : null, 'total', 'Falta custo do produto ou imposto.'),
    step('ads', 'Ads', !partial && ads !== null ? -ads : null, 'out', partial ? 'O gasto da conta não se divide entre produtos com e sem custo.' : `Falta ${adsReason}.`),
    step('depois_ads', 'Lucro depois dos Ads', afterAds, 'total', whole ? `Falta ${adsReason}.` : 'Falta custo do produto ou imposto.'),
    step('fixos', 'Custos gerais', !partial && fixed !== null ? -fixed : null, 'out', c.general.typical === null ? 'Cadastre aluguel, equipe, contador e outros custos do mês.' : `Faltam os ${needFixed}. Se já existiam, corrija o mês em que começam.`),
    step('lucro', 'Lucro da operação', profit, 'total', 'Faltam os itens acima.'),
  ]
  const quality = sum.status === 'estimated' ? 'estimated' : partial ? 'partial' : 'ok'
  const ind = (id: string, label: string, value: number | null, unit: 'currency' | 'percent' | 'multiple', needs: string[], view: string, help: string, status?: string) => ({
    id, label, value: m2(value), unit, status: value === null ? 'unavailable' : status ?? quality, needs: value === null ? needs : [], view, help,
  })
  const needs = [...(taxKnown ? [] : [needTax]), ...(sum.covered.units === 0 || !whole ? [needCost] : [])]
  const adsStatus = margins.account.estimated ? 'estimated' : (margins.account.coveragePct ?? 0) >= 95 ? 'ok' : 'partial'
  const needAds = c.account.facts.length === 0 ? ['relatório de Ads do período'] : [...(taxKnown ? [] : [needTax]), `custo dos anúncios que somam ${MIN_ADS_COVERAGE}% da receita de Ads`]
  const before = goodsKnown ? scope.contribution : null
  const indicators = [
    ind('contribution', 'Lucro antes dos Ads', before, 'currency', needs, 'dre-monthly', partial ? 'Só dos produtos com custo informado.' : 'O que sobra da venda depois de tarifa, frete, imposto e produto.'),
    ind('margin', 'Margem antes dos Ads', before !== null && scope.revenue > 0 ? (before / scope.revenue) * 100 : null, 'percent', needs, 'sales-products', 'Lucro antes dos Ads ÷ vendas.'),
    ind('break_even_acos', 'ACOS de equilíbrio', be, 'percent', needAds, 'ads-cpc', 'Acima dele, a venda por Ads dá prejuízo.', adsStatus),
    ind('minimum_roas', 'ROAS mínimo', be !== null && be > 0 ? 100 / be : null, 'multiple', be !== null ? ['margem positiva nos produtos anunciados'] : needAds, 'ads-diagnosis', 'Abaixo dele, a venda por Ads dá prejuízo.', adsStatus),
    ind('max_acos', 'ACOS máximo sugerido', maxAcos !== null ? Math.max(0, maxAcos) : null, 'percent', needAds, 'ads-cpc',
      reserve.source === 'margem_minima' ? `Equilíbrio menos a margem mínima de ${pt(reserve.pct)}%.` : reserve.source === 'custos_fixos' ? `Equilíbrio menos ${pt(reserve.pct)}% de custos gerais.` : 'Igual ao equilíbrio: não há margem mínima nem custos gerais.', adsStatus),
    ind('after_ads', 'Lucro depois dos Ads', afterAds, 'currency', [...needs, ...(ads === null ? [adsReason] : [])], 'dre-monthly', 'Lucro antes dos Ads menos o gasto da conta.'),
    ind('profit', 'Lucro da operação', profit, 'currency', [...needs, ...(ads === null ? [adsReason] : []), ...(fixed === null ? [needFixed] : [])], 'company-dre', 'Depois dos custos gerais, proporcionais aos dias do período.'),
  ]
  const effect = (id: string, label: string, delta: number | null) => ({ id, label, amount: m2(delta), margin_points: delta !== null && scope.revenue > 0 ? m2((delta / scope.revenue) * 100) : null })
  const sensitivity = [
    ...(goodsKnown ? [effect('custo', 'Custo do produto 10% maior', -(scope.goods! - (packaging ?? 0) * scope.units) * 0.1)] : []),
    effect('imposto', 'Imposto 1 ponto maior', -scope.revenue * 0.01),
    effect('embalagem', 'R$ 1,00 a mais de embalagem por unidade', -scope.units),
    effect('tarifa', 'Tarifa 1 ponto maior', -scope.revenue * 0.01),
    ...(scope.shipping > 0 ? [effect('frete', 'Frete 10% maior', -scope.shipping * 0.1)] : []),
  ].sort((a, b) => Number(a.amount) - Number(b.amount))

  const text = sum.covered.units === 0
    ? `O Mercado Livre repassa ${brl(sum.payout)}, ${pt((sum.payout / sum.revenue) * 100)}% do que você vende. Quanto disso é lucro depende do custo do produto, que ainda não foi informado.`
    : !taxKnown
      ? `Falta o imposto sobre a venda: ele é necessário para calcular lucro, mesmo que seja 0%.`
      : partial
        ? `Nos produtos com custo informado, ${pt(sum.coveragePct ?? 0)}% das vendas, ${before! >= 0 ? 'sobram' : 'faltam'} ${brl(Math.abs(before!))} antes dos Ads: margem de ${pt((before! / scope.revenue) * 100)}%.`
        : profit !== null
          ? `A operação teve ${profit >= 0 ? 'lucro' : 'prejuízo'} de ${brl(Math.abs(profit))} no período, ${pt((profit / sum.revenue) * 100)}% das vendas.`
          : afterAds !== null
            ? `Depois dos Ads ${afterAds >= 0 ? 'sobram' : 'faltam'} ${brl(Math.abs(afterAds))}, ${pt((afterAds / sum.revenue) * 100)}% das vendas, para pagar os custos gerais.`
            : `Antes dos Ads ${before! >= 0 ? 'sobram' : 'faltam'} ${brl(Math.abs(before!))}, ${pt((before! / sum.revenue) * 100)}% das vendas.`
  // Com custo padrão o número é conta de estimativa: a manchete precisa dizer isso antes do valor.
  const headline = sum.status === 'estimated' ? `Estimativa: ${text[0].toLowerCase()}${text.slice(1)}` : text
  const findings = [
    ...(to50 > 0 ? [`Com o custo de ${to50 === 1 ? 'mais 1 produto' : `${sum.covered.units > 0 ? 'mais ' : ''}${int(to50)} produtos`} você cobre metade das vendas; com ${int(to80)}, 80%. A lista abaixo está nessa ordem.`]
      : to80 > 0 ? [`Com o custo de mais ${plural(to80, 'produto', 'produtos')} você cobre 80% das vendas.`] : []),
    ...(losing.length > 0 ? [`${plural(losing.length, 'produto dá', 'produtos dão')} prejuízo antes mesmo dos Ads: ${brl(Math.abs(lossSum))} no período.`] : []),
    ...(be !== null && acos !== null ? [acos > be
      ? `Os Ads estão com ACOS de ${pt(acos)}%, acima do equilíbrio de ${pt(be)}%: a venda por Ads dá prejuízo.`
      : `Os Ads estão com ACOS de ${pt(acos)}% e o equilíbrio é ${pt(be)}%: a venda por Ads ainda deixa margem.`] : []),
    ...(sum.status === 'estimated' ? [`${pt(sum.estimatedPct ?? 0)}% das vendas usam o custo padrão. O resultado é estimativa até você informar o custo de cada produto.`] : []),
    ...(unpriced > 0 ? [`${plural(unpriced, 'item veio', 'itens vieram')} sem valor na planilha de vendas: a receita ${unpriced === 1 ? 'dele' : 'deles'} não está na conta.`] : []),
    ...(flex ? [`${plural(flex.sales, 'venda foi entregue', 'vendas foram entregues')} pelo Flex (${brl(flex.revenue)}). Quem paga o entregador é você, e a planilha não traz esse custo: informe em Outras taxas e custos.`] : []),
    ...(packaging === null ? ['Embalagem não informada: ela não está descontada em nenhum resultado.'] : []),
  ]
  return {
    status: sum.status, period, data_as_of: data.dataRange.vendas?.to ?? null, calculated_at: new Date().toISOString(), currency_code: 'BRL',
    history_from: data.dataRange.vendas?.from ?? null,
    headline, findings,
    coverage: {
      revenue_pct: m2(sum.coveragePct), estimated_pct: m2(sum.estimatedPct), revenue_total: m2(sum.revenue), revenue_known: m2(sum.covered.revenue),
      products_total: products.length, products_known: products.length - missing.length, products_to_50: to50, products_to_80: to80, ads_revenue_pct: m2(margins.account.coveragePct),
    },
    ...costFields(data.costs, period.to), ladder, ladder_scope: partial ? 'covered' : 'total', indicators, sensitivity,
    reserve: { pct: m2(reserve.pct), source: reserve.source },
    losing: { products: losing.length, amount: m2(lossSum) },
    how_to_read: [
      period.basis === 'vendas_e_ads' ? 'Sem período escolhido no topo, a conta usa os dias em que há vendas e Ads importados.' : 'A conta usa o período escolhido no topo.',
      'Canceladas e devolvidas ficam fora das vendas e do custo; se o produto não voltou para o estoque, essa perda não está aqui.',
      'Cada venda usa o custo e o imposto que valiam na data dela. Mudar o valor a partir de uma data não altera o passado.',
      'O ACOS de equilíbrio supõe que toda venda atribuída veio do anúncio. Parte dela aconteceria sem Ads, então trabalhe com folga.',
      'Lucro da operação é gerencial: não é o lucro contábil da empresa.',
    ],
  }
}

export type ProductQuery = { search?: string; show?: string; page?: number; pageSize?: number }
export function buildCostProducts(data: CostData, opts: Options & ProductQuery): Record<string, unknown> {
  const period = periodOf(data, opts)
  if (!period) return { status: 'unavailable', items: [], total: 0, filtered_total: 0, page: 1, page_size: 25 }
  const lines = data.salesLines.filter((l) => recognized(l) && l.order_date >= period.from && l.order_date <= period.to)
  const total = lines.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const adsRows = data.adsRows.filter((r) => periodFits(period.from, period.to, r.period_start, r.period_end))
  const spend = new Map<string, number>()
  for (const r of adsRows) spend.set(digits(r.ad_id), (spend.get(digits(r.ad_id)) ?? 0) + r.spend)
  // Anúncio com mais de um SKU: o gasto é do anúncio e não se divide, então o produto fica sem resultado depois dos Ads.
  const owners = new Map<string, Set<string>>()
  for (const l of lines) if (l.listing_id) owners.set(digits(l.listing_id), (owners.get(digits(l.listing_id)) ?? new Set()).add(keyOf(l.sku ?? '')))
  let acc = 0
  const rows = productsOf(lines).map((p) => ({ p, s: summarize(p.lines, data.costs) })).sort((a, b) => b.s.revenue - a.s.revenue || a.p.key.localeCompare(b.p.key)).map(({ p, s }) => {
    acc += s.revenue
    const last = p.lines.reduce((a, b) => (b.order_date > a.order_date ? b : a))
    const unit = data.costs.unitCost(last)
    const price = s.units > 0 ? s.revenue / s.units : null
    const pack = data.costs.packaging(last.order_date, last.sku)
    const room = s.units > 0 ? (s.payout - (s.tax ?? 0)) / s.units - (pack ?? 0) : null
    const shared = [...p.listings].some((id) => (owners.get(id)?.size ?? 0) > 1 && spend.has(id))
    const ads = adsRows.length === 0 || shared ? null : [...p.listings].reduce((sum, id) => sum + (spend.get(id) ?? 0), 0)
    const contribution = s.contribution
    const flag = !unit ? 'sem_custo' : s.goods === null ? 'vigencia' : price !== null && unit.value > price ? 'custo_acima_do_preco' : contribution !== null && contribution < 0 ? 'prejuizo' : contribution !== null && ads !== null && contribution < ads ? 'prejuizo_com_ads' : unit.origin === 'padrao' ? 'estimado' : contribution === null ? 'sem_imposto' : 'ok'
    return {
      key: p.key, kind: p.kind, title: p.title, listings: p.listings.size, units: Math.round(s.units), revenue: m2(s.revenue),
      share_pct: total > 0 ? m2((s.revenue / total) * 100) : null, cumulative_pct: total > 0 ? m2((acc / total) * 100) : null,
      average_price: m2(price), max_cost: m2(room), max_cost_after_tax: s.tax !== null,
      unit_cost: unit ? m2(unit.value) : null, cost_origin: unit?.origin ?? null, valid_from: unit?.valid_from ?? null,
      contribution: m2(contribution), margin_pct: contribution !== null && s.revenue > 0 ? m2((contribution / s.revenue) * 100) : null,
      ads_spend: m2(ads), after_ads: contribution !== null && ads !== null ? m2(contribution - ads) : null, flag,
    }
  })
  const fold = (v: string) => v.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const needle = fold(opts.search ?? '').trim()
  const groups: Record<string, (r: (typeof rows)[number]) => boolean> = {
    faltando: (r) => r.unit_cost === null || r.cost_origin === 'padrao' || r.flag === 'vigencia',
    prejuizo: (r) => ['prejuizo', 'prejuizo_com_ads', 'custo_acima_do_preco'].includes(r.flag),
    com_custo: (r) => r.cost_origin === 'sku' || r.cost_origin === 'anuncio',
  }
  const match = groups[opts.show ?? ''] ?? (() => true)
  const filtered = rows.filter((r) => match(r) && (!needle || fold(`${r.key} ${r.title ?? ''}`).includes(needle)))
  const pageSize = Math.max(1, Math.min(100, opts.pageSize ?? 25))
  const page = Math.max(1, opts.page ?? 1)
  return {
    status: 'ok', period, currency_code: 'BRL', calculated_at: new Date().toISOString(),
    counts: { todos: rows.length, ...Object.fromEntries(Object.entries(groups).map(([k, f]) => [k, rows.filter(f).length])) },
    total: rows.length, filtered_total: filtered.length, page, page_size: pageSize, has_more: page * pageSize < filtered.length,
    items: filtered.slice((page - 1) * pageSize, page * pageSize),
  }
}

/** Confere o que foi digitado antes de gravar. */
export function readCostValue(raw: unknown, label: string, max: number): string {
  const text = String(raw ?? '').trim()
  if (!/^\d{1,9}([.,]\d{1,4})?$/.test(text)) throw new Error(`${label}: informe um número, por exemplo 12,50.`)
  const n = Number(text.replace(',', '.'))
  if (n > max) throw new Error(`${label}: o valor precisa ser no máximo ${int(max)}.`)
  return n.toFixed(2)
}
export const isCostKey = (key: string) => key.trim().length > 0 && key.length <= 120
