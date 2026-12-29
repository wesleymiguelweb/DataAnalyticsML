import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SaleProblemsPanel } from './SaleProblemsView'

vi.mock('echarts-for-react', () => ({ default: () => null }))
afterEach(() => vi.unstubAllGlobals())

function show(payload: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SaleProblemsPanel /></QueryClientProvider>)
}

it('sem o relatório, diz qual planilha falta em vez de mostrar zero', async () => {
  show({ status: 'unavailable', reason: 'Importe o relatório "Vendas com problemas".' })
  expect(await screen.findByText('Motivos ainda não importados')).toBeInTheDocument()
})

it('marca o valor como parcial e a taxa por produto como mínima', async () => {
  show({
    status: 'ok', period: { from: '2026-11-01', to: '2026-11-30' }, headline: '10 vendas com problema', findings: ['Achado'],
    totals: { orders: 10, cancellations: 6, claims: 4, reputation_orders: 1, rate_pct: '5.00' },
    value: { status: 'partial', lost_amount: '120.00', matched_orders: 4, orders: 10, coverage_pct: '40.00', note: 'Pacote e pedido têm números diferentes.' },
    causes: [{ id: 'danificado', label: 'Chegou danificado', owner: 'loja', action: 'Reforce a embalagem.', orders: 10, share_pct: '100.00', lost_value: '120.00', reputation_orders: 1 }],
    months: [{ month: '2026-11', cancellations: 6, claims: 4, other: 0, rate_pct: '5.00' }],
    products: [{ title: 'Produto X', listing_ids: ['MLB1'], problem_orders: 10, matched_orders: 4, orders: 40, min_rate_pct: '10.00', above_account: true, reputation_orders: 1, main_cause: 'Chegou danificado' }],
    products_total: 1, how_to_read: [],
  })
  expect(await screen.findByText('Parcial: 4 de 10 vendas')).toBeInTheDocument()
  expect(screen.getByText(/≥ 10,0/)).toBeInTheDocument()
  expect(screen.getByText('Depende da loja')).toBeInTheDocument()
})
