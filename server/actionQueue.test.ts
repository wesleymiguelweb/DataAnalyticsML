import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AdsRow, CampaignSummaryRow, SalesLine } from './mlParsers'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-fila-'))
process.env.ACTION_QUEUE_FILE = path.join(dir, 'fila.json')
process.env.ADS_ADJUSTMENTS_FILE = path.join(dir, 'ajustes.json')
process.env.STOCK_FILE = path.join(dir, 'estoque.json')
const { QUEUE_RULES, buildActionQueue, cancelRule, decideAction, measureEntry, poissonTail, poissonUpper, saveRule, undoAction } = await import('./actionQueue')
const { buildAdjustmentPlan, listAdjustments } = await import('./adsTuning')
const { buildStopped } = await import('./stock')
const { CostBook, shiftDay } = await import('./costs')
const { MlStore } = await import('./mlStore')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

// Loja inventada: produtos, preços, campanhas e datas só existem neste teste.
type Any = Record<string, any>
const END = '2027-06-30'
const TODAY = '2027-07-01'
let seq = 0
const line = (day: string, v: Any = {}) => ({ batch_id: 'v', order_number: `p${++seq}`, order_date: day, order_month: day.slice(0, 7), status_original: '', status_norm: 'entregue', units: 1, line_amount: 100, sale_fee: 15, shipping_cost: 5, sku: 'A', listing_id: 'MLB1', title: 'Vaso azul', ...v }) as unknown as SalesLine
const daily = (n: number, v: Any = {}, end = END) => Array.from({ length: n }, (_, i) => line(shiftDay(end, -i), v))
const cost = (field_code: string, entity_id: string, value: string) => ({ id: `${field_code}${entity_id}`, status: 'approved', field_code, entity_id, value, valid_from: '2000-01-01', created_at: '2027-01-01T00:00:00Z' }) as any
/** Preço 100, tarifa 15, frete 5 e imposto 10%: sobram 70 antes do produto. */
const costs = (bySku: Record<string, string>) => new CostBook([cost('effective_tax_rate_percent', 'loja_oficial', '10'), ...Object.entries(bySku).map(([k, v]) => cost('sku_unit_cost', k, v))])
const ad = (id: string, v: Partial<AdsRow> = {}) => ({ batch_id: 'a', period_start: '2027-06-01', period_end: END, campaign: 'Vasos', ad_id: id, title: 'Vaso', status: 'Ativo', impressions: 1000, clicks: 500, spend: 100, attributed_revenue: 0, direct_orders: 0, indirect_orders: 0, total_orders: 0, direct_revenue: 0, indirect_revenue: 0, has_activity: true, ...v }) as AdsRow
const day = (campaign: string, i: number, v: Partial<CampaignSummaryRow> = {}) => ({ batch_id: 'b', campaign, status: 'Ativa', daily_budget: 100, roas_target: 10, week_from: shiftDay(END, -i), week_to: shiftDay(END, -i), impressions: 1000, clicks: 20, spend: 40, revenue: 400, orders: 2, direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null, units: null, share_won: 60, share_lost_budget: 0, share_lost_rank: 40, share_top_search: null, shares_note: null, ...v }) as CampaignSummaryRow
const month = (campaign: string, v: Partial<CampaignSummaryRow> = {}, days = 28) => Array.from({ length: days }, (_, i) => day(campaign, i, v))

function input(over: { sales?: SalesLine[]; ads?: AdsRow[]; campaigns?: CampaignSummaryRow[]; costs?: InstanceType<typeof CostBook>; stock?: Record<string, number>; lead?: number; asOf?: string } & Any = {}) {
  const sales = over.sales ?? daily(90)
  const asOf = over.asOf ?? END
  const data = { ...new MlStore({ stateFile: null }).getStateSnapshot(), salesLines: sales, adsRows: over.ads ?? [], campaignSummaryRows: over.campaigns ?? [], costs: over.costs ?? new CostBook(), dataRange: { vendas: { from: '2027-01-01', to: asOf }, ads: [], all: { from: '2027-01-01', to: asOf } } } as any
  const stock = new Map(Object.entries(over.stock ?? {}).map(([k, n]) => [k, { stock: n, brand: null, day: asOf }]))
  return { data, asOf, today: over.today ?? TODAY, stock, lead: { days: over.lead ?? 10, informed: true }, stopped: buildStopped(data, asOf, stock) as any, problems: over.problems ?? { status: 'unavailable' }, allocations: over.allocations ?? [], plan: buildAdjustmentPlan(data, data.campaignSummaryRows) as any }
}
const queue = (over: Any = {}, opts = {}) => buildActionQueue(input(over), { pageSize: 50, ...opts }) as Any
const find = (q: Any, kind: string) => q.items.find((i: Any) => i.kind === kind)

