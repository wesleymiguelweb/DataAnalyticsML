import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { accountAds, campaignWeeks, periodFits, planOverlap, tacosParts } from './adsPeriods'
import type { CampaignSummaryRow } from './mlParsers'
import { MlStore } from './mlStore'

const day = (n: number) => new Date(Date.UTC(2026, 10, n)).toISOString().slice(0, 10)
const span = (from: number, to: number, step: number) => {
  const out: Array<{ from: string; to: string }> = []
  for (let d = from; d <= to; d += step) out.push({ from: day(d), to: day(Math.min(to, d + step - 1)) })
  return out
}
const HEAD = [
  'Nome', 'Status', 'Orçamento diário', 'ROAS objetivo', 'Desde', 'Até', 'Impressões', '% de impressões ganhas', '% de impressões perdidas por orçamento',
  '% de impressões perdidas por classificação', '% de impressões ganhas nos primeiros resultados', 'Cliques', 'Receita',
  'Receita por vendas diretas', 'Receita por vendas indiretas', 'Investimento', 'Vendas atribuídas',
]
async function book(sheet: string, rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet(sheet).addRows(rows)
  return Buffer.from(await wb.xlsx.writeBuffer())
}
/** Dois reais de gasto por dia, com o mesmo total em qualquer recorte. */
const campaigns = (periods: Array<{ from: string; to: string }>, spendPerDay = 2) => book('Campanhas', [HEAD, ...periods.map((p) => {
  const days = (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 + 1
  return ['Alpha', 'Ativa', 10, 8, p.from, p.to, 100 * days, 0.5, 0.2, 0.3, 0.1, 5 * days, 20 * days, 15 * days, 5 * days, spendPerDay * days, days]
})])
const placements = (names: string[], p: { from: string; to: string }) => book('Relatório de campanha', [
  ['27-dez-2026', 'Métricas'],
  ['Nome', 'Status', 'Orçamento', 'ROAS Objetivo', 'Página do espaço de publicidade', 'Espaço de publicidade', 'Desde', 'Até', 'Impressões', 'Cliques', 'Vendas por publicidade\n(Diretas + Indiretas)', 'Investimento\n(Moeda local)', 'Receita\n(Moeda local)'],
  ...names.map((n) => [n, 'Ativa', 10, 8, 'Busca', 'Primeiros resultados', p.from, p.to, 1000, 10, 1, 7, 70]),
])
const total = (s: MlStore, from?: string, to?: string) => accountAds(s.getStateSnapshot(), from, to)

test('Recortes do mesmo gasto: qualquer ordem de importação termina no mais detalhado, sem somar duas vezes', async () => {
  const cuts = { total: span(1, 28, 28), week: span(1, 28, 7), day: span(1, 28, 1) }
  for (const order of [['total', 'week', 'day'], ['day', 'week', 'total'], ['week', 'total', 'day']] as const) {
    const store = new MlStore({ stateFile: null })
    for (const cut of order) await store.commitReport(await campaigns(cuts[cut]), `${cut}.xlsx`)
    assert.equal(total(store).spend, 56, order.join('>'))
    assert.equal(store.getStateSnapshot().campaignSummaryRows.length, 28)
    assert.equal(total(store, day(3), day(5)).spend, 6)
    assert.deepEqual(store.getDataRange().ads, [{ from: day(1), to: day(28) }])
  }
})

test('Arquivo mais grosso que o guardado é recusado com motivo; o de mesmo detalhe substitui', async () => {
  const store = new MlStore({ stateFile: null })
  await store.commitReport(await campaigns(span(1, 7, 1)), 'dia.xlsx')
  const coarse = await store.commitReport(await campaigns(span(1, 7, 7)), 'total.xlsx')
  assert.equal(coarse.ok, false)
  assert.match(coarse.ok ? '' : coarse.detail, /mais detalhe/)
  await store.commitReport(await campaigns(span(1, 7, 1), 3), 'dia-novo.xlsx')
  assert.equal(total(store).spend, 21)
})

test('Sobreposição parcial sem solução é conflito, não soma', () => {
  const plan = planOverlap([{ from: day(1), to: day(20) }], [{ from: day(10), to: day(28) }])
  assert.equal(plan.conflicts.length, 1)
  assert.deepEqual([plan.drop, plan.skip], [[], []])
})

test('Semana que cruza o mês conta em um só mês; mês cortado fica fora e é declarado', () => {
  const week = ['2026-10-29', '2026-11-04'] as const
  const inOct = periodFits('2026-10-01', '2026-10-31', ...week)
  const inNov = periodFits('2026-11-01', '2026-11-30', ...week)
  assert.equal(Number(inOct) + Number(inNov), 1)
  assert.equal(periodFits('2026-11-05', '2026-11-20', '2026-11-01', '2026-11-30'), false)
})

test('Receita direta e indireta não trocam de lugar', async () => {
  const store = new MlStore({ stateFile: null })
  await store.commitReport(await campaigns(span(1, 1, 1)), 'dia.xlsx')
  const [row] = store.getStateSnapshot().campaignSummaryRows
  assert.deepEqual([row.direct_revenue, row.indirect_revenue], [15, 5])
})

test('Campanha encerrada, ausente do Relatório de campanha, entra pelo relatório por espaço', async () => {
  const store = new MlStore({ stateFile: null })
  await store.commitReport(await campaigns(span(1, 7, 7)), 'campanha.xlsx')
  await store.commitReport(await placements(['Alpha', 'Encerrada'], { from: day(1), to: day(7) }), 'espaco.xlsx')
  const ads = total(store)
  assert.equal(ads.spend, 14 + 7)
  assert.match(ads.source, /encerradas/)
})

test('Dias viram semanas e a participação de impressões é ponderada', () => {
  const base = { batch_id: 'b', campaign: 'A', status: 'Ativa', daily_budget: 10, roas_target: 8, clicks: 1, spend: 1, revenue: 5, orders: 1, direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null, units: null, share_won: null, share_lost_rank: null, share_top_search: null }
  const rows = [
    { ...base, week_from: '2026-11-02', week_to: '2026-11-02', impressions: 900, share_lost_budget: 10 },
    { ...base, week_from: '2026-11-03', week_to: '2026-11-03', impressions: 100, share_lost_budget: 50, daily_budget: 20 },
    { ...base, week_from: '2026-11-09', week_to: '2026-11-09', impressions: 10, share_lost_budget: null },
  ] as unknown as CampaignSummaryRow[]
  const [first, second, ...rest] = campaignWeeks(rows)
  assert.equal(rest.length, 0)
  assert.equal(Math.round(first.share_lost_budget! * 100) / 100, 14)
  assert.deepEqual([first.spend, first.daily_budget, first.direct_orders], [2, 20, null])
  assert.equal(second.share_lost_budget, null)
})

test('Estado salvo por versão anterior é corrigido uma vez ao abrir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-migra-'))
  const file = path.join(dir, 'ml.json')
  try {
    const store = new MlStore({ stateFile: file })
    await store.commitReport(await campaigns(span(1, 7, 1)), 'dia.xlsx')
    const old = JSON.parse(fs.readFileSync(file, 'utf-8'))
    old.version = 2
    for (const r of old.campaignSummaryRows) { r.direct_revenue = r.indirect_revenue; r.indirect_revenue = null }
    const [first] = old.campaignSummaryRows
    // A versão antiga guardava o total do período ao lado dos dias.
    const batch = { ...old.batches[0], batch_id: 'antigo' }
    old.batches.push(batch)
    old.campaignSummaryRows.push({ ...first, batch_id: 'antigo', week_from: day(1), week_to: day(7), spend: 14 })
    fs.writeFileSync(file, JSON.stringify(old))
    const again = new MlStore({ stateFile: file })
    assert.equal(total(again).spend, 14)
    assert.deepEqual([again.getStateSnapshot().campaignSummaryRows[0].direct_revenue, again.getStateSnapshot().campaignSummaryRows[0].indirect_revenue], [15, 5])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('TACOS usa só os dias que Ads e vendas têm em comum', async () => {
  const store = new MlStore({ stateFile: null })
  await store.commitReport(await campaigns(span(5, 14, 1)), 'dia.xlsx')
  const lines = [day(1), day(6), day(10)].map((order_date) => ({ order_date, line_amount: 100, status_norm: 'entregue' }))
  const cancelled = { order_date: day(6), line_amount: 900, status_norm: 'cancelada' }
  // Vendas de 1 a 10, Ads de 5 a 14: valem 5 a 10, seis dias de gasto contra duas vendas válidas.
  const r = tacosParts(total(store), [...lines, cancelled], { from: day(1), to: day(10) })
  assert.deepEqual([r.spend, r.sales, r.pct, r.days.size], [12, 200, 6, 6])
  assert.equal(tacosParts(total(store), lines, null).pct, null)
})

test('Exportações de 90 dias: vizinhas somam, em qualquer ordem; a que invade a outra não soma duas vezes', async () => {
  const a = span(-179, -90, 1)
  const b = span(-89, 0, 1)
  for (const order of [[a, b], [b, a]]) {
    const store = new MlStore({ stateFile: null })
    for (const [i, cut] of order.entries()) assert.equal((await store.commitReport(await campaigns(cut), `${i}.xlsx`)).ok, true)
    assert.equal(total(store).spend, 360)
    assert.deepEqual(store.getDataRange().ads, [{ from: day(-179), to: day(0) }])
    // Exportação repetida com 30 dias em comum, no mesmo detalhe: os dias repetidos são substituídos.
    await store.commitReport(await campaigns(span(-29, 60, 1)), 'nova.xlsx')
    assert.equal(total(store).spend, 480)
  }
})
