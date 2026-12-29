import { formatMoney, formatMultiple } from '../../lib/format'
import type { Lever, ObjectiveCheck, RoasGoal } from './roasGoalModel'

type Value = string | null
export type Goal = 'receita' | 'margem'
export type Kind = 'orcamento' | 'roas' | 'pausar' | 'reativar'
export type Cycle = {
  days: number; spend: Value; spend_day: Value; attributed_revenue: Value; orders: number | null; clicks: number; roas: Value; roas_direct: Value; acos_percent: Value; cpc: Value
  target: Value; budget_use_pct: Value; lost_budget_pct: Value; lost_rank_pct: Value; won_pct: Value
}
/** Caminho do ROAS objetivo pela margem. `steps`: quantos passos de 20% separam a meta atual do mínimo. */
export type TargetPath = { equilibrium: Value; lowest: Value; start: { from: string; to: string } | null; realized: Value; steps: number | null }
export type PlanCampaign = {
  campaign: string; status: string | null; goal: Goal; group: 'ajustar' | 'observar' | 'manter' | 'aguardar'; code: string; title: string; reason: string
  change: { kind: 'orcamento' | 'roas'; label: string; from: string; to: string; change_pct: string; expected_roas: Value } | null
  required_margin_pct: Value; checks: string[]; mismatch: string | null; budget: Value; target: Value; floor_roas: Value; margin_estimated: boolean
  current: Cycle; previous: Cycle
  why: { change_pct: string; main: string; noisy: boolean; parts: Array<{ id: string; label: string; change_pct: string }> } | null
  wave: number | null
  goal_gap?: { current: RoasGoal; previous: RoasGoal }; levers?: Lever[] | null; objective_check?: ObjectiveCheck; how?: string[]; target_path?: TargetPath
  symptom: { id: string; label: string; text: string } | null
  fix_first: Array<{ listing_id: string; title: string | null; spend: Value; fails: string[] }>
}
export type AccountWhyData = { status: 'unavailable'; reason: string } | {
  status: 'ok'; previous: string; current: string; change_pct: string; noisy: boolean; text: string
  steps: Array<{ id: string; label: string; kind: string; value: string; start: string; end: string }>
  campaigns: Array<{ campaign: string; points: string; reason: string; roas_previous: Value; roas_current: Value; share_previous_pct: string; share_current_pct: string }>
}
export type AdsEvent = { id: string; kind: 'ajuste' | 'data' | 'campanha' | 'preco' | 'titulo' | 'anuncios'; from: string; to: Value; precision: 'dia' | 'ciclo' | 'mes'; label: string; text: string; campaign: Value; items: string[]; more: number }
export type AdjustmentRow = {
  id: string; campaign: string; kind: Kind; kind_label: string; from: Value; to: Value; effective_date: string; note: string | null; journal?: true
  measure: { verdict: string; message: string; ready_on: string; marginal_roas: Value } | null
}
export type AdjustmentPlan = { adjustments: AdjustmentRow[] } & (
  | { status: 'unavailable'; reason: string }
  | {
    status: 'ok'; cycles: { current: { from: string; to: string }; previous: { from: string; to: string } }; data_as_of: string; calculated_at: string; source: string; next_review: string
    headline: string; findings: string[]; season: { change_pct: string } | null; dates: { text: string | null }; has_margin: boolean
    roas_goal?: { current: RoasGoal; previous: RoasGoal }
    account_why?: AccountWhyData; events?: AdsEvent[]
    totals: { budget_day: string; spend_day: string; use_pct: Value; now: number; next: number; watching: number }
    campaigns: PlanCampaign[]; loose_limits: Array<{ campaign: string; budget: string; spend_day: string; suggested: string }>
  })

export const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'roas', label: 'ROAS objetivo' }, { value: 'orcamento', label: 'Orçamento diário' }, { value: 'pausar', label: 'Pausei a campanha' }, { value: 'reativar', label: 'Reativei a campanha' },
]
export const showSetting = (kind: Kind, value: Value) => (kind === 'orcamento' ? formatMoney(value) : formatMultiple(value))
/** Data local de hoje em AAAA-MM-DD, sem passar por UTC. */
export const today = () => new Date().toLocaleDateString('sv-SE')
