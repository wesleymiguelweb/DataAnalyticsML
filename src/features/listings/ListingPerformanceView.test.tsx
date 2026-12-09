import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ListingPerformanceView } from './ListingPerformanceView'

const item = (over: Record<string, unknown>) => ({
  listing_id: '1', title: 'Anúncio', variation: null, sku: null, status: 'Ativa', active: true, visits_unique: '10', sales_count: '1',
  units: '1', gross: '10', conversion_pct: '10', conversion_reliable: false, experience: 'Boa', quality: 'Básica',
  segment: 'vendem', above_average: false, source_row: 7, buyers: '1', ...over,
})

const ITEMS = [
  item({ listing_id: '1001', title: 'Tapete Sala', sku: 'TAP-1', visits_unique: '400', sales_count: '20', gross: '2000', conversion_pct: '5', conversion_reliable: true, above_average: true, source_row: 7 }),
  item({ listing_id: '1005', title: 'Copo Longo', visits_unique: '0', sales_count: '0', gross: '0', conversion_pct: '0', segment: 'sem_visita', status: 'Inativa', active: false, source_row: 11 }),
]

const payload = (query: URLSearchParams) => ({
  available: true,
  periods: [{ period_start: '2026-10-31', period_end: '2026-11-30', rows: 7 }],
  period: { from: '2026-10-31', to: '2026-11-30' },
  notes: ['Vendas brutas vêm arredondadas em reais inteiros pelo Mercado Livre.'],
  calculated_at: '2026-12-08T20:00:00+00:00', data_as_of: '2026-11-30',
  kpis: {
    rows: 120, listings: 120, listings_active: 100, listings_with_visits: 80, listings_with_sales: 18, visits_unique: '76097',
    sales_count: '1942', units: '2486', gross: '248979', conversion_pct: '2.55', visits_without_sales_pct: '37.72', min_visits: 30,
  },
  segments: { vendem: 18, trafego_sem_venda: 5, pouco_trafego: 60, sem_visita: 36, sem_dados: 1, converte_acima_media: 4, experiencia_ruim: 3 },
  segment_labels: { vendem: 'Vendem', trafego_sem_venda: 'Visitas sem venda', pouco_trafego: 'Pouco tráfego', sem_visita: 'Sem visita', sem_dados: 'Sem dados', converte_acima_media: 'Convertem acima da média', experiencia_ruim: 'Experiência de compra ruim' },
  concentration: { listings_with_gross: 18, listings_for_80_pct: 4, top_10_share_pct: '91.5' },
  items: ITEMS, page: Number(query.get('page')), page_size: Number(query.get('page_size')), total: 120, filtered_total: 120,
  has_more: true, sort: `${query.get('sort')}:${query.get('direction')}`, tie_breaker: 'source_row',
})

/** Servidor falso: devolve o mesmo envelope e registra cada URL pedida. */
const fakeServer = (body: (query: URLSearchParams) => unknown = payload) => {
  const calls: URLSearchParams[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const query = new URL(url, 'http://x').searchParams
    calls.push(query)
    return new Response(JSON.stringify(body(query)), { headers: { 'Content-Type': 'application/json' } })
  }))
  return calls
}

const renderView = (onNavigate?: (view: string) => void) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return render(<ListingPerformanceView onNavigate={onNavigate} />, { wrapper })
}

afterEach(() => vi.unstubAllGlobals())

