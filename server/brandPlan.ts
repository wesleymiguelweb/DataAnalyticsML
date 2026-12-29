import { periodFits, periodWeek } from './adsPeriods'
import type { StoreSnapshot } from './mlAnalytics'
import { brandFromCampaign, brandKey } from './brandBudget'
import { planningStore } from './planningStore'
import { wilsonInterval } from './stats'

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const MIN_PROOF_SPEND = 30
const MIN_CLICKS = 30
const MAX_CAPACITY_FACTOR = 4
const BOOTSTRAP_ROUNDS = 400
const BOOTSTRAP_SEED = 20261212
const MODES: Record<string, string> = { retorno: 'Retorno', escala: 'Escala' }
const PROOF_LABEL: Record<string, string> = {
  prova_acima: 'Provado acima do piso',
  incerta: 'Faixa cruza o piso',
  prova_abaixo: 'Provado abaixo do piso',
  amostra_insuficiente: 'Amostra insuficiente',
  sem_gasto: 'Sem gasto no mês',
  sem_piso: 'Sem ACOS definido',
}

function decReq(n: number, places = 2): string {
  return Number(n).toFixed(places)
}
function dec(value: number | null | undefined, places = 2): string | null {
  return value === null || value === undefined || !Number.isFinite(value) ? null : decReq(value, places)
}
function div(num: number | null, den: number | null): number | null {
  if (num === null || den === null || den === 0 || !Number.isFinite(num / den)) return null
  return num / den
}
function pad(n: number): string {
  return String(n).padStart(2, '0')
}
function iso(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
function addDays(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return iso(d)
}
function monthBounds(month: string): { from: string; to: string; days: number } {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(days)}`, days }
}
function crc32(text: string): number {
  let crc = 0xffffffff
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i)
    for (let j = 0; j < 8; j++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}
function quantile(values: number[], q: number): number {
  if (!values.length) return 0
  const ordered = [...values].sort((a, b) => a - b)
  const index = Math.round(q * (ordered.length - 1))
  return ordered[Math.min(Math.max(index, 0), ordered.length - 1)]
}

function roasInterval(blocks: Array<{ spend: number; revenue: number }>, campaign: string): [number, number] | null {
  const usable = blocks.filter((b) => b.spend > 0)
  if (usable.length < 3) return null
  const rng = seededRandom(BOOTSTRAP_SEED + crc32(campaign))
  const values: number[] = []
  for (let r = 0; r < BOOTSTRAP_ROUNDS; r++) {
    let spend = 0
    let revenue = 0
    for (let i = 0; i < usable.length; i++) {
      const chosen = usable[Math.floor(rng() * usable.length)]
      spend += chosen.spend
      revenue += chosen.revenue
    }
    if (spend > 0) values.push(revenue / spend)
  }
  if (!values.length) return null
  return [quantile(values, 0.1), quantile(values, 0.9)]
}

type CampaignInput = {
  campaign: string
  spend: number
  revenue: number
  clicks: number
  impressions: number
  orders: number
  shareLostBudget: number | null
  shareLostRank: number | null
  shareWon: number | null
  dailyBudget: number | null
  status: string | null
  blocks: Array<{ spend: number; revenue: number }>
}

function capacityOf(c: CampaignInput, daysDone: number, daysInMonth: number): { spend: number; reason: string; factor: number | null } {
  const projected = daysDone > 0 ? (c.spend / daysDone) * daysInMonth : c.spend
  if (c.spend <= 0) return { spend: c.spend, reason: 'sem gasto no mês para estimar espaço', factor: null }
  if (c.shareWon === null || c.shareWon <= 0 || c.shareLostBudget === null) {
    return { spend: projected, reason: 'sem impressões perdidas por orçamento no relatório', factor: null }
  }
  const factor = Math.min(Math.max(1 + c.shareLostBudget / c.shareWon, 1), MAX_CAPACITY_FACTOR)
  let reason = 'impressões perdidas por orçamento'
  if (c.shareLostRank !== null && c.shareLostRank > c.shareLostBudget) reason += '; a maior perda é por posição, não por verba'
  return { spend: projected * factor, reason, factor }
}

function proofOf(c: CampaignInput, floorRoas: number | null): { proof: string; interval: [number, number] | null; roas: number | null } {
  const usable = c.blocks.filter((b) => b.spend > 0)
  const historySpend = usable.reduce((s, b) => s + b.spend, 0)
  const historyRevenue = usable.reduce((s, b) => s + b.revenue, 0)
  const roas = div(historyRevenue, historySpend)
  const interval = roasInterval(c.blocks, c.campaign)
  if (c.spend <= 0 && historySpend <= 0) return { proof: 'sem_gasto', interval, roas }
  if (floorRoas === null) return { proof: 'sem_piso', interval, roas }
  if (historySpend < MIN_PROOF_SPEND) return { proof: 'amostra_insuficiente', interval, roas }
  if (!interval) return { proof: 'incerta', interval, roas }
  if (interval[0] >= floorRoas) return { proof: 'prova_acima', interval, roas }
  if (interval[1] < floorRoas) return { proof: 'prova_abaixo', interval, roas }
  return { proof: 'incerta', interval, roas }
}

function priorityOf(proof: string, roas: number | null): [number, number] {
  const rank: Record<string, number> = {
    prova_abaixo: 0,
    incerta: 1,
    sem_piso: 1,
    amostra_insuficiente: 2,
    sem_gasto: 3,
    prova_acima: 4,
  }
  return [rank[proof] ?? 2, roas ?? 0]
}

function suggestedRoas(floorRoas: number | null, roas: number | null, currentTarget: number | null): number | null {
  if (floorRoas === null) return null
  const ownYield = currentTarget ? div(roas, currentTarget) : null
  const used = Math.min(Math.max(ownYield ?? 1, 0.3), 1.5)
  return floorRoas / used
}

function buildCampaignLine(
  c: CampaignInput,
  args: { proof: string; interval: [number, number] | null; roas: number | null; floorRoas: number | null; remaining: number; daysInMonth: number; daysDone: number; plannedFuture: number; suggested: number | null; cut: number; acosPct: number | null },
) {
  const cap = capacityOf(c, args.daysDone, args.daysInMonth)
  const plannedMonth = c.spend + args.plannedFuture
  const plannedDaily = args.remaining > 0 ? args.plannedFuture / args.remaining : plannedMonth / args.daysInMonth
  const cpc = div(c.spend, c.clicks)
  const cvr = c.clicks >= MIN_CLICKS ? div(c.orders, c.clicks) : null
  const aov = div(c.revenue, c.orders)
  const wilson = c.clicks >= MIN_CLICKS ? wilsonInterval(c.orders, c.clicks, 1.2815515655446004) : null
  const futureClicks = div(args.plannedFuture, cpc)
  const futureOrders = futureClicks !== null && cvr !== null ? futureClicks * cvr : null
  const expectedOrders = futureOrders !== null ? c.orders + futureOrders : null
  const expectedRevenue = futureOrders !== null && aov !== null ? c.revenue + futureOrders * aov : null
  const expectedRoas = div(expectedRevenue, plannedMonth)
  const clicksPerSale = cvr ? div(1, cvr) : null
  const clicksPerSaleInterval =
    wilson && wilson.low_pct > 0
      ? [decReq(100 / wilson.high_pct, 1), decReq(100 / wilson.low_pct, 1)]
      : null
  const budgetPerOrder = clicksPerSale !== null && cpc !== null ? clicksPerSale * cpc : null
  const weeks = c.blocks.filter((b) => b.spend > 0).length
  const roasText = args.roas !== null ? `${decReq(args.roas)}×` : 'sem ROAS'
  const span = args.interval ? `faixa ${decReq(args.interval[0])}× a ${decReq(args.interval[1])}×` : 'sem faixa por falta de semanas'
  const context = weeks > 0 ? `ROAS ${roasText} nas últimas ${weeks} semanas` : `ROAS ${roasText} sem histórico de semanas`
  const floorText = args.floorRoas !== null ? decReq(args.floorRoas) : '—'
  let why = ''
  if (args.proof === 'prova_acima') {
    if (args.cut >= 0.01) why = `${context} (${span}) acima do piso ${floorText}×: corta ${decReq(args.cut)} porque a verba não cobre o ritmo atual; é a última a cortar entre as provadas.`
    else if (args.plannedFuture > 0) why = `${context} (${span}) acima do piso ${floorText}×: recebe ${decReq(Math.max(args.plannedFuture, 0))} a mais nesta reta final.`
    else why = `${context} (${span}) acima do piso ${floorText}×: mantém o ritmo.`
  } else if (args.proof === 'prova_abaixo') {
    why = `${context} (${span}) abaixo do piso ${floorText}×: não recebe verba nova${args.cut >= 0.01 ? ` e corta ${decReq(args.cut)}` : ''}.`
  } else if (args.proof === 'amostra_insuficiente') {
    why = `Histórico de ${MIN_PROOF_SPEND} ou mais em semanas ainda não existe: mantém o ritmo até dar para provar o ROAS.`
  } else if (args.proof === 'sem_gasto') {
    why = 'Sem gasto no mês: não há como provar ROAS; só entra com verba se você decidir testar.'
  } else if (args.proof === 'sem_piso') {
    why = 'Sem ACOS alvo ou máximo para esta campanha: não há piso de ROAS para comparar; mantém o ritmo.'
  } else if (!args.interval) {
    why = `${context}: ainda não há semanas suficientes para uma faixa; mantém o ritmo e reavalia quando houver mais semanas.`
  } else {
    why = `${context} (${span}) cruza o piso ${floorText}×: sem prova; mantém o ritmo e reavalia com mais semanas.`
  }

  return {
    campaign: c.campaign,
    status: c.status,
    daily_budget: dec(c.dailyBudget),
    spend: dec(c.spend),
    revenue: dec(c.revenue),
    roas: dec(div(c.revenue, c.spend)),
    roas_history: dec(args.roas),
    weeks,
    roas_interval: args.interval ? [decReq(args.interval[0]), decReq(args.interval[1])] : null,
    proof: args.proof,
    proof_label: PROOF_LABEL[args.proof] ?? args.proof,
    acos_pct: dec(args.acosPct),
    capacity: {
      spend: dec(cap.spend),
      factor: dec(cap.factor),
      reason: cap.reason,
      share_lost_budget_pct: dec(c.shareLostBudget),
      share_lost_rank_pct: dec(c.shareLostRank),
      share_won_pct: dec(c.shareWon),
    },
    planned: {
      month: dec(plannedMonth),
      future: dec(args.plannedFuture),
      daily: dec(plannedDaily),
      cut: args.cut > 0 ? dec(args.cut) : null,
      baseline_future: dec(args.plannedFuture),
      delta_future: '0.00',
    },
    expected: {
      clicks: dec(futureClicks, 1),
      orders: dec(expectedOrders, 1),
      revenue: dec(expectedRevenue),
      roas: dec(expectedRoas),
      cpc: dec(cpc),
      cvr_pct: dec(cvr !== null ? cvr * 100 : null),
      cvr_interval_pct: wilson ? [decReq(wilson.low_pct), decReq(wilson.high_pct)] : null,
      aov: dec(aov),
      clicks_per_sale: dec(clicksPerSale, 1),
      clicks_per_sale_interval: clicksPerSaleInterval,
      budget_per_order: dec(budgetPerOrder),
    },
    roas_target_suggested: dec(args.suggested),
    required_roas: dec(args.floorRoas),
    why,
  }
}

type MonthInputs = {
  own: CampaignInput[]
  shared: Array<{ campaign: string; spend: number; revenue: number }>
  daysDone: number
  dataTo: string | null
  bounds: { from: string; to: string; days: number }
  campaignAcoss: Map<string, number>
  accountAcos: number | null
}

function monthFactsAll(snapshot: StoreSnapshot, bounds: { from: string; to: string }) {
  return snapshot.adsRows.filter((r) => periodFits(bounds.from, bounds.to, r.period_start, r.period_end))
}

function monthInputs(snapshot: StoreSnapshot, month: string, brand: string): MonthInputs {
  const bounds = monthBounds(month)
  const start16 = addDays(bounds.from, -16 * 7)

  const config = new Map<string, { dailyBudget: number | null; roasTarget: number | null; status: string | null }>()
  for (const row of [...snapshot.campaignSummaryRows].reverse()) {
    config.set(row.campaign, {
      dailyBudget: row.daily_budget ?? config.get(row.campaign)?.dailyBudget ?? null,
      roasTarget: row.roas_target ?? config.get(row.campaign)?.roasTarget ?? null,
      status: row.status ?? config.get(row.campaign)?.status ?? null,
    })
  }
  for (const row of [...snapshot.campaignPlacementRows].reverse()) {
    const prev = config.get(row.campaign)
    config.set(row.campaign, {
      dailyBudget: prev?.dailyBudget ?? row.daily_budget ?? null,
      roasTarget: prev?.roasTarget ?? row.roas_target ?? null,
      status: prev?.status ?? row.status ?? null,
    })
  }

  type Acc = {
    spend: number; revenue: number; clicks: number; impressions: number; orders: number
    lostBudget: number; lostBudgetW: number; lostRank: number; lostRankW: number; won: number; wonW: number
  }
  const byCampaign = new Map<string, Acc>()
  const inWindow = (from: string, to: string) => periodFits(bounds.from, bounds.to, from, to)
  for (const row of snapshot.campaignSummaryRows) {
    if (!inWindow(row.week_from, row.week_to)) continue
    let acc = byCampaign.get(row.campaign)
    if (!acc) {
      acc = { spend: 0, revenue: 0, clicks: 0, impressions: 0, orders: 0, lostBudget: 0, lostBudgetW: 0, lostRank: 0, lostRankW: 0, won: 0, wonW: 0 }
      byCampaign.set(row.campaign, acc)
    }
    acc.spend += row.spend ?? 0
    acc.revenue += row.revenue ?? 0
    acc.clicks += row.clicks ?? 0
    acc.impressions += row.impressions ?? 0
    acc.orders += row.orders ?? 0
    const weight = row.impressions ?? 0
    if (weight > 0) {
      if (row.share_lost_budget !== null) { acc.lostBudget += row.share_lost_budget * weight; acc.lostBudgetW += weight }
      if (row.share_lost_rank !== null) { acc.lostRank += row.share_lost_rank * weight; acc.lostRankW += weight }
      if (row.share_won !== null) { acc.won += row.share_won * weight; acc.wonW += weight }
    }
  }

  const placementWeeks = new Map<string, Map<string, { spend: number; revenue: number }>>()
  for (const row of snapshot.campaignPlacementRows) {
    if (row.week_to < start16 || row.week_from > bounds.to) continue
    let byWeek = placementWeeks.get(row.campaign)
    if (!byWeek) { byWeek = new Map(); placementWeeks.set(row.campaign, byWeek) }
    const bucket = byWeek.get(periodWeek(row.week_from, row.week_to) ?? row.week_from) ?? { spend: 0, revenue: 0 }
    bucket.spend += row.spend ?? 0
    bucket.revenue += row.revenue ?? 0
    byWeek.set(periodWeek(row.week_from, row.week_to) ?? row.week_from, bucket)
  }
  const summaryWeeks = new Map<string, Map<string, { spend: number; revenue: number }>>()
  for (const row of snapshot.campaignSummaryRows) {
    if (row.week_to < start16 || row.week_from > bounds.to) continue
    let byWeek = summaryWeeks.get(row.campaign)
    if (!byWeek) { byWeek = new Map(); summaryWeeks.set(row.campaign, byWeek) }
    const bucket = byWeek.get(periodWeek(row.week_from, row.week_to) ?? row.week_from) ?? { spend: 0, revenue: 0 }
    bucket.spend += row.spend ?? 0
    bucket.revenue += row.revenue ?? 0
    byWeek.set(periodWeek(row.week_from, row.week_to) ?? row.week_from, bucket)
  }

  // Sem resumo semanal publicado, as próprias vêm do relatório por anúncio (mesmo grão do mês).
  if (byCampaign.size === 0) {
    for (const row of monthFactsAll(snapshot, bounds)) {
      const named = brandFromCampaign(row.campaign)
      if (!named || brandKey(named) !== brandKey(brand)) continue
      let acc = byCampaign.get(row.campaign)
      if (!acc) {
        acc = { spend: 0, revenue: 0, clicks: 0, impressions: 0, orders: 0, lostBudget: 0, lostBudgetW: 0, lostRank: 0, lostRankW: 0, won: 0, wonW: 0 }
        byCampaign.set(row.campaign, acc)
      }
      acc.spend += row.spend ?? 0
      acc.revenue += row.attributed_revenue ?? 0
      acc.clicks += row.clicks ?? 0
      acc.impressions += row.impressions ?? 0
      acc.orders += row.total_orders ?? 0
    }
  }

  const own: CampaignInput[] = []
  const ownNames = new Set<string>()
  for (const [name, acc] of [...byCampaign.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const named = brandFromCampaign(name)
    if (!named || brandKey(named) !== brandKey(brand)) continue
    ownNames.add(name)
    const weekly = new Map<string, { spend: number; revenue: number }>()
    const weeks = new Set<string>([
      ...(placementWeeks.get(name)?.keys() ?? []),
      ...(summaryWeeks.get(name)?.keys() ?? []),
    ])
    for (const week of [...weeks].sort()) {
      weekly.set(week, placementWeeks.get(name)?.get(week) ?? summaryWeeks.get(name)?.get(week) ?? { spend: 0, revenue: 0 })
    }
    const cfg = config.get(name)
    own.push({
      campaign: name,
      spend: acc.spend,
      revenue: acc.revenue,
      clicks: acc.clicks,
      impressions: acc.impressions,
      orders: acc.orders,
      shareLostBudget: acc.lostBudgetW > 0 ? acc.lostBudget / acc.lostBudgetW : null,
      shareLostRank: acc.lostRankW > 0 ? acc.lostRank / acc.lostRankW : null,
      shareWon: acc.wonW > 0 ? acc.won / acc.wonW : null,
      dailyBudget: cfg?.dailyBudget ?? null,
      status: cfg?.status ?? null,
      blocks: [...weekly.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-16).map(([, v]) => v),
    })
  }

  // Compartilhadas: gasto da marca por anúncio (não rateio por título).
  const listingBrand = new Map<string, string | null>()
  const brandForListing = (listingId: string | null | undefined): string | null => {
    if (!listingId) return null
    const key = listingId
    let cached = listingBrand.get(key)
    if (cached !== undefined) return cached
    const campaigns = new Set<string>()
    for (const row of snapshot.adsRows) if (row.ad_id === listingId) campaigns.add(row.campaign)
    const named = new Set<string>()
    for (const campaign of campaigns) {
      const b = brandFromCampaign(campaign)
      if (b) named.add(b)
    }
    cached = named.size === 1 ? [...named][0] : null
    listingBrand.set(key, cached)
    return cached
  }
  const sharedAcc = new Map<string, { campaign: string; spend: number; revenue: number }>()
  const monthFacts = monthFactsAll(snapshot, bounds)
  for (const fact of monthFacts) {
    if (ownNames.has(fact.campaign)) continue
    const found = brandForListing(fact.ad_id)
    if (!found || brandKey(found) !== brandKey(brand)) continue
    const item = sharedAcc.get(fact.campaign) ?? { campaign: fact.campaign, spend: 0, revenue: 0 }
    item.spend += fact.spend ?? 0
    item.revenue += fact.attributed_revenue ?? 0
    sharedAcc.set(fact.campaign, item)
  }

  const spans: Array<{ from: string; to: string }> = []
  for (const row of snapshot.campaignSummaryRows) {
    if (row.week_from && row.week_to) spans.push({ from: row.week_from, to: row.week_to })
  }
  for (const fact of monthFacts) spans.push({ from: fact.period_start, to: fact.period_end })
  const days = new Set<string>()
  for (const span of spans) {
    let cursor = span.from
    while (cursor <= span.to) {
      days.add(cursor)
      cursor = addDays(cursor, 1)
    }
  }
  const daysInMonth = [...days].filter((d) => d >= bounds.from && d <= bounds.to)
  const dataTo = days.size ? ([...days].sort().at(-1) as string) : null

  // ACOS configurado (conta/campanha) está no estado CPC do mlAnalytics via snapshot? Não:
  // o Node guarda as metas no estado do servidor; expomos via planningStore targets se houver.
  const campaignAcoss = new Map<string, number>()
  let accountAcos: number | null = null
  try {
    const rawTargets = (planningStore as unknown as { listTargets?: () => unknown }).listTargets?.()
    if (Array.isArray(rawTargets)) {
      for (const t of rawTargets as Array<Record<string, unknown>>) {
        const metric = String(t.metric_id ?? '')
        const val = Number(String(t.target_value ?? '').replace(',', '.'))
        if (!Number.isFinite(val)) continue
        if (metric === 'acos' && String(t.grain ?? '') === 'account') accountAcos = val
        if (metric === 'acos' && String(t.grain ?? '') === 'campaign') campaignAcoss.set(String(t.target_id ?? ''), val)
      }
    }
  } catch {
    // Sem metas persistidas neste runtime: o plano pede ACOS na simulação.
  }

  return {
    own,
    shared: [...sharedAcc.values()].sort((a, b) => a.campaign.localeCompare(b.campaign)),
    daysDone: daysInMonth.length,
    dataTo: dataTo && dataTo > bounds.to ? bounds.to : dataTo,
    bounds,
    campaignAcoss,
    accountAcos,
  }
}

function numParam(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(String(value).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

export function buildBrandPlan(
  snapshot: StoreSnapshot,
  params: {
    month?: string | null
    brand?: string | null
    mode?: string | null
    targetAcos?: unknown
    maxAcos?: unknown
    goalRevenue?: unknown
    budgetOverride?: unknown
  } = {},
): Record<string, unknown> {
  const month =
    params.month && MONTH_RE.test(String(params.month))
      ? String(params.month)
      : snapshot.dataRange.vendas?.to?.slice(0, 7) ??
        snapshot.dataRange.ads.at(-1)?.to?.slice(0, 7) ??
        snapshot.dataRange.all?.to?.slice(0, 7) ??
        new Date().toISOString().slice(0, 7)
  const brand = String(params.brand ?? '').trim()
  const mode = params.mode === 'escala' ? 'escala' : 'retorno'
  if (!brand) throw new Error('Informe a marca do plano.')
  if (!MONTH_RE.test(month)) throw new Error('Mês inválido: use AAAA-MM.')

  const inputs = monthInputs(snapshot, month, brand)
  const bounds = inputs.bounds
  const dayCount = Math.max(bounds.days, 1)
  const done = Math.min(Math.max(inputs.daysDone, 0), dayCount)
  const remaining = Math.max(dayCount - done, 0)

  const rules = planningStore.listBrandBudgetRules(month)
  const rule = rules.find((r) => brandKey(r.brand) === brandKey(brand))
  const savedBudget = rule?.cap_amount ? numParam(rule.cap_amount) : null
  const budgetOverride = numParam(params.budgetOverride)
  const budget = budgetOverride ?? savedBudget
  const budgetSource = budgetOverride !== null ? 'informado' : savedBudget !== null ? 'regra da marca' : 'sem verba'

  let targetAcos = numParam(params.targetAcos)
  let maxAcos = numParam(params.maxAcos)
  if (mode === 'retorno' && targetAcos === null) targetAcos = inputs.accountAcos
  if (mode === 'escala' && maxAcos === null) maxAcos = inputs.accountAcos
  const acosPct = mode === 'retorno' ? targetAcos : maxAcos
  const floorRoas = acosPct && acosPct > 0 ? 100 / acosPct : null
  const floorSource = mode === 'retorno' ? 'ACOS alvo' : 'ACOS máximo'
  const floorOf = (campaign: string): number | null => {
    const own = inputs.campaignAcoss.get(campaign)
    return own && own > 0 ? 100 / own : floorRoas
  }
  const hasFloor = floorRoas !== null || inputs.own.some((c) => floorOf(c.campaign) !== null)

  const ownSpend = inputs.own.reduce((s, c) => s + c.spend, 0)
  const ownRevenue = inputs.own.reduce((s, c) => s + c.revenue, 0)
  const sharedSpend = inputs.shared.reduce((s, c) => s + c.spend, 0)
  const sharedRevenue = inputs.shared.reduce((s, c) => s + c.revenue, 0)
  const spendTotal = ownSpend + sharedSpend
  const sharedReserve = done > 0 ? (sharedSpend / done) * remaining : 0
  const sharedProjectedSpend = sharedSpend + sharedReserve
  const sharedRoas = div(sharedRevenue, sharedSpend)
  const sharedProjectedRevenue = sharedRoas !== null ? sharedRevenue + sharedReserve * sharedRoas : null

  let allocatable: number | null = null
  let overBudget = 0
  if (budget !== null) {
    allocatable = budget - spendTotal - sharedReserve
    if (allocatable < 0) {
      overBudget = -allocatable
      allocatable = 0
    }
  }
  const baselineFuture = new Map<string, number>()
  for (const c of inputs.own) baselineFuture.set(c.campaign, done > 0 ? (c.spend / done) * remaining : 0)
  const baselineTotal = [...baselineFuture.values()].reduce((s, v) => s + v, 0)
  const plans = new Map(baselineFuture)
  let status = 'ok'
  let leftover: number | null = null

  if (budget === null) status = 'sem_verba'
  else if (!hasFloor) status = 'sem_acos'
  else if (allocatable !== null) {
    if (allocatable >= baselineTotal) {
      let extra = allocatable - baselineTotal
      const ordered: Array<{ roas: number; campaign: string; room: number }> = []
      for (const c of inputs.own) {
        const floor = floorOf(c.campaign)
        if (floor === null) continue
        const { proof, roas } = proofOf(c, floor)
        const cap = capacityOf(c, done, dayCount)
        const room = Math.max(cap.spend - c.spend - (baselineFuture.get(c.campaign) ?? 0), 0)
        if (proof === 'prova_acima' && room >= 0.01) ordered.push({ roas: roas ?? 0, campaign: c.campaign, room })
      }
      ordered.sort((a, b) => b.roas - a.roas || a.campaign.localeCompare(b.campaign))
      for (const item of ordered) {
        if (extra <= 0) break
        const give = Math.min(extra, item.room)
        plans.set(item.campaign, (plans.get(item.campaign) ?? 0) + give)
        extra -= give
      }
      leftover = extra >= 0.01 ? extra : 0
      if (leftover > 0) status = 'sobra'
    } else {
      status = 'corte'
      let need = baselineTotal - allocatable
      const ranked = inputs.own
        .map((c) => ({ priority: priorityOf(proofOf(c, floorOf(c.campaign)).proof, proofOf(c, floorOf(c.campaign)).roas), campaign: c.campaign, value: baselineFuture.get(c.campaign) ?? 0 }))
        .sort((a, b) => a.priority[0] - b.priority[0] || a.priority[1] - b.priority[1] || a.campaign.localeCompare(b.campaign))
      for (const item of ranked) {
        if (need <= 0) break
        const cut = Math.min(need, plans.get(item.campaign) ?? 0)
        plans.set(item.campaign, (plans.get(item.campaign) ?? 0) - cut)
        need -= cut
      }
      leftover = 0
    }
  }

  const lines = inputs.own.map((c) => {
    const floor = floorOf(c.campaign)
    const { proof, interval, roas } = proofOf(c, floor)
    const plannedFuture = plans.get(c.campaign) ?? 0
    const baseline = baselineFuture.get(c.campaign) ?? 0
    const cut = Math.max(baseline - plannedFuture, 0)
    const cfgTarget = (() => {
      for (const row of snapshot.campaignSummaryRows) if (row.campaign === c.campaign && row.roas_target) return row.roas_target
      return null
    })()
    const line = buildCampaignLine(c, {
      proof,
      interval,
      roas,
      floorRoas: floor,
      remaining,
      daysInMonth: dayCount,
      daysDone: done,
      plannedFuture,
      suggested: suggestedRoas(floor, roas, cfgTarget),
      cut,
      acosPct: inputs.campaignAcoss.get(c.campaign) ?? acosPct,
    })
    line.planned.baseline_future = dec(baseline) ?? '0.00'
    line.planned.delta_future = dec(plannedFuture - baseline) ?? '0.00'
    return line
  })

  const plannedOwn = inputs.own.reduce((s, c) => s + c.spend + (plans.get(c.campaign) ?? 0), 0)
  const plannedFutureTotal = [...plans.values()].reduce((s, v) => s + v, 0)
  const expectedOwnRevenue = lines.reduce((s, l) => s + Number(l.expected.revenue ?? 0), 0)
  const expectedBrandRevenue = expectedOwnRevenue + (sharedProjectedRevenue ?? 0)
  const plannedBrandSpend = plannedOwn + sharedProjectedSpend
  const expectedRoas = div(expectedBrandRevenue, plannedBrandSpend)

  const goalRevenue = numParam(params.goalRevenue)
  let goalBlock: Record<string, unknown> | null = null
  let requiredRoas: number | null = floorRoas
  if (goalRevenue !== null && budget !== null && budget > 0) {
    requiredRoas = goalRevenue / budget
    const totalClicks = inputs.own.reduce((s, c) => s + c.clicks, 0)
    const totalOrders = inputs.own.reduce((s, c) => s + c.orders, 0)
    const totalCpc = div(ownSpend, totalClicks)
    const totalCvr = div(totalOrders, totalClicks)
    const totalAov = div(ownRevenue, totalOrders)
    const requiredOrders = div(goalRevenue, totalAov)
    const requiredClicks = div(requiredOrders, totalCvr)
    const requiredBudget = requiredClicks !== null && totalCpc !== null ? requiredClicks * totalCpc : null
    const goalStatus = expectedBrandRevenue >= goalRevenue
      ? 'alcancavel'
      : requiredRoas !== null && floorRoas !== null && requiredRoas < floorRoas
        ? 'conflita_com_piso'
        : 'nao_alcancavel'
    goalBlock = {
      revenue: dec(goalRevenue),
      required_roas: dec(requiredRoas),
      expected_revenue: dec(expectedBrandRevenue),
      gap: dec(Math.max(goalRevenue - expectedBrandRevenue, 0)),
      required_orders: dec(requiredOrders, 1),
      required_clicks: dec(requiredClicks, 1),
      required_budget: dec(requiredBudget),
      status: goalStatus,
    }
  }

  const warnings: string[] = []
  if (!inputs.dataTo) warnings.push('Nenhum relatório de Ads publicado dentro do mês: o plano usa só a verba e não tem gasto para comparar.')
  else if (done < dayCount) warnings.push(`Gasto e vendas vão até ${inputs.dataTo} (${done} de ${dayCount} dias). A projeção e o plano da reta final são estimativas; exporte de novo depois que o mês fechar.`)
  if (budget === null) warnings.push('A marca ainda não tem verba definida para este mês: defina o limite mensal em Regras antes de salvar o plano.')
  if (overBudget > 0) warnings.push(`O gasto do mês já passou da verba em ${decReq(overBudget)}; o plano não consegue desfazer o que foi gasto.`)
  if (status === 'sem_acos') warnings.push('Defina o ACOS alvo (Retorno) ou o ACOS máximo (Escala) para o sistema saber onde fica o piso de ROAS.')
  if (lines.some((l) => l.proof === 'sem_piso')) warnings.push('Campanha sem ACOS definido fica fora da distribuição: informe o ACOS da campanha ou o da conta.')
  if (leftover !== null && leftover > 0) warnings.push(`${decReq(leftover)} da verba não têm destino provado acima do piso. Veja as alavancas para usá-la sem comprar ROAS ruim.`)
  if (inputs.own.some((c) => (c.status ?? '').toLowerCase().startsWith('paus'))) warnings.push('Campanha pausada na exportação não entra na distribuição; os números são do período em que esteve ativa.')
  if (!inputs.own.length) warnings.push('A marca não tem campanha própria neste mês; a verba só pode ir para campanhas compartilhadas, que não são rateadas por título.')

  const levers: Array<{ kind: string; campaign: string; text: string }> = []
  if (leftover !== null && leftover > 0) {
    const rankLimited = lines
      .filter((l) => l.proof === 'prova_acima' && l.capacity.share_lost_rank_pct !== null && l.capacity.share_lost_budget_pct !== null && Number(l.capacity.share_lost_rank_pct) > Number(l.capacity.share_lost_budget_pct))
      .map((l) => l.campaign)
    for (const line of lines) {
      if (line.proof === 'incerta') levers.push({ kind: 'reavaliar_incerta', campaign: line.campaign, text: 'Faixa cruza o piso: espere mais semanas ou baixe o ROAS objetivo para testar com pouco dinheiro.' })
    }
    for (const name of rankLimited) levers.push({ kind: 'posicao', campaign: name, text: 'A maior perda é por posição, não por orçamento: subir verba pode não trazer mais impressões.' })
    levers.push({ kind: 'reserva', campaign: '', text: 'Manter a sobra como reserva para a próxima semana ou para um teste novo.' })
  }

  const totalClicks = inputs.own.reduce((s, c) => s + c.clicks, 0)
  const totalOrders = inputs.own.reduce((s, c) => s + c.orders, 0)
  const aggregateCvr = div(totalOrders, totalClicks)
  const clicksPerSale = aggregateCvr ? div(1, aggregateCvr) : null
  const aggregateCpc = div(ownSpend, totalClicks)
  const budgetPerSale = clicksPerSale !== null && aggregateCpc !== null ? clicksPerSale * aggregateCpc : null

  const unmapped = unmappedShared(snapshot, month)

  return {
    month,
    brand,
    mode,
    mode_label: MODES[mode],
    status,
    budget: { amount: dec(budget), source: budgetSource },
    acos: {
      base_pct: dec(acosPct),
      source: floorSource,
      floor_roas: dec(floorRoas),
      target_acos_pct: dec(targetAcos),
      max_acos_pct: dec(maxAcos),
    },
    goal: goalBlock,
    required_roas: dec(requiredRoas),
    days: { in_month: dayCount, done, remaining, data_to: inputs.dataTo, coverage_complete: Boolean(inputs.dataTo && done >= dayCount) },
    totals: {
      spend_own: dec(ownSpend),
      spend_shared: dec(sharedSpend),
      spend_total: dec(spendTotal),
      shared_reserve: dec(sharedReserve),
      shared_projected_spend: dec(sharedProjectedSpend),
      shared_projected_revenue: dec(sharedProjectedRevenue),
      allocatable: dec(allocatable),
      planned_own: dec(plannedOwn),
      planned_future: dec(plannedFutureTotal),
      planned_total: dec(plannedOwn + sharedProjectedSpend),
      leftover: dec(leftover),
      over_budget: overBudget > 0 ? dec(overBudget) : null,
      expected_own_revenue: dec(expectedOwnRevenue),
      expected_brand_revenue: dec(expectedBrandRevenue),
      expected_roas: dec(expectedRoas),
      revenue_so_far: dec(ownRevenue + sharedRevenue),
      clicks_per_sale: dec(clicksPerSale, 1),
      budget_per_sale: dec(budgetPerSale),
      aggregate_cpc: dec(aggregateCpc),
    },
    shared: inputs.shared.map((s) => ({ campaign: s.campaign, spend: dec(s.spend), revenue: dec(s.revenue), roas: dec(div(s.revenue, s.spend)) })),
    campaigns: lines,
    levers,
    warnings,
    limits: [
      'Orçamento diário, ROAS objetivo e status são os da data da exportação e se repetem em todos os períodos: não há histórico de mudança de meta.',
      'A faixa de ROAS por semana é uma estimativa estatística, não uma garantia: o Mercado Ads ajusta o CPC sozinho.',
      'Receita de Ads é bruta e não é lucro; o arquivo não traz CMV, tarifa ou frete.',
      'Depois de aplicar, comparar antes e depois é associação, não prova de que o plano causou o resultado.',
    ],
    unmapped_shared: unmapped,
    saved: planningStore.listBrandPlans(month, brand).map((p) => ({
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
  }
}

export function compareBrandPlan(payload: Record<string, unknown>, snapshot: StoreSnapshot): Record<string, unknown> {
  const month = String(payload.month ?? '')
  const brand = String(payload.brand ?? '')
  const inputs = monthInputs(snapshot, month, brand)
  const bounds = inputs.bounds
  const done = Math.min(Math.max(inputs.daysDone, 0), bounds.days)
  const actual = new Map(inputs.own.map((c) => [c.campaign, c]))
  const plannedLines = (payload.campaigns as Array<Record<string, any>>) ?? []
  const planned = new Map(plannedLines.map((l) => [String(l.campaign), l]))
  const names = [...new Set([...planned.keys(), ...actual.keys()])].sort()
  const lines = names.map((name) => {
    const line = planned.get(name) ?? {}
    const item = actual.get(name)
    const plannedMonth = line.planned?.month ? Number(line.planned.month) : null
    const pace = plannedMonth !== null ? (plannedMonth * done) / bounds.days : null
    const expected = (line.expected ?? {}) as Record<string, unknown>
    return {
      campaign: name,
      planned_month: dec(plannedMonth),
      planned_pace: dec(pace),
      actual_spend: dec(item?.spend ?? null),
      actual_revenue: dec(item?.revenue ?? null),
      actual_roas: dec(item ? div(item.revenue, item.spend) : null),
      actual_clicks: dec(item?.clicks ?? null, 1),
      actual_orders: dec(item?.orders ?? null, 1),
      expected_revenue: (expected.revenue as string | null) ?? null,
      expected_roas: (expected.roas as string | null) ?? null,
      spend_vs_pace: dec(item && pace !== null ? item.spend - pace : null),
      status: item && !planned.has(name) ? 'sem_plano' : planned.has(name) && !item ? 'sem_dados' : 'ok',
    }
  })
  const totalPlanned = lines.reduce((s, l) => s + Number(l.planned_month ?? 0), 0)
  const totalPace = lines.reduce((s, l) => s + Number(l.planned_pace ?? 0), 0)
  const totalSpend = inputs.own.reduce((s, c) => s + c.spend, 0)
  const totalRevenue = inputs.own.reduce((s, c) => s + c.revenue, 0)
  const sharedSpend = inputs.shared.reduce((s, c) => s + c.spend, 0)
  const sharedRevenue = inputs.shared.reduce((s, c) => s + c.revenue, 0)
  const expectedRevenue = lines.reduce((s, l) => s + Number(l.expected_revenue ?? 0), 0)
  return {
    month,
    brand,
    days: { in_month: bounds.days, done, data_to: inputs.dataTo },
    totals: {
      planned_own: dec(totalPlanned),
      planned_pace: dec(totalPace),
      actual_own_spend: dec(totalSpend),
      actual_own_revenue: dec(totalRevenue),
      actual_own_roas: dec(div(totalRevenue, totalSpend)),
      actual_shared_spend: dec(sharedSpend),
      actual_shared_revenue: dec(sharedRevenue),
      actual_brand_spend: dec(totalSpend + sharedSpend),
      actual_brand_revenue: dec(totalRevenue + sharedRevenue),
      expected_own_revenue: dec(expectedRevenue),
      spend_vs_pace: dec(totalSpend - totalPace),
    },
    lines,
    note: 'Depois de aplicar, a comparação plano × realizado é associação, não prova de que o plano causou o resultado.',
  }
}

export function unmappedShared(snapshot: StoreSnapshot, month: string): { spend: string | null; by_campaign: Array<{ campaign: string; spend: string | null }> } {
  const bounds = monthBounds(month)
  const listingBrand = new Map<string, string | null>()
  const brandForListing = (listingId: string | null | undefined): string | null => {
    if (!listingId) return null
    let cached = listingBrand.get(listingId)
    if (cached !== undefined) return cached
    const campaigns = new Set<string>()
    for (const row of snapshot.adsRows) if (row.ad_id === listingId) campaigns.add(row.campaign)
    const named = new Set<string>()
    for (const campaign of campaigns) {
      const b = brandFromCampaign(campaign)
      if (b) named.add(b)
    }
    cached = named.size === 1 ? [...named][0] : null
    listingBrand.set(listingId, cached)
    return cached
  }
  let total = 0
  const detail = new Map<string, number>()
  for (const fact of snapshot.adsRows) {
    if (!(fact.period_start <= bounds.to && fact.period_end >= bounds.from)) continue
    if (brandFromCampaign(fact.campaign)) continue
    if (brandForListing(fact.ad_id) !== null) continue
    const spend = fact.spend ?? 0
    if (spend > 0) {
      total += spend
      detail.set(fact.campaign, (detail.get(fact.campaign) ?? 0) + spend)
    }
  }
  return {
    spend: dec(total),
    by_campaign: [...detail.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([campaign, spend]) => ({ campaign, spend: dec(spend) })),
  }
}
