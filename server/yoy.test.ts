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
