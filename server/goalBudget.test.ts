import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const dir = mkdtempSync(path.join(tmpdir(), 'goal-budget-'))
process.env.PLANNING_STATE_FILE = path.join(dir, 'planning.json')
process.env.SETTINGS_STATE_FILE = path.join(dir, 'settings.json')
process.env.GROWTH_ACTIONS_FILE = path.join(dir, 'growth.json')
const { buildGoalBudget, monthBase } = await import('./goalBudget')
const { capOf, brandCaps } = await import('./brandCap')
const { planningStore } = await import('./planningStore')
const { settingsStore } = await import('./settingsStore')
const { shiftDay } = await import('./costs')

type Input = Parameters<typeof buildGoalBudget>[0]
const END = '2026-05-20'
/** Um dia por linha: `day(k)` devolve gasto e receita, contando para trás a partir do último dia. */
const daily = (campaign: string, day: (k: number) => [number, number]) => Array.from({ length: 84 }, (_, k) => {
  const [spend, revenue] = day(k)
  const d = shiftDay(END, -k)
  return { campaign, week_from: d, week_to: d, spend, revenue, clicks: 100, impressions: 1000, orders: 2, direct_revenue: null, daily_budget: 100, roas_target: 10, status: 'Ativa', share_won: null, share_lost_budget: null, share_lost_rank: null }
})
const camp = (campaign: string, code: string, spend: number, roas: number, extra: Record<string, unknown> = {}) => ({
  campaign, group: 'manter', code, title: `Título ${code}`, budget: '100.00', target: '10.00', safe_roas: null, safe_impossible: false,
  current: { spend: String(spend * 14), spend_day: String(spend), attributed_revenue: String(spend * 14 * roas) }, previous: { spend: String(spend * 14), attributed_revenue: String(spend * 14 * roas) }, ...extra,
})
/** Alfa gastou 40/dia com ROAS 12 no ciclo passado e hoje gasta 20 com ROAS 15; Beta perde dinheiro. */
const input = (over: Partial<Input> = {}): Input => ({
  data: { salesLines: [], adsIdleRows: [], adsSalesRows: [], adsRows: [
    { ad_id: '1', campaign: 'Alfa [A]', spend: 300, period_start: '2026-05-01', period_end: END },
    { ad_id: '2', campaign: 'Mista', spend: 75, period_start: '2026-05-01', period_end: END }, { ad_id: '3', campaign: 'Mista', spend: 25, period_start: '2026-05-01', period_end: END },
    { ad_id: '2', campaign: 'Alfa [A]', spend: 0, period_start: '2026-05-01', period_end: END }, { ad_id: '3', campaign: 'Beta [B]', spend: 200, period_start: '2026-05-01', period_end: END },
  ] } as never,
  rows: [...daily('Alfa [A]', (k) => (k < 14 ? [20, 300] : k < 28 ? [40, 480] : [60, 240])), ...daily('Beta [B]', () => [10, 30]), ...daily('Mista', () => [8, 80])] as never,
  plan: { status: 'ok', data_as_of: END, new_sales_pct: '100.00', campaigns: [camp('Alfa [A]', 'na_meta', 20, 13), camp('Beta [B]', 'prejuizo', 10, 3), camp('Mista', 'poucos_dados', 8, 10)] as never },
  projection: { month: '2026-05', as_of: END, actual_to_date: '20000.00', days_remaining: 11, projection: null, run_rate: { central: '31000.00' }, reason: null },
  month: '2026-05', goal: 32000, budget: { rows: [{ brand: 'Alfa', spend: '400' }, { brand: 'Beta', spend: '200' }], ads_coverage: { days: 20 } }, capOf: () => ({ mode: 'fixed', pct: null, amount: null, reason: null }), ...over,
})
type Out = { status: string; reason?: string; headline: string; gap: string; covered: string; uncovered: string; base: { kind: string; amount: string; note: string }; totals: Record<string, string | null>; brands: Array<Record<string, string | null>>; campaigns: Array<Record<string, string | null>> }
const run = (over: Partial<Input> = {}) => buildGoalBudget(input(over)) as unknown as Out
const day = (r: Out, c: string) => r.campaigns.find((i) => i.campaign === c)!

