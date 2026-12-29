import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrandBudgetView } from './BrandBudgetView'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

type Call = { url: string; method: string; body?: string }

const brandRow = (brand: string) => ({
  brand,
  rule: { cap_amount: brand === 'Toyng' ? '1000.00' : null, floor_pct: null, floor_base: null, target_revenue: null, floor_amount: null, valid_from: null, valid_to: null, updated_at: null, author: null },
  revenue_month: '10000.00',
  revenue_previous_month: '9000.00',
  revenue_ads_days: '10000.00',
  floor_base_value: null,
  floor_base_estimated: false,
  floor_amount: null,
  spend: '363.48',
  projection: '1024.35',
  attributed_revenue: '8326.65',
  tacos: '10.00',
  to_floor: null,
  room_to_cap: null,
  status: 'sem_regra',
  listings_advertised: 12,
  suggestions: { receive: [], start_advertising: [], cut: [] },
})

const brandBudget = () => ({
  month: '2026-12',
  days_in_month: 31,
  ads_coverage: { days: 11, from: '2026-12-01', to: '2026-12-11', complete: false },
  sales_coverage: { to: '2026-12-11', complete: false },
  previous_month: '2026-11',
  rows: [brandRow('Toyng'), brandRow('Rofer')],
  totals: { revenue_month: '20000.00', spend: '363.48', unmapped_revenue: null, unmapped_spend: null, conflicts: 0 },
  rules_help: { teto: 'Teto ajuda.', piso: 'Piso ajuda.', mes_anterior: 'Anterior.', mes_atual: 'Atual.', receive: 'Receber.', start_advertising: 'Começar.', cut: 'Cortar.' },
  warnings: [],
})

const planTotals = () => ({
  spend_own: '354.28',
  spend_shared: '9.20',
  spend_total: '363.48',
  shared_reserve: '16.73',
  shared_projected_spend: '25.93',
  shared_projected_revenue: '0.00',
  allocatable: '619.79',
  planned_own: '974.07',
  planned_future: '619.79',
  planned_total: '1000.00',
  leftover: '0.00',
  over_budget: null,
  expected_own_revenue: '8326.65',
  expected_brand_revenue: '8326.65',
  expected_roas: '8.33',
  revenue_so_far: '3001.36',
  clicks_per_sale: '92.6',
  budget_per_sale: '25.31',
  aggregate_cpc: '0.27',
})

const campaignLine = (over: Record<string, unknown> = {}) => ({
  campaign: 'Toyng [A]',
  status: 'Ativa',
  daily_budget: '50.00',
  spend: '52.40',
  revenue: '1367.96',
  roas: '26.11',
  roas_history: '26.73',
  weeks: 3,
  roas_interval: ['23.48', '32.64'],
  proof: 'prova_acima',
  proof_label: 'Provado acima do piso',
  acos_pct: '25.00',
  capacity: { spend: '147.67', factor: '1.00', reason: 'Impressões perdidas por orçamento são zero.', share_lost_budget_pct: '0.00', share_lost_rank_pct: '97.00', share_won_pct: '3.00' },
  planned: { month: '147.67', future: '95.27', daily: '4.76', cut: null, baseline_future: '95.27', delta_future: '0.00' },
  expected: {
    clicks: '350.00',
    orders: '3.00',
    revenue: '1367.96',
    roas: '9.27',
    cpc: '0.27',
    cvr_pct: '1.00',
    cvr_interval_pct: ['0.50', '1.80'],
    aov: '455.99',
    clicks_per_sale: '100.0',
    clicks_per_sale_interval: ['55.0', '200.0'],
    budget_per_order: '27.00',
  },
  roas_target_suggested: '8.00',
  required_roas: '4.00',
  why: 'ROAS 26.73× nas últimas 3 semanas acima do piso 4.00×: mantém o ritmo.',
  ...over,
})

const planPayload = (over: Record<string, unknown> = {}) => ({
  month: '2026-12',
  brand: 'Toyng',
  mode: 'retorno',
  mode_label: 'Retorno',
  status: 'ok',
  budget: { amount: '1000.00', source: 'regra da marca' },
  acos: { base_pct: '25.00', source: 'ACOS alvo', floor_roas: '4.00', target_acos_pct: '25.00', max_acos_pct: null },
  goal: null,
  required_roas: '4.00',
  days: { in_month: 31, done: 11, remaining: 20, data_to: '2026-12-11', coverage_complete: false },
  totals: planTotals(),
  shared: [],
  campaigns: [campaignLine()],
  levers: [],
  warnings: ['Gasto e vendas vão até 11/12/2026 (11 de 31 dias).'],
  limits: ['Depois de aplicar, comparar antes e depois é associação, não prova de causa.'],
  unmapped_shared: { spend: '0.00', by_campaign: [] },
  saved: [],
  ...over,
})

