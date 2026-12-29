import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ProjectionView } from './ProjectionView'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const WEEKS = [
  { from: '2026-12-09', to: '2026-12-13', days: 5, partial: true, projected: '34310.44', required: null },
  { from: '2026-12-14', to: '2026-12-20', days: 7, partial: false, projected: '50516.07', required: null },
]

const GOAL_NONE = {
  month: '2026-12', status: 'sem_meta', target: null, weeks: WEEKS,
  min_contribution_margin_pct: '3',
  contribution: { status: 'unavailable', reason: 'A margem de contribuição precisa do custo do produto e ele cobre 0.0% do faturamento. Sem isso, a margem mínima não pode ser conferida.' },
}

const SCENARIO = {
  kind: 'teto_otimista', status: 'ok', weeks_used: 4, weeks_requested: 4, period: { from: '2026-11-09', to: '2026-12-06' },
  assumptions: ['Melhor cenário estimado, não é previsão: supõe a mesma eficiência (receita por real gasto) que a campanha teve na semana.'],
  campaigns: [
    { campaign: '1.Em Alta', weeks_limited: 1, weeks: 4, extra_spend: '454.80', extra_revenue: '28716.95', roas: '24.86', roas_target: '34.97', above_target: false },
  ],
  totals: { rows_with_share: 41, rows_without_share: 3, budget_limited_rows: 2, skipped_no_base: 0, extra_spend: '1551.61', extra_revenue: '38978.65',
    extra_spend_above_target: '0.00', extra_revenue_above_target: '0.00', budget_limited_spend_pct: '9.8' },
  per_week: { extra_spend: '387.90', extra_revenue: '9744.66' },
}

const BACKTEST = {
  tests: 9, months: ['2026-09', '2026-10', '2026-11'], cuts: [7, 14, 21],
  mape: { dia_da_semana: '10.9', ritmo_do_mes: '13.5', mes_anterior: '15.0' }, worst_pct: '21.0', beats_baseline: true,
  rows: [
    { month: '2026-11', cut_day: 7, actual: '250247.15', dia_da_semana: '230000.00', ritmo_do_mes: '220000.00', mes_anterior: '211563.00',
      error_pct: { dia_da_semana: '8.1', ritmo_do_mes: '12.1', mes_anterior: '15.5' } },
  ],
}

const OK = {
  status: 'ok', month: '2026-12', as_of: '2026-12-08', days_elapsed: 8, days_in_month: 31, days_remaining: 23,
  actual_to_date: '52243.73',
  actual_days: [{ date: '2026-12-01', value: '6000.00' }, { date: '2026-12-02', value: '6500.00' }],
  projection: { central: '219235.65', method: 'dia_da_semana', error_band_pct: '10.9', low: '195338.96', high: '243132.34' },
  remaining_days: [{ date: '2026-12-09', projected: '7000.00' }],
  baselines: { ritmo_do_mes: '202444.45', mes_anterior: '250247.15' },
  backtest: BACKTEST,
  previous_month: { month: '2026-11', total: '250247.15' }, growth_vs_previous_pct: '-12.4',
  caveats: ['A faixa é o erro médio do teste com meses anteriores, não uma garantia: o mês real pode ficar fora dela.',
    'Este mês tem datas promocionais que o método não conhece.'],
  run_rate: null,
  goal: GOAL_NONE,
  ads_scenario: SCENARIO,
  data_notes: ['O dia 09/12/2026 ficou de fora: a planilha foi exportada antes de ele terminar.'],
  stale_days: 0, data_as_of: '2026-12-08', calculated_at: '2026-12-09T13:00:00+00:00',
  source: 'Vendas publicadas (relatório de vendas do Mercado Livre) e relatório de campanha (Mercado Ads)',
  how_to_read: ['A faixa é o erro médio medido nesse teste com meses anteriores, não um intervalo de confiança.'],
}

