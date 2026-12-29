import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { HISTORY_START, buildCostImpact, type CostData } from './costs'
import { buildDataQuality } from './dataQuality'
import { buildCockpit } from './mlAnalytics'
import { MlStore } from './mlStore'
import { buildNetResult, readNetFilters } from './netResult'
import { PlanningStore } from './planningStore'
import { buildIndirectFlows, buildOriginProducts, buildSalesOrigin, directPairs, type OriginData } from './salesOrigin'

// Loja fictícia: três anúncios, dois deles do mesmo produto (títulos iguais), uma campanha. Nada aqui vem de dado real.
const [A, B, C] = ['MLB9100000001', 'MLB9100000002', 'MLB9100000003']
const TITLE: Record<string, string> = { [A]: 'Caneca azul', [B]: 'Caneca azul', [C]: 'Prato fundo' }
type Sale = { day: number; listing: string; price: number; ad?: boolean; delivery?: string; uf?: string; status?: string; business?: boolean }
const SALES: Sale[] = [
  { day: 1, listing: A, price: 100, ad: true, delivery: 'Mercado Envios Flex', uf: 'São Paulo' },
  { day: 2, listing: A, price: 100, ad: true, delivery: 'Mercado Envios Flex', uf: 'São Paulo', status: 'Cancelada pelo comprador' },
  { day: 3, listing: B, price: 100, ad: true, delivery: 'Coleta', uf: 'São Paulo', business: true },
  { day: 4, listing: C, price: 50, ad: true, delivery: 'Full', uf: 'Bahia' },
  { day: 5, listing: C, price: 50, delivery: 'Full', uf: 'Bahia' },
  { day: 6, listing: A, price: 200, delivery: 'Mercado Envios Flex', uf: 'São Paulo' },
]
async function sheet(name: string, rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(name)
  for (const r of rows) ws.addRow(r)
  return Buffer.from(await wb.xlsx.writeBuffer())
}
const HEAD = ['N.º de venda', 'Data da venda', 'Estado', 'Unidades', 'Receita por produtos (BRL)', 'Tarifa de venda e impostos (BRL)', 'Tarifas de envio (BRL)', 'Total (BRL)', 'Venda por publicidade',
  'SKU', '# de anúncio', 'Título do anúncio', 'Preço unitário de venda do anúncio (BRL)', 'Negócio', 'CPF', 'Cidade', 'Estado', 'Forma de entrega']
const salesFile = (sales: Sale[], drop?: string) => {
  const rows = [HEAD, ...sales.map((s, i) => [`80${i}`, `${s.day} de março de 2027 10:00 hs.`, s.status ?? 'Entregue', 1, s.price, -s.price * 0.1, -5, s.price * 0.9 - 5, s.ad ? 'Sim' : null,
    `SKU-${s.listing.slice(-1)}`, s.listing, TITLE[s.listing], s.price, s.business ? 'Sim' : 'Não', '000', 'Cidade X', s.uf, s.delivery])]
  const at = drop ? HEAD.indexOf(drop) : -1
  return sheet('Vendas BR', at < 0 ? rows : rows.map((r) => r.filter((_, i) => i !== at)))
}
const DAYS = ['2027-03-01', '2027-03-06']
const adsFile = () => sheet('Relatório Anúncios patrocinados', [
  ['Desde', 'Até', 'Campanha', 'Título do anúncio patrocinado', 'Código do anúncio', 'Status', 'Impressões', 'Cliques', 'Receita (Moeda local)', 'Investimento (Moeda local)', 'Vendas por publicidade (Diretas + Indiretas)'],
  [...DAYS, 'Louças', TITLE[A], A, 'Ativo', 5000, 100, 350, 35, 4]])
const pairsFile = () => sheet('Relatório Vendas por publicidade', [
  ['Desde', 'Até', 'Campanha', 'Título do anúncio patrocinado', 'Número do anúncio patrocinado', 'Status do anúncio patrocinado', 'Título do anúncio vendido', 'Número do anúncio vendido', 'Vendas por publicidade (Diretas + Indiretas)', 'Receita (Moeda local)'],
  ...([[A, 2, 200], [B, 1, 100], [C, 1, 50]] as const).map(([sold, n, v]) => [...DAYS, 'Louças', TITLE[A], A, 'Ativo', TITLE[sold], sold, n, v])])