test('repor: o valor é o que cada dia de espera acrescenta, não a falta que o prazo já contratou', () => {
  // Vende 1 por dia a R$ 100; margem de 20 (custo 50). Reposição em 10 dias.
  const at = (n: number) => find(queue({ costs: costs({ A: '50' }), stock: { A: n } }), 'estoque')
  assert.equal(at(0).value, '280.00', '14 dias × R$ 100 × 20%')
  assert.equal(at(5).value, '280.00', 'acaba antes de chegar: cada dia de espera é um dia a menos de venda')
  assert.equal(at(17).value, '140.00', 'esperar 14 dias deixa 7 dias descoberto')
  assert.equal(at(24), undefined, 'dá para esperar um ciclo inteiro')
  assert.equal(at(0).basis, 'margem')
})

test('uma régua só: sem custo em metade da venda, a fila inteira usa o repasse e avisa', () => {
  const sales = [...daily(90), ...daily(90, { sku: 'B', listing_id: 'MLB2', units: 1, line_amount: 300, sale_fee: 45, shipping_cost: 15 })]
  const q = queue({ sales, costs: costs({ A: '50' }), stock: { A: 0, B: 0 } })
  assert.equal(q.basis, 'repasse')
  assert.deepEqual(q.items.map((i: Any) => [i.label, i.basis, i.value]), [['B', 'repasse', '3360.00'], ['A', 'repasse', '1120.00']])
  assert.match(q.gaps.find((g: Any) => g.id === 'custo').text, /75%/)
  // Com o custo do maior produto, a conta passa a resultado; o outro usa a média.
  const m = queue({ sales, costs: costs({ B: '150' }), stock: { A: 0, B: 0 } })
  assert.deepEqual([m.basis, ...m.items.map((i: Any) => i.basis)], ['margem', 'margem', 'media'])
})

test('sem estoque, sem custo e sem campanhas nada é inventado: vira lacuna, não ação', () => {
  const q = queue()
  assert.deepEqual([q.total, q.headline], [0, 'Nada pede ação agora.'])
  assert.deepEqual(q.gaps.map((g: Any) => g.id), ['custo', 'imposto', 'estoque', 'campanhas'])
  assert.equal((buildActionQueue(input({ sales: [] })) as Any).status, 'unavailable')
})

test('produto vendido com prejuízo: valor é a perda e o preço de empate considera tarifa e imposto', () => {
  const i = find(queue({ costs: costs({ A: '85' }) }), 'margem')
  // Perde 15 por unidade; de cada real a mais de preço ficam 75 centavos.
  assert.equal(i.value, '210.00')
  assert.match(i.how[0], /subir 20,0%/)
  assert.equal(find(queue({ costs: costs({ A: '60' }) }), 'margem'), undefined)
})

test('anúncio em Ads só entra se perder até no melhor caso; poucos cliques sem venda não provam nada', () => {
  assert.ok(Math.abs(poissonUpper(0, 1.645) - 3) < 0.05)
  assert.ok(Math.abs(poissonTail(3, 1) - 0.0803) < 0.001)
  const run = (spend: number, v = {}) => find(queue({ costs: costs({ A: '50' }), ads: [ad('MLB1', { spend, ...v })] }), 'anuncio')
  assert.equal(run(40), undefined, 'três pedidos possíveis pagariam 60')
  const i = run(400)
  assert.equal(i.bound, 'pelo_menos')
  assert.ok(Number(i.value) > 150 && Number(i.value) < 162, 'cerca de 340 em 30 dias, levados a 14')
  assert.equal(run(400, { period_start: '2027-05-01', period_end: '2027-05-31' })?.kind, 'anuncio')
  const old = queue({ costs: costs({ A: '50' }), ads: [ad('MLB1', { spend: 400, period_start: '2027-05-01', period_end: '2027-05-31' }), ad('MLB2', { spend: 1 })] })
  assert.equal(find(old, 'anuncio'), undefined, 'já saiu dos Ads no último período')
})

