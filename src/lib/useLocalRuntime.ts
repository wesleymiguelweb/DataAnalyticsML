import { useQuery } from '@tanstack/react-query'
import { api } from './api'

/** Verdadeiro no servidor local (Node). Ele não tem importação por mapeamento manual, operadores nem backup em ZIP. */
export function useLocalRuntime(): boolean {
  const health = useQuery({ queryKey: ['runtime'], queryFn: () => api<{ runtime?: string }>('/health'), staleTime: Infinity, retry: false })
  return health.data?.runtime === 'node-local'
}
