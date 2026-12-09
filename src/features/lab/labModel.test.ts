import { beforeEach, describe, expect, it } from 'vitest'
import { addRecent, chartPlan, formatCell, loadSaved, removeSaved, saveQuery, loadRecent, type LabColumn } from './labModel'

const col = (name: string, kind: LabColumn['kind'], type = ''): LabColumn => ({ name, kind, type })

describe('formatCell: o número mostrado sai do texto decimal da API, sem passar por float', () => {
  it('dinheiro exato (DECIMAL chega como texto) mantém as casas e ganha vírgula', () => {
    expect(formatCell('150.30', col('v', 'number', 'DECIMAL(38,2)'))).toBe('150,30')
    expect(formatCell('1234567.80', col('v', 'number', 'DECIMAL(38,2)'))).toBe('1.234.567,80')
    expect(formatCell('-0.10', col('v', 'number', 'DECIMAL(18,2)'))).toBe('-0,10')
  })
  it('inteiro, inteiro grande em texto e razão (DOUBLE)', () => {
    expect(formatCell(1234, col('n', 'number', 'BIGINT'))).toBe('1.234')
    expect(formatCell('9007199254740993', col('n', 'number', 'HUGEINT'))).toBe('9.007.199.254.740.993')
    expect(formatCell(9.6923, col('r', 'number', 'DOUBLE'))).toBe('9,69')
    expect(formatCell(0.00431, col('r', 'number', 'DOUBLE'))).toBe('0,0043')
  })
  it('data, booleano, texto e ausente', () => {
    expect(formatCell('2026-12-09', col('d', 'date', 'DATE'))).toBe('09/12/2026')
    expect(formatCell(true, col('b', 'bool', 'BOOLEAN'))).toBe('sim')
    expect(formatCell(false, col('b', 'bool', 'BOOLEAN'))).toBe('não')
    expect(formatCell('entregue', col('s', 'text', 'VARCHAR'))).toBe('entregue')
    expect(formatCell(null, col('v', 'number', 'DECIMAL(18,2)'))).toBe('—')   // ausente nunca vira zero
  })
})

describe('chartPlan: gráfico só quando a forma do resultado pede', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, String(i * 10), i])
  it('data na primeira coluna e números nas demais: linha', () => {
    const plan = chartPlan([col('data', 'date'), col('v', 'number'), col('n', 'number')], rows(5))
    expect(plan).toMatchObject({ kind: 'line', x: 0, y: [1, 2] })
  })
  it('texto na primeira coluna: barras, até 40 categorias', () => {
    const data = Array.from({ length: 10 }, (_, i) => [`s${i}`, i])
    expect(chartPlan([col('status', 'text'), col('n', 'number')], data)).toMatchObject({ kind: 'bar', x: 0, y: [1] })
    expect(chartPlan([col('status', 'text'), col('n', 'number')], Array.from({ length: 41 }, (_, i) => [`s${i}`, i]))).toBeNull()
  })
  it('sem número, com uma linha só ou sem linhas: sem gráfico', () => {
    expect(chartPlan([col('a', 'text'), col('b', 'text')], [['x', 'y'], ['z', 'w']])).toBeNull()
    expect(chartPlan([col('data', 'date'), col('v', 'number')], rows(1))).toBeNull()
    expect(chartPlan([col('data', 'date'), col('v', 'number')], [])).toBeNull()
  })
})

describe('histórico e consultas salvas: guardados no navegador, sem quebrar se o armazenamento falhar', () => {
  beforeEach(() => localStorage.clear())

  it('recentes: sem repetição, mais novo primeiro, no máximo 15', () => {
    for (let i = 0; i < 20; i += 1) addRecent(`SELECT ${i}`)
    addRecent('SELECT 19')
    const recent = loadRecent()
    expect(recent).toHaveLength(15)
    expect(recent[0]).toBe('SELECT 19')
    expect(new Set(recent).size).toBe(15)
  })
  it('salvar, renomear pelo mesmo nome e remover', () => {
    saveQuery('Faturamento', 'SELECT 1')
    saveQuery('Faturamento', 'SELECT 2')
    saveQuery('Outra', 'SELECT 3')
    expect(loadSaved()).toEqual([{ name: 'Outra', sql: 'SELECT 3' }, { name: 'Faturamento', sql: 'SELECT 2' }])
    removeSaved('Outra')
    expect(loadSaved()).toEqual([{ name: 'Faturamento', sql: 'SELECT 2' }])
  })
  it('conteúdo inválido ou armazenamento indisponível vira lista vazia', () => {
    localStorage.setItem('lab:saved', '{não é json')
    expect(loadSaved()).toEqual([])
    localStorage.setItem('lab:recent', JSON.stringify([1, { a: 1 }, 'SELECT 1']))
    expect(loadRecent()).toEqual(['SELECT 1'])
    const original = Storage.prototype.getItem
    Storage.prototype.getItem = () => { throw new Error('bloqueado') }
    try {
      expect(loadRecent()).toEqual([])
      expect(() => addRecent('SELECT 1')).not.toThrow()
    } finally {
      Storage.prototype.getItem = original
    }
  })
})