test('campanha: aumento limitado pelas impressões perdidas por orçamento; meta menor fica sem valor', () => {
  const full = { spend: 98, revenue: 1100, daily_budget: 100 }
  const grow = (lost: number) => find(queue({ campaigns: month('Vasos', { ...full, share_won: 80, share_lost_budget: lost, share_lost_rank: 20 - lost }) }), 'campanha')
  // Pedido: 24,50 por dia. Alcance disponível: 8/80 = 10% do gasto de 1.372.
  assert.match(grow(8).value_note, /R\$\s137,20 a mais de gasto/)
  assert.equal(grow(0).value, null)
  assert.match(grow(0).value_note, /não perde impressões/)
  const lower = find(queue({ campaigns: month('Vasos', { revenue: 240, daily_budget: 600 }) }), 'campanha')
  assert.deepEqual([lower.change.kind, lower.value], ['roas', null])
  assert.match(lower.value_note, /ainda não tem mudança de meta medida/)
})

test('pós-venda: só acima do normal da conta sem ser acaso; verba por marca usa a vantagem mínima medida', () => {
  const problems = (matched: number) => ({ status: 'ok', period: { from: shiftDay(END, -89), to: END }, totals: { rate_pct: '5.00' }, causes: [{ label: 'Chegou danificado', action: 'Reforce a embalagem.' }], products: [{ title: 'Vaso azul', listing_ids: ['MLB1'], matched_orders: matched, orders: 90, min_rate_pct: '0', main_cause: 'Chegou danificado' }] })
  assert.equal(find(queue({ problems: problems(8) }), 'problema'), undefined)
  const i = find(queue({ problems: problems(22) }), 'problema')
  assert.equal(i.value, '217.78', '17,5 pedidos em 90 dias × 14 × R$ 100 × 80%')
  assert.deepEqual(i.how, ['Reforce a embalagem.'])
  const allocation = (verdict: string) => [{ status: 'ok', brand: 'Lua', brands: [{ brand: 'Lua', roas: '10' }], roles: [{ id: 'escalar', listings: 2, now: '100', amount: '700' }], evidence: { signals: [{ id: 'organico', verdict, results: [{ low: '1.40' }, { low: '1.20' }] }] } }]
  assert.equal(find(queue({ allocations: allocation('melhor') }), 'verba').value, '448.00', '280 × 10 × 20% × 80%')
  assert.equal(find(queue({ allocations: allocation('nao_sustenta') }), 'verba'), undefined)
})

test('feita sai da fila até medir; dispensada volta em 28 dias; desfazer traz de volta', () => {
  const base = { costs: costs({ A: '50' }), stock: { A: 0 } }
  assert.throws(() => decideAction(input(base), { key: 'estoque:X', state: 'feita', day: END }), /não está mais na fila/)
  assert.throws(() => decideAction(input(base), { key: 'estoque:A', state: 'feita', day: '2027-07-05' }), /futuro/)
  const done = decideAction(input(base), { key: 'estoque:A', state: 'feita', day: END, note: 'pedido 12' }) as Any
  const q = queue(base)
  assert.deepEqual([q.total, q.done.length, q.done[0].verdict, q.done[0].ready_on], [0, 1, 'aguardando', shiftDay(END, 23)], 'mede só depois que a mercadoria chega')
  assert.equal(undoAction(done.saved.id), true)
  assert.equal(undoAction(done.saved.id), false)
  assert.equal(queue(base).total, 1)
  const skip = decideAction(input(base), { key: 'estoque:A', state: 'dispensada', note: 'fora de linha' }) as Any
  assert.deepEqual([queue(base).total, queue(base).dismissed[0].back_on], [0, shiftDay(TODAY, QUEUE_RULES.skip_days)])
  const back = queue({ ...base, today: shiftDay(TODAY, 28) })
  assert.deepEqual([back.total, back.items[0].previous.message], [1, 'Você dispensou esta ação.'])
  undoAction(skip.saved.id)
  assert.equal(JSON.parse(fs.readFileSync(process.env.ACTION_QUEUE_FILE!, 'utf-8')).entries.length, 2, 'nada é apagado')
})

