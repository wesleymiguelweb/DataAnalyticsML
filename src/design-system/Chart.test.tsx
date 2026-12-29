import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Chart } from './Chart'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="canvas" /> }))

afterEach(cleanup)

describe('Chart', () => {
  it('entrega o gráfico dentro de uma imagem com descrição acessível', () => {
    render(<Chart label="Faturamento bruto por semana" option={{}} />)

    const image = screen.getByRole('img', { name: 'Faturamento bruto por semana' })
    expect(image).toContainElement(screen.getByTestId('canvas'))
  })

  it('sem nenhum valor, avisa em vez de desenhar um eixo vazio', () => {
    render(<Chart label="Vendas" option={{ series: [{ type: 'bar', data: [null, null] }] }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Sem dado no período')
    expect(screen.queryByTestId('canvas')).toBeNull()
  })

  it('é o único ponto que importa o ECharts: nenhuma tela desenha gráfico sem descrição', () => {
    const sources = import.meta.glob(
      ['/src/**/*.ts', '/src/**/*.tsx', '!/src/**/*.test.ts', '!/src/**/*.test.tsx', '!/src/design-system/Chart.tsx'],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>

    const offenders = Object.entries(sources)
      .filter(([, code]) => /from ['"]echarts-for-react['"]/.test(code))
      .map(([file]) => file)

    expect(Object.keys(sources).length).toBeGreaterThan(100)
    expect(offenders, 'use <Chart label="…"> de design-system/Chart em vez de importar o ECharts direto').toEqual([])
  })
})
