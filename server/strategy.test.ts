import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-checklist-'))
process.env.ADS_CHECKLIST_FILE = path.join(dir, 'ck.json')
const { buildAdsReadiness, buildSaleProblems, minimumRoas, problemCause, saveChecklist } = await import('./strategy')
const { MlStore } = await import('./mlStore')
const { parseMlReport } = await import('./mlParsers')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

async function book(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('Relatório').addRows(rows)
  return Buffer.from(await wb.xlsx.writeBuffer())
}
const PROBLEM_HEAD = ['Data da venda', '# da venda', 'Título do anúncio', 'Variável', 'Tipo de problema', 'Detalhe do problema', 'Número da reclamação', 'Data da reclamação', 'Reputação', 'Exclusão']
const problems = () => book([
  ['Detalhes de vendas com problemas'], [], PROBLEM_HEAD,
  ['Terça-feira 10 nov 2026 - 18:06 hs', '9001', 'Produto X', 'Reclamação', 'Produto', 'Era diferente do que foi pedido', '1', 'Quarta-feira 11 nov 2026 - 10:00 hs', 'Afetada', 'N/A'],
  ['Terça-feira 10 nov 2026 - 18:06 hs', '9001', 'Produto X', 'Reclamação', 'Produto', 'O produto estava danificado', '2', 'Quinta-feira 12 nov 2026 - 10:00 hs', 'Não afetada', 'N/A'],
  ['Quarta-feira 11 nov 2026 - 09:00 hs', '7777', 'Produto X', 'Cancelamento', 'N/A', 'N/A', 'N/A', 'N/A', 'Não afetada', 'N/A'],
])
const SALES_HEAD = ['N.º de venda', 'Data da venda', 'Estado', 'Descrição do status', 'Unidades', 'Receita por produtos (BRL)', 'Tarifa de venda e impostos (BRL)', 'Tarifas de envio (BRL)', 'Cancelamentos e reembolsos (BRL)', 'Total (BRL)', 'SKU', '# de anúncio', 'Título do anúncio', 'Venda por publicidade']
const sale = (id: string, day: string, status = 'Entregue') => [id, day, status, status, 1, 'R$ 100,00', '-R$ 10,00', '-R$ 5,00', null, 'R$ 85,00', 'S', 'MLB101', 'Produto X', 'Não']
const sales = () => book([['Vendas BR'], ['Resumo'], SALES_HEAD, sale('9001', '10/11/2026'), sale('9002', '10/11/2026'), sale('9003', '11/11/2026', 'Cancelada'), sale('9004', '12/11/2026')])

const LISTING_HEAD = ['ID do anúncio', 'Anúncio', 'Status atual', 'Variação', 'SKU', 'Qualidade do anúncio', 'Experiência de compra', 'Visitas únicas', 'Quantidade de vendas', 'Compradores únicos', 'Unidades vendidas', 'Vendas brutas (BRL)', '% de participação', 'Conversão de visitas em vendas', 'Conversão de visitas em compradores', 'Total de opiniões', 'Opiniões ruins', 'Opiniões boas']
const listing = (id: string, visits: number, sold: number, extra: { variation?: string; status?: string; total?: number; bad?: number; price?: number } = {}) =>
  [id, `Anúncio ${id}`, extra.status ?? 'Ativa', extra.variation ?? null, null, 'Profissional', 'Boa', visits, sold, sold, sold, sold * (extra.price ?? 10), 0, 0, 0, extra.total ?? 0, extra.bad ?? 0, 0]
const listings = (rows?: unknown[][]) => book([
  ['Métricas de desempenho dos seus anúncios'], [],
  ['Este relatório mostra as métricas de desempenho dos seus anúncios de 1 de novembro de 2026 até 30 de novembro de 2026.'], [],
  ['Informações do anúncio'], LISTING_HEAD,
  ...(rows ?? [listing('1000001', 200, 10, { variation: 'Azul' }), listing('1000001', 200, 10, { variation: 'Rosa' }),
  listing('1000002', 500, 5), listing('1000003', 30, 1), listing('1000004', 40, 6), listing('1000005', 300, 50, { status: 'Inativa' })]),
])

test('Problemas: venda com duas reclamações conta uma vez, e valor sem número em comum fica parcial', async () => {
  const store = new MlStore({ stateFile: null })
  await store.commitReport(await sales(), 'vendas.xlsx')
  assert.equal(buildSaleProblems(store.getStateSnapshot()).status, 'unavailable')
  const parsed = await parseMlReport(await problems(), 'problemas.xlsx')
  assert.equal(parsed.detected, 'ml_sale_problems')
  await store.commitReport(await problems(), 'problemas.xlsx')
  const r = buildSaleProblems(store.getStateSnapshot()) as any
  assert.deepEqual([r.totals.records, r.totals.orders, r.totals.reputation_orders], [3, 2, 1])
  assert.deepEqual([r.value.status, r.value.amount, r.value.coverage_pct], ['partial', '100.00', '50.00'])
  // Vale a reclamação mais recente da venda.
  assert.deepEqual(r.causes.map((c: any) => c.id).sort(), ['danificado', 'sem_motivo'])
  assert.equal(r.products[0].min_rate_pct, null, 'menos de 20 pedidos não tem taxa')
  assert.equal(buildSaleProblems(store.getStateSnapshot(), '2026-01-01', '2026-01-31').status, 'empty')
})

