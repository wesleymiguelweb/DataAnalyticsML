import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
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

describe('Funil por anúncio: custo, tarifa, taxa e sobra estimada (sem o relatório de Vendas)', () => {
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
    expect(screen.getByTitle('Falta: custo do produto, taxa fixa. Ou importe o relatório de Vendas para ver a cascata completa.')).toHaveTextContent('—')
  })

  it('ordenar pela sobra estimada pede sort=result ao servidor', async () => {
    const calls = fakeServer(costsPayload([withCosts()]))
    renderView()
    await screen.findByText('Tapete Sala')
    await userEvent.click(within(screen.getByRole('columnheader', { name: /Sobra após Ads/ })).getByRole('button'))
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
    expect(within(screen.getByRole('columnheader', { name: /Sobra após Ads/ })).queryByRole('button')).not.toBeInTheDocument()
  })
})


describe('Funil por anúncio: resultado com e sem Ads, antes e após Ads', () => {
  const free = { value: null, source: null, valid_from: null, editable: true, locked_reason: null, included: false }
  const noInputs = { unit_cost: { ...free, shared_with: 1 }, fee_rate: free, fixed_fee: free }
  // Vendas 2.000 (600 por publicidade), cancelamentos 100, tarifa 300, frete 150, bônus 20 -> chega 1.470; imposto 6% de 1.900.
  const economics = (over: Record<string, unknown> = {}) => ({
    source: 'vendas', lines: 12, allocated_lines: 0, units: '20', gross: '2000.00', gross_ads: '600.00', gross_organic: '1400.00',
    cancelled: '100.00', refunds: '100.00', fee: '300.00', shipping: '150.00', bonus: '20.00', other_deductions: '0.00', repasse: '1470.00',
    tax: '114.00', packaging: null, before_cost_before_ads: '1356.00', product_cost: null, contribution_before_ads: null,
    spend: '100.00', ads_revenue: '600.00', after_ads_before_cost: '1256.00', contribution_after_ads: null,
    unit_cost: null, acos: '16.67', tacos: '5.00', tax_rate: '6.00', tax_included: true, packaging_included: false, ads_known: true,
    missing: ['unit_cost'],
    pct_of_gross: {
      gross_ads: '30.00', gross_organic: '70.00', refunds: '5.00', fee: '15.00', shipping: '7.50', bonus: '1.00', other_deductions: '0.00',
      repasse: '73.50', tax: '5.70', before_cost_before_ads: '67.80', spend: '5.00', after_ads_before_cost: '62.80',
      product_cost: null, contribution_before_ads: null, contribution_after_ads: null,
    },
    ...over,
  })
  const withCost = (over: Record<string, unknown> = {}) => economics({
    product_cost: '320.00', contribution_before_ads: '1036.00', contribution_after_ads: '936.00', unit_cost: '16.00', missing: [],
    pct_of_gross: { ...economics().pct_of_gross, product_cost: '16.00', contribution_before_ads: '51.80', contribution_after_ads: '46.80' },
    ...over,
  })
  const summary = (over: Record<string, unknown> = {}) => ({
    listings: 1, unmatched_gross: '0.00', sales_vs_report: { report_gross: '2000.00', sales_gross: '2000.00', ratio_pct: '100.00', matches: true, direction: 'ok' },
    gross: '2000.00', gross_ads: '600.00', gross_organic: '1400.00', ads_share_pct: '30.00',
    cancelled: '100.00', refunds: '100.00', fee: '300.00', shipping: '150.00', bonus: '20.00', other_deductions: '0.00', repasse: '1470.00',
    tax: '114.00', packaging: null, before_cost_before_ads: '1356.00', spend: '100.00', after_ads_before_cost: '1256.00',
    pct_of_gross: economics().pct_of_gross, tax_rate: '6.00', tax_included: true, packaging_included: false,
    ads: { known: true, coverage_pct: '100.00', covered_days: 31, period_days: 31, excluded: [] },
    with_cost: {
      listings: 0, gross: '0.00', share_of_gross_pct: '0.00', before_cost_before_ads: '0.00', product_cost: null, contribution_before_ads: null,
      spend: '0.00', contribution_after_ads: null, pct_of_gross: {},
    },
    ...over,
  })
  const listing = (eco: unknown, over: Record<string, unknown> = {}) => item({
    listing_id: '1001', title: 'Tapete Sala', sku: 'TAP-1', gross: '2000', units: '20', inputs: noInputs,
    estimated_result: null, result_missing: ['unit_cost', 'fee_rate', 'fixed_fee'], economics: eco, ...over,
  })
  const serve = (items: unknown[], eco: unknown, extra: Record<string, unknown> = {}) =>
    fakeServer((query) => ({ ...payload(query), items, economics: eco, ...extra }))
  const summaryTable = () => screen.getByRole('table', { name: 'Cascata de resultado do período' })
  const rowOf = (table: HTMLElement, label: RegExp) => within(table).getByRole('row', { name: label })

  it('sem custo do produto mostra tudo até a sobra após Ads e deixa o custo como opcional', async () => {
    serve([listing(economics())], summary())
    renderView()
    await screen.findByText('Tapete Sala')
    const table = summaryTable()
    expect(rowOf(table, /^Vendas brutas/)).toHaveTextContent('R$ 2.000,00')
    expect(rowOf(table, /^com Ads/)).toHaveTextContent('R$ 600,00')
    expect(rowOf(table, /^com Ads/)).toHaveTextContent('30,0%')
    expect(rowOf(table, /sem Ads/)).toHaveTextContent('R$ 1.400,00')
    expect(rowOf(table, /Tarifa do Mercado Livre/)).toHaveTextContent('-R$ 300,00')
    expect(rowOf(table, /Tarifa do Mercado Livre/)).toHaveTextContent('15,0%')
    expect(rowOf(table, /Frete pago por você/)).toHaveTextContent('-R$ 150,00')
    expect(rowOf(table, /Cancelamentos e devoluções/)).toHaveTextContent('-R$ 100,00')
    expect(rowOf(table, /Bônus do Mercado Livre/)).toHaveTextContent('R$ 20,00')
    expect(rowOf(table, /Chega na sua conta/)).toHaveTextContent('R$ 1.470,00')
    expect(rowOf(table, /Imposto \(6\.00% da venda reconhecida\)/)).toHaveTextContent('-R$ 114,00')
    expect(rowOf(table, /Sobra antes do custo do produto e do Ads/)).toHaveTextContent('R$ 1.356,00')
    expect(rowOf(table, /Gasto com Ads/)).toHaveTextContent('-R$ 100,00')
    expect(rowOf(table, /Sobra após Ads, antes do custo/)).toHaveTextContent('R$ 1.256,00')
    // Sem custo: as linhas de contribuição existem, mas aparecem como "—" com o motivo, nunca como R$ 0,00.
    expect(rowOf(table, /^Contribuição antes do Ads/)).toHaveTextContent('—')
    expect(rowOf(table, /^Contribuição após Ads/)).toHaveTextContent('—')
    expect(rowOf(table, /^Custo do produto/)).toHaveTextContent('Opcional')
    expect(rowOf(table, /^Contribuição antes do Ads/)).toHaveClass('is-unknown')
    expect(rowOf(table, /^Sobra após Ads, antes do custo/)).toHaveClass('is-result')
    expect(within(table).queryByText(/R\$ 0,00/)).not.toBeInTheDocument()
  })

  it('com custo informado a contribuição antes e após Ads aparece, só dos anúncios que têm custo', async () => {
    serve([listing(withCost())], summary({
      with_cost: {
        listings: 1, gross: '2000.00', share_of_gross_pct: '100.00', before_cost_before_ads: '1356.00', product_cost: '320.00',
        contribution_before_ads: '1036.00', spend: '100.00', contribution_after_ads: '936.00',
        pct_of_gross: { before_cost_before_ads: '67.80', product_cost: '16.00', contribution_before_ads: '51.80', spend: '5.00', contribution_after_ads: '46.80' },
      },
    }))
    renderView()
    await screen.findByText('Tapete Sala')
    const table = summaryTable()
    expect(within(table).getByText(/Com o custo do produto — só dos 1 anúncios que têm custo/)).toBeInTheDocument()
    expect(rowOf(table, /^Custo do produto/)).toHaveTextContent('-R$ 320,00')
    expect(rowOf(table, /^Contribuição antes do Ads/)).toHaveTextContent('R$ 1.036,00')
    expect(rowOf(table, /^Contribuição antes do Ads/)).toHaveTextContent('51,8%')
    expect(rowOf(table, /^Contribuição após Ads/)).toHaveTextContent('R$ 936,00')
    expect(rowOf(table, /^Contribuição após Ads/)).toHaveTextContent('46,8%')
  })

  it('a coluna mostra a sobra após Ads e, com custo, a contribuição; sem custo não mostra linha de custo', async () => {
    serve([
      listing(withCost(), { listing_id: '1001', title: 'Tapete Sala' }),
      listing(economics(), { listing_id: '1002', title: 'Capacho', sku: 'CAP-1' }),
    ], summary())
    renderView()
    await screen.findByText('Capacho')
    const tapete = screen.getByRole('button', { name: /Ver a cascata de resultado de Tapete Sala/ })
    expect(tapete).toHaveTextContent('R$ 1.256,00')
    expect(tapete).toHaveTextContent('após Ads, antes do custo')
    expect(tapete).toHaveTextContent('com custo: R$ 936,00')
    const capacho = screen.getByRole('button', { name: /Ver a cascata de resultado de Capacho/ })
    expect(capacho).toHaveTextContent('R$ 1.256,00')
    expect(capacho).not.toHaveTextContent('com custo')
  })

  it('sem relatório de Ads que cubra o período o gasto fica em "—" e a coluna cai para antes do Ads', async () => {
    const noAds = {
      spend: null, ads_revenue: null, after_ads_before_cost: null, contribution_after_ads: null, acos: null, tacos: null, ads_known: false,
      missing: ['unit_cost', 'ads_spend'],
      pct_of_gross: { ...economics().pct_of_gross, spend: null, after_ads_before_cost: null },
    }
    serve([listing(economics(noAds))], summary({
      spend: null, after_ads_before_cost: null, pct_of_gross: { ...economics().pct_of_gross, spend: null, after_ads_before_cost: null },
      ads: { known: false, coverage_pct: '48.39', covered_days: 15, period_days: 31, excluded: [] },
    }))
    renderView()
    await screen.findByText('Tapete Sala')
    const table = summaryTable()
    expect(rowOf(table, /Gasto com Ads/)).toHaveTextContent('—')
    expect(rowOf(table, /Gasto com Ads/)).toHaveTextContent('cobre 15 de 31 dias')
    expect(rowOf(table, /Sobra após Ads, antes do custo/)).toHaveTextContent('—')
    const cell = screen.getByRole('button', { name: /Ver a cascata de resultado de Tapete Sala/ })
    expect(cell).toHaveTextContent('antes do Ads e do custo')
    expect(cell).toHaveTextContent('R$ 1.356,00')                      // o número conhecido aparece; não vira "—"
    expect(cell).not.toHaveTextContent('R$ 1.256,00')
  })

  it('avisa quando o relatório de Vendas não cobre o período do relatório de desempenho, e só então', async () => {
    serve([listing(economics())], summary())
    renderView()
    await screen.findByText('Tapete Sala')
    expect(screen.queryByText('O relatório de Vendas não cobre o período inteiro')).not.toBeInTheDocument()
    cleanup()
    serve([listing(economics())], summary({ sales_vs_report: { report_gross: '5000.00', sales_gross: '2000.00', ratio_pct: '40.00', matches: false, direction: 'below' } }))
    renderView()
    await screen.findByText('Tapete Sala')
    const warning = screen.getByText('O relatório de Vendas não cobre o período inteiro').parentElement as HTMLElement
    expect(warning).toHaveTextContent('R$ 2.000,00 em vendas brutas, 40,0% dos R$ 5.000,00')
    expect(warning).toHaveTextContent('31/10/2026 a 30/11/2026')
  })

  it('Vendas maior que o desempenho tem aviso próprio: períodos ou contas diferentes, não "cobertura parcial"', async () => {
    serve([listing(economics())], summary({ sales_vs_report: { report_gross: '2000.00', sales_gross: '6000.00', ratio_pct: '300.00', matches: false, direction: 'above' } }))
    renderView()
    await screen.findByText('Tapete Sala')
    expect(screen.queryByText('O relatório de Vendas não cobre o período inteiro')).not.toBeInTheDocument()
    const warning = screen.getByText('O relatório de Vendas soma mais que o de desempenho').parentElement as HTMLElement
    expect(warning).toHaveTextContent('R$ 6.000,00 em vendas brutas, 300,0% dos R$ 2.000,00')
    expect(warning).toHaveTextContent('mesma conta e do mesmo período')
  })

  it('imposto não declarado aparece como não informado, não como zero', async () => {
    serve([listing(economics({ tax: null, tax_included: false, tax_rate: null }))], summary({ tax: null, tax_included: false, tax_rate: null }))
    renderView()
    await screen.findByText('Tapete Sala')
    const row = rowOf(summaryTable(), /Imposto \(não informado\)/)
    expect(row).toHaveTextContent('—')
    expect(row).toHaveTextContent('Configurações')
  })

  it('o detalhe do anúncio abre como diálogo com a cascata, fecha com Esc e devolve o foco', async () => {
    serve([listing(withCost())], summary())
    renderView()
    await screen.findByText('Tapete Sala')
    const opener = screen.getByRole('button', { name: /Ver a cascata de resultado de Tapete Sala/ })
    await userEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Tapete Sala' })
    expect(dialog.closest('td')).toBeNull()            // fora da célula: não herda alinhamento nem nowrap dela
    expect(within(dialog).getByRole('button', { name: 'Fechar' })).toHaveFocus()
    const table = within(dialog).getByRole('table', { name: 'Cascata de resultado de Tapete Sala' })
    expect(within(table).getByRole('row', { name: /^Contribuição após Ads/ })).toHaveTextContent('R$ 936,00')
    expect(within(table).getByRole('row', { name: /^com Ads/ })).toHaveTextContent('R$ 600,00')
    expect(within(dialog).getByText(/ACOS 16,7%/)).toBeInTheDocument()
    await userEvent.keyboard('{Tab}')
    expect(within(dialog).getByRole('button', { name: 'Fechar' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('a coluna de custo diz que é opcional e o resultado aparece mesmo com o campo vazio', async () => {
    serve([listing(economics())], summary())
    renderView()
    await screen.findByText('Tapete Sala')
    expect(screen.getByRole('columnheader', { name: /Custo \(opcional\)/ })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Custo do produto/ })).toHaveValue('')
    expect(screen.getByRole('button', { name: /Ver a cascata de resultado de Tapete Sala/ })).toHaveTextContent('R$ 1.256,00')
  })

  it('sem vendas no relatório de Vendas explica o que importar e mantém a estimativa do relatório de desempenho', async () => {
    serve([listing(null, { estimated_result: '1385.00', result_missing: [] })], summary({ listings: 0 }))
    renderView()
    await screen.findByText('Tapete Sala')
    expect(screen.getByText('Sem vendas do período no relatório de Vendas')).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Cascata de resultado do período' })).not.toBeInTheDocument()
    const cell = screen.getByText('estimativa').parentElement as HTMLElement
    expect(cell).toHaveTextContent('R$ 1.385,00')
  })

  it('modo privado: contribuição com custo oculta, valores antes do custo seguem visíveis', async () => {
    const masked = withCost({ product_cost: '••••••', contribution_before_ads: '••••••', contribution_after_ads: '••••••', unit_cost: '••••••' })
    serve([listing(masked)], summary({
      with_cost: {
        listings: 1, gross: '2000.00', share_of_gross_pct: '100.00', before_cost_before_ads: '1356.00', product_cost: '••••••',
        contribution_before_ads: '••••••', spend: '100.00', contribution_after_ads: '••••••',
        pct_of_gross: { before_cost_before_ads: '67.80', product_cost: '••••••', contribution_before_ads: '••••••', spend: '5.00', contribution_after_ads: '••••••' },
      },
      masked: true,
    }), { costs_masked: true })
    renderView()
    await screen.findByText('Tapete Sala')
    const table = summaryTable()
    expect(rowOf(table, /^Contribuição após Ads/)).toHaveTextContent('••••••')
    expect(rowOf(table, /^Custo do produto/)).toHaveTextContent('••••••')
    expect(rowOf(table, /Sobra após Ads, antes do custo/)).toHaveTextContent('R$ 1.256,00')
    expect(screen.queryByText('R$ 936,00')).not.toBeInTheDocument()
    expect(screen.queryByText('R$ 320,00')).not.toBeInTheDocument()
    expect(screen.queryByText('R$ 1.036,00')).not.toBeInTheDocument()
  })
})
