import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SkuPortfolioView } from './SkuPortfolioView'
import EMPTY from './__fixtures__/empty_portfolio.json'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('SkuPortfolioView sem análises cadastradas', () => {
  it('mostra um estado vazio com as saídas, não KPIs e curva ABC zerados', async () => {
    apiMock.mockResolvedValue(EMPTY)
    const onNavigate = vi.fn()
    const openCreate = vi.fn()
    render(wrap(<SkuPortfolioView openCreate={openCreate} onOpenAnalysis={() => {}} onNavigate={onNavigate} />))
    expect(await screen.findByText('Nenhuma análise de produto cadastrada')).toBeInTheDocument()
    expect(screen.queryByText('R$ 0,00')).not.toBeInTheDocument()
    expect(screen.queryByText('Curva ABC do portfólio')).not.toBeInTheDocument()
    expect(screen.queryByText('PRO')).not.toBeInTheDocument()  // não há plano pago
    await userEvent.click(screen.getByRole('button', { name: 'Ver ranking de SKUs das vendas' }))
    expect(onNavigate).toHaveBeenCalledWith('query')
    await userEvent.click(screen.getAllByRole('button', { name: /Nova análise/ }).at(-1)!)
    expect(openCreate).toHaveBeenCalled()
  })
})
