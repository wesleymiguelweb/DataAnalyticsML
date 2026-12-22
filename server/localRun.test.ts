import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { accountTrendSchema, adminOverviewSchema, sourceReconciliationSchema } from '../frontend/contracts/analytics.schema'
import { readJsonState } from './localFile'
import { LabSqlEngine } from './labSql'
import { MlStore } from './mlStore'
import { PlanningStore } from './planningStore'
import { InvalidCalculatorInput, calculateProductScenario } from './productCalculator'
import { buildProjection } from './projection'
import { SettingsStore } from './settingsStore'
import { buildSourceReconciliation } from './sourceReconciliation'

// Tudo sintético: planilha no layout "Ventas BR" e relatório de campanhas mínimo.
const HEADER = [
  '# de venta', 'Fecha de venta', 'Estado', 'Descripción del estado', 'Paquete de varios productos', 'Unidades',
  'Ingresos por productos (BRL)', 'Cargo por venta e impuestos (BRL)', 'Costos de envío (BRL)', 'Descuentos y bonificaciones',
  'Anulaciones y reembolsos (BRL)', 'Total (BRL)', 'SKU', '# de publicación', 'Título de la publicación', 'Tipo de publicación',
  'Precio unitario de venta de la publicación (BRL)', 'Forma de entrega',
]
type Sale = { id: string; day: string; status?: string; price?: number; bonus?: number; sku?: string }
const MONTHS: Record<string, string> = { '11': 'noviembre', '12': 'diciembre' }
const n = (v: number) => String(v).replace('.', ',')
const saleRow = ({ id, day, status = 'Entregado', price = 100, bonus = 0, sku = 'SKU-1' }: Sale) => {
  const [, m, d] = day.split('-')
  const cancelled = status !== 'Entregado'
  return [
    id, `${Number(d)} de ${MONTHS[m]} de 2026 10:00 hs.`, status, ' ', 'No', '1', n(price), n(-10), n(-5), bonus ? n(bonus) : ' ',
    cancelled ? n(-(price - 15)) : ' ', cancelled ? '0' : n(price - 15 + bonus), sku, 'MLB1', 'Bailarina', 'Premium', n(price), 'Colecta de Mercado Envíos',
  ].join(';')
}
async function storeWith(sales: Sale[]): Promise<MlStore> {
  const store = new MlStore({ stateFile: null })
  const csv = [';;', '"Ventas\n Estado de tus ventas al 22 de diciembre de 2026 a las 09:34 hs.";;', 'Ventas;;', HEADER.join(';'), ...sales.map(saleRow)].join('\r\n')
  await store.commitReport(Buffer.from(csv, 'latin1'), 'Ventas_BR.CSV')
  return store
}
async function campaignReport(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Campanhas')
  ws.addRow([
    'Nome', 'Status', 'Orçamento diário', 'ROAS objetivo', 'Desde', 'Até', 'Impressões', '% de impressões ganhas',
    '% de impressões perdidas por orçamento', '% de impressões perdidas por classificação',
    '% de impressões ganhas nos primeiros resultados', 'Cliques', 'Receita', 'Investimento', 'Vendas atribuídas',
  ])
  const row = ws.addRow(['Campanha Alpha', 'Ativa', 'R$ 150,00', 12.5, '2026-11-01', '2026-11-07', 10000, 0.55, 0.25, 0.2, 0.3, 400, '$ 5.000,00', '$ 250,00', 25])
  for (const c of [8, 9, 10, 11]) row.getCell(c).numFmt = '0.0%'
  return Buffer.from(await wb.xlsx.writeBuffer())
}
type Query = { rows: Array<{ keys: Record<string, string>; values: Record<string, string | null> }>; totals: Record<string, string | null>; warnings: string[] }

test('Consulta: bruto inclui cancelada, líquido não, e semana é semana', async () => {
  const store = await storeWith([
    { id: '1', day: '2026-12-01' }, { id: '2', day: '2026-12-09', price: 200 },
    { id: '3', day: '2026-12-09', status: 'Cancelada por el comprador', price: 50 },
  ])
  const res = store.runFreeQuery({ dataset: 'vendas', dimensions: ['semana'], metrics: ['faturamento_bruto', 'faturamento_liquido', 'cancelado_devolvido', 'itens'], filters: {} }) as unknown as Query
  assert.deepEqual(res.totals, { faturamento_bruto: '350.00', faturamento_liquido: '300.00', cancelado_devolvido: '50.00', itens: '3' })
  assert.deepEqual(res.rows.map((r) => r.keys.semana).sort(), ['2026-11-30', '2026-12-07'])
  assert.throws(() => store.runFreeQuery({ dataset: 'vendas', dimensions: ['categoria'], metrics: ['itens'] }), /categoria/)
})

