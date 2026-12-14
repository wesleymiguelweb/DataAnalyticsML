import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PeriodStory } from './PeriodStory'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const STORY = {
  status: 'ok',
  headline: { title: 'janeiro a março de 2026: R$ 131,0 mil em vendas brutas', subtitle: 'De janeiro a março: R$ 131,0 mil em vendas brutas e 1.310 vendas.' },
  chapters: [
    {
      id: 'aconteceu', title: 'O que aconteceu', status: 'ok',
      text: '3 mês(es) fechado(s): R$ 131,0 mil em vendas brutas.',
      evidence: [
        { label: 'Vendas brutas (meses fechados)', value: 'R$ 131,0 mil' },
        { label: 'Conversão dos meses fechados', value: '4,37%' },
      ],
    },
    {
      id: 'ads', title: 'Como o Ads participou', status: 'unavailable',
      text: 'Nenhum mês fechado tem relatório de Ads do mês inteiro.',
      evidence: [],
    },
  ],
  next_steps: [
    { id: 'importar', title: 'Fechar o mês incompleto', detail: 'Exporte o relatório com data final de hoje.', view: 'import' },
  ],
}

function mockApi(status: number, body: unknown) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(String(url))
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('PeriodStory (a história do período)', () => {
  it('conta os capítulos com a evidência e leva ao próximo passo', async () => {
    const onNavigate = vi.fn()
    const calls = mockApi(200, STORY)
    render(wrap(<PeriodStory onNavigate={onNavigate} />))

    expect((await screen.findAllByText(/R\$ 131,0 mil em vendas brutas/)).length).toBeGreaterThan(0)
    expect(screen.getByText('O que aconteceu')).toBeTruthy()
    expect(screen.getByText('Vendas brutas (meses fechados)')).toBeTruthy()
    expect(screen.getByText('4,37%')).toBeTruthy()
    expect(screen.getByText('Indisponível')).toBeTruthy()
    expect(calls.some((url) => url.includes('/api/v1/analytics/period-story'))).toBe(true)

    await userEvent.setup().click(screen.getByRole('button', { name: /Abrir/ }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })

  it('sem meses fechados mostra o motivo e o caminho para importar', async () => {
    mockApi(200, {
      status: 'unavailable',
      headline: { title: 'Ainda não há período para contar', subtitle: 'Importe os relatórios.' },
      chapters: [{ id: 'faltas', title: 'O que falta para contar o resto', status: 'unavailable', text: 'Nenhum relatório publicado.', evidence: [] }],
      next_steps: [{ id: 'importar', title: 'Importar os relatórios do período', detail: 'Em Dados › Importar planilhas.', view: 'import' }],
    })
    render(wrap(<PeriodStory />))
    expect(await screen.findByText('Ainda não há período para contar')).toBeTruthy()
    expect(screen.getByText(/Nenhum relatório publicado/)).toBeTruthy()
  })

  it('erro de leitura vira aviso com nova tentativa, sem quebrar a tela', async () => {
    mockApi(503, { detail: 'Persistência local indisponível.' })
    render(wrap(<PeriodStory />))
    expect(await screen.findByText(/Não foi possível montar a história do período/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Tentar de novo/ })).toBeTruthy()
  })
})
