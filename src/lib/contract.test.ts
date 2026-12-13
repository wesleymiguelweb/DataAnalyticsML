import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseContract } from './contract'

const schema = z.object({ coverage: z.object({ is_complete: z.boolean() }) })

describe('parseContract', () => {
  it('devolve o dado quando o formato confere', () => {
    expect(parseContract(schema, { coverage: { is_complete: false } }, 'a previsão')).toEqual({ coverage: { is_complete: false } })
  })

  it('explica em português qual campo divergiu, sem despejar o erro cru do Zod', () => {
    let message = ''
    try {
      parseContract(schema, { coverage: {} }, 'a previsão')
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('O servidor devolveu a previsão em formato inesperado (campo coverage.is_complete')
    expect(message).toContain('Atualize a página')
    expect(message).not.toContain('"code"')
    expect(message).not.toContain('invalid_type')
  })
})
