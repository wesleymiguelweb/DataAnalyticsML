/**
 * De onde veio cada venda (docs/contracts/sales_origin.md).
 *
 * Publicidade ou orgânica: a coluna "Venda por publicidade" da planilha de vendas, venda a venda.
 * Direta ou indireta: só os relatórios de Mercado Ads dizem, pelo par anúncio clicado × anúncio vendido.
 * A receita que os Ads declaram inclui vendas canceladas e devolvidas depois; por isso orgânica nunca é "total − Ads".
 */
import { accountAds } from './adsPeriods'
import { MIN_ADS_COVERAGE, digits, originOf, recognized, shiftDay, summarize, adsMargins, type CostData, type Origin } from './costs'
import type { AdsSalesRow, SalesLine } from './mlParsers'

export type OriginData = CostData & { adsSalesRows: readonly AdsSalesRow[] }
type Options = { from?: string | null; to?: string | null }

const revenueOf = (lines: readonly SalesLine[]) => lines.reduce((s, l) => s + (l.line_amount ?? 0), 0)
const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const ratio = (a: number, b: number, k = 100) => (b > 0 ? (a / b) * k : null)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pt = (n: number, places = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })

export type OriginSplit = { known: boolean; total: number; ads: number; organic: number; adsPct: number | null; organicPct: number | null }

/** Receita válida por origem. `known` é falso quando a planilha não traz a coluna em alguma venda: aí não se separa. */
export function splitByOrigin(lines: readonly SalesLine[]): OriginSplit {
  const valid = lines.filter(recognized)
  const known = valid.length > 0 && valid.every((l) => originOf(l) !== null)
  const total = revenueOf(valid)
  const ads = revenueOf(valid.filter((l) => l.ad_sale === true))
  return { known, total, ads, organic: total - ads, adsPct: known ? ratio(ads, total) : null, organicPct: known ? ratio(total - ads, total) : null }
}

const sameTitle = (a: string | null, b: string | null) => Boolean(a && b) && a!.trim().toLowerCase() === b!.trim().toLowerCase()

/**
 * Pares clicado × vendido que o Mercado Livre conta como venda direta: o mesmo anúncio ou outro anúncio do mesmo
 * produto. O relatório de vendas não diz isso; sai da diferença entre a receita direta do anúncio e a do próprio par.
 */
export function directPairs(data: Pick<OriginData, 'adsSalesRows' | 'adsRows'>): Set<AdsSalesRow> {
  const keyOf = (from: string, campaign: string, id: string) => `${from}|${campaign}|${digits(id)}`
  const direct = new Set<AdsSalesRow>()
  const own = new Map<string, number>()
  const others = new Map<string, AdsSalesRow[]>()
  for (const r of data.adsSalesRows) {
    const key = keyOf(r.period_start, r.campaign_name, r.sponsored_id)
    if (r.same_listing) { direct.add(r); own.set(key, (own.get(key) ?? 0) + r.revenue) }
    else others.set(key, [...(others.get(key) ?? []), r])
  }
  const declared = new Map<string, number>()
  for (const r of data.adsRows) {
    if (r.direct_revenue === null) continue
    const key = keyOf(r.period_start, r.campaign, r.ad_id)
    declared.set(key, (declared.get(key) ?? 0) + r.direct_revenue)
  }
  for (const [key, rows] of others) {
    const twins = rows.filter((r) => sameTitle(r.sold_title, r.sponsored_title))
    const total = declared.get(key)
    if (total === undefined) { twins.forEach((r) => direct.add(r)); continue }
    const rest = total - (own.get(key) ?? 0)
    if (rest < 0.05) continue
    const fits = (list: AdsSalesRow[]) => Math.abs(list.reduce((s, r) => s + r.revenue, 0) - rest) < 0.05
    const pool = [...twins, ...rows.filter((r) => !twins.includes(r))].slice(0, 12)
    let found = fits(twins) ? twins : null
    for (let mask = 1; !found && mask < 1 << pool.length; mask++) {
      const pick = pool.filter((_, i) => mask & (1 << i))
      if (fits(pick)) found = pick
    }
    for (const r of found ?? twins) direct.add(r)
  }
  return direct
}

