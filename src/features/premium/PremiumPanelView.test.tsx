import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ALL_HISTORY, setPeriod } from '../../lib/period'
import { setThemeMode } from '../../lib/theme'
import { PremiumPanelView } from './PremiumPanelView'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {node}
  </QueryClientProvider>
)

const NULL_PERIOD = { from: null, to: null }

/** Funil mínimo válido no schema: o painel só lê `kpis` e o carimbo do cockpit. */
const FUNNEL = {
  status: 'partial_actual', coverage_status: 'partial_actual',
  workspace_id: 'ws_principal', profile_id: 'loja_oficial',
  period: NULL_PERIOD, available_period: NULL_PERIOD,
  ads_source_period: NULL_PERIOD, sales_source_period: NULL_PERIOD,
  currency_code: 'BRL', mixed_currency: false, data_as_of: '2026-11-30',
  ads_source: 'imported_product_ads', ads_metric_grain: 'ad',
  ads_time_series: { weekly: [], monthly: [] },
  paid: {
    impressions: null, clicks: null, attributed_orders: null,
    attributed_units: null, direct_attributed_units: null, indirect_attributed_units: null,
    attributed_revenue: null, direct_attributed_revenue: null, indirect_attributed_revenue: null,
    unallocated_attributed_revenue: null, revenue_split_status: 'unavailable',
    spend: null, ctr_percent: null, conversion_percent: null, orders_per_impression_percent: null,
    cpc: null, acos_percent: null, roas_multiple: null, average_order_value: null,
    rows: 0, currency_code: 'BRL', mixed_currency: false, currency_coverage_complete: true,
  },
  published: {
    orders: null, recognized_orders: null, cancelled_orders: null, returned_orders: null,
    net_revenue: null, average_order_value: null,
    currency_code: 'BRL', mixed_currency: false, currency_coverage_complete: true,
  },
  reconciliation: {
    attributed_orders: null, recognized_orders: null, unattributed_orders: null,
    attributed_share_percent: null, consistent: null, note: '',
  },
  rate_intervals: { method: 'wilson', ctr: null, conversion: null, note: '' },
  stages: [], decision_highlights: [], unavailable_components: [], warnings: [],
}

const COCKPIT = {
  status: 'partial_actual', coverage_status: 'partial_actual',
  workspace_id: 'ws_principal', profile_id: 'loja_oficial',
  granularity: 'month', period: NULL_PERIOD, currency_code: 'BRL',
  data_as_of: '2026-11-30', calculated_at: '2026-12-01T10:00:00+00:00',
  ads_source: 'imported_product_ads', sales_source: 'none', account_revenue_source: null,
  kpis: {
    spend: '300.00', attributed_revenue: '1500.00', roas: '5.00',
    acos_percent: '20.00', tacos_percent: null, cvr_percent: '2.50',
  },
  series: [],
  period_comparison: {
    status: 'unavailable', basis: 'month', current: null, previous: null,
    currency_code: 'BRL', rows: [], unavailable_components: [], note: '',
  },
  revenue_split: {
    status: 'unavailable', paid_revenue: null, organic_revenue: null,
    paid_share_percent: null, organic_share_percent: null, basis: null, note: '',
  },
  health: { score: null, label: '', status: 'unavailable', dimensions: [], unavailable_components: [], note: '' },
  profit: { status: 'unavailable', label: '', last: null, cumulative: null, series: [], unavailable_components: [], note: '' },
  highlights: [],
  funnel: FUNNEL,
  campaign_tree: { campaign_count: 0, ad_count: 0, campaigns: [], ungrouped_ads: [], allocation_recommendations: [] },
  unavailable_components: [], warnings: [],
}

const STORY = {
  status: 'partial',
  headline: { title: 'Ads sustentam o período', subtitle: 'O funil pagou a maior parte das vendas atribuídas.' },
  chapters: [
    {
      id: 'funil', title: 'Impressões que viraram clique', status: 'ok',
      text: 'O CTR ficou em 2,00% no período.',
      evidence: [{ label: 'CTR', value: '2,00%' }, { label: 'Impressões pagas', value: '10.000' }],
    },
    {
      id: 'previsao', title: 'O que vem a seguir', status: 'unavailable',
      text: 'Histórico insuficiente para projetar sem inventar.',
      evidence: [],
    },
  ],
  next_steps: [],
}

const CATALOG = { data_range: { vendas: null, ads: [] } }

const stubFetch = () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = url.includes('/analytics/cockpit')
      ? COCKPIT
      : url.includes('/analytics/period-story')
        ? STORY
        : CATALOG
    return new Response(JSON.stringify(body), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  }))
}

beforeEach(() => {
  localStorage.clear()
  setPeriod(ALL_HISTORY)
  setThemeMode('light')
  stubFetch()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setThemeMode('light')
  setPeriod(ALL_HISTORY)
})

describe('PremiumPanelView', () => {
  it('mostra os indicadores do cockpit como o servidor publicou, sem recalcular', async () => {
    render(wrap(<PremiumPanelView onNavigate={vi.fn()} />))
    expect(await screen.findByText('R$ 300,00')).toBeInTheDocument()
    expect(screen.getByText('R$ 1.500,00')).toBeInTheDocument()
    expect(screen.getByText('5,00x')).toBeInTheDocument()
    expect(screen.getByText('20,00%')).toBeInTheDocument()
    // TACOS sem receita total da conta: travessão com o motivo, nunca 0,00%.
    expect(screen.getByText(/Exige a receita total da conta/)).toBeInTheDocument()
  })

  it('apresenta as leituras sustentadas e recolhe as sem fonte com o motivo', async () => {
    render(wrap(<PremiumPanelView onNavigate={vi.fn()} />))
    expect(await screen.findByText('Impressões que viraram clique')).toBeInTheDocument()
    expect(screen.getByText('10.000')).toBeInTheDocument()
    expect(screen.getByText(/1 leitura sem fonte/)).toBeInTheDocument()
    expect(screen.getByText(/Histórico insuficiente/)).toBeInTheDocument()
  })

  it('abre com o título e o período no topo, sem repetir a trilha da barra do app', async () => {
    render(wrap(<PremiumPanelView onNavigate={vi.fn()} />))
    expect(await screen.findByRole('heading', { name: 'Painel estratégico' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Você está em' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Trocar período/u })).toBeInTheDocument()
  })

  it('declara fonte, moeda e carimbo no rodapé', async () => {
    render(wrap(<PremiumPanelView onNavigate={vi.fn()} />))
    expect(await screen.findByText(/dados até 30\/11\/2026/)).toBeInTheDocument()
    expect(screen.getByText(/moeda BRL/)).toBeInTheDocument()
  })

  it('o interruptor de tema alterna o claro/escuro global do app', async () => {
    const user = userEvent.setup()
    render(wrap(<PremiumPanelView onNavigate={vi.fn()} />))
    const toggle = await screen.findByRole('switch', { name: 'Tema escuro' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})
