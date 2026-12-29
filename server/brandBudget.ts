import { periodFits } from './adsPeriods'
import type { StoreSnapshot } from './mlAnalytics'
import { planningStore } from './planningStore'

function decReq(n: number, places = 2): string {
  return Number(n).toFixed(places)
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const NO_BRAND = 'Sem marca'

export function brandKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function brandFromCampaign(name: string | null | undefined): string | null {
  if (!name) return null
  const match = /^\s*(.+?)\s*\[/.exec(name)
  const brand = match?.[1]?.trim()
  return brand || null
}

function monthBounds(month: string): { from: string; to: string; days: number } {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const pad = (n: number) => String(n).padStart(2, '0')
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(days)}`, days }
}

function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function dec(value: number | null | undefined): string | null {
  return value === null || value === undefined || !Number.isFinite(value) ? null : decReq(value)
}

function pct(num: number | null, den: number | null): number | null {
  if (num === null || den === null || den === 0 || !Number.isFinite(num / den)) return null
  return (num / den) * 100
}

function coveredDays(spans: Array<{ from: string; to: string }>): number {
  const days = new Set<string>()
  for (const span of spans) {
    const start = new Date(`${span.from}T00:00:00Z`).getTime()
    const end = new Date(`${span.to}T00:00:00Z`).getTime()
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue
    for (let t = start; t <= end; t += 86_400_000) days.add(new Date(t).toISOString().slice(0, 10))
  }
  return days.size
}

/**
 * Marca de cada anúncio pelo nome das campanhas. Vale primeiro a campanha em que ele mesmo está ou esteve, com ou sem
 * impressão; só sem nenhuma, a campanha que gerou uma venda indireta dele. Duas marcas no mesmo nível: não decide.
 */
export function listingBrands(snapshot: Pick<StoreSnapshot, 'adsRows' | 'adsIdleRows' | 'adsSalesRows'>): (listingId: string | null | undefined) => string | null {
  const idOf = (id: string | null | undefined) => (id ?? '').replace(/\D/g, '')
  const own = new Map<string, Map<string, string>>()
  const sold = new Map<string, Map<string, string>>()
  const add = (map: typeof own, id: string | null | undefined, campaign: string | null | undefined) => {
    const brand = brandFromCampaign(campaign ?? null)
    const key = idOf(id)
    if (!brand || !key) return
    map.set(key, (map.get(key) ?? new Map<string, string>()).set(brandKey(brand), brand))
  }
  for (const r of snapshot.adsRows) add(own, r.ad_id, r.campaign)
  for (const r of snapshot.adsIdleRows) add(own, r.ad_id, r.campaign)
  for (const r of snapshot.adsSalesRows) {
    add(own, r.sponsored_id, r.campaign_name)
    add(sold, r.sold_id, r.campaign_name)
  }
  return (id) => {
    const named = own.get(idOf(id)) ?? sold.get(idOf(id))
    return named?.size === 1 ? [...named.values()][0] : null
  }
}

type CampaignDaily = { daily: number; campaigns: string[] }

export function buildBrandBudget(
  snapshot: StoreSnapshot,
  params: { month?: string | null; rulesOverride?: Array<Record<string, unknown>> | null } = {},
): Record<string, unknown> {
  const latestMonth =
    params.month && MONTH_RE.test(params.month)
      ? params.month
      : snapshot.dataRange.vendas?.to?.slice(0, 7) ??
        snapshot.dataRange.ads.at(-1)?.to?.slice(0, 7) ??
        snapshot.dataRange.all?.to?.slice(0, 7) ??
        new Date().toISOString().slice(0, 7)
  const bounds = monthBounds(latestMonth)
  const previous = prevMonth(latestMonth)
  const prevBounds = monthBounds(previous)

  const monthSales = snapshot.salesLines.filter(
    (l) => l.order_date >= bounds.from && l.order_date <= bounds.to,
  )
  const prevSales = snapshot.salesLines.filter(
    (l) => l.order_date >= prevBounds.from && l.order_date <= prevBounds.to,
  )
  const monthAds = snapshot.adsRows.filter(
    (r) => periodFits(bounds.from, bounds.to, r.period_start, r.period_end),
  )

  const adsSpans = monthAds.map((r) => ({ from: r.period_start, to: r.period_end }))
  const adsDays = coveredDays(adsSpans)
  const adsFrom = adsSpans.length ? adsSpans.map((s) => s.from).sort()[0] : null
  const adsTo = adsSpans.length ? adsSpans.map((s) => s.to).sort().at(-1) ?? null : null
  const factor = adsDays > 0 ? bounds.days / adsDays : null
  const remainingDays = adsTo && adsTo < bounds.to
    ? Math.round((new Date(`${bounds.to}T00:00:00Z`).getTime() - new Date(`${adsTo}T00:00:00Z`).getTime()) / 86_400_000)
    : 0

  const salesDates = monthSales.map((l) => l.order_date).sort()
  const salesTo = salesDates.at(-1) ?? null
  const salesDays = salesTo ? Math.round((new Date(`${salesTo}T00:00:00Z`).getTime() - new Date(`${bounds.from}T00:00:00Z`).getTime()) / 86_400_000) + 1 : 0
  const salesComplete = salesTo !== null && salesTo >= bounds.to
  const salesOk = adsFrom !== null && adsTo !== null
    ? (salesDates[0] ?? '') <= adsFrom && salesTo !== null && salesTo >= adsTo
    : false

  type Acc = {
    revenueMonth: number
    revenuePrev: number
    revenueAdsDays: number
    spend: number
    attributed: number
    listings: Map<string, { listing_id: string; title: string | null; spend: number; revenue: number; attributed: number; advertised: boolean }>
  }
  const brands = new Map<string, Acc>()
  const accOf = (brand: string): Acc => {
    let acc = brands.get(brand)
    if (!acc) {
      acc = { revenueMonth: 0, revenuePrev: 0, revenueAdsDays: 0, spend: 0, attributed: 0, listings: new Map() }
      brands.set(brand, acc)
    }
    return acc
  }
  const listingOf = (acc: Acc, listingId: string, title: string | null) => {
    let item = acc.listings.get(listingId)
    if (!item) {
      item = { listing_id: listingId, title, spend: 0, revenue: 0, attributed: 0, advertised: false }
      acc.listings.set(listingId, item)
    }
    if (title && !item.title) item.title = title
    return item
  }

  const brandOf = listingBrands(snapshot)
  const brandFor = (listingId: string | null | undefined) => brandOf(listingId) ?? NO_BRAND

  for (const line of monthSales) {
    const brand = brandFor(line.listing_id)
    const acc = accOf(brand)
    const value = line.line_amount ?? 0
    acc.revenueMonth += value
    if (adsFrom && adsTo && line.order_date >= adsFrom && line.order_date <= adsTo) {
      acc.revenueAdsDays += value
      if (line.listing_id) listingOf(acc, line.listing_id, line.title).revenue += value
    }
  }
  for (const line of prevSales) {
    accOf(brandFor(line.listing_id)).revenuePrev += line.line_amount ?? 0
  }
  for (const row of monthAds) {
    const brand = brandFor(row.ad_id)
    const acc = accOf(brand)
    acc.spend += row.spend ?? 0
    acc.attributed += row.attributed_revenue ?? 0
    const item = listingOf(acc, row.ad_id, row.title)
    item.spend += row.spend ?? 0
    item.attributed += row.attributed_revenue ?? 0
    item.advertised = true
  }

  // Regras: no Node a fonte é o PlanningStore quando disponível; override = simulação.
  const savedRules: Array<Record<string, unknown>> = []
  try {
    const raw = (planningStore as unknown as { listBrandBudgetRules?: (month: string) => unknown })
      .listBrandBudgetRules?.(latestMonth)
    if (Array.isArray(raw)) savedRules.push(...(raw as Array<Record<string, unknown>>))
  } catch {
    // Sem regras persistidas neste runtime: tudo fica sem_regra, sem inventar teto.
  }
  const rules = new Map<string, Record<string, unknown>>()
  for (const rule of savedRules) {
    if (typeof rule.brand === 'string') rules.set(brandKey(rule.brand), rule)
  }
  for (const override of params.rulesOverride ?? []) {
    if (typeof override.brand === 'string') {
      rules.set(brandKey(override.brand), { ...override, valid_from: latestMonth, author: 'simulação', created_at: null })
    }
  }
  for (const rule of rules.values()) {
    if (typeof rule.brand === 'string') accOf(String(rule.brand))
  }

  const campaignBudgets = new Map<string, CampaignDaily>()
  const meta = new Map<string, { dailyBudget: number | null; status: string | null }>()
  for (const row of snapshot.campaignSummaryRows) {
    const prev = meta.get(row.campaign)
    meta.set(row.campaign, {
      dailyBudget: row.daily_budget ?? prev?.dailyBudget ?? null,
      status: row.status ?? prev?.status ?? null,
    })
  }
  for (const row of snapshot.campaignPlacementRows) {
    const prev = meta.get(row.campaign)
    meta.set(row.campaign, {
      dailyBudget: prev?.dailyBudget ?? row.daily_budget ?? null,
      status: prev?.status ?? row.status ?? null,
    })
  }
  for (const [campaign, info] of meta) {
    const named = brandFromCampaign(campaign)
    if (!named || info.dailyBudget === null || info.dailyBudget === undefined) continue
    if ((info.status ?? '').toLowerCase().startsWith('paus')) continue
    const entry = campaignBudgets.get(named) ?? { daily: 0, campaigns: [] }
    entry.daily += info.dailyBudget
    entry.campaigns.push(campaign)
    campaignBudgets.set(named, entry)
  }

  const numOrNull = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null
    const n = Number(String(value).replace(',', '.'))
    return Number.isFinite(n) ? n : null
  }
  const moneyText = (value: string) =>
    `R$ ${value.replace(/\B(?=(\d{3})+(?!\d))/g, '.').replace('.', ',')}`

  const rows = [...brands.entries()].map(([brand, acc]) => {
    const rule = brand === NO_BRAND ? undefined : rules.get(brandKey(brand))
    const cap = numOrNull(rule?.cap_amount)
    const floorPct = numOrNull(rule?.floor_pct)
    const baseKind = typeof rule?.floor_base === 'string' ? String(rule.floor_base) : 'mes_anterior'
    const target = numOrNull(rule?.target_revenue)
    let baseValue: number | null = null
    let baseEstimated = false
    if (floorPct !== null) {
      if (baseKind === 'mes_anterior') baseValue = prevSales.length ? acc.revenuePrev : null
      else if (baseKind === 'mes_atual') {
        if (salesComplete) baseValue = acc.revenueMonth
        else if (salesDays > 0) {
          baseValue = (acc.revenueMonth / salesDays) * bounds.days
          baseEstimated = true
        }
      } else if (baseKind === 'meta') baseValue = target
    }
    const floorPctAmount = floorPct !== null && baseValue !== null ? (floorPct / 100) * baseValue : null
    const floorFixed = numOrNull(rule?.floor_amount)
    const floorOptions = [floorPctAmount, floorFixed].filter((v): v is number => v !== null)
    const floor = floorOptions.length ? Math.max(...floorOptions) : null
    const projection = factor !== null ? acc.spend * factor : null
    const effective = adsDays >= bounds.days ? acc.spend : projection

    let status = 'sem_regra'
    if (brand === NO_BRAND) status = 'sem_marca'
    else if (cap === null && floor === null) status = 'sem_regra'
    else if (effective === null) status = 'sem_gasto_publicado'
    else if (cap !== null && acc.spend > cap) status = 'passou_do_teto'
    else if (cap !== null && effective > cap) status = 'vai_passar_do_teto'
    else if (floor !== null && effective < floor) status = 'abaixo_do_piso'
    else status = 'dentro_da_regra'

    const configured = campaignBudgets.get(brand)
    const currentDaily = adsDays > 0 ? acc.spend / adsDays : null
    const dailyMax = cap !== null && remainingDays > 0 ? Math.max((cap - acc.spend) / remainingDays, 0) : null
    const dailyMin = floor !== null && remainingDays > 0 ? Math.max((floor - acc.spend) / remainingDays, 0) : null
    const maxPossible = configured && remainingDays > 0 ? acc.spend + configured.daily * remainingDays : null
    const floorUnreachable = maxPossible !== null && floor !== null && maxPossible < floor
    const budgetAllowsOverCap = maxPossible !== null && cap !== null && maxPossible > cap
    let paceText: string | null = null
    if (remainingDays > 0 && (dailyMax !== null || dailyMin !== null)) {
      const parts: string[] = []
      if (dailyMin !== null && dailyMax !== null) parts.push(`Entre ${moneyText(decReq(dailyMin))} e ${moneyText(decReq(dailyMax))} por dia nos ${remainingDays} dias restantes`)
      else if (dailyMax !== null) parts.push(`Até ${moneyText(decReq(dailyMax))} por dia nos ${remainingDays} dias restantes`)
      else parts.push(`Pelo menos ${moneyText(decReq(dailyMin ?? 0))} por dia nos ${remainingDays} dias restantes`)
      if (currentDaily !== null) parts.push(` (ritmo atual ${moneyText(decReq(currentDaily))}/dia)`)
      if (configured) parts.push(`; orçamento diário das campanhas da marca: ${moneyText(decReq(configured.daily))}`)
      parts.push('.')
      paceText = parts.join('')
    }

    const listings = [...acc.listings.values()]
    const minSpend = Math.max(10, acc.spend * 0.01)
    const receive = listings
      .filter((i) => i.spend >= minSpend && i.revenue > 0)
      .sort((a, b) => b.revenue / b.spend - a.revenue / a.spend)
      .slice(0, 5)
    const notAdvertised = listings
      .filter((i) => !i.advertised && i.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 3)
    const wasted = listings
      .filter((i) => i.spend > 0 && i.revenue + i.attributed === 0)
      .sort((a, b) => b.spend - a.spend)
    const weak = listings
      .filter((i) => i.spend >= minSpend && i.revenue + i.attributed > 0)
      .sort((a, b) => a.revenue / a.spend - b.revenue / b.spend)
    const cut = [...wasted, ...weak].slice(0, 5)
    const itemOut = (i: (typeof listings)[number]) => ({
      listing_id: i.listing_id,
      title: i.title,
      spend: dec(i.spend),
      revenue: dec(i.revenue),
      attributed_revenue: dec(i.attributed),
      own_roas: i.spend > 0 ? dec(i.revenue / i.spend) : null,
    })

    return {
      brand,
      rule: {
        cap_amount: dec(cap),
        floor_pct: dec(floorPct),
        floor_base: floorPct !== null ? baseKind : null,
        target_revenue: dec(target),
        floor_amount: dec(floorFixed),
        valid_from: (rule?.valid_from as string | null | undefined) ?? null,
        valid_to: (rule?.valid_to as string | null | undefined) ?? null,
        updated_at: (rule?.created_at as string | null | undefined) ?? null,
        author: (rule?.author as string | null | undefined) ?? null,
      },
      floor_pct_amount: dec(floorPctAmount),
      revenue_month: monthSales.length ? dec(acc.revenueMonth) : null,
      revenue_previous_month: prevSales.length ? dec(acc.revenuePrev) : null,
      revenue_ads_days: adsDays ? dec(acc.revenueAdsDays) : null,
      floor_base_value: dec(baseValue),
      floor_base_estimated: baseEstimated,
      floor_amount: dec(floor),
      spend: adsDays ? dec(acc.spend) : null,
      projection: dec(projection),
      attributed_revenue: adsDays ? dec(acc.attributed) : null,
      tacos: adsDays && salesOk ? dec(pct(acc.spend, acc.revenueAdsDays)) : null,
      to_floor: floor !== null && effective !== null ? dec(Math.max(floor - effective, 0)) : null,
      room_to_cap: cap !== null && effective !== null ? dec(cap - effective) : null,
      status,
      pace: {
        remaining_days: remainingDays,
        current_daily: dec(currentDaily),
        daily_max_to_cap: dec(dailyMax),
        daily_min_to_floor: dec(dailyMin),
        campaigns_daily_budget: configured ? dec(configured.daily) : null,
        campaigns: configured ? [...configured.campaigns].sort() : [],
        max_possible: dec(maxPossible),
        floor_unreachable: floorUnreachable,
        budget_allows_over_cap: budgetAllowsOverCap,
        text: paceText,
      },
      listings_advertised: listings.filter((i) => i.advertised).length,
      suggestions: {
        receive: receive.map(itemOut),
        start_advertising: notAdvertised.map(itemOut),
        cut: cut.map(itemOut),
      },
    }
  })

  rows.sort((a, b) => {
    const aNo = a.brand === NO_BRAND ? 1 : 0
    const bNo = b.brand === NO_BRAND ? 1 : 0
    if (aNo !== bNo) return aNo - bNo
    const spendDiff = Number(b.spend ?? 0) - Number(a.spend ?? 0)
    if (spendDiff !== 0) return spendDiff
    return Number(b.revenue_month ?? 0) - Number(a.revenue_month ?? 0)
  })

  const unmapped = rows.find((r) => r.brand === NO_BRAND)
  const totalRevenue = rows.reduce((s, r) => s + Number(r.revenue_month ?? 0), 0)
  const totalSpend = rows.reduce((s, r) => s + Number(r.spend ?? 0), 0)
  const warnings: string[] = []
  if (adsDays && !salesOk) {
    warnings.push('As vendas importadas não cobrem o período dos Ads: TACOS por marca fica indisponível e o faturamento por marca é de um recorte. Importe as vendas do mês inteiro.')
  }
  if (!adsDays) warnings.push('Nenhum relatório de Ads publicado dentro do mês: gasto, projeção e situação ficam vazios.')
  else if (adsDays < bounds.days) {
    warnings.push(`Gasto até ${adsTo ?? '?'} (${adsDays} de ${bounds.days} dias); a situação usa a projeção do gasto até o fim do mês (estimativa).`)
  }
  if (unmapped && totalRevenue > 0 && Number(unmapped.revenue_month ?? 0) > 0) {
    const share = pct(Number(unmapped.revenue_month), totalRevenue) ?? 0
    warnings.push(`${share.toFixed(1).replace('.', ',')}% do faturamento do mês está sem marca e não entra em piso nem limite de nenhuma marca. Informe a marca dos anúncios pendentes.`)
  }

  return {
    month: latestMonth,
    simulated: Boolean(params.rulesOverride?.length),
    remaining_days: remainingDays,
    days_in_month: bounds.days,
    ads_coverage: { days: adsDays, from: adsFrom, to: adsTo, complete: adsDays >= bounds.days },
    sales_coverage: { to: salesTo, complete: salesComplete },
    previous_month: previous,
    rows,
    totals: {
      revenue_month: monthSales.length ? dec(totalRevenue) : null,
      spend: adsDays ? dec(totalSpend) : null,
      unmapped_revenue: unmapped ? (unmapped.revenue_month ?? '0.00') : '0.00',
      unmapped_spend: unmapped ? unmapped.spend : null,
      conflicts: 0,
    },
    rules_help: {
      teto: 'valor máximo aprovado em R$ por mês; passou do limite = gasto maior que o limite; vai passar = projeção maior que o limite.',
      vigencia: 'cada regra vale a partir de um mês, até outro ou sem fim; nos meses seguintes ela continua valendo até você salvar outra. Mudar a regra de um mês não apaga as anteriores.',
      ritmo: 'por dia daqui ao fim do mês = (limite ou piso − gasto até o último dia publicado) ÷ dias restantes; orçamento diário = soma das campanhas ativas com o nome da marca no relatório de campanhas.',
      piso: '% do faturamento bruto da marca e/ou valor mínimo em R$ (vale o maior); abaixo do piso = projeção do gasto menor que o piso.',
      mes_anterior: 'faturamento da marca no mês anterior inteiro (conhecido antes do mês).',
      mes_atual: 'faturamento da marca no mês; enquanto o mês não fecha, projetado pelo ritmo (estimativa).',
      meta: 'faturamento-meta da marca informado por você.',
      receive: 'anúncios da marca com gasto de pelo menos R$ 10 (ou 1% do gasto da marca) e venda própria, em ordem de venda própria por real gasto.',
      start_advertising: 'anúncios da marca que mais venderam no mês sem nenhum gasto de Ads.',
      cut: 'primeiro anúncios com gasto e nenhuma venda própria nem receita atribuída (maior gasto primeiro); depois os de menor venda própria por real gasto.',
    },
    warnings,
  }
}
