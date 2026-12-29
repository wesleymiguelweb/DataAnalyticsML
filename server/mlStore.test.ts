import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { MlStore } from './mlStore'
import { BudgetStore, buildCockpit, buildBusinessIntelligence, buildIndicatorReview, runAnalysisTemplate } from './mlAnalytics'
import { buildBrandBudget } from './brandBudget'
import { buildBrandPlan } from './brandPlan'
import { buildProjection } from './projection'
import {
  financialOverviewSchema,
  adminOverviewSchema,
  conversionFunnelSchema,
  cockpitSchema,
  businessIntelligenceSchema,
  indicatorReviewSchema,
  periodDreSchema,
  routineSchema,
} from '../frontend/contracts/analytics.schema'
import { skuPortfolioSchema, skuDetailSchema } from '../src/features/skus/schema'
import { companyDreSchema } from '../src/features/company/schema'
import { orderDreSchema, accountHealthSchema } from '../src/features/dre/schema'
import { PlanningStore } from './planningStore'

const SAMPLE_DIR = path.resolve(process.cwd(), 'legacy/sample_data')

async function makeVendasBrBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Vendas BR')
  ws.addRows([
    ['Vendas BR — exportado em 18/12/2026'],
    ['Resumo'],
    ['N.º de venda', 'Data da venda', 'Estado', 'Descrição do status', 'Unidades', 'Receita por produtos (BRL)', 'Tarifa de venda e impostos (BRL)', 'Tarifas de envio (BRL)', 'Cancelamentos e reembolsos (BRL)', 'Total (BRL)', 'SKU', '# de anúncio', 'Título do anúncio', 'Venda por publicidade'],
    ['2001001', '10/11/2026', 'Entregue', 'Entregue', 2, 'R$ 1.000,00', '-R$ 150,00', '-R$ 50,00', null, 'R$ 800,00', 'SKU-A', 'MLB101', 'Kit Café Especial', 'Sim'],
    ['2001002', '12/11/2026', 'Entregue', 'Entregue', 1, 'R$ 500,00', '-R$ 75,00', '-R$ 25,00', null, 'R$ 400,00', 'SKU-B', 'MLB102', 'Moedor Manual', 'Não'],
    ['2001003', '15/11/2026', 'Cancelada', 'Cancelada pelo comprador', 1, 'R$ 300,00', null, null, '-R$ 300,00', 'R$ 0,00', 'SKU-A', 'MLB101', 'Kit Café Especial', 'Não'],
    ['2001004', '18/11/2026', 'Devolvida', 'Devolução concluída', 1, 'R$ 200,00', null, null, '-R$ 200,00', '-R$ 200,00', 'SKU-C', 'MLB103', 'Garrafa Térmica', 'Sim'],
  ])
  const out = await wb.xlsx.writeBuffer()
  return Buffer.from(out)
}

async function makeBizEvolutionBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Negócio')
  ws.addRows([
    ['Métricas de negócio de 1 de setembro de 2026 até 31 de outubro de 2026.'],
    ['Mês', 'Visitas', 'Compradores únicos', 'Novos compradores', 'Compradores existentes', 'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão', 'Valor médio por venda', 'Quantidade de vendas canceladas', 'Valor de vendas canceladas', 'Quantidade de vendas devolvidas', 'Valor de vendas devolvidas'],
    ['Setembro', 8000, 38, 30, 8, 40, 60, '$ 8.000,00', '0,50%', '$ 200,00', 1, '$ 200,00', 1, '$ 150,00'],
    ['Outubro', 12000, 48, 40, 8, 50, 80, '$ 10.000,00', '0,42%', '$ 200,00', 3, '$ 600,00', 2, '$ 400,00'],
  ])
  const out = await wb.xlsx.writeBuffer()
  return Buffer.from(out)
}

