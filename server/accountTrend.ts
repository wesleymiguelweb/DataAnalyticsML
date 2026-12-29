import { accountAds } from './adsPeriods'
import type { StoreSnapshot } from './mlAnalytics'
import type { BusinessRow, TrafficRow } from './mlParsers'

/**
 * Evolução da conta (docs/contracts/account_trend.md): série mensal, comparação de dois meses com a decomposição que fecha
 * (vendas brutas = visitas × conversão × unidades por venda × preço médio) e quanto a mídia custa por comprador novo.
 */
type Num = number | null
const s2 = (n: Num) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2).replace(/^-0\.00$/, '0.00'))
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (n: number, places = 1) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })}%`
const div = (a: Num, b: Num): Num => (a === null || b === null || b <= 0 ? null : a / b)
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const label = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]}/${ym.slice(2, 4)}`
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).getUTCDate()
const brDay = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`

function wilson(ok: number, n: number): [string | null, string | null] {
  if (n <= 0) return [null, null]
  const z = 1.96
  const p = Math.max(0, Math.min(1, ok / n))
  const d = 1 + (z * z) / n
  const c = (p + (z * z) / (2 * n)) / d
  const h = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d
  return [s2(Math.max(0, c - h) * 100), s2(Math.min(1, c + h) * 100)]
}

const RULES = {
  decomposition: 'Vendas brutas = visitas × conversão × unidades por venda × preço médio por unidade. Os efeitos somam a variação; separam contas, não causas.',
  partial: 'Mês em aberto é comparado pela média por dia: o total dele ainda vai crescer.',
  intent: 'Intenção de compra usa visitantes únicos como base.',
  tacos_gross: 'TACOS bruto = gasto em Ads ÷ vendas brutas do Mercado Livre no mês, com canceladas e devolvidas.',
  ads_share: 'Peso dos Ads = receita atribuída ÷ vendas brutas: atribuição, não venda a mais.',
  conversion_ci: 'Intervalo de confiança de 95% (Wilson) sobre as visitas únicas.',
  acquisition: 'Mídia por comprador novo = gasto em Ads ÷ todos os compradores novos da loja. É o mínimo: conta também quem compraria sem Ads.',
}
const FACTORS = {
  visits: { label: 'Visitas', words: ['menos visitas', 'mais visitas'] },
  conversion: { label: 'Conversão', words: ['conversão menor', 'conversão maior'] },
  units_per_sale: { label: 'Unidades por venda', words: ['menos unidades por venda', 'mais unidades por venda'] },
  price_per_unit: { label: 'Preço médio por unidade', words: ['preço médio menor (preço ou mistura de produtos)', 'preço médio maior (preço ou mistura de produtos)'] },
} as const
type FactorId = keyof typeof FACTORS

type Row = {
  month: string; label: string; grain: 'day' | 'month'; partial: boolean; days: number; last: string
  visits: Num; visitsTotal: Num; sales: Num; buyers: Num; units: Num; gross: Num; intentVisitors: Num; intentCount: Num
  conv: Num; ticket: Num; ups: Num; ppu: Num
}

function rowsOf(traffic: readonly TrafficRow[], asOf: string): Row[] {
  const by = new Map<string, TrafficRow[]>()
  for (const r of traffic) {
    const ym = r.period_date.slice(0, 7)
    const l = by.get(ym)
    // Linha do mês vale mais que a soma dos dias; as duas juntas contariam a venda duas vezes.
    if (!l || (r.grain === 'month' && l[0].grain === 'day')) by.set(ym, [r])
    else if (l[0].grain === r.grain) l.push(r)
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => {
    const sum = (f: (r: TrafficRow) => Num): Num => { const v = rows.map(f).filter((x): x is number => x !== null); return v.length > 0 ? v.reduce((a, b) => a + b, 0) : null }
    const total = daysIn(month)
    const grain = rows[0].grain
    const end = `${month}-${String(total).padStart(2, '0')}`
    const last = grain === 'day' ? rows.map((r) => r.period_date).sort().at(-1)! : rows[0].partial && asOf.slice(0, 7) === month && asOf < end ? asOf : end
    const days = grain === 'day' ? new Set(rows.map((r) => r.period_date)).size : Number(last.slice(8))
    const visits = sum((r) => r.visits_unique)
    const sales = sum((r) => r.sales_count)
    const units = sum((r) => r.units)
    const gross = sum((r) => r.gross)
    return {
      month, label: label(month), grain, partial: grain === 'month' ? rows[0].partial : days < total, days, last,
      visits, visitsTotal: sum((r) => r.visits_total), sales, buyers: sum((r) => r.buyers), units, gross, intentVisitors: sum((r) => r.intent_visitors), intentCount: sum((r) => r.intent_count),
      conv: visits && sales !== null ? (sales / visits) * 100 : null, ticket: div(gross, sales), ups: div(units, sales), ppu: div(gross, units),
    }
  })
}

/** Efeito de cada fator pela média logarítmica: a soma dá a variação, sem sobra de interação. */
function decompose(a: Row, b: Row) {
  const daily = a.partial || b.partial
  const need = [a.visits, b.visits, a.sales, b.sales, a.units, b.units, a.gross, b.gross]
  if (need.some((n) => n === null || n <= 0)) return { status: 'unavailable' as const, reason: 'Faltam visitas, vendas, unidades ou vendas brutas em um dos dois meses. Visitas e conversão vêm do relatório Desempenho dos produtos, por mês.' }
  const per = (n: number, r: Row) => (daily ? n / r.days : n)
  const g0 = per(a.gross!, a)
  const g1 = per(b.gross!, b)
  const weight = Math.abs(g1 - g0) < 1e-9 ? g0 : (g1 - g0) / Math.log(g1 / g0)
  const pairs: Array<[FactorId, number, number]> = [['visits', per(a.visits!, a), per(b.visits!, b)], ['conversion', a.conv!, b.conv!], ['units_per_sale', a.ups!, b.ups!], ['price_per_unit', a.ppu!, b.ppu!]]
  const factors = pairs.map(([id, x0, x1]) => ({ id, label: FACTORS[id].label, effect: s2(weight * Math.log(x1 / x0))!, change_pct: ((x1 / x0 - 1) * 100).toFixed(1) }))
  const change = Number(s2(g1)) - Number(s2(g0))
  let at = Number(s2(g0))
  const steps = factors.map((f) => { const from = at; at += Number(f.effect); return { id: f.id as string, label: f.label, kind: Number(f.effect) >= 0 ? 'up' : 'down', value: f.effect, start: s2(from)!, end: s2(at)! } })
  return {
    status: 'ok' as const, method: 'LMDI-I', basis: daily ? 'dia' : 'mes', base_gross: s2(g0)!, target_gross: s2(g1)!, change: s2(change)!, rounding: s2(change - factors.reduce((t, f) => t + Number(f.effect), 0))!, factors,
    steps: [{ id: 'base', label: a.label, kind: 'total', value: s2(g0)!, start: '0.00', end: s2(g0)! }, ...steps, { id: 'target', label: b.label, kind: 'total', value: s2(g1)!, start: '0.00', end: s2(g1)! }],
  }
}
type Decomposition = ReturnType<typeof decompose>

function why(d: Extract<Decomposition, { status: 'ok' }>): string {
  const falling = Number(d.change) < 0
  const big = d.factors.filter((f) => Math.abs(Number(f.effect)) >= Math.abs(Number(d.change)) * 0.05).sort((a, b) => Math.abs(Number(b.effect)) - Math.abs(Number(a.effect)))
  const list = (l: typeof big) => l.map((f) => `${brl(Math.abs(Number(f.effect)))} por ${FACTORS[f.id].words[Number(f.effect) < 0 ? 0 : 1]}`).join(' e ')
  const same = big.filter((f) => Number(f.effect) < 0 === falling)
  const other = big.filter((f) => Number(f.effect) < 0 !== falling)
  return `${list(same)}${other.length > 0 ? `; em sentido contrário, ${list(other)}` : ''}`
}

function compare(a: Row, b: Row) {
  const bound = b.partial === a.partial ? null : b.partial ? 'lower' as const : 'upper' as const
  const change = (x: Num, y: Num, places = 2, limit: typeof bound = null) => ({
    base: x === null ? null : x.toFixed(places), target: y === null ? null : y.toFixed(places), diff: x === null || y === null ? null : (y - x).toFixed(places), pct: x === null || y === null || x === 0 ? null : s2((y / x - 1) * 100), bound: limit,
  })
  const open = [a, b].filter((r) => r.partial)
  return {
    base: a.month, target: b.month, base_label: a.label, target_label: b.label, status: open.length > 0 ? 'partial' as const : 'ok' as const, bound,
    reasons: open.map((r) => `${r.label} vai até ${brDay(r.last)}. Os totais ainda crescem; visitas, conversão e preço são comparados pela média por dia.`),
    changes: {
      gross: change(a.gross, b.gross, 2, bound), sales_count: change(a.sales, b.sales, 0, bound), units: change(a.units, b.units, 0, bound), visits_unique: change(a.visits, b.visits, 0, bound),
      conversion_pct: change(a.conv, b.conv), ticket: change(a.ticket, b.ticket), price_per_unit: change(a.ppu, b.ppu), units_per_sale: change(a.ups, b.ups, 3),
    },
    decomposition: decompose(a, b),
  }
}

/** Ads do mês nos mesmos dias das vendas brutas. Com menos dias, só o custo por pedido (numerador e denominador iguais) fica de pé. */
function adsOf(row: Row, data: Pick<StoreSnapshot, 'campaignSummaryRows' | 'campaignPlacementRows' | 'adsRows'>, business: ReadonlyMap<string, BusinessRow>) {
  const ads = accountAds(data, `${row.month}-01`, row.last)
  const empty = { days_covered: null as number | null, spend: null as string | null, attributed_revenue: null as string | null, acos: null as string | null, tacos_gross: null as string | null, ads_share_pct: null as string | null, bound: null, orders: null as number | null, cost_per_order: null as string | null, new_buyers: null as number | null, cost_per_new_buyer: null as string | null }
  if (ads.facts.length === 0) return ads.coarse.length === 0 ? null : { ...empty, status: 'crosses_month' as const, note: 'O relatório de Ads cruza a virada do mês: não dá para separar o gasto deste mês. Exporte o mês fechado.' }
  const needed = Number(row.last.slice(8))
  const complete = ads.days.size >= needed
  const base = { ...empty, days_covered: ads.days.size, spend: s2(ads.spend), attributed_revenue: s2(ads.revenue), orders: ads.orders, cost_per_order: s2(div(ads.spend, ads.orders)) }
  if (!complete) return { ...base, status: 'incomplete' as const, note: `O relatório de Ads cobre ${ads.days.size} de ${needed} dias: sem TACOS nem custo por comprador novo.` }
  const biz = business.get(row.month)
  const fresh = biz?.new_buyers ?? null
  const gross = row.gross !== null && row.gross > 0 ? row.gross : null
  return {
    ...base, status: 'complete' as const, acos: s2(ads.revenue > 0 ? (ads.spend / ads.revenue) * 100 : null), tacos_gross: s2(gross && (ads.spend / gross) * 100), ads_share_pct: s2(gross && (ads.revenue / gross) * 100),
    new_buyers: fresh, cost_per_new_buyer: s2(div(ads.spend, fresh)),
    note: [row.partial ? `Mês em aberto: Ads e vendas vão até ${brDay(row.last)}.` : null, fresh === null ? 'Compradores novos vêm do relatório Evolução do negócio, que não cobre este mês.' : null].filter(Boolean).join(' ') || null,
  }
}

export function buildAccountTrend(input: {
  traffic: readonly TrafficRow[]; fromSales: boolean; dataAsOf: string; business: readonly BusinessRow[]
  ads: Pick<StoreSnapshot, 'campaignSummaryRows' | 'campaignPlacementRows' | 'adsRows'>
}, opts: { base?: string | null; target?: string | null } = {}): Record<string, unknown> | null {
  if (input.traffic.length === 0) return null
  const rows = rowsOf(input.traffic, input.dataAsOf)
  const business = new Map(input.business.filter((b) => b.row_kind === 'month').map((b) => [b.label, b]))
  const complete = rows.filter((r) => !r.partial)
  const first = complete[0] ?? rows[0]
  const index = (v: Num, base: Num) => (v !== null && base !== null && base > 0 ? ((v / base) * 100).toFixed(1) : null)
  const count = (n: Num) => (n === null ? null : String(Math.round(n)))
  const months = rows.map((r) => {
    const [low, high] = r.visits && r.sales !== null ? wilson(r.sales, r.visits) : [null, null]
    return {
      month: r.month, label: r.label, source: r.grain === 'month' ? 'mes' : 'dia', status: r.partial ? 'partial' : 'complete', partial_reason: r.partial ? `Os dados vão até ${brDay(r.last)}: exporte de novo no fim do mês.` : null,
      days_in_month: daysIn(r.month), days_covered: r.days, visits_unique: count(r.visits), visits_total: count(r.visitsTotal), sales_count: count(r.sales), buyers: count(r.buyers), units: count(r.units), gross: s2(r.gross),
      conversion_pct: s2(r.conv), conversion_ci_low_pct: low, conversion_ci_high_pct: high, ticket: s2(r.ticket), units_per_sale: r.ups === null ? null : r.ups.toFixed(3), price_per_unit: s2(r.ppu),
      intent_pct: s2(r.visits && r.intentVisitors !== null ? (r.intentVisitors / r.visits) * 100 : null), intent_per_buyer: s2(div(r.intentCount, r.buyers)), intent_status: r.visits && r.intentVisitors !== null ? 'ok' : 'unavailable',
      ads: adsOf(r, input.ads, business),
      index: r.partial ? null : { visits: index(r.visits, first.visits), conversion: index(r.conv, first.conv), ticket: index(r.ticket, first.ticket), price_per_unit: index(r.ppu, first.ppu), gross: index(r.gross, first.gross) },
    }
  })

  const find = (m: string | null | undefined) => rows.find((r) => r.month === m)
  const target = find(opts.target) ?? complete.at(-1) ?? rows.at(-1)!
  const before = find(opts.base) ?? rows[rows.indexOf(target) - 1]
  const peak = complete.filter((r) => r.gross !== null).reduce<Row | null>((p, r) => (p === null || r.gross! > p.gross! ? r : p), null)
  const latest = complete.at(-1)
  const fromPeak = peak && latest && peak !== latest ? compare(peak, latest) : null
  const last = rows.length > 1 ? compare(rows.at(-2)!, rows.at(-1)!) : null

  const insights: Array<{ id: string; tone: 'neutral' | 'positive' | 'negative' | 'warning'; text: string }> = []
  if (peak && latest) {
    insights.push(peak === latest ? { id: 'peak', tone: 'positive', text: `${latest.label} é o maior mês da série, com ${brl(latest.gross!)}.` }
      : { id: 'peak', tone: 'negative', text: `O maior mês foi ${peak.label}, com ${brl(peak.gross!)}. ${latest.label} fechou em ${brl(latest.gross ?? 0)}, ${pct((1 - (latest.gross ?? 0) / peak.gross!) * 100)} abaixo.${fromPeak?.decomposition.status === 'ok' ? ` Da diferença: ${why(fromPeak.decomposition)}.` : ''}` })
  }
  if (last?.decomposition.status === 'ok') {
    const d = last.decomposition
    const up = Number(d.change) >= 0
    insights.push({ id: 'last', tone: up ? 'positive' : 'negative', text: `${last.target_label} vende ${brl(Math.abs(Number(d.change)))} ${d.basis === 'dia' ? 'por dia ' : ''}${up ? 'a mais' : 'a menos'} que ${last.base_label}: ${why(d)}.` })
  }
  const best = complete.filter((r) => r.conv !== null).reduce<Row | null>((p, r) => (p === null || r.conv! > p.conv! ? r : p), null)
  const now = rows.filter((r) => r.conv !== null).at(-1)
  if (best && now && best !== now) insights.push({ id: 'conversion', tone: 'negative', text: `Conversão (vendas ÷ visitas únicas): ${pct(best.conv!, 2)} em ${best.label}, a maior, contra ${pct(now.conv!, 2)} em ${now.label}.` })
  const paid = months.filter((m) => m.ads?.cost_per_new_buyer)
  const cost = paid.at(-1)
  if (cost?.ads) {
    const prev = paid.at(-2)
    insights.push({ id: 'acquisition', tone: prev && Number(cost.ads.cost_per_new_buyer) > Number(prev.ads!.cost_per_new_buyer) * 1.1 ? 'warning' : 'neutral', text: `Em ${cost.label}, a mídia custou ${brl(Number(cost.ads.cost_per_new_buyer))} por comprador novo${prev ? `, contra ${brl(Number(prev.ads!.cost_per_new_buyer))} em ${prev.label}` : ''}. É o mínimo: conta também quem compraria sem Ads. Cada pedido atribuído custou ${brl(Number(cost.ads.cost_per_order))}.` })
  }
  if (insights.length === 0) insights.push({ id: 'coverage', tone: 'neutral', text: `${rows.length} ${rows.length === 1 ? 'mês importado' : 'meses importados'}: são precisos dois para comparar.` })

  const totals = (f: (r: Row) => Num) => rows.reduce((t, r) => t + (f(r) ?? 0), 0)
  const hasGross = rows.some((r) => r.gross !== null)
  return {
    status: 'ok', currency: 'BRL', currency_code: 'BRL', calculated_at: new Date().toISOString(), data_as_of: input.dataAsOf,
    source: {
      label: input.fromSales ? 'Planilha de vendas (Mercado Livre)' : 'Relatório Métricas do desempenho dos seus produtos (Mercado Livre)',
      note: input.fromSales ? 'Vendas brutas, incluindo canceladas e devolvidas. Visitas e conversão dependem do relatório de desempenho dos produtos.' : 'Dado agregado do Mercado Livre importado: vendas brutas incluem canceladas e devolvidas.',
    },
    coverage: { from: rows[0].month, to: rows.at(-1)!.month, months: rows.length, complete: complete.length, partial: rows.filter((r) => r.partial).map((r) => r.month) },
    totals: {
      gross: hasGross ? s2(totals((r) => r.gross)) : null, sales_count: String(Math.round(totals((r) => r.sales))), units: String(Math.round(totals((r) => r.units))), includes_partial: rows.some((r) => r.partial),
      conversion_pct: s2(totals((r) => r.visits) > 0 ? (totals((r) => r.sales) / totals((r) => r.visits)) * 100 : null), ticket: hasGross ? s2(div(totals((r) => r.gross), totals((r) => r.sales))) : null, complete_months: complete.length,
    },
    comparison: before && before !== target ? compare(before, target) : null, from_peak: fromPeak,
    intent: { break_from: null, below_buyers: [] }, insights, rules: RULES, months,
  }
}
