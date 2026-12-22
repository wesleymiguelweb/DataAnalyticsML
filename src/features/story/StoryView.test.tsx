import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StoryView } from './StoryView'
// Gerados pelos seeds sintéticos de tests/test_story.py (novembro inteiro e novembro só até 13/11).
import COMPLETE from './__fixtures__/story_complete.json'
import INCOMPLETE from './__fixtures__/story_incomplete.json'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
vi.mock('echarts-for-react', () => ({ default: ({ 'aria-label': label }: { 'aria-label'?: string }) => <div role="img" aria-label={label} /> }))
vi.mock('../settings/ProfitSettings', () => ({ ProfitSettings: () => null }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('StoryView', () => {
  it('com vendas incompletas, a manchete diz isso e o faturamento não aparece como o do mês', async () => {
    apiMock.mockResolvedValue(INCOMPLETE)
    const onNavigate = vi.fn()
    render(wrap(<StoryView onNavigate={onNavigate} />))
    expect(await screen.findByRole('heading', { level: 1, name: 'Novembro: as vendas importadas não cobrem o mês' })).toBeInTheDocument()
    // grade decorativa atrás da manchete (canvas aria-hidden) e capítulos/cartões com Reveal
    expect(document.querySelector('canvas[aria-hidden="true"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-reveal="in"]').length).toBeGreaterThanOrEqual(1)
    const kpis = screen.getByRole('region', { name: 'Números do mês' })
    expect(within(kpis).getAllByText('Indisponível').length).toBeGreaterThanOrEqual(4)
    expect(within(kpis).queryByText(/R\$\s?\d/)).toBeNull()
    expect(screen.queryByRole('img', { name: 'Faturamento por semana' })).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Importar vendas' })[0])
    expect(onNavigate).toHaveBeenCalledWith('import')
  })

  it('com vendas incompletas e relatório da conta, mostra o total do ML com a fonte e leva à evolução da conta', async () => {
    const story = structuredClone(INCOMPLETE) as Record<string, unknown> & { kpis: Record<string, unknown>; headline: Record<string, unknown> }
    story.headline = { ...story.headline, title: 'Novembro: R$ 31,0 mil em vendas brutas, +12,7% sobre outubro', source: 'account_report' }
    story.kpis = { ...story.kpis, gross: { value: '31000.00', change_pct: '12.7', status: 'account_report', bound: null, partial: false } }
    story.account = { label: 'nov/26', status: 'complete', gross: '31000.00', base_label: 'out/26', change_pct: '12.7', bound: null, source: 'Relatório',
      ads: { status: 'complete', tacos_gross: '2.00', bound: 'upper' } }
    apiMock.mockResolvedValue(story)
    const onNavigate = vi.fn()
    render(wrap(<StoryView onNavigate={onNavigate} />))
    expect(await screen.findByRole('heading', { level: 1, name: /R\$ 31,0 mil em vendas brutas/ })).toBeInTheDocument()
    const kpis = screen.getByRole('region', { name: 'Números do mês' })
    expect(within(kpis).getByText('Vendas brutas')).toBeInTheDocument()
    // TACOS sobre receita líquida segue indisponível; o sobre vendas brutas aparece com o nome certo e como máximo
    expect(within(kpis).getByText('TACOS bruto')).toBeInTheDocument()
    expect(within(kpis).getByText('≤ 2,00%')).toBeInTheDocument()
    expect(within(kpis).getByText(/agregado do ML, inclui canceladas/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ver evolução da conta' }))
    expect(onNavigate).toHaveBeenCalledWith('account-trend')
  })

  it('sem vendas e com o relatório da conta, oferece a evolução da conta', async () => {
    apiMock.mockResolvedValue({ status: 'empty', month: null, alternative: 'account-trend', message: 'Nenhuma venda publicada ainda.' })
    const onNavigate = vi.fn()
    render(wrap(<StoryView onNavigate={onNavigate} />))
    fireEvent.click(await screen.findByRole('button', { name: 'Ver a evolução da conta' }))
    expect(onNavigate).toHaveBeenCalledWith('account-trend')
  })

  it('com o mês coberto, mostra os capítulos, navega entre eles e abre o gráfico como tabela', async () => {
    apiMock.mockResolvedValue(COMPLETE)
    render(wrap(<StoryView onNavigate={vi.fn()} />))
    expect(await screen.findByRole('heading', { level: 1, name: /O faturamento de novembro/ })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Faturamento por semana' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Capítulos' })
    expect(within(nav).getByRole('button', { name: 'Por que mudou' })).toBeInTheDocument()
    const toggles = screen.getAllByRole('button', { name: 'Ver como tabela' })
    fireEvent.click(toggles[0])
    const table = screen.getByRole('table', { name: 'Faturamento por semana' })
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1)
    expect(screen.getByRole('button', { name: 'Ocultar tabela' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('em modo de exemplo, sinaliza claramente e permite abrir o detalhe do indicador', async () => {
    apiMock.mockResolvedValue({ ...COMPLETE, data_mode: 'sample', is_sample: true })
    const onNavigate = vi.fn()
    render(wrap(<StoryView onNavigate={onNavigate} />))
    expect(await screen.findByText('Dados de exemplo')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Importar minhas planilhas' }))
    expect(onNavigate).toHaveBeenCalledWith('import')

    fireEvent.click(screen.getByRole('button', { name: /Detalhar indicador ACOS/i }))
    const dialog = screen.getByRole('dialog', { name: /ACOS/i })
    expect(within(dialog).getByText(/Regra de cálculo/i)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ajustar CPC e ROAS' }))
    expect(onNavigate).toHaveBeenCalledWith('ads-cpc')
  })
})