test('a meta aumenta só quem o plano libera, até o que faltar', () => {
  const r = run()
  // Falta 1.000 + o que o corte da Beta deixa de vender: 2/dia × ROAS 3 × 11 dias = 66. Rende o menor ROAS: 12.
  assert.equal(r.gap, '1000.00')
  assert.equal(day(r, 'Beta [B]').suggested_day, '8.00')
  assert.equal(day(r, 'Alfa [A]').suggested_day, (20 + 1066 / (12 * 11)).toFixed(2))
  assert.equal(day(r, 'Mista').suggested_day, '8.00')
  assert.equal(r.covered, '1066.00')
  assert.equal(r.uncovered, '0.00')
})

test('o teto é o maior gasto que a campanha sustentou com o ROAS exigido; o resto fica sem cobertura', () => {
  const r = run({ goal: 60000 })
  // Gastou 60/dia com ROAS 4 antes: não vale como prova. O teto é 40.
  assert.equal(day(r, 'Alfa [A]').suggested_day, '40.00')
  assert.equal(day(r, 'Alfa [A]').proven_day, '40.00')
  assert.equal(r.uncovered, (29066 - 20 * 12 * 11).toFixed(2))
  assert.match(r.headline, /Verba não resolve tudo/)
  assert.ok(Number(r.totals.wanted) > Number(r.totals.suggested))
  assert.equal(run({ goal: 90000 }).totals.suggested, r.totals.suggested)
  assert.ok(Number(run({ goal: 90000 }).totals.wanted) > Number(r.totals.wanted))
})

test('meta coberta não aumenta verba, mas corta o que não paga a margem', () => {
  const r = run({ goal: 25000 })
  assert.equal(day(r, 'Alfa [A]').suggested_day, '20.00')
  assert.equal(r.totals.increase, '0.00')
  assert.equal(r.totals.cut, '22.00')
  assert.equal(r.uncovered, '0.00')
})

test('margem decide quando há custo; sem reserva possível ninguém cresce', () => {
  const tight = camp('Alfa [A]', 'na_meta', 20, 13, { safe_roas: '14.00' })
  const none = camp('Alfa [A]', 'na_meta', 20, 13, { safe_impossible: true })
  for (const c of [tight, none]) assert.equal(day(run({ goal: 60000, plan: { ...input().plan, campaigns: [c] as never } }), 'Alfa [A]').suggested_day, '20.00')
  // Com custo folgado, os 60 por dia com ROAS 4 passam a valer como prova.
  const loose = camp('Alfa [A]', 'na_meta', 20, 13, { safe_roas: '3.50' })
  assert.equal(day(run({ goal: 60000, plan: { ...input().plan, campaigns: [loose] as never } }), 'Alfa [A]').suggested_day, '60.00')
})

test('venda nova declarada reduz o que cada real cobre', () => {
  const half = run({ goal: 60000, plan: { ...input().plan, new_sales_pct: '50.00' } })
  assert.equal(half.covered, (20 * 12 * 0.5 * 11).toFixed(2))
})

test('campanha mista é repartida pelo gasto medido por anúncio e o total por marca fecha com o das campanhas', () => {
  const r = run()
  const brand = (b: string) => r.brands.find((x) => x.brand === b)!
  // 11 dias sem gasto importado: 20 da Alfa + 75% dos 8 da Mista.
  assert.equal(brand('Alfa').pace, (400 + 11 * (20 + 6)).toFixed(2))
  assert.equal(brand('Beta').pace, (200 + 11 * (10 + 2)).toFixed(2))
  const change = r.campaigns.reduce((t, c) => t + (Number(c.suggested_day) - Number(c.now_day)) * 11, 0)
  assert.ok(Math.abs(Number(r.totals.suggested) - Number(r.totals.pace) - change) < 0.2)
})

