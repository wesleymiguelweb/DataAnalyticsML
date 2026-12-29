import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CampaignSummaryRow } from './mlParsers'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-ajustes-'))
const file = path.join(dir, 'aj.json')
process.env.ADS_ADJUSTMENTS_FILE = file
const { buildAdjustmentPlan, cancelAdjustment, decide, fromJournal, listAdjustments, measure, saveAdjustment, saveGoal, symptomOf, targetStep, whyRoasMoved, windowOf } = await import('./adsTuning')
const { startTarget } = await import('./roasGoal')
const { MlStore } = await import('./mlStore')
const { shiftDay } = await import('./costs')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

const END = '2026-11-28'
const START = shiftDay(END, -27)
type Day = Partial<CampaignSummaryRow>
const row = (campaign: string, day: string, v: Day = {}): CampaignSummaryRow => ({
  batch_id: 'b', campaign, status: 'Ativa', daily_budget: 100, roas_target: 10, week_from: day, week_to: day, impressions: 1000, clicks: 20, spend: 40, revenue: 400, orders: 2,
  direct_orders: null, indirect_orders: null, direct_revenue: 300, indirect_revenue: 100, units: null, share_won: 20, share_lost_budget: 0, share_lost_rank: 80, share_top_search: null, shares_note: null, ...v,
} as CampaignSummaryRow)
/** 28 dias; `f` recebe o dia e o ciclo (0 = anterior, 1 = atual). */
const campaign = (name: string, f: (cycle: number) => Day = () => ({}), from = START, days = 28) => Array.from({ length: days }, (_, i) => row(name, shiftDay(from, i), f(i < 14 ? 0 : 1)))
type Plan = { status: string; reason?: string; headline: string; findings: string[]; totals: Record<string, string | number>; campaigns: Array<Record<string, any>>; adjustments: Array<Record<string, any>>; loose_limits: Array<Record<string, string>> }
const plan = (rows: CampaignSummaryRow[], opts = {}) => buildAdjustmentPlan(new MlStore({ stateFile: null }).getStateSnapshot(), rows, opts) as unknown as Plan
const one = (rows: CampaignSummaryRow[], name = 'A') => plan(rows).campaigns.find((c) => c.campaign === name)!

test('perda de impressões é ponderada pelas impressões disputadas, não média dos percentuais', () => {
  const w = windowOf([row('A', '2026-11-01', { impressions: 100, share_won: 10, share_lost_budget: 90, share_lost_rank: 0 }), row('A', '2026-11-02', { impressions: 900, share_won: 90, share_lost_budget: 0, share_lost_rank: 10 })], '2026-11-01', '2026-11-02')
  assert.equal(Math.round(w.lostBudget!), 45)
  assert.equal(Math.round(w.won!), 50)
  assert.equal(windowOf([row('A', '2026-11-01', { share_won: null })], '2026-11-01', '2026-11-01').lostBudget, null)
})

test('na meta e limitada pelo orçamento nos dois ciclos: aumenta 25%', () => {
  const c = one(campaign('A', () => ({ spend: 98, revenue: 1100, share_won: 60, share_lost_budget: 30, share_lost_rank: 10 })))
  assert.equal(c.code, 'ampliar')
  assert.deepEqual([c.change.kind, c.change.from, c.change.to], ['orcamento', '100.00', '125.00'])
  assert.ok(Number(c.required_margin_pct) > 8 && Number(c.required_margin_pct) < 10)
})

test('limite cheio com pouca perda por orçamento: aumenta, mas avisa que o ganho pode ser pequeno', () => {
  const c = one(campaign('A', () => ({ spend: 98, revenue: 1100, share_lost_budget: 3 })))
  assert.equal(c.code, 'ampliar')
  assert.match(c.reason, /ganho pode ser pequeno/)
  // Cheio só no ciclo atual: vale, com aviso, porque o orçamento do ciclo anterior não está no relatório.
  const now = one(campaign('A', (n) => (n ? { spend: 98, revenue: 1100 } : { revenue: 440 })))
  assert.equal(now.code, 'ampliar')
  assert.match(now.reason, /só encheu neste ciclo/)
})

