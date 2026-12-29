/**
 * Regras de período dos relatórios de Mercado Ads.
 *
 * O mesmo relatório pode ser exportado por dia, semana, mês ou total do intervalo. São recortes do
 * mesmo gasto: somar dois deles conta o dinheiro duas vezes. Aqui ficam as três regras que valem para
 * todas as telas: qual recorte fica guardado, qual linha entra em um período e qual fonte responde
 * pelo total da conta.
 */
import type { AdsRow, CampaignPlacementRow, CampaignSummaryRow } from './mlParsers'

export type Period = { from: string; to: string }

const DAY = 86_400_000
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const daysOf = (p: Period) => Math.round((ms(p.to) - ms(p.from)) / DAY) + 1

function daySet(periods: Period[]): Set<string> {
  const out = new Set<string>()
  for (const p of periods) for (let t = ms(p.from); t <= ms(p.to); t += DAY) out.add(iso(t))
  return out
}

/**
 * A linha entra no intervalo quando está inteira dentro dele. Semana que cruza a borda entra onde está
 * a maior parte dos seus dias, então cada semana conta uma única vez. Mês ou total que cruza a borda
 * fica fora: o relatório não diz quanto foi gasto em cada lado.
 */
export function periodFits(from: string | null | undefined, to: string | null | undefined, start: string, end: string): boolean {
  if ((!from || start >= from) && (!to || end <= to)) return true
  if ((to && start > to) || (from && end < from)) return false
  const days = daysOf({ from: start, to: end })
  if (days > 7) return false
  const middle = iso(ms(start) + Math.floor((days - 1) / 2) * DAY)
  return (!from || middle >= from) && (!to || middle <= to)
}

export type OverlapPlan = {
  /** Períodos já guardados que saem. */
  drop: Period[]
  /** Períodos do arquivo que não entram: o que está guardado é mais detalhado. */
  skip: Period[]
  /** Sobreposição sem solução: nenhum dos lados cobre o outro. */
  conflicts: Array<{ stored: Period; incoming: Period }>
}

/**
 * Compara trecho a trecho. Quem cobre os mesmos dias com mais períodos (dia > semana > mês > total)
 * fica, em qualquer ordem de importação; com o mesmo detalhe vale o arquivo novo.
 */
export function planOverlap(stored: Period[], incoming: Period[]): OverlapPlan {
  const plan: OverlapPlan = { drop: [], skip: [], conflicts: [] }
  const all = [...stored.map((p) => ({ p, isNew: false })), ...incoming.map((p) => ({ p, isNew: true }))]
    .sort((a, b) => a.p.from.localeCompare(b.p.from))
  let group: typeof all = []
  let end = ''
  const close = () => {
    const olds = group.filter((g) => !g.isNew).map((g) => g.p)
    const news = group.filter((g) => g.isNew).map((g) => g.p)
    group = []
    if (!olds.length || !news.length) return
    const oldDays = daySet(olds)
    const newDays = daySet(news)
    const newCovers = [...oldDays].every((d) => newDays.has(d))
    const oldCovers = [...newDays].every((d) => oldDays.has(d))
    if (newCovers && news.length >= olds.length) plan.drop.push(...olds)
    else if (oldCovers) plan.skip.push(...news)
    else {
      const stored0 = { from: olds[0].from, to: olds.map((p) => p.to).sort().at(-1)! }
      plan.conflicts.push({ stored: stored0, incoming: { from: news[0].from, to: news.map((p) => p.to).sort().at(-1)! } })
    }
  }
  for (const item of all) {
    if (group.length && item.p.from > end) close()
    if (!group.length || item.p.to > end) end = item.p.to
    group.push(item)
  }
  close()
  return plan
}

export function distinctPeriods<T>(rows: readonly T[], of: (row: T) => Period): Period[] {
  const seen = new Map<string, Period>()
  for (const row of rows) {
    const p = of(row)
    seen.set(`${p.from}|${p.to}`, p)
  }
  return [...seen.values()]
}

export type AdsFact = {
  campaign: string
  from: string
  to: string
  spend: number
  revenue: number
  clicks: number
  impressions: number
  orders: number
  lost_budget_pct: number | null
  lost_rank_pct: number | null
}

export type AccountAds = {
  facts: AdsFact[]
  source: string
  spend: number
  revenue: number
  clicks: number
  impressions: number
  orders: number
  /** Dias do intervalo com gasto medido. Vazio quando não há relatório que caiba no período. */
  days: Set<string>
  /** Há relatório que toca o período, mas agrupado de um jeito que não permite separá-lo. */
  coarse: Period[]
}

