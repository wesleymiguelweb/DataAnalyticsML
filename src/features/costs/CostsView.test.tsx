import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CostsView } from './CostsView'

const rate = (field: string, label: string, unit: string, value: string | null) => ({ field, label, unit, value, valid_from: value ? '2000-01-01' : null })
const IMPACT = {
  status: 'partial', period: { from: '2027-02-01', to: '2027-02-28' }, headline: 'Manchete do servidor.', findings: ['Achado do servidor.'],
  coverage: { revenue_pct: '40.00', products_total: 2, products_known: 1 },
  rates: [rate('effective_tax_rate_percent', 'Imposto sobre a venda', 'percent', null), rate('packaging_cost_per_unit', 'Embalagem por unidade', 'currency', null), rate('default_unit_cost_percent', 'Custo padrão', 'percent', null)],
  ladder: [
    { id: 'venda', label: 'Vendas válidas', amount: '1000.00', kind: 'total', pct: '100.00', status: 'ok', reason: null },
    { id: 'custo', label: 'Custo do produto', amount: null, kind: 'out', pct: null, status: 'unavailable', reason: 'Informe o custo.' },
  ],
  ladder_scope: 'covered',
  indicators: [{ id: 'profit', label: 'Lucro da operação', value: null, unit: 'currency', status: 'unavailable', needs: ['imposto sobre a venda'], view: 'cockpit', help: '' }],
  extras: [], options: { basis: { percent: '% da venda', shipment: 'R$ por envio' }, origin: { organica: 'Orgânica' }, delivery: { flex: 'Flex' } },
  sensitivity: [], how_to_read: ['Texto de leitura.'],
}
const PRODUCTS = {
  items: [{ key: 'CAFE-1', kind: 'sku', title: 'Café', units: 10, revenue: '800.00', cumulative_pct: '80.00', average_price: '80.00', max_cost: '59.00', max_cost_after_tax: false, unit_cost: null, cost_origin: null, valid_from: null, contribution: null, margin_pct: null, ads_spend: null, after_ads: null, flag: 'sem_custo' }],
  total: 1, filtered_total: 1, page: 1, page_size: 25, counts: { todos: 1, faltando: 1, prejuizo: 0, com_custo: 0 },
}
const before = { coverage_pct: '40.00', contribution: null, margin_pct: null, break_even_acos: null, after_ads: null, profit: null }

function setup() {
  const puts: Array<{ url: string; body: Record<string, unknown> }> = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === 'PUT') {
      puts.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> })
      return new Response(JSON.stringify({ saved: {}, before, after: { ...before, coverage_pct: '100.00' } }), { status: 200 })
    }
    return new Response(JSON.stringify(url.includes('/costs/impact') ? IMPACT : url.includes('/costs/products') ? PRODUCTS : { items: [], rows: [], by_category: [], total: null }), { status: 200 })
  }))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CostsView /></QueryClientProvider>)
  return puts
}

describe('CostsView', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('mostra a leitura do servidor e diz o que falta em vez de zero', async () => {
    setup()
    expect(await screen.findByText('Manchete do servidor.')).toBeInTheDocument()
    expect(screen.getByText('Falta: imposto sobre a venda.')).toBeInTheDocument()
    expect(screen.getByText('Só os produtos com custo informado.')).toBeInTheDocument()
    expect(screen.queryByText('R$ 0,00')).not.toBeInTheDocument()
  })

  it('grava o custo digitado com vírgula e mostra o antes e depois', async () => {
    const puts = setup()
    fireEvent.change(await screen.findByLabelText('Custo unitário de Café'), { target: { value: '12,50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar custo de CAFE-1' }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].url).toContain('/api/v1/costs/products/CAFE-1')
    expect(puts[0].body).toEqual({ unit_cost: '12.50', valid_from: '2000-01-01' })
    expect(await screen.findByText('Custo de CAFE-1: salvo')).toBeInTheDocument()
    expect(screen.getByText('100,0%', { selector: 'strong' })).toBeInTheDocument()
  })

  it('recusa valor que não é número sem chamar o servidor', async () => {
    const puts = setup()
    fireEvent.change(await screen.findByLabelText('Imposto sobre a venda (%)'), { target: { value: 'seis' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Salvar' })[0])
    expect(await screen.findByRole('alert')).toHaveTextContent('Use um número')
    expect(puts).toHaveLength(0)
  })
})
