import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AdjustmentPlanView } from './AdjustmentPlanView'

vi.mock('../../design-system/Chart', () => ({ Chart: ({ label }: { label: string }) => <div role="img" aria-label={label} /> }))

const cycle = { days: 14, spend: '560.00', spend_day: '40.00', attributed_revenue: '3360.00', orders: 28, clicks: 280, roas: '6.00', roas_direct: '4.00', acos_percent: '16.67', cpc: '2.00', target: '10.00', budget_use_pct: '40.00', lost_budget_pct: '0.00', lost_rank_pct: '80.00', won_pct: '20.00' }
const item = {
  campaign: 'Campanha A', status: 'Ativa', goal: 'receita', group: 'ajustar', code: 'abaixo_receita', title: 'Reduzir a meta de ROAS', reason: 'Abaixo da meta nos dois ciclos.',
  change: { kind: 'roas', label: 'ROAS objetivo', from: '10.00', to: '8.50', change_pct: '-15.00', expected_roas: '5.10' },
  required_margin_pct: '19.61', checks: ['Só vale se a margem for maior que 19,6%.'], mismatch: null, budget: '100.00', target: '10.00', floor_roas: null, margin_estimated: false, current: cycle, previous: cycle,
  why: { change_pct: '-20.00', main: 'cpc', noisy: true, parts: [{ id: 'cpc', label: 'custo por clique', change_pct: '25.00' }] }, wave: 1,
  symptom: { id: 'clique', label: 'Clique mais caro', text: 'CPC 40% acima.' }, fix_first: [{ listing_id: '101', title: 'Produto sintético', spend: '50.00', fails: ['Conversão'] }],
}
const plan = {
  status: 'ok', cycles: { current: { from: '2026-11-15', to: '2026-11-28' }, previous: { from: '2026-11-01', to: '2026-11-14' } }, data_as_of: '2026-11-28', calculated_at: '2026-11-29T10:00:00Z', source: 'Relatório de Campanhas', next_review: '2026-12-12',
  headline: '1 campanha para ajustar agora.', findings: ['Nenhuma é limitada pelo orçamento.'], season: { change_pct: '-35.00' }, dates: { text: 'Ciclo anterior: nenhuma data comercial. Ciclo atual: Black Friday.' }, has_margin: false,
  totals: { budget_day: '200.00', spend_day: '80.00', use_pct: '40.00', now: 1, next: 0, watching: 1 },
  campaigns: [item, { ...item, campaign: 'Campanha B', group: 'aguardar', code: 'em_observacao', title: 'Em observação', reason: 'Não mexa até 02/12/2026.', change: null, checks: [], wave: null }],
  loose_limits: [{ campaign: 'Campanha A', budget: '600.00', spend_day: '40.00', suggested: '120.00' }],
  adjustments: [{ id: 'aj-1', campaign: 'Campanha B', kind: 'orcamento', kind_label: 'Orçamento diário', from: '100.00', to: '125.00', effective_date: '2026-11-19', note: null, measure: { verdict: 'aguardando', message: 'Em observação.', ready_on: '2026-12-02', marginal_roas: null } }],
}

