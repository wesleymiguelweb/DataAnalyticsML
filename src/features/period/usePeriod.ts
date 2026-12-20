import { useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { getPeriod, subscribePeriod, type AnalysisPeriod } from '../../lib/period'

export type DataRange = {
  data_range: {
    vendas: { from: string; to: string } | null
    ads: Array<{ from: string; to: string }>
    all?: { from: string; to: string } | null
  }
}

export function usePeriod(): AnalysisPeriod {
  return useSyncExternalStore(subscribePeriod, getPeriod, getPeriod)
}

export function useDataRange() {
  return useQuery({
    queryKey: ['query-catalog'],
    queryFn: () => api<DataRange & Record<string, unknown>>('/api/v1/query/catalog'),
    // As datas existentes não dependem do recorte; a chave inclui o período, mas o conteúdo é o mesmo.
    staleTime: 60_000,
  })
}

export function periodText(period: AnalysisPeriod): string {
  if (!period.from && !period.to) return 'Todo o histórico'
  return `${formatDate(period.from, 'início')} a ${formatDate(period.to, 'hoje')}`
}

