import { accountAds, type AdsFact } from './adsPeriods'
import type { Adjustment } from './adsTuning'
import { commercialDates } from './commercialDates'
import { adsMargins, digits, recognized, shiftDay, type CostData } from './costs'
import type { StoreSnapshot } from './mlAnalytics'
import { whyRoasMoved, type RoasSum } from './roasWhy'

/** Funil de Ads por campanha e o que mudou no período (docs/contracts/ads_funnel.md). */
export const FUNNEL_RULES = {
  /** Pedidos da campanha para comparar com o resto da conta. */
  min_orders: 10,
  /** Vendas de cada lado para dizer que o preço mudou, e a diferença mínima. */
  price_sales: 3,
  price_change: 5,
  /** Itens listados por tipo de acontecimento; o resto entra na contagem. */
  max_items: 8,
} as const

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const pt = (n: number, places = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const div = (a: number, b: number) => (b > 0 ? a / b : null)
const median = (l: number[]) => { const s = [...l].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2 }

type Sum = RoasSum & { impressions: number; orders: number }
const zero = (): Sum => ({ impressions: 0, clicks: 0, orders: 0, revenue: 0, spend: 0 })
const add = (t: Sum, r: Sum): Sum => ({ impressions: t.impressions + r.impressions, clicks: t.clicks + r.clicks, orders: t.orders + r.orders, revenue: t.revenue + r.revenue, spend: t.spend + r.spend })
export function sumByCampaign(facts: readonly AdsFact[]): Map<string, Sum> {
  const out = new Map<string, Sum>()
  for (const f of facts) out.set(f.campaign, add(out.get(f.campaign) ?? zero(), f))
  return out
}

const rates = (s: Sum) => ({
  impressions: s.impressions, clicks: s.clicks, orders: s.orders, spend: m2(s.spend), attributed_revenue: m2(s.revenue),
  ctr_percent: s.impressions > 0 ? ((s.clicks / s.impressions) * 100).toFixed(3) : null, cpc: m2(div(s.spend, s.clicks)),
  conversion_percent: s.clicks > 0 ? m2((s.orders / s.clicks) * 100) : null, cost_per_order: m2(div(s.spend, s.orders)), ticket: m2(div(s.revenue, s.orders)), roas: m2(div(s.revenue, s.spend)),
})

/** Tamanho da barra de cada parte: 100 = três vezes melhor (ou pior) que o resto da conta. */
const bar = (weight: number) => Math.round(Math.max(-1, Math.min(1, weight / Math.log(3))) * 100)

/** Onde a campanha perde (ou ganha) contra o resto da conta. Só aponta quando o ROAS difere além do acaso. */
function against(own: Sum, rest: Sum) {
  const none = (status: 'sem_dado' | 'igual', text: string) => ({ status, gap_pct: null as string | null, main: null as string | null, parts: [] as Array<{ id: string; label: string; change_pct: string | null; bar_pct: number }>, text })
  if (own.orders < FUNNEL_RULES.min_orders) return none('sem_dado', own.orders === 0 ? 'Nenhum pedido no período.' : `Só ${own.orders} ${own.orders === 1 ? 'pedido' : 'pedidos'}: cedo para comparar.`)
  const why = whyRoasMoved(rest, own)
  if (!why) return none('sem_dado', 'Sem outra campanha com pedido para comparar.')
  const parts = why.parts.map((p) => ({ id: p.id, label: p.label, change_pct: m2(p.change_pct), bar_pct: bar(p.weight) }))
  const conv = [own, rest].map((s) => pt((s.orders / s.clicks) * 100, 2))
  const ticket = [own, rest].map((s) => brl(s.revenue / s.orders))
  const cpc = [own, rest].map((s) => brl(s.spend / s.clicks))
  if (why.noisy) return { ...none('igual', 'Perto do resto da conta: a diferença cabe na oscilação normal.'), gap_pct: m2(why.change_pct), parts }
  const low = why.change_pct < 0
  const text = {
    conversao: `${low ? 'Converte menos' : 'Converte mais'}: ${conv[0]}% dos cliques viram pedido, contra ${conv[1]}% no resto da conta.`,
    ticket: `${low ? 'Vende mais barato' : 'Vende itens de maior valor'}: ${ticket[0]} por pedido, contra ${ticket[1]}.`,
    cpc: `${low ? 'Paga mais pelo clique' : 'Paga menos pelo clique'}: ${cpc[0]}, contra ${cpc[1]}.`,
  }[why.main as 'conversao' | 'ticket' | 'cpc']
  return { status: low ? 'abaixo' as const : 'acima' as const, gap_pct: m2(why.change_pct), main: why.main, parts, text }
}

export function buildAdsFunnel(data: StoreSnapshot & CostData, from?: string | null, to?: string | null): Record<string, unknown> {
  const ads = accountAds(data, from, to)
  const calculated_at = new Date().toISOString()
  if (ads.facts.length === 0) {
    return { status: 'unavailable', calculated_at, reason: ads.coarse.length > 0 ? 'O relatório de Ads importado está agrupado em um período maior que o escolhido. Exporte Campanhas por dia.' : 'Sem relatório de Ads no período escolhido.' }
  }
  const days = [...ads.days].sort()
  const by = sumByCampaign(ads.facts)
  const total = [...by.values()].reduce(add, zero())
  const margins = adsMargins(data, from, to)
  const target = new Map<string, { day: string; value: number | null }>()
  for (const r of data.campaignSummaryRows) {
    if ((to && r.week_to > to) || (target.get(r.campaign)?.day ?? '') > r.week_to) continue
    target.set(r.campaign, { day: r.week_to, value: r.roas_target })
  }
  /** Até quanto um pedido pode custar em Ads sem dar prejuízo: valor por pedido × ACOS de equilíbrio. */
  const limitOf = (s: Sum, breakEven: number | null | undefined) => (breakEven == null || s.orders === 0 ? null : Math.max(0, ((s.revenue / s.orders) * breakEven) / 100))
  const line = (s: Sum, breakEven: number | null | undefined) => {
    const max = limitOf(s, breakEven)
    return { ...rates(s), max_cost_per_order: m2(max), limit_used_pct: max ? m2((s.spend / s.orders / max) * 100) : null, cost_status: max === null ? 'sem_custo' : s.spend / s.orders > max ? 'acima' : 'cabe' }
  }
  return {
    status: 'ok', period: { from: days[0], to: days.at(-1), days: days.length }, source: ads.source, currency_code: 'BRL', data_as_of: days.at(-1), calculated_at, rules: FUNNEL_RULES,
    account: line(total, margins.account.breakEven),
    campaigns: [...by].filter(([, s]) => s.spend > 0).sort((a, b) => b[1].spend - a[1].spend).map(([campaign, s]) => ({
      campaign, spend_share_pct: total.spend > 0 ? m2((s.spend / total.spend) * 100) : null, target: m2(target.get(campaign)?.value ?? null), ...line(s, margins.campaigns.get(campaign)?.breakEven),
      versus: against(s, { impressions: total.impressions - s.impressions, clicks: total.clicks - s.clicks, orders: total.orders - s.orders, revenue: total.revenue - s.revenue, spend: total.spend - s.spend }),
    })),
  }
}

export type AdsEvent = { id: string; kind: 'ajuste' | 'data' | 'campanha' | 'preco' | 'titulo' | 'anuncios'; from: string; to: string | null; precision: 'dia' | 'ciclo' | 'mes'; label: string; text: string; campaign: string | null; items: string[]; more: number }
type Span = { from: string; to: string }

/** O que mudou nos dois ciclos, na ordem do tempo. Aconteceu junto com a variação do ROAS; não prova que a causou. */
export function adsEvents(data: StoreSnapshot, cycles: { previous: Span; current: Span }, adjustments: readonly Adjustment[], describe: (a: Adjustment) => string): AdsEvent[] {
  const { previous, current } = cycles
  const start = previous.from
  const end = current.to
  const out: AdsEvent[] = []
  const push = (e: Partial<AdsEvent> & Pick<AdsEvent, 'id' | 'kind' | 'from' | 'label' | 'text'>) => out.push({ to: null, precision: 'dia', campaign: null, items: [], more: 0, ...e })
  const cut = (l: string[]) => ({ items: l.slice(0, FUNNEL_RULES.max_items), more: Math.max(0, l.length - FUNNEL_RULES.max_items) })

  for (const a of adjustments) if (a.effective_date >= start && a.effective_date <= end) push({ id: a.id, kind: 'ajuste', from: a.effective_date, label: 'Ajuste registrado', text: describe(a), campaign: a.campaign })
  for (const d of commercialDates(start, end)) push({ id: d.id, kind: 'data', from: d.from > start ? d.from : start, to: d.to < end ? d.to : end, label: 'Data comercial', text: `Período de procura de ${d.label}.` })

  // Campanha que apareceu ou sumiu no meio dos dois ciclos, com folga de um dia nas pontas do relatório.
  const seen = new Map<string, Span & { spend: number }>()
  for (const f of accountAds(data).facts) {
    if (f.impressions <= 0) continue
    const s = seen.get(f.campaign)
    seen.set(f.campaign, { from: s && s.from < f.from ? s.from : f.from, to: s && s.to > f.to ? s.to : f.to, spend: (s?.spend ?? 0) + f.spend })
  }
  const first = [...seen.values()].reduce((m, s) => (s.from < m ? s.from : m), '9999')
  for (const [campaign, s] of seen) {
    if (s.spend <= 0) continue
    if (s.from >= start && s.from <= end && s.from > shiftDay(first, 1)) push({ id: `inicio-${campaign}`, kind: 'campanha', from: s.from, label: 'Campanha começou a aparecer', text: `Gastou ${brl(s.spend)} até ${s.to.slice(8)}/${s.to.slice(5, 7)}.`, campaign })
    if (s.to >= start && s.to < shiftDay(end, -1)) push({ id: `fim-${campaign}`, kind: 'campanha', from: s.to, label: 'Campanha parou de aparecer', text: 'Último dia com impressão.', campaign })
  }

  const advertised = new Map<string, string>()
  for (const r of data.adsRows) advertised.set(digits(r.ad_id), r.title ?? `MLB${digits(r.ad_id)}`)
  const sold = data.salesLines.filter((l) => l.listing_id && l.order_date <= end && advertised.has(digits(l.listing_id)) && recognized(l))

  // Preço vendido: mediana de cada ciclo, por anúncio e variação, para não confundir mistura de variações com reajuste.
  const prices = new Map<string, { id: string; name: string; before: number[]; after: number[]; revenue: number }>()
  for (const l of sold) {
    if (l.order_date < start || !l.unit_price || l.unit_price <= 0) continue
    const id = digits(l.listing_id!)
    const key = [id, l.sku ?? '', l.variation ?? ''].join('|')
    const e = prices.get(key) ?? { id, name: l.title ?? advertised.get(id)!, before: [], after: [], revenue: 0 }
    ;(l.order_date >= current.from ? e.after : e.before).push(l.unit_price)
    e.revenue += l.line_amount ?? 0
    prices.set(key, e)
  }
  const moved = [...prices.values()].flatMap((e) => {
    if (e.before.length < FUNNEL_RULES.price_sales || e.after.length < FUNNEL_RULES.price_sales) return []
    const [a, b] = [median(e.before), median(e.after)]
    const change = (b / a - 1) * 100
    return Math.abs(change) >= FUNNEL_RULES.price_change ? [{ ...e, a, b, change }] : []
  }).sort((x, y) => y.revenue - x.revenue)
  if (moved.length > 0) {
    push({ id: 'precos', kind: 'preco', from: current.from, precision: 'ciclo', label: `Preço vendido mudou em ${moved.length} ${moved.length === 1 ? 'anúncio' : 'anúncios'}`, text: `Preço típico das vendas de um ciclo contra o outro, ${FUNNEL_RULES.price_change}% ou mais.`,
      ...cut(moved.map((e) => `${e.name}: ${brl(e.a)} para ${brl(e.b)} (${e.change > 0 ? '+' : ''}${pt(e.change, 0)}%)`)) })
  }

  // Título: conta como troca quando um texto deixa de aparecer nas vendas antes de o outro começar.
  const titles = new Map<string, Map<string, Span>>()
  for (const l of sold) {
    if (!l.title) continue
    const id = digits(l.listing_id!)
    const t = titles.get(id) ?? new Map<string, Span>()
    const s = t.get(l.title)
    t.set(l.title, { from: s && s.from < l.order_date ? s.from : l.order_date, to: s && s.to > l.order_date ? s.to : l.order_date })
    titles.set(id, t)
  }
  const renamed = [...titles.values()].flatMap((t) => {
    const l = [...t].sort((a, b) => a[1].from.localeCompare(b[1].from))
    return l.slice(1).flatMap(([title, s], i) => (s.from >= start && l[i][1].to < s.from ? [{ day: s.from, text: `“${l[i][0]}” virou “${title}”` }] : []))
  }).sort((a, b) => a.day.localeCompare(b.day))
  if (renamed.length > 0) push({ id: 'titulos', kind: 'titulo', from: renamed[0].day, precision: 'ciclo', label: `Título trocado em ${renamed.length} ${renamed.length === 1 ? 'anúncio' : 'anúncios'}`, text: 'Pelas vendas: a data é a da primeira venda com o título novo.', ...cut(renamed.map((r) => r.text)) })

  // Entrada e saída de anúncios: o relatório de Anúncios patrocinados sai por período, então só se sabe entre quais relatórios.
  const spans = new Map<string, Span & { ads: Map<string, { campaigns: Set<string>; spend: number }> }>()
  for (const r of data.adsRows) {
    const key = `${r.period_start}|${r.period_end}`
    const s = spans.get(key) ?? { from: r.period_start, to: r.period_end, ads: new Map() }
    const id = digits(r.ad_id)
    const e = s.ads.get(id) ?? { campaigns: new Set<string>(), spend: 0 }
    e.campaigns.add(r.campaign)
    e.spend += r.spend
    s.ads.set(id, e)
    spans.set(key, s)
  }
  const ordered = [...spans.values()].filter((s) => s.from <= end).sort((a, b) => a.from.localeCompare(b.from))
  const b = ordered.at(-1)
  const a = ordered.at(-2)
  if (a && b && b.from >= start && a.to < b.from) {
    const names = (s: Set<string>) => [...s].sort().join(', ')
    const spend = (l: Array<{ spend: number }>) => brl(l.reduce((t, i) => t + i.spend, 0))
    const inn = [...b.ads].filter(([id]) => !a.ads.has(id)).map(([, v]) => v)
    const gone = [...a.ads].filter(([id]) => !b.ads.has(id)).map(([, v]) => v)
    const swap = [...b.ads].flatMap(([id, v]) => { const old = a.ads.get(id); if (!old) return []; const left = names(new Set([...old.campaigns].filter((c) => !v.campaigns.has(c)))); const joined = names(new Set([...v.campaigns].filter((c) => !old.campaigns.has(c)))); return left || joined ? [{ id, spend: v.spend, text: [left && `saiu de ${left}`, joined && `entrou em ${joined}`].filter(Boolean).join(' e ') }] : [] }).sort((x, y) => y.spend - x.spend)
    if (inn.length + gone.length + swap.length > 0) {
      push({ id: 'anuncios', kind: 'anuncios', from: b.from, precision: 'mes', label: 'Anúncios entraram, saíram ou trocaram de campanha', ...cut(swap.map((s) => `${advertised.get(s.id)}: ${s.text} (${brl(s.spend)} gastos)`)),
        text: `${inn.length} ${inn.length === 1 ? 'entrou' : 'entraram'} (${spend(inn)} de gasto), ${gone.length} ${gone.length === 1 ? 'saiu (gastava' : 'saíram (gastavam'} ${spend(gone)}) e ${swap.length} ${swap.length === 1 ? 'trocou' : 'trocaram'} de campanha (${spend(swap)}). O relatório é por mês: a data exata não aparece.` })
    }
  }
  return out.sort((x, y) => x.from.localeCompare(y.from) || x.label.localeCompare(y.label))
}