test('Consulta: sem relatório de Ads o gasto é indisponível, não zero', async () => {
  const store = await storeWith([{ id: '1', day: '2026-12-01' }])
  const res = store.runFreeQuery({ dataset: 'vendas_x_ads', dimensions: ['anuncio'], metrics: ['gasto_ads', 'tacos', 'faturamento_bruto'], filters: {} }) as unknown as Query
  assert.equal(res.totals.gasto_ads, null)
  assert.equal(res.totals.tacos, null)
  assert.equal(res.totals.faturamento_bruto, '100.00')
  assert.equal(res.warnings.length, 1)
})

test('Exportação da consulta neutraliza fórmula e fecha com o total', async () => {
  const store = await storeWith([{ id: '1', day: '2026-12-01', sku: '=1+1' }, { id: '2', day: '2026-12-02' }])
  const csv = store.exportFreeQueryCsv({ dataset: 'vendas', dimensions: ['sku'], metrics: ['faturamento_bruto'], filters: {} })
  assert.ok(csv.startsWith('\uFEFF#'))
  assert.ok(csv.includes(`"'=1+1"`))
  assert.match(csv, /"Total";;200,00\n$/)
})

test('DRE: imposto não informado deixa a contribuição indisponível e o bônus entra no resultado', async () => {
  const store = await storeWith([{ id: '1', day: '2026-12-01', bonus: 7 }])
  const planningStore = new PlanningStore({ stateFile: null, growthActionsFile: null })
  type Dre = { series: Array<Record<string, string | null>> }
  const dre = (profile: Record<string, unknown>) =>
    (store.getPeriodDre({ granularity: 'month', companyProfile: profile, planningStore }) as unknown as Dre).series.find((r) => r.faturamento)!
  const row = dre({ effective_tax_rate_percent: null })
  assert.equal(row.ajustes_ml, '7.00')
  assert.equal(row.imposto_empresa, null)
  assert.equal(row.contribuicao_antes_ads, null)
  const orders = store.getOrderDre({ companyProfile: {}, planningStore }) as { unavailable_components: string[]; coverage_status: string }
  assert.equal(orders.coverage_status, 'partial_actual')
  assert.ok(orders.unavailable_components.includes('effective_tax_rate_percent'))
})

test('Mês em aberto compara com os mesmos dias do mês anterior', async () => {
  const nov = Array.from({ length: 30 }, (_, i) => ({ id: `11${i}`, day: `2026-11-${String(i + 1).padStart(2, '0')}` }))
  const dec = Array.from({ length: 10 }, (_, i) => ({ id: `12${i}`, day: `2026-12-${String(i + 1).padStart(2, '0')}` }))
  const store = await storeWith([...nov, ...dec])
  const story = store.getStory('2026-12') as { previous_label: string; kpis: { gross: { change_pct: string } } }
  assert.equal(story.previous_label, '1 a 10 de novembro')
  assert.equal(Number(story.kpis.gross.change_pct), 0)
  assert.equal((story as unknown as { sales_complete: boolean }).sales_complete, true)
})

test('Relatório de campanhas entra no laboratório SQL com retorno e parcelas de impressão', async () => {
  const store = new MlStore({ stateFile: null })
  await store.commitReport(await campaignReport(), 'report-campaign_summary.xlsx')
  assert.equal(store.getRawCampaignSummaryRows().length, 1)
  const res = new LabSqlEngine(store).executeQuery('SELECT dias, pedidos, receita, roas, perc_impr_ganhas FROM ads_campanha_semana')
  assert.deepEqual(res.rows.map((r) => Object.values(r).map(Number)), [[7, 25, 5000, 20, 55]])
})

test('Conferência de fontes: só vendas é indisponível com motivo; com Ads segue o contrato', async () => {
  const store = await storeWith([{ id: '1', day: '2026-11-03' }])
  const alone = buildSourceReconciliation(store.getStateSnapshot())
  assert.equal(alone.status, 'unavailable')
  assert.match(String(alone.reason), /Evolução do negócio/)
  sourceReconciliationSchema.parse(alone)
  await store.commitReport(await campaignReport(), 'report-campaign_summary.xlsx')
  assert.equal(sourceReconciliationSchema.parse(buildSourceReconciliation(store.getStateSnapshot())).status, 'ok')
})

