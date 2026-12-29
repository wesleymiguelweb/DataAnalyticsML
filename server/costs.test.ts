import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { CostBook, HISTORY_START, buildCostImpact, buildCostProducts, costHeadline, readCostValue, summarize, type CostData } from './costs'
import { buildCockpit, buildCpcControl } from './mlAnalytics'
import { MlStore } from './mlStore'
import { PlanningStore } from './planningStore'

// Vendedor sintético de 2027: outros produtos, preços, campanhas e período. Nada aqui vem de dado real.
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const SALES = ['N.º de venda', 'Data da venda', 'Estado', 'Descrição do status', 'Pacote de diversos produtos', 'Unidades', 'Receita por produtos (BRL)',
  'Tarifa de venda e impostos (BRL)', 'Tarifas de envio (BRL)', 'Custo de envio por troca de produto', 'Total (BRL)', 'SKU', '# de anúncio', 'Título do anúncio', 'Preço unitário de venda do anúncio (BRL)', 'CPF']
const ADS = ['Desde', 'Até', 'Campanha', 'Título do anúncio patrocinado', 'Código do anúncio', 'Status', 'Impressões', 'Cliques', 'Receita (Moeda local)',
  'Investimento (Moeda local)', 'Vendas diretas', 'Vendas indiretas', 'Vendas por publicidade (Diretas + Indiretas)']
type Sale = { id: string; day: string; sku: string | null; listing: string; price: number; units?: number; status?: string; exchange?: number }
type Ad = { campaign: string; listing: string; spend: number; revenue: number }

async function file(sheet: string, rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sheet)
  for (const r of rows) ws.addRow(r)
  return Buffer.from(await wb.xlsx.writeBuffer())
}
const salesFile = (sales: Sale[], header = SALES) => file('Vendas BR', [header, ...sales.map((s) => {
  const [y, m, d] = s.day.split('-').map(Number)
  const units = s.units ?? 1
  const total = s.price * units
  const cells: Record<string, unknown> = {
    'N.º de venda': s.id, 'Data da venda': `${d} de ${MONTHS[m - 1]} de ${y} 10:00 hs.`, Estado: s.status ?? 'Entregue', Unidades: units, 'Receita por produtos (BRL)': total,
    'Tarifa de venda e impostos (BRL)': -total * 0.1, 'Tarifas de envio (BRL)': -5, 'Custo de envio por troca de produto': s.exchange ? -s.exchange : null,
    'Total (BRL)': total * 0.9 - 5 - (s.exchange ?? 0), SKU: s.sku, '# de anúncio': s.listing, 'Título do anúncio': `Produto ${s.listing}`, 'Preço unitário de venda do anúncio (BRL)': s.price, CPF: '000',
  }
  return header.map((h) => cells[h] ?? null)
})])
const adsFile = (from: string, to: string, ads: Ad[]) => file('Relatório Anúncios patrocinados', [ADS, ...ads.map((a) => [from, to, a.campaign, `Produto ${a.listing}`, a.listing, 'Ativo', 5000, 200, a.revenue, a.spend, 10, 0, 10])])

const SALES_2027: Sale[] = [
  ...Array.from({ length: 28 }, (_, i) => ({ id: `70${i}`, day: `2027-02-${String(i + 1).padStart(2, '0')}`, sku: 'CAFE-1', listing: 'MLB9000000001', price: 80 })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `71${i}`, day: `2027-02-${String(i + 1).padStart(2, '0')}`, sku: 'cha-2', listing: 'MLB9000000002', price: 40, units: 2 })),
  { id: '720', day: '2027-02-05', sku: null, listing: 'MLB9000000003', price: 100 },
  { id: '721', day: '2027-02-06', sku: 'CAFE-1', listing: 'MLB9000000001', price: 80, status: 'Cancelada pelo comprador' },
]
const ADS_2027: Ad[] = [{ campaign: 'Cafés', listing: 'MLB9000000001', spend: 100, revenue: 1000 }, { campaign: 'Chás', listing: 'MLB9000000002', spend: 200, revenue: 600 }]

async function seller(company: Record<string, unknown> = {}) {
  const store = new MlStore({ stateFile: null })
  const planning = new PlanningStore({ stateFile: null, growthActionsFile: null })
  store.useCosts(() => planning.costBook(company))
  await store.commitReport(await salesFile(SALES_2027), 'Vendas_BR.xlsx')
  await store.commitReport(await adsFile('2027-02-01', '2027-02-28', ADS_2027), 'Anuncios_patrocinados.xlsx')
  return { store, planning, data: () => store.getStateSnapshot() as unknown as CostData }
}
type Impact = { status: string; period: { from: string; to: string }; headline: string; coverage: Record<string, unknown>; ladder: Array<{ id: string; amount: string | null }>; indicators: Array<{ id: string; value: string | null; needs: string[] }> }
const impact = (data: CostData) => buildCostImpact(data, {}) as unknown as Impact
const stepOf = (i: Impact, id: string) => i.ladder.find((s) => s.id === id)?.amount
const valueOf = (i: Impact, id: string) => i.indicators.find((s) => s.id === id)

