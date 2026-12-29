import type { Tone } from '../../design-system/primitives'

type Value = string | null
export type Role = 'escalar' | 'manter' | 'testar' | 'arrumar' | 'reduzir' | 'tirar' | 'repor'
export type AllocationItem = {
  listing_id: string; title: string | null; campaign: string | null; role: Role; role_label: string; reason: string; queued: boolean; now: Value; amount: Value
  clicks: number; orders: number; roas: Value; roas_direct: Value; break_even_percent: Value; estimated: boolean; organic: number; weeks: number; sales: Value; ads_share_pct: Value; stock: number | null
}
export type AllocationOk = {
  status: 'ok'; brand: string; data_as_of: string; calculated_at: string; window: { from: string; to: string } | null; pace: { from: string; to: string; days: number } | null
  brands: Array<{ brand: string; budget: Value; pace_month: Value; limit_month: Value; roas: Value; ads_share_pct: Value; strong_share_pct: Value; scale: number; test: number; fix: number; cut: number }>
  budget: { amount: Value; saved: Value; source: 'simulada' | 'regra' | 'ritmo'; now: Value; planned: Value; reserve: Value; leftover: Value; test: Value }
  headline: string; findings: string[]; gaps: Array<{ id: string; text: string; view: string | null }>
  roles: Array<{ id: Role; label: string; help: string; listings: number; now: Value; amount: Value }>
  campaigns: Array<{ campaign: string; shared: boolean; limit_day: Value; now_day: Value; want_day: Value; strong_share_pct: Value; listings: number; remove: number; fix: number; scale: number }>
  dedicated: { listings: number; campaigns: number; day: Value } | null
  strong: { now_pct: Value; next_pct: Value }
  evidence: {
    tests: Array<{ from: string; to: string }>
    signals: Array<{ id: string; label: string; verdict: 'melhor' | 'pior' | 'nao_sustenta' | 'sem_base'; spend_pct: Value; results: Array<{ index: Value; low: Value; high: Value; listings: number }> }>
  }
  unbranded: { listings: number; now: Value }
  items: AllocationItem[]; total: number; filtered_total: number; page: number; page_size: number; has_more: boolean; sort: string; tie_breaker: string
}
export type Allocation = AllocationOk | { status: 'unavailable'; reason: string }

export const ROLE_TONE: Record<Role, Tone> = { escalar: 'positive', testar: 'info', manter: 'neutral', arrumar: 'warning', reduzir: 'warning', tirar: 'negative', repor: 'negative' }
export const VERDICTS: Record<AllocationOk['evidence']['signals'][number]['verdict'], { label: string; tone: Tone }> = {
  melhor: { label: 'Antecipou retorno maior', tone: 'positive' }, pior: { label: 'Antecipou retorno menor', tone: 'negative' }, nao_sustenta: { label: 'Não se confirmou', tone: 'neutral' }, sem_base: { label: 'Faltam períodos', tone: 'neutral' },
}
