import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { adminOverviewSchema, financialOverviewSchema } from '../../../frontend/contracts/analytics.schema'
import type { AdminDecision, AdminDecisionStatus, AdminOverviewPayload, FinancialOverviewPayload } from '../../../frontend/contracts/analytics'
import { useAnalyses, useCompanyProfile, useDiagnosticsSummary } from '../../api/queries'
import { api } from '../../lib/api'
import { useThemeMode } from '../../lib/theme'
import { useAnalysisEditor } from '../analysis/useAnalysisEditor'
import type { DeviationReport, ImportedSummary } from '../import/types'
import { buildMarginChart, buildRevenueChart } from './charts'
import { Overview } from './OverviewView'
import { SellerDashboard } from './SellerDashboard'
import type { Analysis } from './types'
import { useConversionFunnel, useFunnelRange } from './useFunnel'

const NO_ANALYSES: Analysis[] = []

/**
 * Controlador do Painel completo: junta as consultas e as ações e entrega pronto para a view
 * (`Overview`), que só desenha. Estas consultas só existem enquanto esta tela está aberta.
 */
export function OverviewScreen({ onNavigate }: { onNavigate: (view: string) => void }) {
  const queryClient = useQueryClient()
  const themeMode = useThemeMode()
  const editor = useAnalysisEditor()
  const [clusterFilter, setClusterFilter] = useState<string | null>(null)
  const { range: funnelRange, setRange: setFunnelRange } = useFunnelRange()

  const summary = useDiagnosticsSummary().data
  const analyses = useAnalyses(clusterFilter).data ?? NO_ANALYSES
  const company = useCompanyProfile().data
  const funnel = useConversionFunnel(funnelRange)

  const companyDre = useQuery({
    queryKey: ['company-dre'],
    queryFn: () => api<{ totals: { company_profit?: string | null; company_margin_percent?: string | null } }>('/api/v1/company/dre'),
  })
  const deviations = useQuery({
    queryKey: ['deviations', 'sku'],
    queryFn: () => api<DeviationReport>('/api/v1/analytics/deviations?dimension=sku'),
  })
  const importedOrders = useQuery({
    queryKey: ['imported', 'order_items'],
    queryFn: () => api<ImportedSummary>('/api/v1/analytics/imported-summary?dataset_type=order_items'),
  })
  const importedAds = useQuery({
    queryKey: ['imported', 'product_ads'],
    queryFn: () => api<ImportedSummary>('/api/v1/analytics/imported-summary?dataset_type=product_ads'),
  })
  const financial = useQuery({
    queryKey: ['financial-overview', 'ws_principal', 'loja_oficial'],
    queryFn: () => api<unknown>('/api/v1/analytics/financial-overview').then((payload) => financialOverviewSchema.parse(payload)),
  })
  const admin = useQuery({
    queryKey: ['admin-overview', 'ws_principal', 'loja_oficial'],
    queryFn: () => api<unknown>('/api/v1/analytics/admin-overview').then((payload) => adminOverviewSchema.parse(payload)),
  })

  const decisionStatus = useMutation({
    mutationFn: ({ decision, status }: { decision: AdminDecision; status: AdminDecisionStatus }) =>
      api<{ status: string }>(`/api/v1/analytics/admin-overview/decisions/${decision.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          period_from: admin.data?.period.from ?? null,
          period_to: admin.data?.period.to ?? null,
        }),
      }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['admin-overview'] }, { cancelRefetch: false }) },
  })

  const remove = useMutation({
    mutationFn: (id: string) => api<{ deleted: boolean }>(`/api/v1/analyses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      for (const key of ['analyses', 'diagnostics-summary', 'skus']) queryClient.invalidateQueries({ queryKey: [key] }, { cancelRefetch: false })
    },
  })

  const revenueChart = useMemo(() => {
    void themeMode
    return buildRevenueChart(analyses)
  }, [analyses, themeMode])
  const marginChart = useMemo(() => {
    void themeMode
    return buildMarginChart(analyses)
  }, [analyses, themeMode])

  return (
    <>
      <SellerDashboard />
      <Overview
        summary={summary}
      analyses={analyses}
      company={company}
      companyProfit={companyDre.data?.totals.company_profit ?? null}
      deviations={deviations.data}
      importedOrders={importedOrders.data}
      importedAds={importedAds.data}
      funnel={funnel.data}
      funnelLoading={funnel.isLoading}
      funnelError={funnel.isError}
      funnelRange={funnelRange}
      setFunnelRange={setFunnelRange}
      openImports={() => onNavigate('import')}
      financial={financial.data as FinancialOverviewPayload | undefined}
      financialLoading={financial.isLoading}
      admin={admin.data as AdminOverviewPayload | undefined}
      adminLoading={admin.isLoading}
      onDecisionStatus={(decision, status) => decisionStatus.mutate({ decision, status })}
      decisionPendingId={decisionStatus.isPending ? decisionStatus.variables?.decision.id ?? null : null}
      onNavigate={onNavigate}
      revenueChart={revenueChart}
      marginChart={marginChart}
      clusterFilter={clusterFilter}
      setClusterFilter={setClusterFilter}
      openEdit={editor.openEdit}
      deleteItem={(id) => remove.mutate(id)}
      />
    </>
  )
}