type Kind = 'sales' | 'ads' | 'pairs'
async function shop(kinds: Kind[] = ['sales', 'ads', 'pairs'], drop?: string) {
  const store = new MlStore({ stateFile: null })
  const planning = new PlanningStore({ stateFile: null, growthActionsFile: null })
  store.useCosts(() => planning.costBook({}))
  const files = { sales: () => salesFile(SALES, drop), ads: adsFile, pairs: pairsFile }
  for (const k of kinds) { const r = await store.commitReport(await files[k](), `${k}.xlsx`); assert.equal(r.ok, true, `${k}: ${JSON.stringify(r)}`) }
  return { store, planning, snap: () => store.getStateSnapshot() }
}
type Origin = { status: string; reason?: string; sides: Array<{ id: string; revenue: string; lost_revenue: string; orders: number }>; direct: Record<string, string>; ads: Record<string, string>; total: { revenue: string } }
const origin = (d: unknown) => buildSalesOrigin(d as OriginData, {}) as unknown as Origin
type Net = {
  status: string; reason?: string; steps: Array<{ id: string; amount: string | null; reason: string | null }>; pending: Array<{ id: string }>
  groups: Array<{ key: string; label: string; revenue: string; payout: string; contribution: string | null; ads_spend: string | null; ads_reason: string | null; after_ads: string | null }>
}
const net = (d: unknown, by: string, f?: string | string[]) => buildNetResult(d as CostData, { by, filters: readNetFilters(f) }) as unknown as Net
const amount = (n: Net, id: string) => n.steps.find((s) => s.id === id)?.amount
const sum = (list: Array<string | null>) => list.reduce((s, v) => s + Number(v), 0)

test('Publicidade e orgânica saem da marca de cada venda, e a cancelada sai das vendas', async () => {
  const o = origin((await shop()).snap())
  const side = (id: string) => o.sides.find((s) => s.id === id)!
  assert.equal(side('organica').revenue, '250.00')
  assert.equal(side('publicidade').revenue, '250.00')
  assert.equal(side('publicidade').lost_revenue, '100.00')
  // Total menos o declarado pelos Ads daria 500 − 350 = 150 de orgânica: errado, porque o declarado inclui a cancelada.
  assert.equal(o.ads.declared, '350.00')
  assert.equal(o.ads.acos_declared, '10.00')
  assert.equal(o.ads.acos_valid, '14.00')
})

test('Direta inclui outro anúncio do mesmo produto; indireta é outro produto', async () => {
  const { snap } = await shop()
  assert.deepEqual([...directPairs(snap())].map((r) => r.sold_id.replace(/\D/g, '')).sort(), [A, B].map((x) => x.replace(/\D/g, '')))
  const { direct } = origin(snap())
  assert.equal(direct.direct, '200.00')
  assert.equal(direct.indirect, '50.00')
  assert.equal(direct.unknown, '0.00')
  const flows = buildIndirectFlows(snap(), {}) as unknown as { items: Array<{ indirect: string; sold: Array<{ title: string }> }> }
  assert.deepEqual([flows.items[0].indirect, flows.items[0].sold[0].title], ['50.00', 'Prato fundo'])
})

test('Sem a coluna de publicidade a origem fica indisponível, nunca tudo orgânico', async () => {
  const { snap } = await shop(['sales'], 'Venda por publicidade')
  const o = origin(snap())
  assert.equal(o.status, 'unavailable')
  assert.match(o.reason!, /Venda por publicidade/)
  assert.equal(net(snap(), 'origem').groups[0].label, 'Não informado na planilha')
})

test('Cada base que falta tira só o próprio detalhe', async () => {
  const full = origin((await shop()).snap())
  const noPairs = origin((await shop(['sales', 'ads'])).snap())
  assert.deepEqual(noPairs.sides, full.sides)
  assert.deepEqual(noPairs.ads, full.ads)
  assert.equal(noPairs.direct.status, 'unavailable')
  const onlySales = await shop(['sales'])
  const o = origin(onlySales.snap())
  assert.deepEqual(o.sides, full.sides)
  assert.equal(o.ads.status, 'unavailable')
  assert.equal(amount(net(onlySales.snap(), 'origem'), 'ads'), null)
  const products = buildOriginProducts(onlySales.snap() as unknown as OriginData, {}) as unknown as { items: Array<{ ads_spend: string | null; direct: string | null }> }
  assert.ok(products.items.every((p) => p.ads_spend === null && p.direct === null))
  const onlyAds = await shop(['ads', 'pairs'])
  assert.equal(origin(onlyAds.snap()).status, 'unavailable')
  assert.equal(net(onlyAds.snap(), 'origem').status, 'unavailable')
  const cockpit = buildCockpit(onlyAds.snap(), {}) as unknown as { kpis: Record<string, unknown> }
  assert.equal(cockpit.kpis.organic_revenue, null)
})

