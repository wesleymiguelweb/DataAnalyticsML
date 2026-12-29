import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CampaignSummaryRow, SalesLine } from './mlParsers'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-estoque-'))
process.env.STOCK_FILE = path.join(dir, 'estoque.json')
const { STOCK_RULES, buildStockRisk, buildStopped, currentStock, knownSkus, leadDays, manualStock, saveLead, saveStock, saveStockText } = await import('./stock')
const { stockIndex } = await import('./brandAllocation')
const { buildAdsForecast } = await import('./adsForecast')
const { shiftDay } = await import('./costs')
const { MlStore } = await import('./mlStore')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

// Produtos e campanhas inventados para o teste.
const END = '2027-03-28'
type Any = Record<string, any>
const line = (day: string, v: Partial<SalesLine> = {}) => ({ batch_id: 'v', order_number: `${day}-${Math.random()}`, order_date: day, order_month: day.slice(0, 7), status_original: '', status_norm: 'entregue', units: 1, line_amount: 50, sku: 'SKU-A', listing_id: 'MLB101', title: 'Caneca', ...v }) as SalesLine
const daily = (n: number, v: Partial<SalesLine> = {}, end = END) => Array.from({ length: n }, (_, i) => line(shiftDay(end, -i), v))
const known = new Map([['SKU-A', 'SKU-A'], ['SKU-B', 'SKU-B'], ['CANECA AZUL', 'Caneca Azul']])
const LEAD = { days: 10, informed: true }
const risk = (salesLines: SalesLine[], stock = currentStock(salesLines, [], [], END), extra: Any = {}) => buildStockRisk({ salesLines }, { asOf: END, stock, lead: LEAD, ...extra }) as Any

test('estoque digitado: só SKU conhecido, inteiro, sem data futura; vazio desfaz e volta ao relatório', () => {
  assert.throws(() => saveStock({ sku: 'NADA', quantity: 1, observed_on: END }, known, END), /não encontrado/)
  assert.throws(() => saveStock({ sku: 'SKU-A', quantity: '1,5', observed_on: END }, known, END), /inteiro/)
  assert.throws(() => saveStock({ sku: 'SKU-A', quantity: -1, observed_on: END }, known, END), /inteiro/)
  assert.throws(() => saveStock({ sku: 'SKU-A', quantity: 1, observed_on: shiftDay(END, 1) }, known, END), /futuro/)
  saveStock({ sku: 'sku-a ', quantity: '1.200', observed_on: END }, known, END)
  assert.deepEqual(manualStock(), [{ sku: 'SKU-A', quantity: 1200, observed_on: END }])
  // Contagem antiga digitada depois não passa por cima da mais nova.
  saveStock({ sku: 'SKU-A', quantity: 5, observed_on: shiftDay(END, -3) }, known, END)
  assert.equal(manualStock()[0].quantity, 1200)
  saveStock({ sku: 'SKU-A', quantity: '', observed_on: END }, known, END)
  assert.deepEqual(manualStock(), [])
  // Nada é apagado: as três contagens e o desfazer continuam no arquivo.
  assert.equal(JSON.parse(fs.readFileSync(process.env.STOCK_FILE!, 'utf-8')).entries.length, 3)
})

test('colar da planilha: cabeçalho passa, erros voltam com a linha e o resto é gravado', () => {
  const r = saveStockText({ observed_on: END, text: 'SKU\tEstoque\nSKU-A\t10\nCaneca Azul;4\nSKU-X\t3\nSKU-B 7\nSKU-B\t8\nSKU-A\tdez' }, known, END)
  assert.equal(r.saved, 3)
  assert.deepEqual(r.rejected.map((x) => x.line), [4, 6, 7])
  const now = Object.fromEntries(manualStock().map((m) => [m.sku, m.quantity]))
  assert.deepEqual(now, { 'SKU-A': 10, 'Caneca Azul': 4, 'SKU-B': 8 })
  for (const sku of known.values()) saveStock({ sku, quantity: null, observed_on: END }, known, END)
})

