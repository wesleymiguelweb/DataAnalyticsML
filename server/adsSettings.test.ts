import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ads-settings-'))
process.env.ADS_ADJUSTMENTS_FILE = path.join(dir, 'aj.json')
process.env.CPC_CONFIG_FILE = path.join(dir, 'cpc.json')
process.env.PLANNING_STATE_FILE = path.join(dir, 'plan.json')
process.env.BUDGET_STATE_FILE = path.join(dir, 'bud.json')
process.env.ADS_SETTINGS_FILE = path.join(dir, 'ads.json')
process.env.ADS_CHECKLIST_FILE = path.join(dir, 'ck.json')
const { AdsSettingsStore, ACCOUNT_LIMIT } = await import('./adsSettings')
const { buildBrandGroups, buildListingBrands, readBrandSheet } = await import('./adsSettingsApi')
const { brandResolver } = await import('./brands')
const { BudgetStore } = await import('./mlAnalytics')
const { MlStore } = await import('./mlStore')
const { PlanningStore } = await import('./planningStore')
const { duringRequest, stateChanged, subscribeState } = await import('./stateEvents')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const file = () => path.join(dir, `s-${Math.random().toString(36).slice(2)}.json`)
const none = () => new Set<string>()
type Any = any
/** Loja sintética: duas campanhas com marca no nome e uma mista, um mês inteiro coberto por dia. */
function shop(settings: InstanceType<typeof AdsSettingsStore>, names = ['Alfa [A]', 'Beta [B]', 'Mista']) {
  const store = new MlStore({ stateFile: null }) as Any
  for (let d = 1; d <= 30; d += 1) {
    const day = `2027-04-${String(d).padStart(2, '0')}`
    names.forEach((campaign, i) => {
      store.adsRows.push({ batch_id: `b-${campaign}`, period_start: day, period_end: day, ad_id: `MLB${i + 1}`, title: `Anúncio ${i + 1}`, campaign, status: 'Ativa', impressions: 1000, clicks: 20, spend: 10 * (i + 1), attributed_revenue: 100 * (i + 1), total_orders: 2, direct_orders: 1, indirect_orders: 1, direct_revenue: 50, indirect_revenue: 50, units: 2 })
      store.salesLines.push({ batch_id: 'v', order_number: `${campaign}-${d}`, order_date: day, listing_id: `MLB${i + 1}`, sku: `SKU${i + 1}`, title: `Anúncio ${i + 1}`, status_norm: 'entregue', line_amount: 200 * (i + 1), units: 1, sale_fee: 20, ad_sale: false })
    })
  }
  store.useAdsSettings(() => settings.view())
  return store as InstanceType<typeof MlStore>
}

test('limite por campanha: grava, relê do disco, corrige e apaga sem virar zero', () => {
  const f = file()
  const settings = new AdsSettingsStore(f)
  const store = shop(settings)
  const row = (name: string) => (store.getAdsBudget('2027-04') as Any).rows.find((r: Any) => r.campaign === name)
  assert.equal(row('Alfa [A]').budget, null)
  assert.equal(row('Alfa [A]').status, 'sem_verba')
  settings.saveLimits('2027-04', [{ campaign: 'Alfa [A]', amount: '400,00' }, { campaign: 'Beta [B]', amount: '500' }])
  assert.deepEqual([row('Alfa [A]').budget, row('Alfa [A]').pct_used, row('Alfa [A]').status], ['400.00', '75.00', 'abaixo_do_ritmo'])
  assert.equal(row('Beta [B]').status, 'estourou')
  // Só parte das campanhas tem limite: o percentual compara o gasto delas (300 + 600), não o da conta (1.800).
  const partial = (store.getAdsBudget('2027-04') as Any).totals
  assert.deepEqual([partial.budget, partial.spend, partial.compared_spend, partial.pct_used, partial.limit_scope], ['900.00', '1800.00', '900.00', '100.00', 'campanhas_com_limite'])
  settings.saveLimits('2027-04', [{ campaign: ACCOUNT_LIMIT, amount: '2000' }])
  const totals = (store.getAdsBudget('2027-04') as Any).totals
  assert.deepEqual([totals.budget, totals.campaign_budget_sum, totals.account_budget], ['2000.00', '900.00', '2000.00'])
  // Outro mês não herda, e reabrir o app devolve o mesmo valor.
  assert.equal((store.getAdsBudget('2027-05') as Any).totals.budget, null)
  const again = new AdsSettingsStore(f)
  assert.equal(again.view().limits('2027-04').get('Alfa [A]')?.amount, '400.00')
  again.saveLimits('2027-04', [{ campaign: 'Alfa [A]', amount: '' }])
  assert.equal(new AdsSettingsStore(f).view().limits('2027-04').get('Alfa [A]')?.amount, null)
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf-8')).limits.length, 4)
  assert.throws(() => settings.saveLimits('2027-13', [{ campaign: 'x', amount: '1' }]), /Mês inválido/)
  assert.throws(() => settings.saveLimits('2027-04', [{ campaign: 'x', amount: '-5' }]), /positivo/)
})

