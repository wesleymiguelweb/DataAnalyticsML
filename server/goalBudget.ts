import { windowOf, dedupe, RULES as PLAN } from './adsTuning'
import type { Cap } from './brandCap'
import { NO_BRAND, brandResolver } from './brands'
import { commercialDates } from './commercialDates'
import { shiftDay } from './costs'
import type { StoreSnapshot } from './mlAnalytics'
import type { CampaignSummaryRow } from './mlParsers'
import { NEAR_GOAL_PCT } from './roasGoal'

/**
 * Da meta de faturamento à verba de Ads (docs/contracts/goal_budget.md). Meta, projeção, margem e limites de ACOS recalculam a
 * verba sugerida; quem pode crescer ou encolher é o Plano de ajustes que decide. Nada é enviado ao Mercado Livre.
 */
export const RULES = {
  /** Ciclos de 14 dias em que se procura o maior gasto que a campanha já sustentou. */
  cycles: 6,
  pace_days: 28,
  /** Diferença entre verba definida e sugerida que merece aviso. */
  alert_pct: 5,
} as const

/** O plano manda crescer; depois, quem está na meta e só não cresce porque nada exigia. */
const GROW: Record<string, number> = { ampliar: 0, acima_da_meta: 0, destravar: 0, abaixo_receita: 0, na_meta: 1, no_minimo: 1 }
const CUT = new Set(['prejuizo', 'sem_margem', 'acima_do_acos', 'abaixo_sem_folga', 'abaixo_margem'])

const m2 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? null : n.toFixed(2))
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const x = (n: number) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`
const div = (a: number, b: number) => (b > 0 ? a / b : null)
const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
const sum = <T>(list: readonly T[], f: (v: T) => number) => list.reduce((t, v) => t + f(v), 0)

export type Base = { kind: 'previsao' | 'cenario'; amount: number; actual: number; days_left: number; note: string }
type Projection = { month: string; as_of: string; actual_to_date: string | null; days_remaining: number; projection: { central: string } | null; run_rate: { central: string } | null; reason: string | null }

/** Quanto o mês fatura sem mudar nada. Só é previsão quando o método passou no teste com meses anteriores. */
export function monthBase(data: Pick<StoreSnapshot, 'salesLines'>, projection: Projection, month: string): Base | { reason: string } {
  if (month < projection.month) return { reason: 'Mês encerrado: não há verba a sugerir.' }
  if (month === projection.month) {
    const central = projection.projection?.central ?? projection.run_rate?.central ?? null
    if (central === null) return { reason: projection.reason ?? 'Há dias sem venda registrada no mês: sem ritmo confiável não dá para saber quanto falta para a meta.' }
    return projection.projection
      ? { kind: 'previsao', amount: Number(central), actual: Number(projection.actual_to_date ?? 0), days_left: projection.days_remaining, note: 'Projeção por dia da semana, validada com meses anteriores.' }
      : { kind: 'cenario', amount: Number(central), actual: Number(projection.actual_to_date ?? 0), days_left: projection.days_remaining, note: 'Ritmo do mês até agora. O método de previsão não passou no teste com meses anteriores.' }
  }
  const daily = new Map<string, number>()
  for (const l of data.salesLines) if (l.order_date) daily.set(l.order_date, (daily.get(l.order_date) ?? 0) + (l.line_amount ?? 0))
  // Dia sem registro é lacuna, não zero: a média só vale com o intervalo inteiro.
  const average = (from: string, n: number): number | null => {
    let total = 0
    for (let i = 0; i < n; i++) {
      const v = daily.get(shiftDay(from, i))
      if (v === undefined) return null
      total += v
    }
    return total / n
  }
  const start = shiftDay(projection.as_of, 1 - RULES.pace_days)
  const pace = average(start, RULES.pace_days)
  if (pace === null) return { reason: `Há dias sem venda registrada nos últimos ${RULES.pace_days} dias: sem ritmo confiável não dá para projetar o mês.` }
  const days = monthDays(month)
  const lastYear = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`
  const then = average(shiftDay(start, -364), RULES.pace_days)
  const after = average(`${lastYear}-01`, monthDays(lastYear))
  const season = then !== null && then > 0 && after !== null ? after / then : null
  return {
    kind: 'cenario', amount: pace * days * (season ?? 1), actual: 0, days_left: days,
    note: season === null
      ? `Média por dia dos últimos ${RULES.pace_days} dias, sem ajuste de época: falta venda do ano passado para comparar.`
      : `Média por dia dos últimos ${RULES.pace_days} dias, com a variação que houve no ano passado entre as mesmas épocas (${season >= 1 ? '+' : '−'}${Math.abs((season - 1) * 100).toFixed(0)}%). É um ano só de referência.`,
  }
}