test('perto da meta não mexe; 20% acima nos dois ciclos reduz a meta para vender mais', () => {
  assert.deepEqual([one(campaign('A', () => ({ daily_budget: 600, revenue: 440 }))).code, one(campaign('A', () => ({ revenue: 440 }))).change], ['na_meta', null])
  assert.equal(one(campaign('A', (n) => ({ revenue: n ? 520 : 440 }))).code, 'na_meta')
  const c = one(campaign('A', () => ({ daily_budget: 600, revenue: 520 })))
  // 30% acima: metade da distância, 15%.
  assert.deepEqual([c.code, c.change.kind, c.change.to], ['acima_da_meta', 'roas', '8.50'])
  assert.ok(c.checks.some((t: string) => t.includes('não protege')))
  assert.equal(one(campaign('A', () => ({ revenue: 640 }))).change.to, '8.00')
})

test('o passo da meta fica entre 10% e 20%, e o alvo nasce da margem', () => {
  assert.deepEqual([targetStep(8, 5), targetStep(3, 6), targetStep(11, 10), targetStep(7, 10)], [20, 20, 10, 15])
  // Margem de 25%: equilíbrio 4, alvo inicial de 4,5 a 5; margem mínima maior manda.
  assert.deepEqual(startTarget(4, null), { from: 4.5, to: 5 })
  assert.deepEqual(startTarget(4, 6), { from: 6, to: 6 })
  assert.deepEqual([startTarget(null, null), startTarget(4, Infinity), startTarget(Infinity, Infinity)], [null, null, null])
})

test('abaixo da meta por dois ciclos: reduz a meta se o objetivo é receita e contém se é margem', () => {
  const rows = campaign('Meta', () => ({ revenue: 240 }))
  assert.deepEqual([one(rows, 'Meta').code, one(rows, 'Meta').change.to], ['abaixo_receita', '8.00'])
  saveGoal({ campaign: 'Meta', goal: 'margem' })
  const c = one(rows, 'Meta')
  // Gasta 40 de 100: o corte parte do gasto real, senão não frearia nada. A meta nunca sobe.
  assert.deepEqual([c.code, c.change.kind, c.change.from, c.change.to], ['abaixo_margem', 'orcamento', '100.00', '32.00'])
  assert.match(c.reason, /não segura nada/)
  const full = one(campaign('Meta', () => ({ spend: 95, revenue: 570 })), 'Meta')
  assert.deepEqual([full.change.kind, full.change.to], ['orcamento', '76.00'])
  assert.throws(() => saveGoal({ campaign: 'Meta', goal: 'volume' }), /objetivo/)
})

test('abaixo da meta com o limite cheio: baixar a meta só encareceria o clique', () => {
  const c = one(campaign('A', () => ({ spend: 98, revenue: 600, share_lost_budget: 5 })))
  assert.deepEqual([c.code, c.change], ['limite_cheio', null])
  // ROAS de 6,12: com 20% de folga sobre o menor alvo (equilíbrio × 1,125), a margem teria de passar de 22,1%.
  assert.match(c.reason, /passar de 22,1%/)
})

test('abaixo da meta em um ciclo só: observa; poucos pedidos: não decide', () => {
  assert.equal(one(campaign('A', (n) => ({ revenue: n ? 200 : 440 }))).code, 'um_ciclo')
  assert.equal(one(campaign('A', (n) => ({ revenue: n ? 440 : 200 }))).code, 'recuperou')
  const few = one(campaign('A', () => ({ orders: 0.2, revenue: 200 })))
  assert.deepEqual([few.code, few.change], ['poucos_dados', null])
})

test('cliques sem pedido só viram diagnóstico quando a conta esperaria pelo menos 3 pedidos', () => {
  const others = campaign('B')
  assert.equal(one([...others, ...campaign('A', () => ({ orders: 0, revenue: 0 }))]).code, 'sem_venda')
  assert.equal(one([...others, ...campaign('A', () => ({ orders: 0, revenue: 0, clicks: 0.2 }))]).code, 'poucos_dados')
})

