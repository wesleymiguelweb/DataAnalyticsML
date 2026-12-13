import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WeeklyIndicatorsView } from './WeeklyIndicatorsView'

// Registra a `option` de cada desenho para o teste conferir QUAIS números o gráfico recebeu (o canvas não é legível).
const chart = vi.hoisted(() => ({ options: [] as Array<{ series: Array<{ data: Array<{ value: number | null }> }> }> }))
vi.mock('echarts-for-react', () => ({
  default: (props: { option: { series: Array<{ data: Array<{ value: number | null }> }> } }) => {
    chart.options.push(props.option)
    return <div data-testid="chart" />
  },
}))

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

const indPeriod = (id: string, label: string, unit: string, better: string | null, values: Array<string | null>,
  changes: Array<string | null>, perDay: Array<string | null> | null = null) =>
  ({ id, label, unit, better, values, changes, additive: perDay !== null, per_day: perDay })

// O relatório de campanha veio em blocos de mês (31, 30 e 11 dias), não em semanas: caso real do vendedor.
const MONTHS = {
  ...BODY,
  regular: false,
  weeks: [
    { from: '2026-10-01', to: '2026-10-31', days: 31, campaigns: 11, comparable_with_previous: false },
    { from: '2026-11-01', to: '2026-11-30', days: 30, campaigns: 11, comparable_with_previous: true },
    { from: '2026-12-01', to: '2026-12-11', days: 11, campaigns: 11, comparable_with_previous: false },
  ],
  excluded_partial: [],
  indicators: [
    indPeriod('spend', 'Gasto em Ads', 'currency', null, ['6200.00', '6300.00', '2200.00'], [null, '1.61', null], ['200.00', '210.00', '200.00']),
    indPeriod('attributed_revenue', 'Receita atribuída a Ads', 'currency', 'up', ['62000.00', '90000.00', '44000.00'], [null, '45.16', null], ['2000.00', '3000.00', '4000.00']),
    indPeriod('roas', 'ROAS', 'multiple', 'up', ['10.00', '14.29', '20.00'], [null, '42.86', '39.98']),
    indPeriod('acos', 'ACOS', 'percent', 'down', ['10.00', '7.00', '5.00'], [null, '-3.00', '-2.00']),
  ],
  data_as_of: '2026-12-11',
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

  it('com semanas de verdade não mostra o aviso de relatório fora de semanas', async () => {
    mockApi(BODY)
    render(wrap(<WeeklyIndicatorsView />))
    await screen.findByRole('table', { name: 'Indicadores por semana' })
    expect(screen.queryByText(/não está dividido em semanas/)).toBeNull()
    expect(screen.getByRole('heading', { name: 'Indicadores por semana' })).toBeTruthy()
  })

  it('sem relatório de campanha oferece importar a planilha', async () => {
    mockApi({ status: 'sem_dados', weeks: [], excluded_partial: [], indicators: [], data_as_of: null })
    const onNavigate = vi.fn()
    render(wrap(<WeeklyIndicatorsView onNavigate={onNavigate} />))
    await userEvent.click(await screen.findByRole('button', { name: 'Importar planilha' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })
})

describe('WeeklyIndicatorsView quando o relatório não vem em semanas', () => {
  it('diz que não são semanas e mostra os dias de cada período', async () => {
    mockApi(MONTHS)
    render(wrap(<WeeklyIndicatorsView />))
    expect(await screen.findByText(/O relatório não está dividido em semanas/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Indicadores por período' })).toBeTruthy()
    const table = await screen.findByRole('table', { name: 'Indicadores por período' })
    for (const days of ['31 dias', '30 dias', '11 dias']) expect(within(table).getByText(days)).toBeTruthy()
  })

  it('total só varia contra período comparável; razão varia sempre', async () => {
    mockApi(MONTHS)
    render(wrap(<WeeklyIndicatorsView />))
    const table = await screen.findByRole('table', { name: 'Indicadores por período' })
    const spend = within(table).getByRole('row', { name: /Gasto em Ads/ })
    expect(within(spend).getByText('+1,6%')).toBeTruthy()                 // nov × out: dois meses inteiros
    expect(within(spend).queryAllByText(/%$/)).toHaveLength(1)            // dez (11 dias) × nov (30): não compara o total
    const roas = within(table).getByRole('row', { name: /^ROAS/ })
    expect(within(roas).queryAllByText(/%$/)).toHaveLength(2)             // razão não depende dos dias: compara sempre
  })

  it('mostra a média por dia embaixo do total, para comparar períodos de tamanhos diferentes', async () => {
    mockApi(MONTHS)
    render(wrap(<WeeklyIndicatorsView />))
    const table = await screen.findByRole('table', { name: 'Indicadores por período' })
    const revenue = within(table).getByRole('row', { name: /Receita atribuída a Ads/ })
    for (const perDay of ['R$ 2.000,00/dia', 'R$ 3.000,00/dia', 'R$ 4.000,00/dia']) expect(within(revenue).getByText(perDay)).toBeTruthy()
    const roas = within(table).getByRole('row', { name: /^ROAS/ })
    expect(within(roas).queryAllByText(/\/dia$/)).toHaveLength(0)         // razão não tem "por dia"
  })

  it('o resumo do último período mostra os dias e não compara o total com período de outra duração', async () => {
    mockApi(MONTHS)
    render(wrap(<WeeklyIndicatorsView />))
    const tiles = await screen.findByRole('region', { name: 'Último período' })
    expect(within(tiles).getByText(/01\/12 a 11\/12/)).toBeTruthy()
    expect(within(tiles).getAllByText(/11 dias/).length).toBeGreaterThan(0)
    expect(within(tiles).getAllByText(/não comparável \(30 × 11 dias\)/)).toHaveLength(2)   // gasto e receita
    expect(within(tiles).getByText('+40,0%')).toBeTruthy()                                    // ROAS compara
  })

  it('o gráfico dos totais usa a média por dia, não o total do período', async () => {
    chart.options.length = 0
    mockApi(MONTHS)
    render(wrap(<WeeklyIndicatorsView />))
    expect(await screen.findByRole('img', { name: 'Receita atribuída a Ads por dia (média de cada período)' })).toBeTruthy()
    const option = chart.options[chart.options.length - 1]
    expect(option.series[0].data.map((point) => point.value)).toEqual([2000, 3000, 4000])   // e não 62000, 90000, 44000
  })

  it('o gráfico de uma razão continua usando o próprio valor', async () => {
    chart.options.length = 0
    mockApi(MONTHS)
    render(wrap(<WeeklyIndicatorsView />))
    await screen.findByRole('table', { name: 'Indicadores por período' })
    await userEvent.selectOptions(screen.getByLabelText('Indicador do gráfico'), 'roas')
    expect(await screen.findByRole('img', { name: 'ROAS por período' })).toBeTruthy()
    const option = chart.options[chart.options.length - 1]
    expect(option.series[0].data.map((point) => point.value)).toEqual([10, 14.29, 20])
  })
})
