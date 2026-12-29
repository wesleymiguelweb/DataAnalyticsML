import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { BASE_LABEL, screenGuide, type Base } from './screenGuide'

type Batches = { active_types?: string[] }

/** A pergunta que a tela responde e o que falta importar para ela responder melhor. Uma linha; o detalhe abre sob demanda. */
export function ScreenGuideBar({ view, onNavigate }: { view: string; onNavigate: (view: string) => void }) {
  const guide = screenGuide[view]
  const query = useQuery({ queryKey: ['screen-guide-bases'], queryFn: () => api<Batches>('/api/v1/datasets/batches?page=1&page_size=1'), enabled: Boolean(guide), staleTime: 60_000 })
  if (!guide) return null
  const have = query.data?.active_types ? new Set(query.data.active_types) : null
  const blocked = have ? guide.needs.filter((b) => !have.has(b)) : []
  const optional = have ? (Object.keys(guide.adds) as Base[]).filter((b) => !have.has(b)) : []
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-7 pt-4 text-sm max-md:px-3.5 print:hidden">
      <p className="m-0 text-ink"><strong className="font-semibold">{guide.question}</strong> <span className="text-muted">{guide.decision}</span></p>
      {(blocked.length > 0 || optional.length > 0) && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">{blocked.length > 0 ? `Falta ${blocked.map((b) => BASE_LABEL[b]).join(' e ')}` : `${optional.length === 1 ? '1 planilha acrescentaria' : `${optional.length} planilhas acrescentariam`} detalhe`}</summary>
          <ul className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-4">
            {blocked.map((b) => <li key={b}>{BASE_LABEL[b]}: é a base principal desta tela.</li>)}
            {optional.map((b) => <li key={b}>{BASE_LABEL[b]}: {guide.adds[b]}.</li>)}
          </ul>
          <button type="button" className="link-button mt-1 text-xs" onClick={() => onNavigate('import')}>Importar planilhas</button>
        </details>
      )}
    </div>
  )
}