test('campanha que começou a aparecer há menos de dois ciclos espera', () => {
  const c = one([...campaign('B'), ...campaign('A', (n) => (n ? {} : { impressions: 0, clicks: 0, spend: 0, revenue: 0, orders: 0 }))])
  assert.equal(c.code, 'nova')
  assert.match(c.reason, /12\/12\/2026/)
})

test('com margem conhecida: contém quem dá prejuízo e não baixa a meta para abaixo do equilíbrio', () => {
  const w = (roas: number) => windowOf(campaign('A', () => ({ revenue: 40 * roas })).slice(0, 14), START, END)
  const base = { campaign: 'A', goal: 'receita' as const, budget: 100, target: 10, prevTarget: 10, prevBudget: 100, firstDay: null, prevStart: START, conversion: 0.1 }
  assert.equal(decide({ ...base, cur: w(6), prev: w(6), floor: 7, safe: 8 }).code, 'prejuizo')
  assert.equal(decide({ ...base, cur: w(6), prev: w(6), floor: 5, safe: 6.2 }).code, 'abaixo_sem_folga')
  // O retorno atual paga, mas a meta menor já não pagaria: fica onde está.
  assert.equal(decide({ ...base, cur: w(6), prev: w(6), floor: 5, safe: 5.8 }).code, 'no_minimo')
  assert.equal(decide({ ...base, cur: w(6), prev: w(6), floor: 4, safe: 4 }).code, 'abaixo_receita')
  assert.equal(decide({ ...base, cur: w(11), prev: w(11), floor: 9.5, safe: 9.5 }).code, 'na_meta')
  // ACOS máximo digitado: abaixo dele nos dois ciclos, conter; margem negativa: nenhuma meta resolve.
  assert.equal(decide({ ...base, cur: w(6), prev: w(6), floor: 4, safe: 8, limit: 8 }).code, 'acima_do_acos')
  assert.match(decide({ ...base, cur: w(8.5), prev: w(8.5), floor: 4, safe: 8, limit: 8 }).reason, /seu ACOS máximo exige/)
  assert.match(decide({ ...base, cur: w(6), prev: w(6), floor: Infinity, safe: Infinity }).reason, /nem antes dos Ads/)
  // Muito acima da meta, a redução para no menor alvo que a margem paga (equilíbrio 8 → 9).
  assert.deepEqual(decide({ ...base, cur: w(16), prev: w(16), floor: 8, safe: 8 }).change, { kind: 'roas', from: 10, to: 9, expected: 9 })
  const floorHit = decide({ ...base, cur: w(16), prev: w(16), floor: 9, safe: 9 })
  assert.deepEqual([floorHit.code, floorHit.change], ['no_minimo', null])
  assert.match(decide({ ...base, cur: w(16), prev: w(16), floor: 9, safe: Infinity }).reason, /não deixam a margem mínima/)
  assert.equal(decide({ ...base, cur: w(16), prev: w(16), floor: null, safe: null, failed: 8 }).code, 'ja_testado')
  // Limite cheio e abaixo da meta: com folga de margem, a meta é que está alta e o ajuste é no orçamento.
  const w2 = (roas: number) => windowOf(campaign('A', () => ({ spend: 95, revenue: 95 * roas })).slice(0, 14), START, END)
  assert.deepEqual(decide({ ...base, cur: w2(7), prev: w2(7), floor: 4, safe: 4 }).change, { kind: 'orcamento', from: 100, to: 125, expected: 7 })
  assert.equal(decide({ ...base, cur: w2(5), prev: w2(5), floor: 4, safe: 4 }).code, 'limite_cheio')
  assert.equal(decide({ ...base, cur: w2(9.2), prev: w2(9.2), floor: 9, safe: 9.5 }).code, 'sem_folga')
  const hopeless = decide({ ...base, cur: w(6), prev: w(6), floor: 30, safe: 30 })
  assert.deepEqual([hopeless.code, hopeless.change], ['sem_margem', null])
})

test('a queda do ROAS se divide em conversão, valor por pedido e CPC, e as partes fecham', () => {
  const rows = campaign('A', (n) => (n ? { orders: 1, revenue: 200 } : {}))
  const why = whyRoasMoved(windowOf(rows, START, shiftDay(START, 13)), windowOf(rows, shiftDay(START, 14), END))!
  assert.equal(why.main, 'conversao')
  assert.equal(Math.round(why.change_pct), -50)
  assert.ok(Math.abs(Math.exp(why.parts.reduce((t, p) => t + p.weight, 0)) - 0.5) < 1e-9)
})

