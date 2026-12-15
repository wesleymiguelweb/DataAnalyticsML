import { motion, useReducedMotion } from 'framer-motion'
import { Crosshair, MousePointerClick, Percent, Target, TrendingUp, Wallet, type LucideIcon } from 'lucide-react'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { MetricCard, type Tone } from '../../design-system/primitives'
import { decimalSign, formatMoney, formatMultiple, formatPercent, type DecimalString } from '../../lib/format'

type KpiValue = string | number | null | undefined

const dec = (value: KpiValue): DecimalString | null => (value == null ? null : String(value))

type KpiCardSpec = {
  medida: keyof typeof MEDIDAS
  icon: LucideIcon
  value: KpiValue
  format: 'money' | 'percent' | 'multiple'
  hint: string
  tone?: Tone
}

/** Só o que os cartões consomem do cockpit (payload já validado pelo schema no carregamento). */
type CockpitKpis = {
  kpis: Record<string, string | number | null>
  currency_code: string | null
}

/**
 * Os seis indicadores que o cockpit já publica no período — a tela só apresenta o que o
 * servidor agregou (nada de razão recalculada aqui). Sem o componente (ex.: TACOS sem a
 * receita total da conta), o cartão mostra o travessão e o motivo, nunca zero.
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
      hint: 'Atribuição da plataforma ao Ads; não é lucro', tone: 'violet',
    },
    {
      medida: 'roas', icon: Target, value: kpis.roas, format: 'multiple',
      hint: 'Receita de Ads ÷ gasto', tone: 'positive',
    },
    {
      medida: 'acos', icon: Percent, value: kpis.acos_percent, format: 'percent',
      hint: 'Gasto ÷ receita de Ads',
      tone: decimalSign(dec(kpis.acos_percent)) === 1 ? 'warning' : 'neutral',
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
        return (
          <motion.div
            key={`${periodKey}-${card.medida}`}
            initial={reduceMotion ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            whileHover={reduceMotion ? undefined : { y: -4 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 260, damping: 26, delay: index * 0.06 }
            }
          >
            <MetricCard
              label={medida?.nome ?? card.medida}
              about={medida?.descricao}
              icon={<Icon size={16} aria-hidden="true" />}
              value={renderValue(card)}
              hint={card.hint}
              tone={card.tone ?? 'neutral'}
            />
          </motion.div>
        )
      })}
    </section>
  )
}
