import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NextCyclePanel } from './NextCyclePanel'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
afterEach(() => { cleanup(); apiMock.mockReset() })
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NextCyclePanel /></QueryClientProvider>)

it('mostra a faixa, a chance de chegar ao objetivo e quem não dá para prever', async () => {
  const none = { low: null, high: null, expected: null, goal_chance_pct: null, profit_chance_pct: null, outlook: null, bar: { low: null, high: null, expected: null, goal: null } }
  apiMock.mockResolvedValue({
    status: 'ok', current: { from: '2027-03-01', to: '2027-03-14' }, next: { from: '2027-03-15', to: '2027-03-28' }, method: { label: 'média dos dois últimos ciclos' }, warning: 'O próximo ciclo tem Páscoa. A previsão não corrige isso.',
    backtest: { tests: 34, typical_error_pct: '18.0', low_ratio: '0.50', high_ratio: '1.40' },
    campaigns: [
      { campaign: 'Louças', status: 'ok', orders: 40, current: '9.00', goal: '12.00', expected: '8.50', low: '5.00', high: '13.00', goal_chance_pct: 14, profit_chance_pct: null, outlook: 'improvavel', bar: { low: 38, high: 100, expected: 65, goal: 92 } },
      { campaign: 'Rala', status: 'poucos_pedidos', orders: 3, current: '4.00', goal: '12.00', ...none },
    ],
  })
  mount()
  const row = (await screen.findByText('Louças')).closest('li')!
  expect(within(row).getByRole('img', { name: 'Entre 5,00x e 13,00x, mais provável 8,50x; objetivo 12,00x' })).toBeInTheDocument()
  expect(within(row).getByText('14% de chance de chegar a 12,00x')).toBeInTheDocument()
  expect(within(row).getByText(/falta custo ou imposto/)).toBeInTheDocument()
  expect(screen.getByText(/não dá para prever: Rala/)).toBeInTheDocument()
  expect(screen.getByText(/A previsão não corrige isso/)).toBeInTheDocument()
})

it('histórico curto vira motivo, não previsão', async () => {
  apiMock.mockResolvedValue({ status: 'insufficient_history', reason: 'São precisos 20 testes no passado para medir o erro; há 4.' })
  mount()
  expect(await screen.findByText(/há 4/)).toBeInTheDocument()
})
