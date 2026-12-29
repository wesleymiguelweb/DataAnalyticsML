import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NetResultView } from './NetResultView'

vi.mock('../../design-system/Chart', () => ({ Chart: () => null }))

const group = (key: string, label: string) => ({
  key, label, detail: null, orders: 12, units: 12, revenue: '500.00', share_pct: '50.00', fees_pct: '10.00', shipping_pct: '5.00', payout: '425.00', payout_pct: '85.00',
  contribution: null, margin_pct: null, coverage_pct: '0.00', ads_spend: null, ads_reason: 'Sem relatório.', after_ads: null, after_ads_pct: null, status: 'unavailable',
})
const RESULT = {
  status: 'unavailable_profit', period: { from: '2027-03-01', to: '2027-03-06' }, headline: 'Manchete do servidor.', findings: [],
  totals: { revenue: '1000.00', payout: '850.00', payout_pct: '85.00', contribution: null, after_ads: null, profit: null, orders: 24 },
  steps: [
    { id: 'repasse', label: 'Líquido do Mercado Livre', amount: '850.00', kind: 'total', pct: '85.00', reason: null },
    { id: 'imposto', label: 'Imposto', amount: null, kind: 'out', pct: null, reason: 'Falta informar.' },
  ],
  partial: false, pending: [{ id: 'imposto', label: 'Imposto sobre a venda', why: 'Sem ele não há lucro.', where: 'here' }],
  by: 'origem', metric: { id: 'payout_pct', label: 'Líquido do Mercado Livre' }, dimensions: [{ id: 'origem', label: 'Origem da venda' }, { id: 'entrega', label: 'Forma de entrega' }],
  filters: [], groups: [group('organica', 'Orgânica'), group('publicidade', 'Por publicidade')], groups_total: 2,
  rates: [], extras: [], options: { basis: { percent: '% da venda', shipment: 'R$ por envio' }, origin: { organica: 'Orgânica' }, delivery: { flex: 'Flex' } },
}

describe('NetResultView', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('mostra o líquido do Mercado Livre, diz o que falta e aprofunda no grupo clicado', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => { urls.push(decodeURIComponent(String(input))); return new Response(JSON.stringify(RESULT), { status: 200 }) }))
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NetResultView /></QueryClientProvider>)
    expect(await screen.findByText('Manchete do servidor.')).toBeInTheDocument()
    expect(screen.getByText('Falta informar.')).toBeInTheDocument()
    expect(screen.queryByText('R$ 0,00')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Orgânica' }))
    await waitFor(() => expect(urls.some((u) => u.includes('f=origem:organica') && u.includes('by=produto'))).toBe(true))
  })
})