test('MlStore computes accurate ML breakdown, Story R$100 flow, and Zod-valid /painel payloads', async () => {
  const fs = await import('node:fs/promises')
  const store = new MlStore()
  const planning = new PlanningStore()

  // Commit Ads + Campaign + Business Evolution + synthetic Vendas BR
  const adsBuf = await fs.readFile(path.join(SAMPLE_DIR, 'ads_por_anuncio.xlsx'))
  const campBuf = await fs.readFile(path.join(SAMPLE_DIR, 'campanhas_por_espaco.xlsx'))
  const r1 = await store.commitReport(adsBuf, 'ads_por_anuncio.xlsx')
  assert.equal(r1.ok, true, r1.ok ? '' : r1.detail)
  const r2 = await store.commitReport(campBuf, 'campanhas_por_espaco.xlsx')
  assert.equal(r2.ok, true, r2.ok ? '' : r2.detail)
  const r3 = await store.commitReport(await makeVendasBrBuffer(), 'vendas_test.xlsx')
  assert.equal(r3.ok, true, r3.ok ? '' : r3.detail)
  const r4 = await store.commitReport(await makeBizEvolutionBuffer(), 'evolucao_test.xlsx')
  assert.equal(r4.ok, true, r4.ok ? '' : r4.detail)

  // 1. Summary & breakdown reconciliation: 1000 + 500 + 300 + 200 = 2000 Gross ML
  // Cancelled = 300 (15%), Returned = 200 (10%), Net valid = 1500 (75%)
  const summary = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.ok(summary)
  assert.equal(summary.status, 'ok')
  assert.equal(summary.ml_breakdown.gross_ml, '2000.00')
  assert.equal(summary.ml_breakdown.cancelled_orders, 1)
  assert.equal(summary.ml_breakdown.cancelled_amount, '300.00')
  assert.equal(summary.ml_breakdown.cancelled_pct, '15.00')
  assert.equal(summary.ml_breakdown.returned_orders, 1)
  assert.equal(summary.ml_breakdown.returned_amount, '200.00')
  assert.equal(summary.ml_breakdown.returned_pct, '10.00')
  assert.equal(summary.ml_breakdown.net_valid, '1500.00')
  assert.equal(summary.ml_breakdown.net_pct, '75.00')

  // Monthly breakdown covers Nov (ml_sales) + Oct & Sep (ml_business_evolution)
  assert.equal(summary.monthly_breakdown.length, 3)
  const oct = summary.monthly_breakdown.find((m: any) => m.month === '2026-10')
  assert.equal(oct.source, 'ml_business_evolution')
  assert.equal(oct.gross_ml, '10000.00')
  assert.equal(oct.cancelled_amount, '600.00')
  assert.equal(oct.returned_amount, '400.00')
  assert.equal(oct.net_valid, '9000.00')
  assert.equal(oct.net_pct, '90.00')

  // 2. Story & R$ 100 flow waterfall
  const story = store.getStory('2026-11', undefined, undefined, planning) as Record<string, any>
  assert.ok(story)
  assert.equal(story.ml_breakdown.gross_ml, '2000.00')
  const flowSteps = story.chapters.flow.steps
  assert.equal(flowSteps[0].id, 'faturamento')
  assert.equal(flowSteps[0].value, '100.00')
  const cancelStep = flowSteps.find((s: any) => s.id === 'cancelamentos')
  assert.equal(cancelStep.value, '-25.00')
  const repasseStep = flowSteps.find((s: any) => s.id === 'repasse')
  // repasse ML = 1200 / 2000 = 60.00%
  assert.equal(repasseStep.value, '60.00')

  // 3. Management dashboard
  const dash = store.getManagementDashboard({ month: '2026-11' }, planning) as Record<string, any>
  assert.equal(dash.status, 'ok')
  assert.equal(dash.ml_breakdown.gross_ml, '2000.00')
  assert.ok(Array.isArray(dash.sales_by_status) && dash.sales_by_status.length >= 3)

  // 4. Zod schema validation for /painel, cockpit, BI, indicator-review, DRE, SKUs & Routine
  const fin = financialOverviewSchema.parse(store.getFinancialOverview({ planningStore: planning }))
  assert.equal(fin.simple?.gross_revenue, '2000.00')
  const netCard = fin.cards.find((c) => c.id === 'net_revenue')
  assert.equal(netCard?.value, '1500.00')

  const adm = adminOverviewSchema.parse(store.getAdminOverview({ planningStore: planning }))
  assert.equal(adm.bottom_line.gross_revenue, '2000.00')
  assert.equal(adm.bottom_line.net_revenue, '1500.00')

  const funnel = conversionFunnelSchema.parse(store.getConversionFunnel({ date_from: '2026-11-01', date_to: '2026-11-30' }))
  assert.equal(funnel.published.recognized_orders, 2)
  assert.equal(funnel.published.cancelled_orders, 1)
  assert.equal(funnel.published.returned_orders, 1)

  const snap = store.getStateSnapshot()
  cockpitSchema.parse(buildCockpit(snap, { granularity: 'month' }))
  businessIntelligenceSchema.parse(buildBusinessIntelligence(snap))
  indicatorReviewSchema.parse(buildIndicatorReview(snap, 4))

  // Connect general cost + SKU cost and validate DRE, SKUs, Routine & Health schemas strictly
  const companyProfile = { effective_tax_rate_percent: 6, packaging_cost: 3, min_margin_guardrail_percent: 12 }
  planning.upsertGeneralCost({ name: 'ERP & Sistema', kind: 'fixo', category: 'Tecnologia', amount: 300, valid_from: '2026-11' })
  planning.createManualEntry({ entity_type: 'sku', entity_id: 'SKU-A', field_code: 'sku_unit_cost', value: 120, valid_from: '2026-11-01' }, true)

  const periodDre = periodDreSchema.parse(
    store.getPeriodDre({ periodFrom: '2026-11-01', periodTo: '2026-11-30', companyProfile, planningStore: planning }),
  )
  assert.equal(periodDre.series.length >= 1, true)

  const companyDre = companyDreSchema.parse(
    store.getCompanyDre({ periodFrom: '2026-11-01', periodTo: '2026-11-30', companyProfile, planningStore: planning }),
  )
  assert.ok(companyDre.lines.length >= 1)

  const routine = routineSchema.parse(store.getRoutine({ cadence: 'week', align: null, anchor: null, plan: [] }))
  assert.ok(routine.readings.length >= 4)

  const portfolio = skuPortfolioSchema.parse(
    store.getSkuPortfolio({ periodFrom: '2026-11-01', periodTo: '2026-11-30' }, { companyProfile, planningStore: planning }),
  )
  assert.ok(portfolio.items.length >= 1)
  const unlinkedMlb = portfolio.items.find((i) => i.match_status === 'unlinked_mlb')
  assert.ok(unlinkedMlb)
  assert.equal(unlinkedMlb.match_label, 'Sem vínculo interno')
  const skuBQuery = skuPortfolioSchema.parse(
    store.getSkuPortfolio({ search: 'SKU-B', periodFrom: '2026-11-01', periodTo: '2026-11-30' }, { companyProfile, planningStore: planning }),
  )
  const skuB = skuBQuery.items.find((i) => i.sku === 'SKU-B')
  assert.ok(skuB)
  // SKU-B has no CMV registered — must stay null, never fake 0
  assert.equal(skuB.total_cogs, null)

  skuDetailSchema.parse(store.getSkuDetail('SKU-A', { companyProfile, planningStore: planning }))
  orderDreSchema.parse(
    store.getOrderDre({ periodFrom: '2026-11-01', periodTo: '2026-11-30', companyProfile, planningStore: planning }),
  )
  accountHealthSchema.parse(
    store.getAccountHealth({ periodFrom: '2026-11-01', periodTo: '2026-11-30', planningStore: planning }),
  )
})

