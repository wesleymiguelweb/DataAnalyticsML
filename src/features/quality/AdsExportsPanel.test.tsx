import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdsExportsPanel } from './AdsExportsPanel'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('lista as janelas exatas, marca as antigas e avisa o prazo', async () => {
  const item = (label: string, windows: unknown[]) => ({ kind: label, label, where: 'Mercado Ads', split: 'por dia', why: 'Porque sim.', from: '2026-09-27', to: '2026-12-26', days: 91, windows, export_by: '2027-03-19' })
  const body = { status: 'ok', history: { from: '2026-01-01', to: '2026-12-28' }, limit_days: 90, tests: { now: 2, min_days: 20, listing_windows: 1 }, items: [item('Campanhas', [{ from: '2026-06-29', to: '2026-09-26', days: 90, recent: false }]), item('Anúncios', [])] }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdsExportsPanel /></QueryClientProvider>)
  expect(await screen.findByText(/29\/06\/2026 a 26\/09\/2026/)).toBeTruthy()
  expect(screen.getByText('(90 dias, antigo)')).toBeTruthy()
  expect(screen.getByText('Completo')).toBeTruthy()
  expect(screen.getByText(/baixe de novo até 19\/03\/2027/)).toBeTruthy()
})