test('mudança de campanha é registrada no Plano de ajustes, com o valor que a pessoa usou', () => {
  const base = { campaigns: month('Vasos', { revenue: 240, daily_budget: 600 }) }
  const r = decideAction(input(base), { key: 'campanha:Vasos', state: 'feita', day: END, to: '9' }) as Any
  assert.equal(r.saved_in, 'plano')
  assert.deepEqual(listAdjustments().map((a) => [a.campaign, a.kind, a.from, a.to, a.rule]), [['Vasos', 'roas', 10, 9, 'fila']])
  const q = queue(base)
  assert.equal(find(q, 'campanha'), undefined)
  assert.equal(q.done[0].source, 'plano')
})

test('medição desconta o resto da conta e não chama oscilação de resultado', () => {
  const at = '2027-06-10'
  const entry = { kind: 'parado' as const, target: { type: 'anuncio' as const, id: '1' }, day: at, start_on: at, saves: 0 }
  const rest = [...daily(14, { listing_id: 'MLB9', sku: 'Z', line_amount: 1000 }, shiftDay(at, -1)), ...daily(14, { listing_id: 'MLB9', sku: 'Z', line_amount: 2000 }, shiftDay(at, 13))]
  const run = (before: number, after: number) => measureEntry(entry, input({ sales: [...rest, ...daily(14, { units: before, line_amount: 100 * before, sale_fee: 0, shipping_cost: 0 }, shiftDay(at, -1)), ...daily(14, { units: after, line_amount: 100 * after, sale_fee: 0, shipping_cost: 0 }, shiftDay(at, 13))] }).data, END)
  // A conta dobrou: dobrar junto não é mérito da ação.
  assert.equal(run(2, 4).verdict, 'inconclusivo')
  assert.deepEqual([run(2, 8).verdict, run(2, 8).gain], ['valeu', 14 * 400])
  assert.equal(run(4, 2).verdict, 'nao_valeu')
  assert.equal(measureEntry(entry, input().data, '2027-06-20').verdict, 'aguardando')
  assert.equal(measureEntry({ ...entry, target: { type: 'anuncio', id: '77' } }, input().data, END).verdict, 'inconclusivo')
})

test('regra da pessoa: confere o ciclo, conta o passado e recusa repetida ou inválida', () => {
  const campaigns = [...month('Vasos', {}, 42), ...month('Pratos', { revenue: 120, orders: 0 }, 42)]
  const names = new Set(['Vasos', 'Pratos'])
  assert.throws(() => saveRule({ metric: 'lucro', limit: '5' }, names), /vigia/)
  assert.throws(() => saveRule({ metric: 'constructor', limit: '5' }, names), /vigia/)
  assert.throws(() => saveRule({ metric: 'roas_min', limit: '' }, names), /limite/)
  assert.throws(() => saveRule({ metric: 'roas_min', limit: '5', campaign: 'Outra' }, names), /não encontrada/)
  const { saved } = saveRule({ metric: 'roas_min', limit: '5,5' }, names)
  assert.throws(() => saveRule({ metric: 'roas_min', limit: '6' }, names), /Já existe/)
  const cost = saveRule({ metric: 'order_cost_max', limit: '1.000,00', campaign: 'Pratos' }, names).saved
  assert.equal(cost.limit, 1000)
  const [roas, order] = queue({ campaigns }).rules
  assert.deepEqual([roas.checked, roas.fired.map((f: Any) => f.campaign), roas.history], [2, ['Pratos'], { cycles: 2, checks: 4, fired: 2 }])
  assert.equal(roas.fired[0].few_orders, true)
  assert.equal(order.fired.length, 0, 'sem pedido, compara o gasto com o limite')
  assert.equal(cancelRule(saved.id), true)
  assert.equal(queue({ campaigns }).rules.length, 1)
})
