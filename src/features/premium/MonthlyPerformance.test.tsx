import type { ComponentProps } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PALETTES } from '../../lib/chartTheme'
import { setThemeMode } from '../../lib/theme'
import { MonthlyPerformance } from './MonthlyPerformance'

const chart = vi.hoisted(() => ({ option: {} as Record<string, unknown> }))
vi.mock('echarts-for-react', () => ({
  default: ({ option }: { option: Record<string, unknown> }) => {
    chart.option = option
    return <div data-testid="chart" />
  },
}))
type Source = ComponentProps<typeof MonthlyPerformance>['cockpit']
const row = (month: string, revenue: string | null, spend: string | null, currency: string | null = 'BRL'): Source['series'][number] => ({
  key: month, label: month, period_start: `${month}-01`, period_end: `${month}-28`,
  attributed_revenue: revenue, spend, currency,
})
const source = (series: Source['series'], extra: Partial<Source> = {}): Source => ({
  granularity: 'month', coverage_status: 'partial_actual', currency_code: 'BRL',
  period: { from: '2026-01-01', to: '2026-04-30' }, series, ...extra,
})
type Line = { name: string; connectNulls: boolean; showSymbol: boolean; itemStyle: { color: string }; data: Array<{ value: [number, number | null]; sourceIndex: number }> }
const lines = () => chart.option.series as Line[]
afterEach(() => { act(() => setThemeMode('light')) })

describe('MonthlyPerformance', () => {
  it('usa a mesma fonte no gráfico e na tabela, preserva null/zero e alterna séries por teclado', async () => {
    const user = userEvent.setup()
    render(<MonthlyPerformance cockpit={source([
      row('2026-01', '1234.567', '0.00'), row('2026-02', null, '10.05'), row('2026-03', '2000.00', null),
    ])} />)
    expect(screen.getByText(/01\/01\/2026 — 30\/04\/2026 · BRL/)).toBeInTheDocument()
    expect(lines().map((line) => line.data.map((point) => point.value[1]))).toEqual([[1234.567, null, 2000], [0, 10.05, null]])
    expect(lines().every((line) => !line.connectNulls && line.showSymbol)).toBe(true)
    const revenue = screen.getByRole('button', { name: 'Receita de Ads' })
    revenue.focus()
    await user.keyboard('{Enter}')
    expect(revenue).toHaveAttribute('aria-pressed', 'true')
    expect(lines().map((line) => line.name)).toEqual(['Receita de Ads'])
    const chartTab = screen.getByRole('tab', { name: 'Gráfico' })
    chartTab.focus()
    await user.keyboard('{ArrowRight}')
    const table = screen.getByRole('table')
    expect(within(table).getByText('R$ 1.234,57')).toBeInTheDocument()
    expect(within(table).getByText('Indisponível')).toBeInTheDocument()
    expect(within(table).queryByRole('columnheader', { name: 'Investimento' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ambas as séries' }))
    expect(within(table).getByText('R$ 0,00')).toBeInTheDocument()
    expect(within(table).getByText('R$ 10,05')).toBeInTheDocument()
  })

  it('interrompe meses omitidos sem criar valores, e mantém um único ponto visível', () => {
    const { rerender } = render(<MonthlyPerformance cockpit={source([row('2026-01', '25.00', null), row('2026-03', '50.00', null)])} />)
    expect(lines()[0].data.map((point) => point.value[1])).toEqual([25, null, 50])
    expect(lines()[0].data[1].sourceIndex).toBe(-1)
    rerender(<MonthlyPerformance cockpit={source([row('2026-01', '25.00', null)])} />)
    expect(screen.getByTestId('chart')).toBeInTheDocument()
    expect(lines()[0].data).toHaveLength(1)
    expect(lines()[0].showSymbol).toBe(true)
    expect(screen.getByText(/Um ponto isolado não forma tendência/)).toBeInTheDocument()
  })

  it.each([
    [source([row('2026-01', '25.00', '5.00', 'USD')]), 'US$ 25,00'],
    [source([row('2026-01', '25.00', '5.00')], { funnel: { mixed_currency: true } }), 'R$ 25,00'],
  ])('não desenha comparação com moeda conflitante ou mixed declarado', async (cockpit, value) => {
    render(<MonthlyPerformance cockpit={cockpit} />)
    expect(screen.getByText('Não comparo moedas diferentes')).toBeInTheDocument()
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    expect(screen.getByRole('table')).toHaveTextContent(value)
  })

  it('não assume BRL para moeda ausente nem converte ausência em zero', async () => {
    render(<MonthlyPerformance cockpit={source([row('2026-01', '25.00', null, null)])} />)
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    expect(screen.getByRole('table')).toHaveTextContent('25,00 (moeda não declarada)')
    expect(screen.getByRole('table')).toHaveTextContent('Indisponível')
    expect(screen.getByRole('table')).not.toHaveTextContent('R$ 25,00')
  })

  it('trata série vazia e seleção sem valores sem produzir um gráfico em branco', async () => {
    const { rerender } = render(<MonthlyPerformance cockpit={source([])} />)
    expect(screen.getByText('Série mensal indisponível')).toBeInTheDocument()
    expect(screen.queryByTestId('chart')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    expect(screen.getByText('Sem dados neste recorte.')).toBeInTheDocument()
    rerender(<MonthlyPerformance cockpit={source([row('2026-01', null, '3.00')])} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Gráfico' }))
    await userEvent.click(screen.getByRole('button', { name: 'Receita de Ads' }))
    expect(screen.getByText('Série mensal indisponível')).toBeInTheDocument()
  })

  it('acompanha os dois temas e escapa rótulos no tooltip usando o decimal da fonte', () => {
    const point = { ...row('2026-01', '9007199254740993.12', null), label: '<img src=x onerror=alert(1)>' }
    render(<MonthlyPerformance cockpit={source([point])} />)
    expect(lines()[0].itemStyle.color).toBe(PALETTES.light.blue)
    act(() => setThemeMode('dark'))
    expect(lines()[0].itemStyle.color).toBe(PALETTES.dark.blue)
    const tooltip = chart.option.tooltip as { formatter: (params: unknown) => string }
    const text = tooltip.formatter([{ data: { sourceIndex: 0 } }])
    expect(text).toContain('&lt;img')
    expect(text).not.toContain('<img')
    expect(text).toContain('R$ 9.007.199.254.740.993,12')
  })
})
