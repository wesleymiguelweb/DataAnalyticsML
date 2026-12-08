import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import type { CompanyContext } from '../design-system/DataContextBar'
import type { Analysis, Summary } from '../features/overview/types'

/**
 * Consultas compartilhadas por mais de uma tela. Ficam aqui, e não dentro de uma view, para que as
 * chaves de cache e as URLs existam em um lugar só (a view apenas usa o hook).
 */
export const queryKeys = {
  companyProfile: ['company-profile'] as const,
  analyses: (cluster: string | null) => ['analyses', cluster] as const,
  diagnosticsSummary: ['diagnostics-summary'] as const,
}

export const useCompanyProfile = () =>
  useQuery({
    queryKey: queryKeys.companyProfile,
    queryFn: () => api<CompanyContext>('/api/v1/company/profile'),
  })

export const useAnalyses = (cluster: string | null) =>
  useQuery({
    queryKey: queryKeys.analyses(cluster),
    queryFn: () => api<Analysis[]>(cluster ? `/api/v1/analyses?cluster=${encodeURIComponent(cluster)}` : '/api/v1/analyses'),
  })

export const useDiagnosticsSummary = () =>
  useQuery({
    queryKey: queryKeys.diagnosticsSummary,
    queryFn: () => api<Summary>('/api/v1/diagnostics/summary'),
  })