test('relatório de período único não separa os ciclos: indisponível com motivo', () => {
  const p = plan([{ ...row('A', START), week_to: END }])
  assert.equal(p.status, 'unavailable')
  assert.match(p.reason!, /por dia ou por semana/)
  assert.equal(plan([]).status, 'unavailable')
})

test('o mesmo dia em dois arquivos conta uma vez, pela linha mais detalhada', () => {
  const daily = campaign('A')
  const c = one([...daily, { ...row('A', shiftDay(START, 14)), week_to: END, spend: 9999 }])
  assert.equal(c.current.spend, '560.00')
})

test('no mesmo ciclo só entra metade do gasto da conta; o resto fica para comparar', () => {
  const same = () => ({ revenue: 240 })
  const p = plan(['A', 'B', 'C', 'D'].flatMap((n) => campaign(n, same)))
  assert.deepEqual(p.campaigns.map((c) => c.wave), [1, 1, 2, 2])
  assert.deepEqual([p.totals.now, p.totals.next], [2, 2])
})

test('ajuste registrado bloqueia a campanha, confere com o relatório e não aceita outro em 14 dias', () => {
  const { saved } = saveAdjustment({ campaign: 'Obs', kind: 'roas', from: '10', to: '8,5', effective_date: '2026-11-20' })
  const c = one(campaign('Obs', () => ({ revenue: 240 })), 'Obs')
  assert.equal(c.code, 'em_observacao')
  assert.match(c.reason, /03\/12\/2026/)
  assert.match(c.mismatch, /relatório mostra/)
  assert.throws(() => saveAdjustment({ campaign: 'Obs', kind: 'orcamento', from: '100', to: '125', effective_date: '2026-11-25' }), /não podem ser medidos/)
  assert.equal(cancelAdjustment(saved.id), true)
  assert.equal(cancelAdjustment(saved.id), false)
  assert.equal(one(campaign('Obs', () => ({ revenue: 240 })), 'Obs').code, 'abaixo_receita')
  // O registro cancelado continua no arquivo.
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).adjustments.some((a: { id: string; canceled_at?: string }) => a.id === saved.id && a.canceled_at))
  for (const bad of [{}, { campaign: 'X', kind: 'roas', to: '8', effective_date: '2026-02-31' }, { campaign: 'X', kind: 'roas', to: '-1', effective_date: '2026-11-01' }, { campaign: 'X', kind: 'roas', from: '8', to: '8', effective_date: '2026-11-01' }]) assert.throws(() => saveAdjustment(bad))
})

test('medição desconta o que o resto da conta fez no mesmo intervalo', () => {
  // A conta inteira dobrou (sazonal). O ajuste na campanha T não acrescentou nada além disso.
  const twice = (n: number) => (n ? { spend: 80, revenue: 800, orders: 40 } : { orders: 20 })
  const more = (n: number) => (n ? { spend: 100, revenue: 1600, orders: 80 } : { orders: 20 })
  const adj = { id: 'x', campaign: 'T', kind: 'roas' as const, from: 10, to: 9, effective_date: shiftDay(START, 14), note: null, rule: null, created_at: '' }
  const ctx = (t: (n: number) => Day, breakEven: number | null) => ({
    rows: new Map([['T', campaign('T', t)], ['C', campaign('C', twice)]]), end: END, breakEven: () => breakEven, kept: 0.8, all: [adj],
  })
  const flat = measure(adj, ctx(twice, 20))
  assert.deepEqual([flat.verdict, Math.round(flat.revenueDelta!), flat.control], ['inconclusivo', 0, 1])
  const up = measure(adj, ctx(more, 20))
  assert.deepEqual([up.verdict, Math.round(up.revenueDelta!), Math.round(up.spendDelta!), up.marginalRoas], ['valeu', 11200, 280, 40])
  assert.equal(measure(adj, ctx(more, 2)).verdict, 'nao_valeu')
  const open = measure(adj, ctx(more, null))
  assert.deepEqual([open.verdict, open.requiredMargin!.toFixed(3)], ['sem_margem', '3.125'])
  assert.equal(measure(adj, { ...ctx(more, 20), end: shiftDay(END, -1) }).verdict, 'aguardando')
  assert.equal(measure({ ...adj, effective_date: shiftDay(START, 5) }, ctx(more, 20)).verdict, 'sem_dados')
})

