import { accountAds } from './adsPeriods'
import { commercialDates } from './commercialDates'
import { adsMargins, shiftDay, type CostData } from './costs'
import type { StoreSnapshot } from './mlAnalytics'

/** ROAS de cada campanha no próximo ciclo, com o erro medido no passado da própria conta (docs/contracts/ads_forecast.md). */
export const FORECAST_RULES = { cycle_days: 14, min_orders: 10, min_tests: 20, interval_pct: 80, likely_pct: 70, unlikely_pct: 30 } as const

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const d1 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(1))
export const quantile = (sorted: readonly number[], q: number) => { const i = (sorted.length - 1) * q; const lo = Math.floor(i); return sorted[lo] + (sorted[Math.min(sorted.length - 1, lo + 1)] - sorted[lo]) * (i - lo) }
type Sum = { spend: number; revenue: number; orders: number }
type Method = 'ciclo' | 'dois_ciclos' | 'meio_termo'
const METHOD: Record<Method, string> = { ciclo: 'repetir o último ciclo', dois_ciclos: 'média dos dois últimos ciclos', meio_termo: 'meio caminho entre a campanha e a conta' }
/** Ciclo sem venda vira 5% do previsto: entra no erro como tombo grande em vez de sumir da conta. */
const FLOOR = 0.05

