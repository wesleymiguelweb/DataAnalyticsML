import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { YoYCentralView } from './YoYCentralView'
import type { YoYComparisonResponse, YoYDiagnosis, YoYGoalSimulationResult } from './types'

vi.mock('../../design-system/Chart', () => ({
  Chart: ({ label }: { label: string }) => <div role="img" aria-label={label} data-testid="chart-mock" />,
}))

const mockEmptyComparison: YoYComparisonResponse = {
  hasHistoricalData: false,
  availableYears: [],
  priorYear: null,
  mode: 'quarterly_seasonal',
  channelFilter: 'all',
  brandFilter: null,
  search: '',
  currentWindow: { from: '2026-01-01', to: '2026-12-31', days: 365, elapsedDays: 365, totalDaysInMonth: 31 },
  priorWindow: { from: '2025-01-01', to: '2025-12-31', days: 365 },
  currentDataAvailable: false,
  currentChannelSplitAvailable: false,
  availableBrands: [],
  currency: 'BRL',
  dataAsOfPrior: null,
  dataAsOfCurrent: null,
  batchSummary: null,
  kpis: [],
  financialUnavailableNote: 'Sem base.',
  alerts: [],
  series: [],
  waterfall: [],
  channels: [],
  brands: [],
  skus: [],
  skuTotalCount: 0,
  recommendations: [],
  seasonalCurve: [],
}

const mockPopulatedComparison: YoYComparisonResponse = {
  ...mockEmptyComparison,
  hasHistoricalData: true,
  availableYears: [2025],
  priorYear: 2025,
  currentDataAvailable: true,
  availableBrands: ['POLAROID - Opeco', 'SILVERCHEF - Opc Full'],
  dataAsOfPrior: '2025-12-31',
  dataAsOfCurrent: '2026-06-30',
  batchSummary: {
    fileName: 'Base_de_Vendas_2025.csv',
    sheetName: 'Base de Vendas',
    importedAt: '2026-12-21T16:00:00Z',
    dateFrom: '2025-01-01',
    dateTo: '2025-12-31',
    rowsValidMl: 42384,
    duplicateKeys: 518,
    otherChannelsSkipped: 70126,
  },
  kpis: [
    {
      id: 'gross_revenue',
      label: 'Receita bruta ML',
      currentValue: 550000,
      priorValue: 500000,
      projectedValue: null,
      deltaAbs: 50000,
      deltaPct: 10,
      deltaUnit: 'pct',
      unit: 'currency',
      qualityStatus: 'complete',
      note: null,
    },
  ],
  alerts: [
    {
      id: 'al-1',
      severity: 'warning',
      category: 'sku_churn',
      title: 'SKU campeão sem giro: 26_FT300R',
      detail: 'Sem vendas no período atual.',
      targetType: 'sku',
      targetId: '26_FT300R',
      targetLabel: '26_FT300R',
      deltaLabel: '−100%',
      actionHint: 'Verificar estoque.',
    },
  ],
  series: [
    {
      key: '06',
      label: 'Jun',
      priorRevenue: 487000,
      currentRevenue: 550000,
      projectedRevenue: null,
      priorOrders: 3390,
      currentOrders: 3600,
      priorUnits: 5078,
      currentUnits: 5400,
      isSeasonalPeak: true,
    },
  ],
  waterfall: [
    { id: 'base', label: 'Base 2025', value: 500000, kind: 'base', note: 'Base' },
    { id: 'volume', label: 'Volume', value: 50000, kind: 'delta', note: 'Volume' },
    { id: 'total', label: 'Atual', value: 550000, kind: 'total', note: 'Atual' },
  ],
  skus: [
    {
      sku: '26_FT300R',
      ean: '7890001',
      description: 'Bailarina Para Bolo',
      brand: 'SILVERCHEF - Opc Full',
      matchStatus: 'only_prior',
      hasCogs: false,
      priorRevenue: 390471.81,
      priorUnits: 3401,
      currentRevenue: 0,
      currentUnits: 0,
      deltaRevenue: -390471.81,
      deltaPct: -100,
      priorSharePct: 7.8,
      topChannel: 'ml_full',
      quadrant: 'churn_risco',
    },
  ],
  skuTotalCount: 1,
  recommendations: [
    {
      sourceKey: 'yoy-2025-reactivate-26_FT300R',
      category: 'reativacao',
      priority: 'alta',
      lever: 'estoque',
      targetType: 'sku',
      targetId: '26_FT300R',
      targetLabel: '26_FT300R · SILVERCHEF',
      title: 'Reativar SKU 26_FT300R',
      hypothesis: 'Validar estoque no Full.',
      metricKey: 'net_revenue',
      metricLabel: 'Receita bruta ML',
      metricUnit: 'currency',
      direction: 'higher',
      baselineValue: 0,
      targetValue: 400000,
      impactRevenueEstimate: 390471.81,
      promotedActionId: null,
    },
  ],
}