test('sem meta não há sugestão; sem ritmo ou sem plano a tela diz o motivo', () => {
  const r = run({ goal: null })
  assert.equal(r.status, 'sem_meta')
  assert.equal(r.totals.suggested, null)
  assert.equal(r.brands[0].suggested, null)
  assert.equal(run({ month: '2026-04' }).status, 'unavailable')
  assert.match(run({ plan: { status: 'unavailable', reason: 'Falta o relatório.' } }).reason!, /Falta o relatório/)
  const gap = run({ projection: { ...input().projection, run_rate: null, reason: 'Faltam 2 dias.' } })
  assert.equal(gap.reason, 'Faltam 2 dias.')
})

test('previsão só quando o método foi validado; mês seguinte é cenário e usa o ano passado quando existe', () => {
  assert.equal(run().base.kind, 'cenario')
  assert.equal(run({ projection: { ...input().projection, projection: { central: '30000.00' } } }).base.kind, 'previsao')
  const sales = (from: string, n: number, v: number) => Array.from({ length: n }, (_, i) => ({ order_date: shiftDay(from, i), line_amount: v }))
  const recent = sales('2026-04-23', 28, 1000)
  const p = input().projection
  const plain = monthBase({ salesLines: recent } as never, p, '2026-06')
  assert.ok('amount' in plain && plain.kind === 'cenario' && plain.amount === 30000 && /falta venda do ano passado/.test(plain.note))
  // Ano passado: 500 por dia na mesma janela e 600 em junho, +20%.
  const season = monthBase({ salesLines: [...recent, ...sales('2025-04-24', 28, 500), ...sales('2025-06-01', 30, 600)] } as never, p, '2026-06')
  assert.ok('amount' in season && Math.round(season.amount) === 36000 && /\+20%/.test(season.note))
  assert.ok('reason' in monthBase({ salesLines: recent.slice(1) } as never, p, '2026-06'))
})

test('verba em % da meta acompanha a meta; fixa fica e avisa a diferença', () => {
  assert.equal(capOf({ cap_mode: 'goal_pct', cap_pct: '3' }, 200000).amount, 6000)
  assert.deepEqual(capOf({ cap_mode: 'goal_pct', cap_pct: '3' }, null), { mode: 'goal_pct', pct: 3, amount: null, reason: 'Sem meta de faturamento neste mês.' })
  assert.equal(capOf({ cap_amount: '5000' }, 200000).amount, 5000)
  const r = run({ capOf: (b) => capOf(b === 'Alfa' ? { cap_amount: '5000' } : { cap_mode: 'goal_pct', cap_pct: '1' }, 32000) })
  const alfa = r.brands.find((b) => b.brand === 'Alfa')!
  assert.equal(alfa.alert, 'acima')
  assert.equal(alfa.difference, (5000 - Number(alfa.suggested)).toFixed(2))
  assert.equal(r.brands.find((b) => b.brand === 'Beta')!.allocated, '320.00')
})

test('regra salva de novo vale na hora, por mês, e a verba em % segue a meta de cada mês', () => {
  const save = (month: string, valid_to: string | null, item: Record<string, unknown>) => planningStore.saveBrandBudgetRules({ month, valid_to, items: [{ brand: 'Alfa', ...item }] })
  save('2026-05', null, { cap_amount: '5000' })
  save('2026-05', null, { cap_amount: '6000' })
  assert.deepEqual(planningStore.listBrandBudgetRules('2026-05').map((r) => r.cap_amount), ['6000.00'])
  save('2026-06', null, { cap_mode: 'goal_pct', cap_pct: '2', cap_amount: '6000' })
  settingsStore.saveRevenueGoal({ month: '2026-06', target: '100000' })
  settingsStore.saveRevenueGoal({ month: '2026-07', target: '150000' })
  assert.equal(brandCaps('2026-05')('alfa').amount, 6000)
  assert.equal(brandCaps('2026-06')('Alfa').amount, 2000)
  assert.equal(brandCaps('2026-07')('Alfa').amount, 3000)
  assert.equal(brandCaps('2026-08')('Alfa').amount, null)
  settingsStore.saveRevenueGoal({ month: '2026-06', target: '120000' })
  assert.equal(brandCaps('2026-06')('Alfa').amount, 2400)
})
