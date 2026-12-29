import { brandKey, brandResolver } from './brands'
import type { CatalogProduct } from './catalogStore'
import { commercialDates } from './commercialDates'
import { adsMargins, digits, recognized, shiftDay, type AdsMargins, type CostData } from './costs'
import type { StoreSnapshot } from './mlAnalytics'
import { buildAdsReadiness } from './strategy'

/**
 * Onde colocar a verba de uma marca, anúncio por anúncio (docs/contracts/brand_allocation.md). O Mercado Livre só aceita
 * orçamento por campanha: o valor por anúncio é a participação desejada, executada tirando, incluindo ou separando anúncios.
 */
export const RULES = {
  /** Janela dos fatos de Ads usados para avaliar o retorno. */
  ads_days: 92,
  /** O ritmo atual sai dos períodos mais recentes até somar este mínimo de dias. */
  pace_days: 21,
  sales_weeks: 12,
  /** Pedidos esperados na conversão da marca para o resultado do anúncio valer como prova. */
  proof_orders: 3,
  /** Vendas orgânicas em 12 semanas: o sinal que melhor antecipou retorno nos testes com a conta. */
  strong_organic: 10,
  scale_step: 1.25,
  scale_max: 2,
  reduce_step: 0.8,
  low_stock_days: 14,
  month_days: 30,
  max_tests: 10,
  /** Campanha própria com menos que isto por dia não compra cliques suficientes para ser medida. */
  min_campaign_day: 10,
  /** Teste às cegas: tamanho mínimo do período e reamostras do intervalo de 80%. */
  min_period_days: 20,
  rounds: 300,
} as const

export type Role = 'escalar' | 'manter' | 'testar' | 'arrumar' | 'reduzir' | 'tirar' | 'repor'
export const ROLE: Record<Role, { label: string; help: string }> = {
  escalar: { label: 'Escalar', help: 'Já vende bem sem Ads: recebe aumento primeiro.' },
  manter: { label: 'Manter', help: 'Dentro do esperado ou com pouco dado: fica no ritmo atual.' },
  testar: { label: 'Testar', help: 'Vende com frequência e está sem Ads: entra com verba pequena e prazo.' },
  arrumar: { label: 'Arrumar antes', help: 'Tem algo reprovado no anúncio: não recebe aumento até corrigir.' },
  reduzir: { label: 'Reduzir', help: 'Retorno abaixo da marca, com cliques suficientes para confiar: corte de 20%, não retirada.' },
  tirar: { label: 'Tirar dos Ads', help: 'A margem não paga o clique.' },
  repor: { label: 'Repor estoque', help: 'Sem estoque: clicar aqui é jogar verba fora.' },
}
const STOCK_MAX_AGE = 30
/** Estoque e marca por SKU, da captura mais nova: informado à mão, cadastro do ERP ou Top vendas. No mesmo dia o relatório vale mais que o digitado. Captura com mais de 30 dias não vale como estoque. */
export function stockIndex(products: ReadonlyArray<Pick<CatalogProduct, 'internalSku' | 'ean' | 'aliases' | 'brand' | 'erpStock' | 'meliFullStock' | 'capturedAt'>>, top: ReadonlyArray<{ sku: string; stock: number | null; captured_on: string }>, asOf: string, manual: ReadonlyArray<{ sku: string; quantity: number; observed_on: string }> = []): StockMap {
  const out = new Map<string, StockInfo>()
  const fresh = (day: string) => day >= shiftDay(asOf, -STOCK_MAX_AGE)
  for (const p of products) {
    const day = p.capturedAt.slice(0, 10)
    const any = p.erpStock !== null || p.meliFullStock !== null
    // Saldo negativo é ajuste pendente do ERP, não produto disponível.
    const stock = any && fresh(day) ? Math.max(0, p.erpStock ?? 0) + Math.max(0, p.meliFullStock ?? 0) : null
    // Um só registro para o código e os apelidos dele: a venda em qualquer um baixa o mesmo saldo.
    const info: StockInfo = { stock, brand: p.brand, day, source: 'cadastro' }
    for (const k of [p.internalSku, p.ean, ...p.aliases]) if (k) out.set(skuKey(k), info)
  }
  for (const t of top) {
    if (t.stock === null || !fresh(t.captured_on)) continue
    const old = out.get(skuKey(t.sku))
    if (!old || old.stock === null || (old.day ?? '') < t.captured_on) out.set(skuKey(t.sku), { stock: Math.max(0, t.stock), brand: old?.brand ?? null, day: t.captured_on, source: 'top_vendas' })
  }
  for (const m of manual) {
    if (!fresh(m.observed_on)) continue
    const old = out.get(skuKey(m.sku))
    if (!old || old.stock === null || (old.day ?? '') < m.observed_on) out.set(skuKey(m.sku), { stock: m.quantity, brand: old?.brand ?? null, day: m.observed_on, source: 'manual' })
  }
  return out
}