test('Omitted cancels/returns in evolucao_negocio + manual adjustment for Nov 2026 + Top Vendas & Promoções', async () => {
  const fs = await import('node:fs/promises')
  const store = new MlStore()
  const planning = new PlanningStore()

  const evoBuf = await fs.readFile(path.join(SAMPLE_DIR, 'evolucao_negocio.xlsx'))
  const topBuf = await fs.readFile(path.join(SAMPLE_DIR, 'topVendas-30-11-2026-17-22.xlsx'))
  const promoBuf = await fs.readFile(path.join(SAMPLE_DIR, 'modelo_promocoes_rentabilidade.xlsx'))

  assert.equal((await store.commitReport(evoBuf, 'evolucao_negocio.xlsx')).ok, true)
  assert.equal((await store.commitReport(topBuf, 'topVendas-30-11-2026-17-22.xlsx')).ok, true)
  assert.equal((await store.commitReport(promoBuf, 'modelo_promocoes_rentabilidade.xlsx')).ok, true)

  // Before adjustment: Nov 2026 has omitted cancels/returns -> null net_valid (not fake 100%)
  const beforeSummary = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.equal(beforeSummary.ml_breakdown.omitted_cancels_returns, true)
  assert.equal(beforeSummary.ml_breakdown.cancelled_amount, null)
  assert.equal(beforeSummary.ml_breakdown.returned_amount, null)
  assert.equal(beforeSummary.ml_breakdown.net_valid, null)
  assert.equal(beforeSummary.ml_breakdown.gross_ml, '244576.00')

  // Apply official ML Nov 2026 summary adjustment
  planning.upsertMonthlyAdjustment({
    month: '2026-11',
    gross_ml: 250248,
    cancelled_orders: 75,
    cancelled_amount: 21596,
    returned_orders: 58,
    returned_amount: 6433,
    note: 'Painel oficial ML nov/2026',
  })

  const afterSummary = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.equal(afterSummary.ml_breakdown.adjusted, true)
  assert.equal(afterSummary.ml_breakdown.omitted_cancels_returns, false)
  assert.equal(afterSummary.ml_breakdown.gross_ml, '250248.00')
  assert.equal(afterSummary.ml_breakdown.cancelled_orders, 75)
  assert.equal(afterSummary.ml_breakdown.cancelled_amount, '21596.00')
  assert.equal(afterSummary.ml_breakdown.returned_orders, 58)
  assert.equal(afterSummary.ml_breakdown.returned_amount, '6433.00')
  assert.equal(afterSummary.ml_breakdown.net_valid, '222219.00')

  // Data range exposes all-reports fallback when Vendas BR is absent
  const range = store.getDataRange()
  assert.equal(range.vendas, null)
  assert.ok(range.all !== null)

  // Promotions queue combines promo recommendations + top sales stock + missing CMV badge
  const recs = store.getPromoRecommendations({ planningStore: planning }) as {
    available: boolean
    total: number
    items: Array<{ cogs: string | null }>
  }
  assert.equal(recs.available, true)
  assert.ok(recs.total > 0)
  assert.ok(recs.items.every((item) => item.cogs === null))

  // Batch SKU cost CSV preview + commit
  const csvCosts = Buffer.from('SKU;Custo unitario\nSKU-TEST-1;R$ 45,50\nSKU-TEST-2;80.00\n', 'utf-8')
  const preview = await planning.processSkuCostUpload(csvCosts, 'custos.csv', '2026-11-01', 'preview', new Set(['SKU-TEST-1']))
  assert.equal(preview.new, 2)
  assert.equal(preview.matched_sold, 1)
  const committed = await planning.processSkuCostUpload(csvCosts, 'custos.csv', '2026-11-01', 'commit', new Set(['SKU-TEST-1']))
  assert.equal(committed.written, 2)
  assert.equal(planning.getSkuUnitCost('SKU-TEST-1', '2026-11-15'), 45.5)

  // General costs month scoping: deactivating in 2026-12 preserves 2026-11
  planning.upsertGeneralCost({ name: 'Aluguel', kind: 'fixo', category: 'Estrutura', amount: 1500, valid_from: '2026-11' })
  const novCost = planning.getGeneralCostsOverview('2026-11')
  assert.equal(novCost.total, '1500.00')
  const costId = novCost.rows[0].cost_id
  planning.upsertGeneralCost({ cost_id: costId, valid_from: '2026-12', active: false })
  assert.equal(planning.getGeneralCostMonthTotal('2026-11'), 1500)
  assert.equal(planning.getGeneralCostMonthTotal('2026-12'), null)
})

test('Per-month zeroed cancels/returns stay omitted on gross-only adjustment and honor explicit zero confirmation', async () => {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Negócio')
  ws.addRow(['Métricas de negócio de 1 de outubro de 2026 até 30 de novembro de 2026.'])
  ws.addRow([
    'Mês', 'Visitas', 'Compradores únicos', 'Novos compradores', 'Compradores existentes',
    'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão',
    'Valor médio por venda', 'Quantidade de vendas canceladas', 'Valor de vendas canceladas',
    'Quantidade de vendas devolvidas', 'Valor de vendas devolvidas',
  ])
  ws.addRow(['Outubro', 10000, 300, 270, 30, 320, 400, '$ 32.000,00', 0.032, '$ 100,00', 12, '$ 1.200,00', 5, '$ 500,00'])
  ws.addRow(['Novembro', 12000, 360, 320, 40, 390, 480, '$ 39.000,00', 0.0325, '$ 100,00', 0, '$ 0,00', 0, '$ 0,00'])
  const buf = Buffer.from(await wb.xlsx.writeBuffer())

  const store = new MlStore()
  const planning = new PlanningStore()
  assert.equal((await store.commitReport(buf, 'evolucao-mista.xlsx')).ok, true)

  const octSummary = store.getManagementSummary('2026-10-01', '2026-10-31', planning) as Record<string, any>
  assert.equal(octSummary.ml_breakdown.omitted_cancels_returns, false)
  assert.equal(octSummary.ml_breakdown.cancelled_amount, '1200.00')
  assert.equal(octSummary.ml_breakdown.returned_amount, '500.00')
  assert.equal(octSummary.ml_breakdown.net_valid, '30300.00')

  const novBefore = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.equal(novBefore.ml_breakdown.omitted_cancels_returns, true)
  assert.equal(novBefore.ml_breakdown.cancelled_amount, null)
  assert.equal(novBefore.ml_breakdown.returned_amount, null)
  assert.equal(novBefore.ml_breakdown.net_valid, null)

  // Account health reflects omitted cancels/returns instead of fake 0%
  const healthBefore = store.getAccountHealth({ periodFrom: '2026-11-01', periodTo: '2026-11-30', planningStore: planning }) as Record<string, any>
  assert.equal(healthBefore.cancelled_orders, null)
  assert.equal(healthBefore.returned_orders, null)
  assert.ok(healthBefore.unavailable_components.includes('cancellations'))

  // Gross-only adjustment must keep cancels/returns omitted
  planning.upsertMonthlyAdjustment({ month: '2026-11', gross_ml: 40000, note: 'Só bruto' })
  const novGrossOnly = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.equal(novGrossOnly.ml_breakdown.adjusted, true)
  assert.equal(novGrossOnly.ml_breakdown.omitted_cancels_returns, true)
  assert.equal(novGrossOnly.ml_breakdown.gross_ml, '40000.00')
  assert.equal(novGrossOnly.ml_breakdown.net_valid, null)

  // Explicit zero confirmation clears omitted flag and sets net_valid === gross_ml
  planning.upsertMonthlyAdjustment({
    month: '2026-11',
    gross_ml: 40000,
    cancelled_orders: 0,
    cancelled_amount: 0,
    returned_orders: 0,
    returned_amount: 0,
    note: 'Confirmado zero no painel',
  })
  const novZeroConfirmed = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.equal(novZeroConfirmed.ml_breakdown.omitted_cancels_returns, false)
  assert.equal(novZeroConfirmed.ml_breakdown.cancelled_amount, '0.00')
  assert.equal(novZeroConfirmed.ml_breakdown.returned_amount, '0.00')
  assert.equal(novZeroConfirmed.ml_breakdown.net_valid, '40000.00')

  // Removing adjustment restores omitted state
  assert.equal(planning.removeMonthlyAdjustment('2026-11'), true)
  const novReverted = store.getManagementSummary('2026-11-01', '2026-11-30', planning) as Record<string, any>
  assert.equal(novReverted.ml_breakdown.adjusted, false)
  assert.equal(novReverted.ml_breakdown.omitted_cancels_returns, true)
  assert.equal(novReverted.ml_breakdown.net_valid, null)
})