test('Sem custo informado nada vira zero: o repasse aparece e o lucro diz o que falta', async () => {
  const { data } = await seller()
  const i = impact(data())
  assert.equal(i.status, 'unavailable')
  assert.deepEqual([i.period.from, i.period.to], ['2027-02-01', '2027-02-28'])
  assert.equal(stepOf(i, 'venda'), '3140.00') // 28×80 + 10×80 + 100; a cancelada fica fora
  assert.equal(stepOf(i, 'custo'), null)
  assert.equal(valueOf(i, 'contribution')?.value, null)
  assert.match(valueOf(i, 'profit')!.needs.join(' '), /imposto.*custo do produto/)
})

test('Informar custo muda DRE, CPC, painel de Ads e diagnóstico com o mesmo número', async () => {
  const company = {}
  const { store, planning, data } = await seller(company)
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  planning.saveUnitCost('CAFE-1', '40', HISTORY_START)
  // Só o café: 28 × (80 − 8 tarifa − 5 frete − 8 imposto − 40) = 532, e nada é estendido ao resto.
  const partial = impact(data())
  assert.equal(partial.status, 'partial')
  assert.equal(stepOf(partial, 'antes_ads'), '532.00')
  assert.equal(stepOf(partial, 'depois_ads'), null)
  assert.equal(partial.coverage.revenue_pct, '71.34')

  planning.saveUnitCost('CHA-2', '30,00', HISTORY_START) // chave sem diferenciar maiúsculas; prejuízo de 1 por venda
  planning.saveUnitCost('9000000003', '25', HISTORY_START) // venda sem SKU: custo pelo número do anúncio
  const full = impact(data())
  assert.equal(full.status, 'complete')
  assert.equal(stepOf(full, 'antes_ads'), '572.00') // 532 − 10 do chá + 50 do item sem SKU
  assert.equal(stepOf(full, 'depois_ads'), '272.00') // 572 − 300 de Ads

  const dre = store.getPeriodDre({ granularity: 'month', companyProfile: company, planningStore: planning, periodFrom: '2027-02-01', periodTo: '2027-02-28' }) as unknown as { series: Array<Record<string, string | null>> }
  assert.equal(dre.series.find((r) => r.faturamento)!.contribuicao_antes_ads, '572.00')
  const cockpit = buildCockpit(store.getStateSnapshot(), { granularity: 'month' }) as { profit: { last: string | null } }
  assert.equal(cockpit.profit.last, '272.00')

  // Café: margem 19/80 = 23,75%, ACOS 10%. Chá: margem negativa, qualquer Ads dá prejuízo.
  const cpc = buildCpcControl(store.getStateSnapshot(), { month: '2027-02' }) as unknown as { suggestion: Record<string, unknown>; campaigns: Array<Record<string, unknown> & { recommendation: { action: string } }> }
  assert.equal(cpc.suggestion.basis, 'margem')
  const of = (name: string) => cpc.campaigns.find((c) => c.campaign === name)!
  assert.equal(of('Cafés').break_even_acos, '23.75')
  assert.equal(of('Cafés').surplus_after_ads_est, '137.50')
  assert.equal(of('Chás').acos_max, '0.00')
  // Sem dois ciclos no relatório de Campanhas o CPC não inventa conselho: a recomendação é só a do Plano de ajustes.
  assert.equal(of('Chás').recommendation.action, 'sem_plano')

  const products = buildCostProducts(data(), {}) as { items: Array<{ key: string; flag: string; max_cost: string }>; counts: Record<string, number> }
  assert.deepEqual(products.items.map((p) => [p.key, p.flag]), [['CAFE-1', 'ok'], ['cha-2', 'prejuizo'], ['9000000003', 'ok']])
  assert.equal(products.items[0].max_cost, '59.00') // 80 − 8 − 5 − 8: acima disso a venda dá prejuízo
  assert.equal(products.counts.faltando, 0)
})

test('Item sem valor não conta como produto com custo nem trava o lucro dos outros', () => {
  const line = { sku: 'A', listing_id: '1', order_date: '2027-02-01', units: 1, line_amount: 100, sale_fee: 10, shipping_cost: 5, bonus_amount: null, refund_amount: null, undetailed_deduction: null }
  const lines = [line, { ...line, sku: 'B', line_amount: null, sale_fee: null, shipping_cost: null }]
  const planning = new PlanningStore({ stateFile: null, growthActionsFile: null })
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  const onlyTax = summarize(lines, planning.costBook())
  assert.deepEqual([onlyTax.status, onlyTax.covered.units, onlyTax.contribution], ['unavailable', 0, null])
  planning.saveUnitCost('A', '40', HISTORY_START)
  const full = summarize(lines, planning.costBook())
  assert.deepEqual([full.status, full.contribution, full.covered.contribution], ['complete', 35, 35])
})

