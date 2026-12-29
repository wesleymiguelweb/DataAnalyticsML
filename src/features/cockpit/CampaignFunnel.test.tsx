import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CampaignFunnel } from './CampaignFunnel'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
afterEach(() => { cleanup(); apiMock.mockReset() })

// Campanhas inventadas para o teste.
const rates = { impressions: 1000, clicks: 100, orders: 10, spend: '50.00', attributed_revenue: '500.00', ctr_percent: '10.000', cpc: '0.50', conversion_percent: '10.00', cost_per_order: '5.00', ticket: '50.00', roas: '10.00', max_cost_per_order: '8.00', limit_used_pct: '62.50', cost_status: 'cabe' }
const part = (id: string, bar_pct: number) => ({ id, label: id, change_pct: '0.00', bar_pct })
const FUNNEL = {
  status: 'ok', period: { from: '2027-03-01', to: '2027-03-14', days: 14 }, source: 'Relatório de campanha', account: rates,
  campaigns: [
    { ...rates, campaign: 'Louças', spend_share_pct: '60.00', target: '12.00', versus: { status: 'abaixo', gap_pct: '-40.00', main: 'conversao', parts: [part('conversao', -60), part('ticket', 5), part('cpc', -3)], text: 'Converte menos que o resto.' } },
    { ...rates, campaign: 'Nova', orders: 0, cost_per_order: null, ticket: null, max_cost_per_order: null, limit_used_pct: null, cost_status: 'sem_custo', spend_share_pct: '1.00', target: null, versus: { status: 'sem_dado', gap_pct: null, main: null, parts: [], text: 'Nenhum pedido no período.' } },
  ],
}
const mount = (onNavigate = vi.fn()) => { render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CampaignFunnel onNavigate={onNavigate} /></QueryClientProvider>); return onNavigate }

it('mostra onde a campanha perde, filtra e leva ao Plano de ajustes', async () => {
  apiMock.mockResolvedValue(FUNNEL)
  const go = mount()
  const row = (await screen.findByText('Louças')).closest('li')!
  expect(within(row).getByText('Perde')).toBeInTheDocument()
  expect(within(row).getByText('Converte menos que o resto.')).toBeInTheDocument()
  // Direção da barra também em texto, para não depender da cor.
  expect(within(row).getAllByText('pior que o resto da conta')).toHaveLength(2)
  const empty = screen.getByText('Nova').closest('li')!
  expect(within(empty).getAllByText('sem pedido')).toHaveLength(2)
  expect(within(empty).queryByText('R$ 0,00')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Perdem (1)' }))
  expect(screen.queryByText('Nova')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Plano de ajustes' }))
  expect(go).toHaveBeenCalledWith('ads-diagnosis')
})

it('sem relatório, diz o que falta', async () => {
  apiMock.mockResolvedValue({ status: 'unavailable', reason: 'Sem relatório de Ads no período escolhido.' })
  mount()
  expect(await screen.findByText('Sem relatório de Ads no período escolhido.')).toBeInTheDocument()
})