test('SKU portfolio crosses Vendas, Top Vendas, Publicações, Ads, and Promoções and powers Growth lifecycle', async () => {
  const ExcelJS = (await import('exceljs')).default
  const store = new MlStore()
  const planning = new PlanningStore()

  // 1) Vendas BR
  const wbSales = new ExcelJS.Workbook()
  const wsSales = wbSales.addWorksheet('Vendas BR')
  wsSales.addRow(['Resumo'])
  wsSales.addRow(['Meta'])
  wsSales.addRow(['Meta'])
  wsSales.addRow(['Meta'])
  wsSales.addRow(['Meta'])
  wsSales.addRow([
    'N.º de venda', 'Data da venda', 'Estado', 'Unidades', 'Receita por produtos (BRL)',
    'Tarifa de venda e impostos (BRL)', 'Custos de envio (BRL)', 'SKU', '# de anúncio', 'Título do anúncio',
  ])
  wsSales.addRow(['1001', '10 de novembro de 2026 10:00 hs.', 'Entregue', 10, 1000, -150, -100, 'SKU-A', 'MLB1001001', 'Fone Bluetooth Pro'])
  wsSales.addRow(['1002', '12 de novembro de 2026 10:00 hs.', 'Entregue', 10, 1000, -150, -100, 'SKU-A', 'MLB1001001', 'Fone Bluetooth Pro'])
  wsSales.addRow(['1003', '15 de novembro de 2026 10:00 hs.', 'Entregue', 5, 500, -75, -50, 'SKU-B', 'MLB2002002', 'Cabo USB-C 2m'])
  assert.equal((await store.commitReport(Buffer.from(await wbSales.xlsx.writeBuffer()), 'vendas-test.xlsx')).ok, true)

  // 2) Top Vendas (stock & description)
  const wbTop = new ExcelJS.Workbook()
  const wsTop = wbTop.addWorksheet('Top vendas')
  wsTop.addRow(['Seller', 'Código', 'Descrição', 'Estoque', 'Qtde', 'Total'])
  wsTop.addRow(['LOJA', 'SKU-A', 'Fone Bluetooth Pro', 5, 20, 2000])
  wsTop.addRow(['LOJA', 'SKU-B', 'Cabo USB-C 2m', 200, 5, 500])
  assert.equal((await store.commitReport(Buffer.from(await wbTop.xlsx.writeBuffer()), 'topVendas-30-11-2026.xlsx')).ok, true)

  // 3) Desempenho das Publicações (visits & conversion)
  const wbPerf = new ExcelJS.Workbook()
  const wsPerf = wbPerf.addWorksheet('Publicações')
  wsPerf.addRow(['Publicações de 1 de novembro de 2026 a 30 de novembro de 2026'])
  wsPerf.addRow([
    'ID do anúncio', 'Título', 'Status', 'SKU', 'Visitas únicas',
    'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão (%)',
  ])
  wsPerf.addRow(['MLB1001001', 'Fone Bluetooth Pro', 'Ativo', 'SKU-A', 1000, 20, 20, 2000, 2.0])
  wsPerf.addRow(['MLB2002002', 'Cabo USB-C 2m', 'Ativo', 'SKU-B', 1000, 5, 5, 500, 0.5])
  assert.equal((await store.commitReport(Buffer.from(await wbPerf.xlsx.writeBuffer()), 'desempenho-nov.xlsx')).ok, true)

  // 4) Product Ads (spend & revenue)
  const wbAds = new ExcelJS.Workbook()
  const wsAds = wbAds.addWorksheet('Relatório Anúncios')
  wsAds.addRow(['Desde', 'Até', 'Campanha', 'Código do anúncio', 'Título do anúncio patrocinado', 'Status', 'Investimento', 'Receita', 'Vendas por publicidade', 'Cliques', 'Impressões', 'ACOS'])
  wsAds.addRow(['2026-11-01', '2026-11-30', 'Campanha Principal', 'MLB1001001', 'Fone Bluetooth Pro', 'Ativo', 200, 1000, 10, 400, 20000, 20])
  wsAds.addRow(['2026-11-01', '2026-11-30', 'Campanha Principal', 'MLB2002002', 'Cabo USB-C 2m', 'Ativo', 150, 250, 2, 100, 10000, 60])
  assert.equal((await store.commitReport(Buffer.from(await wbAds.xlsx.writeBuffer()), 'ads-nov.xlsx')).ok, true)

  // 5) Promoções
  const wbPromo = new ExcelJS.Workbook()
  const wsPromo = wbPromo.addWorksheet('Itens')
  wsPromo.addRow(['item_id', 'seller_amount'])
  wsPromo.addRow(['MLB1001001', 15])
  assert.equal((await store.commitReport(Buffer.from(await wbPromo.xlsx.writeBuffer()), 'modelo_promocoes.xlsx')).ok, true)

  // Register CMV only for SKU-A
  planning.createManualEntry(
    { entity_type: 'sku', entity_id: 'SKU-A', field_code: 'sku_unit_cost', value: '30', valid_from: '2026-11-01' },
    true,
  )

  const portfolio = store.getSkuPortfolio(
    { periodFrom: '2026-11-01', periodTo: '2026-11-30', page: 1, pageSize: 25 },
    { companyProfile: { tax_rate_percent: 6, packaging_cost_per_unit: 2 }, planningStore: planning },
  ) as Record<string, any>

  assert.equal(portfolio.totals.sku_count, 2)
  assert.equal(portfolio.totals.with_cogs_count, 1)
  assert.equal(portfolio.totals.missing_cogs_count, 1)
  assert.equal(portfolio.totals.with_stock_count, 2)
  assert.equal(portfolio.totals.with_visits_count, 2)
  assert.equal(portfolio.totals.promo_eligible_count, 1)

  const skuA = portfolio.items.find((i: any) => i.sku === 'SKU-A')
  const skuB = portfolio.items.find((i: any) => i.sku === 'SKU-B')
  assert.ok(skuA && skuB)
  assert.equal(skuA.stock, 5)
  assert.equal(skuA.visits, 1000)
  assert.equal(skuA.promo_eligible, true)
  assert.equal(skuA.scenario, 'stock_risk')
  assert.equal(skuB.unit_cogs, null)
  assert.equal(skuB.total_cogs, null)

  // Opportunities Radar
  const opps = store.getGrowthOpportunities({
    planningStore: planning,
    companyProfile: { tax_rate_percent: 6 },
    periodFrom: '2026-11-01',
    periodTo: '2026-11-30',
  }) as Record<string, any>
  assert.ok(opps.total >= 2)
  assert.ok(opps.items.some((o: any) => o.scenario === 'stock_risk' && o.target_id === 'SKU-A'))
  assert.ok(opps.items.some((o: any) => o.scenario === 'missing_cogs'))

  // Growth Action lifecycle + Budget overview
  const beforeSnap = store.captureEntityMetricSnapshot({
    targetType: 'sku',
    targetId: 'SKU-A',
    metricKey: 'conversion_rate',
    periodFrom: '2026-11-01',
    periodTo: '2026-11-30',
    planningStore: planning,
  })
  assert.ok(beforeSnap && beforeSnap.value === 2 && beforeSnap.sample_size === 1000)

  const created = planning.createGrowthAction({
    title: 'Melhorar capa de SKU-A',
    hypothesis: 'Nova foto sobe conversão acima de 3%',
    lever: 'cadastro',
    target_type: 'sku',
    target_id: 'SKU-A',
    metric_key: 'conversion_rate',
    metric_unit: 'percent',
    direction: 'higher',
    budget_reserved: 250,
    before_snapshot: beforeSnap,
  })
  assert.equal(planning.getActiveGrowthBudgetReserved(), 250)

  const budget = store.getGrowthBudgetOverview({ month: '2026-11', planningStore: planning }) as Record<string, any>
  assert.equal(budget.available, true)
  assert.equal(budget.reserved_in_actions, 250)
  assert.equal(budget.spend_actual, 350)

  const measured = planning.updateGrowthAction(created.action_id, {
    status: 'concluida',
    after_snapshot: { value: 4.5, sample_size: 1000, conversions: 45 },
  })
  assert.ok(measured)
  assert.equal(measured.comparison.outcome, 'improved')
  assert.equal(measured.comparison.significant, true)
  assert.equal(planning.getActiveGrowthBudgetReserved(), 0)
  assert.equal(planning.deleteGrowthAction(created.action_id), true)
})

