import { brandKey } from './brands'
import { planningStore, type BrandBudgetRule } from './planningStore'
import { settingsStore } from './settingsStore'

/** Verba definida para a marca: valor fixo em R$ ou parte da meta do mês, que acompanha a meta (docs/contracts/goal_budget.md). */
export type CapMode = 'fixed' | 'goal_pct'
export type Cap = { mode: CapMode; pct: number | null; amount: number | null; reason: string | null }

const read = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

export function capOf(rule: { cap_mode?: unknown; cap_pct?: unknown; cap_amount?: unknown } | undefined, goal: number | null): Cap {
  if (rule?.cap_mode !== 'goal_pct') return { mode: 'fixed', pct: null, amount: read(rule?.cap_amount), reason: null }
  const pct = read(rule.cap_pct)
  if (pct === null) return { mode: 'goal_pct', pct, amount: null, reason: 'Informe o percentual.' }
  // Sem meta não há base: a verba fica vazia, não vira zero nem repete a do mês anterior.
  return goal === null ? { mode: 'goal_pct', pct, amount: null, reason: 'Sem meta de faturamento neste mês.' } : { mode: 'goal_pct', pct, amount: (goal * pct) / 100, reason: null }
}

export function brandCaps(month: string): (brand: string) => Cap {
  const goal = settingsStore.getRevenueGoal(month)
  const rules = new Map<string, BrandBudgetRule>(planningStore.listBrandBudgetRules(month).map((r) => [brandKey(r.brand), r]))
  return (brand) => capOf(rules.get(brandKey(brand)), goal)
}
