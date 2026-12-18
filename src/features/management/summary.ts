import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'

export type Kpi = {
  current: string | null
  previous: string | null
  unit: string
  change_pct: string | null
  change_abs: string | null
  change_pp: string | null
  basis?: 'media_diaria'
}
export type Mover = { listing_id: string; title: string | null; current: string; previous: string; change_abs: string; change_pct: string | null }
export type Window = { from: string; to: string; label: string; days: number }
export type Gap = { id: string; title: string; detail: string; blocks: string; view: string; action: string; suggested_period?: { from: string; to: string } | null }
export type Action = { id: string; area: string; title: string; detail: string; view: string }

export type SalesScope = {
  complete: boolean
  days: number
  days_covered: number
  head_missing: boolean
  tail_missing: boolean
  holes: boolean
  reference_failed: boolean
  reasons: string[]
}

/** Vendas que não representam o período: faltam dias do início/meio ou a planilha é um recorte (conferência com o ML). */
export const salesIncomplete = (scope: SalesScope | undefined) =>
  Boolean(scope && (scope.reference_failed || scope.head_missing || scope.holes))

export type ManagementSummary = {
  status: 'ok' | 'empty'
  message?: string
  period: Window
  previous_period: Window
  period_source: 'escolhido' | 'mes_da_ultima_venda'
  kpis: Record<string, Kpi>
  ads: {
    spend: string | null
    attributed_revenue: string | null
    acos: string | null
    tacos: string | null
    aligned: boolean
    coverage: { from: string | null; to: string | null } | null
    excluded_periods: Array<{ from: string; to: string }>
  }
  margin: { repasse_ml: string | null; repasse_pct: string | null; left_after_ads_before_cost: string | null; left_after_ads_before_cost_pct: string | null; note: string }
  weeks: Array<{ week_start: string; days: number; partial: boolean; faturamento_bruto: string | null; pedidos: string | null; ticket_medio: string | null }>
  products: { gains: Mover[]; drops: Mover[] }
  spend_without_sales: Array<{ listing_id: string; title: string | null; spend: string; clicks: string | null; enough_clicks: boolean }>
  /** `unavailable`: sem Ads no período ou Ads e vendas em dias diferentes; totais e contagens chegam nulos. */
  spend_without_sales_status?: 'evaluated' | 'unavailable'
  spend_without_sales_reason?: string | null
  spend_without_sales_total: string | null
  spend_without_sales_count: number | null
  spend_without_sales_judged_total: string | null
  spend_without_sales_judged_count: number | null
  spend_without_sales_min_clicks: string | null
  budget: { month: string; totals: { budget: string | null; spend: string | null; projection: string | null; pct_used: string | null; status: string }; coverage: { days: number; to: string | null; complete: boolean } }
  actions: Action[]
  data_gaps: Gap[]
  sales_scope?: { current: SalesScope; previous: SalesScope }
  comparison?: { basis: 'soma' | 'media_diaria'; available?: boolean; current_days: number; current_days_covered: number }
}

export function useManagementSummary() {
  return useQuery({
    queryKey: ['management-summary'],
    queryFn: () => api<ManagementSummary>('/api/v1/management/summary'),
  })
}

