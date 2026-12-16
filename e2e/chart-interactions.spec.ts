import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

// Respostas semânticas sintéticas: testa apresentação/teclado com ECharts real, sem banco nem dados do vendedor.
const TREND = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src/features/trend/__fixtures__/account_trend.json'), 'utf8'))
const WEEKLY = {
  status: 'ok', regular: false,
  weeks: [
    { from: '2026-11-01', to: '2026-11-30', days: 30, campaigns: 2 },
    { from: '2026-12-01', to: '2026-12-11', days: 11, campaigns: 2, comparable_with_previous: false },
  ],
  excluded_partial: [],
  indicators: [
    { id: 'attributed_revenue', label: 'Receita atribuída a Ads', unit: 'currency', better: 'up', additive: true,
      values: ['90000.00', '44000.00'], changes: [null, null], per_day: ['3000.00', '4000.00'] },
    { id: 'roas', label: 'ROAS', unit: 'multiple', better: 'up', additive: false,
      values: ['14.29', '20.00'], changes: [null, '39.98'], per_day: null },
  ],
  data_as_of: '2026-12-11', calculated_at: '2026-12-12T12:00:00Z',
  source: 'Fixture sintética de relatório por período', how_to_read: [],
}
const PROJECTION = {
  status: 'ok', month: '2026-12', as_of: '2026-12-08', days_elapsed: 8, days_remaining: 23,
  actual_to_date: '12500.00',
  actual_days: [{ date: '2026-12-01', value: '6000.00' }, { date: '2026-12-02', value: '6500.00' }],
  projection: { central: '219235.65', method: 'ritmo_do_mes', error_band_pct: '10.9', low: '195338.96', high: '243132.34' },
  remaining_days: [{ date: '2026-12-09', projected: '7000.00' }],
  previous_month: null, growth_vs_previous_pct: null, backtest: null, run_rate: null,
  goal: { month: '2026-12', status: 'sem_meta', target: null, weeks: [], min_contribution_margin_pct: null,
    contribution: { status: 'unavailable', reason: 'Sem custos nesta fixture.' } },
  ads_scenario: { status: 'empty', totals: {}, assumptions: [], campaigns: [] },
  data_notes: [], caveats: [], how_to_read: [],
  data_as_of: '2026-12-08', calculated_at: '2026-12-09T12:00:00Z', source: 'Fixture sintética de vendas diárias',
}

async function mockApi(page: Page) {
  const requests: string[] = []
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/events/stream')) {
      await route.fulfill({ contentType: 'text/event-stream', body: ': fixture\n\n' })
      return
    }
    requests.push(url.pathname + url.search)
    const bodies: Record<string, unknown> = {
      '/api/v1/auth/status': { enabled: false, authenticated: false, operators: 0, principal: null },
      '/api/v1/company/profile': { tax_regime_label: 'Fixture sintética' },
      '/api/v1/query/catalog': { data_range: { vendas: null, ads: [] } },
      '/api/v1/management/story': { status: 'empty', message: 'Base sintética vazia para testar navegação.' },
      '/api/v1/analytics/account-trend': TREND,
      '/api/v1/management/weekly-indicators': WEEKLY,
      '/api/v1/management/projection': PROJECTION,
    }
    if (!(url.pathname in bodies)) throw new Error(`Requisição não prevista: ${url.pathname}`)
    await route.fulfill({ json: bodies[url.pathname] })
  })
  return { requests, errors }
}

async function painted(chart: Locator) {
  await expect(chart).toBeVisible()
  await expect.poll(async () => chart.locator('canvas').evaluateAll((nodes) => nodes.some((node) => {
    const canvas = node as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    const ctx = canvas.getContext('2d')
    if (!ctx || rect.width < 100 || rect.height < 100 || !canvas.width || !canvas.height) return false
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    return pixels.some((value, index) => index % 4 === 3 && value > 0)
  }))).toBe(true)
}