type AdsData = {
  campaignSummaryRows: readonly CampaignSummaryRow[]
  campaignPlacementRows: readonly CampaignPlacementRow[]
  adsRows: readonly AdsRow[]
}

const campaignKey = (name: string) => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/**
 * Total de Ads da conta no período, de uma única fonte. O Relatório de campanha só lista campanhas
 * que ainda existem; as encerradas aparecem apenas no relatório por espaço e entram a partir dele.
 */
export function accountAds(data: AdsData, from?: string | null, to?: string | null): AccountAds {
  const summaryNames = new Set(data.campaignSummaryRows.map((r) => campaignKey(r.campaign)))
  const summary: AdsFact[] = data.campaignSummaryRows.map((r) => ({
    campaign: r.campaign, from: r.week_from, to: r.week_to, spend: r.spend, revenue: r.revenue, clicks: r.clicks,
    impressions: r.impressions, orders: Math.round(r.orders ?? 0), lost_budget_pct: r.share_lost_budget, lost_rank_pct: r.share_lost_rank,
  }))
  const placements: AdsFact[] = data.campaignPlacementRows.map((r) => ({
    campaign: r.campaign, from: r.week_from, to: r.week_to, spend: r.spend, revenue: r.revenue, clicks: r.clicks,
    impressions: r.impressions, orders: r.orders, lost_budget_pct: null, lost_rank_pct: null,
  }))
  const listings: AdsFact[] = data.adsRows.map((r) => ({
    campaign: r.campaign, from: r.period_start, to: r.period_end, spend: r.spend, revenue: r.attributed_revenue, clicks: r.clicks,
    impressions: r.impressions, orders: r.total_orders, lost_budget_pct: null, lost_rank_pct: null,
  }))
  const inside = (rows: AdsFact[]) => rows.filter((r) => periodFits(from, to, r.from, r.to))
  const clip = (rows: AdsFact[]) => {
    const days = daySet(distinctPeriods(rows, (r) => r))
    return new Set([...days].filter((d) => (!from || d >= from) && (!to || d <= to)))
  }

  const candidates = [
    { source: 'Relatório de campanha', rows: inside(summary) },
    { source: 'Campanhas por espaço', rows: inside(placements) },
    { source: 'Anúncios patrocinados', rows: inside(listings) },
  ].map((c) => ({ ...c, days: clip(c.rows) }))
  let best = candidates[0]
  for (const c of candidates) if (c.days.size > best.days.size) best = c

  let facts = best.rows
  let source = best.source
  if (best === candidates[0] && facts.length > 0) {
    const ended = candidates[1].rows.filter((r) => !summaryNames.has(campaignKey(r.campaign)) && best.days.has(r.from > (from ?? '') ? r.from : from!))
    if (ended.some((r) => r.spend > 0 || r.impressions > 0)) {
      facts = [...facts, ...ended]
      source = 'Relatório de campanha + campanhas encerradas do relatório por espaço'
    }
  }
  const sum = (pick: (r: AdsFact) => number) => facts.reduce((s, r) => s + pick(r), 0)
  const coarse = facts.length > 0 ? [] : distinctPeriods(
    [...summary, ...placements, ...listings].filter((r) => (!to || r.from <= to) && (!from || r.to >= from)), (r) => ({ from: r.from, to: r.to }))
  return {
    facts, source: facts.length ? source : 'Sem relatório de Ads no período', days: best.days, coarse,
    spend: sum((r) => r.spend), revenue: sum((r) => r.revenue), clicks: sum((r) => r.clicks),
    impressions: sum((r) => r.impressions), orders: sum((r) => r.orders),
  }
}

/** Mês a que a linha pertence; null quando ela atravessa meses e o relatório não separa o gasto. */
export function periodMonth(start: string, end: string): string | null {
  if (start.slice(0, 7) === end.slice(0, 7)) return start.slice(0, 7)
  const days = daysOf({ from: start, to: end })
  return days > 7 ? null : iso(ms(start) + Math.floor((days - 1) / 2) * DAY).slice(0, 7)
}

