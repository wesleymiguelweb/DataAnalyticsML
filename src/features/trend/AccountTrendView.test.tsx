import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AccountTrendView } from './AccountTrendView'
// Gerado pelo seed sintético de tests/test_account_trend.py (jun a nov/26, nov exportado no último dia, Ads de nov).
import TREND from './__fixtures__/account_trend.json'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
vi.mock('echarts-for-react', () => ({ default: () => <div role="img" aria-label="gráfico" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('AccountTrendView', () => {
  it('sem o relatório, diz o que exportar e leva à importação', async () => {
    const onNavigate = vi.fn()
    apiMock.mockResolvedValue({ status: 'unavailable', calculated_at: '2026-12-10T12:00:00+00:00', months: [], rules: {},
      reason: 'Nenhum relatório de desempenho da conta importado. Exporte em Métricas › Desempenho dos produtos.' })
    render(wrap(<AccountTrendView onNavigate={onNavigate} />))
    expect(await screen.findByText('Falta o relatório de desempenho da conta')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importar relatório' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })

  it('mostra leitura, comparação com decomposição que fecha, Ads com limite e qualidade dos dados', async () => {
    apiMock.mockResolvedValue(TREND)
    render(wrap(<AccountTrendView onNavigate={vi.fn()} />))
    // leitura em frases vinda do servidor (o título aparece já no carregamento; espera os dados)
    expect(await screen.findByText(/O maior mês foi jul\/26/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Evolução da conta' })).toBeInTheDocument()
    // comparação padrão: último mês completo contra o anterior
    const section = screen.getByRole('region', { name: 'out/26 contra set/26' })
    expect(within(section).getByText('Variação total')).toBeInTheDocument()
    const effects = within(section).getByRole('list', { name: 'Efeitos, do maior para o menor' })
    expect(within(effects).getAllByRole('listitem').length).toBeGreaterThanOrEqual(5)
    // Ads de novembro: vendas brutas incompletas, TACOS é o máximo
    expect(screen.getByText(/Vendas brutas do mês incompletas/)).toBeInTheDocument()
    // na tabela de Ads (e na frase da leitura): o valor é o máximo, nunca exibido como TACOS exato
    expect(screen.getByText('no máximo 2,00%')).toBeInTheDocument()
    // novembro incompleto e quebra da intenção aparecem como qualidade dos dados, com o porquê
    expect(screen.getByText('nov/26 está incompleto')).toBeInTheDocument()
    expect(screen.getByText(/Intenção de compra não é comparável a partir de out\/26/)).toBeInTheDocument()
  })

  it('trocar o mês comparado pede a nova comparação ao servidor', async () => {
    apiMock.mockResolvedValue(TREND)
    render(wrap(<AccountTrendView onNavigate={vi.fn()} />))
    const select = await screen.findByRole('combobox', { name: 'Mês comparado' })
    fireEvent.change(select, { target: { value: '2026-11' } })
    await vi.waitFor(() => expect(apiMock).toHaveBeenLastCalledWith('/api/v1/analytics/account-trend?target=2026-11'))
    fireEvent.click(screen.getByRole('button', { name: /Do pico \(jul\/26\)/ }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenLastCalledWith('/api/v1/analytics/account-trend?base=2026-07&target=2026-10'))
  })

  it('tabela mês a mês: mês incompleto sem conversão, intenção impossível marcada', async () => {
    apiMock.mockResolvedValue(TREND)
    render(wrap(<AccountTrendView onNavigate={vi.fn()} />))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver tabela mês a mês' }))
    const table = screen.getByRole('table', { name: 'Evolução da conta mês a mês' })
    const nov = within(table).getByRole('row', { name: /nov\/26/ })
    expect(nov).toHaveTextContent('Incompleto')
    expect(nov).toHaveTextContent('mês incompleto')
    expect(nov).toHaveTextContent('(impossível)')
  })

  it('tabela mês a mês: conversão completa traz o intervalo de confiança ao lado do ponto', async () => {
    apiMock.mockResolvedValue(TREND)
    render(wrap(<AccountTrendView onNavigate={vi.fn()} />))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver tabela mês a mês' }))
    const table = screen.getByRole('table', { name: 'Evolução da conta mês a mês' })
    const jun = within(table).getByRole('row', { name: /jun\/26/ })
    // jun/26: 300 vendas em 10.000 visitas = 3,00%, IC de Wilson 95% entre 2,68% e 3,35%
    expect(jun).toHaveTextContent('3,00%')
    expect(jun).toHaveTextContent('(2,68%–3,35%)')
    expect(screen.getByText(/intervalo de confiança de 95% \(Wilson\)/)).toBeInTheDocument()
  })

  it('mês vindo da evolução do negócio é aceito pelo contrato e mostra a origem', async () => {
    const payload = JSON.parse(JSON.stringify(TREND)) as typeof TREND & { months: Array<{ source: string }> }
    payload.months[0].source = 'negocio'
    apiMock.mockResolvedValue(payload)
    render(wrap(<AccountTrendView onNavigate={vi.fn()} />))
    expect(await screen.findByText(/O maior mês foi jul\/26/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ver tabela mês a mês' }))
    const table = screen.getByRole('table', { name: 'Evolução da conta mês a mês' })
    expect(within(table).getByRole('row', { name: /jun\/26/ })).toHaveTextContent('evolução do negócio')
    expect(screen.queryByText('Não foi possível montar a evolução da conta')).not.toBeInTheDocument()
  })

  it('cabeçalho tem grade decorativa e painéis entram com Reveal', async () => {
    apiMock.mockResolvedValue(TREND)
    const { container } = render(wrap(<AccountTrendView onNavigate={vi.fn()} />))
    expect(await screen.findByText(/O maior mês foi jul\/26/)).toBeInTheDocument()
    // grade de fundo é canvas decorativo (aria-hidden), não gráfico auditável
    expect(container.querySelector('canvas[aria-hidden="true"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-reveal="in"]').length).toBeGreaterThanOrEqual(6)
  })
})
