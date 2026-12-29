import { describe, expect, it } from 'vitest'
import { isEmptyOption, tidyOption } from './chartLayout'

type Any = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const dual = { legend: { bottom: 0 }, xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: [{ type: 'value', splitLine: { x: 1 } }, { type: 'value' }], series: [{ name: 'Vendas', type: 'bar', data: [1, 2] }, { name: 'Conversão', type: 'line', smooth: 0.3, yAxisIndex: 1, data: [3, 4] }] }

describe('chartLayout', () => {
  it('dois eixos viram dois quadros alinhados, cada um com título, sem mudar os dados', () => {
    const o = tidyOption(dual) as Any
    expect(o.grid).toHaveLength(2)
    expect(o.grid[0].left).toBe(o.grid[1].left)
    expect(o.title.map((t: Any) => t.text)).toEqual(['Vendas', 'Conversão'])
    expect(o.series.map((s: Any) => [s.xAxisIndex, s.yAxisIndex ?? 0, s.data])).toEqual([[0, 0, [1, 2]], [1, 1, [3, 4]]])
    expect(o.yAxis.every((y: Any) => y.position === 'left')).toBe(true)
    expect(o.legend.show).toBe(false)
  })
  it('com duas séries em cima, a legenda continua e não repete a de baixo', () => {
    const o = tidyOption({ ...dual, series: [...dual.series, { name: 'Lucro', type: 'bar', data: [1, 1] }] }) as Any
    expect(o.legend.data).toEqual(['Vendas', 'Lucro'])
    expect(o.title).toHaveLength(1)
  })
  it('gráfico de um eixo só perde a curva suavizada e ganha rótulos que não se cobrem', () => {
    const o = tidyOption({ xAxis: { type: 'category', data: ['jan/26'] }, yAxis: { type: 'value' }, series: [{ type: 'line', smooth: true, data: [1] }] }) as Any
    expect(o.series[0].smooth).toBe(false)
    expect(o.xAxis.axisLabel.hideOverlap).toBe(true)
    expect(o.grid).toBeUndefined()
  })
  it('mês pode ser pulado; nome de etapa nunca some', () => {
    const labels = (data: string[]) => (tidyOption({ xAxis: { type: 'category', data }, yAxis: { type: 'value' }, series: [{ type: 'bar', data: [1, 2] }] }) as Any).xAxis.axisLabel?.hideOverlap
    expect(labels(['nov/26', 'dez/26'])).toBe(true)
    expect(labels(['Frete', 'Tarifa'])).toBeUndefined()
  })
  it('vazio é ausência de valor, não zero; outros tipos de gráfico não são julgados', () => {
    const bar = (data: unknown[]) => ({ series: [{ type: 'bar', data }] })
    expect(isEmptyOption(bar([null, { value: null }]))).toBe(true)
    expect(isEmptyOption(bar([]))).toBe(true)
    expect(isEmptyOption(bar([null, 0]))).toBe(false)
    expect(isEmptyOption({ series: [{ type: 'scatter', data: [[1, 2]] }] })).toBe(false)
    expect(isEmptyOption({ series: [{ type: 'gauge', data: [] }] })).toBe(false)
    expect(isEmptyOption({})).toBe(false)
  })
})
