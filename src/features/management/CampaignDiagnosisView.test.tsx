import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CampaignDiagnosisView, coverageText } from './CampaignDiagnosisView'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const share = (limit: string, classes: Array<{ code: string; rows: number; spend_pct: string | null }>) => ({
  limit, weeks_with_share: classes.reduce((t, c) => t + c.rows, 0), weeks_without_share: 0, classes,
  lost_budget_max: '30', lost_rank_min: '10',
})

const BODY = {
  status: 'ok',
  period: { from: '2026-11-02', to: '2026-11-22' },
  weeks_used: 3,
  weeks_excluded_partial: [{ from: '2026-12-07', to: '2026-12-07', days: 1 }],
  data_as_of: '2026-11-22',
  calculated_at: '2026-12-09T13:00:00+00:00',
  source: 'Relatório de campanha (Mercado Ads › Campanhas), importado das planilhas',
  cap_month: '2026-11',
  money_source: 'campaign_report',
  reconciliation: {
    money_source: 'campaign_report',
    campaign_report: { spend: '900.00', attributed_revenue: '6000.00' },
    ads_report: null,
    difference: null,
    note: 'O dinheiro desta tela vem do relatório de campanha; as telas de Ads usam o relatório por anúncio.',
  },
  totals: { campaigns: 2, spend: '900.00', attributed_revenue: '6000.00', roas: '6.67', acos_percent: '15.00' },
  verdicts: [
    { code: 'abaixo_do_objetivo', label: 'Retorno abaixo do objetivo', campaigns: 1, spend_pct: '66.7' },
    { code: 'candidata_a_verba', label: 'Candidata a mais verba', campaigns: 1, spend_pct: '33.3' },
  ],
  share: { rows_with_share: 6, rows_without_share: 0, lost_budget_max: '30', lost_rank_min: '10',
    classes: [{ code: 'classificacao', rows: 3, spend_pct: '66.7' }, { code: 'orcamento', rows: 3, spend_pct: '33.3' }] },
  campaigns: [
    { campaign: 'Ruim', status: 'Ativa', daily_budget: '50.00', roas_target: '8.00', monthly_cap: null, weeks: 3,
      spend: '600.00', attributed_revenue: '1200.00', roas: '2.00', acos_percent: '50.00', roas_vs_target: 'abaixo', roas_pct_of_target: '25.0',
      share: share('classificacao', [{ code: 'classificacao', rows: 3, spend_pct: '100.0' }]),
      verdict: 'abaixo_do_objetivo', verdict_label: 'Retorno abaixo do objetivo',
      action: 'O retorno ficou abaixo do ROAS objetivo da campanha. Não aumente a verba.',
      evidence: ['3 semana(s) completa(s) analisada(s).', 'Perdeu por classificação em 3 de 3 semana(s).', 'Retorno abaixo do ROAS objetivo.'] },
    { campaign: 'Boa', status: 'Ativa', daily_budget: '50.00', roas_target: '8.00', monthly_cap: '1500.00', weeks: 3,
      spend: '300.00', attributed_revenue: '4800.00', roas: '16.00', acos_percent: '6.25', roas_vs_target: 'acima', roas_pct_of_target: '200.0',
      share: share('orcamento', [{ code: 'orcamento', rows: 3, spend_pct: '100.0' }]),
      verdict: 'candidata_a_verba', verdict_label: 'Candidata a mais verba',
      action: 'Perde impressões por orçamento e o retorno está acima do ROAS objetivo: é candidata a mais verba.',
      evidence: ['3 semana(s) completa(s) analisada(s).', 'Perdeu por orçamento em 3 de 3 semana(s).', 'Retorno acima do ROAS objetivo.'] },
  ],
  method: { window_weeks: 4, min_weeks_per_campaign: 2, budget_loss_limit: '15', rank_loss_limit: '50' },
  how_to_read: ['O retorno é o ROAS bruto de mídia: não é lucro.', 'As ações são hipótese a testar, não efeito medido.'],
}

const EMPTY = { ...BODY, status: 'sem_dados', period: null, weeks_used: 0, totals: null, campaigns: [], verdicts: [], data_as_of: null }

