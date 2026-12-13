import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react'
import { C } from '../lib/chartTheme'

export type HeatmapCellData = {
  /** Valor já formatado pelo chamador (ex.: dinheiro); a célula só exibe. */
  valueLabel: string
  /** 0..1 só para desenhar a intensidade da cor — nunca é exibido como número. */
  intensity: number
  ariaLabel: string
  detailTitle: string
  detailRows: Array<{ label: string; value: string }>
  /** Célula sem registro na fonte: renderiza vazia e desabilitada (ausência, não zero). */
  empty?: boolean
}

/**
 * Heatmap matricial clicável (padrão Pulse): linhas × colunas com intensidade
 * por opacidade sobre o token de destaque do tema, entrada em cascata e modal
 * de detalhe ao ativar uma célula (fade de 300ms, Esc fecha, foco volta à célula).
 *
 * É apresentação pura: valores, participações e textos chegam prontos do
 * servidor; aqui só se desenha. `intensity` é escala visual derivada dos
 * valores já servidos, como a de um gráfico ECharts.
 */
export function HeatmapMatrix({
  rows,
  columns,
  cells,
  caption,
  rowHeaderLabel = '',
}: {
  rows: string[]
  columns: string[]
  cells: HeatmapCellData[][]
  caption: string
  rowHeaderLabel?: string
}) {
  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (selected) closeRef.current?.focus()
  }, [selected])

  const close = () => {
    const sel = selected
    setSelected(null)
    if (sel) document.getElementById(`hm-${sel.r}-${sel.c}`)?.focus()
  }

  const selCell = selected ? cells[selected.r]?.[selected.c] : undefined

  return (
    <>
      <div className="overflow-x-auto">
        <div
          className="grid min-w-[560px] gap-1.5"
          style={{
            gridTemplateColumns: `minmax(150px, 1.4fr) repeat(${columns.length}, minmax(84px, 1fr))`,
          }}
          role="group"
          aria-label={caption}
        >
          <span className="flex items-end pb-1 font-mono text-[12px] tracking-wider text-faint uppercase">
            {rowHeaderLabel}
          </span>
          {columns.map((col) => (
            <span
              key={col}
              className="flex items-end justify-center pb-1 text-center font-mono text-[12px] font-semibold text-muted"
            >
              {col}
            </span>
          ))}

          {rows.map((rowLabel, r) => (
            <Fragment key={rowLabel}>
              <span
                className="flex items-center truncate pr-2 text-[13px] font-semibold text-ink"
                title={rowLabel}
              >
                {rowLabel}
              </span>
              {cells[r]?.map((cell, c) => {
                const delay = `${((r * 7 + c * 13) % 16) * 50}ms`
                if (cell.empty) {
                  return (
                    <span
                      key={`${r}-${c}`}
                      aria-label={cell.ariaLabel}
                      className="flex h-10 items-center justify-center rounded-md border border-dashed border-line text-[12px] text-faint"
                    >
                      —
                    </span>
                  )
                }
                return (
                  <button
                    key={`${r}-${c}`}
                    id={`hm-${r}-${c}`}
                    type="button"
                    aria-label={cell.ariaLabel}
                    onClick={() => setSelected({ r, c })}
                    className="heat-pop flex h-10 items-center justify-center overflow-hidden rounded-md px-1 text-[12px] font-bold whitespace-nowrap text-ink transition-transform duration-150 hover:scale-[1.04]"
                    style={
                      {
                        background: C.amber,
                        opacity: 0.18 + Math.max(0, Math.min(1, cell.intensity)) * 0.82,
                        animationDelay: delay,
                      } as CSSProperties
                    }
                  >
                    {cell.valueLabel}
                  </button>
                )
              })}
            </Fragment>
          ))}
        </div>
      </div>

      {selected && selCell && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="presentation"
          onKeyDown={(e) => {
            if (e.key === 'Escape') close()
          }}
        >
          <button
            type="button"
            aria-label="Fechar detalhe"
            className="absolute inset-0 h-full w-full cursor-default bg-ink/60 backdrop-blur-sm"
            onClick={close}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="heatmap-matrix-title"
            className="animate-modal-in relative w-full max-w-sm rounded-2xl border border-line-strong bg-surface p-6 shadow-xl"
          >
            <p className="m-0 font-mono text-[12px] tracking-[0.18em] text-faint uppercase">
              Detalhe da célula
            </p>
            <h4 id="heatmap-matrix-title" className="m-0 mt-2 text-lg font-bold text-ink">
              {selCell.detailTitle}
            </h4>
            <dl className="mt-4 flex flex-col gap-2 text-sm">
              {selCell.detailRows.map((row) => (
                <div key={row.label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">{row.label}</dt>
                  <dd className="m-0 font-mono font-semibold text-ink tabular-nums">{row.value}</dd>
                </div>
              ))}
            </dl>
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              className="mt-6 w-full rounded-lg bg-accent px-4 py-2 text-sm font-bold text-ink transition hover:brightness-110"
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </>
  )
}