function setup(body: unknown = plan, failPost = false) {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (method === 'POST' && failPost) return new Response(JSON.stringify({ detail: 'Campanha A já tem um ajuste.' }), { status: 422 })
    return new Response(JSON.stringify(method === 'GET' ? body : { saved: 1 }), { status: 200 })
  }))
  const onNavigate = vi.fn()
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdjustmentPlanView onNavigate={onNavigate} /></QueryClientProvider>)
  return { calls, onNavigate, user: userEvent.setup() }
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Plano de ajustes', () => {
  it('mostra o sintoma, o que corrigir primeiro, o ROAS sem vendas indiretas e o aviso de data comercial', async () => {
    setup()
    const card = await screen.findByRole('article', { name: /Campanha A/ })
    expect(within(card).getByText('Clique mais caro.')).toBeTruthy()
    expect(within(card).getByText(/reprovado em conversão/)).toBeTruthy()
    expect(within(card).getByText(/4,00x só com vendas diretas/)).toBeTruthy()
    expect(screen.getByText(/Ciclo atual: Black Friday/)).toBeTruthy()
  })

  it('mostra o alvo pela margem, ou diz que falta custo', async () => {
    const path = { equilibrium: '4.00', lowest: '4.50', start: { from: '4.50', to: '5.00' }, realized: '6.00', steps: 4 }
    setup({ ...plan, campaigns: [{ ...item, target_path: path }, { ...item, campaign: 'Campanha C', target_path: { equilibrium: null, lowest: null, start: null, realized: '6.00', steps: null } }] })
    const card = await screen.findByRole('article', { name: /Campanha A/ })
    expect(within(card).getByText(/equilíbrio 4,00x, menor meta com lucro 4,50x/)).toBeInTheDocument()
    expect(within(card).getByText(/pelo menos 4 reduções de 20%/)).toBeInTheDocument()
    expect(within(screen.getByRole('article', { name: /Campanha C/ })).getByText(/falta custo/)).toBeInTheDocument()
  })

  it('mostra de quanto para quanto, o motivo e o que conferir antes', async () => {
    const { onNavigate, user } = setup()
    const card = await screen.findByRole('article', { name: 'Campanha A: Reduzir a meta de ROAS' })
    expect(within(card).getByText('10,00x')).toBeInTheDocument()
    expect(within(card).getByText('8,50x')).toBeInTheDocument()
    expect(within(card).getByText(/maior que 19,6%/)).toBeInTheDocument()
    expect(within(card).getByText(/dentro da oscilação normal/)).toBeInTheDocument()
    expect(screen.getByText(/mudou -35% nas duas semanas/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Informar custos' }))
    expect(onNavigate).toHaveBeenCalledWith('costs')
  })

  it('registra o ajuste aplicado só depois da conferência de estoque', async () => {
    const { calls, user } = setup()
    await user.click(await screen.findByRole('button', { name: 'Já apliquei no Mercado Livre' }))
    const form = screen.getByRole('form', { name: 'Registrar ajuste de Campanha A' })
    expect(within(form).getByRole('checkbox')).toBeRequired()
    await user.click(within(form).getByRole('checkbox'))
    const to = within(form).getByLabelText('Para')
    await user.clear(to)
    await user.type(to, '8,7')
    await user.click(within(form).getByRole('button', { name: 'Registrar ajuste' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ campaign: 'Campanha A', kind: 'roas', from: '10', to: '8.7', rule: 'abaixo_receita' }))
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument())
  })

  it('mostra a recusa do servidor e mantém o formulário', async () => {
    const { user } = setup(plan, true)
    await user.click(await screen.findByRole('button', { name: 'Registrar outro ajuste' }))
    const form = screen.getByRole('form', { name: 'Registrar ajuste' })
    await user.selectOptions(within(form).getByLabelText('Campanha'), 'Campanha A')
    await user.selectOptions(within(form).getByLabelText('O que mudou'), 'orcamento')
    expect(within(form).getByLabelText('De')).toHaveValue('100')
    await user.type(within(form).getByLabelText('Para'), '1.250,50')
    await user.click(within(form).getByRole('button', { name: 'Registrar ajuste' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('já tem um ajuste')
  })

  it('troca o objetivo e cancela um registro', async () => {
    const { calls, user } = setup()
    const card = await screen.findByRole('article', { name: /Campanha A/ })
    await user.click(within(card).getByRole('button', { name: 'Proteger margem' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ campaign: 'Campanha A', goal: 'margem' }))
    await user.click(screen.getByRole('button', { name: /Cancelar registro de Campanha B/ }))
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')?.url).toContain('/ads-adjustments/aj-1'))
  })

  it('sem relatório por dia ou semana diz o que falta', async () => {
    const { onNavigate, user } = setup({ status: 'unavailable', reason: 'Exporte Campanhas por dia ou por semana.', adjustments: [] })
    expect(await screen.findByText(/por dia ou por semana/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Importar planilha' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })
})