test('Motivo: o detalhe manda sobre o tipo e o desconhecido não é inventado', () => {
  assert.equal(problemCause({ problem_type: 'Entrega', problem_detail: 'O produto não funcionou' }).id, 'defeito')
  assert.equal(problemCause({ problem_type: null, problem_detail: 'Outro motivo' }).id, 'sem_motivo')
})

test('Prontos para Ads: variações somam venda sem repetir visita, e só ativos entram', async () => {
  const store = new MlStore({ stateFile: null })
  assert.equal(buildAdsReadiness(store.getStateSnapshot()).status, 'unavailable')
  await store.commitReport(await listings(), 'publicacoes.xlsx')
  const read = (opts = {}) => buildAdsReadiness(store.getStateSnapshot(), opts) as any
  const r = read()
  assert.equal(r.total, 4)
  const by = Object.fromEntries(r.items.map((i: any) => [i.listing_id.replace(/\D/g, ''), i]))
  assert.deepEqual([by['1000001'].visits, by['1000001'].sales, by['1000001'].spend], ['200', '20', null])
  assert.deepEqual(['1000001', '1000002', '1000003', '1000004'].map((id) => by[id].group), ['candidato', 'arrumar', 'pouco_historico', 'sem_base'])
  assert.equal(r.ads_total, null)
  saveChecklist(by['1000001'].listing_id, { check: 'preco', answer: 'nao' })
  assert.equal(read({ group: 'arrumar' }).filtered_total, 2)
  assert.throws(() => saveChecklist(by['1000001'].listing_id, { check: 'conversao', answer: 'sim' }), /item/)
  assert.ok(fs.existsSync(process.env.ADS_CHECKLIST_FILE!))
})

test('Prontos para Ads: produto caro é comparado com a faixa de preço dele, que só baixa a régua', async () => {
  const store = new MlStore({ stateFile: null })
  const dear = [1, 2, 3, 4, 5].map((n) => listing(`200000${n}`, 1000, n === 5 ? 5 : 15, { price: 600 }))
  const cheap = [1, 2, 3, 4, 5].map((n) => listing(`300000${n}`, 1000, n === 5 ? 60 : 100, { price: 10 }))
  await store.commitReport(await listings([...dear, ...cheap]), 'publicacoes.xlsx')
  const by = Object.fromEntries((buildAdsReadiness(store.getStateSnapshot()) as any).items.map((i: any) => [i.listing_id.replace(/\D/g, ''), i]))
  // Conta: 5,25%. Faixa cara: 1,30% (vale). Faixa barata: 9,20%, acima da conta (não vale).
  assert.deepEqual(['2000001', '2000005', '3000005'].map((id) => by[id].group), ['candidato', 'arrumar', 'candidato'])
  assert.match(by['2000001'].checks[0].evidence, /1,30% na faixa acima de R\$ 500/)
})

test('ROAS mínimo: confere com a planilha de referência, e vazio não vira zero', () => {
  const base = { sale_price: '89,90', product_cost: '32', commission_percent: '14', freight_cost: '18', tax_percent: '6', other_costs: '2', desired_profit_percent: '10' }
  const r = minimumRoas({ ...base, actual_roas: String(100 / 15) }) as any
  assert.deepEqual([r.results.contribution_before_ads, r.results.margin_before_ads_percent, r.results.minimum_roas], ['19.92', '22.16', '4.51'])
  assert.deepEqual([r.target.acos_percent, r.target.roas, r.target.situation], ['12.16', '8.23', 'profit'])
  assert.equal((minimumRoas({ ...base, actual_roas: '5' }) as any).target.situation, 'limit')
  assert.equal((minimumRoas({ ...base, actual_roas: '4' }) as any).target.situation, 'loss')
  assert.equal((minimumRoas({ ...base, desired_profit_percent: '30' }) as any).target.status, 'target_above_margin')
  assert.equal((minimumRoas({ ...base, desired_profit_percent: '30' }) as any).target.start_roas, null)
  const missing = minimumRoas({ ...base, freight_cost: null }) as any
  assert.deepEqual([missing.results.minimum_roas, missing.missing_labels], [null, ['frete']])
  assert.equal((minimumRoas({ ...base, product_cost: '90' }) as any).minimum_roas_status, 'no_space')
  assert.throws(() => minimumRoas({ ...base, tax_percent: '120' }), /imposto/)
})