test('Multi-period listing performance avoids double-counting, computes conversion_history delta_pp, filters by source, and keeps ad contribution null', async () => {
  const ExcelJS = (await import('exceljs')).default
  const store = new MlStore()
  const planning = new PlanningStore()

  // Annual report: 2026-01-01..2026-11-30 (334 days), missing SKU on row 1 to test MLB->SKU fallback
  const wbYear = new ExcelJS.Workbook()
  const wsYear = wbYear.addWorksheet('Publicações Ano')
  wsYear.addRow(['Publicações de 1 de janeiro de 2026 a 30 de novembro de 2026'])
  wsYear.addRow([
    'ID do anúncio', 'Título', 'Status', 'SKU', 'Visitas únicas',
    'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão (%)',
  ])
  wsYear.addRow(['MLB1001001', 'Fone Bluetooth Pro', 'Ativo', '', 10000, 150, 160, 16000, 1.5])
  wsYear.addRow(['MLB3003003', 'Teclado Mecânico', 'Ativo', 'SKU-C', 5000, 50, 50, 10000, 1.0])
  assert.equal((await store.commitReport(Buffer.from(await wbYear.xlsx.writeBuffer()), 'desempenho-ano.xlsx')).ok, true)

  // Monthly report: 2026-11-01..2026-11-30 (30 days), narrower overlapping period
  const wbMonth = new ExcelJS.Workbook()
  const wsMonth = wbMonth.addWorksheet('Publicações Nov')
  wsMonth.addRow(['Publicações de 1 de novembro de 2026 a 30 de novembro de 2026'])
  wsMonth.addRow([
    'ID do anúncio', 'Título', 'Status', 'SKU', 'Visitas únicas',
    'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão (%)',
  ])
  wsMonth.addRow(['MLB1001001', 'Fone Bluetooth Pro', 'Ativo', 'SKU-A', 1000, 25, 25, 2500, 2.5])
  assert.equal((await store.commitReport(Buffer.from(await wbMonth.xlsx.writeBuffer()), 'desempenho-nov.xlsx')).ok, true)

  // Product Ads for MLB1001001 only
  const wbAds = new ExcelJS.Workbook()
  const wsAds = wbAds.addWorksheet('Relatório Anúncios')
  wsAds.addRow(['Desde', 'Até', 'Campanha', 'Código do anúncio', 'Título do anúncio patrocinado', 'Status', 'Investimento', 'Receita', 'Vendas por publicidade', 'Cliques', 'Impressões', 'ACOS'])
  wsAds.addRow(['2026-11-01', '2026-11-30', 'Campanha Principal', 'MLB1001001', 'Fone Bluetooth Pro', 'Ativo', 200, 1000, 10, 400, 20000, 20])
  assert.equal((await store.commitReport(Buffer.from(await wbAds.xlsx.writeBuffer()), 'ads-nov.xlsx')).ok, true)

  // Top Vendas with an unmatched internal SKU to test unmatched_top_sales_count & source filter
  const wbTop = new ExcelJS.Workbook()
  const wsTop = wbTop.addWorksheet('Top vendas')
  wsTop.addRow(['Seller', 'Código', 'Descrição', 'Estoque', 'Qtde', 'Total'])
  wsTop.addRow(['LOJA', 'INT-UNMATCHED', 'Produto Interno Sem EAN', 12, 8, 960])
  assert.equal((await store.commitReport(Buffer.from(await wbTop.xlsx.writeBuffer()), 'topVendas-30-11-2026.xlsx')).ok, true)

  // All portfolio
  const all = skuPortfolioSchema.parse(
    store.getSkuPortfolio({ page: 1, pageSize: 25 }, { planningStore: planning }),
  )
  assert.equal(all.totals.crossed_count, 1) // Only SKU-A crosses Publicações + Ads
  assert.equal(all.totals.unmatched_top_sales_count, 1)
  assert.equal(all.totals.with_conversion_history_count, 1)

  // Headline visits for SKU-A MUST be 1000 (monthly narrowest period), NOT 11000 (double-counted)
  const skuA = all.items.find((i) => i.sku === 'SKU-A')
  assert.ok(skuA)
  assert.equal(skuA.visits, 1000)
  assert.equal(skuA.conversion_percent, '2.50')
  assert.equal(skuA.conversion_delta_pp, '1.00')
  assert.equal(skuA.conversion_history_count, 2)

  // Source cross-filters
  const crossed = skuPortfolioSchema.parse(
    store.getSkuPortfolio({ source: 'crossed', page: 1, pageSize: 25 }, { planningStore: planning }),
  )
  assert.equal(crossed.items.length, 1)
  assert.equal(crossed.items[0].sku, 'SKU-A')

  const topOnly = skuPortfolioSchema.parse(
    store.getSkuPortfolio({ source: 'top_sales', page: 1, pageSize: 25 }, { planningStore: planning }),
  )
  assert.equal(topOnly.items.length, 1)
  assert.equal(topOnly.items[0].sku, 'INT-UNMATCHED')

  const adsOnly = skuPortfolioSchema.parse(
    store.getSkuPortfolio({ source: 'ads', page: 1, pageSize: 25 }, { planningStore: planning }),
  )
  assert.equal(adsOnly.items.length, 1)
  assert.equal(adsOnly.items[0].sku, 'SKU-A')

  // Detail checks for SKU-A
  const detail = skuDetailSchema.parse(
    store.getSkuDetail('SKU-A', { planningStore: planning }),
  )
  assert.ok(detail.conversion_history && detail.conversion_history.length === 2)
  assert.equal(detail.conversion_history[0].visits, 10000)
  assert.equal(detail.conversion_history[0].conversion_sales_percent, '1.50')
  assert.equal(detail.conversion_history[0].delta_pp, null)
  assert.equal(detail.conversion_history[0].is_selected, false)
  assert.equal(detail.conversion_history[1].visits, 1000)
  assert.equal(detail.conversion_history[1].conversion_sales_percent, '2.50')
  assert.equal(detail.conversion_history[1].delta_pp, '1.00')
  assert.equal(detail.conversion_history[1].is_selected, true)

  // Individual ad rows must NOT copy SKU-level contribution totals
  assert.equal(detail.ads.length, 1)
  assert.equal(detail.ads[0].contribution_after_ads, null)
  assert.equal(detail.ads[0].contribution_before_ads, null)
  assert.equal(detail.ads[0].impressions, 20000)
  assert.equal(detail.ads[0].clicks, 400)
  assert.equal(detail.ads[0].ctr_percent, '2.00')
  assert.equal(detail.ads[0].cpc, '0.50')

  // Records lineage includes linked origins (listings + ads)
  const origins = new Set(detail.records.map((r) => r.data_origin))
  assert.ok(origins.has('ml_listing_performance'))
  assert.ok(origins.has('ml_ads'))
})

