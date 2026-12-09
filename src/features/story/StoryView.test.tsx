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
    const kpis = screen.getByRole('region', { name: 'Números do mês' })
    expect(within(kpis).getAllByText('Indisponível').length).toBeGreaterThanOrEqual(4)
    expect(within(kpis).queryByText(/R\$\s?\d/)).toBeNull()
    expect(screen.queryByRole('img', { name: 'Faturamento por semana' })).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Importar vendas' })[0])
    expect(onNavigate).toHaveBeenCalledWith('import')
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
})