test('Meta e perfil sobrevivem ao reinício; premissa não informada continua nula', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-settings-'))
  const file = path.join(dir, 'settings.json')
  try {
    const store = new SettingsStore(file)
    assert.equal(store.companyProfile.effective_tax_rate_percent, null)
    store.updateCompanyProfile({ effective_tax_rate_percent: '7.5' })
    store.saveRevenueGoal({ month: '2026-12', target: '5000' })
    assert.throws(() => store.saveRevenueGoal({ month: '2026-13', target: '1' }), /Mês/)
    const again = new SettingsStore(file)
    assert.equal(again.companyProfile.effective_tax_rate_percent, '7.5')
    assert.equal(again.companyProfile.monthly_fixed_cost, null)
    assert.equal(again.getRevenueGoal('2026-12'), 5000)

    fs.writeFileSync(file, '{ quebrado')
    assert.equal(new SettingsStore(file).getRevenueGoal('2026-12'), null)
    const kept = fs.readdirSync(dir).find((f) => f.includes('.ilegivel-'))
    assert.ok(kept, 'o arquivo ilegível é guardado antes de qualquer gravação')
    assert.equal(fs.readFileSync(path.join(dir, kept), 'utf8'), '{ quebrado')
    assert.equal(readJsonState(path.join(dir, 'nao-existe.json')), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Projeção: meta batida, sem projeção e sem meta', async () => {
  const store = await storeWith([{ id: '1', day: '2026-12-01' }, { id: '2', day: '2026-12-02' }])
  const goal = (target: number | null) =>
    buildProjection(store.getStateSnapshot(), { revenueGoal: () => target, minMarginPct: 12 }).goal as Record<string, unknown>
  assert.equal(goal(null).status, 'sem_meta')
  assert.equal(goal(150).status, 'meta_batida')
  const far = goal(1000)
  assert.equal(far.status, 'sem_projecao')
  assert.equal(far.remaining_to_goal, '800.00')
  assert.equal(far.min_contribution_margin_pct, '12.00')
})

test('Calculadora: frete vazio impede o resultado; cenário completo desconta frete e Ads', () => {
  const base = { sale_price: '100', product_cost: '40', platform_fee_percent: '14', tax_rate_percent: '6', packaging_cost: '1', storage_cost: '1', collection_cost: '1', roas_target: '10', ads_sales_share_percent: '50' }
  const missing = calculateProductScenario(base) as { status: string; missing_labels: string[]; results: Record<string, string | null> }
  assert.equal(missing.status, 'partial')
  assert.deepEqual(missing.missing_labels, ['Frete Mercado Livre'])
  assert.equal(missing.results.profit_before_ads, null)
  const full = calculateProductScenario({ ...base, marketplace_shipping_cost: '12' }) as typeof missing
  assert.equal(full.results.profit_before_ads, '25.00')
  assert.equal(full.results.profit_after_ads, '20.00')
  assert.throws(() => calculateProductScenario({ ...base, tax_rate_percent: '120' }), InvalidCalculatorInput)
})

test('Fluxo por semana soma tarifa e frete conhecidos e deixa o resultado indisponível sem CMV', async () => {
  const store = await storeWith([{ id: '1', day: '2026-12-01' }, { id: '2', day: '2026-12-09' }])
  const planningStore = new PlanningStore({ stateFile: null, growthActionsFile: null })
  const flow = adminOverviewSchema.parse(store.getAdminOverview({ planningStore, companyProfile: {} })).operational_flow
  assert.deepEqual(flow.periods.map((p) => [p.period_start, p.inflow, p.outflow]), [['2026-11-30', '100.00', '15.00'], ['2026-12-07', '100.00', '15.00']])
  assert.equal(flow.totals.outflow, '30.00')
  assert.equal(flow.totals.result_after_ads, null)
  assert.deepEqual(flow.missing, ['cogs', 'effective_tax_rate_percent', 'ads_spend'])
})

test('Evolução da conta segue o contrato da tela', async () => {
  const store = new MlStore({ stateFile: null })
  const file = fs.readFileSync(path.resolve('legacy/sample_data/desempenho_produtos_mensal.xlsx'))
  await store.commitReport(file, 'desempenho_produtos_mensal.xlsx')
  assert.equal(accountTrendSchema.parse(store.getAccountTrend()).status, 'ok')
})
