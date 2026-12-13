import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { CopilotPanel } from './CopilotPanel'

const wrap = (node: ReactNode, route = '/ferramentas/estrategias') => (
  <MemoryRouter initialEntries={[route]}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
  </MemoryRouter>
)

const PLAYBOOKS = {
  skills: [
    {
      skill_id: 'data_quality', name: 'Qualidade, cobertura e lacunas', roles: ['qualidade_dados'],
      tools: ['data_coverage', 'knowledge_search'],
      instructions: '---\nid: data_quality\n---\n\n# Objetivo\n\nResponder o que existe, até quando existe e o que falta.\n\n# Guardrails\n\n- Lacuna não é zero.',
    },
    {
      skill_id: 'ads_diagnosis', name: 'Diagnóstico de Product Ads', roles: ['diagnostico_ads'],
      tools: ['ads_profitability'],
      instructions: '---\nid: ads_diagnosis\n---\n\n# Objetivo\n\nDiagnosticar gasto e contribuição por anúncio.',
    },
  ],
}

const ANSWER = {
  run_id: 'run-teste-1234',
  status: 'partial',
  role: 'qualidade_dados',
  question: 'Qual é a cobertura dos dados importados e o que está faltando?',
  answer: 'Há lotes publicados, mas a planilha de vendas não cobre o período inteiro.',
  workspace_id: 'ws_principal',
  profile_id: 'loja_oficial',
  evidence: [
    {
      evidence_id: 'ev-1', tool: 'data_coverage', status: 'partial',
      summary: '3 lotes ativos; vendas cobrem 11 de 30 dias.',
      source: 'fatos importados publicados',
    },
  ],
  trace: [
    { index: 0, rationale: 'Pergunta sobre cobertura.', tool: 'data_coverage', observation_status: 'partial', observation_summary: 'cobertura parcial' },
  ],
  warnings: ['Sem Relatório de Vendas completo, margem real fica indisponível.'],
  coverage: 'partial',
  data_as_of: '2026-12-11T15:00:00-03:00',
  calculated_at: '2026-12-13T12:00:00-03:00',
  metric_catalog_version: '1.0.0',
  memory_ref: 'runs/run-teste-1234.md',
}

type Call = { url: string; body: unknown }

function mockFetch(calls: Call[]) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const target = String(url)
    calls.push({ url: target, body: init?.body ? JSON.parse(String(init.body)) : null })
    const body = target.includes('/intelligence/skills') ? PLAYBOOKS : ANSWER
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CopilotPanel (perguntar ao copiloto)', () => {
  it('lista os playbooks do backend com objetivo e ferramentas', async () => {
    mockFetch([])
    render(wrap(<CopilotPanel />))

    expect(await screen.findByText('Qualidade, cobertura e lacunas')).toBeTruthy()
    expect(screen.getByText(/Responder o que existe, até quando existe e o que falta/)).toBeTruthy()
    expect(screen.getByText(/Ferramentas: data_coverage, knowledge_search/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Perguntar com este playbook' })).toHaveLength(2)
  })

  it('perguntar com um playbook envia papel e pergunta-modelo e mostra evidências', async () => {
    const calls = mockFetch([])
    render(wrap(<CopilotPanel />))
    await screen.findByText('Qualidade, cobertura e lacunas')

    await userEvent.click(screen.getAllByRole('button', { name: 'Perguntar com este playbook' })[0])

    expect(await screen.findByText(/Há lotes publicados, mas a planilha de vendas não cobre/)).toBeTruthy()
    expect(screen.getAllByText('data_coverage').length).toBeGreaterThan(0)
    expect(screen.getByText(/Fonte: fatos importados publicados/)).toBeTruthy()
    expect(screen.getByText(/cobertura parcial/)).toBeTruthy()

    const ask = calls.find((call) => call.url.includes('/intelligence/ask'))
    expect(ask).toBeTruthy()
    expect(ask?.body).toMatchObject({
      role: 'qualidade_dados',
      workspace_id: 'ws_principal',
      profile_id: 'loja_oficial',
      question: expect.stringContaining('cobertura'),
    })
  })

  it('papel e pergunta vindos da URL (atalho da área Análises) preenchem o formulário', async () => {
    mockFetch([])
    const route = `/ferramentas/estrategias?role=previsao&question=${encodeURIComponent('Qual é a previsão de gasto de Ads?')}`
    render(wrap(<CopilotPanel />, route))

    const textarea = await screen.findByLabelText('Pergunta')
    expect((textarea as HTMLTextAreaElement).value).toBe('Qual é a previsão de gasto de Ads?')
    expect((screen.getByLabelText('Papel do copiloto') as HTMLSelectElement).value).toBe('previsao')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Perguntar' })).toBeEnabled())
  })
})
