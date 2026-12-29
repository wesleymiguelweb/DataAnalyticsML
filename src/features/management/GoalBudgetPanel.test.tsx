import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrandBudgetView } from './BrandBudgetView'
import { GoalBudgetPanel } from './GoalBudgetPanel'

const wrap = (node: ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
const brand = (over: Record<string, unknown>) => ({ spent: '100.00', pace: '150.00', change: '50.00', suggested: '200.00', suggested_goal_pct: '2.00', allocated: null, mode: 'fixed', pct: null, allocated_reason: null, difference: null, alert: null, ...over })
const budget = (over: Record<string, unknown> = {}) => ({
  status: 'ok', month: '2026-05', goal: '10000.00', headline: 'Verba não resolve tudo: R$ 500,00 da meta ficam sem cobertura.', base: { kind: 'cenario', amount: '9000.00', actual: '4000.00', days_left: 10, note: 'Ritmo do mês até agora.' },
  gap: '1000.00', covered: '500.00', uncovered: '500.00', account_roas: '10.00', data_as_of: '2026-05-20', sales_as_of: '2026-05-21',
  totals: { pace: '300.00', suggested: '350.00', wanted: '400.00', increase: '50.00', cut: '0.00', suggested_goal_pct: '3.50', allocated: '900.00', allocated_brands: 2, brands: 2 },
  brands: [brand({ brand: 'Alfa', allocated: '700.00', difference: '500.00', alert: 'acima' }), brand({ brand: 'Beta', mode: 'goal_pct', pct: '2.00', allocated: '200.00', difference: '0.00' }), brand({ brand: 'Sem marca', mode: null })],
  campaigns: [{ campaign: 'Alfa [A]', plan_title: 'Na meta', now_day: '10.00', suggested_day: '15.00', proven_day: '15.00', proven_from: '2026-04-01', proven_to: '2026-04-14', limit_day: '50.00', roas: '12.00', required_roas: '9.00', note: 'Já sustentou R$ 15,00 por dia.' }],
  ...over,
})
const rule = { cap_mode: 'fixed', cap_pct: null, cap_amount: '700.00', floor_pct: null, floor_base: null, target_revenue: null, floor_amount: null, updated_at: null, author: null }
const rules = { month: '2026-05', days_in_month: 31, ads_coverage: { days: 20, from: '2026-05-01', to: '2026-05-20', complete: false }, sales_coverage: { to: null, complete: false }, previous_month: '2026-04', totals: { revenue_month: null, spend: null, unmapped_revenue: null, unmapped_spend: null, conflicts: 0 }, rules_help: {}, warnings: [],
  rows: [{ brand: 'Alfa', rule, revenue_month: null, revenue_previous_month: null, revenue_ads_days: null, floor_base_value: null, floor_base_estimated: false, floor_amount: null, spend: '100.00', projection: '150.00', attributed_revenue: null, tacos: null, to_floor: null, room_to_cap: null, status: 'dentro_da_regra', listings_advertised: 1, suggestions: { receive: [], start_advertising: [], cut: [] } }] }

function serve(goal: unknown = budget()) {
  const calls: Array<{ url: string; method: string; body: unknown }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
    const body = String(url).includes('goal-budget') ? goal : String(url).includes('brand-allocation') ? { status: 'unavailable', reason: 'Sem Ads.' } : String(url).includes('history') ? { versions: [] } : { saved: 1, ...rules }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Da meta à verba', () => {
  it('separa cenário de previsão, sugerida de definida e avisa a diferença da verba fixa', async () => {
    serve()
    render(wrap(<GoalBudgetPanel month="2026-05" />))
    expect(await screen.findByText('Cenário, não previsão')).toBeTruthy()
    const table = screen.getByRole('table', { name: 'Verba sugerida e definida por marca' })
    expect(within(table).getByText('R$ 500,00 acima')).toBeTruthy()
    expect(within(table).getByText('2,00% da meta, acompanha')).toBeTruthy()
    expect(within(table).getByText('em linha')).toBeTruthy()
    expect(within(table).getByText('informe a marca')).toBeTruthy()
    expect(screen.getByText(/a meta pediria R\$ 400,00 em Ads/)).toBeTruthy()
  })

  it('sem meta mostra traço, não zero, e deixa digitar a meta', async () => {
    const calls = serve(budget({ status: 'sem_meta', goal: null, gap: null, covered: null, uncovered: null, headline: 'Digite a meta.', totals: { ...budget().totals, suggested: null, wanted: null, suggested_goal_pct: null }, brands: [brand({ brand: 'Alfa', suggested: null, suggested_goal_pct: null, change: null })] }))
    render(wrap(<GoalBudgetPanel month="2026-05" editGoal />))
    expect(await screen.findByText('depende da meta')).toBeTruthy()
    expect(screen.queryByText('R$ 0,00')).toBeNull()
    await userEvent.type(screen.getByLabelText('Meta de faturamento do mês (R$)'), '12.000,00')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar meta' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ month: '2026-05', target: '12000.00' }))
  })

  it('indisponível diz o motivo', async () => {
    serve({ status: 'unavailable', month: '2026-05', goal: null, reason: 'Importe o relatório de Campanhas.' })
    render(wrap(<GoalBudgetPanel month="2026-05" />))
    expect(await screen.findByText('Importe o relatório de Campanhas.')).toBeTruthy()
  })

  it('usa a sugerida em R$ e grava a verba em % da meta', async () => {
    const calls = serve()
    render(wrap(<BrandBudgetView />))
    await userEvent.click(await screen.findByRole('button', { name: 'Verba e regras' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Usar a verba sugerida em Alfa' }))
    expect((screen.getByLabelText('Limite de Alfa') as HTMLInputElement).value).toBe('200,00')
    await userEvent.selectOptions(screen.getByLabelText('Tipo da verba de Alfa'), 'goal_pct')
    await userEvent.click(screen.getByRole('button', { name: /Salvar regras/ }))
    expect(await screen.findByText(/informe o percentual da meta/)).toBeTruthy()
    await userEvent.type(screen.getByLabelText('Verba de Alfa em % da meta'), '2,5')
    await userEvent.click(screen.getByRole('button', { name: /Salvar regras/ }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    expect((calls.find((c) => c.method === 'PUT')!.body as { items: unknown[] }).items[0]).toMatchObject({ brand: 'Alfa', cap_mode: 'goal_pct', cap_pct: '2.50', cap_amount: null })
  })
})
