import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MlReportImport } from './MlReportImport'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
)

const SUMMARY_PREVIEW = {
  detected: 'ml_campaign_summary',
  label: 'Relatório de campanha (Mercado Ads › Campanhas)',
  period: { from: '2026-10-08', to: '2026-12-07' },
  rows_read: 110, rows_valid: 110, rows_quarantined: 0,
  campaigns: 11, weeks: 10, spend: '11724.47', attributed_revenue: '176582.42', cpc: '0.32', acos_percent: '6.64', roas: '15.06',
  impression_share: { won: '12.8', lost_budget: '1.4', lost_rank: '85.8', rows_with_share: 87, rows_without_share: 11 },
  changes: { rule: 'Períodos já publicados da mesma campanha são substituídos por esta versão.' },
  warnings: ['11 linha(s) com impressões sem participação calculada pelo Mercado Livre.'],
}

const stubServer = (preview: unknown, status = 200) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(status === 200 ? preview : { detail: preview }), {
    status, headers: { 'Content-Type': 'application/json' },
  })))
}

const pick = async (name = 'relatorioCampana.xlsx') => {
  const user = userEvent.setup()
  render(wrap(<MlReportImport />))
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  await user.upload(input, new File(['x'], name, { type: 'application/vnd.ms-excel' }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('MlReportImport — relatório de campanha', () => {
  it('mostra o que foi lido e a participação de impressões separando orçamento de classificação', async () => {
    stubServer(SUMMARY_PREVIEW)
    await pick()
    expect(await screen.findByText('Relatório de campanha (Mercado Ads › Campanhas)')).toBeInTheDocument()
    expect(screen.getByText(/11 · 10/)).toBeInTheDocument()  // campanhas · períodos
    expect(screen.getByText('Ganhas')).toBeInTheDocument()
    expect(screen.getByText('12,8%')).toBeInTheDocument()
    expect(screen.getByText('Perdidas por orçamento')).toBeInTheDocument()
    expect(screen.getByText('1,4%')).toBeInTheDocument()
    expect(screen.getByText('Perdidas por classificação')).toBeInTheDocument()
    expect(screen.getByText('85,8%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publicar na base' })).toBeEnabled()
  })

  it('explica em uma frase qual é o gargalo quando quase tudo se perde por classificação', async () => {
    stubServer(SUMMARY_PREVIEW)
    await pick()
    expect(await screen.findByText(/mais verba não aumenta as impressões/i)).toBeInTheDocument()
  })

  it('não inventa participação quando nenhuma linha a tem: mostra traço, não 0%', async () => {
    stubServer({
      ...SUMMARY_PREVIEW,
      impression_share: { won: null, lost_budget: null, lost_rank: null, rows_with_share: 0, rows_without_share: 4 },
    })
    await pick()
    await screen.findByText('Perdidas por orçamento')
    expect(screen.queryByText('0,0%')).not.toBeInTheDocument()
    expect(screen.queryByText(/mais verba não aumenta/i)).not.toBeInTheDocument()
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3)
  })

  it('arquivo que o app não lê mostra a mensagem do servidor em vez de falhar em silêncio', async () => {
    stubServer({ detected: null, message: 'Arquivo não reconhecido como relatório do Mercado Livre.', supported: [] })
    await pick('qualquer.xlsx')
    await waitFor(() => expect(screen.getAllByText(/não reconhecido/i).length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: 'Publicar na base' })).not.toBeInTheDocument()
  })
})