test('marca: anúncio vence SKU, SKU vence campanha, duas marcas no mesmo nível não decidem', () => {
  const settings = new AdsSettingsStore(null)
  const store = shop(settings)
  const of = (id: string) => brandResolver(store.getStateSnapshot()).listing(id)
  assert.deepEqual([of('MLB1').brand, of('MLB1').origin, of('MLB3').origin], ['Alfa', 'nome_da_campanha', 'sem_marca'])
  settings.saveBrands([{ key_type: 'campaign', key: 'Mista', brand: 'beta' }])
  assert.deepEqual([of('MLB3').brand, of('MLB3').origin], ['Beta', 'campanha'])
  settings.saveBrands([{ key_type: 'sku', key: 'sku3', brand: 'Gama' }])
  assert.deepEqual([of('MLB3').brand, of('MLB3').origin], ['Gama', 'sku'])
  settings.saveBrands([{ key_type: 'listing', key: 'MLB3', brand: 'Alfa' }])
  assert.deepEqual([of('MLB3').brand, of('MLB3').origin], ['Alfa', 'anuncio'])
  settings.saveBrands([{ key_type: 'listing', key: 'MLB3', brand: '' }, { key_type: 'sku', key: 'SKU3', brand: null }])
  assert.equal(of('MLB3').brand, 'Beta')
  ;(store as Any).adsRows.push({ ...(store as Any).adsRows[0], ad_id: 'MLB2' })
  assert.deepEqual([of('MLB2').origin, of('MLB2').candidates], ['conflito', ['Alfa', 'Beta']])
  assert.throws(() => settings.saveBrands([{ key_type: 'listing', key: 'MLB1', brand: 'Sem marca' }]), /não é uma marca/)
  const pending = buildListingBrands(store.getStateSnapshot(), { month: '2027-04', status: 'pendentes', search: '', page: 1, pageSize: 10 })
  assert.deepEqual([pending.total, pending.rows[0].listing_id, pending.pending_revenue], [1, 'MLB2', '12000.00'])
})

test('agrupamento: sugere com evidência, troca a marca e não aceita corrente', () => {
  const settings = new AdsSettingsStore(null)
  const store = shop(settings)
  settings.saveBrands([{ key_type: 'listing', key: 'MLB1', brand: 'FABRICA ALFA' }])
  const group = () => buildBrandGroups(store.getStateSnapshot(), '2027-04').rows.find((r) => r.source === 'FABRICA ALFA')!
  assert.deepEqual([group().suggested, group().grouped_as], ['Alfa', null])
  settings.saveAliases([{ source: 'FABRICA ALFA', target_brand: 'Alfa' }])
  assert.equal(brandResolver(store.getStateSnapshot()).listing('MLB1').brand, 'Alfa')
  assert.equal(group().grouped_as, 'Alfa')
  assert.throws(() => settings.saveAliases([{ source: 'Alfa', target_brand: 'Beta' }]), /já conta como|marca final/)
  settings.saveAliases([{ source: 'FABRICA ALFA', target_brand: null }])
  assert.equal(brandResolver(store.getStateSnapshot()).listing('MLB1').brand, 'FABRICA ALFA')
})

test('planilha de marcas: acha o cabeçalho, ignora outras colunas e separa código com duas marcas', () => {
  const read = readBrandSheet([['Relatório'], ['Cliente', 'Marca', 'EAN', 'Anúncio'], ['Fulano', 'Alfa', '789.0', ''], ['x', 'Beta', '', 'MLB-10'], ['x', 'Gama', '55', ''], ['x', 'Alfa', '55', '']])
  assert.deepEqual(read.items, [{ key_type: 'sku', key: '789', brand: 'Alfa' }, { key_type: 'listing', key: '10', brand: 'Beta' }])
  assert.deepEqual([read.conflicts, read.brands], [1, ['Alfa', 'Beta']])
  assert.throws(() => readBrandSheet([['Produto', 'Preço'], ['a', 1]]), /precisa da coluna Marca/)
})