test('Relatório de Ads sem vendas diretas e indiretas deixa a divisão sem dado, nunca zero', async () => {
  const { series } = buildCockpit((await shop()).snap(), { granularity: 'month' }) as unknown as { series: Array<Record<string, unknown>> }
  const march = series.find((row) => row.key === '2027-03')!
  assert.equal(march.attributed_orders, 4)
  assert.deepEqual([march.direct_orders, march.indirect_orders], [null, null])
  const noAds = buildCockpit((await shop(['sales'])).snap(), { granularity: 'month' }) as unknown as { series: Array<Record<string, unknown>> }
  assert.deepEqual([noAds.series[0].impressions, noAds.series[0].clicks, noAds.series[0].direct_orders], [null, null, null])
})

test('Taxa criada pela pessoa alcança só as vendas escolhidas e atualiza todas as telas', async () => {
  const { planning, snap } = await shop()
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  planning.saveRate('default_unit_cost_percent', '40', HISTORY_START)
  // 500 − 50 tarifa − 25 frete − 50 imposto − 200 custo = 175
  assert.equal(amount(net(snap(), 'entrega'), 'antes_ads'), '175.00')
  assert.ok(net(snap(), 'entrega').pending.some((p) => p.id === 'flex'))
  const flex = planning.saveExtraCost(null, { name: 'Entregador', basis: 'shipment', delivery: 'flex', value: '12' }, HISTORY_START)
  const n = net(snap(), 'entrega')
  assert.equal(amount(n, 'antes_ads'), '151.00') // dois envios Flex válidos
  assert.equal(amount(n, 'outros'), '-24.00')
  assert.ok(!n.pending.some((p) => p.id === 'flex'))
  const impact = buildCostImpact(snap() as unknown as CostData, {}) as unknown as { ladder: Array<{ id: string; amount: string }> }
  assert.equal(impact.ladder.find((s) => s.id === 'antes_ads')?.amount, '151.00')
  planning.saveExtraCost(null, { name: 'Agência', basis: 'percent', origin: 'publicidade', value: '4' }, '2027-03-04')
  assert.equal(amount(net(snap(), 'entrega'), 'antes_ads'), '149.00') // só a venda por Ads do dia 4: 4% de 50
  planning.saveExtraCost(flex.entity_id, { value: '20' }, HISTORY_START)
  assert.equal(amount(net(snap(), 'entrega'), 'antes_ads'), '133.00')
  planning.clearCost('extra_cost', flex.entity_id)
  assert.equal(amount(net(snap(), 'entrega'), 'antes_ads'), '173.00')
})

test('Taxa inválida é recusada', () => {
  const planning = new PlanningStore({ stateFile: null, growthActionsFile: null })
  for (const body of [{ name: '', basis: 'unit', value: '1' }, { name: 'x', basis: 'mes', value: '1' }, { name: 'x', basis: 'percent', value: '101' }, { name: 'x', basis: 'unit', value: '-1' }, { name: 'x', basis: 'unit', delivery: 'drone', value: '1' }]) {
    assert.throws(() => planning.saveExtraCost(null, body, HISTORY_START), Error, JSON.stringify(body))
  }
  assert.throws(() => planning.saveExtraCost('extra-sumiu', { value: '1' }, HISTORY_START))
  assert.equal(planning.costBook({}).extraCosts().length, 0)
})

test('Resultado líquido: os grupos somam o total em qualquer corte e o Ads só entra onde há relatório', async () => {
  const { planning, snap } = await shop()
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  planning.saveRate('default_unit_cost_percent', '40', HISTORY_START)
  for (const by of ['origem', 'mes', 'entrega', 'uf', 'loja', 'tipo_anuncio', 'comprador', 'produto']) {
    const n = net(snap(), by)
    assert.equal(sum(n.groups.map((g) => g.revenue)), 500, by)
    assert.equal(sum(n.groups.map((g) => g.payout)), 425, by)
    assert.equal(sum(n.groups.map((g) => g.contribution)), 175, by)
  }
  const byOrigin = net(snap(), 'origem')
  assert.deepEqual(byOrigin.groups.map((g) => [g.key, g.ads_spend]).sort(), [['organica', '0.00'], ['publicidade', '35.00']])
  const byUf = net(snap(), 'uf')
  assert.deepEqual(byUf.groups.map((g) => g.label), ['São Paulo', 'Bahia'])
  assert.ok(byUf.groups.every((g) => g.ads_spend === null && g.after_ads === null && g.ads_reason))
  const bahia = net(snap(), 'origem', ['uf:Bahia', 'entrega:full'])
  assert.equal(amount(bahia, 'venda'), '100.00')
  assert.equal(amount(bahia, 'ads'), null)
  assert.match(net(snap(), 'origem', 'uf:Acre').reason!, /filtros/)
  assert.throws(() => net(snap(), 'origem', 'cpf:000'))
  assert.throws(() => net(snap(), 'cpf'))
  assert.ok(!JSON.stringify(byUf).includes('Cidade X'))
})

