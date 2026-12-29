import type { Tone } from '../../design-system/primitives'
import { formatPercent } from '../../lib/format'

type Value = string | null
/** ROAS objetivo × real, calculado no servidor (docs/contracts/roas_goal.md). */
export type RoasGoal = {
  objective: Value; real: Value; gap_pct: Value; status: 'acima' | 'perto' | 'abaixo' | 'sem_objetivo' | 'sem_dado'
  spend: Value; missing_revenue: Value; below: { campaigns: number; missing_revenue: Value }; campaigns: number; spend_covered_pct: Value
}
export type Lever = { id: string; label: string; unit: 'percent' | 'money'; current: string; needed: string; change_pct: string; how: string }
export type ObjectiveCheck = { code: 'sem_custo' | 'sem_objetivo' | 'prejuizo' | 'sem_reserva' | 'cobre'; text: string }

/** "24% abaixo do objetivo": o lado vai em palavra, para não depender do sinal nem da cor. */
export function gapText(gapPct: Value | undefined, decimals = 0): string {
  if (gapPct == null) return '—'
  const value = formatPercent(gapPct.replace('-', ''), { decimals })
  return Number(gapPct) < 0 ? `${value} abaixo do objetivo` : `${value} acima do objetivo`
}

export const GAP: Record<RoasGoal['status'], { label: string; tone: Tone }> = {
  acima: { label: 'No objetivo', tone: 'positive' }, perto: { label: 'Quase no objetivo', tone: 'info' }, abaixo: { label: 'Abaixo do objetivo', tone: 'negative' },
  sem_objetivo: { label: 'Sem objetivo', tone: 'neutral' }, sem_dado: { label: 'Sem gasto', tone: 'neutral' },
}
