import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdsBudgetView } from './AdsBudgetView'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const row = (campaign: string, over: Record<string, unknown> = {}) => ({
  campaign, budget: null, spend: '1571.54', pct_used: null, projection: null, projection_pct: null,
  attributed_revenue: '23247.56', acos: '6.76', previous_month_spend: null, status: 'sem_verba',
  budget_updated_at: null, budget_author: null, ...over,
})

const totals = (over: Record<string, unknown> = {}) => ({
  budget: null, campaign_budget_sum: null, account_budget: null, spend: '7210.43', projection: '7210.43', pct_used: null,
  projection_pct: null, attributed_revenue: '100000.00', acos: '6.30', sales_in_ads_days: '250000.00', tacos: '2.90',
  previous_month_spend: null, status: 'sem_verba', ...over,
})

const base = (rows: unknown[], over: Record<string, unknown> = {}, totalsOver: Record<string, unknown> = {}) => ({
  month: '2026-11', days_in_month: 30, ads_coverage: { days: 30, to: '2026-11-30', complete: true }, previous_month: '2026-10',
  rows, totals: totals(totalsOver), rules: { no_ritmo: 'gasto dentro do esperado até hoje' }, warnings: [], ...over,
})

function mockApi(body: unknown, calls: Array<{ url: string; method: string; body?: string }> = []) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
    return new Response(JSON.stringify(init?.method === 'PUT' ? { ...(body as object), saved: 1 } : body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('AdsBudgetView (limite mensal por campanha)', () => {
  it('usa "limite" — não "teto" nem "verba" — no título e nos campos', async () => {
    mockApi(base([row('Opeco [A]')]))
    render(wrap(<AdsBudgetView />))
    expect(await screen.findByRole('heading', { name: /Limite de gasto por campanha — novembro de 2026/ })).toBeTruthy()
    expect(screen.getByLabelText('Limite de Opeco [A]')).toBeTruthy()
    expect(screen.getByLabelText(/Limite total da conta/)).toBeTruthy()
  })

  it('sem nenhum limite não monta uma parede de "Sem limite": esconde as colunas vazias e explica o próximo passo', async () => {
    mockApi(base([row('Opeco [A]'), row('Rofer [A]', { spend: '1314.11' })]))
    const onNavigate = vi.fn()
    render(wrap(<AdsBudgetView onNavigate={onNavigate} />))
    await screen.findByRole('heading', { name: /Limite de gasto por campanha/ })
    expect(screen.queryByText(/Sem verba/)).toBeNull()
    const table = screen.getByRole('table')
    for (const hidden of ['% usado', 'Projeção', 'Situação']) expect(within(table).queryByText(hidden)).toBeNull()
    expect(within(table).getByText('Gasto')).toBeTruthy()
    expect(within(table).getByText('ACOS')).toBeTruthy()
    expect(screen.getByText('Sem limite definido')).toBeTruthy()
    const guide = screen.getByText(/Nenhuma campanha tem limite em novembro de 2026/)
    expect(guide.textContent).toMatch(/R\$ 7\.210,43/)
    await userEvent.click(screen.getByRole('button', { name: 'Ver o diagnóstico de campanhas' }))
    expect(onNavigate).toHaveBeenCalledWith('ads-diagnosis')
  })

  it('com ao menos um limite mostra o acompanhamento e marca as demais como "Sem limite"', async () => {
    mockApi(base(
      [row('Opeco [A]', { budget: '2000.00', pct_used: '79', projection: '1571.54', status: 'no_ritmo' }), row('Rofer [A]')],
      {}, { budget: '2000.00', campaign_budget_sum: '2000.00', pct_used: '100', status: 'no_ritmo' },
    ))
    render(wrap(<AdsBudgetView />))
    await screen.findByRole('heading', { name: /Limite de gasto por campanha/ })
    const table = screen.getByRole('table')
    for (const shown of ['% usado', 'Projeção', 'Situação']) expect(within(table).getByText(shown)).toBeTruthy()
    expect(within(table).getAllByText('No ritmo').length).toBeGreaterThan(0)
    expect(within(table).getByText('Sem limite')).toBeTruthy()
    expect(screen.queryByText(/Nenhuma campanha tem limite/)).toBeNull()
    expect(screen.queryByText(/Sem verba/)).toBeNull()
  })

  it('salva os limites digitados', async () => {
    const calls = mockApi(base([row('Opeco [A]')]))
    render(wrap(<AdsBudgetView />))
    await userEvent.type(await screen.findByLabelText('Limite de Opeco [A]'), '2.000,00')
    await userEvent.click(screen.getByRole('button', { name: /Salvar limite \(1\)/ }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toContain('/api/v1/management/ads-budget')
    expect(JSON.parse(put.body!)).toMatchObject({ month: '2026-11', items: [{ campaign: 'Opeco [A]', amount: '2000.00' }] })
  })
})
