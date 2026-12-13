import { X } from 'lucide-react'

export type ActiveFilter = {
  id: string
  label: string
  onClear: () => void
}

/**
 * Chips dos filtros ativos, no padrão das telas de referência: cada filtro aplicado aparece como
 * uma pílula removível, com "Limpar filtros" para tirar todos de uma vez.
 *
 * Não guarda estado: a tela continua dona dos selects; este componente só mostra o que está valendo
 * e devolve o clique para quem chamou. Sem filtros ativos, não renderiza nada.
 */
export function ActiveFilters({
  items,
  onClearAll,
  label = 'Filtros aplicados',
}: {
  items: ActiveFilter[]
  onClearAll?: () => void
  label?: string
}) {
  if (!items.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="text-xs font-bold tracking-wide text-faint uppercase">Filtros</span>
      {items.map((item) => (
        <span
          key={item.id}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-brand bg-brand-soft pr-1 pl-3 text-xs font-semibold text-brand-ink"
        >
          {item.label}
          <button
            type="button"
            aria-label={`Remover filtro ${item.label}`}
            onClick={item.onClear}
            className="grid size-5 cursor-pointer place-items-center rounded-full transition-colors hover:bg-surface hover:text-ink"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </span>
      ))}
      {onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="h-7 cursor-pointer rounded-full px-2 text-xs font-semibold text-muted underline-offset-2 transition-colors hover:text-ink hover:underline"
        >
          Limpar filtros
        </button>
      )}
    </div>
  )
}
