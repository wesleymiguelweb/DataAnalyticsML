import path from 'node:path'
import { readJsonState, writeJsonState } from './localFile'

export type WeeklyNote = { id: number; week_start: string; note: string; author: string; created_at: string }
export type GoalVersion = { value: string | null; saved_at: string }

/** Premissas não informadas ficam nulas: a DRE diz o que falta em vez de usar um imposto ou custo inventado. */
export const DEFAULT_COMPANY_PROFILE: Readonly<Record<string, unknown>> = {
  workspace_id: 'ws_principal',
  profile_id: 'loja_oficial',
  tax_regime: 'not_declared',
  tax_regime_label: 'Não informado',
  effective_tax_rate_percent: null,
  monthly_fixed_cost: null,
  min_margin_guardrail_percent: null,
  dre_competence: 'order_approval',
  dre_competence_label: 'Aprovação do pedido',
  packaging_cost: null,
  distribute_ads_cost_to_orders: false,
  separate_advertising_from_profit: false,
  deduct_ads_from_dashboard_profit: true,
  full_outsourced_distribution: false,
  full_collection_cost_per_m3: null,
  full_items_per_m3: null,
  full_collection_cost_per_unit: null,
  full_pay_collection_to_warehouse: false,
  flex_outsourced_distribution: false,
  flex_carrier_cost: null,
  currency_code: 'BRL',
  timezone: 'America/Sao_Paulo',
  updated_at: null,
}

const REGIME_LABELS: Record<string, string> = {
  not_declared: 'Não informado',
  mei: 'MEI',
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
}

const MARGIN_KEY = 'min_contribution_margin_pct'
/** A mesma margem mínima, digitada em Configurações ou em Projeção e meta: o perfil guarda o valor vigente e `goals`, o histórico. */
const PROFILE_MARGIN = 'min_margin_guardrail_percent'

const asNumber = (raw: unknown): number | null => {
  const n = raw === null || raw === undefined || raw === '' ? NaN : Number(String(raw).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Perfil da empresa, análises do usuário, diário semanal e metas: o que antes se perdia ao reiniciar. */
export class SettingsStore<Analysis extends { id: string } = { id: string }> {
  private file: string | null
  companyProfile: Record<string, unknown> = { ...DEFAULT_COMPANY_PROFILE }
  analyses: Analysis[] = []
  weeklyNotes: WeeklyNote[] = []
  /** Histórico append-only por chave (mês da meta ou margem mínima); vale a última versão. */
  private goals: Record<string, GoalVersion[]> = {}

  constructor(file: string | null) {
    this.file = file
    const saved = file ? readJsonState(file) : null
    if (!saved) return
    if (saved.companyProfile && typeof saved.companyProfile === 'object') {
      this.companyProfile = { ...DEFAULT_COMPANY_PROFILE, ...(saved.companyProfile as Record<string, unknown>) }
    }
    if (Array.isArray(saved.analyses)) this.analyses = saved.analyses as Analysis[]
    if (Array.isArray(saved.weeklyNotes)) this.weeklyNotes = saved.weeklyNotes as WeeklyNote[]
    if (saved.goals && typeof saved.goals === 'object') this.goals = saved.goals as Record<string, GoalVersion[]>
    // Arquivos antigos guardavam a margem mínima em dois lugares: vale a gravada por último.
    const last = this.goals[MARGIN_KEY]?.at(-1)
    if (last && (this.companyProfile[PROFILE_MARGIN] == null || last.saved_at > String(this.companyProfile.updated_at ?? ''))) this.companyProfile[PROFILE_MARGIN] = last.value
  }

  save(): void {
    if (!this.file) return
    writeJsonState(this.file, {
      version: 1,
      saved_at: new Date().toISOString(),
      companyProfile: this.companyProfile,
      analyses: this.analyses,
      weeklyNotes: this.weeklyNotes,
      goals: this.goals,
    })
  }

  updateCompanyProfile(patch: Record<string, unknown>): Record<string, unknown> {
    const next: Record<string, unknown> = { ...this.companyProfile, ...patch, updated_at: new Date().toISOString() }
    next.tax_regime_label = REGIME_LABELS[String(next.tax_regime)] ?? String(next.tax_regime)
    if (PROFILE_MARGIN in patch && this.getMinMargin() !== asNumber(patch[PROFILE_MARGIN])) this.remember(MARGIN_KEY, asNumber(patch[PROFILE_MARGIN])?.toFixed(2) ?? null)
    this.companyProfile = next
    this.save()
    return next
  }

  private remember(key: string, value: string | null): void {
    this.goals[key] = [...(this.goals[key] ?? []), { value, saved_at: new Date().toISOString() }]
  }

  private current(key: string): number | null {
    const value = this.goals[key]?.at(-1)?.value
    return value == null ? null : Number(value)
  }

  getRevenueGoal(month: string): number | null {
    return this.current(month)
  }

  getMinMargin(): number | null {
    return asNumber(this.companyProfile[PROFILE_MARGIN])
  }

  /** Campo ausente não muda; vazio apaga o valor vigente (o histórico fica). */
  saveRevenueGoal(body: Record<string, unknown>): number {
    const month = String(body.month ?? '')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Mês inválido: use AAAA-MM.')
    if (!('target' in body) && !(MARGIN_KEY in body)) throw new Error('Informe a meta de faturamento ou a margem mínima.')
    const parse = (raw: unknown, label: string, max: number): string | null => {
      if (raw === null || raw === undefined || raw === '') return null
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0 || n > max) throw new Error(`${label}: valor inválido.`)
      return n.toFixed(2)
    }
    const pending: Array<[string, string | null]> = []
    if ('target' in body) {
      const target = parse(body.target, 'Meta de faturamento', 1_000_000_000)
      if (target !== null && Number(target) <= 0) throw new Error('Meta de faturamento deve ser maior que zero.')
      pending.push([month, target])
    }
    if (MARGIN_KEY in body) pending.push([MARGIN_KEY, parse(body[MARGIN_KEY], 'Margem mínima', 100)])
    for (const [key, value] of pending) {
      this.remember(key, value)
      if (key === MARGIN_KEY) this.companyProfile = { ...this.companyProfile, [PROFILE_MARGIN]: value }
    }
    this.save()
    return pending.length
  }
}

export const settingsFile = process.env.SETTINGS_STATE_FILE ?? path.resolve(process.cwd(), 'data/settings-state.json')

/** Uma só instância: a meta e a margem lidas pelos cálculos são as mesmas que as telas gravam. */
export const settingsStore = new SettingsStore(settingsFile)
