import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import ExcelJS from 'exceljs'
import type { SalesLine } from './mlParsers'
import {
  detectBinaryFormat,
  inspectHistoricalFile,
  mapRawChannelToMl,
  parseHistoricalDate,
  parseMoneyToCents,
  processHistoricalFile,
  sanitizeCsvCell,
} from './yoyHistorical'
import { YoYStore } from './yoyStore'
import { buildCatalogContext, computeYoYComparison, simulateYoYGoal } from './yoyAnalytics'

async function buildXlsxBuffer(rows: unknown[][], sheetName = 'Base de Vendas'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sheetName)
  for (const r of rows) ws.addRow(r)
  const arr = await wb.xlsx.writeBuffer()
  return Buffer.from(arr)
}

function makeCurrentLine(overrides: Partial<SalesLine> = {}): SalesLine {
  return {
    batch_id: 'b-cur',
    order_number: 'ORD-C1',
    order_date: '2026-06-10',
    order_month: '2026-06',
    status_original: 'Entregue',
    status_norm: 'entregue',
    units: 2,
    line_amount: 300,
    sale_fee: 40,
    shipping_cost: 15,
    refund_amount: 0,
    bonus_amount: 0,
    ml_total: 245,
    ad_sale: false,
    sku: 'SKU-A',
    listing_id: 'MLB1',
    title: 'Produto A',
    variation: null,
    unit_price: 150,
    listing_type: 'Clássico',
    allocated_from_pack: false,
    ...overrides,
  }
}

describe('yoyHistorical parser', () => {
  it('detects xlsx by PK magic bytes even when filename ends with .csv', async () => {
    const buf = await buildXlsxBuffer([['Pedido', 'Data', 'Canal', 'Produto', 'Qtde', 'Total']])
    assert.equal(detectBinaryFormat(buf), 'xlsx')
    const inspected = await inspectHistoricalFile(buf, 'Base_de_Vendas_2025.csv')
    assert.equal(inspected.detectedFormat, 'xlsx')
    assert.equal(inspected.extensionMismatch, true)
    assert.equal(inspected.recommendedSheet, 'Base de Vendas')
  })

  it('normalizes ML channels strictly and excludes Shopee/Amazon/Magalu', () => {
    assert.equal(mapRawChannelToMl('MERCADO LIVRE'), 'ml_classic')
    assert.equal(mapRawChannelToMl('MELI FULL'), 'ml_full')
    assert.equal(mapRawChannelToMl('MERCADO LIVRE 02'), 'ml_02')
    assert.equal(mapRawChannelToMl('SHOPEE'), null)
    assert.equal(mapRawChannelToMl('AMAZON'), null)
    assert.equal(mapRawChannelToMl('MAGAZINE LUIZA'), null)
  })

  it('parses Excel serial dates, BR dates, ISO dates, and cent-exact money', () => {
    assert.equal(parseHistoricalDate(45658), '2025-01-01')
    assert.equal(parseHistoricalDate('15/05/2025'), '2025-05-15')
    assert.equal(parseHistoricalDate('2025-12-31'), '2025-12-31')
    assert.equal(parseMoneyToCents('R$ 1.234,56', ','), 123456)
    assert.equal(parseMoneyToCents(19.99), 1999)
    assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)")
  })

  it('streams xlsx, flags duplicate (Pedido,SKU,Canal) keys, and reconciles exact cents', async () => {
    const rows = [
      ['Pedido', 'Dados', 'Mês', 'Canal', 'EAN', 'Produto', 'Descrição', 'Marca', 'Qtde', 'Preço', 'Total'],
      ['P1', 45809, 'Jun', 'MERCADO LIVRE', '7890001', 'SKU-A', 'Item A', 'MarcaX', 2, 100, 200],
      // Duplicate (Pedido, SKU, Canal) preserved!
      ['P1', 45809, 'Jun', 'MERCADO LIVRE', '7890001', 'SKU-A', 'Item A', 'MarcaX', 1, 100, 100],
      ['P2', 45818, 'Jun', 'MELI FULL', '7890002', 'SKU-B', 'Item B', 'MarcaY', 4, 150, 600],
      ['P3', 45992, 'Dez', 'MERCADO LIVRE 02', '7890003', 'SKU-C', 'Item C', 'MarcaX', 1, 500, 500],
      ['P4', 45818, 'Jun', 'SHOPEE', '7890009', 'SKU-SHP', 'Ignorado', 'Outra', 10, 50, 500],
    ]
    const buf = await buildXlsxBuffer(rows)
    const catalog = buildCatalogContext([makeCurrentLine()], new Map([['SKU-A', 50]]))
    const { preview, commitData } = await processHistoricalFile(buf, 'Base_2025.csv', { sheetName: 'Base de Vendas' }, catalog, 'commit')

    assert.equal(preview.canCommit, true)
    assert.equal(preview.rowsValidMl, 4)
    assert.equal(preview.rowsIgnoredOtherChannel, 1)
    assert.equal(preview.duplicateOrderSkuChannelKeys, 1)
    assert.equal(preview.uniqueOrders, 3)
    assert.equal(preview.totalGrossRevenueCents, 140000) // R$ 1.400,00 exact
    assert.equal(preview.matchSummary.matchedBySku, 1)
    assert.equal(preview.matchSummary.withCogsCount, 1)
    assert.ok(commitData)
    assert.equal(commitData.batch.totalGrossRevenueCents, 140000)
  })
})

