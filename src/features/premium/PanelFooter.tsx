import { motion, useReducedMotion } from 'framer-motion'
import { SourceNote } from '../../design-system/primitives'
import { formatDate, formatDateTime } from '../../lib/format'

/** Só o carimbo que o rodapé declara (payload já validado pelo schema no carregamento). */
type CockpitStamp = {
  data_as_of: string | null
  calculated_at: string | null
  currency_code: string | null
}

/**
 * Rodapé do painel: de onde os números saíram e até quando a base cobre. Sem isto, o cartão
 * bonito vira número solto — aqui a origem, a moeda e o carimbo ficam na mesma tela.
 */
export function PanelFooter({ cockpit }: { cockpit: CockpitStamp }) {
  const reduceMotion = useReducedMotion()
  return (
    <motion.footer
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reduceMotion ? { duration: 0 } : { delay: 0.25, duration: 0.4 }}
      className="rounded-xl border border-panel-line bg-panel-card px-3.5 py-3 backdrop-blur-md"
    >
      <SourceNote>
        Cockpit de Product Ads e história do período, já agregados no servidor · moeda{' '}
        {cockpit.currency_code ?? 'não declarada'} · dados até {formatDate(cockpit.data_as_of)} ·
        calculado em {formatDateTime(cockpit.calculated_at)}
      </SourceNote>
    </motion.footer>
  )
}
