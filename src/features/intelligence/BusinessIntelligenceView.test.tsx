import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { BusinessIntelligenceView } from './BusinessIntelligenceView'

// O ECharts desenha em canvas, que o jsdom não tem: a tela é conferida pelo texto e pelas tabelas.
vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode, route = '/inteligencia') => (
  <MemoryRouter initialEntries={[route]}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
  </MemoryRouter>
)

function month(overrides: Record<string, unknown> = {}) {
  return {
    month: '2026-10', label: 'out/26', source: 'mes', complete: true, partial_reason: null,
    days_covered: 31, days_in_month: 31, gross: '120000.00', sales_count: '800', units: '1000',
    ticket: '150.00', visits: '40000', conversion_pct: '2.00', canceled_value: '0.00', canceled_count: '0',
    returned_value: '0.00', returned_count: '0', new_buyers: '700', existing_buyers: '30',
    ads_status: 'complete', ads_spend: '2400.00', ads_revenue: '30000.00', ads_note: null,
    media_margin: '117600.00', tacos_gross: '2.00', closed_with_ads: true,
    change_pct: null, change_from: null, comparable: false,
    ...overrides,
  }
}

const PAYLOAD = {
  status: 'ok',
  currency: 'BRL',
  calculated_at: '2026-12-13T12:00:00+00:00',
  data_as_of: '2026-12-11',
  coverage: { from: '2026-10', to: '2026-12', months: 2, complete: 1, partial: ['2026-12'], sources: ['mes'] },
  months: [
    month(),
    month({
      month: '2026-12', label: 'dez/26', complete: false,
      partial_reason: 'O relatório cobre 11 de 31 dias do mês.', days_covered: 11,
      gross: '4000.00', sales_count: '20', ticket: '200.00', conversion_pct: null,
      media_margin: null, tacos_gross: null, closed_with_ads: false, change_pct: null, comparable: false,
    }),
  ],
  result: {
    status: 'partial', basis: 'meses fechados com Ads do mês inteiro', months: ['out/26'],
    months_without_ads: [], gross: '120000.00', ads_spend: '2400.00', media_margin: '117600.00',
    media_margin_pct: '98.00', ads_share_pct: '2.00', ads_months: 1,
    unavailable_components: [
      { id: 'cogs', label: 'Custo da mercadoria (CMV)', short: 'CMV', why: 'Nenhum relatório traz o seu custo de compra.', how_to_fix: 'Cadastre o custo por SKU.' },
      { id: 'tax', label: 'Imposto', short: 'imposto', why: 'Depende do regime tributário.', how_to_fix: 'Informe a regra de imposto.' },
    ],
    note: 'Faturamento menos gasto em Ads é margem de mídia, não lucro: faltam CMV, imposto.',
  },
  where_money_is: {
    status: 'ok',
    period: { from: '2026-09-12', to: '2026-12-11' },
    bands: [
      { key: '0-29', label: 'Até R$ 29', gross: '20000.00', share_pct: '10.0', buyers: '600', buyers_pct: '40.0', conversion_pct: '0.80', gross_per_buyer: '33.33', sales_share_pct: null },
      { key: 'Maior que 129', label: 'Acima de R$ 129', gross: '120000.00', share_pct: '60.0', buyers: '200', buyers_pct: '13.3', conversion_pct: '0.40', gross_per_buyer: '600.00', sales_share_pct: null },
    ],
    buyer_types: [
      { key: 'Novos', label: 'Novos', gross: '180000.00', share_pct: '90.0', buyers: '1400', buyers_pct: '93.3', conversion_pct: '2.10', gross_per_buyer: '128.57', sales_share_pct: '90.0' },
    ],
    note: 'Blocos do relatório de evolução do negócio.',
  },
  products: {
    status: 'partial_actual', basis: 'ads_attributed',
    rows: [
      { position: 1, sold_id: 'MLB1', title: 'Produto caro', revenue: '2000.00', orders: '2', ticket: '1000.00', share_pct: '71.4', orders_share_pct: '4.8', cumulative_pct: '71.4', months: ['2026-10'], margin: null, margin_status: 'unavailable' },
      { position: 2, sold_id: 'MLB2', title: 'Produto barato', revenue: '800.00', orders: '40', ticket: '20.00', share_pct: '28.6', orders_share_pct: '95.2', cumulative_pct: '100.0', months: ['2026-10'], margin: null, margin_status: 'unavailable' },
    ],
    rows_by_orders: [
      { position: 1, sold_id: 'MLB2', title: 'Produto barato', revenue: '800.00', orders: '40', ticket: '20.00', share_pct: '28.6', orders_share_pct: '95.2', cumulative_pct: null, months: ['2026-10'], margin: null, margin_status: 'unavailable' },
      { position: 2, sold_id: 'MLB1', title: 'Produto caro', revenue: '2000.00', orders: '2', ticket: '1000.00', share_pct: '71.4', orders_share_pct: '4.8', cumulative_pct: null, months: ['2026-10'], margin: null, margin_status: 'unavailable' },
    ],
    best_sellers: {
      same_product: false,
      by_revenue: { position: 1, sold_id: 'MLB1', title: 'Produto caro', revenue: '2000.00', orders: '2', ticket: '1000.00', share_pct: '71.4', orders_share_pct: '4.8', cumulative_pct: null, months: ['2026-10'], margin: null, margin_status: 'unavailable' },
      by_orders: { position: 1, sold_id: 'MLB2', title: 'Produto barato', revenue: '800.00', orders: '40', ticket: '20.00', share_pct: '28.6', orders_share_pct: '95.2', cumulative_pct: null, months: ['2026-10'], margin: null, margin_status: 'unavailable' },
    },
    totals: { products: 2, revenue: '2800.00', orders: '42', shown: 2, top10_pct: '100.0', products_to_80_pct: 1 },
    margin: { status: 'unavailable', reason: 'Faltam o custo por SKU e o vínculo anúncio → SKU.', how_to_fix: 'Importe a planilha de vendas.' },
    note: 'Receita de Ads por produto: é atribuição do Mercado Ads.',
  },
  campaign_heatmap: {
    status: 'ok',
    basis: 'gasto do relatório de campanhas',
    note: 'Top 2 campanhas por gasto nos meses fechados.',
    shown: 2,
    campaigns_total: 2,
    months: [{ month: '2026-10', label: 'out/26' }],
    rows: [
      {
        campaign: 'Campanha Alfa', total: '3000.00',
        cells: [{ month: '2026-10', spend: '2400.00', share_pct: '80.0' }],
      },
      {
        campaign: 'Campanha Beta', total: '600.00',
        cells: [{ month: '2026-10', spend: null, share_pct: null }],
      },
    ],
  },
  leaks: [
    {
      id: 'ads-without-sales', severity: 'high', title: 'Anúncio que gastou sem venda atribuída',
      text: '12 anúncios consumiram R$ 900,00 sem nenhuma venda atribuída.',
      value: '900.00', unit: 'money', basis: 'observado', source: 'Relatório de anúncios (Product Ads)',
      evidence: [{ ads: 12, spend: '900.00' }],
    },
    {
      id: 'conversion-drop', severity: 'medium', title: 'Conversão caiu entre meses fechados',
      text: 'A conversão caiu de 2,00% para 1,80%.',
      value: '5000.00', unit: 'money', basis: 'estimado', source: 'Relatório de desempenho',
      evidence: [{ month: '2026-11', conversion_pct: '1.80' }],
    },
  ],
  focus: [
    { id: 'best-seller', title: 'O mais vendido não é o que mais fatura', text: 'Em vendas o primeiro é outro.', source: 'Relatório de vendas por publicidade' },
  ],
  trend: {
    status: 'insufficient_history', months_complete: 1, months_needed: 3,
    reason: 'Tendência exige 3 meses fechados; a base tem 1.',
    how_to_fix: 'Exporte o desempenho dos produtos por mês desde janeiro.',
    points: [{ month: '2026-10', label: 'out/26', gross: '120000.00' }],
    seasonality: { status: 'insufficient_history', months_complete: 1, months_needed: 13, reason: 'Comparar com o ano anterior exige o mesmo mês do ano anterior.', how_to_fix: 'Exporte o ano anterior.', pairs: [] },
  },
  market_share: {
    status: 'unavailable',
    reason: 'Nenhum relatório exportável traz venda de concorrente ou total da categoria.',
    what_would_be_needed: ['Venda total da categoria por período.'],
    do_not_confuse: 'Participação dos Ads nas suas vendas é outra coisa.',
  },
  rules: { gross: 'Vendas brutas incluem canceladas e devolvidas.' },
}

