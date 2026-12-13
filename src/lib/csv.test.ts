import { describe, expect, it } from 'vitest'
import { csvCell } from './csv'

describe('csvCell', () => {
  it('neutraliza fórmula de planilha, mesmo depois de espaço ou caractere de controle', () => {
    for (const text of ['=SOMA(A1:A9)', '+55 11 99999', '@cmd', '  =1+1', '\t=1', '\u0001@x', '-2+3']) {
      expect(csvCell(text), JSON.stringify(text)).toBe(`"'${text.replaceAll('"', '""')}"`)
    }
  })

  it('não mexe em texto comum, escapa aspas e trata ausente como vazio (não zero)', () => {
    expect(csvCell('Rofer [A]')).toBe('"Rofer [A]"')
    expect(csvCell('ele disse "oi"')).toBe('"ele disse ""oi"""')
    expect(csvCell(null)).toBe('""')
    expect(csvCell(undefined)).toBe('""')
  })

  it('escreve número no formato pt-BR, sem separador de milhar', () => {
    expect(csvCell(1234.5)).toBe('"1234,5"')
  })
})
