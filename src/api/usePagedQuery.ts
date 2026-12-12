import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'

/** Envelope devolvido por toda lista paginada do servidor (backend/app/api/pagination.py). */
export type Page<T> = {
  items: T[]
  page: number
  page_size: number
  total: number
  filtered_total: number
  has_more: boolean
  sort: string
  tie_breaker: string
}

/**
 * Lista paginada no servidor (`Extra`: campos a mais que a rota devolve junto, como totais): guarda página e tamanho, busca só a página atual e mantém a anterior na
 * tela enquanto a próxima chega (sem piscar o esqueleto a cada clique).
 */
export function usePagedQuery<T, Extra extends object = object>({ key, path, enabled = true, initialPageSize = 25, parse }: {
  key: readonly unknown[]
  path: string
  enabled?: boolean
  initialPageSize?: number
  /** Valida a resposta (schema zod) antes de a tela usar; lance um erro com mensagem para o usuário se o formato não bater. */
  parse?: (data: unknown) => Page<T> & Extra
}) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSizeState] = useState(initialPageSize)
  const query = useQuery({
    queryKey: [...key, { page, pageSize }],
    queryFn: async () => {
      const data = await api<unknown>(`${path}${path.includes('?') ? '&' : '?'}page=${page}&page_size=${pageSize}`)
      return parse ? parse(data) : (data as Page<T> & Extra)
    },
    placeholderData: keepPreviousData,
    enabled,
  })

  // Se a página some por baixo (um lote revertido esvaziou a última), volta para a última que existe.
  // Ajuste durante a renderização, o padrão documentado do React para estado derivado de dados.
  const total = query.data?.filtered_total
  if (total !== undefined && !query.isPlaceholderData) {
    const lastPage = Math.max(1, Math.ceil(total / pageSize))
    if (page > lastPage) setPage(lastPage)
  }

  return {
    query,
    page,
    pageSize,
    setPage,
    setPageSize: (size: number) => { setPageSizeState(size); setPage(1) },
    /** Há uma página nova a caminho (a tela ainda mostra a anterior). */
    busy: query.isPlaceholderData,
  }
}