type Fact = { spend: number; revenue: number; direct: number | null; clicks: number; impressions: number; orders: number }
export type Listing = Fact & {
  id: string; title: string | null; campaign: string | null; brand: string | null
  paceDay: number; sold: number; organic: number; weeks: number; sales: number; adSales: number; unitsDay: number
  breakEven: number | null; estimated: boolean; fails: string[]; group: string | null; active: boolean | null; stock: number | null; noStock: boolean
}
export type BrandBase = { roas: number | null; conversion: number | null; cpc: number | null }
/** `counted`: o que foi contado; `stock`: o que resta na data dos dados. */
export type StockInfo = { stock: number | null; counted?: number | null; brand: string | null; day?: string; source?: 'manual' | 'cadastro' | 'top_vendas' }
export type StockMap = ReadonlyMap<string, StockInfo>
export type Data = StoreSnapshot & CostData

const m2 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? null : n.toFixed(2))
const pt = (n: number, places = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const div = (a: number, b: number) => (b > 0 ? a / b : null)
const skuKey = (s: string | null | undefined) => (s ?? '').trim().toUpperCase()

/** Marca pela campanha; sem ela, ou com duas marcas em disputa, pela do cadastro. */
function brandIndex(data: StoreSnapshot, stock: StockMap): (id: string) => string | null {
  const resolver = brandResolver(data)
  const known = new Map(data.adsRows.flatMap((r) => { const b = resolver.campaign(r.campaign); return b ? [[brandKey(b), b] as const] : [] }))
  const bySku = new Map<string, Set<string>>()
  for (const l of data.salesLines) {
    const brand = stock.get(skuKey(l.sku))?.brand
    if (!l.listing_id || !brand) continue
    const key = digits(l.listing_id)
    bySku.set(key, (bySku.get(key) ?? new Set()).add(known.get(brandKey(brand)) ?? brand))
  }
  return (id) => {
    const cat = bySku.get(id)
    return resolver.listing(id).brand ?? (cat?.size === 1 ? [...cat][0] : null)
  }
}

/** Tudo o que se sabe de cada anúncio até `asOf`. `blind` ignora o retrato das publicações, que é do ano todo e vazaria o futuro. */
export function collect(data: Data, asOf: string, stock: StockMap, margins: AdsMargins | null, blind = false): { listings: Listing[]; pace: { from: string; to: string; days: number } | null; window: { from: string; to: string } | null } {
  const facts = data.adsRows.filter((r) => r.period_end <= asOf && r.period_end > shiftDay(asOf, -RULES.ads_days))
  const periods = [...new Map(facts.map((r) => [`${r.period_start}|${r.period_end}`, { from: r.period_start, to: r.period_end }])).values()].sort((a, b) => b.to.localeCompare(a.to))
  const dayset = new Set<string>()
  let paceFrom: string | null = null
  for (const p of periods) {
    if (dayset.size >= RULES.pace_days) break
    for (let d = p.from; d <= p.to; d = shiftDay(d, 1)) dayset.add(d)
    paceFrom = p.from
  }
  const paceTo = periods[0]?.to ?? null
  const brandOf = brandIndex(data, stock)
  const map = new Map<string, Listing & { last: string; lastSpend: number }>()
  const get = (raw: string, title: string | null) => {
    const id = digits(raw)
    let l = map.get(id)
    if (!l) {
      l = { id, title, campaign: null, brand: brandOf(id), spend: 0, revenue: 0, direct: 0, clicks: 0, impressions: 0, orders: 0, paceDay: 0, sold: 0, organic: 0, weeks: 0, sales: 0, adSales: 0, unitsDay: 0,
        breakEven: null, estimated: false, fails: [], group: null, active: null, stock: null, noStock: false, last: '', lastSpend: -1 }
      map.set(id, l)
    }
    l.title ??= title
    return l
  }
  for (const r of facts) {
    const l = get(r.ad_id, r.title)
    l.spend += r.spend
    l.revenue += r.attributed_revenue
    l.direct = l.direct === null || r.direct_revenue === null ? null : l.direct + r.direct_revenue
    l.clicks += r.clicks
    l.impressions += r.impressions
    l.orders += r.total_orders ?? 0
    if (paceFrom && r.period_start >= paceFrom) l.paceDay += r.spend / dayset.size
    // Anúncio pode ter mudado de campanha: vale a do período mais novo e, nele, a que mais gastou.
    if (r.period_end > l.last || (r.period_end === l.last && r.spend > l.lastSpend)) { l.campaign = r.campaign; l.last = r.period_end; l.lastSpend = r.spend }
  }
  if (!blind) for (const r of data.adsIdleRows) { const l = get(r.ad_id, r.title); l.campaign ??= r.campaign }
  const salesEnd = data.dataRange.vendas && data.dataRange.vendas.to < asOf ? data.dataRange.vendas.to : asOf
  const start = shiftDay(salesEnd, 1 - RULES.sales_weeks * 7)
  const weeks = new Map<string, Set<number>>()
  const skus = new Map<string, Set<string>>()
  for (const s of data.salesLines) {
    if (!s.listing_id || s.order_date < start || s.order_date > salesEnd || !recognized(s)) continue
    const l = get(s.listing_id, s.title)
    l.sold += 1
    l.sales += s.line_amount ?? 0
    l.unitsDay += (s.units ?? 0) / (RULES.sales_weeks * 7)
    if (s.ad_sale === true) l.adSales += s.line_amount ?? 0
    else if (s.ad_sale === false) l.organic += 1
    const w = Math.floor((Date.parse(s.order_date) - Date.parse(start)) / 604_800_000)
    weeks.set(l.id, (weeks.get(l.id) ?? new Set()).add(w))
    if (s.sku) skus.set(l.id, (skus.get(l.id) ?? new Set()).add(skuKey(s.sku)))
  }
  const ready = blind ? null : new Map(((buildAdsReadiness(data, { all: true }).items ?? []) as Array<{ listing_id: string; group: string; checks: Array<{ id: string; label: string; answer: string }> }>).map((i) => [digits(i.listing_id), i]))
  const perfStatus = new Map(blind ? [] : data.listingPerfRows.map((r) => [digits(r.listing_id), r.status]))
  for (const l of map.values()) {
    l.weeks = weeks.get(l.id)?.size ?? 0
    const m = margins?.listings.get(l.id)
    l.breakEven = m?.breakEven ?? null
    l.estimated = m?.estimated ?? false
    const item = ready?.get(l.id)
    l.group = item?.group ?? null
    // Qualidade "Básica" é igual em quase toda a conta: não separa anúncio bom de ruim.
    l.fails = (item?.checks ?? []).filter((c) => c.answer === 'nao' && c.id !== 'qualidade' && c.id !== 'historico').map((c) => c.label)
    l.noStock = (item?.checks ?? []).some((c) => c.id === 'estoque' && c.answer === 'nao')
    const st = perfStatus.get(l.id)
    l.active = st ? /^ativ/i.test(st) : null
    // Um anúncio pode vender vários SKUs: só há estoque conhecido se todos têm.
    const known = [...(skus.get(l.id) ?? [])].map((k) => stock.get(k)?.stock ?? null)
    l.stock = known.length > 0 && known.every((s) => s !== null) ? known.reduce<number>((t, s) => t + Math.max(0, s!), 0) : null
  }
  return { listings: [...map.values()], pace: paceFrom && paceTo ? { from: paceFrom, to: paceTo, days: dayset.size } : null, window: periods.length ? { from: periods.at(-1)!.from, to: paceTo! } : null }
}

export function baseOf(listings: readonly Listing[]): BrandBase {
  const t = listings.reduce((s, l) => ({ spend: s.spend + l.spend, revenue: s.revenue + l.revenue, clicks: s.clicks + l.clicks, orders: s.orders + l.orders }), { spend: 0, revenue: 0, clicks: 0, orders: 0 })
  return { roas: div(t.revenue, t.spend), conversion: div(t.orders, t.clicks), cpc: div(t.spend, t.clicks) }
}

/** ROAS do anúncio puxado para o da marca enquanto há pouco gasto: 1 venda em 5 cliques não é ROAS de 80. */
export function steadyRoas(l: Fact, base: BrandBase): number | null {
  if (base.roas === null) return null
  const k = base.conversion && base.cpc ? (RULES.proof_orders / base.conversion) * base.cpc : 0
  return (l.revenue + k * base.roas) / (l.spend + k || 1)
}

export function classify(l: Listing, base: BrandBase): { role: Role; reason: string; proven: boolean } {
  const expected = base.conversion === null ? 0 : l.clicks * base.conversion
  const proven = expected >= RULES.proof_orders || l.orders >= RULES.proof_orders
  const roas = div(l.revenue, l.spend)
  const floor = l.breakEven !== null && l.breakEven > 0 ? 100 / l.breakEven : null
  const x = (n: number) => `${pt(n, 1)}x`
  const say = (role: Role, reason: string) => ({ role, reason, proven })
  const organic = `${l.organic} ${l.organic === 1 ? 'venda orgânica' : 'vendas orgânicas'} em ${RULES.sales_weeks} semanas (vendeu em ${l.weeks})`
  if (l.noStock || l.stock === 0) return say('repor', l.noStock ? 'Você marcou este anúncio sem estoque.' : 'O cadastro mostra estoque zerado.')
  // Custo estimado serve de alerta, não de sentença.
  const loses = (reason: string) => (l.estimated ? say('reduzir', `${reason} O custo é estimado: confirme antes de tirar.`) : say('tirar', reason))
  if (l.breakEven !== null && l.breakEven <= 0) return loses('O produto não deixa margem antes dos Ads: qualquer clique vira prejuízo.')
  // Exige as duas leituras abaixo do equilíbrio: a do anúncio e a já puxada para a média da marca.
  if (proven && roas !== null && floor !== null && roas < floor && (steadyRoas(l, base) ?? 0) < floor) return loses(`ROAS de ${x(roas)}, abaixo do equilíbrio de ${x(floor)}.`)
  const strong = l.organic >= RULES.strong_organic
  // Venda sem Ads somada a ROAS comprovado foi o grupo que mais rendeu nos testes: a conversão média do ano não o barra.
  const beats = strong && proven && l.paceDay > 0 && roas !== null && base.roas !== null && roas >= base.roas
  if (l.fails.some((f) => !beats || !/convers/i.test(f)) && (l.paceDay > 0 || strong)) return say('arrumar', `Reprovado em: ${l.fails.join(', ').toLowerCase()}.`)
  const cover = l.stock !== null && l.unitsDay > 0 ? l.stock / l.unitsDay : null
  if (cover !== null && cover < RULES.low_stock_days) return say('manter', `Estoque para ${pt(cover)} dias: não acelere antes de repor.`)
  if (l.paceDay <= 0) return strong ? say('testar', `${organic} e nenhum gasto recente em Ads.`) : say('manter', 'Sem gasto recente.')
  if (strong) return say('escalar', `${organic}${roas !== null && l.orders > 0 ? `, com ROAS de ${x(roas)}` : ''}.`)
  if (proven && l.orders === 0) return say('reduzir', `${l.clicks} cliques sem venda; na conversão da marca seriam cerca de ${pt(expected)} pedidos. Confira preço, foto e avaliação.`)
  if (proven && roas !== null && base.roas !== null && roas < base.roas) return say('reduzir', `ROAS de ${x(roas)} em ${l.orders} pedidos, contra ${x(base.roas)} da marca.`)
  if (proven) return say('manter', `ROAS de ${x(roas ?? 0)}, acima da marca, mas com só ${l.organic} ${l.organic === 1 ? 'venda orgânica' : 'vendas orgânicas'} em ${RULES.sales_weeks} semanas. Isso não basta para acelerar.`)
  return say('manter', `${pt(l.clicks)} ${l.clicks === 1 ? 'clique' : 'cliques'}: ainda não dá para julgar.`)
}

// --- Teste às cegas: o que, no período anterior, antecipou o retorno do seguinte ---

type Later = { spend: number; revenue: number }
const SIGNALS: Array<{ id: string; label: string; test: (l: Listing, b: BrandBase, proven: boolean) => boolean }> = [
  { id: 'organico', label: `Já vendia sem Ads (${RULES.strong_organic} ou mais vendas orgânicas)`, test: (l) => l.organic >= RULES.strong_organic },
  { id: 'roas_alto', label: 'ROAS acima da marca, mas pouca venda orgânica', test: (l, b, p) => p && l.organic < RULES.strong_organic && l.spend > 0 && l.revenue / l.spend >= (b.roas ?? 0) },
  { id: 'roas_baixo', label: 'ROAS abaixo da marca, com cliques suficientes', test: (l, b, p) => p && l.orders > 0 && l.revenue / l.spend < (b.roas ?? 0) },
  { id: 'cliques_sem_venda', label: 'Muitos cliques sem venda', test: (l, _b, p) => p && l.orders === 0 },
  { id: 'poucos_cliques', label: 'Poucos cliques sem venda', test: (l, _b, p) => !p && l.clicks > 0 && l.orders === 0 },
]
function random(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

type Evidence = { tests: Array<{ from: string; to: string }>; signals: Array<{ id: string; label: string; verdict: 'melhor' | 'pior' | 'nao_sustenta' | 'sem_base'; spend_pct: string | null; results: Array<{ index: string | null; low: string | null; high: string | null; listings: number }> }> }
let memo: { key: string; value: Evidence } | null = null
/** Só muda quando entra ou sai planilha de Ads ou de vendas. */
export function evidence(data: Data): Evidence {
  const key = [data.version, data.adsRows.length, data.salesLines.length, ...data.activeBatches.map((b) => b.batch_id)].join('|')
  if (memo?.key !== key) memo = { key, value: runEvidence(data) }
  return memo.value
}
function runEvidence(data: Data): Evidence {
  const periods = [...new Map(data.adsRows.map((r) => [`${r.period_start}|${r.period_end}`, { from: r.period_start, to: r.period_end }])).values()].sort((a, b) => a.from.localeCompare(b.from))
  const days = (p: { from: string; to: string }) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86_400_000) + 1
  const sales = data.dataRange.vendas
  // Janelas de 90 dias quebram o mês em pedaços: basta ter dias de Ads suficientes logo antes, em quantos pedaços vierem.
  const before = (p: { from: string }) => periods.filter((q) => q.to < p.from && q.from >= shiftDay(p.from, -62)).reduce((t, q) => t + days(q), 0)
  const tests = periods.filter((p) => days(p) >= RULES.min_period_days && before(p) >= RULES.min_period_days && sales !== null && sales.from <= shiftDay(p.from, -RULES.sales_weeks * 7) && sales.to >= shiftDay(p.from, -1)).slice(-6)
  const all = SIGNALS.map(() => [] as Array<{ index: number | null; low: number | null; high: number | null; listings: number; spend: number; total: number }>)
  for (const p of tests) {
    const { listings } = collect(data, shiftDay(p.from, -1), new Map(), null, true)
    const later = new Map<string, Later>()
    for (const r of data.adsRows) {
      if (r.period_start !== p.from || r.period_end !== p.to) continue
      const e = later.get(digits(r.ad_id)) ?? { spend: 0, revenue: 0 }
      e.spend += r.spend
      e.revenue += r.attributed_revenue
      later.set(digits(r.ad_id), e)
    }
    // O retorno é comparado com o da própria marca no mesmo período: tira o efeito de Natal e de mistura de marcas.
    const groups = new Map<string, Listing[]>()
    for (const l of listings) groups.set(l.brand ?? '', [...(groups.get(l.brand ?? '') ?? []), l])
    const picked = SIGNALS.map(() => [] as Array<{ revenue: number; expected: number; spend: number }>)
    let total = 0
    for (const own of groups.values()) {
      const base = baseOf(own)
      const sum = own.reduce((t, l) => ({ spend: t.spend + (later.get(l.id)?.spend ?? 0), revenue: t.revenue + (later.get(l.id)?.revenue ?? 0) }), { spend: 0, revenue: 0 })
      total += sum.spend
      if (sum.spend <= 0 || sum.revenue <= 0) continue
      for (const l of own) {
        const y = later.get(l.id)
        if (!y || y.spend <= 0) continue
        const proven = l.orders >= RULES.proof_orders || l.clicks * (base.conversion ?? 0) >= RULES.proof_orders
        SIGNALS.forEach((s, i) => { if (s.test(l, base, proven)) picked[i].push({ revenue: y.revenue, spend: y.spend, expected: y.spend * (sum.revenue / sum.spend) }) })
      }
    }
    const rnd = random(20261229)
    const index = (list: Array<{ revenue: number; expected: number }>) => { let r = 0; let e = 0; for (const q of list) { r += q.revenue; e += q.expected } return div(r, e) }
    picked.forEach((list, i) => {
      const boot = list.length < 5 ? [] : Array.from({ length: RULES.rounds }, () => index(list.map(() => list[Math.floor(rnd() * list.length)])) ?? 0).sort((a, b) => a - b)
      all[i].push({ index: index(list), low: boot[Math.floor(boot.length * 0.1)] ?? null, high: boot[Math.floor(boot.length * 0.9)] ?? null, listings: list.length, spend: list.reduce((t, q) => t + q.spend, 0), total })
    })
  }
  return {
    tests,
    signals: SIGNALS.map((s, i) => {
      const r = all[i]
      const ok = r.length >= 2 && r.every((t) => t.low !== null)
      const last = r.at(-1)
      return {
        id: s.id, label: s.label, spend_pct: last ? m2(div(last.spend * 100, last.total)) : null,
        verdict: !ok ? 'sem_base' as const : r.every((t) => t.low! > 1) ? 'melhor' as const : r.every((t) => t.high! < 1) ? 'pior' as const : 'nao_sustenta' as const,
        results: r.map((t) => ({ index: m2(t.index), low: m2(t.low), high: m2(t.high), listings: t.listings })),
      }
    }),
  }
}

// --- Distribuição ---

type Line = Listing & { role: Role; reason: string; proven: boolean; now: number; want: number; amount: number; queued: boolean }
const ORDER: Record<Role, number> = { escalar: 0, testar: 1, manter: 2, arrumar: 3, reduzir: 4, repor: 5, tirar: 6 }

/** Reparte a verba de 30 dias. Quem não tem evidência não recebe aumento só porque sobrou dinheiro. */
export function distribute(listings: readonly Listing[], base: BrandBase, budget: number, reserve: number): { lines: Line[]; leftover: number; test: number | null } {
  const D = RULES.month_days
  // Verba de teste: cliques para esperar 3 pedidos na conversão da marca.
  const test = base.conversion && base.cpc ? (RULES.proof_orders / base.conversion) * base.cpc : null
  const lines: Line[] = listings.map((l) => {
    const c = classify(l, base)
    const now = l.paceDay * D
    const want = c.role === 'escalar' ? Math.max(now * RULES.scale_step, test ?? 0) : c.role === 'testar' ? test ?? 0 : c.role === 'reduzir' ? now * RULES.reduce_step : c.role === 'tirar' || c.role === 'repor' ? 0 : now
    return { ...l, ...c, now, want, amount: 0, queued: false }
  })
  lines.sort((a, b) => ORDER[a.role] - ORDER[b.role] || Number(b.proven) - Number(a.proven) || b.organic - a.organic || b.now - a.now || a.id.localeCompare(b.id))
  let tests = 0
  for (const l of lines) if (l.role === 'testar' && ++tests > RULES.max_tests) { l.queued = true; l.want = 0 }
  let left = Math.max(0, budget - reserve)
  // Primeiro o ritmo de cada um, na ordem de evidência; aumento só com o que sobra. Assim nenhum corte passa do combinado para pagar aumento.
  for (const l of lines) {
    l.amount = Math.min(l.want, l.now, left)
    left -= l.amount
  }
  for (const l of lines) {
    const more = Math.min(Math.max(0, l.want - l.now), left)
    l.amount += more
    left -= more
  }
  // O que sobra acelera só quem já vende sem Ads, até o dobro do ritmo ou uma verba de teste, o que for maior.
  const scale = lines.filter((l) => l.role === 'escalar')
  const roomOf = (l: Line) => Math.max(0, Math.max(l.now * RULES.scale_max, test ?? 0) - l.amount)
  const room = scale.reduce((t, l) => t + roomOf(l), 0)
  const give = Math.min(left, room)
  if (give > 0) for (const l of scale) l.amount += (roomOf(l) / room) * give
  return { lines, leftover: left - give, test }
}

export type AllocationOptions = {
  brand?: string | null; budget?: number | null; to?: string | null; role?: string; search?: string; page?: number; pageSize?: number
  budgetOf: (brand: string) => number | null; stock: StockMap
}

export function buildBrandAllocation(data: Data, opts: AllocationOptions): Record<string, unknown> {
  const rows = data.adsRows.filter((r) => !opts.to || r.period_end <= opts.to)
  if (rows.length === 0) return { status: 'unavailable', reason: 'Importe o relatório de Anúncios patrocinados: é ele que diz quanto cada anúncio gastou.' }
  const asOf = rows.reduce((m, r) => (r.period_end > m ? r.period_end : m), '')
  const { listings, pace, window } = collect(data, asOf, opts.stock, adsMargins(data))
  const byBrand = new Map<string, Listing[]>()
  const names = new Map<string, string>()
  for (const l of listings) {
    const key = l.brand ? brandKey(l.brand) : ''
    if (l.brand) names.set(key, l.brand)
    byBrand.set(key, [...(byBrand.get(key) ?? []), l])
  }
  const D = RULES.month_days
  const summary = new Map<string, { spend: number; days: Set<string>; limit: number | null; status: string | null; last: string }>()
  for (const r of data.campaignSummaryRows) {
    if (r.week_to > asOf) continue
    const e = summary.get(r.campaign) ?? { spend: 0, days: new Set<string>(), limit: null, status: null, last: '' }
    if (r.week_to >= e.last) { e.last = r.week_to; e.limit = r.daily_budget; e.status = r.status }
    if (pace && r.week_from >= pace.from && r.week_to <= pace.to) {
      e.spend += r.spend
      for (let d = r.week_from; d <= r.week_to; d = shiftDay(d, 1)) e.days.add(d)
    }
    summary.set(r.campaign, e)
  }
  const usable = (own: readonly Listing[]) => own.filter((l) => (l.active !== false || l.paceDay > 0) && (l.paceDay > 0 || l.organic >= RULES.strong_organic))
  const strongShare = (lines: ReadonlyArray<{ organic: number }>, f: (i: number) => number) => {
    const all = lines.reduce((t, _l, i) => t + f(i), 0)
    return div(lines.reduce((t, l, i) => t + (l.organic >= RULES.strong_organic ? f(i) : 0), 0) * 100, all)
  }
  const campaignBrand = brandResolver(data).campaign
  const reserveOf = (key: string, own: readonly Listing[]) => [...summary].filter(([c]) => { const b = campaignBrand(c); return b !== null && brandKey(b) === key }).reduce((t, [c, e]) => {
    const detailed = own.filter((l) => l.campaign === c).reduce((s, l) => s + l.paceDay, 0)
    return t + Math.max(0, (div(e.spend, e.days.size) ?? 0) - detailed) * D
  }, 0)
  const brands = [...byBrand].filter(([key]) => key !== '').map(([key, own]) => {
    const live = usable(own)
    const now = own.reduce((t, l) => t + l.paceDay, 0) * D
    const reserve = reserveOf(key, own)
    const name = names.get(key)!
    const base = baseOf(own)
    const sales = own.reduce((t, l) => t + l.sales, 0)
    const roles = live.map((l) => classify(l, base).role)
    const limits = [...summary].filter(([c, e]) => { const b = campaignBrand(c); return b !== null && brandKey(b) === key && e.limit !== null && !/^paus|inativ/i.test(e.status ?? '') })
    return {
      brand: name, budget: m2(opts.budgetOf(name)), pace_month: m2(now + reserve), limit_month: limits.length ? m2(limits.reduce((t, [, e]) => t + e.limit!, 0) * D) : null,
      roas: m2(base.roas), sales: m2(sales), ads_share_pct: m2(div(own.reduce((t, l) => t + l.adSales, 0) * 100, sales)), strong_share_pct: m2(strongShare(own, (i) => own[i].paceDay)),
      scale: roles.filter((r) => r === 'escalar').length, test: roles.filter((r) => r === 'testar').length, fix: roles.filter((r) => r === 'arrumar').length, cut: roles.filter((r) => r === 'tirar' || r === 'repor' || r === 'reduzir').length,
    }
  }).filter((b) => Number(b.pace_month) > 0 || b.test > 0 || b.budget !== null).sort((a, b) => Number(b.pace_month) - Number(a.pace_month) || a.brand.localeCompare(b.brand))
  if (brands.length === 0) return { status: 'unavailable', reason: 'Nenhuma campanha tem a marca no nome, como "Marca [A]". Sem isso o app não sabe de quem é cada anúncio.' }
  const chosen = brands.find((b) => brandKey(b.brand) === brandKey(opts.brand ?? '')) ?? brands[0]
  const key = brandKey(chosen.brand)
  const own = byBrand.get(key)!
  const base = baseOf(own)
  const reserve = reserveOf(key, own)
  const saved = opts.budgetOf(chosen.brand)
  const live = usable(own)
  // Sem verba definida, reparte o mesmo dinheiro que já é gasto.
  const pace30 = live.reduce((t, l) => t + l.paceDay, 0) * D + reserve
  const budget = opts.budget ?? saved ?? pace30
  const source = opts.budget !== null && opts.budget !== undefined ? 'simulada' : saved !== null ? 'regra' : 'ritmo'
  const { lines, leftover, test } = distribute(live, base, budget, reserve)
  const now = lines.reduce((t, l) => t + l.now, 0)
  const planned = lines.reduce((t, l) => t + l.amount, 0)
  const roles = (Object.keys(ROLE) as Role[]).map((id) => {
    const of = lines.filter((l) => l.role === id)
    return { id, ...ROLE[id], listings: of.length, now: m2(of.reduce((t, l) => t + l.now, 0)), amount: m2(of.reduce((t, l) => t + l.amount, 0)) }
  }).filter((r) => r.listings > 0)
  const strongNow = strongShare(lines, (i) => lines[i].now)
  const strongNext = strongShare(lines, (i) => lines[i].amount)
  const used = [...new Set(lines.map((l) => l.campaign).filter((c): c is string => c !== null))]
  const campaigns = used.map((c) => {
    const of = lines.filter((l) => l.campaign === c)
    const e = summary.get(c)
    const shared = campaignBrand(c) === null
    return {
      campaign: c, shared, limit_day: m2(e?.limit ?? null), now_day: m2(of.reduce((t, l) => t + l.now, 0) / D), want_day: m2(of.reduce((t, l) => t + l.amount, 0) / D),
      strong_share_pct: m2(strongShare(of, (i) => of[i].now)), listings: of.filter((l) => l.now > 0).length,
      remove: of.filter((l) => l.role === 'tirar' || l.role === 'repor').length, fix: of.filter((l) => l.role === 'arrumar').length, scale: of.filter((l) => l.role === 'escalar').length,
    }
  }).filter((c) => Number(c.now_day) > 0 || c.scale > 0).sort((a, b) => Number(b.now_day) - Number(a.now_day) || a.campaign.localeCompare(b.campaign))
  const missing = lines.reduce((t, l) => t + l.want, 0) - planned
  const drivers = lines.filter((l) => l.amount > 0 && (l.role === 'escalar' || l.role === 'testar'))
  const mixed = drivers.filter((l) => Number(campaigns.find((c) => c.campaign === l.campaign)?.strong_share_pct ?? 0) < 60)
  const dedicatedDay = mixed.reduce((t, l) => t + l.amount, 0) / D
  const dedicated = mixed.length < 2 || dedicatedDay < RULES.min_campaign_day ? null : { listings: mixed.length, campaigns: new Set(mixed.map((l) => l.campaign).filter(Boolean)).size, day: m2(dedicatedDay) }
  const unproven = lines.filter((l) => l.role === 'manter' && !l.proven && l.now > 0)
  const unprovenPct = div(unproven.reduce((t, l) => t + l.now, 0) * 100, now)
  const scale = roles.find((r) => r.id === 'escalar')
  const broken = roles.find((r) => r.id === 'arrumar')
  const brokenPct = broken ? div(Number(broken.now) * 100, now) : null
  const tests = lines.filter((l) => l.role === 'testar')
  const proof = evidence(data)
  const organicWins = proof.signals.find((s) => s.id === 'organico')?.verdict === 'melhor'
  const needle = (opts.search ?? '').trim().toLowerCase()
  const filtered = lines.filter((l) => (!opts.role || l.role === opts.role) && (!needle || (l.title ?? '').toLowerCase().includes(needle) || (digits(needle) !== '' && l.id.includes(digits(needle)))))
  const pageSize = Math.max(1, Math.min(100, opts.pageSize ?? 25))
  const page = Math.max(1, opts.page ?? 1)
  const costed = lines.some((l) => l.breakEven !== null)
  const stocked = lines.filter((l) => l.stock !== null || l.noStock).length
  return {
    status: 'ok', brand: chosen.brand, brands, data_as_of: asOf, calculated_at: new Date().toISOString(), currency_code: 'BRL', window, pace, rules: RULES,
    budget: { amount: m2(budget), saved: m2(saved), source, now: m2(now + reserve), planned: m2(planned + Math.min(reserve, budget)), reserve: m2(reserve), leftover: m2(leftover), missing: m2(Math.max(0, missing)), test: m2(test) },
    headline: strongNow === null ? `${chosen.brand} não teve gasto detalhado por anúncio no período.`
      : `${strongNow < 40 ? 'Só ' : ''}${pt(strongNow)}% do gasto da ${chosen.brand} vai para anúncios que já vendem sem Ads.`,
    findings: [
      ...(organicWins ? [`Anúncio com ${RULES.strong_organic} ou mais vendas orgânicas em ${RULES.sales_weeks} semanas rendeu mais que a média da própria marca nos ${proof.tests.length} períodos testados às cegas. É o critério que decide quem recebe primeiro.`] : [`O critério de prioridade é ter ${RULES.strong_organic} ou mais vendas orgânicas em ${RULES.sales_weeks} semanas. Com os períodos importados ainda não dá para confirmar que ele antecipa retorno na sua conta.`]),
      ...(brokenPct !== null && brokenPct >= 20 ? [`${pt(brokenPct)}% do gasto está em ${broken!.listings} anúncios com algo reprovado, quase sempre a conversão. O app não aumenta verba ali até corrigir. Esse retrato é do ano todo, então não deu para testar se ele antecipa retorno.`] : []),
      ...(unprovenPct !== null && unprovenPct >= 30 ? [`${pt(unprovenPct)}% do gasto está espalhado em ${pt(unproven.length)} anúncios com cliques de menos para julgar. A verba compra pouca informação de cada um.`] : []),
      ...(leftover > 1 ? [`${brl(leftover)} da verba ficam sem destino: não há anúncio com evidência para receber mais. Guarde como reserva em vez de forçar.`] : []),
      ...(budget < pace30 - 1 ? ['A verba é menor que o gasto atual. O corte começa por quem tem menos evidência.'] : missing > 1 ? [`Faltam ${brl(missing)} em 30 dias para dar o aumento dos anúncios fortes e pagar os testes sem tirar de quem já funciona.`] : []),
      ...(tests.length > RULES.max_tests ? [`${tests.length} anúncios que vendem sozinhos estão sem Ads. Teste ${RULES.max_tests} por vez, com ${brl(test ?? 0)} cada.`] : tests.length > 0 ? [`${tests.length} ${tests.length === 1 ? 'anúncio que vende sozinho está' : 'anúncios que vendem sozinhos estão'} sem Ads. Um teste que dê para julgar custa ${brl(test ?? 0)}${tests.length === 1 ? '' : ' cada'}.`] : []),
      ...(scale && strongNext !== null && strongNow !== null && strongNext - strongNow >= 1 ? [`A distribuição leva essa parcela de ${pt(strongNow)}% para ${pt(strongNext)}%.`] : []),
    ],
    gaps: [
      ...(pace ? commercialDates(pace.from, pace.to).slice(0, 1).map((d) => ({ id: 'data', text: `O ritmo atual inclui ${d.label}. Fora da data, o gasto e a venda tendem a ser outros: confira a distribuição com o próximo relatório.`, view: null })) : []),
      ...(costed ? [] : [{ id: 'custo', text: 'Sem custo, o app não sabe qual anúncio dá prejuízo e não manda tirar nenhum por margem.', view: 'costs' }]),
      ...(stocked === 0 ? [{ id: 'estoque', text: 'Sem estoque importado, nenhum anúncio é barrado por falta de produto.', view: 'catalog' }] : []),
    ],
    roles, campaigns, dedicated, evidence: proof, strong: { now_pct: m2(strongNow), next_pct: m2(strongNext) },
    unbranded: { listings: (byBrand.get('') ?? []).filter((l) => l.paceDay > 0).length, now: m2((byBrand.get('') ?? []).reduce((t, l) => t + l.paceDay, 0) * D) },
    items: filtered.slice((page - 1) * pageSize, page * pageSize).map((l) => ({
      listing_id: l.id, title: l.title, campaign: l.campaign, role: l.role, role_label: ROLE[l.role].label, reason: l.reason, queued: l.queued,
      now: m2(l.now), amount: m2(l.amount), clicks: l.clicks, orders: l.orders, roas: m2(div(l.revenue, l.spend)), roas_direct: l.direct === null ? null : m2(div(l.direct, l.spend)), acos_percent: m2(div(l.spend * 100, l.revenue)),
      break_even_percent: m2(l.breakEven), estimated: l.estimated, organic: l.organic, weeks: l.weeks, sales: m2(l.sales), ads_share_pct: m2(div(l.adSales * 100, l.sales)), stock: l.stock,
    })),
    total: lines.length, filtered_total: filtered.length, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil(filtered.length / pageSize)), has_more: page * pageSize < filtered.length, sort: 'role, proven desc, organic desc', tie_breaker: 'listing_id asc',
  }
}
