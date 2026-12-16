import { motion, useReducedMotion } from 'framer-motion'
import {
  Activity, AlertTriangle, ArrowRight, BarChart3, ChevronDown, Filter, Layers, Megaphone,
  PieChart, ShieldCheck, Sparkles, TrendingUp, Wallet, type LucideIcon,
} from 'lucide-react'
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

/** Ícone do capítulo: ajuda a reconhecer a leitura antes de ler o título (decorativo). */
const ICON_BY_CHAPTER: Record<string, LucideIcon> = {
  aconteceu: Activity,
  composicao: PieChart,
  ads: Megaphone,
  funil: Filter,
  atribuicao: Layers,
  rentabilidade: Wallet,
  concentracao: BarChart3,
  previsao: TrendingUp,
  conferencia: ShieldCheck,
}

/**
 * O conjunto estratégico: as leituras que a base sustenta no recorte, uma por cartão de vidro,
 * com a evidência que o servidor já montou. Capítulo sem fonte não vira cartão com número — fica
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
          const Icon = ICON_BY_CHAPTER[chapter.id] ?? Sparkles
          return (
            <motion.article
              key={chapter.id}
              initial={reduceMotion ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              whileHover={reduceMotion ? undefined : { y: -4 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 240, damping: 28, delay: index * 0.06 }
              }
              className="panel-card group relative flex flex-col overflow-hidden p-5 backdrop-blur-xl backdrop-saturate-150"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-panel-accent-2 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
              />
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="panel-chip grid size-8 shrink-0 place-items-center rounded-lg" aria-hidden="true">
                    <Icon size={15} />
                  </span>
                  <h3 className="text-base font-semibold text-ink">{chapter.title}</h3>
                </div>
                <StatusPill tone={chapter.status === 'ok' ? 'positive' : 'warning'}>
                  {chapter.status === 'ok' ? 'Disponível' : 'Parcial'}
                </StatusPill>
              </div>

              <p className="mt-3 flex-1 text-sm leading-relaxed text-text">{chapter.text}</p>

              {chapter.evidence.length > 0 && (
                <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-panel-line pt-3">
                  {chapter.evidence.map((item) => (
                    <div key={item.label} className="min-w-0 rounded-md bg-panel-accent-soft px-2.5 py-2">
                      <dt className="truncate text-xs text-muted" title={item.label}>{item.label}</dt>
                      <dd className="truncate text-sm font-semibold text-ink tabular" title={item.value}>
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              {view && onNavigate && (
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => onNavigate(view)}
                    aria-label={`Abrir análise completa: ${chapter.title}`}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-panel-accent-text transition-colors hover:underline"
                  >
                    Abrir análise completa
                    <ArrowRight size={14} aria-hidden="true" className="transition-transform group-hover:translate-x-0.5" />
                  </button>
                </div>
              )}
            </motion.article>
          )
        })}
      </div>

      {unavailable.length > 0 && (
        <details className="panel-card group mt-4 p-4 backdrop-blur-xl backdrop-saturate-150">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-text [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle size={15} aria-hidden="true" className="text-warning" />
              {unavailable.length} {unavailable.length === 1 ? 'leitura sem fonte' : 'leituras sem fonte'} neste recorte
            </span>
            <ChevronDown
              size={15}
              aria-hidden="true"
              className="shrink-0 text-muted transition-transform group-open:rotate-180"
            />
          </summary>
          <ul className="mt-3 grid list-none gap-3 p-0 md:grid-cols-2">
            {unavailable.map((chapter) => (
              <li key={chapter.id} className="rounded-md border border-panel-line bg-panel-accent-soft/60 p-3">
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
