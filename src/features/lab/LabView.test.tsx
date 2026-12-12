import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LabView } from './LabView'

const apiMock = vi.hoisted(() => vi.fn())
const downloadMock = vi.hoisted(() => vi.fn())
const saveBlobMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock, download: downloadMock, saveBlob: saveBlobMock }))
vi.mock('echarts-for-react', () => ({ default: () => <div data-testid="chart" /> }))

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{node}</QueryClientProvider>
)

const col = (name: string, description = 'Coluna.') => ({ name, type: 'VARCHAR', kind: 'text' as const, description })
const CATALOG = {
  tables: [
    { name: 'vendas_itens', label: 'Itens vendidos', grain: 'item de pedido', source: 'Relatório de vendas', description: 'Uma linha por item vendido.', rows: 130,
      date_column: 'data', date_from: '2026-08-01', date_to: '2026-12-08', columns: [col('pedido', 'Número do pedido.'), col('valor_linha')] },
    { name: 'negocio_mes', label: 'Evolução do negócio', grain: 'mês', source: 'Evolução do negócio', description: 'Compradores por mês.', rows: 0,
      date_column: 'mes', date_from: null, date_to: null, columns: [col('compradores_unicos')] },
  ],
  templates: [
    { id: 'vendas_semana', group: 'Vendas', grain: 'semana', title: 'Faturamento por semana', question: 'Como o faturamento evolui?', note: 'Todos os status.', sql: 'SELECT semana, sum(valor_linha) AS bruto FROM vendas_itens GROUP BY semana' },
    { id: 'ads_semana', group: 'Ads', grain: 'semana', title: 'Ads por semana', question: 'O retorno melhora?', note: 'Só semanas completas.', sql: 'SELECT semana_inicio FROM ads_campanha_semana' },
  ],
  limits: { default_rows: 1000, max_rows: 50000, max_chars: 20000, timeout_seconds: 10, profile_rows: 50000 },
  data_as_of: '2026-12-08',
  data_version: 'abc',
}

const RESULT = {
  columns: [
    { name: 'semana', type: 'DATE', kind: 'date' },
    { name: 'pedidos', type: 'BIGINT', kind: 'number' },
    { name: 'bruto', type: 'DECIMAL(38,2)', kind: 'number' },
    { name: 'status', type: 'VARCHAR', kind: 'text' },
  ],
  rows: [['2026-11-30', 12, '1234.50', 'entregue'], ['2026-12-07', 9, '980.00', null]],
  row_count: 2, total_rows: 2, truncated: false, limit: 1000, fingerprint: 'f00dfeed', data_version: 'abc',
  calculated_at: '2026-12-09T13:00:00+00:00', run_id: 'lab_query_f00dfeed',
}

const PROFILE = {
  status: 'ok', rows: 130, fingerprint: 'f00dfeed', calculated_at: '2026-12-09T13:00:00+00:00',
  columns: [
    { name: 'valor_linha', kind: 'number', n: 130, missing: 0, missing_pct: 0, distinct: 2, min: 100, max: 200, mean: 123.1, median: 100, zeros: 0, negatives: 0,
      outliers_iqr: { low: 0, high: 12 }, histogram: { edges: [100, 150, 200], counts: [100, 30] } },
    { name: 'status', kind: 'text', n: 130, missing: 5, missing_pct: 3.8, distinct: 1, top: [{ value: 'entregue', count: 125, pct: 96.2 }] },
    { name: 'mes', kind: 'date', n: 11, missing: 0, missing_pct: 0, distinct: 10, min: '2026-01-01', max: '2026-11-01', span_days: 305, granularity: 'mês', missing_periods: 1 },
  ],
  correlations: { pairs: [{ a: 'valor_linha', b: 'quantidade', n: 12, spearman: 0.91, pearson: 0.88, strength: 'forte', low_sample: true }], min_reliable_rows: 30 },
  quality: { duplicate_rows: 3, constant_columns: [], empty_columns: [], high_missing_columns: [] },
  warnings: ['3 linha(s) repetida(s) no resultado.'],
  notes: ['Análise exploratória: descreve os dados importados, não explica causas. Correlação não é causa.'],
}

function route(overrides: Record<string, unknown | Error> = {}) {
  apiMock.mockImplementation((path: string) => {
    const value = path in overrides ? overrides[path] : path === '/api/v1/lab/catalog' ? CATALOG : path === '/api/v1/lab/query' ? RESULT : path === '/api/v1/lab/profile' ? PROFILE : undefined
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value)
  })
}

const bodyOf = (path: string) => {
  const call = apiMock.mock.calls.filter(([url]) => url === path).at(-1)
  return call ? JSON.parse(call[1].body as string) : null
}

beforeEach(() => { localStorage.clear(); apiMock.mockReset(); downloadMock.mockReset(); saveBlobMock.mockReset() })
afterEach(cleanup)