test('ajuste que não valeu vira recomendação de voltar ao valor anterior', () => {
  const day = shiftDay(START, 14)
  const { saved } = saveAdjustment({ campaign: 'Volta', kind: 'orcamento', from: '100', to: '125', effective_date: day })
  const p = plan([...campaign('Volta', (n) => (n ? { daily_budget: 125, spend: 120, revenue: 150, orders: 10 } : { orders: 20 })), ...campaign('C', () => ({ orders: 20 }))])
  const c = p.campaigns.find((i) => i.campaign === 'Volta')!
  assert.deepEqual([c.code, c.change.from, c.change.to], ['desfazer', '125.00', '100.00'])
  assert.equal(p.adjustments.find((a) => a.id === saved.id)!.measure.verdict, 'nao_valeu')
  // O orçamento do ciclo anterior é o de antes do ajuste.
  assert.equal(c.previous.budget_use_pct, '40.00')
  cancelAdjustment(saved.id)
})

test('ação aplicada no diário de Verba por marca também bloqueia a campanha', () => {
  const journal = fromJournal([
    { action_id: 'ba-1', campaign: 'A', kind: 'pausar', amount: null, note: null, effective_date: '2026-11-25', status: 'aplicada', created_at: '' },
    { action_id: 'ba-2', campaign: 'A', kind: 'roas', amount: '9', note: null, effective_date: '2026-11-26', status: 'planejada', created_at: '' },
  ])
  assert.equal(journal.length, 1)
  const p = plan(campaign('A'), { journal })
  assert.equal(p.campaigns[0].code, 'em_observacao')
  assert.equal(listAdjustments().some((a) => a.id === 'ba-1'), false)
})

test('limite muito acima do gasto entra na lista, sem mexer em campanha nova', () => {
  const p = plan([...campaign('Folga', () => ({ daily_budget: 600 })), ...campaign('Nova', () => ({ daily_budget: 600 }), shiftDay(START, 14), 14)])
  assert.deepEqual(p.loose_limits.map((l) => [l.campaign, l.suggested]), [['Folga', '120.00']])
})

test('sintoma compara com a própria campanha e cala quando há poucos cliques', () => {
  const w = (from: string, n: number, v: Day) => windowOf(Array.from({ length: n }, (_, i) => row('A', shiftDay(from, i), v)), from, shiftDay(from, n - 1))
  const past = w('2026-10-01', 30, {})
  const cur = (v: Day) => symptomOf(w('2026-11-01', 14, v), past).id
  assert.equal(cur({}), 'nenhum')
  assert.equal(cur({ orders: 0.5, revenue: 100 }), 'conversao')
  assert.equal(cur({ spend: 60 }), 'clique')
  assert.equal(cur({ impressions: 2000 }), 'procura')
  assert.equal(cur({ revenue: 200 }), 'ticket')
  assert.equal(cur({ clicks: 1, orders: 0, revenue: 0 }), 'sem_dado')
  assert.equal(symptomOf(w('2026-11-01', 14, {}), w('2026-10-20', 10, {})).id, 'sem_dado')
})
test('conter não desce abaixo do orçamento que ainda compra dez pedidos por ciclo', () => {
  // R$ 40 por pedido: 10 pedidos em 14 dias pedem R$ 29 por dia; o corte de 20% em R$ 32 daria R$ 26.
  saveGoal({ campaign: 'Piso', goal: 'margem' })
  const c = one(campaign('Piso', () => ({ daily_budget: 32, spend: 31, revenue: 150, orders: 0.775 })), 'Piso')
  assert.deepEqual([c.code, c.change.kind, c.change.to], ['abaixo_margem', 'orcamento', '29.00'])
})
