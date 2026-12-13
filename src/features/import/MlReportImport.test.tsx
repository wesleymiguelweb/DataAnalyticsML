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

const ADS_SALES_PREVIEW = {
  detected: 'ml_ads_sales',
  label: 'Vendas por publicidade',
  export_path: 'Mercado Ads › Relatórios › Vendas por publicidade',
  period: { from: '2026-09-11', to: '2026-12-10' },
  rows_read: 842, rows_valid: 842, rows_quarantined: 0,
  campaigns: 11, sponsored_ads: 454, sold_ads: 559, orders: 2060,
  attributed_revenue: '294875.54', same_listing_revenue: '178039.98', other_listing_revenue: '116835.56', same_listing_share_pct: '60.4',
  check_against_campaigns: {
    status: 'confere', campaigns_compared: 11, campaigns_matching: 11,
    message: 'A receita por campanha confere com o relatório de campanha do mesmo período: 11 de 11 campanhas iguais.',
  },
  changes: { replaces_periods: [], conflicting_periods: [], rule: 'O relatório do mesmo período vale pela versão desta exportação.' },
  warnings: ['Receita e vendas são as atribuídas pelo Mercado Ads.'],
}

describe('MlReportImport — vendas por publicidade', () => {
  it('mostra de onde vem a receita e que ela confere com o relatório de campanha', async () => {
    stubServer(ADS_SALES_PREVIEW)
    await pick('vendas-publicidade.xlsx')
    expect(await screen.findByText('Combinações patrocinado × vendido')).toBeInTheDocument()
    expect(screen.getByText(/11 · 454/)).toBeInTheDocument()                    // campanhas · anúncios patrocinados
    expect(screen.getByText('60,4%')).toBeInTheDocument()                        // receita do próprio anúncio
    expect(screen.getByText(/✓ A receita por campanha confere/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publicar na base' })).toBeEnabled()
  })

  it('avisa quando a receita não bate e diz quando vai substituir uma versão já publicada', async () => {
    stubServer({
      ...ADS_SALES_PREVIEW,
      check_against_campaigns: { status: 'diverge', campaigns_compared: 11, campaigns_matching: 9, message: '9 de 11 campanhas conferem com o relatório de campanha.' },
      changes: { replaces_periods: [{ from: '2026-09-11', to: '2026-12-10' }], conflicting_periods: [], rule: 'O relatório do mesmo período vale pela versão desta exportação.' },
    })
    await pick('vendas-publicidade.xlsx')
    expect(await screen.findByText(/⚠ 9 de 11 campanhas conferem/)).toBeInTheDocument()
    expect(screen.getByText(/Substitui o que já está publicado de 11\/09\/2026 a 10\/12\/2026/)).toBeInTheDocument()
  })

  it('bloqueia a publicação quando o período se sobrepõe a outro já publicado', async () => {
    stubServer({ ...ADS_SALES_PREVIEW, blocking: 'Já há vendas por publicidade em 2026-09-01–2026-09-30. Publicar contaria a receita em dobro.' })
    await pick('vendas-publicidade.xlsx')
    expect(await screen.findByText(/contaria a receita em dobro/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publicar na base' })).toBeDisabled()
  })
})

describe('MlReportImport — vários arquivos de uma vez', () => {
  const TRAFFIC_PREVIEW = {
    detected: 'ml_traffic',
    label: 'Desempenho dos produtos',
    period: { from: '2026-09-12', to: '2026-12-11' },
    rows_read: 4, rows_valid: 3, rows_quarantined: 1,
    quarantine_reasons: [{
      message: 'Setembro de 2026 ficou de fora: o relatório começa em 12/09/2026, no meio do mês. Exporte a partir do dia 1º para ter o mês inteiro.',
      rows: 1,
    }],
    warnings: [],
  }

  const pickTwo = async () => {
    const user = userEvent.setup()
    render(wrap(<MlReportImport />))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    await user.upload(input, [new File(['x'], 'a.xlsx'), new File(['x'], 'b.xlsx')])
  }

  it('a tabela mostra por que uma linha ficou em quarentena, em vez de só dizer "Pronto"', async () => {
    stubServer(TRAFFIC_PREVIEW)
    await pickTwo()
    expect(await screen.findAllByText(/1 linha ficou em quarentena, fora dos totais/)).toHaveLength(2)
    expect(screen.getAllByText(/Setembro de 2026 ficou de fora/)).toHaveLength(2)
    expect(screen.getAllByText(/Exporte a partir do dia 1º/)).toHaveLength(2)
  })

  it('arquivo sem quarentena não ganha a nota', async () => {
    stubServer({ ...TRAFFIC_PREVIEW, rows_quarantined: 0, quarantine_reasons: [] })
    await pickTwo()
    expect(await screen.findAllByText('Pronto para publicar')).toHaveLength(2)
    expect(screen.queryByText(/em quarentena/)).not.toBeInTheDocument()
  })

  it('muitos motivos são resumidos: mostra os dois primeiros e quantos faltam', async () => {
    stubServer({
      ...TRAFFIC_PREVIEW,
      rows_quarantined: 5,
      quarantine_reasons: [
        { message: 'Motivo A.', rows: 2 }, { message: 'Motivo B.', rows: 2 }, { message: 'Motivo C.', rows: 1 },
      ],
    })
    await pickTwo()
    expect((await screen.findAllByText(/5 linhas ficaram em quarentena, fora dos totais: Motivo A\. · Motivo B\. \(e mais 1 motivo\)/)))
      .toHaveLength(2)
    expect(screen.queryByText(/Motivo C/)).not.toBeInTheDocument()
  })

  it('sem motivo informado pelo servidor, ainda avisa que há linhas fora dos totais', async () => {
    stubServer({ ...TRAFFIC_PREVIEW, quarantine_reasons: undefined })
    await pickTwo()
    expect(await screen.findAllByText('1 linha ficou em quarentena, fora dos totais.')).toHaveLength(2)
  })
})

describe('MlReportImport — mesmo relatório duas vezes na lista', () => {
  const preview = (label: string, period: { from: string; to: string }) => ({
    detected: 'ml_business_evolution', label, period, rows_read: 10, rows_valid: 10, rows_quarantined: 0, warnings: [],
  })

  /** Devolve a prévia de acordo com o arquivo enviado, para os dois arquivos terem o mesmo relatório e período. */
  const stubByFile = (period: { from: string; to: string }) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(preview('Evolução do negócio', period)), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })))
  }

  const pickFiles = async (...names: string[]) => {
    const user = userEvent.setup()
    render(wrap(<MlReportImport />))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    await user.upload(input, names.map((name) => new File(['x'], name)))
  }

  it('avisa qual arquivo substitui qual quando são o mesmo relatório e período', async () => {
    stubByFile({ from: '2026-09-12', to: '2026-12-11' })
    await pickFiles('evolucao (1).xlsx', 'evolucao.xlsx')
    expect(await screen.findByText(/Mesmo relatório e período de evolucao\.xlsx, que vem depois na lista: ao publicar tudo, ele substitui este\./))
      .toBeInTheDocument()
    expect(screen.getByText(/Mesmo relatório e período de outro arquivo desta lista: ao publicar tudo, este substitui o anterior\./))
      .toBeInTheDocument()
    expect(screen.getAllByText(/Confira qual é a exportação mais recente\./)).toHaveLength(2)
  })

  it('não avisa quando os arquivos são relatórios ou períodos diferentes', async () => {
    let call = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      call += 1
      const body = call === 1
        ? preview('Evolução do negócio', { from: '2026-09-12', to: '2026-12-11' })
        : preview('Evolução do negócio', { from: '2026-06-01', to: '2026-08-31' })
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    await pickFiles('a.xlsx', 'b.xlsx')
    expect(await screen.findAllByText('Pronto para publicar')).toHaveLength(2)
    expect(screen.queryByText(/Mesmo relatório e período/)).not.toBeInTheDocument()
  })
})
