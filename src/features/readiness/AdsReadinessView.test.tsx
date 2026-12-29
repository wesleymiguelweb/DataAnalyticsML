import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AdsReadinessView } from './AdsReadinessView'

afterEach(() => vi.unstubAllGlobals())
const item = {
  listing_id: '1000001', title: 'Produto X', group: 'candidato', verdict: 'Falta conferir 1 item(ns)', no: 0, open: 1, sales: '20', visits: '200', spend: '50.00', acos_percent: null, in_ads: 'com_impressao',
  checks: [
    { id: 'conversao', label: 'Conversão', answer: 'sim', evidence: '10,00% contra 7,66% da conta', automatic: true },
    { id: 'preco', label: 'Preço competitivo', answer: 'conferir', evidence: null, automatic: false },
  ],
}
const payload = {
  status: 'ok', period: { from: '2026-11-01', to: '2026-11-30' }, ads_period: null, headline: 'Manchete', findings: [], how_to_read: ['Leia'],
  groups: [{ id: 'candidato', label: 'Vendem e convertem', help: 'Ajuda', listings: 1, without_ads: 0, spend: '50.00', spend_pct: '100.00', acos_percent: null, roas: null }],
  items: [item], page: 1, page_size: 25, total: 1, filtered_total: 1, has_more: false, sort: '', tie_breaker: '',
}

it('filtra por grupo no servidor e salva a resposta do item manual', async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'PUT' ? { saved: 1 } : payload), { status: 200, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdsReadinessView /></QueryClientProvider>)
  expect(await screen.findByText('Sem venda')).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText('Preço competitivo de Produto X'), 'sim')
  await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => url.includes('/ads-readiness/1000001') && init?.method === 'PUT' && init.body === '{"check":"preco","answer":"sim"}')).toBe(true))
  await userEvent.click(screen.getByRole('button', { name: /Vendem e convertem/ }))
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.includes('group=candidato'))).toBe(true))
})
