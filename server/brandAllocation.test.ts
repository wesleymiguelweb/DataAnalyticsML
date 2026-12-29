import test from 'node:test'
import assert from 'node:assert/strict'
import type { AdsRow, SalesLine } from './mlParsers'
import { baseOf, buildBrandAllocation, classify, collect, distribute, evidence, stockIndex, type Data, type Listing } from './brandAllocation'
import { listingBrands } from './brandBudget'
import { buildAdsExports, windowsFor } from './adsExports'
import { commercialDates } from './commercialDates'
import { shiftDay } from './costs'
import { MlStore } from './mlStore'

const ad = (id: string, campaign: string, from: string, to: string, v: Partial<AdsRow> = {}): AdsRow => ({
  batch_id: 'b', period_start: from, period_end: to, campaign, ad_id: id, title: `Produto ${id}`, status: 'Ativo', impressions: 1000, clicks: 100, spend: 30, attributed_revenue: 300, direct_orders: 2, indirect_orders: 1, total_orders: 3,
  direct_revenue: 200, indirect_revenue: 100, has_activity: true, ...v,
})
const sale = (listing: string, day: string, n: number, v: Partial<SalesLine> = {}): SalesLine => ({
  batch_id: 'b', order_number: `${listing}-${day}-${n}`, order_date: day, order_month: day.slice(0, 7), status_original: 'Entregue', status_norm: 'entregue', units: 1, line_amount: 100, sale_fee: -10, shipping_cost: 0, refund_amount: 0, bonus_amount: 0,
  ml_total: 90, ad_sale: false, sku: `SKU-${listing}`, listing_id: listing, title: `Produto ${listing}`, variation: null, unit_price: 100, listing_type: null, allocated_from_pack: false, ...v,
} as SalesLine)
const store = (adsRows: AdsRow[], salesLines: SalesLine[] = [], range = { from: '2026-01-01', to: '2026-11-30' }): Data => {
  const s = new MlStore({ stateFile: null }).getStateSnapshot()
  return { ...s, adsRows, salesLines, dataRange: { ...s.dataRange, vendas: range } } as Data
}
const days = (from: string, n: number, step = 1) => Array.from({ length: n }, (_, i) => shiftDay(from, i * step))
const none = { budgetOf: () => null, stock: new Map() }
const listing = (id: string, v: Partial<Listing> = {}): Listing => ({
  id, title: id, campaign: 'Alfa [A]', brand: 'Alfa', spend: 30, revenue: 300, direct: 200, clicks: 100, impressions: 1000, orders: 3, paceDay: 1, sold: 0, organic: 0, weeks: 0, sales: 0, adSales: 0, unitsDay: 0,
  breakEven: null, estimated: false, fails: [], group: null, active: true, stock: null, noStock: false, ...v,
})
const base = { roas: 10, conversion: 0.03, cpc: 0.3 }
type Out = { status: string; brand: string; items: Array<Record<string, any>>; budget: Record<string, string>; brands: Array<Record<string, any>>; unbranded: { listings: number }; gaps: Array<{ id: string }> }

