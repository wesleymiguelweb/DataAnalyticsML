import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RoutineView } from './RoutineView'
import { bandLabel } from './bandLabel'
// Gerados pelo seed sintético de tests/test_routine.py (tráfego por dia de 01/10 a 09/12, a última semana vendendo
// mais e 09/12 disparando; 8 semanas de Ads; retrato de preços de 05/12). Nenhum dado real.
import WEEK from './__fixtures__/routine_week.json'
import DAY from './__fixtures__/routine_day.json'
import EMPTY from './__fixtures__/routine_empty.json'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('RoutineView', () => {
  it('semana: janela fechada contra a anterior, leituras com variação, preços e o que exportar', async () => {
    apiMock.mockResolvedValue(WEEK)
    const onNavigate = vi.fn()
    render(wrap(<RoutineView onNavigate={onNavigate} />))
    expect(await screen.findByText(/Semanal: 30\/11\/2026 a 06\/12\/2026 \(7 dias\)/)).toBeInTheDocument()
    expect(apiMock).toHaveBeenCalledWith('/api/v1/management/routine?cadence=week')
    expect(screen.getByText(/Comparada com: 23\/11\/2026 a 29\/11\/2026/)).toBeInTheDocument()

    const gross = screen.getByRole('article', { name: 'Vendas brutas' })
    expect(within(gross).getByText('R$ 21.105,00')).toBeInTheDocument()
    expect(within(gross).getByText('+20,0%')).toHaveClass('text-positive')
    expect(within(gross).getByText('Janela anterior: R$ 17.587,50')).toBeInTheDocument()
    // o nome vem do glossário e a explicação aparece ao passar o mouse
    expect(within(gross).getByText('Vendas brutas')).toHaveAttribute('title', expect.stringContaining('antes de tarifas'))
    // percentual compara em pontos percentuais; TACOS caindo é bom
    const conversion = screen.getByRole('article', { name: 'Conversão' })
    expect(within(conversion).getByText('+0,23 p.p.')).toHaveClass('text-positive')
    const tacos = screen.getByRole('article', { name: 'TACOS bruto' })
    expect(within(tacos).getByText('-0,05 p.p.')).toHaveClass('text-positive')
    // sem planilha de vendas: indisponível com o motivo, nunca zero
    const sales = screen.getByRole('region', { name: 'Planilha de vendas' })
    expect(within(sales).getByText('Nenhuma venda importada.')).toBeInTheDocument()
    expect(within(sales).queryByText('R$ 0,00')).toBeNull()

    const todo = screen.getByRole('list', { name: 'Exportações pendentes' })
    const items = within(todo).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Planilha de vendas'),
      expect.stringContaining('Desempenho das publicações'),
    ])
    expect(items[1]).toHaveTextContent('30/11/2026 a 06/12/2026')
    fireEvent.click(screen.getByRole('button', { name: 'Importar planilhas' }))
    expect(onNavigate).toHaveBeenCalledWith('import')

    expect(screen.getByRole('region', { name: 'Preços: retrato de 05/12/2026' })).toHaveTextContent(/outros canais onde você vende, não o preço de concorrentes/)
    const coverage = screen.getByRole('list', { name: 'Cobertura de cada fonte na janela' })
    const traffic = within(coverage).getByRole('listitem', { name: 'Desempenho dos produtos por dia' })
    expect(traffic).toHaveTextContent('Completa')
    expect(traffic).toHaveTextContent('7 de 7 dias')
    expect(within(coverage).getByRole('listitem', { name: 'Desempenho dos produtos por mês' })).toHaveTextContent('Não se aplica')
    // preços: contagens de linhas não se confundem com anúncios
    const prices = screen.getByRole('region', { name: 'Preços: retrato de 05/12/2026' })
    expect(within(prices).getByText('Linhas mais caras aqui que nos outros canais')).toBeInTheDocument()
    expect(within(prices).getByText('2 linhas (anúncio × variação)')).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Rotina Diário' })).toBeInTheDocument()
  })

  it('diário: faixa do mesmo dia da semana, fora da faixa sinalizado, Ads indisponível por grão', async () => {
    apiMock.mockResolvedValue(WEEK)
    render(wrap(<RoutineView onNavigate={vi.fn()} />))
    await screen.findByText(/Semanal:/)
    apiMock.mockResolvedValue(DAY)
    fireEvent.click(screen.getByRole('button', { name: 'Diário' }))
    expect(await screen.findByText(/Diário: 09\/12\/2026 \(1 dia\)/)).toBeInTheDocument()
    expect(apiMock).toHaveBeenLastCalledWith('/api/v1/management/routine?cadence=day')
    const gross = screen.getByRole('article', { name: 'Vendas brutas' })
    expect(within(gross).getByText('Fora da faixa')).toBeInTheDocument()
    expect(within(gross).getByText(/Faixa nas 4 últimas quartas: R\$ 2\.512,50 a R\$ 3\.015,00 \(média R\$ 2\.638,12\)/)).toBeInTheDocument()
    // média de contagem com centavos: 26,25 vendas por dia, não 26
    expect(within(screen.getByRole('article', { name: 'Quantidade de vendas' })).getByText(/média 26,25/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Ads' })).getByText('Ads vêm por semana: não respondem por um dia.')).toBeInTheDocument()
    expect(screen.getByText('Nada a exportar para esta janela')).toBeInTheDocument()
  })

  it('30 dias pede o recorte e a âncora vai para o servidor; dia futuro nunca é oferecido', async () => {
    apiMock.mockResolvedValue(WEEK)
    render(wrap(<RoutineView onNavigate={vi.fn()} />))
    await screen.findByText(/Semanal:/)
    expect(screen.queryByRole('group', { name: 'Recorte' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '30 dias' }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenLastCalledWith('/api/v1/management/routine?cadence=30&align=weeks'))
    fireEvent.click(within(screen.getByRole('group', { name: 'Recorte' })).getByRole('button', { name: 'Dias corridos' }))
    await vi.waitFor(() => expect(apiMock).toHaveBeenLastCalledWith('/api/v1/management/routine?cadence=30&align=days'))
    const input = screen.getByLabelText('Último dia da análise')
    expect(input).toHaveAttribute('max', '2026-12-09')
    fireEvent.change(input, { target: { value: '2026-11-30' } })
    await vi.waitFor(() => expect(apiMock).toHaveBeenLastCalledWith('/api/v1/management/routine?cadence=30&align=days&anchor=2026-11-30'))
    fireEvent.click(screen.getByRole('button', { name: 'Voltar para ontem' }))
    // volta para a chave sem âncora (o servidor usa ontem); o botão some
    expect(screen.queryByRole('button', { name: 'Voltar para ontem' })).toBeNull()
  })

  it('sem nenhuma fonte: diz que não há leitura e lista o que exportar com datas', async () => {
    apiMock.mockResolvedValue(EMPTY)
    render(wrap(<RoutineView onNavigate={vi.fn()} />))
    expect(await screen.findByText('Nenhuma leitura disponível para esta janela')).toBeInTheDocument()
    const items = within(screen.getByRole('list', { name: 'Exportações pendentes' })).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Desempenho dos produtos por dia')
    expect(items[0]).toHaveTextContent('23/11/2026 a 06/12/2026') // a janela e a semana de comparação
    expect(screen.queryByRole('region', { name: /Preços: retrato/ })).toBeNull()
  })

  it('erro do servidor aparece com a mensagem', async () => {
    apiMock.mockRejectedValue(new Error('Sem permissão para este workspace.'))
    render(wrap(<RoutineView onNavigate={vi.fn()} />))
    expect(await screen.findByText('Sem permissão para este workspace.')).toBeInTheDocument()
  })

  it('rótulo da faixa concorda em gênero com o dia da semana', () => {
    expect(bandLabel('2026-12-09', 4)).toBe('nas 4 últimas quartas')
    expect(bandLabel('2026-12-05', 3)).toBe('nos 3 últimos sábados')
    expect(bandLabel('2026-12-06', 4)).toBe('nos 4 últimos domingos')
  })
})