test('Sem imposto e custo o líquido do Mercado Livre aparece e o lucro diz o que falta', async () => {
  const n = net((await shop()).snap(), 'entrega')
  assert.equal(n.status, 'unavailable_profit')
  assert.equal(amount(n, 'repasse'), '425.00')
  assert.equal(amount(n, 'antes_ads'), null)
  assert.deepEqual(n.pending.map((p) => p.id), ['imposto', 'custo', 'embalagem', 'flex', 'fixos'])
})

test('Qualidade dos dados mede coluna, cobertura e cruzamento sem acusar base que não foi importada', async () => {
  type Q = { status: string; checks: Array<{ id: string; status: string }>; bases: Array<{ kind: string; imported: boolean; columns: Array<{ name: string; used: boolean }>; personal_columns: number }> }
  const q = buildDataQuality((await shop()).snap()) as unknown as Q
  assert.ok(q.checks.every((c) => c.status === 'ok'), JSON.stringify(q.checks))
  const sales = q.bases.find((b) => b.kind === 'ml_sales')!
  assert.ok(sales.columns.find((c) => c.name.startsWith('Tarifas de envio'))!.used)
  assert.ok(sales.personal_columns > 0)
  assert.ok(!sales.columns.some((c) => c.name === 'CPF'))
  const alone = buildDataQuality((await shop(['sales'])).snap()) as unknown as Q
  assert.ok(!alone.checks.some((c) => c.id === 'gasto' || c.id === 'ads_vendas'))
  assert.equal(buildDataQuality(new MlStore({ stateFile: null }).getStateSnapshot()).status, 'unavailable')
})

test('Com a receita direta declarada pelo Ads, o par certo é achado mesmo com títulos diferentes', () => {
  const pair = (sold: string, revenue: number, title: string) => ({ period_start: DAYS[0], period_end: DAYS[1], campaign_name: 'Louças', sponsored_id: A, sponsored_title: 'Caneca azul', sold_id: sold, sold_title: title, revenue, orders: 1, same_listing: sold === A })
  const rows = [pair(A, 100, 'Caneca azul'), pair(B, 70, 'Caneca azul cerâmica'), pair(C, 30, 'Prato fundo')]
  const ads = [{ period_start: DAYS[0], campaign: 'Louças', ad_id: A, direct_revenue: 170 }]
  const found = directPairs({ adsSalesRows: rows, adsRows: ads } as unknown as OriginData)
  assert.deepEqual([...found].map((r) => r.sold_id), [A, B])
})

test('Fluxo de caixa: receita e resultado são do mesmo período escolhido, e sem vendas nada vira zero', async () => {
  const { store, planning } = await shop()
  planning.saveRate('effective_tax_rate_percent', '10', HISTORY_START)
  planning.saveRate('default_unit_cost_percent', '40', HISTORY_START)
  planning.saveExtraCost(null, { name: 'Entregador', basis: 'shipment', delivery: 'flex', value: '12' }, HISTORY_START)
  type Admin = { bottom_line: Record<string, string | null>; operational_flow: { totals: Record<string, string | number | null> }; cost_coverage: Record<string, unknown> }
  const a = store.getAdminOverview({ periodFrom: '2027-03-03', periodTo: '2027-03-06', planningStore: planning, companyProfile: {} }) as unknown as Admin
  assert.deepEqual([a.bottom_line.gross_revenue, a.bottom_line.net_revenue, a.operational_flow.totals.orders_count], ['400.00', '400.00', 4])
  const t = a.operational_flow.totals
  assert.equal(Number(t.inflow) - Number(t.cogs) - Number(t.fees) - Number(t.shipping) - Number(t.tax) + Number(t.other_net), Number(t.contribution_before_ads))
  assert.equal(a.cost_coverage.coverage_percent, '0.00') // custo padrão não é custo cadastrado
  const onlyAds = await shop(['ads'])
  const b = onlyAds.store.getAdminOverview({ periodFrom: DAYS[0], periodTo: DAYS[1], planningStore: onlyAds.planning, companyProfile: {} }) as unknown as Admin
  assert.deepEqual([b.bottom_line.net_revenue, b.operational_flow.totals.orders_count, b.cost_coverage.skus_total, b.cost_coverage.revenue_without_known_cost], [null, null, null, null])
})