test('Mudar custo ou imposto a partir de uma data não reescreve o passado e guarda as versões', async () => {
  const { planning, data } = await seller()
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  planning.saveUnitCost('CAFE-1', '40', HISTORY_START)
  planning.saveUnitCost('CAFE-1', '50', '2027-02-15')
  planning.saveRate('effective_tax_rate_percent', '20', '2027-02-15')
  const book = planning.costBook()
  assert.equal(book.unitCost({ sku: 'cafe-1', listing_id: null, order_date: '2027-02-14', units: 1, line_amount: 80 })?.value, 40)
  assert.equal(book.unitCost({ sku: 'cafe-1', listing_id: null, order_date: '2027-02-15', units: 1, line_amount: 80 })?.value, 50)
  const first = buildCostImpact(data(), { from: '2027-02-01', to: '2027-02-14' }) as unknown as Impact
  assert.equal(stepOf(first, 'antes_ads'), String((14 * 19).toFixed(2)))
  // "Todo o histórico" vale mesmo: substitui também a vigência com data.
  planning.saveUnitCost('CAFE-1', '45', HISTORY_START)
  assert.equal(planning.costBook().unitCost({ sku: 'CAFE-1', listing_id: null, order_date: '2027-02-20', units: 1, line_amount: 80 })?.value, 45)
  assert.equal(planning.listManualEntries().filter((e) => e.entity_id === 'CAFE-1').length, 3)
})

test('Custo padrão completa o que falta, marcado como estimativa; o custo do produto vale mais', async () => {
  const { planning, data } = await seller({ min_margin_guardrail_percent: '10' })
  planning.saveRate('effective_tax_rate_percent', '0', HISTORY_START)
  planning.saveRate('default_unit_cost_percent', '50', HISTORY_START)
  planning.saveUnitCost('CAFE-1', '40', HISTORY_START)
  const i = impact(data())
  assert.equal(i.status, 'estimated')
  assert.equal(i.coverage.estimated_pct, '28.66')
  const be = Number(valueOf(i, 'break_even_acos')!.value)
  assert.ok(Math.abs(be - Number(valueOf(i, 'max_acos')!.value) - 10) < 0.011)
  planning.clearCost('default_unit_cost_percent', 'loja_oficial')
  assert.equal(impact(data()).status, 'partial')
})

test('Antes e depois do salvamento; custos gerais fecham o lucro da operação', async () => {
  const { planning, data } = await seller()
  const before = costHeadline(data(), {})
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  planning.saveRate('default_unit_cost_percent', '50', HISTORY_START)
  planning.saveRate('packaging_cost_per_unit', '1', HISTORY_START)
  planning.upsertGeneralCost({ name: 'Aluguel', kind: 'fixo', category: 'Outros', amount: '280', valid_from: '2027-02' })
  const after = costHeadline(data(), {})
  // Fevereiro tem custo lançado e janeiro não: o lucro da operação fica em aberto e diz o mês que falta.
  const wide = buildCostImpact(data(), { from: '2027-01-15', to: '2027-02-28' }) as unknown as Impact
  assert.equal(valueOf(wide, 'profit')?.value, null)
  assert.match(valueOf(wide, 'profit')!.needs.join(' '), /custos gerais de 01\/2027/)
  assert.match(wide.headline, /^Estimativa: /)
  assert.equal(before.profit, null)
  assert.equal(before.coverage_pct, '0.00')
  assert.equal(after.coverage_pct, '100.00')
  // 3140 − 314 tarifa − 195 frete − 314 imposto − 1570 produto − 49 embalagem = 698; menos 300 de Ads e 280 de aluguel.
  assert.deepEqual([after.contribution, after.after_ads, after.profit], ['698.00', '398.00', '118.00'])
})

test('Valor inválido é recusado antes de gravar', () => {
  assert.equal(readCostValue('12,50', 'Custo', 100), '12.50')
  for (const bad of ['', 'abc', '-1', '1.234,50', '1e3', null]) assert.throws(() => readCostValue(bad, 'Custo', 100))
  assert.throws(() => readCostValue('101', 'Imposto', 100), /no máximo 100/)
  assert.equal(summarize([], new CostBook()).status, 'unavailable')
})

test('Prévia mostra colunas lidas e avisa quando some uma que o arquivo anterior tinha', async () => {
  const { store } = await seller()
  type Preview = { columns: { read: string[]; personal: number; missing: string[] }; changes: { new_items: number } }
  const march: Sale[] = [{ id: '800', day: '2027-03-01', sku: 'CAFE-1', listing: 'MLB9000000001', price: 80, exchange: 7 }]
  const same = await store.previewReport(await salesFile(march), 'Vendas_BR.xlsx') as unknown as Preview
  assert.deepEqual(same.columns.missing, [])
  assert.equal(same.columns.personal, 1)
  assert.equal(same.changes.new_items, 1)
  const cut = await store.previewReport(await salesFile(march, SALES.filter((h) => h !== 'Tarifas de envio (BRL)')), 'Vendas_BR.xlsx') as unknown as Preview
  assert.deepEqual(cut.columns.missing, ['Tarifas de envio (BRL)'])
  await store.commitReport(await salesFile(march), 'Vendas_BR.xlsx')
  assert.equal(store.getStateSnapshot().salesLines.find((l) => l.order_number === '800')?.shipping_cost, 12) // frete 5 + troca 7
})
