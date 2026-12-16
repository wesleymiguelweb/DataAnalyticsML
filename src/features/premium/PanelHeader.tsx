import { motion, useReducedMotion } from 'framer-motion'
import { Moon, Sun } from 'lucide-react'
import { cx } from '../../design-system/cx'
import { toggleThemeMode, useThemeMode } from '../../lib/theme'
import { DatePanel } from './DatePanel'

/**
 * Topo do painel: o que a tela é e as ações (período e tema) na mesma linha — o desenho de barra
 * superior da referência. O caminho de navegação já vive na barra fixa do app, então aqui fica só o
 * sobretítulo da ilha, para não repetir a trilha logo abaixo dela. O período fica sempre à mão
 * porque ele vale para todas as telas; o tema é o global do app (`lib/theme`): sem escolha salva,
 * segue o sistema, e o interruptor grava a escolha para o resto das telas.
 */
export function PanelHeader() {
  const theme = useThemeMode()
  const reduceMotion = useReducedMotion()
  const dark = theme === 'dark'

  return (
    <motion.header
      initial={reduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 160, damping: 24 }}
      className="flex flex-wrap items-start justify-between gap-4"
    >
      <div className="min-w-0 max-w-2xl">
        <p className="text-xs font-semibold tracking-[0.14em] uppercase text-panel-accent-text">
          Análises · conjunto estratégico
        </p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-ink">Painel estratégico</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-text">
          O gasto em Ads, o retorno e a leitura do período lado a lado — cada número sai do
          processamento que as outras telas já publicam, no período escolhido aqui ao lado.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <DatePanel />
        <button
          type="button"
          role="switch"
          aria-checked={dark}
          aria-label="Tema escuro"
          onClick={() => toggleThemeMode()}
          title={dark ? 'Usar tema claro' : 'Usar tema escuro'}
          className={cx(
            'group inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-xs font-semibold shadow-sm transition-colors',
            'border-panel-line bg-panel-card text-ink backdrop-blur-md hover:border-panel-line-strong',
          )}
        >
          <motion.span
            key={theme}
            initial={reduceMotion ? false : { rotate: -60, opacity: 0, scale: 0.6 }}
            animate={{ rotate: 0, opacity: 1, scale: 1 }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 20 }}
            className="inline-flex text-panel-accent-text"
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
