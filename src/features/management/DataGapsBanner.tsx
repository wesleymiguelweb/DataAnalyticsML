import { useState } from 'react'
import { ArrowRight, ChevronDown, ChevronUp, CircleAlert } from 'lucide-react'
import { Button } from '../../design-system/Button'
import { setPeriod } from '../../lib/period'
import { useManagementSummary } from './summary'

type GapArea = 'result' | 'ads' | 'sales'

/**
 * Um aviso por área no lugar de dezenas de células "Indisponível": diz o que falta, o que deixa de
 * ser calculado e onde resolver. Em Ads, só os motivos que afetam Ads; em Vendas/Resultado, todos os relevantes.
 */
export function DataGapsBanner({ area, onNavigate }: { area: GapArea; onNavigate: (view: string) => void }) {
  const [expanded, setExpanded] = useState(true)
  const query = useManagementSummary()
  const allGaps = query.data?.data_gaps ?? []
  const gaps = allGaps.filter((gap) => {
    if (area === 'ads') return gap.id === 'ads_periodo' || gap.id === 'custo_produto'
    if (area === 'sales') return gap.id !== 'ads_periodo'
    return true
  })

  if (!gaps.length) return null

  return (
    <aside
      role="note"
      aria-label="Dados que faltam"
      className="mx-auto w-full max-w-[1500px] px-7 pt-4 max-md:px-3.5 print:hidden"
    >
      <div className="rounded-xl border border-warning/40 bg-warning-soft/75 px-4 py-3 text-ink">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <CircleAlert size={16} className="shrink-0 text-warning" aria-hidden />
            <strong className="text-sm font-semibold text-ink">
              Valores com &quot;—&quot; dependem de dados que faltam
            </strong>
            <span className="inline-flex shrink-0 items-center rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">
              {gaps.length} {gaps.length === 1 ? 'pendência' : 'pendências'}
            </span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? 'Recolher' : 'Ver detalhes'}
            {expanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          </Button>
        </div>

        {expanded && (
          <ul className="m-0 mt-2.5 flex list-none flex-col gap-2 border-t border-warning/25 p-0 pt-2.5">
            {gaps.map((gap) => (
              <li
                key={gap.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface/85 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <strong className="text-ink">{gap.title}:</strong>{' '}
                  <span className="text-muted">{gap.detail}</span>
                  {gap.blocks && (
                    <span className="ml-1.5 text-faint">Afeta: {gap.blocks}</span>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => gap.suggested_period
                    ? setPeriod({ from: gap.suggested_period.from, to: gap.suggested_period.to, label: 'Período dos Ads' })
                    : onNavigate(gap.view)}
                >
                  {gap.action} <ArrowRight size={12} aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