const stub = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(status === 200 ? body : { detail: body }), {
    status, headers: { 'Content-Type': 'application/json' },
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CampaignDiagnosisView', () => {
  it('abre pelo veredito: o que fazer primeiro, com quantas campanhas e quanto do gasto', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    expect(screen.getByRole('heading', { name: 'Diagnóstico de campanhas' })).toBeInTheDocument()
    // grade decorativa no cabeçalho + seções de resumo/vereditos/participação com Reveal
    expect(document.querySelector('canvas[aria-hidden="true"]')).not.toBeNull()
    const first = await screen.findByRole('region', { name: 'O que fazer primeiro' })
    expect(document.querySelectorAll('[data-reveal="in"]').length).toBeGreaterThanOrEqual(3)
    expect(within(first).getByText('Retorno abaixo do objetivo')).toBeInTheDocument()
    expect(within(first).getByText(/66,7% do gasto/)).toBeInTheDocument()
    expect(within(first).getByText('Candidata a mais verba')).toBeInTheDocument()
    expect(within(first).getByText(/33,3% do gasto/)).toBeInTheDocument()
  })

  it('mostra o total de gasto e o retorno bruto sem chamá-lo de lucro', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    await screen.findByRole('region', { name: 'O que fazer primeiro' })
    expect(screen.getByText('R$ 900,00')).toBeInTheDocument()
    expect(screen.getByText('6,67x')).toBeInTheDocument()
    expect(screen.getAllByText(/não é lucro/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/^lucro/i)).not.toBeInTheDocument()
  })

  it('cada campanha traz o retorno contra o objetivo, o limite do mês e a ação', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    const table = await screen.findByRole('table', { name: 'Campanhas' })
    const boa = within(table).getByRole('row', { name: /Boa/ })
    expect(within(boa).getByText('16,00x')).toBeInTheDocument()
    expect(within(boa).getByText(/objetivo 8,00x/)).toBeInTheDocument()
    expect(within(boa).getByText(/200,0% atingido/)).toBeInTheDocument()
    expect(within(boa).getByText('R$ 1.500,00')).toBeInTheDocument()
    expect(within(boa).getByText(/é candidata a mais verba/i)).toBeInTheDocument()
    const ruim = within(table).getByRole('row', { name: /Ruim/ })
    expect(within(ruim).getByText(/Não aumente a verba/)).toBeInTheDocument()
    expect(within(ruim).getByText(/25,0% atingido/)).toBeInTheDocument()
    expect(within(ruim).getByText('—')).toBeInTheDocument() // sem limite digitado: traço, não R$ 0,00
  })

  it('campanha sem gasto ou sem retorno mostra traço, nunca 0,00x', async () => {
    const body = structuredClone(BODY)
    body.campaigns[0] = { ...body.campaigns[0], roas: null as never, acos_percent: null as never, roas_vs_target: 'indisponivel', roas_pct_of_target: null as never,
      verdict: 'sem_gasto', verdict_label: 'Sem gasto', action: 'Não gastou nas semanas analisadas.' }
    stub(body)
    render(wrap(<CampaignDiagnosisView />))
    const table = await screen.findByRole('table', { name: 'Campanhas' })
    expect(within(within(table).getByRole('row', { name: /Ruim/ })).queryByText(/0,00x/)).not.toBeInTheDocument()
  })

  it('explica por que as campanhas perdem impressões com contagem e fatia do gasto, sem média', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    const block = await screen.findByRole('region', { name: 'Por que perdem impressões' })
    expect(within(block).getByText('Limitadas por classificação')).toBeInTheDocument()
    expect(within(block).getAllByText(/3 de 6/)).toHaveLength(2)
    expect(within(block).getAllByText(/% do gasto/).length).toBe(2)
    expect(within(block).getAllByText(/%/)).toHaveLength(2) // só as duas fatias do gasto; nenhum percentual de participação
  })

  it('quando o dinheiro vem do relatório por anúncio mostra a diferença para o de campanha', async () => {
    const body: Record<string, unknown> = structuredClone(BODY)
    body.money_source = 'ads_report'
    body.reconciliation = {
      money_source: 'ads_report',
      campaign_report: { spend: '900.00', attributed_revenue: '6000.00' },
      ads_report: { spend: '880.00', attributed_revenue: '5900.00' },
      difference: { spend: '-20.00', attributed_revenue: '-100.00' },
      note: 'Os dois relatórios do Mercado Livre não fecham no mesmo período.',
    }
    stub(body)
    render(wrap(<CampaignDiagnosisView />))
    const block = await screen.findByRole('region', { name: 'Conferência entre os dois relatórios de Ads' })
    expect(within(block).getByText(/não fecham no mesmo período/i)).toBeInTheDocument()
    expect(within(block).getByText(/gasto R\$ 880,00/)).toBeInTheDocument()
    expect(within(block).getByText(/gasto -R\$ 20,00/)).toBeInTheDocument()
  })

  it('quando o dinheiro vem do relatório de campanha não inventa conferência', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    await screen.findByRole('region', { name: 'O que fazer primeiro' })
    expect(screen.queryByRole('region', { name: 'Conferência entre os dois relatórios de Ads' })).not.toBeInTheDocument()
  })

  it('a evidência de cada campanha fica a um clique e diz de onde veio o veredito', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    const table = await screen.findByRole('table', { name: 'Campanhas' })
    const boa = within(table).getByRole('row', { name: /Boa/ })
    await userEvent.setup().click(within(boa).getByText('Ver evidência'))
    expect(within(boa).getByText('Perdeu por orçamento em 3 de 3 semana(s).')).toBeInTheDocument()
  })

  it('sem nenhum limite digitado não mostra coluna de traços: avisa em uma linha e leva a Limite por campanha', async () => {
    const body = structuredClone(BODY)
    body.campaigns = body.campaigns.map((c) => ({ ...c, monthly_cap: null as never }))
    stub(body)
    const onNavigate = vi.fn()
    render(wrap(<CampaignDiagnosisView onNavigate={onNavigate} />))
    const table = await screen.findByRole('table', { name: 'Campanhas' })
    expect(within(table).queryByText(/^Limite de/)).not.toBeInTheDocument()
    expect(within(table).queryAllByText('—')).toHaveLength(0)
    expect(screen.getByText(/nenhum limite definido para novembro de 2026/i)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Definir limite' }))
    expect(onNavigate).toHaveBeenCalledWith('ads-budget')
  })

  it('avisa quando um período curto ficou de fora das contas', async () => {
    stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    expect(await screen.findByText(/07\/12\/2026/)).toBeInTheDocument()
    expect(screen.getByText(/fora das contas/i)).toBeInTheDocument()
  })

  it('sem relatório publicado orienta o que exportar e leva a Importar, sem tela vazia', async () => {
    stub(EMPTY)
    const onNavigate = vi.fn()
    render(wrap(<CampaignDiagnosisView onNavigate={onNavigate} />))
    expect(await screen.findByText(/relatório de campanha/i)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Importar planilha' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })

  it('trocar as semanas analisadas consulta de novo com o novo valor', async () => {
    const fetchMock = stub(BODY)
    render(wrap(<CampaignDiagnosisView />))
    await screen.findByRole('region', { name: 'O que fazer primeiro' })
    await userEvent.setup().selectOptions(screen.getByLabelText('Semanas analisadas'), '8')
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('weeks=8'))).toBe(true))
  })

  it('erro do servidor aparece com a mensagem, não como tela em branco', async () => {
    stub('Persistência local indisponível.', 503)
    render(wrap(<CampaignDiagnosisView />))
    expect(await screen.findByText('Persistência local indisponível.')).toBeInTheDocument()
  })
})

describe('coverageText', () => {
  it('semanas inteiras mantêm o texto de sempre', () => {
    expect(coverageText({ weeks_used: 3, days_used: 21 })).toBe('Últimas 3 semana(s) completa(s)')
    expect(coverageText({ weeks_used: 4 })).toBe('Últimas 4 semana(s) completa(s)')
  })

  it('exportação de período único diz os dias em vez de "1 semana"', () => {
    expect(coverageText({ weeks_used: 1, days_used: 91 })).toBe('91 dias de dados (13,0 semanas), em 1 período(s)')
  })
})