test('campanha renomeada: o histórico passa ao nome atual e volta como veio ao desmarcar', () => {
  const settings = new AdsSettingsStore(null)
  const store = shop(settings, ['Alfa antiga', 'Alfa [A]'])
  const batches = (name: string) => store.campaignNames().find((n) => n.name === name)?.batches ?? new Set<string>()
  const spend = () => Object.fromEntries((store.getAdsBudget('2027-04') as Any).rows.map((r: Any) => [r.campaign, r.spend]))
  assert.deepEqual(spend(), { 'Alfa [A]': '600.00', 'Alfa antiga': '300.00' })
  const result = settings.saveCampaign({ campaign: 'Alfa [A]', display_name: 'Alfa principal', campaign_type: 'rentabilidade', previous_names: ['Alfa antiga'] }, batches)
  store.renameCampaigns()
  assert.deepEqual(result.changed, ['nome', 'tipo', 'nomes_anteriores'])
  assert.deepEqual(spend(), { 'Alfa [A]': '900.00' })
  assert.equal((store.getAdsBudget('2027-04') as Any).rows[0].display_name, 'Alfa principal')
  assert.throws(() => settings.saveCampaign({ campaign: 'Alfa antiga', display_name: 'x' }, batches), /nome antigo/)
  settings.saveCampaign({ campaign: 'Alfa [A]', previous_names: [] }, batches)
  store.renameCampaigns()
  assert.deepEqual(spend(), { 'Alfa [A]': '600.00', 'Alfa antiga': '300.00' })
  assert.ok((store as Any).adsRows.every((r: Any) => !('campaign_raw' in r)))
})

test('duas campanhas no mesmo relatório não são uma renomeada, e erro não grava pela metade', () => {
  const settings = new AdsSettingsStore(null)
  const same = () => new Set(['lote-1'])
  assert.throws(() => settings.saveCampaign({ campaign: 'A', display_name: 'Novo', previous_names: ['B'] }, same), /campanhas diferentes/)
  assert.throws(() => settings.saveCampaign({ campaign: 'A', display_name: 'Novo', campaign_type: 'turbo' }, none), /Tipo de campanha/)
  assert.throws(() => settings.saveCampaign({ campaign: 'A', display_name: 'Novo', brand: 'sem marca' }, none), /não é uma marca/)
  assert.equal(settings.view().campaigns.names.size, 0)
})

test('metas e regras: corrigir guarda o valor anterior, arquivar tira da lista e persiste', () => {
  const f = file()
  const planning = new PlanningStore({ stateFile: f })
  const t = planning.createTarget({ metric_id: 'net_sales', period_start: '2027-04-01', period_end: '2027-04-30', target_value: '1000' })
  const g = planning.createGuardrail({ metric_id: 'acos', effective_from: '2027-04-01', min_value: '5' })
  assert.equal(planning.updateTarget(t.target_id, { target_value: '1500' })?.target_value, '1500.00')
  assert.throws(() => planning.updateTarget(t.target_id, { target_value: 'abc' }), /valor alvo/)
  planning.updateGuardrail(g.guardrail_id, { min_value: '7' })
  const again = new PlanningStore({ stateFile: f })
  assert.deepEqual([again.listTargets()[0].target_value, again.listTargets()[0].history?.[0].target_value], ['1500.00', '1000.00'])
  assert.equal(again.listGuardrails()[0].min_value, '7.00')
  assert.equal(again.archiveTarget(t.target_id), true)
  assert.equal(again.archiveTarget(t.target_id), false)
  assert.equal(new PlanningStore({ stateFile: f }).listTargets().length, 0)
})

test('envelopes: reenvio não repete, corrigir respeita o plano e arquivar mantém o razão', () => {
  const store = new BudgetStore({ stateFile: null })
  const a = store.createPool({ name: 'A', total_amount: '5000', idempotency_key: 'k1' })
  store.createPool({ name: 'B', total_amount: '900', idempotency_key: 'k2' })
  assert.equal(store.createPool({ name: 'A', total_amount: '5000', idempotency_key: 'k1' }).id, a.id)
  const plan = store.createPlan({ budget_pool_id: a.id, total_allocated: '3000', idempotency_key: 'p1' })
  assert.equal(store.createPlan({ budget_pool_id: a.id, total_allocated: '3000', idempotency_key: 'p1' }).id, plan.id)
  const x = store.allocate({ budget_plan_id: plan.id, campaign_id: 'X', amount: '1000', idempotency_key: 'c1' })
  store.allocate({ budget_plan_id: plan.id, campaign_id: 'Y', amount: '500', idempotency_key: 'c2' })
  for (let i = 0; i < 2; i += 1) store.transfer(x.id, { target_campaign_id: 'Y', amount: '100', idempotency_key: 't1' })
  assert.deepEqual(store.getAllocations(plan.id).map((i) => i.allocated_amount), ['900.00', '600.00'])
  assert.throws(() => store.updatePool(a.id, { total_amount: '2000' }), /plano vigente/)
  assert.equal(store.updatePool(a.id, { total_amount: '4000', name: 'A2' })?.total_amount, '4000.00')
  store.recordSpend({ campaign_allocation_id: x.id, amount: '10', idempotency_key: 's1' })
  assert.throws(() => store.removeAllocation(x.id), /gasto registrado/)
  assert.equal(store.archivePool(a.id), true)
  assert.deepEqual(store.getPools().map((p) => p.name), ['B'])
  assert.equal(store.getLedger(a.id)[0].entry_type, 'pool_archived')
})

