export type GoalBudgetBrand = {
  brand: string; spent: string; pace: string; change: string | null; suggested: string | null; suggested_goal_pct: string | null
  allocated: string | null; mode: 'fixed' | 'goal_pct' | null; pct: string | null; allocated_reason: string | null; difference: string | null; alert: 'acima' | 'abaixo' | null
}
export type GoalBudgetCampaign = {
  campaign: string; plan_title: string; now_day: string; suggested_day: string | null; proven_day: string | null; proven_from: string | null; proven_to: string | null
  limit_day: string | null; roas: string | null; required_roas: string | null; note: string
}
export type GoalBudget = {
  status: 'ok' | 'sem_meta' | 'unavailable'; month: string; goal: string | null; reason?: string; headline?: string
  base?: { kind: 'previsao' | 'cenario'; amount: string; actual: string; days_left: number; note: string }
  gap?: string | null; covered?: string | null; uncovered: string | null; account_roas?: string | null; data_as_of?: string; sales_as_of?: string
  totals?: { pace: string; suggested: string | null; wanted: string | null; increase: string; cut: string; suggested_goal_pct: string | null; allocated: string | null; allocated_brands: number; brands: number }
  brands?: GoalBudgetBrand[]; campaigns?: GoalBudgetCampaign[]
}
export const goalBudgetKey = (month: string) => ['goal-budget', month]
export const goalBudgetUrl = (month: string) => `/api/v1/management/goal-budget?month=${month}`
