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
  impression_share: {
    rows_with_share: 81, rows_without_share: 11, lost_budget_max: '35', lost_rank_min: '48',
    classes: [{ code: 'classificacao', rows: 79, spend_pct: '94.0' }, { code: 'orcamento', rows: 2, spend_pct: '6.0' }],
  },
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
  it('mostra o que foi lido e separa as campanhas por causa da perda: classificação x orçamento', async () => {
    stubServer(SUMMARY_PREVIEW)
    await pick()
    expect(await screen.findByText('Relatório de campanha (Mercado Ads › Campanhas)')).toBeInTheDocument()
    expect(screen.getByText(/11 · 10/)).toBeInTheDocument()  // campanhas · períodos
    expect(screen.getByText('Limitadas por classificação')).toBeInTheDocument()
    expect(screen.getByText(/79 de 81/)).toBeInTheDocument()
    expect(screen.getByText(/94,0% do gasto/)).toBeInTheDocument()
    expect(screen.getByText('Limitadas por orçamento')).toBeInTheDocument()
    expect(screen.getByText(/2 de 81/)).toBeInTheDocument()
    expect(screen.getByText(/6,0% do gasto/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publicar na base' })).toBeEnabled()
  })

  it('não mostra média de participação entre campanhas: o percentual não é aditivo', async () => {
    stubServer(SUMMARY_PREVIEW)
    await pick()
    await screen.findByText('Limitadas por classificação')
    expect(screen.queryByText('Ganhas')).not.toBeInTheDocument()
    expect(screen.queryByText('Perdidas por orçamento')).not.toBeInTheDocument()
    expect(screen.queryByText('Perdidas por classificação')).not.toBeInTheDocument()
  })

  it('explica em uma frase o gargalo quando a maior parte do gasto está em campanhas limitadas por classificação', async () => {
    stubServer(SUMMARY_PREVIEW)
    await pick()
    expect(await screen.findByText(/mais verba não aumenta as impressões/i)).toBeInTheDocument()
    expect(screen.getByText(/relevância do anúncio e do objetivo de retorno/i)).toBeInTheDocument()
  })

  it('quando o orçamento é o limite, diz o oposto: mais verba aumenta as impressões', async () => {
    stubServer({
      ...SUMMARY_PREVIEW,
      impression_share: {
        rows_with_share: 10, rows_without_share: 0, lost_budget_max: '60', lost_rank_min: '5',
        classes: [{ code: 'orcamento', rows: 7, spend_pct: '80.0' }, { code: 'classificacao', rows: 3, spend_pct: '20.0' }],
      },
    })
    await pick()
    expect(await screen.findByText(/orçamento diário acaba/i)).toBeInTheDocument()
    expect(screen.queryByText(/mais verba não aumenta/i)).not.toBeInTheDocument()
  })

  it('não inventa participação quando nenhuma linha a tem: avisa em palavras, não mostra 0%', async () => {
    stubServer({
      ...SUMMARY_PREVIEW,
      impression_share: { rows_with_share: 0, rows_without_share: 4, classes: [], lost_budget_max: null, lost_rank_min: null },
    })
    await pick()
    expect(await screen.findByText(/nenhuma linha trouxe participação/i)).toBeInTheDocument()
    expect(screen.queryByText(/0,0%/)).not.toBeInTheDocument()
    expect(screen.queryByText(/mais verba/i)).not.toBeInTheDocument()
  })

  it('gasto ausente não vira 0%: mostra traço e não tira conclusão', async () => {
    stubServer({
      ...SUMMARY_PREVIEW,
      impression_share: { rows_with_share: 3, rows_without_share: 0, lost_budget_max: '0', lost_rank_min: '90',
        classes: [{ code: 'classificacao', rows: 3, spend_pct: null }] },
    })
    await pick()
    await screen.findByText('Limitadas por classificação')
    expect(screen.getByText(/3 de 3/)).toBeInTheDocument()
    expect(screen.queryByText(/% do gasto/)).not.toBeInTheDocument()
    expect(screen.queryByText(/mais verba/i)).not.toBeInTheDocument()
  })

  it('arquivo que o app não lê mostra a mensagem do servidor em vez de falhar em silêncio', async () => {
    stubServer({ detected: null, message: 'Arquivo não reconhecido como relatório do Mercado Livre.', supported: [] })
    await pick('qualquer.xlsx')
    await waitFor(() => expect(screen.getAllByText(/não reconhecido/i).length).toBeGreaterThan(0))
    expect(screen.queryByRole('button', { name: 'Publicar na base' })).not.toBeInTheDocument()
  })
})