const savedPlan = () => ({
  plan_id: 'plan1',
  version: 1,
  month: '2026-12',
  brand: 'Toyng',
  mode: 'retorno',
  status: 'rascunho',
  status_label: 'Rascunho',
  note: 'primeira versão',
  author: 'tester',
  created_at: '2026-12-12T10:00:00+00:00',
  budget_amount: '1000.00',
  totals: planTotals(),
  days: { in_month: 31, done: 11, remaining: 20, data_to: '2026-12-11', coverage_complete: false },
})

const detailPayload = () => ({
  plan: { ...savedPlan(), payload: planPayload() },
  comparison: {
    month: '2026-12',
    brand: 'Toyng',
    days: { in_month: 31, done: 11, data_to: '2026-12-11' },
    totals: {
      planned_own: '974.07',
      planned_pace: '345.63',
      actual_own_spend: '354.28',
      actual_own_revenue: '3001.36',
      actual_own_roas: '8.47',
      actual_shared_spend: '9.20',
      actual_shared_revenue: '0.00',
      actual_brand_spend: '363.48',
      actual_brand_revenue: '3001.36',
      expected_own_revenue: '8326.65',
      spend_vs_pace: '8.65',
    },
    lines: [
      {
        campaign: 'Toyng [A]', planned_month: '147.67', planned_pace: '52.40', actual_spend: '52.40',
        actual_revenue: '1367.96', actual_roas: '26.11', actual_clicks: '194.00', actual_orders: '3.00',
        expected_revenue: '1367.96', expected_roas: '9.27', spend_vs_pace: '0.00', status: 'ok',
      },
    ],
    note: 'Comparação é associação, não prova de causa.',
  },
})

const existingAction = () => ({
  action_id: 'act1',
  month: '2026-12',
  brand: 'Toyng',
  campaign: 'Toyng [A]',
  kind: 'orcamento',
  kind_label: 'Orçamento diário',
  amount: '150.00',
  note: 'antes da troca',
  effective_date: '2026-12-10',
  status: 'aplicada',
  author: 'tester',
  created_at: '2026-12-10T10:00:00+00:00',
  version: 1,
})

function mockFetch(plan: unknown = planPayload()) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (urlInput: string, init?: RequestInit) => {
    const url = String(urlInput)
    const method = init?.method ?? 'GET'
    calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined })
    let payload: unknown = {}
    if (url.includes('/management/brand-budget/history')) {
      payload = { versions: [] }
    } else if (url.includes('/management/brand-actions')) {
      if (method === 'POST') payload = { saved: { action_id: 'act-new', entry_id: 'entry-a', version: 1, supersedes: null } }
      else if (method === 'DELETE') payload = { deleted: 'act1', saved: { action_id: 'act1', entry_id: 'entry-b', version: 2, supersedes: 'entry-a' } }
      else payload = { actions: [existingAction()] }
    } else if (url.includes('/management/brand-plan')) {
      if (method === 'POST') payload = { saved: { plan_id: 'plan1', entry_id: 'entry-2', version: 2, supersedes: 'entry-1' }, plan: planPayload() }
      else if (method === 'DELETE') payload = { deleted: 'plan1', saved: { plan_id: 'plan1', entry_id: 'entry-3', version: 2, supersedes: 'entry-1' } }
      else if (/\/management\/brand-plan\/[^/?]+/.test(url)) payload = detailPayload()
      else payload = plan
    } else if (url.includes('/management/brand-allocation')) {
      payload = { status: 'unavailable', reason: 'Importe Anúncios patrocinados.' }
    } else if (url.includes('/management/goal-budget')) {
      payload = { status: 'unavailable', month: '2026-12', goal: null, reason: 'Sem relatório.' }
    } else if (url.includes('/management/brand-budget')) {
      payload = brandBudget()
    }
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}