test('Growth Action Center persists to local JSON, enforces max 3 secondary metrics, tracks allocated vs spent, history, learnings, and filters', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const tmpFile = path.join(os.tmpdir(), `growth-actions-test-${Date.now()}.json`)
  try {
    const store1 = new PlanningStore({ growthActionsFile: tmpFile })

    // Reject > 3 supporting metrics
    assert.throws(() =>
      store1.createGrowthAction({
        title: 'Excesso de métricas',
        hypothesis: 'Teste de validação',
        secondary_metrics: [
          { metric_key: 'acos', metric_label: 'ACOS (%)', metric_unit: 'percent', direction: 'lower' },
          { metric_key: 'roas', metric_label: 'ROAS (x)', metric_unit: 'multiple', direction: 'higher' },
          { metric_key: 'margin_percent', metric_label: 'Margem (%)', metric_unit: 'percent', direction: 'higher' },
          { metric_key: 'units_sold', metric_label: 'Unidades', metric_unit: 'count', direction: 'higher' },
        ],
      }),
    )

    const created = store1.createGrowthAction({
      title: 'Testar nova capa SKU-X',
      hypothesis: 'Capa lifestyle sobe conversão acima de 3%',
      lever: 'cadastro',
      priority: 'alta',
      target_type: 'sku',
      target_id: 'SKU-X',
      metric_key: 'conversion_rate',
      metric_label: 'Taxa de conversão (%)',
      metric_unit: 'percent',
      direction: 'higher',
      target_value: 3.5,
      budget_reserved: 400,
      before_snapshot: { value: 1.8, sample_size: 1000, conversions: 18 },
      secondary_metrics: [
        { metric_key: 'acos', metric_label: 'ACOS (%)', metric_unit: 'percent', direction: 'lower', before_snapshot: { value: 24 } },
        { metric_key: 'margin_percent', metric_label: 'Margem (%)', metric_unit: 'percent', direction: 'higher', before_snapshot: { value: 18 } },
      ],
    })
    assert.equal(created.secondary_metrics.length, 2)
    assert.equal(created.target_value, 3.5)
    assert.equal(created.history.length, 1)

    // Edit budget_spent > budget_reserved, measure secondary metrics, add learning
    const updated = store1.updateGrowthAction(created.action_id, {
      status: 'concluida',
      budget_spent: 520,
      after_snapshot: { value: 3.6, sample_size: 1000, conversions: 36 },
      secondary_metrics: [
        { ...created.secondary_metrics[0], after_snapshot: { value: 19 } },
        { ...created.secondary_metrics[1], after_snapshot: { value: 21 } },
      ],
      learnings: 'Replicar capa lifestyle nos demais itens da linha.',
    })
    assert.ok(updated)
    assert.equal(updated.budget_spent, 520)
    assert.equal(updated.comparison.outcome, 'improved')
    assert.equal(updated.secondary_metrics[0].comparison.outcome, 'improved')
    assert.ok(updated.history.length >= 4)

    // Reload from disk in a brand-new PlanningStore instance
    const store2 = new PlanningStore({ growthActionsFile: tmpFile })
    const reloaded = store2.listGrowthActions({ search: 'lifestyle', includeDiscarded: false })
    assert.equal(reloaded.length, 1)
    assert.equal(reloaded[0].action_id, created.action_id)
    assert.equal(reloaded[0].budget_spent, 520)
    assert.equal(reloaded[0].learnings, 'Replicar capa lifestyle nos demais itens da linha.')
    assert.equal(reloaded[0].secondary_metrics.length, 2)

    const summary = store2.getGrowthSummary()
    assert.equal(summary.total_budget_spent, 520)
    assert.equal(summary.over_budget_count, 1)

    // Discarded filter
    store2.updateGrowthAction(created.action_id, { status: 'descartada' })
    assert.equal(store2.listGrowthActions({ includeDiscarded: false }).length, 0)
    assert.equal(store2.listGrowthActions({ status: 'descartada', includeDiscarded: true }).length, 1)
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
  }
})