async function toggleTheme(page: Page) {
  await page.getByRole('button', { name: /Usar tema (claro|escuro)/ }).click()
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`interação de gráficos · ${theme}`, () => {
    test.use({ colorScheme: theme, viewport: theme === 'dark' ? { width: 390, height: 844 } : { width: 1440, height: 1000 } })

    test('projeção: tabela por teclado, método correto e desenho após alternar tema', async ({ page }) => {
      const { errors } = await mockApi(page)
      await page.goto('/projecao')
      const chart = page.getByRole('img', { name: 'Vendas brutas da planilha por dia, realizadas e projetadas até o fim do mês' })
      await painted(chart)
      await expect(page.getByText('Projetado (Ritmo do mês)', { exact: true })).toBeVisible()
      const tab = page.getByRole('tab', { name: 'Gráfico', exact: true })
      await tab.focus()
      await page.keyboard.press('ArrowRight')
      await expect(page.getByRole('tab', { name: 'Tabela', exact: true })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.getByRole('tabpanel', { name: 'Tabela', exact: true })).toBeFocused()
      const table = page.getByRole('table', { name: 'Vendas brutas diárias realizadas e projetadas' })
      await expect(table.getByRole('row', { name: '09/12/2026 Projetado (estimativa) R$ 7.000,00' })).toBeVisible()
      await toggleTheme(page)
      await expect(table).toBeVisible()
      await tab.click()
      await painted(chart)
      expect(errors).toEqual([])
    })

    test('indicadores: média diária e razão mantêm a mesma seleção na tabela', async ({ page }) => {
      const { requests, errors } = await mockApi(page)
      await page.goto('/ferramentas/tendencias')
      await painted(page.getByRole('img', { name: 'Receita atribuída a Ads por dia (média de cada período)' }))
      await page.getByRole('tab', { name: 'Tabela', exact: true }).click()
      await expect(page.getByRole('table', { name: 'Receita atribuída a Ads por dia (média de cada período)' }))
        .toContainText('R$ 4.000,00/dia')
      await page.getByLabel('Indicador do gráfico').selectOption('roas')
      await expect(page.getByRole('table', { name: 'ROAS por período' })).toContainText('20,00x')
      await toggleTheme(page)
      await expect(page.getByRole('tab', { name: 'Tabela', exact: true })).toHaveAttribute('aria-selected', 'true')
      await page.getByRole('tab', { name: 'Gráfico', exact: true }).click()
      await painted(page.getByRole('img', { name: 'ROAS por período' }))
      expect(requests.filter((url) => url.startsWith('/api/v1/management/weekly-indicators'))).toHaveLength(1)
      expect(errors).toEqual([])
    })

    test('evolução: índices acessíveis, comparação no servidor e três desenhos no tema ativo', async ({ page }) => {
      const { requests, errors } = await mockApi(page)
      await page.goto('/conta/evolucao')
      const panel = page.getByRole('region', { name: 'Qual fator andou', exact: true })
      const chart = panel.getByRole('img', { name: 'Fatores da conta em índice base 100, mês a mês' })
      await painted(chart)
      await panel.getByRole('tab', { name: 'Tabela', exact: true }).click()
      const table = panel.getByRole('table', { name: 'Fatores da conta em índice base 100' })
      await expect(table).toContainText('jun/26 (2026-06)')
      await expect(table).not.toContainText('R$')
      await toggleTheme(page)
      await panel.getByRole('tab', { name: 'Gráfico', exact: true }).click()
      await painted(chart)
      await painted(page.getByRole('img', { name: 'Vendas brutas por mês (barras) e conversão (linha)' }))
      await painted(page.getByRole('img', { name: 'Cascata da variação do faturamento entre os dois meses, por fator' }))
      await page.getByRole('combobox', { name: 'Mês comparado', exact: true }).selectOption('2026-06')
      await expect.poll(() => requests.some((url) => url.includes('account-trend?target=2026-06'))).toBe(true)
      expect(errors).toEqual([])
    })
  })
}
