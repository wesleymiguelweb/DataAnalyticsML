import { motion, useReducedMotion } from 'framer-motion'
import { Crosshair, MousePointerClick, Percent, Target, TrendingUp, Wallet, type LucideIcon } from 'lucide-react'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { Term } from '../../design-system/primitives'
import { cx } from '../../design-system/cx'
import {
  formatDecimal, formatMoney, formatMultiple, formatPercent, type DecimalString,
} from '../../lib/format'

type KpiValue = string | number | null | undefined

const dec = (value: KpiValue): DecimalString | null => (value == null ? null : String(value))

type KpiCardSpec = {
  medida: keyof typeof MEDIDAS
  icon: LucideIcon
  value: KpiValue
  format: 'money' | 'percent' | 'multiple'
  hint: string
}

/** Só o que os cartões consomem do cockpit (payload já validado pelo schema no carregamento). */
type CockpitKpis = {
  kpis: Record<string, string | number | null>
  currency_code: string | null
}

/**
 * Os seis indicadores que o cockpit já publica no período — a tela só apresenta o que o
 * servidor agregou (nada de razão recalculada aqui). O cartão é a peça de vidro da referência:
 * rótulo pequeno, número grande, ícone no gradiente azul→ciano. Sem o componente (ex.: TACOS sem
 * a receita total da conta), o cartão mostra o travessão com o motivo, nunca zero — e o ícone
 * fica neutro para a ausência ser visível de longe.
 */
export function KpiCards({ cockpit, periodKey }: { cockpit: CockpitKpis; periodKey: string }) {
  const reduceMotion = useReducedMotion()
  const currency = cockpit.currency_code ?? 'BRL'
  const kpis = cockpit.kpis

  const cards: KpiCardSpec[] = [
    {
      medida: 'gasto_ads', icon: Wallet, value: kpis.spend, format: 'money',
      hint: 'Gasto efetivo confirmado no período',
    },
    {
      medida: 'receita_ads', icon: TrendingUp, value: kpis.attributed_revenue, format: 'money',
      hint: 'Atribuição da plataforma ao Ads; não é lucro',
    },
    {
      medida: 'roas', icon: Target, value: kpis.roas, format: 'multiple',
      hint: 'Receita de Ads ÷ gasto',
    },
    {
      medida: 'acos', icon: Percent, value: kpis.acos_percent, format: 'percent',
      hint: 'Gasto ÷ receita de Ads',
    },
    {
      medida: 'tacos', icon: Crosshair, value: kpis.tacos_percent, format: 'percent',
      hint: dec(kpis.tacos_percent) == null
        ? 'Exige a receita total da conta no mesmo período e moeda'
        : 'Gasto ÷ receita total do perfil',
    },
    {
      medida: 'conversao_clique', icon: MousePointerClick, value: kpis.cvr_percent, format: 'percent',
      hint: 'Vendas atribuídas ÷ cliques',
    },
  ]

  const renderValue = (card: KpiCardSpec): string => {
    if (card.format === 'money') return formatMoney(dec(card.value), currency)
    if (card.format === 'multiple') return formatMultiple(dec(card.value))
    return formatPercent(dec(card.value), { decimals: 2 })
  }

  return (
    <section aria-label="Indicadores de Ads no período" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {cards.map((card, index) => {
        const medida = MEDIDAS[card.medida]
        const Icon = card.icon
        const missing = formatDecimal(dec(card.value), 2) == null
        return (
          <motion.article
            key={`${periodKey}-${card.medida}`}
            initial={reduceMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            whileHover={reduceMotion ? undefined : { y: -4 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 260, damping: 26, delay: index * 0.05 }
            }
            className="panel-card group relative overflow-hidden p-4 backdrop-blur-xl backdrop-saturate-150 sm:p-5"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-panel-accent-2 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-12 -right-10 size-28 rounded-full bg-panel-accent-soft opacity-60 blur-2xl transition-opacity duration-300 group-hover:opacity-100"
            />

            <div className="relative flex items-start justify-between gap-3">
              <span className="text-xs font-medium text-muted">
                <Term name={medida?.nome ?? card.medida} description={medida?.descricao} />
              </span>
              <span
                className={cx(
                  'grid size-9 shrink-0 place-items-center rounded-lg shadow-sm',
                  missing ? 'bg-neutral-soft text-muted' : 'panel-chip',
                )}
                aria-hidden="true"
              >
                <Icon size={17} />
              </span>
            </div>

            <p
              className={cx(
                'relative mt-3 tabular text-3xl font-bold tracking-tight',
                missing ? 'text-muted' : 'text-ink',
              )}
            >
              {renderValue(card)}
            </p>
            <p className="relative mt-1 min-h-8 text-xs leading-relaxed text-muted">{card.hint}</p>
          </motion.article>
        )
      })}
    </section>
  )
}
