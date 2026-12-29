import test from 'node:test'
import assert from 'node:assert/strict'
import { accountTrendSchema } from '../frontend/contracts/analytics.schema'
import { buildAccountTrend } from './accountTrend'
import { adsEvents, buildAdsFunnel } from './adsFunnel'
import { shiftDay } from './costs'
import { buildCockpit } from './mlAnalytics'
import type { AdsRow, BusinessRow, CampaignSummaryRow, SalesLine, TrafficRow } from './mlParsers'
import { MlStore } from './mlStore'
import { roasBridge, whyRoasMoved, type RoasSum } from './roasWhy'

// Loja fictícia: campanhas, anúncios e valores inventados para o teste.
const summary = (campaign: string, day: string, v: Partial<CampaignSummaryRow> = {}) => ({
  batch_id: 'b', campaign, status: 'Ativa', daily_budget: 100, roas_target: 10, week_from: day, week_to: day, impressions: 1000, clicks: 20, spend: 20, revenue: 200, orders: 2,
  direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null, units: null, share_won: null, share_lost_budget: null, share_lost_rank: null, share_top_search: null, shares_note: null, ...v,
}) as CampaignSummaryRow
const days = (from: string, n: number, f: (day: string, i: number) => CampaignSummaryRow) => Array.from({ length: n }, (_, i) => f(shiftDay(from, i), i))
const line = (day: string, v: Partial<SalesLine> = {}) => ({
  batch_id: 'v', order_number: `${day}-${Math.random()}`, order_date: day, order_month: day.slice(0, 7), status_original: 'Entregue', status_norm: 'entregue', units: 1, line_amount: 100, sale_fee: -10, shipping_cost: -5,
  refund_amount: null, bonus_amount: null, ml_total: 85, ad_sale: false, sku: 'S1', listing_id: 'MLB101', title: 'Caneca azul', variation: null, unit_price: 100, listing_type: null, allocated_from_pack: false, ...v,
}) as SalesLine
const ad = (from: string, to: string, ad_id: string, campaign: string, spend = 10) => ({ batch_id: 'a', period_start: from, period_end: to, campaign, ad_id, title: `Anúncio ${ad_id}`, status: 'Ativo', impressions: 100, clicks: 5, spend, revenue: 50, attributed_sales: 1 }) as unknown as AdsRow
const store = (v: Record<string, unknown>) => ({ ...new MlStore({ stateFile: null }).getStateSnapshot(), ...v }) as never
type Any = Record<string, any>

const sum = (spend: number, revenue: number, clicks: number, orders: number): RoasSum => ({ spend, revenue, clicks, orders })

test('ponte do ROAS: as parcelas somam a variação inteira, com campanha que entra, sai e fica sem pedido', () => {
  const prev = new Map([['A', sum(100, 1000, 200, 10)], ['B', sum(100, 3000, 100, 20)], ['Saiu', sum(50, 200, 50, 2)]])
  const cur = new Map([['A', sum(200, 1500, 250, 12)], ['B', sum(50, 1000, 60, 8)], ['Entrou', sum(80, 0, 90, 0)], ['Tardia', sum(0, 90, 0, 1)]])
  const b = roasBridge(prev, cur)!
  assert.ok(Math.abs(b.current - 2590 / 330) < 1e-9 && Math.abs(b.previous - 4200 / 250) < 1e-9)
  assert.ok(Math.abs(b.parts.reduce((t, p) => t + p.points, 0) - (b.current - b.previous)) < 1e-9)
  assert.ok(Math.abs(b.campaigns.reduce((t, c) => t + c.points, 0) - (b.current - b.previous)) < 1e-9)
  assert.equal(roasBridge(new Map([['A', sum(0, 0, 0, 0)]]), cur), null)
})

test('ponte do ROAS: gasto que migra para campanha de retorno menor aparece como peso, não como piora da campanha', () => {
  const b = roasBridge(new Map([['A', sum(100, 1000, 100, 50)], ['B', sum(100, 3000, 100, 50)]]), new Map([['A', sum(180, 1800, 180, 90)], ['B', sum(20, 600, 20, 10)]]))!
  const of = (id: string) => b.parts.find((p) => p.id === id)?.points ?? 0
  assert.ok(of('peso') < -7.9 && Math.abs(of('conversao')) < 1e-9 && Math.abs(of('cpc')) < 1e-9)
})