export function buildAdsForecast(data: StoreSnapshot & CostData, until?: string | null): Record<string, unknown> {
  const R = FORECAST_RULES
  const calculated_at = new Date().toISOString()
  const ads = accountAds(data, null, until)
  const daily = ads.facts.filter((f) => f.from === f.to)
  const days = [...new Set(daily.map((f) => f.from))].sort()
  const end = days.at(-1)
  if (!end) return { status: 'unavailable', calculated_at, reason: 'Importe o relatório de Campanhas por dia: a previsão usa ciclos de 14 dias.' }
  const by = new Map<string, Map<string, Sum>>()
  for (const f of daily) {
    const c = by.get(f.campaign) ?? new Map<string, Sum>()
    const s = c.get(f.from) ?? { spend: 0, revenue: 0, orders: 0 }
    c.set(f.from, { spend: s.spend + f.spend, revenue: s.revenue + f.revenue, orders: s.orders + f.orders })
    by.set(f.campaign, c)
  }
  const window = (c: Map<string, Sum>, last: string, n: number): Sum => {
    const t = { spend: 0, revenue: 0, orders: 0 }
    for (const [day, s] of c) if (day <= last && day > shiftDay(last, -n)) { t.spend += s.spend; t.revenue += s.revenue; t.orders += s.orders }
    return t
  }
  const all = (last: string, n: number) => [...by.values()].map((c) => window(c, last, n)).reduce((t, s) => ({ spend: t.spend + s.spend, revenue: t.revenue + s.revenue, orders: t.orders + s.orders }), { spend: 0, revenue: 0, orders: 0 })
  const guess = (c: Map<string, Sum>, last: string): Record<Method, number> | null => {
    const one = window(c, last, R.cycle_days)
    const two = window(c, last, R.cycle_days * 2)
    const account = all(last, R.cycle_days)
    if (one.orders < R.min_orders || one.spend <= 0 || one.revenue <= 0 || account.revenue <= 0) return null
    const r = one.revenue / one.spend
    return { ciclo: r, dois_ciclos: two.revenue / two.spend, meio_termo: Math.sqrt(r * (account.revenue / account.spend)) }
  }

  // Origem móvel sem sobreposição: cada teste usa só o passado e mede o ciclo seguinte inteiro.
  const errors: Record<Method, number[]> = { ciclo: [], dois_ciclos: [], meio_termo: [] }
  for (let last = shiftDay(end, -R.cycle_days); last >= shiftDay(days[0], R.cycle_days - 1); last = shiftDay(last, -R.cycle_days)) {
    for (const c of by.values()) {
      const g = guess(c, last)
      const next = window(c, shiftDay(last, R.cycle_days), R.cycle_days)
      if (!g || next.spend <= 0) continue
      for (const m of Object.keys(g) as Method[]) errors[m].push(Math.log(Math.max(FLOOR, next.revenue / next.spend / g[m])))
    }
  }
  const tests = errors.ciclo.length
  if (tests < R.min_tests) {
    return { status: 'insufficient_history', calculated_at, data_as_of: end, tests, rules: R, reason: `São precisos ${R.min_tests} testes no passado para medir o erro; há ${tests}. Importe mais dias do relatório de Campanhas.` }
  }
  const typical = (m: Method) => { const a = errors[m].map((e) => Math.abs(Math.exp(e) - 1) * 100).sort((x, y) => x - y); return quantile(a, 0.5) }
  const spread = (m: Method) => errors[m].reduce((t, e) => t + Math.abs(e), 0) / tests
  const method = (Object.keys(errors) as Method[]).sort((a, b) => spread(a) - spread(b))[0]
  const residual = [...errors[method]].sort((a, b) => a - b)
  const [low, high] = [Math.exp(quantile(residual, (100 - R.interval_pct) / 200)), Math.exp(quantile(residual, (100 + R.interval_pct) / 200))]
  // O centro também vem do passado: campanha que acabou de ir muito bem tende a voltar.
  const center = Math.exp(quantile(residual, 0.5))
  // Regra da sucessão: com poucas dezenas de testes, nem 0% nem 100% são afirmações honestas.
  const chance = (from: number, need: number | null) => (need === null || need <= 0 ? null : ((residual.filter((e) => from * Math.exp(e) >= need).length + 1) / (tests + 2)) * 100)

  const next = { from: shiftDay(end, 1), to: shiftDay(end, R.cycle_days) }
  const current = { from: shiftDay(end, -(R.cycle_days - 1)), to: end }
  const margins = adsMargins(data, shiftDay(end, -(R.cycle_days * 2 - 1)), end)
  const target = new Map<string, { day: string; value: number | null }>()
  for (const r of data.campaignSummaryRows) if (r.week_to <= end && (target.get(r.campaign)?.day ?? '') <= r.week_to) target.set(r.campaign, { day: r.week_to, value: r.roas_target })
  type Row = { campaign: string; status: 'ok' | 'poucos_pedidos'; spend: number; current: number; orders: number; goal: number | null; expected: number | null; low: number | null; high: number | null; goal_chance: number | null; break_even: number | null; profit_chance: number | null }
  const rows = [...by].flatMap(([campaign, c]): Row[] => {
    const now = window(c, end, R.cycle_days)
    if (now.spend <= 0 || !target.has(campaign)) return []
    const g = guess(c, end)
    const goal = target.get(campaign)!.value
    if (!g) return [{ campaign, status: 'poucos_pedidos', spend: now.spend, current: now.revenue / now.spend, orders: now.orders, goal, expected: null, low: null, high: null, goal_chance: null, break_even: null, profit_chance: null }]
    const be = margins.campaigns.get(campaign)?.breakEven ?? null
    const even = be !== null && be > 0 ? 100 / be : null
    return [{ campaign, status: 'ok', spend: now.spend, current: now.revenue / now.spend, orders: now.orders, goal, expected: g[method] * center, low: g[method] * low, high: g[method] * high, goal_chance: chance(g[method], goal), break_even: even, profit_chance: chance(g[method], even) }]
  }).sort((a, b) => b.spend - a.spend)
  const scale = Math.max(...rows.flatMap((r) => [r.high ?? 0, r.goal ?? 0]), 1)
  const pos = (n: number | null) => (n === null ? null : Math.round((n / scale) * 1000) / 10)
  const names = (p: { from: string; to: string }) => commercialDates(p.from, p.to).map((d) => d.label)
  const [was, will] = [names(current), names(next)]
  const gone = was.filter((n) => !will.includes(n))
  const coming = will.filter((n) => !was.includes(n))
  return {
    status: 'ok', calculated_at, data_as_of: end, current, next, rules: R, method: { id: method, label: METHOD[method] },
    backtest: { tests, typical_error_pct: d1(typical(method)), low_ratio: m2(low), high_ratio: m2(high), methods: (Object.keys(errors) as Method[]).map((m) => ({ id: m, label: METHOD[m], typical_error_pct: d1(typical(m)) })) },
    warning: gone.length + coming.length === 0 ? null : [gone.length > 0 ? `O ciclo usado como base teve ${gone.join(' e ')}; o próximo não tem.` : null, coming.length > 0 ? `O próximo ciclo tem ${coming.join(' e ')}.` : null, 'A previsão não corrige isso.'].filter(Boolean).join(' '),
    campaigns: rows.map((r) => ({
      campaign: r.campaign, status: r.status, spend: m2(r.spend), orders: r.orders, current: m2(r.current), goal: m2(r.goal), expected: m2(r.expected), low: m2(r.low), high: m2(r.high), break_even: m2(r.break_even),
      goal_chance_pct: r.goal_chance === null ? null : Math.round(r.goal_chance), profit_chance_pct: r.profit_chance === null ? null : Math.round(r.profit_chance),
      outlook: r.goal_chance === null ? null : r.goal_chance >= R.likely_pct ? 'provavel' : r.goal_chance < R.unlikely_pct ? 'improvavel' : 'incerto',
      bar: { low: pos(r.low), high: pos(r.high), expected: pos(r.expected), goal: pos(r.goal) },
    })),
  }
}
