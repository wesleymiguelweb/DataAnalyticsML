import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CalculatorView } from './CalculatorView'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('CalculatorView', () => {
  it('não promete detectar anúncio aberto: os valores são premissas digitadas', async () => {
    apiMock.mockImplementation(() => new Promise(() => {}))  // sem resposta: a tela precisa se explicar sozinha
    render(wrap(<CalculatorView />))
    expect(await screen.findByText('Cenário digitado por você')).toBeInTheDocument()
    expect(screen.queryByText('Produto não detectado')).not.toBeInTheDocument()
    expect(screen.queryByText(/Abra um anúncio no Mercado Livre/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Tentar novamente/ })).not.toBeInTheDocument()
  })
})
