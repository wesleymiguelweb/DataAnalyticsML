import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WeeklyIndicatorsView } from './WeeklyIndicatorsView'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const ind = (id: string, label: string, unit: string, better: string | null, values: Array<string | null>, changes: Array<string | null>) =>
  ({ id, label, unit, better, values, changes })

const BODY = {
  status: 'ok',
  weeks: [
    { from: '2026-11-09', to: '2026-11-15', campaigns: 11 },
    { from: '2026-11-16', to: '2026-11-22', campaigns: 11 },
    { from: '2026-11-23', to: '2026-11-29', campaigns: 11 },
  ],
  excluded_partial: [{ from: '2026-12-07', to: '2026-12-07', days: 1 }],
  indicators: [
    ind('gross_sales', 'Faturamento bruto da loja', 'currency', 'up', ['60000.00', '62000.00', null], [null, '3.33', null]),
    ind('spend', 'Gasto em Ads', 'currency', null, ['1500.00', '1750.00', '2000.00'], [null, '16.67', '14.29']),
    ind('attributed_revenue', 'Receita atribuída a Ads', 'currency', 'up', ['25000.00', '24000.00', '30000.00'], [null, '-4.00', '25.00']),
    ind('tacos', 'Gasto ÷ faturamento bruto (TACOS)', 'percent', 'down', ['2.50', '2.82', null], [null, '0.32', null]),
    ind('roas', 'ROAS', 'multiple', 'up', ['16.67', '13.71', '15.00'], [null, '-17.74', '9.40']),
    ind('acos', 'ACOS', 'percent', 'down', ['6.00', '7.29', '6.67'], [null, '1.29', '-0.62']),
    ind('orders', 'Pedidos atribuídos', 'count', 'up', ['320', '300', '410'], [null, '-6.25', '36.67']),
    ind('impressions', 'Impressões', 'count', null, ['1200000', '1250000', '1300000'], [null, '4.17', '4.00']),
    ind('clicks', 'Cliques', 'count', null, ['9000', '9500', null], [null, '5.56', null]),
    ind('ctr', 'CTR', 'percent', 'up', ['0.75', '0.76', null], [null, '0.01', null]),
    ind('cpc', 'CPC', 'currency', 'down', ['0.17', '0.18', null], [null, '5.88', null]),
    ind('cvr', 'Conversão de Ads (pedidos ÷ cliques)', 'percent', 'up', ['3.56', '3.16', null], [null, '-0.40', null]),
  ],
  data_as_of: '2026-11-29',
  calculated_at: '2026-12-09T13:00:00+00:00',
  source: 'Relatório de campanha (Mercado Ads › Campanhas) e vendas publicadas (relatório de vendas do Mercado Livre)',
  how_to_read: ['Valor ausente ou denominador zero aparece como "indisponível", nunca como zero.'],
}

function mockApi(body: unknown, urls: string[] = []) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return urls
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('WeeklyIndicatorsView', () => {
  it('mostra uma coluna por semana completa e uma linha por indicador, com os valores formatados', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    const table = await screen.findByRole('table', { name: 'Indicadores por semana' })
    for (const head of ['09/11 a 15/11', '16/11 a 22/11', '23/11 a 29/11']) expect(within(table).getByText(head)).toBeTruthy()
    const spend = within(table).getByRole('row', { name: /Gasto em Ads/ })
    expect(within(spend).getByText('R$ 1.500,00')).toBeTruthy()
    expect(within(spend).getByText('R$ 2.000,00')).toBeTruthy()
    const roas = within(table).getByRole('row', { name: /^ROAS/ })
    expect(within(roas).getByText('16,67x')).toBeTruthy()
    const impressions = within(table).getByRole('row', { name: /Impressões/ })
    expect(within(impressions).getByText('1.200.000')).toBeTruthy()
  })

  it('valor indisponível aparece como indisponível, nunca como zero', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    const table = await screen.findByRole('table', { name: 'Indicadores por semana' })
    const clicks = within(table).getByRole('row', { name: /Cliques/ })
    expect(within(clicks).getByText('indisponível')).toBeTruthy()
    expect(within(clicks).queryByText(/^0$/)).toBeNull()
    const gross = within(table).getByRole('row', { name: /Faturamento bruto da loja/ })
    expect(within(gross).getByText('indisponível')).toBeTruthy()
  })

  it('variação: percentual para valores e pontos percentuais para taxas, com cor pela direção que é melhor', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    const table = await screen.findByRole('table', { name: 'Indicadores por semana' })
    const acos = within(table).getByRole('row', { name: /^ACOS/ })
    const up = within(acos).getByText('+1,29 p.p.')
    expect(up.getAttribute('data-tone')).toBe('bad')          // ACOS subiu: pior
    expect(within(acos).getByText('-0,62 p.p.').getAttribute('data-tone')).toBe('good')
    const roas = within(table).getByRole('row', { name: /^ROAS/ })
    expect(within(roas).getByText('-17,7%').getAttribute('data-tone')).toBe('bad')
    expect(within(roas).getByText('+9,4%').getAttribute('data-tone')).toBe('good')
    const spend = within(table).getByRole('row', { name: /Gasto em Ads/ })
    expect(within(spend).getByText('+16,7%').getAttribute('data-tone')).toBe('neutral')     // gasto não tem lado melhor
  })

  it('resume a última semana completa contra a anterior em quatro números', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    const tiles = await screen.findByRole('region', { name: 'Última semana completa' })
    expect(within(tiles).getByText(/23\/11 a 29\/11/)).toBeTruthy()
    for (const label of ['Gasto em Ads', 'Receita atribuída a Ads', 'ROAS', 'ACOS']) expect(within(tiles).getByText(label)).toBeTruthy()
    expect(within(tiles).getByText('R$ 30.000,00')).toBeTruthy()
    expect(within(tiles).getByText('15,00x')).toBeTruthy()
  })

  it('desenha o gráfico do indicador escolhido', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    expect(await screen.findByTestId('chart')).toBeTruthy()
    const select = screen.getByLabelText('Indicador do gráfico')
    await userEvent.selectOptions(select, 'roas')
    expect((select as HTMLSelectElement).value).toBe('roas')
  })

  it('troca a quantidade de semanas e consulta de novo', async () => {
    const urls = mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    await screen.findByRole('table', { name: 'Indicadores por semana' })
    await userEvent.selectOptions(screen.getByLabelText('Semanas'), '12')
    await waitFor(() => expect(urls.some((u) => u.includes('weeks=12'))).toBe(true))
  })

  it('lista o período curto que ficou de fora e a origem dos dados', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    expect(await screen.findByText(/Fora das contas por serem períodos curtos: 07\/12\/2026 \(1 dia\)/)).toBeTruthy()
    expect(screen.getByText(/dados até 29\/11\/2026/)).toBeTruthy()
  })

  it('sem relatório de campanha oferece importar a planilha', async () => {
    mockApi({ status: 'sem_dados', weeks: [], excluded_partial: [], indicators: [], data_as_of: null })
    const onNavigate = vi.fn()
    render(wrap(<WeeklyIndicatorsView onNavigate={onNavigate} />))
    await userEvent.click(await screen.findByRole('button', { name: 'Importar planilha' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })
})
