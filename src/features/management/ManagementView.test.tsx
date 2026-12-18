import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ManagementView } from './ManagementView'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="grafico" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const kpi = (current: string, previous: string, unit = 'money') => ({
  current, previous, unit, change_pct: '10.0', change_abs: '100.00', change_pp: null,
})

const SUMMARY = {
  status: 'ok',
  period: { from: '2026-11-01', to: '2026-11-30', label: 'novembro de 2026', days: 30 },
  previous_period: { from: '2026-10-01', to: '2026-10-31', label: 'outubro de 2026', days: 31 },
  period_source: 'escolhido',
  kpis: {
    faturamento_bruto: kpi('250000.00', '230000.00'),
    pedidos: kpi('1200', '1100', 'count'),
    ticket_medio: kpi('208.33', '209.09'),
    cancelamento_pct: kpi('2.10', '2.40', 'percent'),
    repasse_pct: kpi('78.00', '77.50', 'percent'),
  },
  ads: { spend: '7210.43', attributed_revenue: '100000.00', acos: '7.21', tacos: '2.90', aligned: true, coverage: { from: '2026-11-01', to: '2026-11-30' }, excluded_periods: [] },
  margin: { repasse_ml: '195000.00', repasse_pct: '78.00', left_after_ads_before_cost: '187789.57', left_after_ads_before_cost_pct: '75.11', note: 'Antes do custo do produto.' },
  weeks: [
    { week_start: '2026-11-02', days: 7, partial: false, faturamento_bruto: '60000.00', pedidos: '300', ticket_medio: '200.00' },
    { week_start: '2026-11-09', days: 7, partial: false, faturamento_bruto: '65000.00', pedidos: '310', ticket_medio: '209.68' },
  ],
  products: { gains: [], drops: [] },
  spend_without_sales: [{ listing_id: 'MLB1', title: 'Produto A', spend: '500.00', clicks: '120', enough_clicks: true }],
  spend_without_sales_status: 'evaluated',
  spend_without_sales_reason: null,
  spend_without_sales_total: '500.00',
  spend_without_sales_count: 1,
  spend_without_sales_judged_total: '500.00',
  spend_without_sales_judged_count: 1,
  spend_without_sales_min_clicks: '80',
  budget: { month: '2026-11', totals: { budget: '8000.00', spend: '7210.43', projection: '7210.43', pct_used: '90.13', status: 'no_ritmo' }, coverage: { days: 30, to: '2026-11-30', complete: true } },
  actions: [{ id: 'a1', area: 'Ads', title: 'Campanha abaixo do objetivo', detail: 'Retorno abaixo do ROAS objetivo.', view: 'ads-diagnosis' }],
  data_gaps: [{ id: 'g1', title: 'Custo por SKU', detail: 'Cadastre o custo.', blocks: 'Margem real', view: 'planning', action: 'Abrir custos' }],
}

const STORY = {
  status: 'ok',
  headline: { title: 'novembro de 2026: R$ 250,0 mil em vendas brutas', subtitle: 'Resumo narrado do período.' },
  chapters: [{ id: 'aconteceu', title: 'O que aconteceu', status: 'ok', text: 'Mês fechado.', evidence: [] }],
  next_steps: [],
}

function mockApi(summary: Record<string, unknown> = SUMMARY) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = String(url).includes('period-story') ? STORY : summary
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('ManagementView (Resumo)', () => {
  it('apresenta as quatro etapas da leitura na ordem da análise', async () => {
    mockApi()
    render(wrap(<ManagementView onNavigate={vi.fn()} />))

    const steps = await screen.findAllByRole('region', { name: /^[1-4]\. / })
    expect(steps.map((step) => step.getAttribute('aria-label'))).toEqual([
      '1. O que aconteceu',
      '2. O que fazer agora',
      '3. A prova nos dados',
      '4. O que falta preencher',
    ])
  })

  it('a decisão vem antes da prova, e a manutenção da base vem por último', async () => {
    mockApi()
    render(wrap(<ManagementView onNavigate={vi.fn()} />))

    const decision = await screen.findByRole('region', { name: '2. O que fazer agora' })
    const evidence = screen.getByRole('region', { name: '3. A prova nos dados' })
    const upkeep = screen.getByRole('region', { name: '4. O que falta preencher' })

    // compareDocumentPosition: 4 = o nó passado vem depois no documento
    expect(decision.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(evidence.compareDocumentPosition(upkeep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // a ação continua dentro da etapa de decisão, com o botão que leva à tela
    expect(within(decision).getByText('Campanha abaixo do objetivo')).toBeTruthy()
    expect(within(upkeep).getByText('Custo por SKU')).toBeTruthy()
  })

  it('o tile de verba é um botão de verdade: abre no clique, no Enter e no Espaço', async () => {
    mockApi()
    const onNavigate = vi.fn()
    const user = userEvent.setup()
    render(wrap(<ManagementView onNavigate={onNavigate} />))

    const tile = await screen.findByRole('button', { name: /Verba de Ads/ })

    await user.click(tile)
    expect(onNavigate).toHaveBeenNthCalledWith(1, 'ads-budget')

    // Teclado: um `role="button"` precisa responder aos dois. Como `<button>` nativo, responde sozinho.
    tile.focus()
    expect(document.activeElement).toBe(tile)
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onNavigate.mock.calls.map(([view]) => view)).toEqual(['ads-budget', 'ads-budget', 'ads-budget'])
  })

  it('gasto sem venda não avaliado aparece como indisponível, com o motivo, e não como R$ 0,00', async () => {
    mockApi({
      ...SUMMARY,
      spend_without_sales: [],
      spend_without_sales_status: 'unavailable',
      spend_without_sales_reason: 'Os Ads cobrem 01/12/2026 a 11/12/2026 e as vendas publicadas não cobrem exatamente esses dias.',
      spend_without_sales_total: null,
      spend_without_sales_count: null,
      spend_without_sales_judged_total: null,
      spend_without_sales_judged_count: null,
      spend_without_sales_min_clicks: null,
    })
    render(wrap(<ManagementView onNavigate={vi.fn()} />))

    const card = await screen.findByRole('region', { name: 'Gasto de Ads sem venda nenhuma' })
    expect(within(card).getByText(/Indisponível neste período\. Os Ads cobrem 01\/12\/2026 a 11\/12\/2026/)).toBeTruthy()
    expect(within(card).queryByText(/R\$\s*0,00/)).toBeNull()
    expect(within(card).queryByRole('table')).toBeNull()
  })

  it('a história do período abre o Resumo, antes dos números', async () => {
    mockApi()
    render(wrap(<ManagementView onNavigate={vi.fn()} />))

    const story = await screen.findByRole('region', { name: 'A história do período' })
    const numbers = screen.getByRole('region', { name: '1. O que aconteceu' })
    expect(story.compareDocumentPosition(numbers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
