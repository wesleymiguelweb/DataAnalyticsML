import crypto from 'node:crypto'
import path from 'node:path'
import { adsEvents, sumByCampaign } from './adsFunnel'
import { accountAds } from './adsPeriods'
import { commercialDates } from './commercialDates'
import { adsMargins, fixedCosts, recognized, reserveOf, shiftDay, summarize, type CostData } from './costs'
import { readJsonState, writeJsonState } from './localFile'
import type { StoreSnapshot } from './mlAnalytics'
import type { CampaignSummaryRow } from './mlParsers'
import { START_TARGET, goalVersusMargin, lowestTarget, roasGoal, roasLevers, startTarget } from './roasGoal'
import { NOISE, roasBridge, whyRoasMoved, type RoasBridge } from './roasWhy'
import { buildAdsReadiness } from './strategy'
export { whyRoasMoved }

/**
 * Plano de ajustes de campanha (docs/contracts/ads_adjustments.md): compara dois ciclos de 14 dias, recomenda no máximo UMA
 * mudança por campanha e mede cada mudança registrada contra o resto da conta. Nada é enviado ao Mercado Livre.
 */
export const RULES = {
  cycle_days: 14,
  /** Dias com dado para o ciclo valer. */
  min_covered_days: 12,
  /** Pedidos por ciclo: abaixo disso o ROAS oscila mais do que qualquer ajuste. */
  min_orders: 10,
  within_target: 0.9,
  above_target: 1.2,
  budget_loss: 15,
  rank_loss: 50,
  budget_full: 90,
  budget_slack: 50,
  budget_step: 25,
  contain_step: 20,
  /** A meta de ROAS só muda entre estes dois passos, conforme a distância até o realizado. */
  target_step_min: 10,
  target_step_max: 20,
  /** Teste barato em campanha parada pela própria meta. */
  unlock_step: 15,
  /** Fatia do gasto da conta que pode mudar no mesmo ciclo; o resto é o grupo de comparação. */
  max_changed_spend: 50,
  /** Pedidos por ciclo que o orçamento mínimo ainda precisa comprar: abaixo disso a campanha para de gerar dado. */
  floor_orders: 10,
  /** Diferença mínima contra o próprio histórico para apontar um sintoma. */
  symptom_gap: 20,
  history_min_days: 28,
  /** Por quanto tempo uma redução reprovada impede repetir o mesmo nível. */
  failed_days: 90,
} as const

export type Goal = 'receita' | 'margem'
export type Kind = 'orcamento' | 'roas' | 'pausar' | 'reativar'
export type Adjustment = {
  id: string; campaign: string; kind: Kind; from: number | null; to: number | null
  effective_date: string; note: string | null; rule: string | null; created_at: string
  /** Lançado no diário de Verba por marca: entra na observação, mas é editado lá. */
  journal?: true
}
/** Ações aplicadas do diário de Verba por marca, para uma mudança registrada lá também bloquear e ser medida aqui. */
export function fromJournal(actions: ReadonlyArray<{ action_id: string; campaign: string | null; kind: string; amount: string | null; note: string | null; effective_date: string | null; status: string; created_at: string }>): Adjustment[] {
  return actions.flatMap((a) => {
    const to = a.amount === null ? null : Number(a.amount)
    if (a.status !== 'aplicada' || !a.campaign || !a.effective_date || !(a.kind in KIND_LABEL)) return []
    return [{ id: a.action_id, campaign: a.campaign, kind: a.kind as Kind, from: null, to: to !== null && Number.isFinite(to) && to > 0 ? to : null, effective_date: a.effective_date, note: a.note, rule: null, created_at: a.created_at, journal: true as const }]
  })
}

type Ledger = { adjustments: Array<Adjustment & { canceled_at?: string }>; goals: Array<{ campaign: string; goal: Goal; created_at: string }> }

const FILE = process.env.ADS_ADJUSTMENTS_FILE ?? path.resolve(process.cwd(), 'data/ads-adjustments.json')
let ledger: Ledger | null = null
const book = (): Ledger => {
  if (ledger) return ledger
  const raw = readJsonState(FILE)
  return (ledger = { adjustments: Array.isArray(raw?.adjustments) ? (raw.adjustments as Ledger['adjustments']) : [], goals: Array.isArray(raw?.goals) ? (raw.goals as Ledger['goals']) : [] })
}
const persist = () => writeJsonState(FILE, { version: 1, ...book() })

export const KIND_LABEL: Record<Kind, string> = { orcamento: 'Orçamento diário', roas: 'ROAS objetivo', pausar: 'Campanha pausada', reativar: 'Campanha reativada' }

