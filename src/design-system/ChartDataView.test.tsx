import { act, render, screen, within } from '@testing-library/react'
import { useImperativeHandle, type Ref } from 'react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Chart } from './Chart'
import { type ChartTableData } from './ChartDataView'
import { setThemeMode } from '../lib/theme'

const received = vi.hoisted(() => ({ props: {} as Record<string, unknown>, resize: vi.fn() }))
vi.mock('echarts-for-react', () => ({
  default: function ChartCanvasMock(props: Record<string, unknown>) {
    received.props = props
    useImperativeHandle(props.ref as Ref<unknown>, () => ({ getEchartsInstance: () => ({ resize: received.resize }) }), [])
    return <div data-testid="chart-canvas" />
  },
}))

const data: ChartTableData = {
  caption: 'Receita e margem por data',
  columns: ['Data', 'Receita (BRL)', 'Margem (pontos percentuais)'],
  rows: [['31/12/2026', 'R$ 9.007.199.254.740.993,01', '7,20%'], ['01/01/2027', null, '0,00%']],
  description: 'Mesma fonte e mesmo período do gráfico.',
}

afterEach(() => {
  act(() => setThemeMode('light'))
  received.resize.mockClear()
  vi.unstubAllGlobals()
})

describe('Chart com alternativa tabular explícita', () => {
  it('não extrai dados de option nem acrescenta controles a gráficos sem alternativa declarada', () => {
    render(<Chart label="Cascata com séries de apoio" option={{ series: [{ data: [123] }] }} />)
    expect(screen.getByRole('img', { name: 'Cascata com séries de apoio' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.queryByText('123')).not.toBeInTheDocument()
  })

  it.each(['light', 'dark'] as const)('oferece tabela sem perder precisão, unidade, ano, nulo ou zero no tema %s', async (theme) => {
    act(() => setThemeMode(theme))
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<Chart label="Receita e margem" option={{}} dataTable={data} />)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))

    const table = screen.getByRole('table', { name: data.caption })
    expect(table.closest('[role="img"]')).toBeNull()
    expect(within(table).getByRole('columnheader', { name: 'Margem (pontos percentuais)' })).toBeInTheDocument()
    expect(within(table).getByRole('rowheader', { name: '31/12/2026' })).toBeInTheDocument()
    expect(within(table).getByRole('cell', { name: 'R$ 9.007.199.254.740.993,01' })).toBeInTheDocument()
    expect(within(table).getByRole('row', { name: '01/01/2027 Indisponível 0,00%' })).toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('permite selecionar abas com setas, Home/End, Enter e Space e foca o painel rolável', async () => {
    const user = userEvent.setup()
    render(<Chart label="Receita e margem" option={{}} dataTable={data} />)
    const chart = screen.getByRole('tab', { name: 'Gráfico' })
    const table = screen.getByRole('tab', { name: 'Tabela' })
    chart.focus()
    await user.keyboard('{ArrowRight}')
    expect(table).toHaveFocus()
    expect(table).toHaveAttribute('aria-selected', 'true')
    expect(chart).toHaveAttribute('tabindex', '-1')
    const panel = screen.getByRole('tabpanel', { name: 'Tabela' })
    expect(table).toHaveAttribute('aria-controls', panel.id)
    await user.tab()
    expect(panel).toHaveFocus()
    table.focus()
    await user.keyboard('{Home}')
    expect(chart).toHaveFocus()
    await user.keyboard('{End}')
    expect(table).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(chart).toHaveFocus()
    table.focus()
    await user.keyboard('{Enter}')
    expect(table).toHaveAttribute('aria-selected', 'true')
    chart.focus()
    await user.keyboard(' ')
    expect(chart).toHaveAttribute('aria-selected', 'true')
    await user.tab()
    expect(screen.getByRole('tabpanel', { name: 'Gráfico' })).toHaveFocus()
  })

  it('mantém a instância e as interações ao alternar, sem enviar dataTable ao ECharts', async () => {
    const onEvents = { click: vi.fn() }
    const option = { series: [{ data: [123] }] }
    render(<Chart label="Receita e margem" option={option} dataTable={data} onEvents={onEvents} />)
    const canvas = screen.getByTestId('chart-canvas')
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    expect(canvas).not.toBeVisible()
    await userEvent.click(screen.getByRole('tab', { name: 'Gráfico' }))
    expect(screen.getByTestId('chart-canvas')).toBe(canvas)
    expect(canvas).toBeVisible()
    expect(received.props.option).toBe(option)
    expect(received.props.onEvents).toBe(onEvents)
    expect(received.props).not.toHaveProperty('dataTable')
  })

  it('atualiza o recorte sem guardar valores anteriores e preserva máscaras sem ler dados auxiliares', async () => {
    const { rerender } = render(<Chart label="Receita e margem" option={{}} dataTable={data} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    rerender(<Chart label="Custos autorizados" option={{ series: [{ data: [{ value: 847362.99, privateDetail: 'não publicar' }] }] }}
      dataTable={{ caption: 'Custos autorizados', columns: ['Data', 'Custo (BRL)'], rows: [['02/01/2027', '••••••']] }} />)
    act(() => setThemeMode('dark'))
    const table = screen.getByRole('table', { name: 'Custos autorizados' })
    expect(within(table).getByRole('cell', { name: '••••••' })).toBeInTheDocument()
    expect(screen.queryByText('31/12/2026')).not.toBeInTheDocument()
    expect(table).not.toHaveTextContent('847362')
    expect(table).not.toHaveTextContent('não publicar')
    expect(screen.getByRole('tab', { name: 'Tabela' })).toHaveAttribute('aria-selected', 'true')
  })

  it('mostra o recorte vazio sem gerar linhas ou totais', async () => {
    render(<Chart label="Receita" option={{}} dataTable={{ ...data, rows: [] }} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(table).toHaveTextContent('Sem dados neste recorte.')
    expect(within(table).queryByText('0')).not.toBeInTheDocument()
  })

  it('trata títulos e células da fonte como texto, nunca como HTML executável', async () => {
    const content = '<img src=x onerror="alert(1)">'
    const { container } = render(<Chart label="Dados importados" option={{}} dataTable={{
      caption: content, columns: ['Origem', 'Valor'], rows: [[content, content]], description: content,
    }} />)
    await userEvent.click(screen.getByRole('tab', { name: 'Tabela' }))
    const table = screen.getByRole('table', { name: content })
    expect(within(table).getByRole('rowheader', { name: content })).toBeInTheDocument()
    expect(within(table).getByRole('cell', { name: content })).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('redimensiona ao reaparecer com tamanho válido e respeita autoResize=false', () => {
    let onResize: ResizeObserverCallback | undefined
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { onResize = callback }
      observe = observe
      disconnect = disconnect
    })
    const { rerender } = render(<Chart label="Receita" option={{}} dataTable={data} />)
    expect(observe).toHaveBeenCalledWith(screen.getByRole('img', { name: 'Receita' }))
    const report = (width: number) => onResize?.([{ contentRect: { width, height: 220 } } as ResizeObserverEntry], {} as ResizeObserver)
    act(() => report(0))
    expect(received.resize).not.toHaveBeenCalled()
    act(() => report(320))
    expect(received.resize).toHaveBeenCalledWith({ width: 'auto', height: 'auto' })
    rerender(<Chart label="Receita" option={{}} dataTable={data} autoResize={false} />)
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(observe).toHaveBeenCalledTimes(1)
  })
})
