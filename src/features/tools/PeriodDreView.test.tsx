import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PeriodDreView } from './PeriodDreView'
// Gerado pelo seed sintético de tests/test_brand_budget.py: vendas de 10/10 a 13/11, nenhum mês inteiro.
import DRE from './__fixtures__/period_dre_incomplete.json'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
vi.mock('echarts-for-react', () => ({ default: () => <div role="img" aria-label="gráfico" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('PeriodDreView', () => {
  it('marca períodos sem vendas completas, sem lucro nem variação, e detalha o período escolhido', async () => {
    apiMock.mockResolvedValue(DRE)
    render(wrap(<PeriodDreView onNavigate={vi.fn()} />))
    expect(await screen.findByText('Nenhum período tem vendas completas')).toBeInTheDocument()
    expect(screen.getByText(/Comparação indisponível/)).toBeInTheDocument()
    const table = screen.getByRole('table')
    expect(within(table).getAllByText('Incompletas')).toHaveLength(2)
    expect(within(table).getAllByText('indisponível')).toHaveLength(2)
    // O detalhe abre no último período; escolher outro na tabela troca a composição.
    expect(screen.getByRole('heading', { name: /Composição de 11\/26/ })).toBeInTheDocument()
    fireEvent.click(within(table).getByRole('button', { name: '10/26' }))
    expect(screen.getByRole('heading', { name: /Composição de 10\/26/ })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Composição de 10/26' })).toHaveTextContent('vendas incompletas')
  })
})