test('MlStore persists published reports to disk and restores them on a new instance', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const tmpFile = path.join(os.tmpdir(), `ml-reports-state-test-${Date.now()}.json`)
  try {
    const store1 = new MlStore({ stateFile: tmpFile })
    assert.equal(store1.getPersistence(), 'local-file')
    assert.equal(store1.hasAnyLive(), false)

    const committed = await store1.commitReport(await makeVendasBrBuffer(), 'vendas_test.xlsx')
    assert.equal(committed.ok, true, committed.ok ? '' : committed.detail)
    const batchId = committed.ok ? String(committed.data.batch_id) : ''
    assert.ok(fs.existsSync(tmpFile))

    // Nova instância (simula reiniciar o servidor): o lote publicado volta do disco.
    const store2 = new MlStore({ stateFile: tmpFile })
    assert.equal(store2.hasAnyLive(), true)
    assert.equal(store2.hasSales(), true)
    assert.equal(store2.getBatches().total, 1)
    assert.equal(store2.getBatches().items[0].batch_id, batchId)
    assert.equal(store2.getRawSalesLines().length, 4)

    // Rollback também persiste: a outra instância já nasce sem o lote ativo.
    const rolled = store2.rollbackBatch(batchId, 'lote de teste')
    assert.equal(rolled.ok, true, rolled.ok ? '' : rolled.detail)
    const store3 = new MlStore({ stateFile: tmpFile })
    assert.equal(store3.hasAnyLive(), false)
    assert.equal(store3.getBatches().items[0].status, 'rolled_back')

    // Arquivo corrompido não derruba o servidor: começa vazio.
    fs.writeFileSync(tmpFile, '{json invalido', 'utf-8')
    const store4 = new MlStore({ stateFile: tmpFile })
    assert.equal(store4.hasAnyLive(), false)
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
  }
})

test('runAnalysisTemplate emits part_to_whole and funnel visuals from published reports', async () => {
  const fs = await import('node:fs/promises')
  const store = new MlStore()
  const adsBuf = await fs.readFile(path.join(SAMPLE_DIR, 'ads_por_anuncio.xlsx'))
  const campBuf = await fs.readFile(path.join(SAMPLE_DIR, 'campanhas_por_espaco.xlsx'))
  assert.equal((await store.commitReport(adsBuf, 'ads_por_anuncio.xlsx')).ok, true)
  assert.equal((await store.commitReport(campBuf, 'campanhas_por_espaco.xlsx')).ok, true)
  assert.equal((await store.commitReport(await makeVendasBrBuffer(), 'vendas_test.xlsx')).ok, true)

  const run = runAnalysisTemplate(store.getStateSnapshot(), {
    template_id: 'seller_economics_overview',
    grain: 'sku',
  }) as Record<string, any>
  const kinds = (run.visuals as Array<Record<string, any>>).map((v) => v.kind)
  assert.ok(kinds.includes('part_to_whole'), `esperava part_to_whole em ${kinds.join(',')}`)
  assert.ok(kinds.includes('funnel'), `esperava funnel em ${kinds.join(',')}`)
  assert.ok(kinds.includes('bullet'), `esperava bullet em ${kinds.join(',')}`)
  assert.ok(kinds.includes('radar'), `esperava radar em ${kinds.join(',')}`)

  const pareto = (run.visuals as Array<Record<string, any>>).find((v) => v.kind === 'pareto')!
  const cumulative = pareto.data.map((d: any) => Number(d.cumulative_percent))
  assert.ok(cumulative[0] > 0 && cumulative.every((v: number, i: number) => i === 0 || v >= cumulative[i - 1]) && cumulative.at(-1) <= 100)
  assert.equal(pareto.data[0].cumulative_percent, Number(pareto.data[0].share_percent).toFixed(2))

  const part = (run.visuals as Array<Record<string, any>>).find((v) => v.kind === 'part_to_whole')
  assert.deepEqual(
    (part.data as Array<Record<string, any>>).map((d) => d.label),
    ['Válidas', 'Canceladas', 'Devolvidas'],
  )
  const shareSum = (part.data as Array<Record<string, any>>).reduce(
    (s, d) => s + Number(d.share_percent),
    0,
  )
  assert.ok(Math.abs(shareSum - 100) < 0.05, `shares somam ${shareSum}`)

  const flow = (run.visuals as Array<Record<string, any>>).find((v) => v.kind === 'funnel')!
  assert.deepEqual(flow.data.map((d: any) => d.label), ['Impressões', 'Cliques', 'Pedidos atribuídos'])
  assert.deepEqual(flow.data.map((d: any) => d.value), [flow.summary.impressions, flow.summary.clicks, flow.summary.attributed_orders])
  assert.ok(flow.data[0].value > flow.data[1].value && flow.data[2].value > 0)
  assert.equal(flow.data[0].rate_percent, null)
  assert.equal(flow.data[1].rate_percent, ((flow.summary.clicks / flow.summary.impressions) * 100).toFixed(2))

  const bullet = (run.visuals as Array<Record<string, any>>).find((v) => v.kind === 'bullet')
  assert.ok((bullet.data as Array<Record<string, any>>).length > 0)
  assert.ok(Number(bullet.data[0].target) > 0)

  const radar = (run.visuals as Array<Record<string, any>>).find((v) => v.kind === 'radar')
  assert.ok((radar.data as Array<Record<string, any>>).length >= 2)
  assert.deepEqual(
    (radar.series as Array<Record<string, any>>).map((s) => s.key),
    ['spend', 'attributed_revenue', 'clicks', 'total_orders'],
  )
})

test('PlanningStore persists planning records to disk and restores them', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const tmpFile = path.join(os.tmpdir(), `planning-state-test-${Date.now()}.json`)
  try {
    const store1 = new PlanningStore({ stateFile: tmpFile })
    store1.upsertMonthlyAdjustment({ month: '2026-11', gross_ml: '1000.00', note: 'teste' })
    store1.upsertGeneralCost({ name: 'Aluguel', kind: 'fixo', category: 'Estrutura', amount: '500.00', valid_from: '2026-11' })
    store1.createManualEntry({ entity_id: 'SKU-T', value: '12.50', valid_from: '2026-11-01' }, true)
    store1.createTarget({ metric_id: 'net_sales', grain: 'account', period_start: '2026-11-01', period_end: '2026-11-30', target_value: '1000' })
    store1.createGuardrail({ metric_id: 'acos', grain: 'account', effective_from: '2026-11-01', min_value: '5' })
    const quarantine = store1.createQuarantine({ batch_id: 'batch-x', source_row: 1 })

    const store2 = new PlanningStore({ stateFile: tmpFile })
    assert.equal(store2.getMonthlyAdjustment('2026-11')?.note, 'teste')
    assert.equal(store2.getGeneralCostsOverview('2026-11').total, '500.00')
    assert.equal(store2.getSkuUnitCost('SKU-T'), 12.5)
    assert.equal(store2.listTargets().length, 1)
    assert.equal(store2.listGuardrails().length, 1)
    assert.equal(store2.listQuarantine().length, 1)

    store2.resolveQuarantine(quarantine.quarantine_id, 'corrigido')
    store2.removeMonthlyAdjustment('2026-11')
    const store3 = new PlanningStore({ stateFile: tmpFile })
    assert.equal(store3.listQuarantine()[0].status, 'resolved')
    assert.equal(store3.getMonthlyAdjustment('2026-11'), null)
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
  }
})

