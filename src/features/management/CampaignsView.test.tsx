import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CampaignsView } from './CampaignsView'
import CPC from './__fixtures__/cpc_synthetic.json'  // gerado pelo seed sintético de tests/test_cpc_control.py

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

afterEach(() => { cleanup(); apiMock.mockReset() })

describe('CampaignsView', () => {
  it('chama de vendas o que o relatório chama de vendas e diz de quando é a configuração e o período', async () => {
    apiMock.mockResolvedValue(CPC)
    render(wrap(<CampaignsView />))
    const table = (await screen.findByRole('table', { name: 'Campanhas do mês' }))
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent)
    expect(headers).toContain('Vendas')
    expect(headers).not.toContain('Pedidos')
    expect(screen.getByText(/01\/11\/2026 a 30\/11\/2026/)).toBeInTheDocument()
    expect(screen.getByText(/seletor de período do topo não muda esta tela/)).toBeInTheDocument()
    expect(screen.getByText(/Orçamento e ROAS objetivo: configuração exportada até 07\/12\/2026/)).toBeInTheDocument()
    const outside = screen.getByText(/Nova \[A\]/, { selector: '.cmp-outside *, .cmp-outside' })
    expect(outside.closest('.cmp-outside')?.textContent).toMatch(/Nova \[A\] \(nos relatórios semanais desde 01\/12\/2026\)/)
  })
})
