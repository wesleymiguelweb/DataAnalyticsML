import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import fixture from './fixtures/panel.json'
import { AdsIntelligenceView } from './AdsIntelligenceView'

vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const PANEL = fixture.panel
const PAGE = fixture.page

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

/** Servidor de mentira: o painel e a página da tabela vêm do fixture (saída real da API para dados sintéticos). */
function server(overrides: { panel?: unknown; page?: unknown; status?: number } = {}) {
  const calls: string[] = []
  const fetchMock = vi.fn(async (input: string) => {
    const url = String(input)
    calls.push(url)
    const body = url.includes('/ads-intelligence/ads') ? (overrides.page ?? PAGE) : (overrides.panel ?? PANEL)
    const status = overrides.status ?? 200
    return new Response(JSON.stringify(status === 200 ? body : { detail: 'Persistência local indisponível.' }), {
      status, headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, pageCalls: () => calls.filter((url) => url.includes('/ads-intelligence/ads')) }
}

const lastPageCall = (calls: () => string[]) => {
  const list = calls()
  return new URL(list[list.length - 1], 'http://localhost').searchParams
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function open(onNavigate?: (view: string) => void) {
  const api = server()
  render(wrap(<AdsIntelligenceView onNavigate={onNavigate} />))
  await screen.findByRole('heading', { name: 'O que olhar primeiro' })
  await screen.findByRole('table', { name: 'Anúncios de Ads do relatório' })
  return api
}

describe('AdsIntelligenceView', () => {
  it('abre pelo resumo e pelo que olhar primeiro, com os números do painel e a origem dos dados', async () => {
    await open()
    expect(screen.getByRole('heading', { name: 'Anúncios de Ads' })).toBeInTheDocument()
    const kpis = within(screen.getByRole('region', { name: 'Resumo do período' }))
    expect(kpis.getByText('R$ 981,00')).toBeInTheDocument()                      // gasto
    expect(kpis.getByText('7,16x')).toBeInTheDocument()                          // ROAS
    expect(kpis.getByText('2,95%')).toBeInTheDocument()                          // conversão do clique
    const story = within(screen.getByRole('region', { name: 'O que olhar primeiro' }))
    for (const item of PANEL.story) {
      expect(story.getByText(item.title)).toBeInTheDocument()
      expect(story.getByText(item.text)).toBeInTheDocument()                    // o texto vem pronto do servidor, sem remontagem na tela
    }
    expect(screen.getByText(/período fechado, por isso o recorte de período do topo não muda este painel/)).toBeInTheDocument()
    expect(screen.getByText(/dados até 30\/11\/2026/)).toBeInTheDocument()
    expect(screen.getByText(/sem leitura em tempo real do Mercado Livre/)).toBeInTheDocument()
  })

  it('renderiza e navega pelos recortes sem nenhum aviso do React (chave repetida, propriedade inválida)', async () => {
    const problems = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { pageCalls } = await open()
      const chips = within(screen.getByRole('group', { name: 'Recorte dos anúncios' }))
      await userEvent.click(chips.getByRole('button', { name: /^Faltam cliques para decidir/ }))
      await waitFor(() => expect(lastPageCall(pageCalls).get('verdict')).toBe('sem_venda_aguardar'))
      await userEvent.click(within(screen.getByRole('table', { name: 'Anúncios de Ads do relatório' })).getAllByRole('button', { name: /MLB|Sem título|Fita|Organizador/ })[0])
      expect(problems.mock.calls.map((call) => String(call[0]).slice(0, 120))).toEqual([])
    } finally {
      problems.mockRestore()
    }
  })

  it('cada recorte mostra a contagem que o painel calculou e pede o mesmo filtro ao servidor', async () => {
    const { pageCalls } = await open()
    const counts: Array<[string, number]> = [
      ['Todos', PANEL.ads_total], ['Gastaram e não venderam', PANEL.waste.zero_order_rows],
      ['Sem venda, com evidência', PANEL.waste.running_with_evidence.rows], ['Faltam cliques para decidir', PANEL.waste.still_inconclusive.rows],
      ['Candidatos a mais espaço', PANEL.highlights.rows], ['Já fora do ar', 2],
    ]
    const chips = within(screen.getByRole('group', { name: 'Recorte dos anúncios' }))
    for (const [label, expected] of counts) {
      expect(chips.getByRole('button', { name: new RegExp(`^${label}\\s*${expected.toLocaleString('pt-BR')}$`) })).toBeInTheDocument()
    }
    expect(chips.getByRole('button', { name: 'Todos 104' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(chips.getByRole('button', { name: /^Gastaram e não venderam/ }))
    await waitFor(() => expect(lastPageCall(pageCalls).get('verdict')).toBe('waste'))
    expect(chips.getByRole('button', { name: /^Gastaram e não venderam/ })).toHaveAttribute('aria-pressed', 'true')
    expect(chips.getByRole('button', { name: 'Todos 104' })).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(chips.getByRole('button', { name: /^Faltam cliques para decidir/ }))
    await waitFor(() => expect(lastPageCall(pageCalls).get('verdict')).toBe('sem_venda_aguardar'))
    const params = lastPageCall(pageCalls)
    expect(params.get('status_group')).toBe('no_ar')
    expect([params.get('sort'), params.get('direction')]).toEqual(['clicks_missing', 'asc'])        // o mais perto de decidir primeiro
    expect(within(screen.getByRole('table', { name: 'Anúncios de Ads do relatório' })).getByRole('columnheader', { name: /Limite de gasto sem venda/ })).toBeInTheDocument()
  })

  it('um achado abre a tabela já no recorte dele, e o botão diz quantos anúncios são', async () => {
    const { pageCalls } = await open()
    const story = within(screen.getByRole('region', { name: 'O que olhar primeiro' }))
    const singular = story.getAllByRole('button', { name: 'Ver o anúncio' })                             // 1 caso: singular
    expect(singular).toHaveLength(2)                                                                    // sem venda com evidência e destaque
    await userEvent.click(singular[0])
    await waitFor(() => expect(lastPageCall(pageCalls).get('verdict')).toBe('evidence'))
    expect(lastPageCall(pageCalls).get('status_group')).toBe('no_ar')
    const chips = within(screen.getByRole('group', { name: 'Recorte dos anúncios' }))
    expect(chips.getByRole('button', { name: /^Sem venda, com evidência/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('ordenar pelo cabeçalho refaz a consulta no servidor, sem reordenar só a página mostrada', async () => {
    const { pageCalls } = await open()
    const table = within(screen.getByRole('table', { name: 'Anúncios de Ads do relatório' }))
    expect(table.getAllByRole('row').length).toBe(1 + PAGE.items.length)
    await userEvent.click(table.getByRole('button', { name: /Gasto em Ads/ }))
    await waitFor(() => expect([lastPageCall(pageCalls).get('sort'), lastPageCall(pageCalls).get('direction')]).toEqual(['spend', 'asc']))
    await userEvent.click(table.getByRole('button', { name: /^ROAS$/ }))
    await waitFor(() => expect([lastPageCall(pageCalls).get('sort'), lastPageCall(pageCalls).get('direction')]).toEqual(['roas', 'desc']))
    expect(lastPageCall(pageCalls).get('page')).toBe('1')
  })

  it('a busca vai ao servidor e o filtro de campanha também', async () => {
    const { pageCalls } = await open()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar anúncio' }), 'fita{Enter}')
    await waitFor(() => expect(lastPageCall(pageCalls).get('q')).toBe('fita'))
    await userEvent.click(screen.getByRole('button', { name: 'Limpar a busca' }))
    await waitFor(() => expect(lastPageCall(pageCalls).has('q')).toBe(false))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Campanha' }), 'B')
    await waitFor(() => expect(lastPageCall(pageCalls).get('campaign')).toBe('B'))
  })

  it('o título do anúncio abre o detalhe com a evidência, a ação e a regra de parada; fechar volta à tabela', async () => {
    await open()
    const first = PAGE.items[0]
    const table = within(screen.getByRole('table', { name: 'Anúncios de Ads do relatório' }))
    await userEvent.click(table.getAllByRole('button', { name: new RegExp(`^${first.title}`) })[0])
    const detail = within(await screen.findByRole('article', { name: `Detalhe do anúncio ${first.ad_id}` }))
    expect(detail.getByText(first.evidence)).toBeInTheDocument()
    expect(detail.getByText(first.action)).toBeInTheDocument()
    expect(detail.getByText('Regra de parada:')).toBeInTheDocument()
    expect(detail.getByText(/Este anúncio já passou desse limite/)).toBeInTheDocument()
    expect(detail.getByText('Pedidos esperados')).toBeInTheDocument()
    await userEvent.click(detail.getByRole('button', { name: 'Fechar o detalhe' }))
    expect(screen.queryByRole('article', { name: /Detalhe do anúncio/ })).not.toBeInTheDocument()
  })

  it('totais que não batem com o relatório de campanha aparecem com o tamanho da diferença e sem inventar o motivo', async () => {
    await open()
    const check = PANEL.reconciliation
    const note = within(screen.getByText('Os totais não batem com o relatório de campanha').closest('.ds-callout') as HTMLElement)
    expect(note.getByText(check.message)).toBeInTheDocument()
    expect(note.getByText('R$ 981,00')).toBeInTheDocument()                                  // gasto neste relatório
    expect(note.getByText(/R\$ 540,00 no de campanha/)).toBeInTheDocument()                  // gasto no relatório de campanha
    expect(note.getByText(/\+81,7%/)).toBeInTheDocument()                                    // gap_pct 81.67, uma casa na tela
    await userEvent.click(note.getByText('Ver onde está a diferença'))
    expect(note.getByText(/Só neste relatório: C/)).toBeInTheDocument()
    for (const gap of check.largest_gaps) expect(note.getByText(gap.campaign)).toBeInTheDocument()
  })

  it('totais que conferem aparecem como uma linha discreta, não como alerta', async () => {
    const matching = { status: 'confere', message: 'Os totais conferem com o relatório de campanha do mesmo período: 3 de 3 campanhas iguais.', campaigns_compared: 3, campaigns_matching: 3 }
    server({ panel: { ...PANEL, reconciliation: matching } })
    render(wrap(<AdsIntelligenceView />))
    expect(await screen.findByText(matching.message)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Confere')
    expect(screen.queryByText('Os totais não batem com o relatório de campanha')).not.toBeInTheDocument()
  })

  it('sem relatório de campanha do período, a tela diz que não conferiu e leva à importação', async () => {
    const none = { status: 'sem_base', message: 'Ainda não há relatório de campanha de 2026-11-01 a 2026-11-30 publicado.', campaigns_compared: 0, campaigns_matching: 0 }
    server({ panel: { ...PANEL, reconciliation: none } })
    const onNavigate = vi.fn()
    render(wrap(<AdsIntelligenceView onNavigate={onNavigate} />))
    expect(await screen.findByText('Totais ainda não conferidos')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Importar planilhas' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
  })

  it('quando o mesmo anúncio está em duas campanhas, a tela explica a diferença entre linhas e anúncios', async () => {
    server({ panel: { ...PANEL, totals: { ...PANEL.totals, rows: PANEL.totals.ads + 16 } } })
    render(wrap(<AdsIntelligenceView />))
    await screen.findByRole('table', { name: 'Anúncios de Ads do relatório' })
    expect(screen.getByText(/Cada linha é um anúncio dentro de uma campanha/)).toBeInTheDocument()
    expect(screen.getByText(/120 linhas para 104 anúncios/)).toBeInTheDocument()
    expect(await screen.findByText(/104 de 104 linhas/)).toBeInTheDocument()
  })

  it('sem anúncio repetido entre campanhas não há nota e a contagem fala em anúncios', async () => {
    await open()
    expect(screen.queryByText(/Cada linha é um anúncio dentro de uma campanha/)).not.toBeInTheDocument()
    expect(screen.getByText(/104 de 104 anúncios/)).toBeInTheDocument()
  })

  it('"Ver os anúncios" de uma campanha filtra a tabela por ela', async () => {
    const { pageCalls } = await open()
    await userEvent.click(screen.getByRole('button', { name: 'Ver os anúncios da campanha A' }))
    await waitFor(() => expect(lastPageCall(pageCalls).get('campaign')).toBe('A'))
    expect(screen.getByRole('combobox', { name: 'Campanha' })).toHaveValue('A')
  })

  it('clicar numa leitura lista os anúncios dela e a tela diz qual recorte está ativo', async () => {
    const { pageCalls } = await open()
    const verdicts = within(screen.getByRole('table', { name: 'Leituras dos anúncios' }))
    await userEvent.click(verdicts.getByRole('button', { name: 'Sem venda, ainda inconclusivo' }))
    await waitFor(() => expect(lastPageCall(pageCalls).get('verdict')).toBe('sem_venda_aguardar'))
    expect(screen.getByRole('button', { name: /^Leitura: Sem venda, ainda inconclusivo/ })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: /^Leitura: Sem venda, ainda inconclusivo/ }))
    await waitFor(() => expect(lastPageCall(pageCalls).has('verdict')).toBe(false))
  })

  it('mostra as seções de campanhas, perfis, termos e cobertura com gráficos que só apresentam', async () => {
    await open()
    expect(screen.getAllByTestId('chart').length).toBeGreaterThanOrEqual(4)        // concentração, efeitos, perfis, termos
    expect(screen.getByRole('table', { name: 'Campanhas do relatório de Ads' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Perfis de anúncio' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Termos dos títulos' })).toBeInTheDocument()
    for (const group of PANEL.profiles.groups) expect(screen.getByText(group.label)).toBeInTheDocument()
    const cover = within(screen.getByRole('heading', { name: 'Que análises esta base permite' }).closest('section') as HTMLElement)
    const predictive = PANEL.coverage.find((c) => c.type === 'preditiva')!
    expect(cover.getByText(predictive.note)).toBeInTheDocument()
    expect(cover.getAllByText('Indisponível').length).toBe(PANEL.coverage.filter((c) => c.status === 'indisponivel').length)
  })

  it('sem relatório publicado mostra o estado vazio e leva para a importação, sem buscar anúncios', async () => {
    const empty = { status: 'sem_dados', version: '1', periods: [], ads: [], coverage: PANEL.coverage, how_to_read: [] }
    const { calls } = server({ panel: empty })
    const onNavigate = vi.fn()
    render(wrap(<AdsIntelligenceView onNavigate={onNavigate} />))
    expect(await screen.findByText('Ainda não há relatório de Anúncios patrocinados')).toBeInTheDocument()
    expect(screen.getByText(/Mercado Ads › Relatórios › Anúncios patrocinados/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Importar planilhas' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
    expect(calls.some((url) => url.includes('/ads-intelligence/ads'))).toBe(false)
  })

  it('falha do servidor aparece como erro com nova tentativa, não como tela vazia', async () => {
    server({ status: 503 })
    render(wrap(<AdsIntelligenceView />))
    expect(await screen.findByText('Não foi possível carregar')).toBeInTheDocument()
    expect(screen.getByText('Persistência local indisponível.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument()
  })

  it('resposta em formato inesperado diz o campo, em vez de quebrar no meio do desenho', async () => {
    server({ panel: { ...PANEL, totals: { ...PANEL.totals, spend: 981 } } })
    render(wrap(<AdsIntelligenceView />))
    expect(await screen.findByText(/formato inesperado \(campo totals\.spend/)).toBeInTheDocument()
  })

  it('com vários relatórios, o padrão soma todos e escolher um pede só aquele período', async () => {
    const two = { ...PANEL, periods: [{ from: '2026-10-01', to: '2026-10-31', rows: 5 }, ...PANEL.periods] }
    const { calls } = server({ panel: two })
    render(wrap(<AdsIntelligenceView />))
    const select = await screen.findByRole('combobox', { name: 'Relatório' })
    expect(select).toHaveValue('')                                                        // todos os períodos por padrão
    expect(within(select).getByRole('option', { name: 'Todos os períodos' })).toBeInTheDocument()
    await userEvent.selectOptions(select, '2026-10-01_2026-10-31')
    await waitFor(() => expect(calls.some((url) => url.includes('/ads-intelligence?report=2026-10-01_2026-10-31'))).toBe(true))
  })

  it('pedidos desconhecidos não viram zero: conversão e ticket aparecem como indisponíveis', async () => {
    const unknownOrders = { ...PANEL, totals: { ...PANEL.totals, orders: null, orders_known: false, cvr_percent: null, ticket: null } }
    server({ panel: unknownOrders })
    render(wrap(<AdsIntelligenceView />))
    await screen.findByRole('heading', { name: 'O que olhar primeiro' })
    const kpis = within(screen.getByRole('region', { name: 'Resumo do período' }))
    expect(kpis.getByText('o relatório não traz os pedidos')).toBeInTheDocument()
    expect(kpis.queryByText('0,00%')).not.toBeInTheDocument()
    expect(kpis.getAllByText('—').length).toBeGreaterThanOrEqual(2)
  })

  it('poucos anúncios ou pouco texto: perfis e termos dizem o motivo em vez de inventar grupos', async () => {
    const thin = {
      ...PANEL,
      profiles: { status: 'poucos_dados', rows: 12, reason: 'Perfis precisam de pelo menos 60 anúncios com cliques e gasto; há 12.' },
      terms: { status: 'indisponivel', reason: 'Nenhum termo aparece em 15 anúncios ou mais com R$ 50,00 de gasto.', items: [] },
    }
    server({ panel: thin })
    render(wrap(<AdsIntelligenceView />))
    expect(await screen.findByText('Poucos anúncios para agrupar')).toBeInTheDocument()
    expect(screen.getByText(/pelo menos 60 anúncios/)).toBeInTheDocument()
    expect(screen.getByText('Poucos termos repetidos')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Perfis de anúncio' })).not.toBeInTheDocument()
  })
})
