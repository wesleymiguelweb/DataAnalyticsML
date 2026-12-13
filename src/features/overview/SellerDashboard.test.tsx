import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SellerDashboard } from './SellerDashboard'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const payload = () => ({
  status: 'ok',
  month: '2026-12',
  months_available: ['2026-11', '2026-12'],
  brand: null,
  brands_available: ['Toyng'],
  campaign: null,
  campaigns_available: ['Toyng [A]', 'Toyng [B]'],
  period: { from: '2026-12-01', to: '2026-12-21' },
  data_as_of: '2026-12-21',
  calculated_at: '2026-12-12T12:00:00+00:00',
  kpis: { spend: '240.00', revenue: '1470.00', roas: '6.13', acos_pct: '16.33', clicks: '600.00', orders: '24.00' },
  bars: [
    { campaign: 'Toyng [A]', brand: 'Toyng', kind: 'own', spend: '150.00', revenue: '1200.00', roas: '8.00', clicks: '300.00', orders: '12.00', lost_budget_pct: '0.00', lost_rank_pct: '97.00' },
    { campaign: 'Toyng [B]', brand: 'Toyng', kind: 'own', spend: '90.00', revenue: '270.00', roas: '3.00', clicks: '300.00', orders: '12.00', lost_budget_pct: '0.00', lost_rank_pct: '96.00' },
  ],
  trend: [
    { from: '2026-11-02', to: '2026-11-08', spend: '70.00', revenue: '700.00', roas: '10.00' },
    { from: '2026-12-01', to: '2026-12-07', spend: '80.00', revenue: '490.00', roas: '6.13' },
  ],
  brands: [
    { brand: 'Toyng', spend: '240.00', revenue: '2670.00', roas: '11.13', acos_pct: '8.99', cap_amount: null, status: 'sem_regra' },
  ],
  sales_by_status: [
    { status_group: 'entregue', label: 'Entregue', recognized: true, orders: '30', items: 34, gross_revenue: '3100.00', avg_ticket: '103.33', share_pct: '75.0' },
    { status_group: 'cancelada', label: 'Cancelada', recognized: false, orders: '10', items: 11, gross_revenue: '720.00', avg_ticket: '72.00', share_pct: '25.0' },
  ],
  brands_note: 'As marcas (relatório por anúncio) e os indicadores do topo (relatório de campanha) vêm de duas exportações do Mercado Ads que não fecham neste mês: R$ 2.670,00 de receita contra R$ 1.470,00.',
  notes: ['Mês parcial: dados de Ads até 2026-12-21.'],
  source: 'Relatório de campanha agregado no servidor',
})

type Call = { url: string }

function mockFetch(calls: Call[]) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push({ url: String(url) })
    return new Response(JSON.stringify(payload()), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SellerDashboard (painel do vendedor)', () => {
  it('mostra KPIs, gráficos e tabela por marca vindos do servidor', async () => {
    mockFetch([])
    render(wrap(<SellerDashboard />))

    expect(await screen.findByRole('heading', { name: 'Painel do vendedor' })).toBeTruthy()
    expect((await screen.findAllByText('R$ 240,00')).length).toBeGreaterThan(0)
    expect(screen.getByText('R$ 1.470,00')).toBeTruthy()
    expect(screen.getByText('6,13x')).toBeTruthy()
    expect(screen.getByText('16,3%')).toBeTruthy()
    expect(screen.getAllByTestId('chart')).toHaveLength(2)
    expect(screen.getAllByText('Toyng').length).toBeGreaterThan(0)
    expect(screen.getByText('Sem verba')).toBeTruthy()
    // Duas fontes que não fecham: a tela diz isso em vez de mostrar dois ROAS sem explicação.
    expect(screen.getByRole('note').textContent).toContain('não fecham neste mês')
    // Cada gráfico tem descrição acessível (o canvas não é lido por leitor de tela).
    expect(screen.getByRole('img', { name: 'Gráfico de gasto e receita atribuída por campanha no mês' })).toBeTruthy()
    expect(screen.getByText('Vendas por status')).toBeTruthy()
    expect(screen.getByText('Entregue')).toBeTruthy()
    expect(screen.getByText(/· receita reconhecida/)).toBeTruthy()
    expect(screen.getByText(/· fora da receita reconhecida/)).toBeTruthy()
    expect(screen.getByText('R$ 3.100,00')).toBeTruthy()
    expect(screen.getByText(/dados até 21\/12\/2026/)).toBeTruthy()
  })

  it('filtros de mês e marca entram na consulta', async () => {
    const calls = mockFetch([])
    render(wrap(<SellerDashboard />))
    await screen.findAllByText('R$ 240,00')

    await userEvent.selectOptions(screen.getByLabelText('Mês do painel'), '2026-11')
    await waitFor(() => expect(calls.some((call) => call.url.includes('month=2026-11'))).toBe(true))

    await userEvent.selectOptions(screen.getByLabelText('Marca do painel'), 'Toyng')
    await waitFor(() => expect(calls.some((call) => call.url.includes('brand=Toyng'))).toBe(true))
  })
})
