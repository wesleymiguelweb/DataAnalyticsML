import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StockView } from './StockView'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
afterEach(() => { cleanup(); apiMock.mockReset() })

// Produtos inventados para o teste.
const row = (sku: string, v: Record<string, unknown>) => ({ sku, title: `Produto ${sku}`, listings: 1, status: 'sem_estoque', units: 28, revenue: '1400.00', pace_per_day: '1.00', stock_now: null, counted: null, counted_on: null, source: null, sold_after: 0, days_left: null, days_min: null, days_max: null, runs_out_on: null, lost_revenue: null, buy_units: null, last_sale: '2027-03-28', bar_pct: null, ...v })
const RISK = {
  status: 'ok', headline: '1 produto acaba antes de a reposição chegar: R$ 250,00 em vendas em risco.', data_as_of: '2027-03-28', window: { from: '2027-03-01', to: '2027-03-28', days: 28 }, lead: { days: 14, informed: false }, lead_bar_pct: 32, rules: { cover_days: 30, min_units: 5 },
  totals: { skus: 2, informed: 1, informed_revenue_pct: '50.0', lost_revenue: '250.00', counts: { zerado: 0, repor_ja: 1, atencao: 0, folga: 0, poucas_vendas: 0, sem_estoque: 1 } },
  rows: [row('A', { status: 'repor_ja', stock_now: 5, counted: 8, counted_on: '2027-03-25', source: 'manual', sold_after: 3, days_left: '5.0', days_min: '4.0', days_max: '7.0', runs_out_on: '2027-04-02', lost_revenue: '250.00', buy_units: 39, bar_pct: 11 }), row('B', {})],
  page: 1, page_size: 25, filtered_total: 2, stopped: { status: 'ok', rows: [], backtest: null },
}
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StockView onNavigate={vi.fn()} /></QueryClientProvider>)
const sent = (path: string) => apiMock.mock.calls.filter(([p, o]) => p === path && o).map(([, o]) => JSON.parse(o.body))

it('mostra o que acaba antes da reposição e grava a contagem digitada', async () => {
  apiMock.mockImplementation((path: string) => Promise.resolve(path.includes('stock-risk') ? RISK : { saved: {} }))
  mount()
  expect(await screen.findByRole('heading', { name: /1 produto acaba antes/ })).toBeInTheDocument()
  const a = screen.getByText('Produto A').closest('li')!
  expect(within(a).getByRole('img', { name: 'Dura 5 dias; a reposição leva 14' })).toBeInTheDocument()
  expect(within(a).getByText(/3 vendidas depois/)).toBeInTheDocument()
  const b = screen.getByText('Produto B').closest('li')!
  // Sem estoque: pede a informação, não mostra zero.
  expect(within(b).getByLabelText(/Estoque de B/)).toHaveValue('')
  expect(within(b).getByText('Informe o estoque')).toBeInTheDocument()
  const field = within(b).getByLabelText(/Estoque de B/)
  fireEvent.change(field, { target: { value: '12' } })
  fireEvent.blur(field)
  await waitFor(() => expect(sent('/api/v1/management/stock')).toHaveLength(1))
  expect(sent('/api/v1/management/stock')[0]).toMatchObject({ sku: 'B', quantity: '12' })
})

it('sair do campo sem mudar nada não grava', async () => {
  apiMock.mockResolvedValue(RISK)
  mount()
  fireEvent.blur(await screen.findByLabelText(/Estoque de A/))
  expect(sent('/api/v1/management/stock')).toHaveLength(0)
})

it('colar da planilha mostra as linhas recusadas', async () => {
  apiMock.mockImplementation((path: string) => Promise.resolve(path.endsWith('/paste') ? { saved: 1, rejected: [{ line: 2, text: 'X\t3', reason: 'SKU não encontrado nas vendas nem no cadastro.' }] } : RISK))
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Colar da planilha' }))
  fireEvent.change(screen.getByRole('textbox', { name: /Cole duas colunas/ }), { target: { value: 'A\t10\nX\t3' } })
  fireEvent.click(screen.getByRole('button', { name: 'Gravar estoque' }))
  expect(await screen.findByText('1 produto gravado.')).toBeInTheDocument()
  expect(screen.getByText(/Linha 2 .*SKU não encontrado/)).toBeInTheDocument()
})
