import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatInteger } from '../lib/format'

const PAGE_SIZES = [25, 50, 100, 200]

/**
 * Rodapé de paginação único do app: "51–100 de 812", anterior/próxima e tamanho da página.
 * Funciona igual para listas paginadas no servidor e no navegador (quem chama só informa a página).
 */
export function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange, busy = false }: {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  busy?: boolean
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)
  return (
    <nav className="ds-pagination" aria-label="Paginação" aria-busy={busy}>
      <span className="ds-pagination__range">{formatInteger(first)}–{formatInteger(last)} de {formatInteger(total)}</span>
      <div className="ds-pagination__controls">
        {onPageSizeChange && (
          <label className="ds-pagination__size">
            <span>Por página</span>
            <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}>
              {(PAGE_SIZES.includes(pageSize) ? PAGE_SIZES : [...PAGE_SIZES, pageSize].sort((a, b) => a - b)).map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="secondary-button" onClick={() => onPageChange(page - 1)} disabled={busy || page <= 1} aria-label="Página anterior">
          <ChevronLeft size={14} />
        </button>
        <span className="ds-pagination__page">Página {formatInteger(page)} de {formatInteger(pages)}</span>
        <button type="button" className="secondary-button" onClick={() => onPageChange(page + 1)} disabled={busy || page >= pages} aria-label="Próxima página">
          <ChevronRight size={14} />
        </button>
      </div>
    </nav>
  )
}