/** Total de Ads da conta por mês, com a mesma escolha de fonte das telas de mês. */
export function accountAdsByMonth(data: AdsData): Map<string, AccountAds> {
  const months = new Set<string>()
  const add = (from: string, to: string) => {
    const month = periodMonth(from, to)
    if (month) months.add(month)
  }
  for (const r of data.campaignSummaryRows) add(r.week_from, r.week_to)
  for (const r of data.campaignPlacementRows) add(r.week_from, r.week_to)
  for (const r of data.adsRows) add(r.period_start, r.period_end)
  return new Map([...months].sort().map((m) => {
    const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
    return [m, accountAds(data, `${m}-01`, last)]
  }))
}

export function mondayOf(day: string): string {
  const t = ms(day)
  return iso(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY)
}

/** Chave da semana (segunda-feira) da linha; null quando a linha é maior que uma semana e não pode ser repartida. */
export function periodWeek(start: string, end: string): string | null {
  const days = daysOf({ from: start, to: end })
  return days > 7 ? null : mondayOf(iso(ms(start) + Math.floor((days - 1) / 2) * DAY))
}

/**
 * Relatório de campanha por semana, venha ele por dia ou por semana. Participação de impressões não
 * soma: é a média ponderada pelas impressões. Recortes maiores que uma semana seguem como vieram.
 */
export function campaignWeeks(rows: readonly CampaignSummaryRow[]): CampaignSummaryRow[] {
  const spans = new Map<string, Period>()
  for (const r of rows) {
    const week = periodWeek(r.week_from, r.week_to)
    if (!week) continue
    const span = spans.get(week)
    spans.set(week, { from: span && span.from < r.week_from ? span.from : r.week_from, to: span && span.to > r.week_to ? span.to : r.week_to })
  }
  const out = new Map<string, { row: CampaignSummaryRow; last: string; weights: Record<string, number> }>()
  const SHARES = ['share_won', 'share_lost_budget', 'share_lost_rank', 'share_top_search'] as const
  const COUNTS = ['orders', 'direct_orders', 'indirect_orders', 'direct_revenue', 'indirect_revenue', 'units'] as const
  for (const r of rows) {
    const week = periodWeek(r.week_from, r.week_to)
    const span = week ? spans.get(week)! : { from: r.week_from, to: r.week_to }
    const key = `${r.campaign}|${span.from}|${span.to}`
    let acc = out.get(key)
    if (!acc) {
      acc = {
        row: {
          ...r, week_from: span.from, week_to: span.to, impressions: 0, clicks: 0, spend: 0, revenue: 0,
          orders: null, direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null, units: null,
          share_won: null, share_lost_budget: null, share_lost_rank: null, share_top_search: null,
        },
        last: '', weights: {},
      }
      out.set(key, acc)
    }
    const { row, weights } = acc
    row.impressions += r.impressions
    row.clicks += r.clicks
    row.spend += r.spend
    row.revenue += r.revenue
    for (const f of COUNTS) if (r[f] !== null) row[f] = (row[f] ?? 0) + r[f]
    for (const f of SHARES) {
      const value = r[f]
      if (value === null || r.impressions <= 0) continue
      row[f] = (row[f] ?? 0) + value * r.impressions
      weights[f] = (weights[f] ?? 0) + r.impressions
    }
    if (r.week_to > acc.last) {
      acc.last = r.week_to
      row.status = r.status
      row.daily_budget = r.daily_budget
      row.roas_target = r.roas_target
    }
  }
  for (const { row, weights } of out.values()) for (const f of SHARES) if (row[f] !== null) row[f] = row[f] / weights[f]
  return [...out.values()].map((a) => a.row)
}

/**
 * TACOS = gasto ÷ vendas válidas dos mesmos dias. Só entra o trecho que os dois relatórios cobrem: nem
 * venda de dia sem Ads medido, nem gasto de dia posterior à última venda importada.
 */
export function tacosParts(
  account: AccountAds,
  lines: ReadonlyArray<{ order_date: string; line_amount: number | null; status_norm: string }>,
  salesRange: Period | null,
): { spend: number; sales: number; pct: number | null; days: Set<string> } {
  const facts = salesRange ? account.facts.filter((f) => periodFits(salesRange.from, salesRange.to, f.from, f.to)) : []
  const days = daySet(distinctPeriods(facts, (f) => f))
  const spend = facts.reduce((s, f) => s + f.spend, 0)
  const sales = lines.reduce((s, l) => s + (days.has(l.order_date) && l.status_norm !== 'cancelada' && l.status_norm !== 'devolvida' ? l.line_amount ?? 0 : 0), 0)
  return { spend, sales, days, pct: facts.length > 0 && sales > 0 ? (spend / sales) * 100 : null }
}