const mockSimulation: YoYGoalSimulationResult = {
  priorYear: 2025,
  priorAnnualRevenue: 4976467.37,
  priorAnnualOrders: 38230,
  priorAnnualUnits: 56335,
  priorAvgTicket: 130.17,
  priorFullSharePct: 38.2,
  targetAnnualRevenue: 5722937.48,
  targetDeltaRevenue: 746470.11,
  targetAvgTicket: 130.17,
  targetAnnualOrders: 43965,
  targetAnnualUnits: 64785,
  targetDailyAvgRevenue: 15679.28,
  targetFullRevenue: 2403633.74,
  targetClassicRevenue: 3319303.74,
  plannedAdsAnnualBudget: 400605.62,
  isEstimate: true,
  assumptionsNote: 'Estimativa de planejamento.',
  monthlyPlan: [
    {
      month: '12',
      label: 'Dez',
      priorRevenue: 678142.51,
      priorSharePct: 13.6,
      targetRevenue: 779863.89,
      targetDailyAvg: 25156.9,
      targetUnits: 8100,
      targetFullRevenue: 327542.83,
      targetAdsBudget: 54590.47,
      isSeasonalPeak: true,
    },
  ],
}

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('YoYCentralView', () => {
  it('renders empty state inviting historical upload when no prior base exists', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/yoy/comparison')) {
        return new Response(JSON.stringify(mockEmptyComparison), { status: 200 })
      }
      return new Response(JSON.stringify({ items: [], total: 0, done: 0 }), { status: 200 })
    })

    renderWithQuery(<YoYCentralView />)
    expect(await screen.findByText(/Importe sua planilha histórica de 2025/i)).toBeInTheDocument()
  })

  it('renders populated KPIs, alerts, tabs, and promotes an action to Growth', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/api/v1/yoy/comparison')) {
        return new Response(JSON.stringify(mockPopulatedComparison), { status: 200 })
      }
      if (url.includes('/api/v1/yoy/simulate')) {
        return new Response(JSON.stringify(mockSimulation), { status: 200 })
      }
      if (url.includes('/api/v1/yoy/actions/promote') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ promoted: [{ sourceKey: 'yoy-2025-reactivate-26_FT300R', actionId: 'act-1', status: 'created' }] }),
          { status: 201 },
        )
      }
      return new Response(JSON.stringify({ items: [], total: 0, done: 0 }), { status: 200 })
    })

    renderWithQuery(<YoYCentralView />)
    expect(await screen.findByText('SKU campeão sem giro: 26_FT300R')).toBeInTheDocument()
    expect(screen.getByText('Reativar SKU 26_FT300R')).toBeInTheDocument()

    // Promote single recommended action
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/yoy/actions/promote'),
        expect.objectContaining({ method: 'POST' }),
      )
    })

    // Switch to Simulator tab
    fireEvent.click(screen.getByRole('tab', { name: /Simulador de Meta Anual/i }))
    expect(await screen.findByText('Meta anual (Todos ML)')).toBeInTheDocument()
  })

  it('mostra as quedas por contexto e o que falta', async () => {
    const product = {
      sku: 'INT-A', ean: '789', description: 'Panela', brand: 'MarcaX', priorRevenue: 1000, currentRevenue: 400,
      deltaRevenue: -600, deltaPct: -60, priorUnits: 10, currentUnits: 4, shareOfLossPct: 100,
      volumeEffect: -600, priceEffect: 0, driver: 'volume' as const,
    }
    const group = { key: 'g', priorRevenue: 1000, currentRevenue: 400, deltaRevenue: -600, deltaPct: -60 }
    const diagnosis: YoYDiagnosis = {
      statements: [{ context: 'conta', title: 'As vendas caíram R$ 600', detail: 'Unidades: −60,0%.' }],
      baseIncludesCancelled: true,
      scenarios: [{ ...group, id: 'padrao', label: 'Leitura padrão' }],
      products: { byValue: [product], byPct: [], stopped: [], pctMinPriorRevenue: 1000, totalLoss: 600, totalGain: 0, decliningCount: 1, countForHalfLoss: 1 },
      brands: [{ ...group, label: 'MarcaX' }],
      channels: [{ ...group, label: 'Meli Full' }],
      months: [{ ...group, label: 'Março' }],
      unlinkedCurrentRevenue: 0,
      unlinkedCurrentSharePct: 0,
      pending: [{ id: 'ads', title: 'Relatórios de publicidade', impact: 'Impacto.', request: 'Exporte.' }],
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      new Response(
        JSON.stringify(
          String(input).includes('/api/v1/yoy/comparison')
            ? { ...mockPopulatedComparison, diagnosis }
            : String(input).includes('/simulate') ? mockSimulation : { items: [], total: 0, done: 0 },
        ),
        { status: 200 },
      ),
    )
    renderWithQuery(<YoYCentralView />)
    expect(await screen.findByText('As vendas caíram R$ 600')).toBeInTheDocument()
    expect(screen.getByText('Menos unidades')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Maior queda em %' }))
    expect(screen.getByText('Nada a mostrar neste recorte.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mês' }))
    expect(screen.getByRole('cell', { name: 'Março' })).toBeInTheDocument()
    expect(screen.getByText('Relatórios de publicidade')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Não inclui' }))
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/yoy/settings'),
        expect.objectContaining({ method: 'PATCH', body: '{"baseIncludesCancelled":false}' }),
      ),
    )
  })
})
