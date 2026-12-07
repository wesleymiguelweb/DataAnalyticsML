import { CircleAlert } from 'lucide-react'
import { setPeriod } from '../../lib/period'
import { useManagementSummary } from './summary'

/**
 * Um aviso por área no lugar de dezenas de células "Indisponível": diz o que falta, o que deixa de
 * ser calculado e onde resolver. Em Ads, só os motivos que afetam Ads; em Resultado, todos.
 */
export function DataGapsBanner({ area, onNavigate }: { area: 'result' | 'ads'; onNavigate: (view: string) => void }) {
  const query = useManagementSummary()
  const gaps = (query.data?.data_gaps ?? []).filter((gap) => area === 'result' || gap.id === 'ads_periodo' || gap.id === 'custo_produto')
  if (!gaps.length) return null
  return (
    <aside className="gaps-banner" role="note" aria-label="Dados que faltam">
      <CircleAlert size={16} aria-hidden="true" />
      <div className="gaps-banner__body">
        <strong>Valores com "—" dependem de dados que faltam.</strong>
        <ul>
          {gaps.map((gap) => (
            <li key={gap.id}>
              <b>{gap.title}:</b> {gap.detail}{' '}
              <button
                type="button"
                className="link-button"
                onClick={() => gap.suggested_period
                  ? setPeriod({ from: gap.suggested_period.from, to: gap.suggested_period.to, label: 'Período dos Ads' })
                  : onNavigate(gap.view)}
              >
                {gap.action}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
