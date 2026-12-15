import { motion, useReducedMotion } from 'framer-motion'
import { Moon, Sun } from 'lucide-react'
import { cx } from '../../design-system/cx'
import { toggleThemeMode, useThemeMode } from '../../lib/theme'

/**
 * Cabeçalho do painel premium: o que é, o período que está valendo e o tema.
 * O tema é o global do app (`lib/theme`): sem escolha salva, segue o sistema; o interruptor
 * grava a escolha e o resto das telas acompanha na mesma hora.
 */
export function PanelHeader({ periodLabel }: { periodLabel: string }) {
  const theme = useThemeMode()
  const reduceMotion = useReducedMotion()
  const dark = theme === 'dark'

  return (
    <motion.header
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 160, damping: 24 }}
      className="relative overflow-hidden rounded-lg border border-line bg-linear-to-br from-brand-soft via-surface to-positive-soft p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-xl">
          <p className="eyebrow">Análises · conjunto estratégico</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">Painel estratégico</h1>
          <p className="mt-2 text-sm leading-relaxed text-text">
            O gasto em Ads, o retorno e a leitura do período lado a lado — cada número sai do
            processamento que as outras telas já publicam, no período escolhido abaixo.
          </p>
          <p className="mt-3 text-xs text-muted" aria-live="polite">
            Período: <strong className="font-semibold text-ink">{periodLabel}</strong>
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={dark}
          aria-label="Tema escuro"
          onClick={() => toggleThemeMode()}
          title={dark ? 'Usar tema claro' : 'Usar tema escuro'}
          className={cx(
            'group inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs font-semibold shadow-sm transition-colors',
            'border-line-strong bg-surface text-ink hover:bg-surface-subtle dark:glass',
          )}
        >
          <motion.span
            key={theme}
            initial={reduceMotion ? false : { rotate: -60, opacity: 0, scale: 0.6 }}
            animate={{ rotate: 0, opacity: 1, scale: 1 }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 20 }}
            className="inline-flex text-brand-strong"
            aria-hidden="true"
          >
            {dark ? <Sun size={16} /> : <Moon size={16} />}
          </motion.span>
          {dark ? 'Escuro' : 'Claro'}
        </button>
      </div>
    </motion.header>
  )
}
