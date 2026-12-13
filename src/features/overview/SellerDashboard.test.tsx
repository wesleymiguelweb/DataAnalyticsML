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
  kpis: { spend: '240.00', revenue: '1470.00', roas: '6.13', acos_pct: '16.33', tacos_pct: '5.00', clicks: '600.00', orders: '24.00' },
  tacos: {
    tacos_pct: '5.00', basis: 'gross_traffic', basis_label: 'vendas brutas do Desempenho dos produtos',
    spend: '240.00', denominator: '4800.00',
    denominator_source: 'Desempenho dos produtos (Métricas › Exportar), vendas brutas do mês 2026-12',
    partial: false, note: 'TACOS sobre vendas brutas = gasto total de Ads ÷ vendas brutas do mês.',
  },
  prev_kpis: { month: '2026-11', spend: '70.00', revenue: '700.00', roas: '10.00', acos_pct: '10.00', tacos_pct: '4.00' },
  levels: [
    { level: 'account', label: 'Conta', name: 'Mês de 2026-12', detail: 'gasto total de Ads ÷ receita total', spend: '240.00', revenue: '4800.00', share_pct: null, share_label: null, source: 'Relatório de campanha (gasto) + Desempenho dos produtos (Métricas › Exportar), vendas brutas do mês 2026-12', period: { from: '2026-12-01', to: '2026-12-21' } },
    { level: 'brand', label: 'Marca líder', name: 'Toyng', detail: 'maior gasto no mês', spend: '240.00', revenue: '2670.00', share_pct: '100.00', share_label: 'das marcas', source: 'Relatório por anúncio (Mercado Ads › Relatórios), via verba por marca', period: { from: '2026-12-01', to: '2026-12-21' } },
    { level: 'campaign', label: 'Campanha líder', name: 'Toyng [A]', detail: 'maior gasto no mês', spend: '150.00', revenue: '1200.00', share_pct: '62.50', share_label: 'da conta', source: 'Relatório de campanha (Mercado Ads › Campanhas)', period: { from: '2026-12-01', to: '2026-12-21' } },
    { level: 'ad', label: 'Anúncio líder', name: 'Carrinho de compras infantil', detail: 'Toyng [A]', spend: '120.00', revenue: '900.00', share_pct: '50.00', share_label: 'dos anúncios', source: 'Relatório por anúncio (Mercado Ads › Relatórios › Anúncios patrocinados)', period: { from: '2026-12-01', to: '2026-12-21' } },
  ],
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

    expect(await screen.findByRole('heading', { name: /Gasto de R\$ 240,00 em Ads/ })).toBeTruthy()
    expect(screen.getByText(/com retorno 6,13x/)).toBeTruthy()
    expect(screen.getByText('Painel do vendedor')).toBeTruthy()
    expect((await screen.findAllByText('R$ 240,00')).length).toBeGreaterThan(0)
    expect(screen.getByText('R$ 1.470,00')).toBeTruthy()
    expect(screen.getByText('6,13x')).toBeTruthy()
    expect(screen.getByText('16,3%')).toBeTruthy()
    // TACOS da conta no topo, com o denominador e a base declarados — nunca gasto ÷ receita de Ads.
    expect(screen.getByText('TACOS da conta')).toBeTruthy()
    expect(screen.getByText('5,0%')).toBeTruthy()
    expect(screen.getByText(/gasto da conta ÷ R\$ 4\.800,00/)).toBeTruthy()
    // Escada macro→micro: cada nível diz de qual relatório veio.
    expect(screen.getByText(/1\. Conta/)).toBeTruthy()
    expect(screen.getByText(/Anúncio líder/)).toBeTruthy()
    expect(screen.getByText(/Fonte: Relatório por anúncio \(Mercado Ads › Relatórios › Anúncios patrocinados\)/)).toBeTruthy()
    expect(screen.getByText(/62,5% do gasto da conta/)).toBeTruthy()
    expect(screen.getByText(/50,0% do gasto dos anúncios/)).toBeTruthy()
    // Variações contra novembro e minigráficos dos blocos nos cartões.
    expect(screen.getByText(/242,9%/)).toBeTruthy()
    expect(screen.getAllByText(/vs nov\/2026/).length).toBeGreaterThan(0)
    expect(document.querySelectorAll('.mv-tile svg').length).toBeGreaterThanOrEqual(3)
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

    // O filtro aplicado vira chip removível; remover volta à consulta sem a marca.
    expect(screen.getByText('Marca: Toyng')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Remover filtro Marca: Toyng' }))
    await waitFor(() => expect(screen.queryByText('Marca: Toyng')).toBeNull())
  })

  it('tiles e seções entram com Reveal (sem IntersectionObserver, já visíveis)', async () => {
    mockFetch([])
    const { container } = render(wrap(<SellerDashboard />))
    await screen.findByRole('heading', { name: /Gasto de R\$ 240,00 em Ads/ })
    // 5 tiles de KPI + escada macro→micro + gráfico de campanhas, todos revelados
    expect(container.querySelectorAll('[data-reveal="in"]').length).toBeGreaterThanOrEqual(7)
  })
})
