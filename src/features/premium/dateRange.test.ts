import { describe, expect, it } from 'vitest'
import {
  customRangeSchema, dayLabel, isIsoDay, monthCells, monthTitle, shiftMonth,
} from './dateRange'

describe('grade do calendário', () => {
  it('novembro de 2026 começa no domingo: seis espaços antes do dia 1, semana de segunda a domingo', () => {
    const cells = monthCells(2026, 10)
    expect(cells).toHaveLength(42)
    expect(cells.slice(0, 6)).toEqual([null, null, null, null, null, null])
    expect(cells[6]).toBe('2026-11-01')
    expect(cells[35]).toBe('2026-11-30')
    expect(cells[36]).toBeNull()
  })

  it('fevereiro de 2027 (28 dias, começa numa segunda) fecha em quatro semanas exatas', () => {
    const cells = monthCells(2027, 1)
    expect(cells).toHaveLength(28)
    expect(cells[0]).toBe('2027-02-01')
    expect(cells[27]).toBe('2027-02-28')
    expect(cells.every((cell) => cell !== null)).toBe(true)
  })

  it('mover o mês vira o ano nos dois sentidos', () => {
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 })
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 })
    expect(shiftMonth(2026, 5, 14)).toEqual({ year: 2027, month: 7 })
  })

  it('rótulos em português para leitor de tela', () => {
    expect(monthTitle(2026, 10)).toBe('novembro de 2026')
    expect(dayLabel('2026-11-10')).toContain('10 de novembro de 2026')
  })
})

describe('validação do recorte personalizado', () => {
  it('aceita início e fim em ordem', () => {
    const result = customRangeSchema.safeParse({ from: '2026-11-01', to: '2026-11-30' })
    expect(result.success).toBe(true)
  })

  it('reprova início depois do fim, marcando o campo final', () => {
    const result = customRangeSchema.safeParse({ from: '2026-11-20', to: '2026-11-01' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.join('.') === 'to')).toBe(true)
      expect(result.error.issues[0]?.message).toContain('posterior')
    }
  })

  it('reprova campo vazio e data que não existe no calendário', () => {
    expect(customRangeSchema.safeParse({ from: '', to: '2026-11-30' }).success).toBe(false)
    expect(customRangeSchema.safeParse({ from: '2026-11-01', to: '' }).success).toBe(false)
    expect(isIsoDay('2026-02-31')).toBe(false)
    expect(isIsoDay('2026-02-28')).toBe(true)
    expect(isIsoDay('01/11/2026')).toBe(false)
  })
})
