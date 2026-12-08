import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { conversionFunnelSchema } from '../../../frontend/contracts/analytics.schema'
import { api } from '../../lib/api'
import { subscribeEvents } from '../../lib/events'

export type FunnelRange = { from: string; to: string }
const EMPTY_RANGE: FunnelRange = { from: '', to: '' }

/** Recorte do funil. Uma importação nova (ou desfeita) muda o histórico: o recorte volta ao padrão. */
export function useFunnelRange() {
  const [range, setRange] = useState<FunnelRange>(EMPTY_RANGE)
  useEffect(() => subscribeEvents((type) => {
    if (type === 'import.committed' || type === 'import.rolled_back') setRange(EMPTY_RANGE)
  }), [])
  return { range, setRange, reset: () => setRange(EMPTY_RANGE) }
}

export const useConversionFunnel = (range: FunnelRange) =>
  useQuery({
    queryKey: ['marketplace-funnel', 'ws_principal', 'loja_oficial', range.from, range.to],
    queryFn: () => {
      const params = new URLSearchParams({ workspace_id: 'ws_principal', profile_id: 'loja_oficial' })
      if (range.from) params.set('date_from', range.from)
      if (range.to) params.set('date_to', range.to)
      return api<unknown>(`/api/v1/analytics/conversion-funnel?${params.toString()}`)
        .then((payload) => conversionFunnelSchema.parse(payload))
    },
  })