type PlanCampaign = {
  campaign: string; group: string; code: string; title: string; budget: string | null; target: string | null; safe_roas: string | null; safe_impossible: boolean
  current: { spend: string; spend_day: string | null; attributed_revenue: string }; previous: { spend: string; attributed_revenue: string }
}
export type Plan = { status: string; reason?: string; data_as_of?: string; new_sales_pct?: string | null; campaigns?: PlanCampaign[] }
type BrandRow = { brand: string; spend: string | null }
export type GoalBudgetInput = {
  data: StoreSnapshot; rows: readonly CampaignSummaryRow[]; plan: Plan; projection: Projection; month: string; goal: number | null
  budget: { rows: BrandRow[]; ads_coverage: { days: number } }; capOf: (brand: string) => Cap
}

export function buildGoalBudget(input: GoalBudgetInput): Record<string, unknown> {
  const { data, plan, month, goal } = input
  const none = (reason: string) => ({ status: 'unavailable', month, goal: m2(goal), reason, calculated_at: new Date().toISOString() })
  if (plan.status !== 'ok' || !plan.campaigns || !plan.data_as_of) return none(plan.reason ?? 'Importe o relatório de Campanhas para calcular a verba.')
  const base = monthBase(data, input.projection, month)
  if ('reason' in base) return none(base.reason)
  const end = plan.data_as_of
  const newSales = Number(plan.new_sales_pct ?? 100) / 100
  const rows = dedupe(input.rows)

  const campaigns = plan.campaigns.map((c) => {
    const own = rows.filter((r) => r.campaign === c.campaign)
    const now = c.code === 'inativa' ? 0 : Number(c.current.spend_day ?? 0)
    const roas = div(Number(c.current.attributed_revenue) + Number(c.previous.attributed_revenue), Number(c.current.spend) + Number(c.previous.spend))
    const target = c.target === null ? null : Number(c.target)
    const safe = c.safe_roas === null ? null : Number(c.safe_roas)
    // Com custo, quem decide é a margem: o ROAS objetivo é só a configuração do lance. Sem custo, ele é a única régua que existe.
    const need = c.safe_impossible ? null : safe ?? (target === null ? null : target * (1 - NEAR_GOAL_PCT / 100))
    let best: { day: number; roas: number; from: string; to: string } | null = null
    if (need !== null) for (let k = 0; k < RULES.cycles; k++) {
      const to = shiftDay(end, -k * PLAN.cycle_days)
      const from = shiftDay(to, 1 - PLAN.cycle_days)
      const w = windowOf(own, from, to)
      if (w.days < PLAN.min_covered_days || w.roas === null || w.roas < need || (w.orders ?? 0) < PLAN.min_orders) continue
      if (!best || w.spend / w.days > best.day) best = { day: w.spend / w.days, roas: w.roas, from, to }
    }
    const grows = c.code in GROW && roas !== null && need !== null && roas >= need && best !== null
    return { c, now, roas, need, best, room: grows ? Math.max(0, best!.day - now) : 0, day: CUT.has(c.code) ? now * (1 - PLAN.contain_step / 100) : now, limit: c.budget === null ? null : Number(c.budget) }
  })

  const left = base.days_left
  const lost = sum(campaigns, (c) => (c.now - c.day) * (c.roas ?? 0) * newSales * left)
  const gap = goal === null ? null : Math.max(0, goal - base.amount)
  const toCover = goal === null ? 0 : Math.max(0, goal - base.amount + lost)
  let missing = toCover
  // Primeiro quem o plano já manda crescer; depois, quem tem mais folga sobre o ROAS exigido.
  for (const c of [...campaigns].sort((a, b) => (GROW[a.c.code] ?? 9) - (GROW[b.c.code] ?? 9) || (b.roas ?? 0) / (b.need || 1) - (a.roas ?? 0) / (a.need || 1) || a.c.campaign.localeCompare(b.c.campaign))) {
    if (c.room <= 0 || missing <= 0 || left <= 0) continue
    // Rende o menor entre o ROAS de agora e o que teve quando gastou mais.
    const perReal = Math.min(c.roas!, c.best!.roas) * newSales
    const add = Math.min(c.room, missing / (perReal * left))
    c.day += add
    missing = Math.max(0, missing - add * perReal * left)
  }

  // Campanha com mais de uma marca: a parte de cada uma é a do gasto medido por anúncio, não um rateio inventado.
  const resolver = brandResolver(data)
  const split = new Map<string, { to: string; brands: Map<string, number> }>()
  for (const r of data.adsRows) {
    if (r.spend <= 0) continue
    const known = split.get(r.campaign)
    const e = !known || r.period_end > known.to ? { to: r.period_end, brands: new Map<string, number>() } : known
    if (r.period_end < e.to) continue
    const b = resolver.listing(r.ad_id).brand ?? NO_BRAND
    e.brands.set(b, (e.brands.get(b) ?? 0) + r.spend)
    split.set(r.campaign, e)
  }
  const sharesOf = (campaign: string): Array<[string, number]> => {
    const own = split.get(campaign)?.brands
    if (!own) return [[resolver.campaign(campaign) ?? NO_BRAND, 1]]
    const total = sum([...own.values()], (v) => v)
    return [...own].map(([b, v]) => [b, v / total])
  }
  const spent = new Map(input.budget.rows.map((r) => [r.brand, Number(r.spend ?? 0)]))
  const uncovered = Math.max(0, monthDays(month) - input.budget.ads_coverage.days)
  const byBrand = new Map<string, { pace: number; change: number }>()
  for (const [b, v] of spent) byBrand.set(b, { pace: v, change: 0 })
  for (const c of campaigns) for (const [b, share] of sharesOf(c.c.campaign)) {
    const e = byBrand.get(b) ?? { pace: 0, change: 0 }
    e.pace += c.now * share * uncovered
    e.change += (c.day - c.now) * share * left
    byBrand.set(b, e)
  }
  const brands = [...byBrand].map(([brand, v]) => {
    const cap = brand === NO_BRAND ? null : input.capOf(brand)
    const suggested = goal === null ? null : v.pace + v.change
    const diff = suggested === null || cap?.amount == null ? null : cap.amount - suggested
    const far = diff !== null && Math.abs(diff) >= Math.max(1, (suggested! * RULES.alert_pct) / 100)
    return {
      brand, pace: v.pace, suggested, cap: cap?.amount ?? null,
      out: {
        brand, spent: m2(spent.get(brand) ?? 0), pace: m2(v.pace), change: goal === null ? null : m2(v.change), suggested: m2(suggested), suggested_goal_pct: suggested !== null && goal ? m2((suggested / goal) * 100) : null,
        allocated: m2(cap?.amount ?? null), mode: cap?.mode ?? null, pct: m2(cap?.pct ?? null), allocated_reason: cap?.reason ?? null,
        difference: m2(diff), alert: !far ? null : diff! > 0 ? 'acima' as const : 'abaixo' as const,
      },
    }
  }).filter((b) => b.pace > 0 || b.cap !== null || b.out.mode === 'goal_pct').sort((a, b) => Number(a.brand === NO_BRAND) - Number(b.brand === NO_BRAND) || b.pace - a.pace || a.brand.localeCompare(b.brand))

  const paceTotal = sum(brands, (b) => b.pace)
  const suggestedTotal = goal === null ? null : sum(brands, (b) => b.suggested!)
  const defined = brands.filter((b) => b.cap !== null)
  const extra = sum(campaigns, (c) => Math.max(0, c.day - c.now) * left)
  const account = div(sum(campaigns, (c) => Number(c.c.current.attributed_revenue) + Number(c.c.previous.attributed_revenue)), sum(campaigns, (c) => Number(c.c.current.spend) + Number(c.c.previous.spend)))
  // Conta de referência: quanto a meta custaria se o ROAS da conta não caísse. Ninguém provou que esse gasto cabe.
  const wanted = suggestedTotal === null || account === null || left <= 0 ? null : suggestedTotal + missing / (account * newSales)
  const cut = sum(campaigns, (c) => Math.max(0, c.now - c.day) * left)
  const word = base.kind === 'previsao' ? 'A previsão' : 'No ritmo atual, o mês'
  const headline = goal === null
    ? 'Digite a meta de faturamento do mês para o app sugerir a verba.'
    : left <= 0 ? 'O mês já terminou nos dados importados: não há dias para mudar a verba.'
      : gap === 0 ? `${word} já chega à meta. ${cut > 0 ? `A sugestão é gastar ${brl(cut)} a menos no que não paga a margem.` : 'Não é preciso aumentar a verba.'}`
        : missing > 1 ? `Verba não resolve tudo: ${brl(missing)} da meta ficam sem cobertura.`
          : `${brl(extra)} a mais em Ads podem cobrir o que falta para a meta, se o ROAS se mantiver.`
  const note = (c: (typeof campaigns)[number]): string => {
    if (c.c.code === 'inativa') return 'Campanha parada.'
    if (CUT.has(c.c.code)) return `Não paga o que a margem ou o seu ACOS máximo exige: corte de ${PLAN.contain_step}% até corrigir.`
    if (!(c.c.code in GROW)) return `Fica no ritmo. Plano de ajustes: ${c.c.title}.`
    if (c.need === null) return c.c.safe_impossible ? 'Fica no ritmo: a margem não cobre nem a reserva.' : 'Fica no ritmo: sem ROAS objetivo nem custo não há como saber se vale crescer.'
    if (c.roas === null || c.roas < c.need) return `Fica no ritmo: o ROAS dos dois ciclos está abaixo dos ${x(c.need)} exigidos.`
    if (!c.best) return `Fica no ritmo: nenhum ciclo de 14 dias teve ${PLAN.min_orders} pedidos com o ROAS exigido para servir de prova.`
    if (c.room <= 0) return 'Fica no ritmo: já gasta o máximo que sustentou com o ROAS exigido.'
    const dates = commercialDates(c.best.from, c.best.to).map((d) => d.label)
    const proof = `Já sustentou ${brl(c.best.day)} por dia com ROAS de ${x(c.best.roas)}${dates.length ? `, mas num ciclo com ${dates.join(' e ')}` : ''}.`
    if (c.day <= c.now) return `${proof} Pode receber se a meta pedir.`
    const full = c.limit !== null && c.now >= (c.limit * PLAN.budget_full) / 100
    return `${proof} ${c.limit !== null && c.day > c.limit ? `Exige subir o limite diário acima de ${brl(c.limit)}.` : full ? 'Quem segura o gasto é o limite diário.' : 'O limite diário não a segura: quem libera o gasto é o ROAS objetivo.'}`
  }
  return {
    status: goal === null ? 'sem_meta' : 'ok', month, currency_code: 'BRL', data_as_of: end, sales_as_of: input.projection.as_of, calculated_at: new Date().toISOString(), rules: { ...RULES, cycle_days: PLAN.cycle_days, contain_step: PLAN.contain_step, near_goal_pct: NEAR_GOAL_PCT },
    goal: m2(goal), base: { kind: base.kind, amount: m2(base.amount), actual: m2(base.actual), days_left: left, note: base.note },
    gap: m2(gap), covered: goal === null ? null : m2(toCover - missing), uncovered: goal === null ? null : m2(missing), account_roas: m2(account), new_sales_pct: m2(newSales * 100),
    headline,
    totals: {
      pace: m2(paceTotal), suggested: m2(suggestedTotal), wanted: m2(wanted), increase: m2(extra), cut: m2(cut), suggested_goal_pct: suggestedTotal !== null && goal ? m2((suggestedTotal / goal) * 100) : null,
      allocated: defined.length ? m2(sum(defined, (b) => b.cap!)) : null, allocated_brands: defined.length, brands: brands.filter((b) => b.brand !== NO_BRAND).length,
    },
    brands: brands.map((b) => b.out),
    campaigns: campaigns.filter((c) => c.now > 0 || c.day > 0).sort((a, b) => Math.abs(b.day - b.now) - Math.abs(a.day - a.now) || b.now - a.now || a.c.campaign.localeCompare(b.c.campaign)).map((c) => ({
      campaign: c.c.campaign, plan_title: c.c.title, now_day: m2(c.now), suggested_day: goal === null ? null : m2(c.day), proven_day: m2(c.best?.day), proven_from: c.best?.from ?? null, proven_to: c.best?.to ?? null,
      limit_day: m2(c.limit), roas: m2(c.roas), required_roas: m2(c.need), note: note(c),
    })),
  }
}