test('contagem mais nova vence; no mesmo dia o relatório vale mais; velha não vale; venda posterior baixa o saldo', () => {
  const top = (stock: number, day: string) => [{ sku: 'SKU-A', stock, captured_on: day }]
  const typed = (quantity: number, day: string) => [{ sku: 'SKU-A', quantity, observed_on: day }]
  const of = (t: ReturnType<typeof top>, m: ReturnType<typeof typed>) => stockIndex([], t, END, m).get('SKU-A')
  assert.deepEqual([of(top(9, END), typed(3, END))!.stock, of(top(9, shiftDay(END, -1)), typed(3, END))!.stock], [9, 3])
  assert.equal(of([], typed(3, shiftDay(END, -31))), undefined)
  const lines = daily(5)
  assert.equal(currentStock(lines, [], top(10, shiftDay(END, -3)), END).get('SKU-A')!.stock, 7, 'três vendas depois da contagem')
  assert.equal(currentStock([...lines, line(END, { status_norm: 'cancelada' })], [], top(1, shiftDay(END, -3)), END).get('SKU-A')!.stock, 0, 'não fica negativo nem conta cancelada')
  // Código e apelido são o mesmo saldo.
  const product = { internalSku: 'SKU-A', ean: null, aliases: ['ALT-A'], brand: null, erpStock: 10, meliFullStock: null, capturedAt: `${shiftDay(END, -2)}T00:00:00Z` }
  assert.equal(currentStock([line(END), line(END, { sku: 'ALT-A' })], [product], [], END).get('SKU-A')!.stock, 8)
})

test('dias até acabar: ritmo de 28 dias, prazo de reposição, venda em risco e compra', () => {
  const stock = (n: number) => new Map([['SKU-A', { stock: n, brand: null, day: END, source: 'manual' as const }]])
  const lines = daily(28)
  const at = (n: number) => risk(lines, stock(n)).rows[0]
  assert.deepEqual([at(5).status, at(5).days_left, at(5).lost_revenue, at(5).buy_units, at(5).runs_out_on], ['repor_ja', '5.0', '250.00', 35, shiftDay(END, 5)])
  assert.equal(at(0).status, 'zerado')
  assert.equal(at(15).status, 'atencao')
  assert.deepEqual([at(200).status, at(200).lost_revenue, at(200).buy_units], ['folga', '0.00', 0])
  assert.ok(Number(at(15).days_min) < 15 && Number(at(15).days_max) > 15)
  // Produto que existe há 7 dias: ritmo pelos 7 dias, não diluído em 28.
  assert.equal(risk(daily(7), stock(7)).rows[0].days_left, '7.0')
})

test('sem estoque ou com poucas vendas nada é inventado', () => {
  const none = risk(daily(28), new Map())
  assert.deepEqual([none.rows[0].status, none.rows[0].days_left, none.rows[0].lost_revenue, none.totals.lost_revenue], ['sem_estoque', null, null, null])
  assert.match(none.headline, /Informe o estoque/)
  const few = risk(daily(3), new Map([['SKU-A', { stock: 0, brand: null, day: END }]]))
  assert.deepEqual([few.rows[0].status, few.rows[0].lost_revenue, few.rows[0].buy_units], ['zerado', null, null])
  assert.equal((buildStockRisk({ salesLines: [] }, { asOf: END, stock: new Map(), lead: LEAD }) as Any).status, 'unavailable')
  // Filtro e página são do servidor; o total em risco não muda com o filtro.
  const many = [...daily(28), ...daily(28, { sku: 'SKU-B' })]
  const page = risk(many, new Map(), { pageSize: 1, page: 2 })
  assert.deepEqual([page.rows.length, page.filtered_total, page.has_more, page.page], [1, 2, false, 2])
  assert.equal(risk(many, new Map(), { search: 'sku-b' }).filtered_total, 1)
})

test('prazo de reposição: suposição até ser informado', () => {
  assert.deepEqual(leadDays(), { days: STOCK_RULES.default_lead_days, informed: false })
  assert.throws(() => saveLead({ days: 0 }), /1 a 365/)
  saveLead({ days: 21 })
  assert.deepEqual(leadDays(), { days: 21, informed: true })
  assert.equal(knownSkus([line(END, { sku: ' novo ' })], [{ internalSku: 'cad' }]).get('NOVO'), 'novo')
})

