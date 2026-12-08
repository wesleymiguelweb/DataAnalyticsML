import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { usePagedQuery, type Page } from './usePagedQuery'

const envelope = (page: number, pageSize: number, total: number): Page<{ id: string }> => {
  const start = (page - 1) * pageSize
  const items = Array.from({ length: Math.max(0, Math.min(pageSize, total - start)) }, (_, i) => ({ id: `r${start + i}` }))
  return { items, page, page_size: pageSize, total, filtered_total: total, has_more: start + items.length < total, sort: 'created_at:desc', tie_breaker: 'id' }
}

/** Servidor falso com 120 linhas: responde a página pedida na URL e registra as chamadas. */
const fakeServer = (total: () => number) => {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url)
    const query = new URL(url, 'http://x').searchParams
    return new Response(JSON.stringify(envelope(Number(query.get('page')), Number(query.get('page_size')), total())), { headers: { 'Content-Type': 'application/json' } })
  }))
  return calls
}

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

afterEach(() => vi.unstubAllGlobals())

describe('usePagedQuery', () => {
  it('pede só a primeira página com o tamanho inicial', async () => {
    const calls = fakeServer(() => 120)
    const { result } = renderHook(() => usePagedQuery({ key: ['t'], path: '/api/v1/lista', initialPageSize: 50 }), { wrapper })
    await waitFor(() => expect(result.current.query.data).toBeDefined())
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('page=1&page_size=50')
    expect(result.current.query.data?.items).toHaveLength(50)
  })

  it('preserva a query string que já existe no caminho (filtros)', async () => {
    const calls = fakeServer(() => 10)
    renderHook(() => usePagedQuery({ key: ['t'], path: '/api/v1/lista?tipo=a', initialPageSize: 10 }), { wrapper })
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toContain('/api/v1/lista?tipo=a&page=1&page_size=10')
  })

  it('mudar de página busca a página nova e mantém a anterior na tela até ela chegar', async () => {
    fakeServer(() => 120)
    const { result } = renderHook(() => usePagedQuery({ key: ['t'], path: '/api/v1/lista', initialPageSize: 50 }), { wrapper })
    await waitFor(() => expect(result.current.query.data?.page).toBe(1))
    act(() => result.current.setPage(2))
    expect(result.current.busy).toBe(true)
    expect(result.current.query.data?.page).toBe(1)
    await waitFor(() => expect(result.current.query.data?.page).toBe(2))
    expect(result.current.busy).toBe(false)
  })

  it('trocar o tamanho da página volta para a página 1', async () => {
    fakeServer(() => 120)
    const { result } = renderHook(() => usePagedQuery({ key: ['t'], path: '/api/v1/lista', initialPageSize: 25 }), { wrapper })
    await waitFor(() => expect(result.current.query.data).toBeDefined())
    act(() => result.current.setPage(3))
    await waitFor(() => expect(result.current.query.data?.page).toBe(3))
    act(() => result.current.setPageSize(100))
    await waitFor(() => expect(result.current.query.data?.page_size).toBe(100))
    expect(result.current.page).toBe(1)
  })

  it('se a lista encolhe e a página some (lote revertido), volta para a última que existe', async () => {
    let total = 120
    fakeServer(() => total)
    const { result } = renderHook(() => usePagedQuery({ key: ['t'], path: '/api/v1/lista', initialPageSize: 50 }), { wrapper })
    await waitFor(() => expect(result.current.query.data).toBeDefined())
    act(() => result.current.setPage(3))
    await waitFor(() => expect(result.current.query.data?.page).toBe(3))
    total = 100
    await act(async () => { await result.current.query.refetch() })
    await waitFor(() => expect(result.current.page).toBe(2))
    await waitFor(() => expect(result.current.query.data?.items).toHaveLength(50))
  })

  it('consulta desligada não chama o servidor', async () => {
    const calls = fakeServer(() => 10)
    renderHook(() => usePagedQuery({ key: ['t'], path: '/api/v1/lista', enabled: false }), { wrapper })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls).toHaveLength(0)
  })
})