function mockApi(body: unknown, calls: Array<{ url: string; method: string; body?: string }> = []) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
    const budget = { status: 'unavailable', month: '2026-12', goal: null, reason: 'Importe o relatório de Campanhas do Mercado Ads.' }
    return new Response(JSON.stringify(init?.method === 'PUT' ? { saved: 1 } : url.includes('goal-budget') ? budget : url.includes('ads-forecast') ? { status: 'insufficient_history', reason: 'Poucos testes.' } : body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('ProjectionView', () => {
  it('mostra o fechamento projetado, a faixa de erro medido e o realizado até ontem', async () => {
    mockApi(OK)
    render(wrap(<ProjectionView />))
    const section = await screen.findByRole('region', { name: 'Fechamento do mês' })
    expect(within(section).getByText('R$ 219.235,65')).toBeTruthy()
    expect(within(section).getByText(/R\$ 195\.338,96 a R\$ 243\.132,34/)).toBeTruthy()
    expect(within(section).getByText(/erro médio medido/i)).toBeTruthy()
    expect(section.textContent).not.toMatch(/intervalo de confiança/i)
    expect(within(section).getByText(/R\$ 52\.243,73/)).toBeTruthy()
    expect(within(section).getByText(/-12,4%/)).toBeTruthy()
    expect(screen.getByTestId('chart')).toBeTruthy()
  })

  it('mostra o teste com meses anteriores: erro médio de cada método e o pior caso', async () => {
    mockApi(OK)
    render(wrap(<ProjectionView />))
    const table = await screen.findByRole('table', { name: 'Erro de cada método no teste' })
    expect(within(table).getByText('Dia da semana (usado)')).toBeTruthy()
    expect(within(table).getByText('10,9%')).toBeTruthy()
    expect(within(table).getByText('13,5%')).toBeTruthy()
    expect(within(table).getByText('15,0%')).toBeTruthy()
    expect(screen.getByText(/9 testes com meses anteriores/)).toBeTruthy()
    expect(screen.getByText(/pior erro medido: 21,0%/i)).toBeTruthy()
  })

  it('quando o dia da semana não bate o ritmo do mês, diz qual método está em uso', async () => {
    mockApi({ ...OK, projection: { ...OK.projection, method: 'ritmo_do_mes' }, backtest: { ...BACKTEST, beats_baseline: false } })
    render(wrap(<ProjectionView />))
    expect(await screen.findByText('Ritmo do mês (usado)')).toBeTruthy()
    expect(screen.getByText(/não errou menos que o ritmo do mês/i)).toBeTruthy()
  })

  it('sem histórico suficiente mostra o motivo e só o ritmo do mês, marcado como não validado', async () => {
    mockApi({
      ...OK, status: 'insufficient_history', projection: null, backtest: null, previous_month: null, growth_vs_previous_pct: null,
      reason: 'Histórico curto: o método precisa de pelo menos 4 semanas de vendas diárias completas.', caveats: [],
      run_rate: { central: '202444.45', validated: false, note: 'Se mantiver o ritmo do mês. Não foi validado contra meses anteriores, então não é previsão.' },
      remaining_days: [], goal: { ...GOAL_NONE, status: 'sem_projecao', weeks: [] },
    })
    render(wrap(<ProjectionView />))
    expect(await screen.findByText(/Histórico curto/)).toBeTruthy()
    expect(screen.getAllByText(/não foi validado/i).length).toBeGreaterThan(0)
    expect(screen.getByText('R$ 202.444,45')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Erro de cada método no teste' })).toBeNull()
  })

  it('sem vendas publicadas oferece importar a planilha', async () => {
    mockApi({ status: 'empty', message: 'Nenhuma venda publicada. Importe a planilha de vendas para ver a projeção.' })
    const onNavigate = vi.fn()
    render(wrap(<ProjectionView onNavigate={onNavigate} />))
    await userEvent.click(await screen.findByRole('button', { name: 'Importar planilha' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })

  it('salva a meta digitada em formato brasileiro e recarrega', async () => {
    const calls = mockApi(OK)
    render(wrap(<ProjectionView />))
    const input = await screen.findByLabelText(/Meta de faturamento/)
    await userEvent.type(input, '250.000,50')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar meta' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true))
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toContain('/api/v1/management/revenue-goal')
    expect(JSON.parse(put.body!)).toMatchObject({ month: '2026-12', target: '250000.50' })
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET').length).toBeGreaterThan(1))
  })

  it('recusa meta inválida sem chamar a API', async () => {
    const calls = mockApi(OK)
    render(wrap(<ProjectionView />))
    await userEvent.type(await screen.findByLabelText(/Meta de faturamento/), 'abc')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar meta' }))
    expect(await screen.findByText(/Valor inválido/)).toBeTruthy()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('sem meta, a tabela semanal mostra o projetado e pede a meta', async () => {
    mockApi(OK)
    render(wrap(<ProjectionView />))
    const table = await screen.findByRole('table', { name: 'Ritmo semanal para a meta' })
    expect(within(table).getByText('R$ 34.310,44')).toBeTruthy()
    expect(within(table).getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.getByText(/Digite a meta do mês/)).toBeTruthy()
  })

  it('com meta mostra o necessário por semana, a diferença e se a projeção alcança', async () => {
    mockApi({
      ...OK,
      goal: {
        ...GOAL_NONE, status: 'ok', target: '240000.00', actual_to_date: '52243.73', projected_central: '219235.65',
        gap: '20764.35', on_track: false, pct_projected_of_target: '91.3', remaining_to_goal: '187756.27',
        required_per_day: '8163.33', projected_per_day: '7249.82',
        weeks: [{ ...WEEKS[0], required: '37000.00' }, { ...WEEKS[1], required: '55000.00' }],
      },
    })
    render(wrap(<ProjectionView />))
    const table = await screen.findByRole('table', { name: 'Ritmo semanal para a meta' })
    expect(within(table).getByText('R$ 37.000,00')).toBeTruthy()
    expect(within(table).getByText('R$ 55.000,00')).toBeTruthy()
    expect(screen.getByText(/R\$ 20\.764,35 abaixo da meta/)).toBeTruthy()
    expect(screen.getByText(/91,3% da meta/)).toBeTruthy()
  })

  it('margem de contribuição aparece como indisponível, com o motivo e o caminho para informar custos', async () => {
    mockApi(OK)
    const onNavigate = vi.fn()
    render(wrap(<ProjectionView onNavigate={onNavigate} />))
    const box = await screen.findByLabelText('Margem de contribuição')
    expect(within(box).getByText(/Indisponível/)).toBeTruthy()
    expect(within(box).getByText(/cobre 0\.0% do faturamento/)).toBeTruthy()
    expect(within(box).getByText(/mínima de 3%/)).toBeTruthy()
    await userEvent.click(within(box).getByRole('button', { name: 'Informar custos' }))
    expect(onNavigate).toHaveBeenCalledWith('costs')
  })

  it('cenário de Ads é rotulado como melhor cenário estimado e separa o que está acima do ROAS objetivo', async () => {
    mockApi(OK)
    render(wrap(<ProjectionView />))
    const section = await screen.findByRole('region', { name: 'Cenário de Ads' })
    expect(within(section).getAllByText(/melhor cenário estimado/i).length).toBeGreaterThan(0)
    expect(within(section).getAllByText(/não é previsão/i).length).toBeGreaterThan(0)
    expect(within(section).getByText(/9,8% do gasto/)).toBeTruthy()
    expect(within(section).getByText(/Nenhuma campanha limitada por orçamento está acima do ROAS objetivo/)).toBeTruthy()
    const table = within(section).getByRole('table', { name: 'Campanhas limitadas por orçamento' })
    expect(within(table).getByText('1.Em Alta')).toBeTruthy()
    expect(within(table).getByText(/abaixo do objetivo/i)).toBeTruthy()
  })

  it('sem campanha limitada por orçamento diz que a verba não é o gargalo', async () => {
    mockApi({ ...OK, ads_scenario: { ...SCENARIO, status: 'sem_limite_por_orcamento', campaigns: [],
      totals: { ...SCENARIO.totals, budget_limited_rows: 0, extra_spend: '0.00', extra_revenue: '0.00', budget_limited_spend_pct: '0.0' } } })
    render(wrap(<ProjectionView />))
    expect(await screen.findByText(/nenhuma campanha-semana esgotou o orçamento/i)).toBeTruthy()
  })

  it('relatório por mês diz os dias da janela, não "4 semanas", e usa o ritmo por semana do servidor', async () => {
    mockApi({ ...OK, ads_scenario: { ...SCENARIO, weeks_used: 4, days_used: 91, per_week: { extra_spend: '119.34', extra_revenue: '2999.89' } } })
    render(wrap(<ProjectionView />))
    const section = await screen.findByRole('region', { name: 'Cenário de Ads' })
    expect(within(section).getByText(/receita atribuída em 91 dias \(13,0 semanas\)/)).toBeTruthy()
    expect(within(section).queryByText(/em 4 semana\(s\)/)).toBeNull()
    expect(within(section).getByText(/R\$\s*2\.999,89 por semana/)).toBeTruthy()
    const table = within(section).getByRole('table', { name: 'Campanhas limitadas por orçamento' })
    expect(within(table).getByText('Períodos limitados')).toBeTruthy()
  })

  it('com semanas inteiras o texto continua falando em semanas', async () => {
    mockApi({ ...OK, ads_scenario: { ...SCENARIO, weeks_used: 4, days_used: 28 } })
    render(wrap(<ProjectionView />))
    const section = await screen.findByRole('region', { name: 'Cenário de Ads' })
    expect(within(section).getByText(/receita atribuída em 4 semana\(s\)/)).toBeTruthy()
    const table = within(section).getByRole('table', { name: 'Campanhas limitadas por orçamento' })
    expect(within(table).getByText('Semanas limitadas')).toBeTruthy()
  })

  it('sem limite por orçamento num relatório por mês fala em período, não em semana', async () => {
    mockApi({ ...OK, ads_scenario: { ...SCENARIO, status: 'sem_limite_por_orcamento', campaigns: [], weeks_used: 4, days_used: 91,
      totals: { ...SCENARIO.totals, budget_limited_rows: 0, extra_spend: '0.00', extra_revenue: '0.00', budget_limited_spend_pct: '0.0' } } })
    render(wrap(<ProjectionView />))
    expect(await screen.findByText(/nenhuma campanha-período esgotou o orçamento do dia em 91 dias \(13,0 semanas\)/i)).toBeTruthy()
  })

  it('sem relatório de campanha some o cenário e a verba diz o que importar', async () => {
    mockApi({ ...OK, ads_scenario: { ...SCENARIO, status: 'empty', campaigns: [], weeks_used: 0, period: null } })
    render(wrap(<ProjectionView />))
    expect(await screen.findByText(/Importe o relatório de Campanhas/)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Cenário de Ads' })).toBeNull()
  })

  it('lista os avisos e a origem dos dados', async () => {
    mockApi(OK)
    render(wrap(<ProjectionView />))
    expect(await screen.findByText(/datas promocionais/)).toBeTruthy()
    expect(screen.getByText(/ficou de fora/)).toBeTruthy()
    expect(screen.getByText(/dados até 08\/12\/2026/)).toBeTruthy()
  })
})
