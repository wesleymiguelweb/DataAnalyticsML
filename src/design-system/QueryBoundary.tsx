import type { ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Callout, EmptyState, Skeleton } from './primitives'

type QueryLike<T> = Pick<UseQueryResult<T>, 'data' | 'error' | 'isError' | 'isPending' | 'fetchStatus' | 'refetch'>

export function ErrorState({ title = 'Não foi possível carregar', error, onRetry }: {
  title?: string
  error: unknown
  onRetry?: () => void
}) {
  const message = error instanceof Error ? error.message : 'Falha inesperada.'
  return (
    <Callout tone="negative" title={title}>
      <p style={{ margin: '0 0 8px' }}>{message}</p>
      {onRetry && <button type="button" className="secondary-button" onClick={onRetry}>Tentar de novo</button>}
    </Callout>
  )
}

/**
 * Os quatro estados de uma consulta em um lugar só: carregando, falhou, vazio e dado (inclusive
 * dado antigo quando a atualização falha). Sem isto cada tela inventa o seu e o erro some: a tela
 * ficava com "0 evento(s)" e esqueleto para sempre quando a API não respondia.
 */
export function QueryBoundary<T>({ query, lines = 4, isEmpty, empty, idle = null, children }: {
  query: QueryLike<T>
  lines?: number
  isEmpty?: (data: T) => boolean
  empty?: { title: string; description: string }
  /** Consulta desligada (enabled: false) ainda sem dado: não é "carregando". */
  idle?: ReactNode
  children: (data: T) => ReactNode
}) {
  if (query.data === undefined) {
    if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    if (query.isPending && query.fetchStatus === 'idle') return <>{idle}</>
    return <div aria-busy="true"><Skeleton lines={lines} /></div>
  }
  const data = query.data
  if (isEmpty?.(data)) {
    return <EmptyState title={empty?.title ?? 'Nada por aqui'} description={empty?.description ?? 'Não há registros para este recorte.'} />
  }
  return (
    <>
      {query.isError && (
        <ErrorState title="Mostrando dados desatualizados" error={query.error} onRetry={() => void query.refetch()} />
      )}
      {children(data)}
    </>
  )
}