function mockFetch(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json' },
  })))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('BusinessIntelligenceView (inteligência comercial)', () => {
  it('mostra o resultado possível e nomeia o que falta, em vez de chamar a sobra de lucro', async () => {
    mockFetch(PAYLOAD)
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    // espera por um elemento que só existe com dados: o título aparece também no carregamento
    await waitFor(() => expect(screen.getByText('Sobra depois dos Ads')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Inteligência comercial', level: 2 })).toBeInTheDocument()
    expect(screen.getByText(/Não é lucro: ainda falta descontar tarifa, frete, imposto e produto\./)).toBeInTheDocument()
    expect(screen.getByText('Custo da mercadoria (CMV)')).toBeInTheDocument()
    expect(screen.getByText('Cadastre o custo por SKU.')).toBeInTheDocument()
    expect(screen.getAllByText('indisponível').length).toBeGreaterThanOrEqual(2)
  })

  it('marca o mês parcial e não inventa variação, TACOS nem sobra para ele', async () => {
    mockFetch(PAYLOAD)
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    await waitFor(() => expect(screen.getByRole('button', { name: /Ver tabela mês a mês/ })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /Ver tabela mês a mês/ }))
    const row = screen.getByRole('row', { name: /dez\/26/ })
    expect(row).toHaveTextContent('Parcial (11/31)')
    expect(row).toHaveTextContent('mês parcial')          // conversão de mês parcial não é calculada
    expect(screen.getByText('O relatório cobre 11 de 31 dias do mês.')).toBeInTheDocument()
    // a linha do mês parcial traz o faturamento da origem, mas sobra, TACOS e variação ficam em branco
    const cells = row.querySelectorAll('td')
    expect(Array.from(cells).map((cell) => cell.textContent)).toContain('—')
  })

  it('separa o mais vendido do que mais fatura e deixa a margem por produto indisponível', async () => {
    mockFetch(PAYLOAD)
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    await waitFor(() => expect(screen.getByText('Mais vendido (por nº de vendas)')).toBeInTheDocument())
    expect(screen.getByText('Maior receita de Ads')).toBeInTheDocument()
    expect(screen.getByText('Falta custo para a margem por produto')).toBeInTheDocument()
    expect(screen.getByText(/Faltam o custo por SKU e o vínculo anúncio/)).toBeInTheDocument()

    // o ranking troca de critério sem recarregar a página
    const table = screen.getByRole('table', { name: /Produtos por receita de Ads/ })
    expect(table.querySelectorAll('tbody tr')[0]).toHaveTextContent('Produto caro')
    await userEvent.click(screen.getByRole('button', { name: 'Por nº de vendas' }))
    expect(table.querySelectorAll('tbody tr')[0]).toHaveTextContent('Produto barato')
  })

  it('rotula o vazamento estimado como estimado e o observado como observado', async () => {
    mockFetch(PAYLOAD)
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    await waitFor(() => expect(screen.getByText('Anúncio que gastou sem venda atribuída')).toBeInTheDocument())
    expect(screen.getByText('observado')).toBeInTheDocument()
    expect(screen.getByText('estimado')).toBeInTheDocument()
    expect(screen.getByText(/Fonte: Relatório de anúncios \(Product Ads\)/)).toBeInTheDocument()
  })

  it('diz por que sazonalidade e participação de mercado não existem, sem mostrar zero', async () => {
    mockFetch(PAYLOAD)
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    await waitFor(() => expect(screen.getByText('Histórico insuficiente para tendência')).toBeInTheDocument())
    expect(screen.getByText(/Tendência exige 3 meses fechados/)).toBeInTheDocument()
    expect(screen.getByText('Sem fonte: não é possível calcular')).toBeInTheDocument()
    expect(screen.getByText(/Nenhum relatório exportável traz venda de concorrente/)).toBeInTheDocument()
    expect(screen.getByText('Venda total da categoria por período.')).toBeInTheDocument()
  })

  const trendOk = {
    status: 'ok', months_complete: 12, direction: 'alta', avg_change_pct: '1.2', months_up: 7, months_down: 4,
    points: [{ month: '2026-01', label: 'jan/26', gross: '45000.00' }],
    note: 'Variação média por mês entre o primeiro e o último mês fechado.',
  }

  it('doze meses de um ano só: diz que comparar com o ano anterior precisa do mesmo mês do ano anterior', async () => {
    mockFetch({
      ...PAYLOAD,
      trend: {
        ...trendOk,
        seasonality: {
          status: 'insufficient_history', months_complete: 12, months_needed: 13, pairs: [],
          reason: 'Os meses fechados vão de jan/26 a dez/26 (12), e nenhum tem o mesmo mês do ano anterior: meses de um ano só, mesmo que sejam os doze, não formam nenhum par.',
          how_to_fix: 'Exporte Métricas › Desempenho dos produtos por mês e o Evolução do negócio de 01/01/2025 a 31/12/2025.',
        },
      },
    })
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    await waitFor(() => expect(screen.getByText('Comparação com o ano anterior indisponível')).toBeInTheDocument())
    expect(screen.getByText(/meses de um ano só, mesmo que sejam os doze, não formam nenhum par/)).toBeInTheDocument()
    expect(screen.getByText(/de 01\/01\/2025 a 31\/12\/2025/)).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: /mesmo mês do ano anterior/ })).toBeNull()
  })

  it('com o mesmo mês do ano anterior na base, põe cada mês ao lado do par dele', async () => {
    mockFetch({
      ...PAYLOAD,
      trend: {
        ...trendOk,
        seasonality: {
          status: 'ok', months_complete: 15, months_needed: 13,
          reason: '1 mês(es) fechado(s) com o mesmo mês do ano anterior na base.', how_to_fix: 'Exporte o ano anterior.',
          pairs: [{
            month: '2026-01', label: 'jan/26', previous_month: '2025-01', previous_label: 'jan/25',
            gross: '45000.00', previous_gross: '40000.00', change_pct: '12.5', sales_count: '450', previous_sales_count: '400',
          }],
        },
      },
    })
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    const table = await screen.findByRole('table', { name: 'Faturamento de cada mês contra o mesmo mês do ano anterior' })
    const row = table.querySelector('tbody tr')
    expect(row).toHaveTextContent('jan/26 × jan/25')
    expect(row).toHaveTextContent(/45\.000,00/)
    expect(row).toHaveTextContent(/40\.000,00/)
    expect(row).toHaveTextContent('+12,5%')
    expect(screen.queryByText('Comparação com o ano anterior indisponível')).toBeNull()
  })

  it('heatmap campanha × mês mostra gasto e abre o detalhe da célula', async () => {
    mockFetch(PAYLOAD)
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    const cell = await screen.findByRole('button', { name: /Campanha Alfa em out\/26: gasto/ })
    expect(cell).toBeTruthy()
    // célula sem registro não é botão: é ausência marcada, não zero clicável
    expect(screen.queryByRole('button', { name: /Campanha Beta em out\/26/ })).toBeNull()

    await userEvent.click(cell)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toBeTruthy()
    expect(screen.getByText('Campanha Alfa · out/26')).toBeInTheDocument()
    expect(screen.getByText('Participação no gasto da campanha')).toBeInTheDocument()
    expect(screen.getByText('80,0%')).toBeInTheDocument()
  })

  it('base vazia manda importar, sem tela em branco', async () => {
    mockFetch({
      status: 'empty', calculated_at: '2026-12-13T12:00:00+00:00', months: [],
      message: 'Exporte Métricas › Desempenho dos produtos e Evolução do negócio.',
      result: null, where_money_is: null, products: null,
      campaign_heatmap: { status: 'unavailable', reason: 'Nada publicado.', months: [], rows: [] },
      leaks: [], focus: [], trend: null,
      market_share: PAYLOAD.market_share,
    })
    render(wrap(<BusinessIntelligenceView onNavigate={() => {}} />))
    await waitFor(() => expect(screen.getByText('Falta o relatório da conta')).toBeInTheDocument())
    expect(screen.getByText(/Exporte Métricas › Desempenho dos produtos/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importar planilhas' })).toBeInTheDocument()
  })
})