test('parou de vender: zerou com ritmo firme; queda geral da conta e venda rala não disparam', () => {
  const firm = daily(60, { listing_id: 'MLB1', units: 10 })
  const gone = daily(60, { listing_id: 'MLB2', units: 3 }, shiftDay(END, -7))
  const thin = [line(shiftDay(END, -20), { listing_id: 'MLB3', units: 5 })]
  const r = buildStopped({ salesLines: [...firm, ...gone, ...thin], adsRows: [] }, END, new Map()) as Any
  assert.deepEqual(r.rows.map((x: Any) => x.listing_id), ['MLB2'])
  assert.deepEqual([r.rows[0].weekly_revenue, r.rows[0].stock_known], ['350.00', false])
  // Se a conta inteira parou, o anúncio não é a exceção.
  assert.equal((buildStopped({ salesLines: [...daily(60, { listing_id: 'MLB1' }, shiftDay(END, -7)), ...daily(60, { listing_id: 'MLB2' }, shiftDay(END, -7)), line(END, { listing_id: 'MLB9' })], adsRows: [] }, END, new Map()) as Any).rows.length, 0)
  assert.equal((buildStopped({ salesLines: daily(20), adsRows: [] }, END, new Map()) as Any).status, 'insufficient_history')
})

const summary = (campaign: string, day: string, v: Partial<CampaignSummaryRow>) => ({ batch_id: 'b', campaign, status: 'Ativa', daily_budget: 100, roas_target: 10, week_from: day, week_to: day, impressions: 1000, clicks: 50, spend: 10, revenue: 100, orders: 1, direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null, units: null, share_won: null, share_lost_budget: null, share_lost_rank: null, share_top_search: null, shares_note: null, ...v }) as CampaignSummaryRow
const forecast = (rows: CampaignSummaryRow[]) => buildAdsForecast({ ...new MlStore({ stateFile: null }).getStateSnapshot(), campaignSummaryRows: rows } as never) as Any

test('ROAS do próximo ciclo: erro medido em ciclos encerrados, faixa em volta do centro e chance que nunca é certeza', () => {
  // Seis campanhas, seis ciclos: ROAS oscila de forma conhecida entre 8 e 12.
  const rows = Array.from({ length: 6 }, (_, c) => Array.from({ length: 84 }, (_, i) => summary(`C${c}`, shiftDay(END, -i), { revenue: 100 + 20 * Math.sin(c * 2 + Math.floor(i / 14)) }))).flat()
  const f = forecast(rows)
  assert.equal(f.status, 'ok')
  assert.equal(f.backtest.tests, 30, 'seis campanhas em cinco origens sem sobreposição')
  assert.deepEqual(f.next, { from: shiftDay(END, 1), to: shiftDay(END, 14) })
  const c = f.campaigns[0]
  assert.ok(Number(c.low) < Number(c.expected) && Number(c.expected) < Number(c.high))
  assert.ok(c.goal_chance_pct > 0 && c.goal_chance_pct < 100)
  assert.equal(c.profit_chance_pct, null, 'sem custo não há chance de lucro')
})

test('ROAS do próximo ciclo: pouco histórico e poucos pedidos não viram previsão', () => {
  assert.equal(forecast([]).status, 'unavailable')
  assert.equal(forecast(Array.from({ length: 42 }, (_, i) => summary('A', shiftDay(END, -i), {}))).status, 'insufficient_history')
  const rows = [...Array.from({ length: 6 }, (_, c) => Array.from({ length: 84 }, (_, i) => summary(`C${c}`, shiftDay(END, -i), {}))).flat(), ...Array.from({ length: 14 }, (_, i) => summary('Rala', shiftDay(END, -i), { orders: 0, revenue: 0 }))]
  const thin = forecast(rows).campaigns.find((c: Any) => c.campaign === 'Rala')
  assert.deepEqual([thin.status, thin.expected, thin.goal_chance_pct], ['poucos_pedidos', null, null])
})
