import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MinimumRoasCard } from './MinimumRoasCard'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const BASE_INPUTS = {
  sale_price: '100.00', product_cost: null, platform_fee_percent: null,
  freight_cost: null, tax_rate_percent: null, other_costs: null, actual_roas: '3.50',
}

function resultBody(overrides: Record<string, unknown> = {}) {
  return {
    status: 'ok',
    minimum_roas_status: 'ok',
    verdict_vs_actual: 'below_minimum',
    value_origin: 'scenario_user_declared',
    currency_code: 'BRL',
    calculated_at: '2026-12-12T00:00:00+00:00',
    inputs: {
      sale_price: '100.00', product_cost: '40.00', platform_fee_percent: '12.00',
      freight_cost: '13.00', tax_rate_percent: '10.00', other_costs: '0.00', actual_roas: '3.50',
    },
    breakdown: [],
    results: {
      total_costs_before_ads: '75.00', contribution_before_ads: '25.00',
      margin_before_ads_percent: '25.00', minimum_roas: '4.00',
      break_even_acos_percent: '25.00', max_spend_per_sale: '25.00', actual_roas: '3.50',
    },
    unavailable_components: [],
    missing_labels: [],
    warnings: [],
    formula: {},
    ...overrides,
  }
}

/** Servidor de mentira: responde ao cenário a partir do corpo enviado, como a API real. */
function server() {
  const bodies: Array<Record<string, string | null>> = []
  const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, string | null>
    bodies.push(payload)
    const complete = payload.product_cost != null && payload.commission_percent != null
      && payload.freight_cost != null && payload.tax_percent != null && payload.other_costs != null
    const body = payload.product_cost === '65.00'
      ? resultBody({
        status: 'no_space', minimum_roas_status: 'no_space', verdict_vs_actual: 'unavailable',
        results: {
          total_costs_before_ads: '100.00', contribution_before_ads: '0.00',
          margin_before_ads_percent: '0.00', minimum_roas: null,
          break_even_acos_percent: '0.00', max_spend_per_sale: null, actual_roas: '3.50',
        },
      })
      : complete
        ? resultBody()
        : resultBody({
          status: 'partial', minimum_roas_status: 'unavailable', verdict_vs_actual: 'unavailable',
          inputs: { ...BASE_INPUTS, sale_price: payload.sale_price },
          results: {
            total_costs_before_ads: null, contribution_before_ads: null,
            margin_before_ads_percent: null, minimum_roas: null,
            break_even_acos_percent: null, max_spend_per_sale: null, actual_roas: '3.50',
          },
          unavailable_components: ['product_cost'],
          missing_labels: ['Custo do produto'],
        })
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { bodies }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('MinimumRoasCard', () => {
  it('usa o ticket do anúncio como preço inicial e mostra o que falta sem virar zero', async () => {
    server()
    render(wrap(<MinimumRoasCard initialSalePrice="100.00" actualRoas="3.50" />))

    expect(screen.getByLabelText('Preço de venda (R$)')).toHaveValue('100,00')
    expect(screen.getByText(/ROAS real no relatório:/)).toBeInTheDocument()
    expect(screen.getByText('3,50x')).toBeInTheDocument()
    expect(await screen.findByText('Falta informar para concluir')).toBeInTheDocument()
    expect(screen.getByText(/Valor vazio não vira zero/)).toBeInTheDocument()
  })

  it('com os custos do exemplo (sobram 25 de 100) mostra ROAS mínimo 4,00x e prejuízo abaixo dele', async () => {
    const { bodies } = server()
    render(wrap(<MinimumRoasCard initialSalePrice="100.00" actualRoas="3.50" />))

    await userEvent.type(screen.getByLabelText('Custo do produto (R$)'), '40')
    await userEvent.type(screen.getByLabelText('Comissão (%)'), '12')
    await userEvent.type(screen.getByLabelText('Frete/envio por venda (R$)'), '13')
    await userEvent.type(screen.getByLabelText('Imposto (%)'), '10')
    await userEvent.type(screen.getByLabelText('Outros custos por venda (R$)'), '0,00')

    expect(await screen.findByText('4,00x')).toBeInTheDocument()
    expect(screen.getByText('Abaixo do mínimo')).toBeInTheDocument()
    expect(screen.getByText(/prejuízo por venda atribuída/)).toBeInTheDocument()
    // Contribuição e gasto máximo por venda são os mesmos 25,00; margem e ACOS máximo, os mesmos 25,00%.
    expect(screen.getAllByText('R$ 25,00')).toHaveLength(2)
    expect(screen.getAllByText('25,00%')).toHaveLength(2)
    await waitFor(() => {
      const last = bodies[bodies.length - 1]
      expect(last).toMatchObject({ product_cost: '40.00', commission_percent: '12.00', actual_roas: '3.50' })
    })
  })

  it('sem contribuição positiva mostra sem espaço em vez de ROAS inventado', async () => {
    server()
    render(wrap(<MinimumRoasCard initialSalePrice="100.00" actualRoas="3.50" />))

    await userEvent.type(screen.getByLabelText('Custo do produto (R$)'), '65')
    await userEvent.type(screen.getByLabelText('Comissão (%)'), '12')
    await userEvent.type(screen.getByLabelText('Frete/envio por venda (R$)'), '13')
    await userEvent.type(screen.getByLabelText('Imposto (%)'), '10')
    await userEvent.type(screen.getByLabelText('Outros custos por venda (R$)'), '0,00')

    expect(await screen.findByText('Sem espaço')).toBeInTheDocument()
    expect(screen.getByText('Sem espaço para Ads')).toBeInTheDocument()
  })

  it('valor inválido não chama a API', async () => {
    const { bodies } = server()
    render(wrap(<MinimumRoasCard />))

    await userEvent.type(screen.getByLabelText('Preço de venda (R$)'), 'abc')
    expect(screen.getByText('Confira os valores digitados')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(bodies).toHaveLength(0)
  })
})