test('BudgetStore persists pools, plans and allocations to disk', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const tmpFile = path.join(os.tmpdir(), `budget-state-test-${Date.now()}.json`)
  try {
    const store1 = new BudgetStore({ stateFile: tmpFile })
    const pool = store1.createPool({ total_amount: '1000.00', name: 'Teste', idempotency_key: 'k1' })
    const plan = store1.createPlan({ budget_pool_id: pool.id, total_allocated: '800.00' })
    const alloc = store1.allocate({ budget_plan_id: plan.id, campaign_id: 'CAMP-1', amount: '300.00' })

    const store2 = new BudgetStore({ stateFile: tmpFile })
    assert.equal(store2.getPools()[0]?.id, pool.id)
    assert.equal(store2.getPlans()[0]?.id, plan.id)
    assert.equal(store2.getAllocations(plan.id)[0]?.id, alloc.id)
    assert.equal(store2.getLedger(pool.id).length >= 3, true)
    const again = store2.createPool({ total_amount: '1000.00', idempotency_key: 'k1' })
    assert.equal(again.id, pool.id)
    assert.equal(store2.getPools().length, 1)
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
  }
})

test('brand budget/plan and projection compute from published reports with rules persisted', async () => {
  const fs = await import('node:fs/promises')
  const fsSync = await import('node:fs')
  const os = await import('node:os')
  const tmpFile = path.join(os.tmpdir(), `planning-brand-test-${Date.now()}.json`)
  const planning = new PlanningStore({ stateFile: tmpFile })
  try {
    const store = new MlStore()
    const adsBuf = await fs.readFile(path.join(SAMPLE_DIR, 'ads_por_anuncio.xlsx'))
    const campBuf = await fs.readFile(path.join(SAMPLE_DIR, 'campanhas_por_espaco.xlsx'))
    assert.equal((await store.commitReport(adsBuf, 'ads_por_anuncio.xlsx')).ok, true)
    assert.equal((await store.commitReport(campBuf, 'campanhas_por_espaco.xlsx')).ok, true)
    assert.equal((await store.commitReport(await makeVendasBrBuffer(), 'vendas_test.xlsx')).ok, true)

    const budget = buildBrandBudget(store.getStateSnapshot(), { month: '2026-11' }) as Record<string, any>
    assert.equal(budget.month, '2026-11')
    assert.ok(Array.isArray(budget.rows) && budget.rows.length > 0, 'esperava linhas por marca')
    const toyng = (budget.rows as Array<Record<string, any>>).find((r) => String(r.brand).toLowerCase() === 'toyng')
    assert.ok(toyng, `Toyng não derivada das campanhas: ${JSON.stringify(budget.rows.map((r: any) => r.brand))}`)
    assert.equal(toyng.suggestions.receive.length + toyng.suggestions.start_advertising.length + toyng.suggestions.cut.length >= 0, true)

    const saved = planning.saveBrandBudgetRules({
      month: '2026-11',
      valid_to: null,
      items: [{ brand: 'Toyng', cap_amount: '1000.00', floor_pct: null, floor_base: null, target_revenue: null, floor_amount: null }],
      author: 'teste',
    })
    assert.equal(saved, 1)
    const reloaded = new PlanningStore({ stateFile: tmpFile })
    assert.equal(reloaded.listBrandBudgetRules('2026-11').length, 1)
    assert.equal(reloaded.listBrandBudgetRules('2026-11')[0].cap_amount, '1000.00')
    assert.equal(reloaded.listBrandRuleHistory('2026-11', 'Toyng').length, 1)

    const plan = buildBrandPlan(store.getStateSnapshot(), {
      month: '2026-11',
      brand: 'Toyng',
      mode: 'retorno',
      targetAcos: '25',
    }) as Record<string, any>
    assert.equal(plan.brand, 'Toyng')
    assert.equal(plan.mode, 'retorno')
    assert.ok(Array.isArray(plan.campaigns))
    assert.ok((plan.campaigns as Array<Record<string, any>>).some((c) => String(c.campaign).includes('Toyng')), 'esperava campanha Toyng [A] no plano')
    assert.equal(plan.budget.amount, null)
    assert.equal(plan.status, 'sem_verba')

    const savedPlan = planning.saveBrandPlan({
      month: '2026-11',
      brand: 'Toyng',
      mode: 'retorno',
      status: 'rascunho',
      note: 'teste',
      author: 'teste',
      budget_amount: plan.budget.amount,
      target_acos_pct: plan.acos.target_acos_pct,
      max_acos_pct: plan.acos.max_acos_pct,
      goal_revenue: null,
      totals: plan.totals,
      days: plan.days,
      payload: plan,
    })
    assert.ok(savedPlan.plan_id)
    assert.equal(planning.getBrandPlan(savedPlan.plan_id)?.version, 1)

    const action = planning.saveBrandAction({
      month: '2026-11',
      brand: 'Toyng',
      campaign: 'Toyng [A]',
      kind: 'orcamento',
      amount: '180.00',
      note: 'teste',
      effective_date: '2026-11-10',
      status: 'aplicada',
      author: 'teste',
    })
    assert.equal(planning.listBrandActions('2026-11', 'Toyng').length, 1)
    assert.equal(planning.deleteBrandAction(action.action_id), true)
    assert.equal(planning.listBrandActions('2026-11', 'Toyng').length, 0)

    const projection = buildProjection(store.getStateSnapshot()) as Record<string, any>
    assert.ok(['ok', 'insufficient_history', 'empty'].includes(String(projection.status)))
    assert.equal(projection.month, '2026-11')
    assert.equal(projection.actual_to_date, '2000.00')
    assert.equal(projection.baselines.ritmo_do_mes, null)
    assert.equal(projection.projection, null)
    assert.equal(projection.goal.status, 'sem_meta')
  } finally {
    if (fsSync.existsSync(tmpFile)) fsSync.unlinkSync(tmpFile)
  }
})