test('funil: razões sobre somas, e a campanha só perde quando o ROAS inteiro é pior', () => {
  const rows = [
    ...days('2027-03-01', 14, (d) => summary('Cara', d, { clicks: 50, orders: 1, revenue: 900, spend: 25 })),
    ...days('2027-03-01', 14, (d) => summary('Fraca', d, { clicks: 60, orders: 1, revenue: 60, spend: 60 })),
    ...days('2027-03-01', 14, (d) => summary('Boa', d, { clicks: 20, orders: 4, revenue: 400, spend: 20 })),
    ...days('2027-03-01', 14, (d) => summary('Nova', d, { clicks: 1, orders: 0, revenue: 0, spend: 1 })),
    summary('Parada', '2027-03-01', { clicks: 0, orders: 0, revenue: 0, spend: 0 }),
  ]
  const f = buildAdsFunnel(store({ campaignSummaryRows: rows })) as Any
  const of = (c: string) => f.campaigns.find((x: Any) => x.campaign === c)
  assert.equal(f.status, 'ok')
  assert.equal(f.campaigns.length, 4, 'campanha sem gasto fica fora')
  assert.equal(of('Cara').conversion_percent, '2.00')
  assert.equal(of('Cara').versus.status, 'acima')
  assert.equal(of('Cara').versus.main, 'ticket')
  assert.equal(of('Fraca').versus.status, 'abaixo')
  assert.equal(of('Fraca').cost_per_order, '60.00')
  assert.equal(of('Nova').versus.status, 'sem_dado')
  assert.deepEqual([of('Nova').cost_per_order, of('Nova').ticket], [null, null])
  const bars = of('Fraca').versus.parts.map((p: Any) => p.bar_pct)
  assert.ok(bars.every((b: number) => b >= -100 && b <= 100) && bars[0] < 0)
  // Sem custo não há limite por pedido: nulo, nunca zero.
  assert.deepEqual([of('Boa').max_cost_per_order, of('Boa').limit_used_pct, of('Boa').cost_status], [null, null, 'sem_custo'])
  assert.equal((buildAdsFunnel(store({ campaignSummaryRows: [] })) as Any).status, 'unavailable')
})

const CYCLES = { previous: { from: '2027-03-01', to: '2027-03-14' }, current: { from: '2027-03-15', to: '2027-03-28' } }
const events = (v: Record<string, unknown>, adjustments: Any[] = []) => adsEvents(store(v), CYCLES, adjustments as never, () => 'ROAS objetivo: 10x para 8x.')

test('o que mudou junto: campanha que começa e para, sem contar as pontas do relatório nem campanha sem gasto', () => {
  const rows = [
    ...days('2027-03-01', 28, (d) => summary('Fixa', d)), ...days('2027-03-10', 5, (d) => summary('Curta', d)),
    summary('Fantasma', '2027-03-12', { spend: 0, clicks: 0, revenue: 0, orders: 0 }),
  ]
  const e = events({ campaignSummaryRows: rows }, [{ id: 'x', kind: 'roas', effective_date: '2027-03-15', campaign: 'Fixa' }, { id: 'y', kind: 'roas', effective_date: '2027-02-01', campaign: 'Fixa' }])
  assert.deepEqual(e.filter((i) => i.kind !== 'data').map((i) => [i.kind, i.campaign, i.from]), [['campanha', 'Curta', '2027-03-10'], ['campanha', 'Curta', '2027-03-14'], ['ajuste', 'Fixa', '2027-03-15']])
})

test('o que mudou junto: preço exige 3 vendas de cada lado e compara a mesma variação; título só conta troca limpa', () => {
  const adsRows = [ad('2027-03-01', '2027-03-31', 'MLB101', 'A'), ad('2027-03-01', '2027-03-31', 'MLB102', 'A')]
  const sell = (id: string, day: string, price: number, v: Partial<SalesLine> = {}) => line(day, { listing_id: id, unit_price: price, line_amount: price, ...v })
  const salesLines = [
    ...['02', '03', '04'].map((d) => sell('MLB101', `2027-03-${d}`, 100)), ...['16', '17', '18'].map((d) => sell('MLB101', `2027-03-${d}`, 80, { title: 'Caneca azul 300ml' })),
    // Só duas vendas depois; e variações diferentes não viram reajuste.
    ...['02', '03', '04'].map((d) => sell('MLB102', `2027-03-${d}`, 50, { sku: 'S2', variation: 'P', title: 'Prato' })), ...['16', '17', '18'].map((d) => sell('MLB102', `2027-03-${d}`, 90, { sku: 'S3', variation: 'G', title: 'Prato' })),
    sell('MLB999', '2027-03-16', 10, { title: 'Fora de Ads' }),
  ]
  const e = events({ adsRows, salesLines })
  const price = e.find((i) => i.kind === 'preco')!
  assert.equal(price.items.length, 1)
  assert.match(price.items[0], /-20%/)
  assert.equal(e.find((i) => i.kind === 'titulo')!.items.length, 1)
  // Títulos que se alternam nas vendas não provam troca.
  const mixed = events({ adsRows, salesLines: [sell('MLB101', '2027-03-02', 100), sell('MLB101', '2027-03-20', 100, { title: 'Outro' }), sell('MLB101', '2027-03-22', 100)] })
  assert.equal(mixed.some((i) => i.kind === 'titulo'), false)
})

test('o que mudou junto: anúncios que entraram, saíram e trocaram de campanha entre os dois últimos relatórios', () => {
  const adsRows = [ad('2027-02-01', '2027-02-28', '1', 'A'), ad('2027-02-01', '2027-02-28', '2', 'A'), ad('2027-02-01', '2027-02-28', '4', 'A'), ad('2027-03-01', '2027-03-28', '1', 'B', 30), ad('2027-03-01', '2027-03-28', '3', 'B'), ad('2027-03-01', '2027-03-28', '4', 'A')]
  const e = events({ adsRows }).find((i) => i.kind === 'anuncios')!
  assert.match(e.text, /^1 entrou .* 1 saiu .* 1 trocou/)
  assert.match(e.items[0], /saiu de A e entrou em B/)
  assert.equal(e.precision, 'mes')
})

