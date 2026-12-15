import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import { Button } from '../../design-system/Button'
import { EmptyState, StatusPill } from '../../design-system/primitives'
import type { StoryChapter } from '../management/periodStoryQuery'

/** Capítulo da história do período → tela onde a leitura completa mora. */
const VIEW_BY_CHAPTER: Record<string, string> = {
  aconteceu: 'account-trend',
  composicao: 'account-trend',
  ads: 'cockpit',
  funil: 'cockpit',
  atribuicao: 'cockpit',
  rentabilidade: 'ads-listings',
  concentracao: 'intelligence',
  previsao: 'analysis-predictive',
  conferencia: 'source-check',
}

/**
 * O conjunto estratégico: as leituras que a base sustenta no recorte, uma por cartão, com a
 * evidência que o servidor já montou. Capítulo sem fonte não vira cartão com número — fica
 * recolhido na lista contável no fim, com o motivo, para a falta continuar visível.
 */
export function StrategicAnalyses({
  chapters,
  onNavigate,
}: {
  chapters: StoryChapter[]
  onNavigate?: (view: string) => void
}) {
  const reduceMotion = useReducedMotion()
  const readable = chapters.filter((chapter) => chapter.status === 'ok' || chapter.status === 'partial')
  const unavailable = chapters.filter((chapter) => chapter.status === 'unavailable')

  if (chapters.length === 0) {
    return (
      <EmptyState
        title="Nenhuma leitura neste recorte"
        description="Com os relatórios publicados até aqui, a história do período não tem capítulo para contar."
      />
    )
  }

  return (
    <section aria-label="Leituras estratégicas do período">
      <div className="grid gap-3 md:grid-cols-2">
        {readable.map((chapter, index) => {
          const view = VIEW_BY_CHAPTER[chapter.id]
          return (
            <motion.article
              key={chapter.id}
              initial={reduceMotion ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              whileHover={reduceMotion ? undefined : { y: -4 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 240, damping: 28, delay: index * 0.07 }
              }
              className="flex flex-col rounded-lg border border-line bg-surface p-4 shadow-sm dark:glass"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-semibold text-ink">{chapter.title}</h3>
                <StatusPill tone={chapter.status === 'ok' ? 'positive' : 'warning'}>
                  {chapter.status === 'ok' ? 'Disponível' : 'Parcial'}
                </StatusPill>
              </div>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-text">{chapter.text}</p>
              {chapter.evidence.length > 0 && (
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line-subtle pt-3">
                  {chapter.evidence.map((item) => (
                    <div key={item.label} className="min-w-0">
                      <dt className="truncate text-xs text-muted" title={item.label}>{item.label}</dt>
                      <dd className="text-sm font-semibold text-ink tabular">{item.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {view && onNavigate && (
                <div className="mt-3">
                  <Button variant="ghost" size="sm" onClick={() => onNavigate(view)}>
                    Abrir análise completa
                    <ArrowRight size={14} aria-hidden="true" />
                  </Button>
                </div>
              )}
            </motion.article>
          )
        })}
      </div>

      {unavailable.length > 0 && (
        <details className="mt-4 rounded-lg border border-line bg-surface-subtle p-4">
          <summary className="cursor-pointer text-sm font-semibold text-text">
            {unavailable.length} {unavailable.length === 1 ? 'leitura sem fonte' : 'leituras sem fonte'} neste recorte
          </summary>
          <ul className="mt-3 grid list-none gap-3 p-0 md:grid-cols-2">
            {unavailable.map((chapter) => (
              <li key={chapter.id}>
                <p className="text-sm font-semibold text-ink">{chapter.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{chapter.text}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