describe('yoyAnalytics engine & YoYStore', () => {
  it('computes comparison modes, reconciles waterfall, simulates seasonality, and manages checklist CRUD', async () => {
    const store = new YoYStore({ persistPath: null })
    const rows = [
      ['Pedido', 'Dados', 'Mês', 'Canal', 'EAN', 'Produto', 'Descrição', 'Marca', 'Qtde', 'Preço', 'Total'],
      ['P1', '2025-06-10', 'Jun', 'MERCADO LIVRE', '111', 'SKU-A', 'Item A', 'MarcaX', 2, 100, 200],
      ['P2', '2025-06-12', 'Jun', 'MELI FULL', '222', 'SKU-B', 'Item B', 'MarcaY', 2, 200, 400],
      ['P3', '2025-12-10', 'Dez', 'MELI FULL', '222', 'SKU-B', 'Item B', 'MarcaY', 6, 200, 1200],
    ]
    const buf = await buildXlsxBuffer(rows)
    const currentLines: SalesLine[] = [
      makeCurrentLine({ order_number: 'C1', order_date: '2026-06-10', sku: 'SKU-A', units: 3, line_amount: 360 }),
      makeCurrentLine({ order_number: 'C2', order_date: '2026-06-11', sku: 'SKU-NEW', units: 1, line_amount: 140 }),
    ]
    const costs = new Map<string, number>([['SKU-A', 40]])
    const catalog = buildCatalogContext(currentLines, costs)
    const { commitData } = await processHistoricalFile(buf, 'hist_2025.xlsx', {}, catalog, 'commit')
    assert.ok(commitData)
    store.commitBatch(commitData)

    // same_window comparison
    const cmp = computeYoYComparison({
      yoyStore: store,
      salesLines: currentLines,
      skuCostsMap: costs,
      mode: 'same_window',
      from: '2026-06-01',
      to: '2026-06-30',
    })
    assert.equal(cmp.hasHistoricalData, true)
    assert.equal(cmp.priorYear, 2025)
    assert.equal(cmp.kpis.find((k) => k.id === 'gross_revenue')?.priorValue, 600)
    assert.equal(cmp.kpis.find((k) => k.id === 'gross_revenue')?.currentValue, 500)
    assert.equal(cmp.kpis.find((k) => k.id === 'full_share')?.qualityStatus, 'unavailable')

    // Waterfall reconciles exact total difference
    const base = cmp.waterfall.find((w) => w.kind === 'base')?.value ?? 0
    const deltas = cmp.waterfall.filter((w) => w.kind === 'delta').reduce((acc, w) => acc + w.value, 0)
    const total = cmp.waterfall.find((w) => w.kind === 'total')?.value ?? 0
    assert.equal(Math.round((base + deltas) * 100), Math.round(total * 100))

    // Month run rate
    const runRate = computeYoYComparison({
      yoyStore: store,
      salesLines: currentLines,
      skuCostsMap: costs,
      mode: 'month_run_rate',
      to: '2026-06-15',
    })
    assert.ok((runRate.kpis.find((k) => k.id === 'gross_revenue')?.projectedValue ?? 0) > 500)

    // Seasonal simulator puts much higher target in December than June
    const sim = simulateYoYGoal(store, {
      priorYear: 2025,
      growthTargetPct: 20,
      targetFullSharePct: 50,
      plannedAdsPct: 8,
    })
    assert.equal(sim.priorAnnualRevenue, 1800)
    assert.equal(sim.targetAnnualRevenue, 2160)
    const jun = sim.monthlyPlan.find((m) => m.month === '06')!
    const dez = sim.monthlyPlan.find((m) => m.month === '12')!
    assert.ok(dez.targetRevenue > jun.targetRevenue)

    // Checklist CRUD
    const item = store.createChecklistItem({ title: 'Repor SKU-B no Full', category: 'share_full' })
    assert.equal(store.listChecklist().length, 1)
    store.updateChecklistItem(item.id, { done: true })
    assert.equal(store.listChecklist()[0].done, true)
    assert.equal(store.deleteChecklistItem(item.id), true)
    assert.equal(store.listChecklist().length, 0)
  })
})