describe('MlReportImport — evolução do negócio', () => {
  it('mostra meses, faixas e tipos lidos, com compradores e recompra do último mês completo', async () => {
    stubServer({
      detected: 'ml_business_evolution',
      label: 'Evolução do negócio — compradores, recompra e vendas por mês',
      period: { from: '2026-01-01', to: '2026-11-30' },
      rows_read: 17, rows_valid: 17, rows_quarantined: 0,
      months: 11, price_bands: 4, buyer_types: 2,
      unique_buyers_last_month: '1637', repurchase_pct_last_month: '0.67',
      changes: { rule: 'Cada mês já publicado é substituído pela versão desta exportação.' },
      warnings: ['Dezembro vem zerado no arquivo e foi ignorado: não é gravado como zero.'],
    })
    await pick('Relatorio_evolucao_negocio.xlsx')
    expect(await screen.findByText('Evolução do negócio — compradores, recompra e vendas por mês')).toBeInTheDocument()
    expect(screen.getByText(/11 · 4 · 2/)).toBeInTheDocument()
    expect(screen.getByText('1.637')).toBeInTheDocument()
    expect(screen.getByText('0,67%')).toBeInTheDocument()
    expect(screen.getByText(/Dezembro vem zerado/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publicar na base' })).toBeEnabled()
  })
})

describe('MlReportImport — base tratada sem o título', () => {
  const ASKED = {
    detected: 'ml_listing_performance', label: 'Desempenho das publicações', file_name: 'base.xlsx', needs: ['period'],
    message: 'Desempenho das publicações: o arquivo não traz o período. Informe o início e o fim do período exportado no Mercado Livre.',
    warnings: [],
  }
  const READY = {
    detected: 'ml_listing_performance', label: 'Desempenho dos anúncios — visitas e vendas por anúncio',
    period: { from: '2026-10-31', to: '2026-11-30' }, period_source: 'informed',
    rows_read: 7, rows_valid: 7, rows_quarantined: 0, listings: 7, listings_with_sales: 4,
    visits_unique: '862', sales_count: '23', gross: '2050', conversion_pct: '2.67', warnings: [],
  }

  it('pede o período em vez de recusar, manda as datas na nova prévia e na publicação', async () => {
    const bodies: FormData[] = []
    const answers = [ASKED, READY, { batch_id: 'batch-1', kind: 'ml_listing_performance', idempotent: false, rows_valid: 7,
      period: { from: '2026-10-31', to: '2026-11-30' } }]
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(init?.body as FormData)
      return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const user = userEvent.setup()
    render(wrap(<MlReportImport />))
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(['x'], 'base.xlsx'))

    expect(await screen.findByText(/falta o período do relatório/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Publicar na base' })).not.toBeInTheDocument()
    const apply = screen.getByRole('button', { name: 'Ler de novo com essas datas' })
    expect(apply).toBeDisabled()
    await user.type(screen.getByLabelText('Primeiro dia do período'), '2026-11-30')
    await user.type(screen.getByLabelText('Último dia do período'), '2026-10-31')
    expect(screen.getByRole('status')).toHaveTextContent('O último dia vem antes do primeiro.')
    expect(apply).toBeDisabled()
    await user.clear(screen.getByLabelText('Primeiro dia do período'))
    await user.type(screen.getByLabelText('Primeiro dia do período'), '2026-10-31')
    await user.clear(screen.getByLabelText('Último dia do período'))
    await user.type(screen.getByLabelText('Último dia do período'), '2026-11-30')
    await user.click(screen.getByRole('button', { name: 'Ler de novo com essas datas' }))

    expect(await screen.findByText('(informado por você)')).toBeInTheDocument()
    expect(bodies[1].get('period_start')).toBe('2026-10-31')
    expect(bodies[1].get('period_end')).toBe('2026-11-30')
    await user.click(screen.getByRole('button', { name: 'Publicar na base' }))
    expect(await screen.findByText('Publicado')).toBeInTheDocument()
    expect(bodies[2].get('confirm')).toBe('true')
    expect(bodies[2].get('period_start')).toBe('2026-10-31')
    expect(bodies[0].get('period_start')).toBeNull()  // a primeira leitura não inventa data
  })

  it('período lido do nome do arquivo pode ser corrigido antes de publicar', async () => {
    stubServer({ ...READY, period_source: 'file_name' })
    await pick('Relatorio_desempenho_publicacoes_2026_10_31-2026_11_30.xlsx')
    expect(await screen.findByText('(lido do nome do arquivo)')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Corrigir o período' }))
    expect(screen.getByLabelText('Primeiro dia do período')).toHaveValue('2026-10-31')
    expect(screen.getByLabelText('Último dia do período')).toHaveValue('2026-11-30')
  })
})
