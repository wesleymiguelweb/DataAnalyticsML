import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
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

/**
 * Base parcial: a narrativa cobre toda análise que a base pode sustentar, então vários capítulos saem
 * `unavailable`. Eles ficam recolhidos atrás de um resumo contável — presentes no DOM, nunca omitidos.
 */
const chapter = (id: string, title: string, status: string, text: string, evidence: Array<[string, string]> = []) => ({
  id, title, status, text,
  evidence: evidence.map(([label, value]) => ({ label, value })),
})

const ADS_ONLY_STORY = {
  status: 'partial',
  headline: {
    title: 'Ads: R$ 7.210,43 investidos e R$ 113,9 mil de receita atribuída (15,80× de retorno)',
    subtitle: '10.437.647 impressões pagas viraram 20.618 cliques.',
  },
  chapters: [
    chapter('aconteceu', 'O que aconteceu', 'unavailable', 'Nenhum relatório de desempenho da conta importado.'),
    chapter('funil', 'Do anúncio visto à venda', 'partial', '10.437.647 impressões pagas viraram 20.618 cliques.',
      [['Impressões pagas', '10.437.647'], ['CTR', '0,20%']]),
    chapter('atribuicao', 'Quanto da receita o próprio anúncio vendeu', 'ok', '75,1% direta e 24,9% indireta.',
      [['Receita direta de Ads', 'R$ 85,6 mil (75,1%)']]),
    chapter('rentabilidade', 'Dá para dizer se cada anúncio dá lucro?', 'unavailable', 'Indeterminado: falta custo.'),
    chapter('composicao', 'O que compôs a mudança', 'unavailable', 'Sem dois meses fechados.'),
    chapter('faltas', 'O que falta para contar o resto', 'partial', '3 de 7 capítulos de análise têm fonte.'),
  ],
  next_steps: [
    { id: 'importar', title: 'Importar o Relatório de Vendas', detail: 'Em Dados › Importar planilhas.', view: 'import' },
  ],
}

describe('PeriodStory com base parcial', () => {
  it('conta os capítulos que têm fonte e recolhe os que não têm, dizendo quantos são', async () => {
    mockApi(200, ADS_ONLY_STORY)
    render(wrap(<PeriodStory />))

    expect(await screen.findByText('Do anúncio visto à venda')).toBeTruthy()
    expect(screen.getByText('Quanto da receita o próprio anúncio vendeu')).toBeTruthy()
    expect(screen.getByText('O que falta para contar o resto')).toBeTruthy()

    const summary = screen.getByText(/3 capítulos sem fonte nesta base/)
    const details = summary.closest('details')
    expect(details).toBeTruthy()
    expect(details!.open).toBe(false)
    expect(within(details!).getByText('O que aconteceu')).toBeTruthy()
    expect(within(details!).getByText('Dá para dizer se cada anúncio dá lucro?')).toBeTruthy()
    expect(within(details!).getByText('O que compôs a mudança')).toBeTruthy()
  })

  it('o resumo abre no teclado e revela o motivo de cada capítulo ausente', async () => {
    mockApi(200, ADS_ONLY_STORY)
    render(wrap(<PeriodStory />))

    const summary = await screen.findByText(/3 capítulos sem fonte nesta base/)
    const details = summary.closest('details')!
    await userEvent.setup().click(summary)
    expect(details.open).toBe(true)
    expect(within(details).getByText('Indeterminado: falta custo.')).toBeTruthy()
  })

  it('sem capítulo ausente, nenhum resumo recolhido aparece', async () => {
    mockApi(200, { ...ADS_ONLY_STORY, chapters: ADS_ONLY_STORY.chapters.filter((c) => c.status !== 'unavailable') })
    render(wrap(<PeriodStory />))

    expect(await screen.findByText('Do anúncio visto à venda')).toBeTruthy()
    expect(screen.queryByText(/sem fonte nesta base/)).toBeNull()
  })

  it('a manchete fala do que a base tem, não do que falta', async () => {
    mockApi(200, ADS_ONLY_STORY)
    render(wrap(<PeriodStory />))
    expect(await screen.findByText(/Ads: R\$ 7\.210,43 investidos/)).toBeTruthy()
  })
})
