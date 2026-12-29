import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrandAllocationPanel } from './BrandAllocationPanel'

vi.mock('../../design-system/Chart', () => ({ Chart: ({ label }: { label: string }) => <div role="img" aria-label={label} /> }))

const brand = (name: string) => ({ brand: name, budget: null, pace_month: '1000.00', limit_month: '3000.00', roas: '10.00', ads_share_pct: '50.00', strong_share_pct: '9.00', scale: 1, test: 0, fix: 0, cut: 0 })
const data = {
  status: 'ok', brand: 'Alfa', brands: [brand('Alfa'), brand('Beta')], data_as_of: '2026-11-30', calculated_at: '2026-12-01T10:00:00Z', window: { from: '2026-09-01', to: '2026-11-30' }, pace: { from: '2026-11-01', to: '2026-11-30', days: 30 },
  budget: { amount: '1000.00', saved: null, source: 'ritmo', now: '1000.00', planned: '900.00', reserve: '0.00', leftover: '100.00', test: '60.00' },
  headline: 'Só 9% do gasto da Alfa vai para anúncios que já vendem sem Ads.', findings: ['Um achado.'], gaps: [{ id: 'custo', text: 'Sem custo cadastrado.', view: 'costs' }],
  roles: [{ id: 'escalar', label: 'Escalar', help: 'Recebe primeiro.', listings: 1, now: '90.00', amount: '180.00' }],
  campaigns: [{ campaign: 'Alfa [A]', shared: false, limit_day: '100.00', now_day: '33.00', want_day: '30.00', strong_share_pct: '9.00', listings: 5, remove: 2, fix: 1, scale: 1 }],
  dedicated: { listings: 2, campaigns: 1, day: '8.00' }, strong: { now_pct: '9.00', next_pct: '20.00' },
  evidence: { tests: [{ from: '2026-11-01', to: '2026-11-30' }], signals: [{ id: 'organico', label: 'Já vendia sem Ads', verdict: 'sem_base', spend_pct: '9.00', results: [{ index: '1.40', low: null, high: null, listings: 3 }] }] },
  unbranded: { listings: 0, now: '0.00' },
  items: [{ listing_id: '101', title: 'Produto sintético', campaign: 'Alfa [A]', role: 'escalar', role_label: 'Escalar', reason: '20 vendas orgânicas.', queued: false, now: '90.00', amount: '180.00', clicks: 50, orders: 5, roas: '12.00', roas_direct: '9.00', break_even_percent: null, estimated: false, organic: 20, weeks: 9, sales: '900.00', ads_share_pct: '30.00', stock: null }],
  total: 1, filtered_total: 1, page: 1, page_size: 25, has_more: false, sort: 'role', tie_breaker: 'listing_id asc',
}
function setup(body: unknown = data) {
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(String(url)); return new Response(JSON.stringify(body), { status: 200 }) }))
  const onNavigate = vi.fn()
  const onEditRules = vi.fn()
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BrandAllocationPanel month="2026-12" onEditRules={onEditRules} onNavigate={onNavigate} /></QueryClientProvider>)
  return { urls, onNavigate, onEditRules, user: userEvent.setup() }
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Onde colocar a verba', () => {
  it('mostra manchete, proposta por anúncio, ação por campanha e estoque desconhecido sem virar zero', async () => {
    setup()
    expect(await screen.findByRole('heading', { name: /Só 9% do gasto da Alfa/ })).toBeTruthy()
    expect(screen.getByRole('img', { name: /Escalar R\$\s90,00 e R\$\s180,00/ })).toBeTruthy()
    expect(screen.getByText('20 vendas orgânicas.')).toBeTruthy()
    expect(screen.getByText('sem dado')).toBeTruthy()
    expect(screen.getByText(/tirar 2, dar espaço a 1, corrigir 1 anúncios/)).toBeTruthy()
    expect(screen.getByText(/Separe 2 anúncios fortes em uma campanha própria/)).toBeTruthy()
    expect(screen.getByText(/sem destino com evidência/)).toBeTruthy()
  })
  it('simula a verba no servidor e recusa texto inválido', async () => {
    const { urls, user } = setup()
    const input = await screen.findByLabelText(/Simular outra verba/)
    await user.type(input, 'abc')
    await user.click(screen.getByRole('button', { name: 'Simular' }))
    expect(screen.getByRole('alert').textContent).toMatch(/Informe um valor/)
    await user.clear(input)
    await user.type(input, '1.500,00')
    await user.click(screen.getByRole('button', { name: 'Simular' }))
    await waitFor(() => expect(urls.some((u) => u.includes('budget=1500.00'))).toBe(true))
  })
  it('troca de marca, filtra por papel e leva ao que falta', async () => {
    const { urls, user, onNavigate, onEditRules } = setup()
    await user.click(await screen.findByRole('button', { name: 'Beta' }))
    await waitFor(() => expect(urls.at(-1)).toContain('brand=Beta'))
    await user.selectOptions(await screen.findByLabelText('Papel do anúncio'), 'escalar')
    await waitFor(() => expect(urls.at(-1)).toContain('role=escalar'))
    await user.click(await screen.findByRole('button', { name: 'Informar custos' }))
    expect(onNavigate).toHaveBeenCalledWith('costs')
    await user.click(screen.getByRole('button', { name: 'Definir a verba da marca' }))
    expect(onEditRules).toHaveBeenCalled()
  })
  it('sem relatório, explica o que importar', async () => {
    setup({ status: 'unavailable', reason: 'Importe Anúncios patrocinados.' })
    expect(await screen.findByText('Importe Anúncios patrocinados.')).toBeTruthy()
  })
})
