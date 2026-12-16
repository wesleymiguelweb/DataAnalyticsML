import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from './Button'

export type ChartTableData = {
  /** Mesma série e mesmo recorte do desenho, com unidade explícita nas colunas/valores. */
  caption: string
  columns: readonly string[]
  /** Texto já formatado da fonte autorizada; null continua indisponível. Nunca passe dados ocultos. */
  rows: readonly (readonly (string | null)[])[]
  description?: string
}

/**
 * Alternativa tabular opt-in. Não tenta reconstruir valores de `option`: séries de apoio de waterfall,
 * pontos arredondados para desenhar e índices não são os valores financeiros originais.
 */
export function ChartDataView({ label, data, children }: { label: string; data: ChartTableData; children: ReactNode }) {
  const id = useId()
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const modes = ['chart', 'table'] as const

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? 1
        : event.key === 'ArrowRight' || event.key === 'ArrowLeft' ? 1 - index
          : null
    if (next == null) return
    event.preventDefault()
    setView(modes[next])
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="tablist" aria-label={`Visualização: ${label}`} className="flex self-start gap-1 rounded-md border border-line bg-surface-subtle p-1">
        {modes.map((mode, index) => (
          <Button
            key={mode}
            id={`${id}-${mode}-tab`}
            role="tab"
            size="sm"
            variant={view === mode ? 'secondary' : 'ghost'}
            aria-selected={view === mode}
            aria-controls={`${id}-${mode}-panel`}
            tabIndex={view === mode ? 0 : -1}
            onClick={() => setView(mode)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {mode === 'chart' ? 'Gráfico' : 'Tabela'}
          </Button>
        ))}
      </div>

      {/* Mantém a instância e suas seleções/zoom ao consultar a tabela. */}
      <div id={`${id}-chart-panel`} role="tabpanel" aria-labelledby={`${id}-chart-tab`} hidden={view !== 'chart'} tabIndex={0}
        className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
        {children}
      </div>
      <div
        id={`${id}-table-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-table-tab`}
        hidden={view !== 'table'}
        tabIndex={0}
        className="max-h-96 overflow-auto rounded-md border border-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        {view === 'table' && (
          <>
            {data.description && <p className="m-0 border-b border-line px-3 py-2 text-xs leading-relaxed text-muted">{data.description}</p>}
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{data.caption}</caption>
              <thead className="sticky top-0 bg-surface-subtle text-xs text-muted">
                <tr>
                  {data.columns.map((column, index) => (
                    <th key={column} scope="col" className={`px-3 py-2 font-semibold ${index ? 'text-right' : 'text-left'}`}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-t border-line-subtle text-ink hover:bg-surface-subtle">
                    {data.columns.map((column, index) => index === 0
                      ? <th key={column} scope="row" className="px-3 py-2 text-left font-medium">{row[index] ?? 'Indisponível'}</th>
                      : <td key={column} className="px-3 py-2 text-right tabular-nums">{row[index] ?? 'Indisponível'}</td>)}
                  </tr>
                ))}
                {data.rows.length === 0 && <tr><td colSpan={data.columns.length} className="px-3 py-4 text-muted">Sem dados neste recorte.</td></tr>}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  )
}
