import { describe, expect, it } from 'vitest'
import { salesPresets } from './presets'

describe('atalhos de período a partir da última venda', () => {
  it('cobrem as janelas da rotina: dia, semana fechada, 7, 30, 60 e 90 dias e os meses', () => {
    const presets = salesPresets('2026-12-09') // quarta-feira
    const byLabel = Object.fromEntries(presets.map((p) => [p.label, [p.from, p.to]]))
    expect(byLabel['Dia da última venda']).toEqual(['2026-12-09', '2026-12-09'])
    expect(byLabel['Última semana fechada (segunda a domingo)']).toEqual(['2026-11-30', '2026-12-06'])
    expect(byLabel['Últimos 7 dias']).toEqual(['2026-12-03', '2026-12-09'])
    expect(byLabel['Últimos 30 dias']).toEqual(['2026-11-10', '2026-12-09'])
    expect(byLabel['Últimos 60 dias']).toEqual(['2026-10-11', '2026-12-09'])
    expect(byLabel['Últimos 90 dias']).toEqual(['2026-09-11', '2026-12-09'])
    expect(byLabel['Mês anterior (nov/2026)']).toEqual(['2026-11-01', '2026-11-30'])
  })

  it('num domingo, a semana fechada termina nele mesmo', () => {
    const week = salesPresets('2026-12-06').find((p) => p.label.startsWith('Última semana'))
    expect([week?.from, week?.to]).toEqual(['2026-11-30', '2026-12-06'])
  })
})