const month = (ym: string, v: Partial<TrafficRow> = {}) => ({ batch_id: 't', grain: 'month', period_date: `${ym}-01`, visits_unique: 1000, visits_total: 1200, likes: null, intent_visitors: 200, intent_units: null, intent_count: 260, intent_value: null, sales_count: 50, buyers: 40, units: 60, gross: 6000, partial: false, ...v }) as TrafficRow
const trend = (traffic: TrafficRow[], opts: Any = {}, extra: Any = {}) => accountTrendSchema.parse(buildAccountTrend({
  traffic, fromSales: false, dataAsOf: extra.asOf ?? '2027-03-31', business: extra.business ?? [], ads: { campaignSummaryRows: extra.ads ?? [], campaignPlacementRows: [], adsRows: [] },
}, opts)) as Any

test('evolução: os efeitos somam a variação e a cascata termina no mês comparado', () => {
  const d = trend([month('2027-01'), month('2027-02', { visits_unique: 800, sales_count: 48, units: 70, gross: 7700 })]).comparison.decomposition
  const total = d.factors.reduce((t: number, f: Any) => t + Number(f.effect), 0) + Number(d.rounding)
  assert.equal(total.toFixed(2), '1700.00')
  assert.equal(Number(d.steps.at(-2).end).toFixed(1), Number(d.target_gross).toFixed(1))
  assert.equal(d.basis, 'mes')
  assert.deepEqual(d.factors.map((f: Any) => [f.id, Number(f.effect) > 0]), [['visits', false], ['conversion', true], ['units_per_sale', true], ['price_per_unit', true]])
})

test('evolução: escolher os meses muda a comparação, e mês em aberto vai pela média por dia', () => {
  const rows = [month('2027-01'), month('2027-02'), month('2027-03', { partial: true, visits_unique: 500, sales_count: 25, units: 30, gross: 3000 })]
  const pick = trend(rows, { base: '2027-01', target: '2027-03' }, { asOf: '2027-03-15' }).comparison
  assert.deepEqual([pick.base, pick.target, pick.status, pick.bound, pick.decomposition.basis], ['2027-01', '2027-03', 'partial', 'lower', 'dia'])
  assert.equal(pick.decomposition.target_gross, '200.00')
  assert.equal(pick.changes.gross.bound, 'lower')
  // Sem escolha, compara os dois últimos completos.
  const t = trend(rows, {}, { asOf: '2027-03-15' })
  assert.deepEqual([t.comparison.base, t.comparison.target, t.months[2].days_covered, t.months[2].index], ['2027-01', '2027-02', 15, null])
  assert.equal(trend([month('2027-01', { visits_unique: null }), month('2027-02')]).comparison.decomposition.status, 'unavailable')
})

test('evolução: mídia por comprador novo só com Ads em todos os dias do mês', () => {
  const business = [{ row_kind: 'month', label: '2027-02', new_buyers: 28 }] as BusinessRow[]
  const rows = [month('2027-01'), month('2027-02')]
  const full = trend(rows, {}, { business, ads: days('2027-02-01', 28, (d) => summary('A', d, { spend: 10, orders: 2 })), asOf: '2027-02-28' }).months[1].ads
  assert.deepEqual([full.status, full.cost_per_new_buyer, full.cost_per_order, full.new_buyers], ['complete', '10.00', '5.00', 28])
  const part = trend(rows, {}, { business, ads: days('2027-02-10', 19, (d) => summary('A', d)), asOf: '2027-02-28' }).months[1].ads
  assert.deepEqual([part.status, part.days_covered, part.tacos_gross, part.cost_per_new_buyer], ['incomplete', 19, null, null])
  assert.equal(trend(rows).months[1].ads, null)
})

test('funil de Ads: receita e pedidos da conta ficam no período dos Ads, não no ano inteiro', () => {
  const salesLines = [line('2027-01-10', { line_amount: 5000 }), line('2027-03-02', { line_amount: 300 }), line('2027-03-05', { line_amount: 200 })]
  const c = buildCockpit(store({ salesLines, campaignSummaryRows: days('2027-03-01', 7, (d) => summary('A', d)), adsRows: [ad('2027-03-01', '2027-03-07', 'MLB101', 'A')], dataRange: { ads: [{ from: '2027-03-01', to: '2027-03-07' }], vendas: { from: '2027-01-10', to: '2027-03-05' } } }), {} as never) as Any
  assert.equal(c.kpis.account_revenue, '500.00')
  assert.ok(c.series.some((s: Any) => s.key === '2027-01'), 'a série continua com os meses anteriores')
})

test('diferença dentro do acaso não aponta culpado', () => {
  const w = whyRoasMoved(sum(100, 1000, 200, 10), sum(100, 1200, 200, 12))!
  assert.equal(w.noisy, true)
})