describe('Funil por anúncio', () => {
  it('mostra o resumo do período, os recortes com contagem e as linhas da página', async () => {
    fakeServer()
    renderView()
    expect(await screen.findByText('Tapete Sala')).toBeInTheDocument()
    expect(screen.getByText('76.097')).toBeInTheDocument()            // visitas somadas
    expect(screen.getByText('2,55%')).toBeInTheDocument()             // conversão vendas ÷ visitas
    expect(screen.getByText('37,7%')).toBeInTheDocument()             // visitas que foram para anúncios sem venda
    expect(screen.getByText('18 de 120')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Visitas sem venda 5/ })).toBeInTheDocument()
    expect(screen.getByText(/Vendas brutas vêm arredondadas/)).toBeInTheDocument()
    expect(screen.getByText('Acima da média')).toBeInTheDocument()
    expect(screen.getByText('Inativo')).toBeInTheDocument()
    expect(screen.getByText('5,0%')).toBeInTheDocument()             // conversão confiável: sem selo
  })

  it('marca como amostra pequena a conversão de quem teve poucas visitas', async () => {
    fakeServer((query) => ({ ...payload(query), items: [item({ listing_id: '9', title: 'Poucas visitas', conversion_pct: '10', conversion_reliable: false })] }))
    renderView()
    expect(await screen.findByText(/10,0% · amostra pequena/)).toBeInTheDocument()
  })

  it('escolher um recorte pede ao servidor, volta para a página 1 e mostra a hipótese a conferir', async () => {
    const calls = fakeServer()
    renderView()
    await screen.findByText('Tapete Sala')
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    await waitFor(() => expect(calls.at(-1)?.get('page')).toBe('2'))
    await userEvent.click(screen.getByRole('button', { name: /Visitas sem venda 5/ }))
    await waitFor(() => expect(calls.at(-1)?.get('segment')).toBe('trafego_sem_venda'))
    expect(calls.at(-1)?.get('page')).toBe('1')
    expect(calls.at(-1)?.get('sort')).toBe('visits')  // o maior tráfego perdido primeiro
    expect(calls.at(-1)?.get('direction')).toBe('desc')
    expect(screen.getByText(/o problema parece estar na conversão/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Visitas sem venda 5/ }))  // clicar de novo tira o recorte
    await waitFor(() => expect(calls.at(-1)?.has('segment')).toBe(false))
    expect(calls.at(-1)?.get('sort')).toBe('gross')  // sem recorte, volta à ordem padrão
  })

  it('ordenar pelo cabeçalho pede a ordem ao servidor (maior primeiro; de novo, inverte)', async () => {
    const calls = fakeServer()
    renderView()
    await screen.findByText('Tapete Sala')
    expect(calls.at(0)?.get('sort')).toBe('gross')
    const header = (name: RegExp) => within(screen.getByRole('columnheader', { name })).getByRole('button')
    await userEvent.click(header(/Visitas/))
    await waitFor(() => expect(calls.at(-1)?.get('sort')).toBe('visits'))
    expect(calls.at(-1)?.get('direction')).toBe('desc')
    await userEvent.click(header(/Visitas/))
    await waitFor(() => expect(calls.at(-1)?.get('direction')).toBe('asc'))
    await userEvent.click(header(/Anúncio/))
    await waitFor(() => expect(calls.at(-1)?.get('sort')).toBe('title'))
    expect(calls.at(-1)?.get('direction')).toBe('asc')  // texto começa de A a Z
  })

  it('busca e status viram parâmetros; limpar a busca remove o parâmetro', async () => {
    const calls = fakeServer()
    renderView()
    await screen.findByText('Tapete Sala')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar anúncio' }), 'tapete{Enter}')
    await waitFor(() => expect(calls.at(-1)?.get('q')).toBe('tapete'))
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'inativa')
    await waitFor(() => expect(calls.at(-1)?.get('status')).toBe('inativa'))
    await userEvent.click(screen.getByRole('button', { name: 'Limpar busca' }))
    await waitFor(() => expect(calls.at(-1)?.has('q')).toBe(false))
  })

  it('sem relatório publicado explica o motivo e leva à importação, em vez de uma tela de zeros', async () => {
    fakeServer(() => ({ available: false, periods: [], notes: [], calculated_at: '2026-12-08T20:00:00+00:00', reason: 'Nenhum relatório de desempenho dos anúncios publicado.' }))
    const onNavigate = vi.fn()
    renderView(onNavigate)
    const empty = await screen.findByText('Ainda não há relatório de desempenho dos anúncios')
    expect(within(empty.parentElement as HTMLElement).getByText(/Nenhum relatório de desempenho/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Importar planilhas' }))
    expect(onNavigate).toHaveBeenCalledWith('import')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})

describe('Funil por anúncio: custo, tarifa, taxa e sobra estimada', () => {
  const free = { value: null, source: null, valid_from: null, editable: true, locked_reason: null, included: false }
  const withCosts = (over: Record<string, unknown> = {}) => item({
    listing_id: '1001', title: 'Tapete Sala', sku: 'TAP-1', gross: '2000', units: '20',
    inputs: {
      unit_cost: { ...free, value: '10.00', source: 'manual', valid_from: '2026-10-31', shared_with: 1 },
      fee_rate: { ...free, value: '14.50', source: 'manual', valid_from: '2026-10-31' },
      fixed_fee: { ...free, value: '6.25', source: 'manual', valid_from: '2026-10-31' },
    },
    estimated_result: '1385.00', result_missing: [], ...over,
  })
  const costsPayload = (items: unknown[], extra: Record<string, unknown> = {}) => (query: URLSearchParams) => ({ ...payload(query), items, ...extra })

  it('mostra os três campos e a sobra estimada de cada anúncio', async () => {
    fakeServer(costsPayload([withCosts()]))
    renderView()
    expect(await screen.findByText('Tapete Sala')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Custo do produto/ })).toHaveValue('10,00')
    expect(screen.getByRole('textbox', { name: /Tarifa de venda/ })).toHaveValue('14,50')
    expect(screen.getByRole('textbox', { name: /Taxa fixa/ })).toHaveValue('6,25')
    expect(screen.getByText('R$ 1.385,00')).toBeInTheDocument()
  })

  it('sem os três valores a sobra fica em branco e o motivo diz o que falta', async () => {
    fakeServer(costsPayload([withCosts({
      inputs: { unit_cost: { ...free, shared_with: 1 }, fee_rate: { ...free, value: '14.50', source: 'manual' }, fixed_fee: free },
      estimated_result: null, result_missing: ['unit_cost', 'fixed_fee'],
    })]))
    renderView()
    await screen.findByText('Tapete Sala')
    expect(screen.getByTitle('Falta: custo do produto, taxa fixa.')).toHaveTextContent('—')
  })

  it('ordenar pela sobra estimada pede sort=result ao servidor', async () => {
    const calls = fakeServer(costsPayload([withCosts()]))
    renderView()
    await screen.findByText('Tapete Sala')
    await userEvent.click(within(screen.getByRole('columnheader', { name: /Sobra estimada/ })).getByRole('button'))
    await waitFor(() => expect(calls.at(-1)?.get('sort')).toBe('result'))
    expect(calls.at(-1)?.get('direction')).toBe('desc')
  })

  it('modo privado: custo e sobra aparecem ocultos e a sobra deixa de ordenar', async () => {
    fakeServer(costsPayload([withCosts({
      inputs: {
        unit_cost: { ...free, value: '••••••', source: 'manual', editable: false, masked: true, locked_reason: 'Custos ocultos.', shared_with: 1 },
        fee_rate: { ...free, value: '14.50', source: 'manual' },
        fixed_fee: { ...free, value: '6.25', source: 'manual' },
      },
      estimated_result: '••••••',
    })], { costs_masked: true }))
    renderView()
    await screen.findByText('Tapete Sala')
    expect(screen.getAllByText('••••••')).toHaveLength(2)                 // custo e sobra
    expect(screen.queryByRole('textbox', { name: /Custo do produto/ })).not.toBeInTheDocument()
    expect(screen.queryByText('R$ 1.385,00')).not.toBeInTheDocument()
    expect(within(screen.getByRole('columnheader', { name: /Sobra estimada/ })).queryByRole('button')).not.toBeInTheDocument()
  })
})