export function listAdjustments(): Adjustment[] {
  return book().adjustments.filter((a) => !a.canceled_at).sort((a, b) => b.effective_date.localeCompare(a.effective_date) || b.created_at.localeCompare(a.created_at))
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v)
const readNumber = (raw: unknown, label: string): number | null => {
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(String(raw).replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} precisa ser um número maior que zero.`)
  return n
}

export function saveAdjustment(body: Record<string, unknown>): { saved: Adjustment } {
  const campaign = typeof body.campaign === 'string' ? body.campaign.trim() : ''
  const kind = body.kind as Kind
  if (!campaign) throw new Error('Informe a campanha.')
  if (!(kind in KIND_LABEL)) throw new Error('Tipo de ajuste inválido.')
  if (!isDay(body.effective_date)) throw new Error('Informe a data em que você aplicou o ajuste.')
  const valued = kind === 'orcamento' || kind === 'roas'
  const from = valued ? readNumber(body.from, 'O valor anterior') : null
  const to = valued ? readNumber(body.to, 'O novo valor') : null
  if (valued && to === null) throw new Error('Informe o novo valor.')
  if (valued && from === to) throw new Error('O novo valor é igual ao anterior.')
  const day = body.effective_date
  const clash = listAdjustments().find((a) => a.campaign === campaign && a.effective_date > shiftDay(day, -RULES.cycle_days) && a.effective_date < shiftDay(day, RULES.cycle_days))
  if (clash && body.force !== true) {
    throw new Error(`${campaign} já tem um ajuste em ${brDay(clash.effective_date)}. Dois ajustes em menos de ${RULES.cycle_days} dias não podem ser medidos separados.`)
  }
  const saved: Adjustment = {
    id: `aj-${crypto.randomUUID()}`, campaign, kind, from, to, effective_date: day,
    note: typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null,
    rule: typeof body.rule === 'string' ? body.rule.slice(0, 60) : null, created_at: new Date().toISOString(),
  }
  book().adjustments.push(saved)
  persist()
  return { saved }
}

/** Registro lançado por engano sai das contas, mas continua no arquivo. */
export function cancelAdjustment(id: string): boolean {
  const found = book().adjustments.find((a) => a.id === id && !a.canceled_at)
  if (!found) return false
  found.canceled_at = new Date().toISOString()
  persist()
  return true
}

export function saveGoal(body: Record<string, unknown>): { saved: 1 } {
  const campaign = typeof body.campaign === 'string' ? body.campaign.trim() : ''
  if (!campaign || (body.goal !== 'receita' && body.goal !== 'margem')) throw new Error('Informe a campanha e o objetivo (receita ou margem).')
  book().goals.push({ campaign, goal: body.goal, created_at: new Date().toISOString() })
  persist()
  return { saved: 1 }
}
const goalOf = (campaign: string): Goal => book().goals.filter((g) => g.campaign === campaign).at(-1)?.goal ?? 'receita'

// --- Leitura ---

const m2 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? null : n.toFixed(2))
const pt = (n: number, places = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const x = (n: number) => `${pt(n, 2)}x`
const brDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const fold = (s: string | null) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const span = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1
const div = (a: number, b: number) => (b > 0 ? a / b : null)

/** Um dia de campanha conta uma vez: se dois arquivos cobrem o mesmo dia, vale a linha mais curta (mais detalhada). */
export function dedupe(rows: readonly CampaignSummaryRow[]): CampaignSummaryRow[] {
  const taken = new Set<string>()
  const out: CampaignSummaryRow[] = []
  for (const r of [...rows].sort((a, b) => span(a.week_from, a.week_to) - span(b.week_from, b.week_to) || a.week_from.localeCompare(b.week_from))) {
    const days = Array.from({ length: span(r.week_from, r.week_to) }, (_, i) => `${r.campaign}|${shiftDay(r.week_from, i)}`)
    if (days.some((d) => taken.has(d))) continue
    for (const d of days) taken.add(d)
    out.push(r)
  }
  return out.sort((a, b) => a.week_from.localeCompare(b.week_from))
}

export type Window = {
  days: number; spend: number; revenue: number; direct: number | null; clicks: number; impressions: number; orders: number | null; peak: number
  roas: number | null; lostBudget: number | null; lostRank: number | null; won: number | null
}
export function windowOf(rows: readonly CampaignSummaryRow[], from: string, to: string): Window {
  const own = rows.filter((r) => r.week_from >= from && r.week_to <= to)
  const sum = (f: (r: CampaignSummaryRow) => number | null) => own.reduce<number | null>((t, r) => (t === null || f(r) === null ? null : t + f(r)!), 0)
  // Parcela de impressões não tem média simples: impressões ÷ parcela obtida devolve as disputadas, e a perda é ponderada por elas.
  let eligible = 0
  let budget = 0
  let rank = 0
  let seen = 0
  for (const r of own) {
    if (!r.share_won || r.share_won <= 0 || r.share_lost_budget === null || r.share_lost_rank === null) continue
    const e = r.impressions / (r.share_won / 100)
    eligible += e
    seen += r.impressions
    budget += (e * r.share_lost_budget) / 100
    rank += (e * r.share_lost_rank) / 100
  }
  const spend = sum((r) => r.spend)!
  const revenue = sum((r) => r.revenue)!
  return {
    days: own.reduce((t, r) => t + span(r.week_from, r.week_to), 0), spend, revenue, clicks: sum((r) => r.clicks)!, impressions: sum((r) => r.impressions)!,
    direct: own.length ? sum((r) => r.direct_revenue) : null, orders: own.length ? sum((r) => r.orders) : null,
    peak: own.reduce((t, r) => Math.max(t, r.spend / span(r.week_from, r.week_to)), 0),
    roas: div(revenue, spend),
    lostBudget: eligible > 0 ? (budget / eligible) * 100 : null, lostRank: eligible > 0 ? (rank / eligible) * 100 : null, won: eligible > 0 ? (seen / eligible) * 100 : null,
  }
}

/** Valor em vigor num dia, reconstruído pelos ajustes registrados: o relatório só traz o valor do dia em que foi exportado. */
function settingAt(kind: 'orcamento' | 'roas', day: string, current: number | null, own: readonly Adjustment[]): number | null {
  const later = own.filter((a) => a.kind === kind && a.effective_date > day).sort((a, b) => a.effective_date.localeCompare(b.effective_date))[0]
  return later ? later.from ?? current : current
}

type Measure = {
  verdict: 'aguardando' | 'sem_dados' | 'inconclusivo' | 'valeu' | 'nao_valeu' | 'sem_margem'
  message: string; ready_on: string
  before: Window | null; after: Window | null
  revenueDelta: number | null; spendDelta: number | null; marginalRoas: number | null; requiredMargin: number | null; control: number
}
type Ctx = { rows: Map<string, CampaignSummaryRow[]>; end: string; breakEven: (campaign: string) => number | null; kept: number; all: Adjustment[] }

/** Antes e depois do mesmo tamanho; o que o resto da conta fez no mesmo intervalo é descontado. */
export function measure(adj: Adjustment, ctx: Ctx): Measure {
  const n = RULES.cycle_days
  const ready = shiftDay(adj.effective_date, n - 1)
  const empty = { ready_on: ready, before: null, after: null, revenueDelta: null, spendDelta: null, marginalRoas: null, requiredMargin: null, control: 0 }
  if (ctx.end < ready) return { ...empty, verdict: 'aguardando', message: `Em observação. Para medir, importe o relatório de Campanhas com dados até ${brDay(ready)}.` }
  const pair = (campaign: string) => {
    const rows = ctx.rows.get(campaign) ?? []
    return [windowOf(rows, shiftDay(adj.effective_date, -n), shiftDay(adj.effective_date, -1)), windowOf(rows, adj.effective_date, ready)] as const
  }
  const [before, after] = pair(adj.campaign)
  if (before.days < RULES.min_covered_days || after.days < RULES.min_covered_days) {
    return { ...empty, before, after, verdict: 'sem_dados', message: 'O relatório de Campanhas não cobre por dia ou por semana os 14 dias antes e os 14 depois.' }
  }
  const touched = new Set(ctx.all.filter((a) => a.effective_date > shiftDay(adj.effective_date, -n) && a.effective_date <= ready).map((a) => a.campaign))
  const others = [...ctx.rows.keys()].filter((c) => c !== adj.campaign && !touched.has(c)).map(pair).filter(([b, a]) => b.spend > 0 && a.spend > 0)
  const total = (i: 0 | 1, f: 'spend' | 'revenue') => others.reduce((t, p) => t + p[i][f], 0)
  const ratio = (f: 'spend' | 'revenue') => (total(0, f) > 0 && total(1, f) > 0 ? total(1, f) / total(0, f) : 1)
  const expected = before.revenue * ratio('revenue')
  const revenueDelta = after.revenue - expected
  const spendDelta = after.spend - before.spend * ratio('spend')
  const marginalRoas = spendDelta > 0 && revenueDelta > 0 ? revenueDelta / spendDelta : null
  const base = { ...empty, before, after, revenueDelta, spendDelta, marginalRoas, control: others.length }
  const compared = others.length > 0 ? `descontando o que ${others.length} campanha(s) sem ajuste fizeram no mesmo período` : 'sem campanha de comparação: sazonalidade não foi descontada'
  if (before.orders === null || after.orders === null || before.orders < RULES.min_orders || after.orders < RULES.min_orders) {
    return { ...base, verdict: 'inconclusivo', message: `Menos de ${RULES.min_orders} pedidos em um dos lados: não dá para separar o ajuste do acaso.` }
  }
  const noise = NOISE * Math.sqrt(1 / before.orders + 1 / after.orders)
  if (expected <= 0 || after.revenue <= 0 || Math.abs(Math.log(after.revenue / expected)) < noise) {
    return { ...base, verdict: 'inconclusivo', message: `A receita mudou ${brl(revenueDelta)} (${compared}), dentro da oscilação normal de ±${pt((Math.exp(noise) - 1) * 100, 0)}% para este número de pedidos.` }
  }
  const moved = `Receita ${revenueDelta >= 0 ? 'subiu' : 'caiu'} ${brl(Math.abs(revenueDelta))} e gasto ${spendDelta >= 0 ? 'subiu' : 'caiu'} ${brl(Math.abs(spendDelta))}, ${compared}.`
  // Mais receita com menos gasto (ou o contrário) não depende de margem.
  if (revenueDelta > 0 && spendDelta <= 0) return { ...base, verdict: 'valeu', message: moved }
  if (revenueDelta < 0 && spendDelta >= 0) return { ...base, verdict: 'nao_valeu', message: moved }
  const be = ctx.breakEven(adj.campaign)
  if (be === null) {
    const need = (spendDelta / revenueDelta / ctx.kept) * 100
    return { ...base, requiredMargin: need, verdict: 'sem_margem', message: `${moved} ${revenueDelta > 0 ? 'Valeu a pena' : 'A economia compensou'} só se a margem antes dos Ads for ${revenueDelta > 0 ? 'maior' : 'menor'} que ${pt(need)}%.` }
  }
  const gain = (revenueDelta * be) / 100 - spendDelta
  return { ...base, verdict: gain > 0 ? 'valeu' : 'nao_valeu', message: `${moved} Efeito no lucro: ${brl(gain)}.` }
}

export type Symptom = { id: 'conversao' | 'clique' | 'procura' | 'ticket' | 'nenhum' | 'sem_dado'; label: string; text: string }
/** O que mudou contra o próprio histórico. Poucos cliques não provam nada: sem 3 pedidos esperados o app não aponta causa. */
export function symptomOf(cur: Window, past: Window): Symptom {
  const none = (id: Symptom['id'], text: string): Symptom => ({ id, label: id === 'sem_dado' ? 'Sem dado para apontar causa' : 'Sem sintoma', text })
  if (past.days < RULES.history_min_days || !past.orders || past.clicks <= 0 || past.spend <= 0 || past.impressions <= 0) return none('sem_dado', `São precisos ${RULES.history_min_days} dias de histórico com pedido antes deste ciclo.`)
  const conv = past.orders / past.clicks
  const expected = cur.clicks * conv
  if (expected < 3) return none('sem_dado', `${cur.clicks} cliques: na conversão da própria campanha seriam ${pt(expected)} pedidos. Cedo para culpar anúncio ou tráfego.`)
  const gap = (a: number, b: number) => (a / b - 1) * 100
  const n = `nos ${past.days} dias anteriores`
  const orders = cur.orders ?? 0
  const low = gap(orders, expected)
  // Queda de pedidos só vira sintoma quando passa da oscilação normal da contagem.
  if (low <= -RULES.symptom_gap && expected - orders > NOISE * Math.sqrt(expected)) return { id: 'conversao', label: 'Problema de conversão', text: `${orders} pedidos onde a própria conversão daria ${pt(expected, 0)}. O clique chega e não compra: olhe preço, prazo, estoque e avaliações antes de mexer na meta.` }
  const cpc = gap(cur.spend / Math.max(1, cur.clicks), past.spend / past.clicks)
  if (cpc >= RULES.symptom_gap) return { id: 'clique', label: 'Clique mais caro', text: `CPC de ${brl(cur.spend / cur.clicks)}, ${pt(cpc, 0)}% acima do que foi ${n}. A conversão não piorou além do normal: costuma ser disputa maior, como em data comercial, e não defeito do anúncio.` }
  const ctr = cur.impressions > 0 ? gap(cur.clicks / cur.impressions, past.clicks / past.impressions) : 0
  if (ctr <= -RULES.symptom_gap) return { id: 'procura', label: 'Menos gente clica', text: `A taxa de clique caiu ${pt(-ctr, 0)}% contra a que foi ${n}. Olhe foto principal, título e preço exibido.` }
  const ticket = orders > 0 && past.revenue > 0 ? gap(cur.revenue / orders, past.revenue / past.orders) : 0
  if (ticket <= -RULES.symptom_gap) return { id: 'ticket', label: 'Vendeu itens mais baratos', text: `O valor por pedido caiu ${pt(-ticket, 0)}%. O ROAS cai mesmo sem a campanha piorar: veja quais produtos venderam.` }
  return none('nenhum', `Conversão, CPC, taxa de clique e valor por pedido perto do que foram ${n}.`)
}

/** ACOS máximo digitado (conta e campanha, em % da venda nova) e a parte da receita atribuída que é venda nova. */
export type AcosLimits = { account: number | null; campaigns: ReadonlyMap<string, number>; newSalesPct: number }
const NO_LIMITS: AcosLimits = { account: null, campaigns: new Map(), newSalesPct: 100 }

type Input = {
  campaign: string; goal: Goal; cur: Window; prev: Window; budget: number | null; target: number | null; prevTarget: number | null; prevBudget: number | null
  firstDay: string | null; prevStart: string
  /** ROAS em que a venda por Ads empata, já sem as canceladas; `safe` ainda paga a reserva para custos fixos. */
  floor: number | null; safe: number | null; conversion: number | null
  /** ROAS que o ACOS máximo digitado exige; substitui a reserva da margem quando existe. */
  limit?: number | null
  /** Parte da receita atribuída que paga o anúncio: venda nova que não foi cancelada (0 a 1). */
  kept?: number
  /** Maior meta reduzida que já foi medida e não valeu a pena: o app não volta a sugerir esse nível. */
  failed?: number | null
}

/** Passo da meta: metade da distância até o realizado, entre 10% e 20%. */
export const targetStep = (real: number, target: number): number => Math.min(RULES.target_step_max, Math.max(RULES.target_step_min, Math.round(Math.abs(real / target - 1) * 50)))
const up1 = (n: number) => Math.ceil(n * 10 - 1e-9) / 10
export type Decision = {
  group: 'ajustar' | 'observar' | 'manter' | 'aguardar'
  code: string; title: string; reason: string
  change: { kind: 'orcamento' | 'roas'; from: number; to: number; expected: number | null } | null
}
const round = (n: number, kind: 'orcamento' | 'roas') => (kind === 'orcamento' ? Math.max(1, Math.round(n)) : Math.round(n * 10) / 10)

/** Uma recomendação por campanha, na primeira regra que casa. */
export function decide(c: Input): Decision {
  const { cur, prev, target, budget } = c
  const R = RULES
  const say = (group: Decision['group'], code: string, title: string, reason: string, change: Decision['change'] = null): Decision => ({ group, code, title, reason, change })
  const change = (kind: 'orcamento' | 'roas', from: number, factor: number, expected: number | null) => ({ kind, from, to: round(from * factor, kind), expected })
  if (cur.impressions === 0) return say('aguardar', 'parada', 'Sem impressão', 'Não apareceu nos últimos 14 dias. Confira se está ativa, com estoque e com anúncios dentro.')
  if (c.firstDay && c.firstDay > c.prevStart) {
    return say('aguardar', 'nova', 'Campanha nova', `Começou a aparecer em ${brDay(c.firstDay)}. São precisos dois ciclos (até ${brDay(shiftDay(c.firstDay, 2 * R.cycle_days - 1))}) antes do primeiro ajuste.`)
  }
  const orders = (cur.orders ?? 0) + (prev.orders ?? 0)
  const spend = cur.spend + prev.spend
  const pooled = div(cur.revenue + prev.revenue, spend)
  const use = budget ? (cur.spend / (budget * cur.days)) * 100 : null
  const prevUse = c.prevBudget ? (prev.spend / (c.prevBudget * prev.days)) * 100 : null
  const expectedSales = c.conversion === null ? null : (cur.clicks + prev.clicks) * c.conversion
  if (orders === 0 && expectedSales !== null && expectedSales >= 3) {
    return say('ajustar', 'sem_venda', 'Rever os anúncios, não o lance', `${cur.clicks + prev.clicks} cliques e nenhum pedido em 28 dias; na conversão média da conta seriam cerca de ${pt(expectedSales, 0)}. Preço, estoque, avaliação ou anúncio errado na campanha.`)
  }
  const blockedByRank = (w: Window) => w.lostRank !== null && w.lostRank >= R.rank_loss
  const few = cur.orders === null || prev.orders === null || cur.orders < R.min_orders || prev.orders < R.min_orders
  if (target === null || target <= 0) return say('observar', 'sem_objetivo', 'Sem ROAS objetivo no relatório', 'Sem a meta não há o que ajustar por esta regra; confira a configuração da campanha.')
  const eCur = (cur.roas ?? 0) / target
  const ePrev = (prev.roas ?? 0) / (c.prevTarget ?? target)
  // Quanto da meta a campanha entrega hoje; aplicado à meta nova dá o ROAS prudente depois do corte.
  const attain = Math.min(1, (pooled ?? 0) / target)
  const lowest = lowestTarget(c.floor, c.safe)
  /** Reduz a meta sem passar do que a margem paga nem voltar a um nível já reprovado; sem espaço, diz o motivo. */
  const lower = (code: string, title: string, why: string, pct: number): Decision => {
    const to = Math.max(round(target * (1 - pct / 100), 'roas'), lowest === null ? 0 : up1(lowest), c.safe === null ? 0 : up1(c.safe / attain))
    if (c.failed != null && to <= c.failed) return say('manter', 'ja_testado', 'Não reduzir: esse nível já foi testado', `${why} Você já levou a meta a ${x(c.failed)} e a medição mostrou que não valeu.`)
    // Menos de 10% não se separa do acaso; a folga de 0,05 é o arredondamento da meta.
    if (to > target * (1 - R.target_step_min / 100) + 0.05 + 1e-9) return say('manter', 'no_minimo', 'Meta no mínimo que a margem permite', `${why} Mas ${lowest === Infinity ? 'os produtos não deixam a margem mínima que você quer preservar, com nenhuma meta' : `reduzir mais deixaria o ROAS abaixo do que ${c.limit != null && lowest === c.limit ? 'o seu ACOS máximo exige' : 'a margem precisa'} (${x(lowest!)})`}. Para vender mais, melhore preço, custo ou conversão.`)
    return say('ajustar', code, title, why, { kind: 'roas', from: target, to, expected: to * attain })
  }
  const affordable = (roas: number) => c.safe === null || roas >= c.safe
  const limit = c.limit ?? null
  const bar = c.safe === Infinity ? 'e a margem não cobre nem a reserva' : limit !== null && c.safe === limit ? `abaixo dos ${x(limit)} que o seu ACOS máximo exige` : `abaixo dos ${x(c.safe ?? 0)} de que a margem precisa`
  if (few) {
    if (c.goal === 'receita' && use !== null && use < R.budget_slack && blockedByRank(cur) && blockedByRank(prev) && orders >= 5 && pooled !== null && pooled >= target * R.within_target) {
      return lower('destravar', 'Reduzir a meta para sair da inércia', `Entrega ${x(pooled)} contra meta de ${x(target)}, mas usa ${pt(use, 0)}% do orçamento e perde ${pt(cur.lostRank!, 0)}% das impressões por classificação. São só ${orders} pedidos em 28 dias: trate como teste barato.`, R.unlock_step)
    }
    return say('observar', 'poucos_dados', 'Poucos pedidos para decidir', `${prev.orders ?? 0} pedidos no ciclo anterior e ${cur.orders ?? 0} no atual; são precisos ${R.min_orders} em cada. Nesse volume um único pedido muda o ROAS inteiro.`)
  }
  const avg = cur.spend / cur.days
  // Orçamento mínimo: o gasto que, no custo por pedido atual, ainda traz pedidos suficientes para medir o próximo ciclo.
  const minimum = orders > 0 ? Math.ceil(((spend / orders) * R.floor_orders) / R.cycle_days) : null
  // Conter é sempre pelo orçamento: subir a meta não faz a campanha se esforçar mais, só restringe o alcance.
  const contain = (code: string, why: string): Decision => {
    if (budget === null) return say('ajustar', code, 'Conter o investimento', `${why} O relatório não traz o orçamento: reduza o gasto em ${R.contain_step}%, para cerca de ${brl(avg * (1 - R.contain_step / 100))} por dia.`)
    const base = Math.min(avg, budget)
    const to = Math.max(round(base * (1 - R.contain_step / 100), 'orcamento'), minimum ?? 0)
    if (to >= base) return say('ajustar', code, 'Pausar ou rever preço e custo', `${why} Ela já gasta perto do mínimo que ainda compra ${R.floor_orders} pedidos por ciclo: cortar mais só tiraria o dado para decidir.`)
    return say('ajustar', code, 'Conter pelo orçamento', `${why} ${avg < budget * 0.9 ? `O limite de ${brl(budget)} não segura nada: ela gasta ${brl(avg)} por dia. ` : ''}O limite de ${brl(to)} corta ${pt((1 - to / base) * 100, 0)}% do gasto real.${minimum !== null ? ` Não desça de ${brl(minimum)} por dia: é o que ainda compra ${R.floor_orders} pedidos por ciclo.` : ''}`, { kind: 'orcamento', from: budget, to, expected: null })
  }
  const both = `${x(prev.roas ?? 0)} e ${x(cur.roas ?? 0)} nos dois ciclos`
  const losing = c.floor !== null && (cur.roas ?? 0) < c.floor && (prev.roas ?? 0) < c.floor
  // Meta abaixo do empate: nem cumprida ela dá lucro. O problema é a margem do produto.
  if (losing && target * 1.1 < c.floor!) {
    if (c.floor === Infinity) return say('ajustar', 'sem_margem', 'Rever preço e custo, ou pausar', `ROAS de ${both}, mas os produtos vendidos não deixam margem nem antes dos Ads: nenhuma meta de ROAS dá lucro.`)
    return say('ajustar', 'sem_margem', 'Rever preço e custo, ou pausar', `ROAS de ${both}, e o equilíbrio é ${x(c.floor!)}. Nem cumprindo a meta de ${x(target)} a venda por Ads se paga: mexer no lance não resolve.`)
  }
  if (losing) return contain('prejuizo', `ROAS de ${both}, abaixo do ponto de equilíbrio de ${x(c.floor!)}: cada venda por Ads dá prejuízo.`)
  if (limit !== null && (cur.roas ?? 0) < limit && (prev.roas ?? 0) < limit) return contain('acima_do_acos', `ROAS de ${both}, abaixo dos ${x(limit)} que o seu ACOS máximo exige.`)
  // Só o ciclo atual: o relatório traz o orçamento do dia da exportação, então o uso do ciclo anterior é aproximado.
  const full = budget !== null && use !== null && use >= R.budget_full
  const fullNote = full && prevUse !== null && prevUse < R.budget_full ? ' O limite só encheu neste ciclo: confira se não foi uma data comercial.' : ''
  const step = targetStep(pooled!, target)
  if (eCur < R.within_target && ePrev < R.within_target) {
    const why = `ROAS de ${both}, abaixo da meta de ${x(target)}.`
    if (c.goal === 'margem') return contain('abaixo_margem', `${why} O objetivo desta campanha é margem.`)
    if (!affordable(pooled!)) return contain('abaixo_sem_folga', `${why} O retorno atual fica ${bar}.`)
    if (full) {
      // Com o limite cheio não há alcance a ganhar: lance maior compra menos cliques com o mesmo dinheiro. Se a margem paga com folga, a meta é que está alta.
      if (lowest !== null && pooled! >= lowest * R.above_target) return say('ajustar', 'ampliar', 'Aumentar o orçamento', `${why} Mas a meta é que está alta: a margem pede só ${x(lowest)}, e o limite está ${pt(use!, 0)}% usado. Baixar a meta aqui só encareceria o clique.${fullNote}`, change('orcamento', budget!, 1 + R.budget_step / 100, pooled))
      return say('manter', 'limite_cheio', 'Não baixar a meta: o limite já está cheio', `${why} Ela usa ${pt(use!, 0)}% do orçamento, então lance maior só encareceria o clique. ${lowest === null ? `Falta o custo ou o imposto dos produtos: se a margem antes dos Ads passar de ${pt((100 * R.above_target * START_TARGET.low) / (pooled! * (c.kept ?? 1)))}%, o certo é aumentar o orçamento.` : 'A margem não tem folga para aumentar o orçamento: melhore conversão e preço.'}`)
    }
    return lower('abaixo_receita', 'Reduzir a meta de ROAS', `${why} A meta está fora do que a campanha entrega e só limita o alcance.`, step)
  }
  if (eCur < R.within_target) return say('observar', 'um_ciclo', 'Abaixo da meta em um ciclo só', `Caiu de ${x(prev.roas ?? 0)} para ${x(cur.roas ?? 0)} (meta ${x(target)}). Um ciclo não basta: se repetir, vira ajuste.`)
  if (ePrev < R.within_target) return say('manter', 'recuperou', 'Voltou para a meta', `Subiu de ${x(prev.roas ?? 0)} para ${x(cur.roas ?? 0)} (meta ${x(target)}). Confirme no próximo ciclo antes de mexer.`)
  if (full) {
    if (!affordable(pooled!)) return say('manter', 'sem_folga', 'Na meta, mas sem margem para escalar', `O orçamento está cheio, só que o ROAS é de ${x(pooled!)}, ${bar}.`)
    return say('ajustar', 'ampliar', 'Aumentar o orçamento', `Dentro da meta nos dois ciclos e com ${pt(use!, 0)}% do limite usado.${cur.lostBudget !== null && cur.lostBudget < 5 ? ` Só ${pt(cur.lostBudget, 0)}% das impressões se perdem por orçamento: o ganho pode ser pequeno.` : ''}${fullNote}`, change('orcamento', budget!, 1 + R.budget_step / 100, pooled))
  }
  if (c.goal === 'margem') return say('manter', 'na_meta', 'Na meta: não mexer', `ROAS de ${both}, meta de ${x(target)}. O objetivo é margem, então a folga fica como lucro.`)
  if (eCur >= R.above_target && ePrev >= R.above_target) {
    return lower('acima_da_meta', 'Reduzir a meta para vender mais', `ROAS de ${both}, acima da meta de ${x(target)} de forma sustentada. O sistema está conservador: a meta menor libera alcance.`, step)
  }
  return say('manter', 'na_meta', 'Na meta: não mexer', `ROAS de ${both}, meta de ${x(target)}.${lowest !== null && target > lowest * START_TARGET.high ? ` A margem aceitaria uma meta de até ${x(up1(lowest))}: se precisar de volume, é aqui que há espaço.` : ''}`)
}

const show = (w: Window, budget: number | null, target: number | null) => ({
  days: w.days, spend: m2(w.spend), spend_day: m2(div(w.spend, w.days)), attributed_revenue: m2(w.revenue), orders: w.orders, clicks: w.clicks, impressions: w.impressions,
  roas: m2(w.roas), roas_direct: w.direct === null ? null : m2(div(w.direct, w.spend)), acos_percent: m2(w.revenue > 0 ? (w.spend / w.revenue) * 100 : null), cpc: m2(div(w.spend, w.clicks)),
  target: m2(target), budget_use_pct: budget && w.days ? m2((w.spend / (budget * w.days)) * 100) : null, peak_day: m2(w.peak),
  lost_budget_pct: m2(w.lostBudget), lost_rank_pct: m2(w.lostRank), won_pct: m2(w.won),
})

/** No ano passado, quanto a venda por dia mudou da janela atual para os 14 dias seguintes (364 dias mantêm o dia da semana). */
function seasonality(data: StoreSnapshot, end: string) {
  const n = RULES.cycle_days
  const back = (d: string) => shiftDay(d, -364)
  const now = { from: back(shiftDay(end, 1 - n)), to: back(end) }
  const next = { from: shiftDay(now.to, 1), to: shiftDay(now.to, n) }
  const range = data.dataRange.vendas
  if (!range || range.from > now.from || range.to < next.to) return null
  const total = (p: { from: string; to: string }) => data.salesLines.reduce((t, l) => (recognized(l) && l.order_date >= p.from && l.order_date <= p.to ? t + (l.line_amount ?? 0) : t), 0)
  const a = total(now)
  const b = total(next)
  return a > 0 && b > 0 ? { change_pct: m2((b / a - 1) * 100), window: now, following: next } : null
}

/** Datas comerciais em um ciclo e não no outro: a comparação mistura campanha e calendário. */
export function datesNote(cycles: { current: { from: string; to: string }; previous: { from: string; to: string } }, end: string): { current: string[]; previous: string[]; next: string[]; comparable: boolean; text: string | null } {
  const names = (a: string, b: string) => commercialDates(a, b).map((d) => d.label)
  const current = names(cycles.current.from, cycles.current.to)
  const previous = names(cycles.previous.from, cycles.previous.to)
  const next = names(shiftDay(end, 1), shiftDay(end, RULES.cycle_days))
  const list = (l: string[]) => (l.length ? l.join(' e ') : 'nenhuma data comercial')
  const comparable = current.join() === previous.join() && current.join() === next.join()
  return { current, previous, next, comparable, text: comparable ? null : `Ciclo anterior: ${list(previous)}. Ciclo atual: ${list(current)}. Próximo: ${list(next)}. Parte da diferença entre eles é da data, não da campanha.` }
}

export function buildAdjustmentPlan(data: StoreSnapshot & CostData, source: readonly CampaignSummaryRow[], opts: { to?: string | null; journal?: readonly Adjustment[]; limits?: AcosLimits } = {}): Record<string, unknown> {
  const n = RULES.cycle_days
  const rows = dedupe(source.filter((r) => !opts.to || r.week_to <= opts.to))
  const adjustments = [...listAdjustments(), ...(opts.journal ?? [])].sort((a, b) => b.effective_date.localeCompare(a.effective_date) || b.created_at.localeCompare(a.created_at))
  const none = (reason: string) => ({ status: 'unavailable', reason, adjustments: adjustments.map((a) => ({ ...a, from: m2(a.from), to: m2(a.to), kind_label: KIND_LABEL[a.kind], measure: null })) })
  if (rows.length === 0) return none('Importe o relatório de Campanhas do Mercado Ads para montar o plano.')
  const end = rows.reduce((m, r) => (r.week_to > m ? r.week_to : m), '')
  const cycles = { current: { from: shiftDay(end, 1 - n), to: end }, previous: { from: shiftDay(end, 1 - 2 * n), to: shiftDay(end, -n) } }
  const daysIn = (p: { from: string; to: string }) => new Set(rows.filter((r) => r.week_from >= p.from && r.week_to <= p.to).flatMap((r) => Array.from({ length: span(r.week_from, r.week_to) }, (_, i) => shiftDay(r.week_from, i)))).size
  if (daysIn(cycles.current) < RULES.min_covered_days || daysIn(cycles.previous) < RULES.min_covered_days) {
    return none(`O plano compara ${brDay(cycles.previous.from)} a ${brDay(cycles.previous.to)} com ${brDay(cycles.current.from)} a ${brDay(cycles.current.to)}. O relatório importado não cobre esses dias separados: exporte Campanhas por dia ou por semana.`)
  }
  const byCampaign = new Map<string, CampaignSummaryRow[]>()
  for (const r of rows) byCampaign.set(r.campaign, [...(byCampaign.get(r.campaign) ?? []), r])
  // Os anúncios vêm num relatório próprio, que pode cobrir outro intervalo: a margem usa o que existir dele.
  const margins = adsMargins(data)
  const window = margins.salesWindow
  const sold = window ? data.salesLines.filter((l) => recognized(l) && l.order_date >= window.from && l.order_date <= window.to) : []
  const reserve = reserveOf(data.costs.minMargin(), window ? fixedCosts(window.from, window.to, data.costs).typical : null, summarize(sold, data.costs).revenue)
  const limits = opts.limits ?? NO_LIMITS
  // Só a venda nova paga o anúncio: com 60% de venda nova, a margem que sobra por real atribuído é 60% da margem.
  const breakEven = (c: string) => {
    const be = margins.campaigns.get(c)?.breakEven ?? null
    return be === null ? null : (be * limits.newSalesPct) / 100
  }
  const ctx: Ctx = { rows: byCampaign, end, breakEven, kept: margins.kept, all: adjustments }
  const measured = new Map(adjustments.map((a) => [a.id, measure(a, ctx)]))

  const account = windowOf(rows, cycles.previous.from, end)
  const conversion = account.orders ? div(account.orders, account.clicks) : null
  const readiness = new Map(((buildAdsReadiness(data, { all: true }).items ?? []) as Array<{ listing_id: string; group: string; checks: Array<{ id: string; label: string; answer: string }> }>).map((i) => [i.listing_id.replace(/\D/g, ''), i]))
  const fixList = new Map<string, Array<{ listing_id: string; title: string | null; spend: number; fails: string[] }>>()
  const listingSpend = new Map<string, { total: number; fix: number; noStock: number }>()
  for (const r of data.adsRows) {
    const e = listingSpend.get(r.campaign) ?? { total: 0, fix: 0, noStock: 0 }
    const item = readiness.get(r.ad_id.replace(/\D/g, ''))
    e.total += r.spend
    if (item?.group === 'arrumar') e.fix += r.spend
    if (item?.checks.some((k) => k.id === 'estoque' && k.answer === 'nao')) e.noStock += r.spend
    listingSpend.set(r.campaign, e)
    if (item?.group !== 'arrumar') continue
    const list = fixList.get(r.campaign) ?? []
    const known = list.find((f) => f.listing_id === item.listing_id)
    if (known) known.spend += r.spend
    else list.push({ listing_id: item.listing_id, title: r.title, spend: r.spend, fails: item.checks.filter((k) => k.answer === 'nao' && k.id !== 'qualidade' && k.id !== 'historico').map((k) => k.label) })
    fixList.set(r.campaign, list)
  }

  const items = [...byCampaign].map(([campaign, own]) => {
    const last = own.at(-1)!
    const mine = adjustments.filter((a) => a.campaign === campaign)
    const latest = mine.find((a) => !opts.to || a.effective_date <= opts.to) ?? null
    // O relatório traz o valor do dia da exportação; só vale o registrado se ele é posterior ao último dado.
    const pick = (kind: 'orcamento' | 'roas', reported: number | null) => (latest?.kind === kind && latest.effective_date > end ? latest.to : reported)
    const budget = pick('orcamento', last.daily_budget)
    const target = pick('roas', last.roas_target)
    const cur = windowOf(own, cycles.current.from, cycles.current.to)
    const prev = windowOf(own, cycles.previous.from, cycles.previous.to)
    const prevTarget = settingAt('roas', cycles.previous.to, target, mine)
    const prevBudget = settingAt('orcamento', cycles.previous.to, budget, mine)
    const be = breakEven(campaign)
    const floor = be === null ? null : be > 0 ? 100 / be : Infinity
    const typed = limits.campaigns.get(campaign) ?? limits.account
    const limit = typed !== null && typed > 0 ? 100 / ((typed * limits.newSalesPct) / 100) : null
    // O ACOS digitado substitui a reserva calculada, mas nunca autoriza vender abaixo do equilíbrio.
    const safe = limit !== null ? Math.max(limit, floor ?? 0) : be !== null && be > reserve.pct ? 100 / (be - reserve.pct) : be !== null ? Infinity : null
    const lowest = lowestTarget(floor, safe)
    const range = startTarget(floor, safe)
    const start = range && { from: up1(range.from), to: up1(range.to) }
    const failed = mine.filter((a) => a.kind === 'roas' && a.from !== null && a.to !== null && a.to < a.from && a.effective_date > shiftDay(end, -RULES.failed_days) && measured.get(a.id)?.verdict === 'nao_valeu').reduce<number | null>((t, a) => Math.max(t ?? 0, a.to!), null)
    const firstDay = own.find((r) => r.impressions > 0)?.week_from ?? null
    const startsWithData = firstDay === rows[0].week_from
    const active = !last.status || fold(last.status).startsWith('ativ')
    let d: Decision
    if (latest && end < shiftDay(latest.effective_date, n - 1)) {
      const until = shiftDay(latest.effective_date, n - 1)
      d = { group: 'aguardar', code: 'em_observacao', title: 'Em observação', reason: `${KIND_LABEL[latest.kind]}${latest.to !== null ? `: ${latest.from === null ? '' : `${fmt(latest.kind, latest.from)} → `}${fmt(latest.kind, latest.to)}` : ''} em ${brDay(latest.effective_date)}. Não mexa até ter dados de ${brDay(until)}.`, change: null }
    } else if (!active) {
      d = { group: 'aguardar', code: 'inativa', title: `Campanha ${fold(last.status)}`, reason: 'Se reativar, registre a data: a observação de 14 dias recomeça.', change: null }
    } else {
      const m = latest ? measured.get(latest.id)! : null
      const undo = latest && m?.verdict === 'nao_valeu' && latest.from !== null && latest.to !== null && end < shiftDay(latest.effective_date, 2 * n - 1) && (latest.kind === 'orcamento' ? budget : target) !== latest.from
      d = undo
        ? { group: 'ajustar', code: 'desfazer', title: 'Voltar ao valor anterior', reason: m!.message, change: { kind: latest.kind as 'orcamento' | 'roas', from: latest.to!, to: latest.from!, expected: null } }
        : decide({ campaign, goal: goalOf(campaign), cur, prev, budget, target, prevTarget, prevBudget, firstDay: startsWithData ? null : firstDay, prevStart: cycles.previous.from, floor, safe, conversion, limit, failed, kept: (margins.kept * limits.newSalesPct) / 100 })
      if (d.code === 'nova') d.reason += start ? ` Alvo inicial pela margem: ${x(start.from)} a ${x(start.to)}${target !== null && target > start.to ? `; o atual, ${x(target)}, pode estar segurando o alcance` : ''}.` : floor === null ? ' Sem o custo e o imposto dos produtos não dá para dizer o alvo inicial pela margem.' : ''
    }
    const grows = d.change !== null && ((d.change.kind === 'orcamento' && d.change.to > d.change.from) || (d.change.kind === 'roas' && d.change.to < d.change.from))
    const avg = cur.days > 0 ? cur.spend / cur.days : 0
    // Baixar a meta abre o lance; se o limite é muito maior que o gasto, nada segura um salto.
    const peak = Math.max(cur.peak, prev.peak)
    const ceiling = budget !== null && avg > 0 ? Math.ceil(Math.max(3 * avg, 1.5 * peak, 20) / 5) * 5 : null
    const slack = ceiling !== null && budget !== null && ceiling < budget * 0.7
    const share = listingSpend.get(campaign)
    const past = windowOf(own, own[0].week_from, shiftDay(cycles.current.from, -1))
    const symptom = d.group === 'aguardar' ? null : symptomOf(cur, past)
    const directRoas = (w: Window) => (w.direct === null ? null : div(w.direct, w.spend))
    const cuts = d.change !== null && ((d.change.kind === 'orcamento' && d.change.to < d.change.from) || (d.change.kind === 'roas' && d.change.to > d.change.from))
    const onlyDirect = directRoas(cur)
    const need = grows && d.change!.expected ? 100 / (d.change!.expected * margins.kept) : null
    const checks = [
      ...(need !== null && be === null ? [`Sem custo cadastrado: só vale se a margem antes dos Ads desta campanha for maior que ${pt(need)}%.`] : []),
      ...(grows && share && share.total > 0 && share.fix / share.total >= 0.3 ? [`${pt((share.fix / share.total) * 100, 0)}% do gasto vai para anúncios com algo a arrumar. Corrija antes: mais alcance em anúncio que não converte só aumenta o gasto.`] : []),
      ...(grows && share && share.noStock > 0 ? [`Há anúncios que você marcou sem estoque (${pt((share.noStock / share.total) * 100, 0)}% do gasto).`] : []),
      ...(grows && d.change!.kind === 'roas' && slack ? [`O limite de ${brl(budget!)} por dia não protege: ela gasta ${brl(avg)}. Baixe o limite para ${brl(ceiling!)} junto; ele não é atingido hoje, então não conta como segundo ajuste.`] : []),
      ...(cuts && onlyDirect !== null && cur.roas !== null && cur.roas > onlyDirect * 1.2 ? [`${pt((1 - onlyDirect / cur.roas) * 100, 0)}% da receita desta campanha é indireta (outro produto vendido depois do clique). A decisão já conta com ela; se os produtos vendidos não dão margem, confira em Origem das vendas antes de cortar.`] : []),
      ...(!cuts && onlyDirect !== null && target !== null && target > 0 && (cur.roas ?? 0) >= target * RULES.within_target && onlyDirect < target * RULES.within_target ? [`Sem as vendas indiretas o ROAS seria ${x(onlyDirect)}, abaixo da meta. Não corte por isso: contando tudo, ela entrega ${x(cur.roas!)}.`] : []),
      ...(cur.direct !== null && cur.spend > 0 && floor !== null && cur.direct / cur.spend < floor && (cur.roas ?? 0) >= floor ? [`Só empata contando as vendas indiretas: o ROAS direto é ${x(cur.direct / cur.spend)} e o equilíbrio é ${x(floor)}.`] : []),
    ]
    // Teto do efeito: vale se o dinheiro a mais render o mesmo ROAS, o que raramente acontece por inteiro.
    // E não passa das impressões que se perdem por orçamento: acima disso não há onde gastar.
    const reach = cur.lostBudget !== null && cur.won ? cur.lostBudget / cur.won : null
    const wanted = d.change?.kind === 'orcamento' && grows && budget ? (d.change.to - d.change.from) * Math.min(1, avg / budget) * n : null
    const extraSpend = wanted === null || reach === null ? wanted : Math.min(wanted, cur.spend * reach)
    const extraRevenue = extraSpend !== null && d.change?.expected ? extraSpend * d.change.expected : null
    const how = d.change === null ? [] : [
      d.change.kind === 'roas'
        ? `No Mercado Ads, abra a campanha e troque o ROAS objetivo de ${x(d.change.from)} para ${x(d.change.to)}.${d.change.expected ? ` Espere ROAS perto de ${x(d.change.expected)}, com mais alcance; sem histórico de mudança de meta, o app não estima quanto a venda cresce.` : ''}`
        : `No Mercado Ads, troque o orçamento diário de ${brl(d.change.from)} para ${brl(d.change.to)}.${extraRevenue === 0 ? ' Ela não perde impressões por orçamento: o ganho deve ser pequeno.' : extraRevenue !== null ? ` Se o ROAS se mantiver, são até ${brl(extraRevenue)} de receita atribuída a mais em ${n} dias, com ${brl(extraSpend!)} a mais de gasto.${extraSpend! < wanted! ? ` O teto vem dos ${pt(cur.lostBudget!)}% de impressões que ela perde por orçamento.` : ''}` : ''}`,
      `Registre aqui no mesmo dia e não mude mais nada nela por ${n} dias.`,
      `Exporte Campanhas por dia depois disso: o app compara com as campanhas que ficaram iguais e diz se valeu.`,
    ]
    const reported = latest && end >= latest.effective_date && latest.to !== null ? (latest.kind === 'orcamento' ? last.daily_budget : last.roas_target) : null
    const mismatch = reported !== null && Math.abs(reported - latest!.to!) > 0.05 ? `Você registrou ${fmt(latest!.kind, latest!.to!)} em ${brDay(latest!.effective_date)}, mas o relatório mostra ${fmt(latest!.kind, reported)}. Confira se o ajuste foi aplicado.` : null
    return {
      d, cur, prev, budget, slack, ceiling, avg, target, prevTarget,
      out: {
        campaign, status: last.status, goal: goalOf(campaign), group: d.group, code: d.code, title: d.title, reason: d.reason,
        change: d.change && { kind: d.change.kind, label: KIND_LABEL[d.change.kind], from: m2(d.change.from), to: m2(d.change.to), change_pct: m2((d.change.to / d.change.from - 1) * 100), expected_roas: m2(d.change.expected), extra_spend: m2(extraSpend), extra_revenue: m2(extraRevenue) },
        required_margin_pct: be === null ? m2(need) : null, checks, mismatch, symptom,
        goal_gap: { current: roasGoal([{ spend: cur.spend, revenue: cur.revenue, target }]), previous: roasGoal([{ spend: prev.spend, revenue: prev.revenue, target: prevTarget }]) },
        how, levers: roasLevers({ ...cur, target }), objective_check: goalVersusMargin(target, floor, safe), acos_limit_roas: m2(limit),
        target_path: { equilibrium: m2(floor), lowest: m2(lowest), start: start && { from: m2(start.from), to: m2(start.to) }, realized: m2(div(cur.revenue + prev.revenue, cur.spend + prev.spend)), steps: target !== null && lowest !== null && lowest < target ? Math.ceil(Math.log(lowest / target) / Math.log(1 - RULES.target_step_max / 100) - 1e-9) : null },
        fix_first: grows ? (fixList.get(campaign) ?? []).sort((a, b) => b.spend - a.spend).slice(0, 3).map((f) => ({ ...f, spend: m2(f.spend) })) : [],
        budget: m2(budget), target: m2(target), floor_roas: m2(floor), safe_roas: m2(safe), safe_impossible: safe === Infinity, margin_estimated: margins.campaigns.get(campaign)?.estimated ?? false,
        current: show(cur, budget, target), previous: show(prev, prevBudget, prevTarget),
        why: (() => {
          const w = whyRoasMoved(prev, cur)
          return w && { change_pct: m2(w.change_pct), main: w.main, noisy: w.noisy, parts: w.parts.map((p) => ({ id: p.id, label: p.label, change_pct: m2(p.change_pct) })) }
        })(),
        wave: null as number | null,
      },
    }
  })

  // Primeiro o que perde dinheiro, depois por gasto; o que passa da metade do gasto espera, para sobrar comparação.
  const total = items.reduce((t, i) => t + i.cur.spend, 0)
  const urgent = (code: string) => (['desfazer', 'prejuizo', 'sem_margem', 'sem_venda', 'abaixo_sem_folga', 'abaixo_margem', 'acima_do_acos'].includes(code) ? 0 : 1)
  const todo = items.filter((i) => i.d.group === 'ajustar').sort((a, b) => urgent(a.d.code) - urgent(b.d.code) || b.cur.spend - a.cur.spend)
  let used = items.filter((i) => i.d.code === 'em_observacao').reduce((t, i) => t + i.cur.spend, 0)
  for (const [i, item] of todo.entries()) {
    const fits = used + item.cur.spend <= (total * RULES.max_changed_spend) / 100 || (i === 0 && used === 0)
    item.out.wave = fits ? 1 : 2
    if (fits) used += item.cur.spend
  }
  const rank = { ajustar: 0, observar: 1, aguardar: 2, manter: 3 }
  const ordered = [...todo, ...items.filter((i) => i.d.group !== 'ajustar').sort((a, b) => rank[a.d.group] - rank[b.d.group] || b.cur.spend - a.cur.spend)]
  const live = items.filter((i) => i.d.code !== 'inativa' && i.budget !== null)
  const configured = live.reduce((t, i) => t + i.budget!, 0)
  const spentDay = live.reduce((t, i) => t + i.avg, 0)
  const extra = todo.filter((i) => i.out.wave === 1 && i.d.change?.kind === 'orcamento').reduce((t, i) => t + i.d.change!.to - i.d.change!.from, 0)
  const loose = live.filter((i) => i.slack && i.d.group !== 'aguardar' && i.cur.spend < (i.budget! * i.cur.days * RULES.budget_slack) / 100).sort((a, b) => b.budget! - b.ceiling! - (a.budget! - a.ceiling!))
  const now = todo.filter((i) => i.out.wave === 1).length
  const blocked = (f: (w: Window) => boolean) => items.filter((i) => i.cur.impressions > 0 && f(i.cur)).length
  const byRank = blocked((w) => w.lostRank !== null && w.lostRank >= RULES.rank_loss)
  const byBudget = blocked((w) => w.lostBudget !== null && w.lostBudget >= RULES.budget_loss)
  const running = blocked(() => true)
  return {
    status: 'ok', cycles, data_as_of: end, calculated_at: new Date().toISOString(), currency_code: 'BRL', source: 'Relatório de Campanhas do Mercado Ads', rules: RULES,
    next_review: shiftDay(end, n),
    headline: now === 0 ? 'Nenhuma campanha pede ajuste neste ciclo.' : `${now} ${now === 1 ? 'campanha para ajustar' : 'campanhas para ajustar'} agora${todo.length > now ? ` e ${todo.length - now} para o ciclo seguinte` : ''}.`,
    findings: [
      ...(running > 0 && byRank + byBudget > 0 ? [`O que limita ${byRank} de ${running} campanhas é a classificação; ${byBudget === 0 ? 'nenhuma é limitada' : `${byBudget} ${byBudget === 1 ? 'é limitada' : 'são limitadas'}`} pelo orçamento.${byBudget === 0 ? ' Aumentar verba traria pouco.' : ''}`] : []),
      ...(configured > 0 && spentDay < configured * 0.5 ? [`Os limites somam ${brl(configured)} por dia e o gasto médio é ${brl(spentDay)}: hoje quem controla o gasto é a meta de ROAS.`] : []),
      ...(extra > 0 ? [`Os aumentos pedem ${brl(extra)} a mais por dia.${loose.length > 0 ? ` Dá para compensar baixando limites que não são usados (${loose[0].out.campaign}: ${brl(loose[0].budget!)} para ${brl(loose[0].ceiling!)}).` : ''}`] : []),
    ],
    /** Campanhas do ciclo atual e do anterior, cada uma com a meta vigente em cada ciclo. */
    roas_goal: { current: roasGoal(items.map((i) => ({ spend: i.cur.spend, revenue: i.cur.revenue, target: i.target }))), previous: roasGoal(items.map((i) => ({ spend: i.prev.spend, revenue: i.prev.revenue, target: i.prevTarget }))) },
    account_why: bridgeOut(roasBridge(sumByCampaign(accountAds(data, cycles.previous.from, cycles.previous.to).facts), sumByCampaign(accountAds(data, cycles.current.from, cycles.current.to).facts))),
    events: adsEvents(data, cycles, adjustments, (a) => `${KIND_LABEL[a.kind]}${a.to === null ? '' : `: ${a.from === null ? '' : `${fmt(a.kind, a.from)} para `}${fmt(a.kind, a.to)}`}.`),
    new_sales_pct: m2(limits.newSalesPct),
    season: seasonality(data, end), dates: datesNote(cycles, end),
    totals: { budget_day: m2(configured), spend_day: m2(spentDay), use_pct: configured > 0 ? m2((spentDay / configured) * 100) : null, now, next: todo.length - now, watching: items.filter((i) => i.d.code === 'em_observacao').length },
    has_margin: items.some((i) => i.out.objective_check.code !== 'sem_custo' && breakEven(i.out.campaign) !== null), reserve: { pct: m2(reserve.pct), source: reserve.source },
    campaigns: ordered.map((i) => i.out),
    loose_limits: loose.map((i) => ({ campaign: i.out.campaign, budget: m2(i.budget), spend_day: m2(i.avg), suggested: m2(i.ceiling) })),
    adjustments: adjustments.map((a) => {
      const m = measured.get(a.id)!
      return {
        ...a, from: m2(a.from), to: m2(a.to), kind_label: KIND_LABEL[a.kind],
        measure: {
          verdict: m.verdict, message: m.message, ready_on: m.ready_on, control: m.control, revenue_delta: m2(m.revenueDelta), spend_delta: m2(m.spendDelta), marginal_roas: m2(m.marginalRoas), required_margin_pct: m2(m.requiredMargin),
          before: m.before && show(m.before, null, null), after: m.after && show(m.after, null, null),
        },
      }
    }),
  }
}

/** Texto e degraus da cascata prontos: a tela só desenha. */
function bridgeOut(b: RoasBridge | null) {
  if (!b) return { status: 'unavailable' as const, reason: 'Falta gasto ou receita de Ads em um dos dois ciclos.' }
  const word = { conversao: ['conversão menor', 'conversão maior'], ticket: ['pedidos de valor menor', 'pedidos de valor maior'], cpc: ['clique mais caro', 'clique mais barato'], peso: ['mais gasto em campanhas de retorno menor', 'mais gasto em campanhas de retorno maior'], sem_pedido: ['campanhas com ciclo sem pedido', 'campanhas com ciclo sem pedido'] }
  const falling = b.current < b.previous
  const main = [...b.parts].sort((p, q) => (falling ? p.points - q.points : q.points - p.points))[0]
  let at = b.previous
  const steps = b.parts.map((p) => { const from = at; at += p.points; return { id: p.id as string, label: p.label, kind: p.points >= 0 ? 'up' : 'down', value: m2(p.points)!, start: m2(from)!, end: m2(at)! } })
  return {
    status: 'ok' as const, previous: m2(b.previous)!, current: m2(b.current)!, change_pct: m2(b.change_pct)!, noisy: b.noisy,
    text: `O ROAS da conta foi de ${x(b.previous)} para ${x(b.current)}. ${b.noisy ? 'A diferença cabe na oscilação normal para este número de pedidos: não conclua nada dela.' : `O que mais pesou: ${word[main.id][main.points < 0 ? 0 : 1]} (${main.points > 0 ? '+' : ''}${pt(main.points, 2)} no ROAS).`}`,
    steps: [{ id: 'previous', label: 'Ciclo anterior', kind: 'total', value: m2(b.previous)!, start: '0.00', end: m2(b.previous)! }, ...steps, { id: 'current', label: 'Ciclo atual', kind: 'total', value: m2(b.current)!, start: '0.00', end: m2(b.current)! }],
    campaigns: b.campaigns.slice(0, 6).filter((c) => Math.abs(c.points) >= 0.05).map((c) => ({
      campaign: c.campaign, points: m2(c.points)!,
      reason: c.main !== 'peso' ? word[c.main][c.points < 0 ? 0 : 1] : `${c.share.current > c.share.previous ? 'ficou com mais do gasto' : 'ficou com menos do gasto'} e rende ${(c.roas.current ?? c.roas.previous ?? 0) > (b.previous + b.current) / 2 ? 'mais' : 'menos'} que a conta`, roas_previous: m2(c.roas.previous), roas_current: m2(c.roas.current),
      share_previous_pct: m2(c.share.previous * 100)!, share_current_pct: m2(c.share.current * 100)!,
    })),
  }
}

function fmt(kind: Kind, n: number): string {
  return kind === 'orcamento' ? brl(n) : x(n)
}