test('aviso de gravação: marca a resposta de quem gravou e avisa as outras abas uma vez', async () => {
  const events: Array<string | null> = []
  const stop = subscribeState((e) => events.push(e.client))
  let marked = 0
  duringRequest('aba-1', () => { marked += 1 }, () => { stateChanged(); stateChanged() })
  await new Promise((resolve) => setTimeout(resolve, 90))
  stop()
  assert.equal(marked, 2)
  assert.deepEqual(events, ['aba-1'])
})

test('a recomendação de ROAS é uma só: CPC e diagnóstico repetem o Plano de ajustes, e as premissas mudam os três', async () => {
  const { acosLimits, buildCpcControl, saveAcosTargets, saveAdsAssumptions } = await import('./mlAnalytics')
  const store = new MlStore({ stateFile: null }) as Any
  for (let i = 0; i < 28; i += 1) {
    const day = `2027-06-${String(i + 1).padStart(2, '0')}`
    store.campaignSummaryRows.push({ batch_id: 'c', campaign: 'Gama', status: 'Ativa', daily_budget: 100, roas_target: 20, week_from: day, week_to: day, impressions: 1000, clicks: 40, spend: 40, revenue: 400, orders: 3, direct_orders: null, indirect_orders: null, direct_revenue: null, indirect_revenue: null, units: null, share_won: 20, share_lost_budget: 0, share_lost_rank: 80, share_top_search: null, shares_note: null })
  }
  const read = () => {
    const plan = store.getAdjustmentPlan() as Any
    const cpc = buildCpcControl(store.getStateSnapshot(), { month: '2027-06' }, plan) as Any
    return { item: plan.campaigns[0], goal: plan.roas_goal.current, cpc: cpc.campaigns[0], account: cpc.roas_goal, diagnosis: (store.getCampaignDiagnosis(4) as Any).campaigns[0] }
  }
  const before = read()
  assert.deepEqual([before.goal.gap_pct, before.account.gap_pct, before.cpc.roas_gap_pct, before.diagnosis.roas_gap_pct], ['-50.00', '-50.00', '-50.00', '-50.00'])
  assert.equal(before.item.code, 'abaixo_receita')
  assert.deepEqual([before.cpc.recommendation.label, before.cpc.recommendation.suggested_roas_target], [before.item.title, before.item.change.to])
  assert.ok(before.diagnosis.action.includes(before.item.title))
  // Sem declaração, o ACOS digitado vale inteiro: 8% exige ROAS 12,5, e o real é 10.
  assert.equal(acosLimits().newSalesPct, 100)
  saveAcosTargets([{ scope: 'conta', acos_max_pct: '8' }])
  const after = read()
  assert.deepEqual([after.item.code, after.item.acos_limit_roas, after.cpc.acos_max, after.cpc.recommendation.code], ['acima_do_acos', '12.50', '8.00', 'acima_do_acos'])
  saveAcosTargets([{ scope: 'conta', acos_max_pct: '16' }])
  assert.equal(read().item.code, 'abaixo_receita')
  saveAdsAssumptions({ incrementality_pct: '50' })
  assert.deepEqual([read().item.code, read().item.acos_limit_roas], ['acima_do_acos', '12.50'])
  saveAdsAssumptions({ incrementality_pct: null })
  saveAcosTargets([{ scope: 'conta', acos_max_pct: null }])
  assert.equal(read().item.code, 'abaixo_receita')
})

test('margem mínima digitada em Projeção ou em Configurações é a mesma e chega ao cálculo', async () => {
  const { SettingsStore } = await import('./settingsStore')
  const f = file()
  const settings = new SettingsStore(f)
  settings.saveRevenueGoal({ month: '2027-04', min_contribution_margin_pct: '25' })
  assert.equal(new PlanningStore({ stateFile: null }).costBook(settings.companyProfile).minMargin(), 25)
  settings.updateCompanyProfile({ min_margin_guardrail_percent: '10' })
  assert.deepEqual([settings.getMinMargin(), new SettingsStore(f).getMinMargin()], [10, 10])
  assert.deepEqual((JSON.parse(fs.readFileSync(f, 'utf-8')).goals.min_contribution_margin_pct as Any[]).map((g) => g.value), ['25.00', '10.00'])
})
