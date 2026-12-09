import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CompanyProfileView } from './CompanyProfileView'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))

const PROFILE = {
  workspace_id: 'ws_principal', profile_id: 'loja_oficial', tax_regime: 'not_declared', tax_regime_label: 'Não declarado',
  effective_tax_rate_percent: null, monthly_fixed_cost: null, min_margin_guardrail_percent: null, dre_competence: 'not_declared',
  currency_code: 'BRL', timezone: 'America/Sao_Paulo', updated_at: '2026-12-09T12:00:00+00:00',
}

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('Precificação por markup', () => {
  it('não envia o cálculo sem custo de caixa e diz o que falta', async () => {
    apiMock.mockImplementation((url: string) => {
      if (url === '/api/v1/company/profile') return Promise.resolve(PROFILE)
      return Promise.reject(new Error('sem DRE no teste'))
    })
    render(wrap(<CompanyProfileView />))
    const button = await screen.findByRole('button', { name: 'Calcular preço' })
    expect(button).toBeDisabled()
    expect(screen.getByText(/Informe o custo de caixa unitário/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Custo de caixa unitário (R$)'), 'abc')
    expect(button).toBeDisabled()
    await userEvent.clear(screen.getByLabelText('Custo de caixa unitário (R$)'))
    await userEvent.type(screen.getByLabelText('Custo de caixa unitário (R$)'), '4,50')
    expect(button).toBeEnabled()
    expect(apiMock.mock.calls.some(([url]) => url === '/api/v1/company/pricing/markup')).toBe(false)
  })
})
