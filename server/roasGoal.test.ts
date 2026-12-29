import assert from 'node:assert/strict'
import test from 'node:test'
import { gapStatus, goalVersusMargin, roasGoal, roasLevers } from './roasGoal'

test('desvio da campanha e da conta: objetivo ponderado pelo gasto, nunca média simples', () => {
  const a = roasGoal([{ spend: 100, revenue: 800, target: 10 }])
  assert.deepEqual([a.objective, a.real, a.gap_pct, a.missing_revenue, a.status], ['10.00', '8.00', '-20.00', '200.00', 'abaixo'])
  // 900 gastos com meta 10 e 100 com meta 30: objetivo 12, não 20.
  const account = roasGoal([{ spend: 900, revenue: 9900, target: 10 }, { spend: 100, revenue: 600, target: 30 }])
  assert.deepEqual([account.objective, account.real, account.gap_pct], ['12.00', '10.50', '-12.50'])
  // Faltaram 1.500 no saldo, mas 2.400 na que ficou abaixo: a outra passou 900 e não paga a falta.
  assert.deepEqual([account.missing_revenue, account.below.campaigns, account.below.missing_revenue], ['1500.00', 1, '2400.00'])
})

test('campanha sem objetivo ou sem gasto fica fora e a cobertura diz quanto', () => {
  const g = roasGoal([{ spend: 300, revenue: 3600, target: 10 }, { spend: 100, revenue: 5000, target: null }, { spend: 0, revenue: 0, target: 50 }])
  assert.deepEqual([g.real, g.gap_pct, g.spend_covered_pct, g.campaigns, g.missing_revenue], ['12.00', '20.00', '75.00', 1, '-600.00'])
  const none = roasGoal([{ spend: 100, revenue: 500, target: null }])
  assert.deepEqual([none.objective, none.gap_pct, none.missing_revenue, none.status], [null, null, null, 'sem_objetivo'])
  assert.equal(roasGoal([]).spend_covered_pct, null)
  assert.deepEqual([gapStatus(0, 10), gapStatus(-10, 10), gapStatus(-10.01, 10)], ['acima', 'perto', 'abaixo'])
})

test('alavancas: cada fator sozinho leva o ROAS exatamente ao objetivo', () => {
  const w = { spend: 200, revenue: 3000, target: 20, clicks: 500, orders: 30 }
  const [conv, ticket, cpc] = roasLevers(w)!
  assert.deepEqual([conv.current, conv.needed, conv.change_pct], ['6.00', '8.00', '33.33'])
  const roas = (c: number, t: number, p: number) => ((c / 100) * t) / p
  assert.ok(Math.abs(roas(Number(conv.needed), Number(ticket.current), Number(cpc.current)) - 20) < 0.01)
  assert.ok(Math.abs(roas(Number(conv.current), Number(ticket.needed), Number(cpc.current)) - 20) < 0.01)
  assert.ok(Math.abs(roas(Number(conv.current), Number(ticket.current), Number(cpc.needed)) - 20) < 0.01)
  assert.equal(roasLevers({ ...w, orders: 9 }), null)
  assert.equal(roasLevers({ ...w, orders: null }), null)
  assert.equal(roasLevers({ ...w, target: 10 }), null)
})

test('bater a meta não é o mesmo que ter lucro', () => {
  assert.equal(goalVersusMargin(10, null, null).code, 'sem_custo')
  assert.equal(goalVersusMargin(4, 5, 8).code, 'prejuizo')
  assert.equal(goalVersusMargin(6, 5, 8).code, 'sem_reserva')
  assert.equal(goalVersusMargin(9, 5, 8).code, 'cobre')
  assert.equal(goalVersusMargin(9, Infinity, Infinity).code, 'prejuizo')
  assert.equal(goalVersusMargin(null, 5, 8).code, 'sem_objetivo')
})