describe('LabView', () => {
  it('lista as tabelas com linhas e datas e avisa quando uma está sem dados', async () => {
    route()
    render(wrap(<LabView />))
    expect(await screen.findByRole('button', { name: 'vendas_itens' })).toBeInTheDocument()
    expect(screen.getByText('130 linhas')).toBeInTheDocument()
    const empty = screen.getByRole('button', { name: 'negocio_mes' }).closest('.lab-table-item') as HTMLElement
    expect(within(empty).getByText('sem dados')).toBeInTheDocument()
    expect(screen.getByText(/Dados até 08\/12\/2026/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'vendas_itens' }))
    expect(screen.getByText(/Uma linha por item vendido/)).toBeInTheDocument()
    expect(screen.getByText(/01\/08\/2026 a 08\/12\/2026/)).toBeInTheDocument()
  })

  it('marca as dimensões e mostra quais colunas somam, quais não somam e quais são chave', async () => {
    const withModel = {
      ...CATALOG,
      tables: [
        { ...CATALOG.tables[0], role: 'fato', columns: [
          { ...col('pedido', 'Número do pedido.'), aggregation: 'chave' },
          { name: 'valor_linha', type: 'DECIMAL(18,2)', kind: 'number', description: 'Receita do item.', aggregation: 'soma' },
          { name: 'ticket_medio', type: 'DECIMAL(18,2)', kind: 'number', description: 'Média por venda.', aggregation: 'nao_somar' },
          { ...col('status'), aggregation: 'atributo' },
        ] },
        { name: 'dim_campanha', label: 'Campanhas (dimensão)', grain: 'uma campanha', source: 'Montada a partir dos fatos',
          description: 'Uma campanha por linha.', rows: 0, role: 'dimensao', date_column: null, date_from: null, date_to: null,
          columns: [{ ...col('campanha'), aggregation: 'chave' }] },
      ],
    }
    route({ '/api/v1/lab/catalog': withModel })
    render(wrap(<LabView />))
    const dimension = (await screen.findByRole('button', { name: 'dim_campanha' })).closest('.lab-table-item') as HTMLElement
    expect(within(dimension).getByText('dimensão')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'dim_campanha' }))
    expect(within(dimension).getByText(/Montada a partir das tabelas de fatos/)).toBeInTheDocument()   // não manda importar
    await userEvent.click(screen.getByRole('button', { name: 'vendas_itens' }))
    const fact = screen.getByRole('button', { name: 'vendas_itens' }).closest('.lab-table-item') as HTMLElement
    expect(within(fact).queryByText('dimensão')).not.toBeInTheDocument()
    expect(within(fact).getByText('soma')).toHaveAttribute('title', expect.stringMatching(/aditiva/))
    expect(within(fact).getByText('não somar')).toHaveAttribute('title', expect.stringMatching(/razão das somas|a partir das somas/))
    expect(within(fact).getByText('chave')).toBeInTheDocument()
    expect(within(fact).queryByText('atributo')).not.toBeInTheDocument()                                // sem marca: menos ruído
  })

  it('executa a consulta, mostra o resultado com decimais exatos e ausente como traço, e guarda no histórico', async () => {
    route()
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    const table = await screen.findByRole('table', { name: 'Resultado da consulta' })
    expect(within(table).getByText('1.234,50')).toBeInTheDocument()   // DECIMAL em texto: sem passar por float
    expect(within(table).getByText('30/11/2026')).toBeInTheDocument()
    expect(within(table).getByText('—')).toBeInTheDocument()          // NULL nunca vira zero
    expect(screen.getByTestId('chart')).toBeInTheDocument()           // data + números: gráfico de linha
    expect(screen.getByText(/2 linha\(s\)/)).toBeInTheDocument()
    expect(bodyOf('/api/v1/lab/query')).toMatchObject({ limit: 1000 })
    expect(JSON.parse(localStorage.getItem('lab:recent') ?? '[]')).toHaveLength(1)
  })

  it('Ctrl+Enter executa o que está no editor', async () => {
    route()
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    const editor = screen.getByLabelText('Consulta SQL')
    await userEvent.clear(editor)
    await userEvent.type(editor, 'SELECT 1 AS a')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(bodyOf('/api/v1/lab/query')?.sql).toBe('SELECT 1 AS a'))
  })

  it('consulta pronta preenche o editor, roda e mostra a pergunta que ela responde', async () => {
    route()
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.selectOptions(screen.getByLabelText('Consultas prontas'), 'vendas_semana')
    await waitFor(() => expect(bodyOf('/api/v1/lab/query')?.sql).toContain('FROM vendas_itens GROUP BY semana'))
    expect(screen.getByLabelText('Consulta SQL')).toHaveValue(CATALOG.templates[0].sql)
    expect(screen.getByText('Como o faturamento evolui?')).toBeInTheDocument()
  })

  it('erro do servidor aparece em linguagem simples e o texto da consulta fica no editor', async () => {
    route({ '/api/v1/lab/query': Object.assign(new Error('Só consultas SELECT são aceitas (sem criar, alterar, apagar nem ler arquivos).'), { status: 422 }) })
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    const editor = screen.getByLabelText('Consulta SQL')
    await userEvent.clear(editor)
    await userEvent.type(editor, 'DROP TABLE vendas_itens')
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    expect(await screen.findByText(/Só consultas SELECT são aceitas/)).toBeInTheDocument()
    expect(editor).toHaveValue('DROP TABLE vendas_itens')
  })

  it('avisa quando células de texto longo foram cortadas', async () => {
    route({ '/api/v1/lab/query': { ...RESULT, cells_truncated: 3 } })
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    const warning = (await screen.findByText('Texto longo cortado')).closest('.ds-callout') as HTMLElement
    expect(within(warning).getByText(/3 célula\(s\)/)).toBeInTheDocument()
    cleanup()
    route({ '/api/v1/lab/query': RESULT })
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    await screen.findByText(/consulta f00dfeed/)
    expect(screen.queryByText('Texto longo cortado')).not.toBeInTheDocument()
  })

  it('avisa quando o resultado foi cortado e quando não houve linhas', async () => {
    route({ '/api/v1/lab/query': { ...RESULT, row_count: 2, total_rows: 5000, truncated: true } })
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    const warning = (await screen.findByText('Resultado cortado')).closest('.ds-callout') as HTMLElement
    expect(within(warning).getByText(/de 5\.000/)).toBeInTheDocument()
    cleanup()
    route({ '/api/v1/lab/query': { ...RESULT, rows: [], row_count: 0, total_rows: 0 } })
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    expect(await screen.findByText('A consulta não devolveu linhas')).toBeInTheDocument()
  })

  it('perfil dos dados: roda sobre a consulta executada e mostra avisos, amostra pequena e a nota de não causalidade', async () => {
    route()
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Executar/ }))
    await screen.findByRole('table', { name: 'Resultado da consulta' })
    await userEvent.click(screen.getByRole('button', { name: 'Perfil dos dados' }))
    expect(await screen.findByRole('table', { name: 'Perfil por coluna' })).toBeInTheDocument()
    expect(bodyOf('/api/v1/lab/profile')?.sql).toBe((screen.getByLabelText('Consulta SQL') as HTMLTextAreaElement).value)
    expect(screen.getByText('3 linha(s) repetida(s) no resultado.')).toBeInTheDocument()
    expect(screen.getByText('amostra pequena')).toBeInTheDocument()
    expect(screen.getByText(/Correlação não é causa/)).toBeInTheDocument()
    expect(screen.getByText(/fora da faixa usual/)).toBeInTheDocument()
    expect(screen.getByText(/entregue \(96,2%\)/)).toBeInTheDocument()
    expect(screen.getByText(/1 mês\(es\) sem registro entre a primeira e a última data/)).toBeInTheDocument()   // lacuna na unidade da série, não em dias
  })

  it('exporta o CSV pelo servidor e salva o arquivo', async () => {
    route()
    downloadMock.mockResolvedValue({ blob: new Blob(['x']), filename: 'laboratorio_abc.csv' })
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Exportar CSV/ }))
    await waitFor(() => expect(saveBlobMock).toHaveBeenCalledWith(expect.any(Blob), 'laboratorio_abc.csv'))
    expect(downloadMock.mock.calls[0][0]).toBe('/api/v1/lab/export')
    expect(JSON.parse(downloadMock.mock.calls[0][1].body).sql).toContain('FROM vendas_itens')
  })

  it('salva uma consulta com nome, reaparece na lista e pode ser apagada', async () => {
    route()
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    await userEvent.click(screen.getByRole('button', { name: /Salvar/ }))
    await userEvent.type(screen.getByLabelText('Nome da consulta'), 'Bruto por semana')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    const chip = (await screen.findByRole('button', { name: 'Apagar a consulta salva Bruto por semana' })).closest('.lab-saved__item') as HTMLElement
    expect(chip).toHaveTextContent('Bruto por semana')
    expect(within(screen.getByLabelText('Minhas consultas e recentes')).getByRole('option', { name: 'Bruto por semana' })).toBeInTheDocument()
    await userEvent.click(within(chip).getByRole('button'))
    expect(screen.queryByRole('button', { name: 'Apagar a consulta salva Bruto por semana' })).not.toBeInTheDocument()
  })

  it('inserir tabela e coluna escreve no editor', async () => {
    route()
    render(wrap(<LabView />))
    await screen.findByRole('button', { name: 'vendas_itens' })
    const editor = screen.getByLabelText('Consulta SQL')
    await userEvent.clear(editor)
    await userEvent.click(screen.getByRole('button', { name: 'Inserir vendas_itens na consulta' }))
    expect(editor).toHaveValue('vendas_itens')
  })
})