describe('Comparativo Anual: recorte justo e diagnóstico das quedas', () => {
  const HEADER = 'Pedido;Dados;Mês;Canal;EAN;Produto;EAN;Descrição;Marca;Qtde; Preço ; Total '
  const csv = [
    HEADER,
    '1;10/03/2025;MARÇO;MELI FULL;7890000000017;INT-A;7,89E+12;"Lâmpada &amp; Suporte";MarcaX;10; R$ 100,00 ; R$ 1.000,00 ',
    '2;11/03/2025;MARÇO;MERCADO LIVRE;7890000000024;INT-B;7,89E+12;Panela;MarcaY;20; R$ 100,00 ; R$ 2.000,00 ',
    '3;12/03/2025;MARÇO;MERCADO LIVRE 02;7890000000031;INT-C;7,89E+12;Copo;MarcaY;5; R$ 100,00 ; R$ 500,00 ',
    '4;20/11/2025;NOVEMBRO;MELI FULL;7890000000017;INT-A;7,89E+12;"Lâmpada &amp; Suporte";MarcaX;90; R$ 100,00 ; R$ 9.000,00 ',
    '5;12/03/2025;MARÇO;SHOPEE;7890000000031;INT-C;7,89E+12;Copo;MarcaY;5; R$ 100,00 ; R$ 500,00 ',
  ].join('\r\n')
  const lines: SalesLine[] = [
    makeCurrentLine({ order_number: 'C1', order_date: '2026-03-10', sku: '7890000000017', units: 4, line_amount: 400, logistic_type: 'full' }),
    makeCurrentLine({ order_number: 'C2', order_date: '2026-03-31', sku: '7890000000024', units: 20, line_amount: 1500, logistic_type: 'non_full' }),
    makeCurrentLine({ order_number: 'C3', order_date: '2026-03-12', sku: '7899999999999', units: 1, line_amount: 100, logistic_type: 'non_full' }),
    makeCurrentLine({ order_number: 'C4', order_date: '2026-03-12', sku: '7890000000024', units: 3, line_amount: 300, logistic_type: 'non_full', status_norm: 'cancelada' }),
  ]

  async function setup() {
    const store = new YoYStore({ persistPath: null })
    const { preview, commitData } = await processHistoricalFile(
      Buffer.from(csv, 'latin1'), 'base.csv', {}, buildCatalogContext(lines, new Map()), 'commit',
    )
    assert.ok(commitData)
    store.commitBatch(commitData)
    store.setBaseIncludesCancelled(false)
    const compare = (extra: Partial<Parameters<typeof computeYoYComparison>[0]> = {}) =>
      computeYoYComparison({ yoyStore: store, salesLines: lines, skuCostsMap: new Map(), mode: 'quarterly_seasonal', ...extra })
    return { store, preview, commitData, compare }
  }
  const kpi = (r: ReturnType<typeof computeYoYComparison>, id: string) => r.kpis.find((k) => k.id === id)!

  it('lê o CSV Windows-1252 do ERP com acentos e entidades HTML', async () => {
    const { preview, commitData } = await setup()
    assert.equal(preview.mappingUsed.description, 7)
    assert.equal(preview.mappingUsed.unit_price, 10)
    assert.equal(commitData.facts.find((f) => f.sku === 'INT-A')?.description, 'Lâmpada & Suporte')
    assert.equal(preview.totalGrossRevenueCents, 1250000)
  })

  it('compara o ano só até a última venda importada', async () => {
    const r = (await setup()).compare()
    assert.deepEqual([r.priorWindow.from, r.priorWindow.to], ['2025-01-01', '2025-03-31'])
    assert.equal(kpi(r, 'gross_revenue').priorValue, 3500)
    assert.equal(kpi(r, 'gross_revenue').currentValue, 2000)
    // Novembro fica fora do indicador e continua visível como referência sazonal.
    assert.equal(r.series.find((p) => p.key === '11')?.priorRevenue, 9000)
    assert.equal(r.series.find((p) => p.key === '11')?.currentRevenue, null)
  })

  it('aplica o filtro de canal aos dois anos', async () => {
    const { compare } = await setup()
    const full = compare({ channel: 'ml_full' })
    assert.equal(kpi(full, 'gross_revenue').currentValue, 400)
    assert.equal(kpi(full, 'gross_revenue').priorValue, 1000)
    assert.equal(kpi(full, 'full_share').currentValue, 20)
    assert.equal(kpi(compare({ logisticType: 'full' }), 'gross_revenue').currentValue, 400)
    const conta02 = compare({ channel: 'ml_02' })
    assert.equal(kpi(conta02, 'gross_revenue').currentValue, null)
    assert.equal(conta02.diagnosis, null)
    // Tipo de anúncio não existe na base anterior: não pode reduzir só um dos lados.
    assert.equal(kpi(compare({ listingTier: 'premium' }), 'gross_revenue').currentValue, 2000)
  })

  it('ordena as quedas em R$ e em %, separa volume de preço e concilia com o total', async () => {
    const d = (await setup()).compare().diagnosis!
    assert.deepEqual(d.products.byValue.map((p) => [p.sku, p.deltaRevenue, p.deltaPct, p.driver]), [
      ['INT-A', -600, -60, 'volume'],
      ['INT-B', -500, -25, 'preco'],
      ['INT-C', -500, -100, 'sem_venda'],
    ])
    assert.deepEqual(d.products.byPct.map((p) => p.sku), ['INT-A', 'INT-B'])
    assert.deepEqual(d.products.stopped.map((p) => p.sku), ['INT-C'])
    assert.equal(Math.round((d.products.totalGain - d.products.totalLoss) * 100), -150000)
    assert.equal(d.brands[0].label, 'MarcaY')
    assert.equal(d.unlinkedCurrentRevenue, 100)
  })

  it('mostra a faixa de resultado e pede o que falta', async () => {
    const d = (await setup()).compare().diagnosis!
    assert.equal(d.baseIncludesCancelled, false)
    assert.deepEqual(d.scenarios.map((s) => [s.id, s.priorRevenue, s.currentRevenue]), [
      ['padrao', 3500, 2000],
      ['sem_conta_02', 3000, 2000],
    ])
    assert.deepEqual(d.pending.map((p) => p.id), ['de_para', 'conta_02', 'ads', 'visitas', 'custos'])
  })

  it('inclui cancelados no ano atual quando a base anterior também os inclui', async () => {
    const { store, compare } = await setup()
    assert.equal(new YoYStore({ persistPath: null }).getBaseIncludesCancelled(), true)
    store.setBaseIncludesCancelled(true)
    const r = compare()
    assert.equal(kpi(r, 'gross_revenue').currentValue, 2300)
    assert.equal(kpi(r, 'orders_units').currentValue, 4)
    const b = r.diagnosis!.products.byValue.find((p) => p.sku === 'INT-B')!
    assert.deepEqual([b.currentUnits, b.currentRevenue], [23, 1800])
    assert.equal(r.channels.find((c) => c.channel === 'ml_classic')?.currentRevenue, 1900)
    assert.match(r.diagnosis!.statements[1].title, /R\$ 300 de 2026 .*13%/)
  })

  it('compara o ano anterior inteiro com o atual em curso, sem esconder o mesmo período', async () => {
    const { compare } = await setup()
    const r = compare({ priorFullYear: true })
    assert.deepEqual([r.priorWindow.from, r.priorWindow.to, r.currentWindow.to], ['2025-01-01', '2025-12-31', '2026-03-31'])
    assert.equal(kpi(r, 'gross_revenue').priorValue, 12500)
    assert.equal(kpi(r, 'orders_units').priorValue, 4)
    assert.equal(r.series.find((p) => p.key === '03')?.priorOrders, 3)
    const d = r.diagnosis!
    assert.deepEqual(d.scenarios.slice(0, 2).map((s) => [s.id, s.priorRevenue, s.currentRevenue]), [
      ['padrao', 12500, 2000],
      ['mesmo_periodo', 3500, 2000],
    ])
    assert.deepEqual(d.months.map((m) => [m.key, m.incomplete]), [['03', true], ['11', true]])
    assert.equal(d.statements.some((s) => s.context === 'mes'), false)
    // Só vale para o recorte anual.
    assert.equal(compare({ priorFullYear: true, mode: 'same_window', from: '2026-03-01', to: '2026-03-31' }).priorWindow.to, '2025-03-31')
  })
})
