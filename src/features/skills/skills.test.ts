import { describe, expect, it } from 'vitest'
import { SKILLS, count, decimal, summarize } from './skills'

const skill = (id: string) => {
  const found = SKILLS.find((item) => item.id === id)
  if (!found) throw new Error(id)
  return found
}

describe('summarize', () => {
  it('dado ausente aparece como travessão, nunca como zero', () => {
    for (const id of ['sales-drop', 'growth', 'coordination']) {
      const result = summarize(skill(id), {})
      for (const finding of result.findings) expect(finding.value).toBe('—')
    }
  })

  it('zero real continua zero', () => {
    const result = summarize(skill('coordination'), { score: 0, total_orders: 0, cancellation_rate_percent: '0' })
    expect(result.findings.map((item) => item.value)).toEqual(['0', '0', '0,0%', '—'])
  })

  it('aceita número vindo da API sem quebrar o formatador decimal', () => {
    const result = summarize(skill('growth'), { kpis: { acos_percent: 4.1, attributed_revenue: '19113.02' } })
    expect(result.findings[0].value).toBe('R$ 19.113,02')
    expect(result.findings[1].value).toBe('4,1%')
  })

  it('ignora itens sem título em vez de mostrar "undefined"', () => {
    const result = summarize(skill('sales-drop'), { deviations: [{}, { title: 'Queda em SKU-1' }] })
    expect(result.actions).toEqual(['Queda em SKU-1'])
    expect(result.findings[1].value).toBe('2')
  })
})

describe('conversores', () => {
  it('count e decimal preservam ausência', () => {
    expect(count(undefined)).toBeNull()
    expect(count('')).toBeNull()
    expect(count('12')).toBe(12)
    expect(decimal(null)).toBeNull()
    expect(decimal(7.2)).toBe('7.2')
  })
})

describe('resultMeta', () => {
  it('aviso de registros demonstrativos marca o resultado como demonstração', () => {
    const result = summarize(skill('sales-drop'), {
      status: 'partial_actual',
      warnings: ['Registros demonstrativos em memória; não são dados confirmados pela API.'],
    })
    expect(result.status).toBe('demo')
  })

  it('sem pedidos publicados, "Pedidos" fica ausente em vez de 0', () => {
    const result = summarize(skill('coordination'), { status: 'unavailable', total_orders: 0, label: 'Indisponivel' })
    expect(result.status).toBe('unavailable')
    expect(result.findings[1].value).toBe('—')
    expect(result.actions).toEqual([])
  })
})