async function openPlan() {
  render(wrap(<BrandBudgetView />))
  await screen.findByRole('heading', { name: /Onde colocar a verba — dezembro de 2026/ })
  await userEvent.click(screen.getByRole('button', { name: 'Por campanha' }))
  return screen.findByRole('heading', { name: /Plano de verba por campanha — dezembro de 2026/ })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('BrandBudgetView (verba por marca e plano do mês)', () => {
  it('abrir o Plano antes de as regras carregarem não mostra "undefined" no título', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/management/brand-budget')) return new Promise<Response>(() => {})
      if (String(url).includes('/management/brand-allocation')) return new Promise<Response>(() => {})
      return new Response(JSON.stringify(planPayload()), { status: 200, headers: { 'content-type': 'application/json' } })
    }))
    render(wrap(<BrandBudgetView />))
    await userEvent.click(screen.getByRole('button', { name: 'Por campanha' }))
    const heading = await screen.findByRole('heading', { level: 2 })
    expect(heading.textContent).toBe('Plano de verba por campanha')
    expect(heading.textContent).not.toMatch(/undefined/)
    expect(await screen.findByText('Escolha uma marca')).toBeTruthy()
  })

  it('troca para o plano, mostra onde aplicar e salva uma versão calculada pelo servidor', async () => {
    const calls = mockFetch()
    await openPlan()

    expect((await screen.findAllByText('Toyng [A]')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('R$ 1.000,00').length).toBeGreaterThan(0)
    expect(screen.getByText(/ROAS 26\.73× nas últimas 3 semanas/)).toBeTruthy()
    expect(screen.getByTestId('chart')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Salvar plano' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.includes('/management/brand-plan'))).toBe(true))
    const post = calls.find((call) => call.method === 'POST' && call.url.includes('/management/brand-plan'))!
    expect(JSON.parse(post.body!)).toMatchObject({ month: '2026-12', brand: 'Toyng', mode: 'retorno', status: 'rascunho' })
    expect(await screen.findByText(/Plano v2 salvo/)).toBeTruthy()
  })

  it('sem verba definida, avisa e volta para Regras para definir o teto', async () => {
    mockFetch(planPayload({
      status: 'sem_verba',
      budget: { amount: null, source: 'sem verba' },
      totals: { ...planTotals(), allocatable: null, planned_total: '1024.35', leftover: null },
      warnings: ['A marca ainda não tem verba definida para este mês.'],
    }))
    await openPlan()

    const button = await screen.findByRole('button', { name: 'Definir a verba em Regras' })
    await userEvent.click(button)
    expect(await screen.findByRole('heading', { name: /Verba por marca — dezembro de 2026/ })).toBeTruthy()
  })

  it('ACOS zero é barrado na simulação antes de ir para a API', async () => {
    const calls = mockFetch()
    await openPlan()
    await screen.findAllByText('Toyng [A]')

    await userEvent.type(screen.getByLabelText('ACOS alvo em percentual'), '0')
    await userEvent.click(screen.getByRole('button', { name: 'Simular plano' }))

    expect(await screen.findByText(/O ACOS precisa ficar entre/)).toBeTruthy()
    expect(calls.some((call) => call.url.includes('target_acos=0'))).toBe(false)
  })

  it('registra uma ação do diário com o corpo esperado', async () => {
    const calls = mockFetch()
    await openPlan()
    expect(await screen.findByText('antes da troca')).toBeTruthy()

    await userEvent.type(screen.getByLabelText('Valor da ação'), '180,00')
    await userEvent.click(screen.getByRole('button', { name: 'Registrar ação' }))

    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.includes('/management/brand-actions'))).toBe(true))
    const post = calls.find((call) => call.method === 'POST' && call.url.includes('/management/brand-actions'))!
    expect(JSON.parse(post.body!)).toMatchObject({
      month: '2026-12', brand: 'Toyng', kind: 'orcamento', amount: '180.00', status: 'aplicada',
    })
    expect(await screen.findByText(/Ação registrada/)).toBeTruthy()
  })

  it('excluir plano pede confirmação antes do DELETE', async () => {
    const calls = mockFetch(planPayload({ saved: [savedPlan()] }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await openPlan()

    await userEvent.click(await screen.findByRole('button', { name: 'Excluir plano versão 1' }))

    expect(confirm).toHaveBeenCalled()
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.url.includes('/management/brand-plan/plan1'))).toBe(true))
    expect(await screen.findByText(/Plano excluído da lista/)).toBeTruthy()
  })
})