test('só venda orgânica forte autoriza aumento; ROAS alto sozinho mantém e poucos cliques não condenam', () => {
  assert.equal(classify(listing('a', { organic: 12 }), base).role, 'escalar')
  assert.equal(classify(listing('b', { revenue: 900 }), base).role, 'manter')
  assert.equal(classify(listing('c', { clicks: 20, orders: 0, revenue: 0 }), base).role, 'manter')
  assert.equal(classify(listing('d', { clicks: 200, orders: 0, revenue: 0 }), base).role, 'reduzir')
  assert.equal(classify(listing('e', { organic: 12, paceDay: 0 }), base).role, 'testar')
})
test('estoque zerado, margem negativa e reprovação barram; custo estimado não manda tirar', () => {
  assert.equal(classify(listing('a', { organic: 12, stock: 0 }), base).role, 'repor')
  assert.equal(classify(listing('b', { organic: 12, breakEven: -5 }), base).role, 'tirar')
  assert.equal(classify(listing('b', { organic: 12, breakEven: -5, estimated: true }), base).role, 'reduzir')
  assert.equal(classify(listing('c', { organic: 12, fails: ['Avaliações'] }), base).role, 'arrumar')
  assert.equal(classify(listing('d', { organic: 12, fails: ['Conversão'], revenue: 400 }), base).role, 'escalar')
  assert.equal(classify(listing('d', { organic: 12, fails: ['Conversão'], revenue: 200 }), base).role, 'arrumar')
  assert.match(classify(listing('e', { organic: 12, stock: 5, unitsDay: 1 }), base).reason, /5 dias/)
})
test('a soma nunca passa da verba e o que não tem evidência sobra em vez de ser forçado', () => {
  const own = [listing('a', { organic: 20, paceDay: 2 }), listing('b', { paceDay: 5 }), listing('c', { organic: 15, paceDay: 0 }), listing('d', { clicks: 200, orders: 0, revenue: 0, paceDay: 3 })]
  for (const budget of [0, 40, 200, 5000]) {
    const { lines, leftover } = distribute(own, base, budget, 10)
    const total = lines.reduce((t, l) => t + l.amount, 0)
    assert.ok(Math.abs(total + leftover - Math.max(0, budget - 10)) < 0.01, `verba ${budget}`)
    assert.ok(lines.every((l) => l.amount >= 0))
  }
  const short = distribute(own, base, 70, 0).lines
  assert.equal(short[0].id, 'a')
  assert.ok(short[0].amount > 0)
  assert.equal(short.find((l) => l.id === 'd')!.amount, 0)
  assert.ok(distribute(own, base, 5000, 0).leftover > 4000)
  // Com a verba igual ao gasto de hoje, quem é reduzido perde 20%, não mais, para pagar os aumentos.
  const same = distribute(own, base, 300, 0).lines
  assert.equal(Math.round(same.find((l) => l.id === 'd')!.amount), 72)
  assert.equal(same.find((l) => l.id === 'b')!.amount, 150)
})
test('no máximo dez testes por vez; os outros esperam na fila', () => {
  const { lines } = distribute(Array.from({ length: 14 }, (_, i) => listing(`t${i}`, { organic: 10 + i, paceDay: 0 })), base, 5000, 0)
  assert.equal(lines.filter((l) => l.queued).length, 4)
  assert.equal(lines.filter((l) => l.amount > 0).length, 10)
})
test('marca vem do nome das campanhas; anúncio em duas marcas ou só em campanha genérica fica sem marca', () => {
  const m = ['2026-11-01', '2026-11-30'] as const
  const { listings } = collect(store([ad('1', 'Alfa [A]', ...m), ad('MLB1', 'Promo geral', ...m), ad('2', 'Alfa [A]', ...m), ad('2', 'Beta [A]', ...m), ad('3', 'Promo geral', ...m)]), m[1], new Map(), null)
  const brand = (id: string) => listings.find((l) => l.id === id)!.brand
  assert.deepEqual([brand('1'), brand('2'), brand('3')], ['Alfa', null, null])
  assert.equal(listings.find((l) => l.id === '1')!.spend, 60)
})
test('monta a distribuição, usa a verba simulada e pagina', () => {
  const rows = ['1', '2', '3'].map((id) => ad(id, 'Alfa [A]', '2026-11-01', '2026-11-30'))
  const data = store([...rows, ad('9', 'Promo geral', '2026-11-01', '2026-11-30')], days('2026-10-01', 15, 4).map((d, i) => sale('MLB1', d, i)))
  const out = buildBrandAllocation(data, { ...none, budget: 100, pageSize: 2 }) as unknown as Out & { total: number; has_more: boolean }
  assert.equal(out.status, 'ok')
  assert.equal(out.items[0].listing_id, '1')
  assert.equal(out.items[0].role, 'escalar')
  assert.equal(out.items[0].stock, null)
  assert.equal(out.budget.source, 'simulada')
  assert.ok(Number(out.budget.planned) + Number(out.budget.leftover) <= 100.01)
  assert.deepEqual([out.items.length, out.total, out.has_more, out.unbranded.listings], [2, 3, true, 1])
  assert.ok(out.gaps.some((g) => g.id === 'custo'))
  assert.equal((buildBrandAllocation(data, { ...none, budgetOf: () => 80 }) as unknown as Out).budget.source, 'regra')
})
test('sem relatório de anúncios ou sem marca no nome: indisponível com motivo', () => {
  assert.equal(buildBrandAllocation(store([]), none).status, 'unavailable')
  assert.match(String(buildBrandAllocation(store([ad('1', 'Promo geral', '2026-11-01', '2026-11-30')]), none).reason), /marca no nome/)
})
test('teste às cegas usa só o passado e não conclui com um período', () => {
  const months = [['2026-09-01', '2026-09-30'], ['2026-10-01', '2026-10-31'], ['2026-11-01', '2026-11-30']] as const
  const rows = (n: number) => months.slice(0, n).flatMap(([a, b]) => Array.from({ length: 24 }, (_, i) => ad(String(i + 1), 'Alfa [A]', a, b, { attributed_revenue: i < 12 ? 600 : 150 })))
  const sales = Array.from({ length: 12 }, (_, i) => days('2026-05-01', 60, 3).map((d, n) => sale(String(i + 1), d, n))).flat()
  const three = evidence(store(rows(3), sales))
  assert.equal(three.tests.length, 2)
  assert.equal(three.signals.find((s) => s.id === 'organico')!.verdict, 'melhor')
  assert.equal(evidence(store(rows(2), sales)).signals.find((s) => s.id === 'organico')!.verdict, 'sem_base')
  // Mudar o futuro não pode mudar o que se sabia antes dele.
  const { listings } = collect(store(rows(3), sales), '2026-09-30', new Map(), null, true)
  assert.equal(baseOf(listings).roas, baseOf(collect(store(rows(1), sales), '2026-09-30', new Map(), null, true).listings).roas)
})
test('estoque: captura velha não vale, saldo negativo não é produto, ausente continua nulo', () => {
  const p = (internalSku: string, erpStock: number | null, capturedAt: string) => ({ internalSku, ean: null, aliases: [], brand: 'Alfa', erpStock, meliFullStock: null, capturedAt })
  const s = stockIndex([p('a', 5, '2026-11-20'), p('b', 5, '2026-08-01'), p('c', -3, '2026-11-20'), p('d', null, '2026-11-20')], [{ sku: 'A', stock: 9, captured_on: '2026-11-25' }], '2026-11-30')
  assert.deepEqual(['A', 'B', 'C', 'D'].map((k) => s.get(k)!.stock), [9, null, 0, null])
})
test('janelas de exportação: até 90 dias, vizinhas, sem repetir nem pular dia', () => {
  const have = new Set(days('2026-06-10', 5))
  const w = windowsFor(have, '2026-01-01', '2026-11-30')
  const covered = w.flatMap((x) => { const out: string[] = []; for (let d = x.from; d <= x.to; d = shiftDay(d, 1)) out.push(d); assert.ok(out.length <= 90); return out })
  assert.equal(new Set(covered).size, covered.length)
  assert.equal(covered.length + have.size, 334)
  assert.ok(covered.every((d) => !have.has(d)))
  const out = buildAdsExports(store([ad('1', 'Alfa [A]', '2026-09-01', '2026-11-29')]), '2026-12-01') as unknown as { items: Array<{ kind: string; windows: Array<{ from: string; to: string }>; export_by: string | null }> }
  const ads = out.items.find((i) => i.kind === 'ml_ads')!
  assert.deepEqual(ads.windows[0], { from: '2026-06-03', to: '2026-08-31', days: 90, recent: false })
  assert.equal(ads.export_by, '2027-02-20')
  assert.equal(out.items.find((i) => i.kind === 'ml_campaigns')!.export_by, null)
})
test('datas comerciais móveis caem no dia certo', () => {
  const of = (from: string, to: string) => commercialDates(from, to).map((d) => d.id)
  assert.deepEqual(of('2026-11-20', '2026-12-01'), ['black_friday'])
  assert.deepEqual(of('2026-05-01', '2026-05-10'), ['maes'])
  assert.deepEqual(of('2026-12-10', '2027-01-05'), ['natal'])
  assert.deepEqual(of('2026-07-01', '2026-07-20'), [])
})

test('venda indireta só dá marca a anúncio que nunca esteve em campanha com marca', () => {
  const m = ['2026-11-01', '2026-11-30'] as const
  const s = store([ad('1', 'Alfa [A]', ...m)])
  const link = (sponsored_id: string, sold_id: string, campaign_name: string) => ({ sponsored_id, sold_id, campaign_name }) as Data['adsSalesRows'][number]
  const brandOf = listingBrands({ adsRows: s.adsRows, adsIdleRows: [{ ad_id: '4', campaign: 'Beta [A]' } as Data['adsIdleRows'][number]], adsSalesRows: [link('2', '1', 'Beta [A]'), link('2', '3', 'Beta [A]')] })
  assert.deepEqual(['MLB1', '2', '3', '4', '5'].map(brandOf), ['Alfa', 'Beta', 'Beta', 'Beta', null])
})
