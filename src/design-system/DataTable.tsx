import { useState, type ReactNode } from 'react'
import {
  FlexRender,
  createPaginatedRowModel,
  createSortedRowModel,
  functionalUpdate,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type ColumnDef,
  type PaginationState,
  type RowData,
  type SortingState,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { EmptyState } from './primitives'
import { Pagination } from './Pagination'

const features = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns,
})

export type DataColumn<T extends RowData> = {
  id: string
  header: string
  cell: (row: T) => ReactNode
  /** Valor usado para ordenar (modo navegador). Sem ele a coluna não ordena. */
  sortValue?: (row: T) => string | number | null | undefined
  /** Modo servidor: a coluna pede a ordenação ao servidor (precisa de `server.onSortChange`). */
  sortable?: boolean
  /** Sentido do primeiro clique no modo servidor. Padrão: decrescente (números); use 'asc' para texto. */
  firstSort?: 'asc' | 'desc'
  align?: 'right'
}

export type SortDirection = 'asc' | 'desc'

type ServerPaging = {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  /** Página nova a caminho: os botões esperam e a tabela avisa que está atualizando. */
  busy?: boolean
  /** Ordenação atual do servidor (a que vale para a página mostrada). */
  sort?: { id: string; direction: SortDirection }
  /** Clique no cabeçalho de uma coluna `sortable`: quem chama refaz a consulta e volta para a página 1. */
  onSortChange?: (id: string, direction: SortDirection) => void
}

/**
 * Tabela única do app, sobre o TanStack Table. Dois modos:
 *  - navegador (padrão): recebe todas as linhas e ordena/pagina aqui. Só para listas pequenas.
 *  - servidor (`server`): recebe só a página atual; quem chama busca a próxima. A ordem é a do servidor:
 *    colunas `sortable` pedem a ordenação por `server.onSortChange` (a tabela não reordena a página sozinha).
 */
export function DataTable<T extends RowData>({ rows, columns, getRowId, server, pageSize = 25, empty, caption, className }: {
  rows: T[]
  columns: DataColumn<T>[]
  getRowId: (row: T) => string
  server?: ServerPaging
  pageSize?: number
  empty?: { title: string; description: string }
  caption?: string
  className?: string
}) {
  const [sorting, setSorting] = useState<SortingState>([])
  const [clientPaging, setClientPaging] = useState<PaginationState>({ pageIndex: 0, pageSize })

  const defs: ColumnDef<typeof features, T>[] = columns.map((column) => ({
    id: column.id,
    header: column.header,
    accessorFn: (row) => column.sortValue?.(row) ?? undefined,
    cell: (info) => column.cell(info.row.original),
    enableSorting: Boolean(column.sortValue) && !server,
    sortUndefined: 'last' as const,
    sortFn: 'alphanumeric' as const,
  }))

  const pagination: PaginationState = server
    ? { pageIndex: server.page - 1, pageSize: server.pageSize }
    : clientPaging

  const table = useTable({
    features,
    columns: defs,
    data: rows,
    getRowId,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: (updater) => {
      const next = functionalUpdate(updater, pagination)
      if (server) server.onPageChange(next.pageIndex + 1)
      else setClientPaging(next)
    },
    manualPagination: Boolean(server),
    rowCount: server ? server.total : undefined,
  })

  const total = server ? server.total : rows.length
  const page = pagination.pageIndex + 1

  if (total === 0 && !server?.busy) {
    return <EmptyState title={empty?.title ?? 'Nada por aqui'} description={empty?.description ?? 'Não há registros para este recorte.'} />
  }

  return (
    <div className={`ds-datatable ${className ?? ''}`} aria-busy={server?.busy}>
      <div className="table-wrap">
        <table className="data-table">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const column = columns.find((item) => item.id === header.column.id)
                  const serverSortable = Boolean(server?.onSortChange && column?.sortable)
                  const serverSorted = server?.sort?.id === header.column.id ? server.sort.direction : false
                  const sorted = server ? serverSorted : header.column.getIsSorted()
                  const canSort = server ? serverSortable : header.column.getCanSort()
                  const onSortClick = server
                    ? () => server.onSortChange?.(
                      header.column.id,
                      serverSorted ? (serverSorted === 'asc' ? 'desc' : 'asc') : (column?.firstSort ?? 'desc'),
                    )
                    : header.column.getToggleSortingHandler()
                  return (
                    <th
                      key={header.id}
                      style={column?.align === 'right' ? { textAlign: 'right' } : undefined}
                      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                    >
                      {canSort ? (
                        <button type="button" className="data-table__sort" onClick={onSortClick}>
                          <FlexRender header={header} />
                          {sorted === 'asc' ? <ArrowUp size={11} /> : sorted === 'desc' ? <ArrowDown size={11} /> : <ArrowUpDown size={11} />}
                        </button>
                      ) : (
                        <FlexRender header={header} />
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id}>
                {row.getAllCells().map((cell) => {
                  const column = columns.find((item) => item.id === cell.column.id)
                  return (
                    <td key={cell.id} style={column?.align === 'right' ? { textAlign: 'right' } : undefined}>
                      <FlexRender cell={cell} />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > (server?.pageSize ?? pageSize) && (
        <Pagination
          page={page}
          pageSize={pagination.pageSize}
          total={total}
          busy={server?.busy}
          onPageChange={(next) => table.setPageIndex(next - 1)}
          onPageSizeChange={server ? server.onPageSizeChange : (size) => setClientPaging({ pageIndex: 0, pageSize: size })}
        />
      )}
    </div>
  )
}