type Block = { from: string; to: string; byListing: Map<string, { direct: number; indirect: number }> }
function pairBlocks(data: OriginData): Block[] {
  const direct = directPairs(data)
  const blocks = new Map<string, Block>()
  for (const r of data.adsSalesRows) {
    const key = `${r.period_start}|${r.period_end}`
    const block = blocks.get(key) ?? { from: r.period_start, to: r.period_end, byListing: new Map() }
    blocks.set(key, block)
    const id = digits(r.sold_id)
    const v = block.byListing.get(id) ?? { direct: 0, indirect: 0 }
    v[direct.has(r) ? 'direct' : 'indirect'] += r.revenue
    block.byListing.set(id, v)
  }
  return [...blocks.values()]
}

export type DirectSplit = { direct: number; indirect: number; unknown: number; exactPct: number | null }

/**
 * Separa as vendas válidas por publicidade em diretas e indiretas. Anúncio que só vendeu de um jeito no período é
 * exato; o que vendeu dos dois é dividido na proporção que os Ads declararam para ele.
 */
export function splitDirect(lines: readonly SalesLine[], blocks: readonly Block[]): DirectSplit {
  const out = { direct: 0, indirect: 0, unknown: 0 }
  let exact = 0
  for (const l of lines) {
    if (l.ad_sale !== true || !recognized(l)) continue
    const value = l.line_amount ?? 0
    const v = blocks.find((b) => l.order_date >= b.from && l.order_date <= b.to)?.byListing.get(digits(l.listing_id))
    const sum = v ? v.direct + v.indirect : 0
    if (!v || sum <= 0) { out.unknown += value; continue }
    out.direct += (value * v.direct) / sum
    out.indirect += (value * v.indirect) / sum
    if (v.direct === 0 || v.indirect === 0) exact += value
  }
  const known = out.direct + out.indirect
  return { ...out, exactPct: ratio(exact, known) }
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const labelOf = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]}/${ym.slice(2, 4)}`
const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1

export function buildSalesOrigin(data: OriginData, opts: Options): Record<string, unknown> {
  const range = data.dataRange.vendas
  if (!range) return { status: 'unavailable', reason: 'Importe a planilha de vendas: é ela que marca cada venda como publicidade ou orgânica.' }
  const from = opts.from && opts.from > range.from ? opts.from : range.from
  const to = opts.to && opts.to < range.to ? opts.to : range.to
  const inside = (l: SalesLine, a = from, b = to) => l.order_date >= a && l.order_date <= b
  const all = data.salesLines.filter((l) => inside(l))
  const split = splitByOrigin(all)
  if (all.length === 0) return { status: 'unavailable', reason: 'Nenhuma venda neste período.' }
  if (!split.known) return { status: 'unavailable', reason: 'A planilha de vendas deste período não traz a coluna "Venda por publicidade". Exporte de novo em Vendas › Excel com todas as colunas e importe.' }

  const blocks = pairBlocks(data)
  const side = (origin: Origin) => {
    const own = all.filter((l) => originOf(l) === origin)
    const valid = own.filter(recognized)
    const sum = summarize(valid, data.costs)
    const orders = new Set(valid.map((l) => l.order_number)).size
    return {
      id: origin, orders, units: Math.round(sum.units), revenue: m2(sum.revenue), share_pct: m2(ratio(sum.revenue, split.total)), ticket: m2(ratio(sum.revenue, orders, 1)),
      lost_revenue: m2(revenueOf(own) - sum.revenue), lost_pct: m2(ratio(revenueOf(own) - sum.revenue, revenueOf(own))),
      payout: m2(sum.payout), payout_pct: m2(ratio(sum.payout, sum.revenue)),
      contribution: m2(sum.contribution), margin_pct: m2(sum.contribution !== null ? ratio(sum.contribution, sum.revenue) : null), cost_status: sum.status,
    }
  }
  const adsLines = all.filter((l) => l.ad_sale === true)
  const covered = adsLines.filter((l) => blocks.some((b) => l.order_date >= b.from && l.order_date <= b.to))
  const direct = splitDirect(covered, blocks)
  const directBase = direct.direct + direct.indirect
  const directSides = directBase > 0 ? {
    status: covered.length === adsLines.length ? 'ok' : 'partial',
    period: { from: [from, blocks.map((b) => b.from).sort()[0]].sort()[1], to: [to, blocks.map((b) => b.to).sort().at(-1)!].sort()[0] },
    direct: m2(direct.direct), indirect: m2(direct.indirect), unknown: m2(direct.unknown),
    direct_pct: m2(ratio(direct.direct, directBase)), indirect_pct: m2(ratio(direct.indirect, directBase)), exact_pct: m2(direct.exactPct),
  } : { status: 'unavailable', reason: 'Para separar venda direta de indireta, importe o relatório Mercado Ads › Relatórios › Vendas por publicidade deste período.' }

  // Conferência: o que os Ads declaram × o que a planilha de vendas marca, nos mesmos dias.
  const account = accountAds(data, from, to)
  const adsDays = [...account.days].sort()
  const sameDays = adsLines.filter((l) => account.days.has(l.order_date))
  const markedGross = revenueOf(sameDays)
  const markedValid = revenueOf(sameDays.filter(recognized))
  const hasAds = account.facts.length > 0 && account.spend > 0
  const salesSameDays = splitByOrigin(all.filter((l) => account.days.has(l.order_date)))
  const margins = adsMargins(data, from, to)
  const real = markedValid > 0 ? (account.spend / markedValid) * 100 : null
  const ads = hasAds ? {
    status: 'ok', period: { from: adsDays[0], to: adsDays.at(-1) }, spend: m2(account.spend), declared: m2(account.revenue), marked: m2(markedGross), valid: m2(markedValid), lost: m2(markedGross - markedValid),
    difference_pct: m2(ratio(account.revenue - markedGross, markedGross)), acos_declared: m2(ratio(account.spend, account.revenue)), acos_valid: m2(real),
    roas_declared: m2(ratio(account.revenue, account.spend, 1)), roas_valid: m2(ratio(markedValid, account.spend, 1)), tacos: m2(ratio(account.spend, salesSameDays.total)),
    break_even_acos: m2(margins.account.breakEven),
  } : { status: 'unavailable', reason: 'Sem relatório de campanhas neste período: o gasto e o ACOS ficam em branco, mas a divisão acima não depende deles.' }

  const months = [...new Set(all.map((l) => l.order_month))].sort()
  const series = months.map((month) => {
    const lines = all.filter((l) => l.order_month === month)
    const s = splitByOrigin(lines)
    const own = lines.filter((l) => l.ad_sale === true)
    const whole = own.length > 0 && own.every((l) => blocks.some((b) => l.order_date >= b.from && l.order_date <= b.to))
    const d = whole ? splitDirect(own, blocks) : null
    return { month, label: labelOf(month), organic: m2(s.organic), ads: m2(s.ads), direct: d ? m2(d.direct) : null, indirect: d ? m2(d.indirect) : null, ads_undetailed: d ? m2(d.unknown) : m2(s.ads), ads_pct: m2(s.adsPct), days: new Set(lines.map((l) => l.order_date)).size }
  })

  // Comparação: o mesmo número de dias logo antes, ou, sem período escolhido, o último mês contra os mesmos dias do anterior.
  const lastMonth = months.at(-1)!
  const chosen = Boolean(opts.from || opts.to)
  const cur = chosen ? { from, to } : { from: `${lastMonth}-01`, to }
  const len = daysIn(cur.from, cur.to)
  const prevStart = shiftDay(`${lastMonth}-01`, -1).slice(0, 7)
  const prev = chosen ? { from: shiftDay(cur.from, -len), to: shiftDay(cur.from, -1) } : { from: `${prevStart}-01`, to: shiftDay(`${prevStart}-01`, len - 1) }
  const now = splitByOrigin(data.salesLines.filter((l) => inside(l, cur.from, cur.to)))
  const before = splitByOrigin(data.salesLines.filter((l) => inside(l, prev.from, prev.to)))
  const comparable = prev.from >= range.from && before.known && before.total > 0 && now.known
  const change = comparable ? {
    current: cur, previous: prev, organic_pct: m2(ratio(now.organic - before.organic, before.organic)), ads_pct: m2(ratio(now.ads - before.ads, before.ads)),
    organic_amount: m2(now.organic - before.organic), ads_amount: m2(now.ads - before.ads), share_points: m2((now.adsPct ?? 0) - (before.adsPct ?? 0)),
  } : null

  const findings: string[] = []
  if (change) {
    const o = Number(change.organic_pct)
    const a = Number(change.ads_pct)
    const when = chosen ? `nos ${len} dias anteriores` : `nos mesmos dias de ${labelOf(prevStart)}`
    findings.push(`${chosen ? 'No período' : `Em ${labelOf(lastMonth)}`}, a venda orgânica ${o >= 0 ? 'subiu' : 'caiu'} ${pt(Math.abs(o), 1)}% e a por publicidade ${a >= 0 ? 'subiu' : 'caiu'} ${pt(Math.abs(a), 1)}% contra o vendido ${when}.`)
    if (a > 5 && o < -5) findings.push('Publicidade cresce enquanto a orgânica cai. Pode ser troca: o anúncio pagando por quem já compraria. Teste pausar os Ads de alguns produtos que vendem sozinhos e compare o total.')
  }
  if (hasAds && markedGross - markedValid > 0) findings.push(`Dos ${brl(markedGross)} vendidos por publicidade, ${brl(markedGross - markedValid)} (${pt(((markedGross - markedValid) / markedGross) * 100)}%) foram cancelados ou devolvidos. O ACOS sobre o que ficou é ${pt(real ?? 0, 1)}%, e não ${pt((account.spend / account.revenue) * 100, 1)}%.`)
  if (directBase > 0) findings.push(`${pt((direct.indirect / directBase) * 100)}% da venda por publicidade é indireta: a pessoa clicou em um anúncio e comprou outro produto da loja.`)

  const [adsSide, organicSide] = [side('publicidade'), side('organica')]
  return {
    status: 'ok', currency_code: 'BRL', period: { from, to }, data_as_of: range.to, calculated_at: new Date().toISOString(),
    headline: `De cada R$ 100 vendidos, R$ ${pt(split.organicPct ?? 0)} vêm sem publicidade e R$ ${pt(split.adsPct ?? 0)} por publicidade.`,
    findings, total: { revenue: m2(split.total), orders: adsSide.orders + organicSide.orders }, sides: [organicSide, adsSide], direct: directSides, ads, series, change,
    how_to_read: [
      'Orgânica é a venda que o Mercado Livre não marcou como publicidade. Inclui busca, favoritos, recompra e visitas de fora.',
      'Direta: comprou o produto do anúncio em que clicou, mesmo que por outro anúncio do mesmo produto. Indireta: clicou em um produto e comprou outro.',
      `Quando o mesmo anúncio vendeu dos dois jeitos, o valor é dividido na proporção dos Ads${directBase > 0 ? `; ${pt(direct.exactPct ?? 0)}% do valor não precisou dessa divisão` : ''}.`,
      'Marcada como publicidade não quer dizer causada por ela: parte dessas pessoas compraria sem o anúncio.',
    ],
  }
}

const FLAGS = {
  depende: 'Depende de Ads', perde: 'Ads dá prejuízo', sozinho: 'Vende sozinho', testar: 'Testar Ads', equilibrado: 'Equilibrado', pouco: 'Poucas vendas',
} as const
export type OriginFlag = keyof typeof FLAGS
/** Abaixo disso a divisão do produto muda com uma venda só. */
const MIN_ORDERS = 5

export function buildOriginProducts(data: OriginData, opts: Options & { show?: string; search?: string; page?: number; pageSize?: number }): Record<string, unknown> {
  const inside = (d: string) => (!opts.from || d >= opts.from) && (!opts.to || d <= opts.to)
  const account = accountAds(data, opts.from, opts.to)
  const spend = new Map<string, number>()
  for (const r of data.adsRows) if (inside(r.period_start) && inside(r.period_end)) spend.set(digits(r.ad_id), (spend.get(digits(r.ad_id)) ?? 0) + r.spend)
  const blocks = pairBlocks(data)
  const margins = adsMargins(data, opts.from, opts.to)
  const groups = new Map<string, SalesLine[]>()
  for (const l of data.salesLines) {
    if (!recognized(l) || !inside(l.order_date) || originOf(l) === null) continue
    const id = digits(l.listing_id)
    if (id) groups.set(id, [...(groups.get(id) ?? []), l])
  }
  const rows = [...groups].map(([id, lines]) => {
    const s = splitByOrigin(lines)
    const orders = lines.length
    const cost = spend.get(id) ?? 0
    // O gasto só existe nos dias com relatório de Ads; a venda comparada com ele precisa ser dos mesmos dias.
    const paired = splitByOrigin(lines.filter((l) => account.days.has(l.order_date)))
    const acos = cost > 0 ? ratio(cost, paired.ads) : null
    const limit = margins.listings.get(id)?.pct ?? null
    const d = splitDirect(lines, blocks)
    // Relatório que cobre só parte das vendas do anúncio não serve para dizer quanto dele é indireto.
    const detailed = d.direct + d.indirect > 0 && d.unknown <= s.ads * 0.1
    const loses = cost > 0 && limit !== null && paired.ads > 0 && cost > (paired.ads * limit) / 100
    const flag: OriginFlag = loses ? 'perde' : orders < MIN_ORDERS ? 'pouco' : (s.adsPct ?? 0) >= 70 ? 'depende' : (s.organicPct ?? 0) >= 70 ? (cost > 0 ? 'sozinho' : 'testar') : 'equilibrado'
    return {
      listing_id: id, sku: lines.find((l) => l.sku)?.sku ?? null, title: lines.find((l) => l.title)?.title ?? null, orders, revenue: m2(s.total), organic: m2(s.organic), ads: m2(s.ads), ads_pct: m2(s.adsPct),
      ...(detailed ? { direct: m2(d.direct), indirect: m2(d.indirect) } : { direct: null, indirect: null }), ads_spend: account.days.size > 0 ? m2(cost) : null, acos_valid: m2(acos), flag, flag_label: FLAGS[flag],
    }
  }).sort((a, b) => Number(b.revenue) - Number(a.revenue))
  const fold = (v: string) => v.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const needle = fold(opts.search ?? '').trim()
  const counts = Object.fromEntries([['todos', rows.length], ...Object.keys(FLAGS).map((k) => [k, rows.filter((r) => r.flag === k).length])])
  const list = rows.filter((r) => (!opts.show || r.flag === opts.show) && (!needle || fold(`${r.title} ${r.sku} ${r.listing_id}`).includes(needle)))
  const size = Math.min(100, Math.max(1, opts.pageSize ?? 25))
  const page = Math.min(Math.max(1, opts.page ?? 1), Math.max(1, Math.ceil(list.length / size)))
  return { items: list.slice((page - 1) * size, page * size), total: rows.length, filtered_total: list.length, page, page_size: size, counts, margin_known: margins.account.coveragePct !== null && margins.account.coveragePct >= MIN_ADS_COVERAGE }
}

/** Anúncios que trazem o comprador para outros produtos: cortar um deles derruba venda que não aparece no próprio ACOS. */
export function buildIndirectFlows(data: OriginData, opts: Options): Record<string, unknown> {
  const direct = directPairs(data)
  const inside = (r: AdsSalesRow) => (!opts.from || r.period_end >= opts.from) && (!opts.to || r.period_start <= opts.to)
  const map = new Map<string, { id: string; title: string | null; own: number; other: number; sold: Map<string, { title: string | null; revenue: number }> }>()
  for (const r of data.adsSalesRows.filter(inside)) {
    const id = digits(r.sponsored_id)
    const g = map.get(id) ?? { id, title: r.sponsored_title, own: 0, other: 0, sold: new Map() }
    map.set(id, g)
    if (direct.has(r)) { g.own += r.revenue; continue }
    g.other += r.revenue
    const sold = g.sold.get(digits(r.sold_id)) ?? { title: r.sold_title, revenue: 0 }
    sold.revenue += r.revenue
    g.sold.set(digits(r.sold_id), sold)
  }
  const items = [...map.values()].filter((g) => g.other > 0).sort((a, b) => b.other - a.other).slice(0, 10).map((g) => ({
    listing_id: g.id, title: g.title, direct: m2(g.own), indirect: m2(g.other), indirect_pct: m2(ratio(g.other, g.own + g.other)),
    sold: [...g.sold.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 3).map((x) => ({ title: x.title, revenue: m2(x.revenue) })),
  }))
  return items.length > 0 ? { status: 'ok', items } : { status: 'unavailable', reason: 'Importe o relatório Vendas por publicidade para ver quais anúncios vendem outros produtos.', items: [] }
}
