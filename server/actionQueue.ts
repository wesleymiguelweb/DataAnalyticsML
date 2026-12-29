import crypto from 'node:crypto'
import path from 'node:path'
import { dedupe, saveAdjustment, windowOf, type Window } from './adsTuning'
import { skuKeyOf as skuKey } from './brands'
import { commercialDates } from './commercialDates'
import { MIN_ADS_COVERAGE, adsMargins, digits, recognized, shiftDay, summarize, type CostData } from './costs'
import { readJsonState, writeJsonState } from './localFile'
import type { StoreSnapshot } from './mlAnalytics'
import type { CampaignSummaryRow, SalesLine } from './mlParsers'
import { stockRows } from './stock'
import type { StockMap } from './brandAllocation'

/** Fila única do que fazer, com o valor de cada ação na mesma medida (docs/contracts/action_queue.md). */
export const QUEUE_RULES = {
  /** Horizonte único: quanto custa deixar a ação para daqui a 14 dias. */
  horizon_days: 14,
  /** Janela da margem de cada produto e janela do prejuízo por venda. */
  margin_days: 90, loss_days: 28, loss_min_units: 3,
  /** Abaixo deste valor em 14 dias a ação não paga a atenção que pede. */
  min_value: 20,
  /** Prejuízo de anúncio em Ads: só entra se nem 95% de sorte explicaria. */
  loss_z: 1.645, problem_chance: 0.01,
  /** Ação dispensada volta depois deste prazo; medição pede este mínimo de unidades nos dois lados. */
  skip_days: 28, measure_min_units: 10,
  /** Regras da pessoa. */
  rule_few_orders: 10, max_rules: 20,
} as const

export type ActionKind = 'estoque' | 'parado' | 'campanha' | 'anuncio' | 'margem' | 'problema' | 'verba'
export const KIND_LABEL: Record<ActionKind, string> = { estoque: 'Estoque', parado: 'Parou de vender', campanha: 'Campanha', anuncio: 'Anúncio em Ads', margem: 'Preço e custo', problema: 'Pós-venda', verba: 'Verba por marca' }
type Basis = 'margem' | 'media' | 'repasse'
type Target = { type: 'sku' | 'anuncio' | 'campanha' | 'marca'; id: string }
type Item = {
  key: string; kind: ActionKind; title: string; target: Target; label: string
  /** Resultado em jogo nos próximos 14 dias; nulo quando não há como estimar. */
  value: number | null; bound: 'ate' | 'perto' | 'pelo_menos'; basis: Basis | null; value_note: string
  proof: string[]; how: string[]; caution: string | null; measured_by: string; screen: string
  can_register: boolean; change: { kind: 'orcamento' | 'roas'; label: string; from: string; to: string } | null
  /** Desempate de quem não tem valor: dinheiro que passa por ali em 14 dias. */
  at_stake: number; saves: number; starts_in: number
}

// --- Registro: o que foi feito, o que foi dispensado e as regras. Só acrescenta. ---
type Entry = { id: string; key: string; kind: ActionKind; state: 'feita' | 'dispensada'; title: string; target: Target; day: string; start_on: string; note: string | null; value: number | null; saves: number; created_at: string; canceled_at?: string }
export type RuleMetric = 'roas_min' | 'order_cost_max' | 'budget_use_max' | 'spend_max'
type Rule = { id: string; metric: RuleMetric; limit: number; campaign: string | null; created_at: string; canceled_at?: string }
type Ledger = { entries: Entry[]; rules: Rule[] }
const FILE = process.env.ACTION_QUEUE_FILE ?? path.resolve(process.cwd(), 'data/action-queue.json')
let ledger: Ledger | null = null
const book = (): Ledger => {
  if (ledger) return ledger
  const raw = readJsonState(FILE)
  return (ledger = { entries: Array.isArray(raw?.entries) ? (raw.entries as Entry[]) : [], rules: Array.isArray(raw?.rules) ? (raw.rules as Rule[]) : [] })
}
const persist = () => writeJsonState(FILE, { version: 1, ...book() })
const now = () => new Date().toISOString()
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v
const noteOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null)

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const pt = (n: number, places = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const brDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const some = (n: number, one: string, many: string) => `${pt(n)} ${n === 1 ? one : many}`
/** Nome curto para caber no título, cortado entre palavras. */
const short = (t: string | null, id: string, max = 52) => { const s = (t ?? id).trim(); return s.length <= max ? s : `${s.slice(0, s.lastIndexOf(' ', max) > 20 ? s.lastIndexOf(' ', max) : max)}…` }
/** Maior número de pedidos compatível com o observado (limite superior de Poisson, Wilson-Hilferty). */
export const poissonUpper = (n: number, z: number) => (n + 1) * (1 - 1 / (9 * (n + 1)) + z / (3 * Math.sqrt(n + 1))) ** 3
/** Chance de ver `k` ou mais casos quando o esperado é `mean`. */
export function poissonTail(k: number, mean: number): number {
  let term = Math.exp(-mean); let below = 0
  for (let i = 0; i < k; i++) { below += term; term *= mean / (i + 1) }
  return Math.max(0, 1 - below)
}

type Data = StoreSnapshot & CostData
type Plan = { status: string; reason?: string; data_as_of?: string; new_sales_pct?: string; campaigns?: PlanCampaign[]; adjustments?: PlanAdjustment[] }
type PlanCampaign = {
  campaign: string; group: string; code: string; title: string; reason: string; wave: number | null; checks: string[]; how: string[]; floor_roas: string | null; budget: string | null
  change: { kind: 'orcamento' | 'roas'; label: string; from: string; to: string; extra_spend?: string | null; extra_revenue?: string | null } | null
  current: { spend: string; spend_day: string | null; attributed_revenue: string } | null
}
type PlanAdjustment = { id: string; campaign: string; kind_label: string; from: string | null; to: string | null; effective_date: string; measure: { verdict: string; message: string; ready_on: string; revenue_delta: string | null; spend_delta: string | null } | null }
type Allocation = { status: string; brand?: string; brands?: Array<{ brand: string; roas: string | null }>; roles?: Array<{ id: string; listings: number; now: string; amount: string }>; evidence?: { signals: Array<{ id: string; verdict: string; results: Array<{ low: string } | null> }> } }
type Problems = { status: string; period?: { from: string; to: string }; totals?: { rate_pct: string | null }; causes?: Array<{ label: string; action: string }>; products?: Array<{ title: string; listing_ids: string[]; matched_orders: number; orders: number; min_rate_pct: string | null; main_cause: string }> }
type Stopped = { rows: Array<{ listing_id: string; title: string | null; sku: string | null; last_sale: string; weekly_revenue: string | null; units_before: number; stock: number | null; stock_known: boolean; in_ads: boolean }>; backtest: { alerts: number; stayed_pct: string | null; others_stayed_pct: string | null } | null }
export type QueueInput = {
  data: Data; asOf: string; today: string; plan: Plan; stock: StockMap; lead: { days: number; informed: boolean }; stopped: Stopped; problems: Problems; allocations: readonly Allocation[]
}

/** Quanto de cada real vendido vira resultado. A fila inteira usa a mesma base: com custo suficiente, a margem; sem ele, o repasse. */
function rates(data: Data, asOf: string) {
  const from = shiftDay(asOf, 1 - QUEUE_RULES.margin_days)
  const bySku = new Map<string, SalesLine[]>()
  const byListing = new Map<string, SalesLine[]>()
  const lines: SalesLine[] = []
  const put = (m: Map<string, SalesLine[]>, k: string, l: SalesLine) => { const list = m.get(k); if (list) list.push(l); else m.set(k, [l]) }
  for (const l of data.salesLines) {
    if (l.order_date < from || l.order_date > asOf || !recognized(l)) continue
    lines.push(l)
    if (l.sku) put(bySku, skuKey(l.sku), l)
    if (l.listing_id) put(byListing, digits(l.listing_id), l)
  }
  const whole = summarize(lines, data.costs)
  const account = whole.covered.contribution !== null && whole.covered.revenue > 0 && (whole.coveragePct ?? 0) >= MIN_ADS_COVERAGE ? whole.covered.contribution / whole.covered.revenue : null
  const payout = whole.revenue > 0 ? whole.payout / whole.revenue : null
  const of = (own: SalesLine[] | undefined): { rate: number; basis: Basis } | null => {
    const s = own && own.length > 0 ? summarize(own, data.costs) : null
    if (account === null) { const rate = s && s.revenue > 0 ? s.payout / s.revenue : payout; return rate === null ? null : { rate, basis: 'repasse' } }
    if (s && s.covered.contribution !== null && s.covered.revenue > 0 && (s.coveragePct ?? 0) >= MIN_ADS_COVERAGE) return { rate: s.covered.contribution / s.covered.revenue, basis: 'margem' }
    return { rate: account, basis: 'media' }
  }
  return { whole, account, payout, bySku, byListing, sku: (key: string) => of(bySku.get(key)), listing: (id: string) => of(byListing.get(id)) }
}
type Rates = ReturnType<typeof rates>
const H = QUEUE_RULES.horizon_days
const listingLabel = (id: string) => `MLB${id}`

function stockItems(input: QueueInput, r: Rates): Item[] {
  const { asOf, lead } = input
  const { rows, from } = stockRows(input.data, { asOf, stock: input.stock, lead })
  const past = commercialDates(from, asOf).map((d) => d.label)
  const next = commercialDates(shiftDay(asOf, 1), shiftDay(asOf, lead.days + 30)).map((d) => d.label)
  const season = past.filter((d) => !next.includes(d))
  return rows.flatMap((s) => {
    if (s.left === null || s.now === null) return []
    // Comprar hoje não evita a falta que já está contratada pelo prazo; evita a que viria a cada dia de espera.
    const idle = Math.min(H, Math.max(0, lead.days + H - s.left))
    const m = r.sku(s.key)
    if (idle <= 0 || !m) return []
    return [{
      key: `estoque:${s.key}`, kind: 'estoque' as const, title: `Repor ${short(s.title, s.sku)}`, target: { type: 'sku' as const, id: s.key }, label: s.sku,
      value: s.daily * idle * m.rate, bound: 'ate' as const, basis: m.basis, value_note: `Esperar 14 dias para comprar custa ${some(Math.round(idle), 'dia', 'dias')} a mais sem vender, a ${brl(s.daily)} por dia.`,
      proof: [`Vendeu ${some(s.units, 'unidade', 'unidades')} em 28 dias, ${brl(s.revenue)}.`, s.now === 0 ? 'O estoque informado está zerado.' : `${s.now === 1 ? 'Resta 1 unidade' : `Restam ${pt(s.now)} unidades`}: ${some(Math.floor(s.left), 'dia', 'dias')} no ritmo atual, e a reposição leva ${lead.days}.`],
      how: [`Compre ${some(s.buy ?? 0, 'unidade', 'unidades')}: cobre a espera e mais 30 dias.`, 'Quando a mercadoria chegar, informe a nova contagem em Estoque e ruptura.'],
      caution: season.length > 0 ? `O ritmo inclui ${season.join(' e ')}: compre menos se o produto depende da data.` : lead.informed ? null : `O prazo de ${lead.days} dias é suposição do app: informe o seu em Estoque e ruptura.`,
      measured_by: `Venda nos 14 dias depois da chegada, contra os 14 antes da compra.`, screen: 'stock', can_register: true, change: null, at_stake: s.daily * H, saves: 0, starts_in: lead.days,
    }]
  })
}

function stoppedItems(input: QueueInput, r: Rates, skip: ReadonlySet<string>): Item[] {
  const b = input.stopped.backtest
  return input.stopped.rows.flatMap((s) => {
    // Sem estoque, a causa já é conhecida e a ação é repor.
    if (s.sku && skip.has(`estoque:${skuKey(s.sku)}`)) return []
    const id = digits(s.listing_id)
    const m = r.listing(id)
    const revenue = (Number(s.weekly_revenue) / 7) * H
    if (!m) return []
    return [{
      key: `parado:${id}`, kind: 'parado' as const, title: `Descobrir por que parou: ${short(s.title, s.listing_id)}`, target: { type: 'anuncio' as const, id }, label: s.listing_id,
      value: revenue * m.rate, bound: 'ate' as const, basis: m.basis, value_note: `Vendia ${brl(Number(s.weekly_revenue))} por semana. O valor supõe voltar ao ritmo de antes.`,
      proof: [`${some(s.units_before, 'unidade', 'unidades')} em quatro semanas e nenhuma na última. Última venda em ${brDay(s.last_sale)}.`, ...(b?.stayed_pct ? [`No histórico da conta, ${pt(Number(b.stayed_pct))}% dos ${b.alerts} casos iguais seguiram quase parados, contra ${pt(Number(b.others_stayed_pct))}% dos demais.`] : [])],
      how: [s.stock_known ? `Há ${some(s.stock ?? 0, 'unidade', 'unidades')} em estoque. Veja no Mercado Livre se o anúncio está ativo.` : 'Veja no Mercado Livre se o anúncio está ativo e com estoque.', 'Compare preço e prazo com os três primeiros da busca.', ...(s.in_ads ? ['Ele estava em Ads neste mês: confira se saiu da campanha.'] : [])],
      caution: 'Produto de época para de vender sozinho: nesse caso, dispense.', measured_by: 'Venda nos 14 dias depois, contra os 14 antes.', screen: 'sales-listings', can_register: true, change: null, at_stake: revenue, saves: 0, starts_in: 0,
    }]
  })
}

function campaignItems(input: QueueInput, r: Rates, kept: number): Item[] {
  const paid = kept * (Number(input.plan.new_sales_pct ?? 100) / 100)
  return (input.plan.campaigns ?? []).filter((c) => c.group === 'ajustar' && c.wave === 1 && c.current).map((c) => {
    const floor = c.floor_roas === null ? null : Number(c.floor_roas)
    const general = r.account ?? r.payout
    // Ganho estimado usa a base da fila inteira; prejuízo já é conta fechada com a margem da própria campanha.
    const own = floor !== null && r.account !== null
    const rate = own ? 1 / floor : general === null ? null : general * paid
    let basis: Basis = own ? 'margem' : r.account !== null ? 'media' : 'repasse'
    const spend = Number(c.current!.spend)
    const extra = c.change?.extra_spend && c.change.extra_revenue ? { spend: Number(c.change.extra_spend), revenue: Number(c.change.extra_revenue) } : null
    const undo = c.code === 'desfazer' ? input.plan.adjustments?.find((a) => a.campaign === c.campaign && a.measure?.verdict === 'nao_valeu')?.measure : null
    const loss = floor === null ? 0 : spend - Number(c.current!.attributed_revenue) / floor
    const daily = Math.min(Number(c.current!.spend_day ?? 0), Number(c.budget ?? Infinity))
    const cut = c.change?.kind === 'orcamento' && Number(c.change.to) < daily ? 1 - Number(c.change.to) / daily : c.change === null ? 1 : 0
    let value: number | null = null
    let bound: Item['bound'] = 'perto'
    let note = 'Sem valor: a conta ainda não tem mudança de meta medida para estimar quanto a venda cresce.'
    if (extra && extra.spend === 0) note = 'Sem valor: ela não perde impressões por orçamento, então o limite maior pode não trazer venda.'
    else if (extra && rate !== null) {
      value = extra.revenue * rate - extra.spend; bound = 'ate'
      note = `Até ${brl(extra.revenue)} de venda a mais por Ads, com ${brl(extra.spend)} a mais de gasto, se o ROAS se mantiver.`
    } else if (undo?.revenue_delta && undo.spend_delta && rate !== null) {
      value = Number(undo.spend_delta) - Number(undo.revenue_delta) * rate
      note = 'O que o último ajuste tirou do resultado em 14 dias, já descontado o ritmo das outras campanhas.'
    } else if (loss > 0 && cut > 0) {
      value = loss * cut; basis = 'margem'
      note = `A campanha perdeu ${brl(loss)} em 14 dias${cut < 1 ? `; o corte segura ${pt(cut * 100)}% disso` : ''}.`
    } else if (c.change?.kind === 'orcamento') note = 'Sem valor: o corte protege a margem que você pediu, mas a campanha não dá prejuízo.'
    if (value !== null && value <= 0) {
      value = null; note = 'Sem valor: na margem atual, o ganho estimado não cobre o gasto a mais.'
    }
    return {
      key: `campanha:${c.campaign}`, kind: 'campanha' as const, title: `${c.title}: ${c.campaign}`, target: { type: 'campanha' as const, id: c.campaign }, label: c.campaign, value, bound, basis: value === null ? null : basis, value_note: note,
      proof: [c.reason], how: c.how.slice(0, 1), caution: c.checks[0] ?? null, measured_by: 'Plano de ajustes: 14 dias depois contra 14 antes, descontando as campanhas que não mudaram.', screen: 'ads-diagnosis',
      can_register: c.change !== null, change: c.change && { kind: c.change.kind, label: c.change.label, from: c.change.from, to: c.change.to }, at_stake: spend, saves: 0, starts_in: 0,
    }
  })
}

/** Anúncio que perde dinheiro em Ads mesmo no melhor caso compatível com os pedidos observados. */
function adItems(input: QueueInput, r: Rates, margins: ReturnType<typeof adsMargins>): Item[] {
  const rows = input.data.adsRows.filter((a) => a.period_end <= input.asOf)
  const last = rows.reduce((m, a) => (a.period_end > m ? a.period_end : m), '')
  if (!last) return []
  const from = shiftDay(last, 1 - QUEUE_RULES.margin_days)
  type Acc = { title: string | null; campaign: string; spend: number; revenue: number; orders: number; clicks: number; live: boolean }
  const by = new Map<string, Acc>()
  const days = new Map<string, number>()
  for (const a of rows) {
    if (a.period_start < shiftDay(from, -2)) continue
    days.set(`${a.period_start}_${a.period_end}`, Math.round((Date.parse(a.period_end) - Date.parse(a.period_start)) / 86_400_000) + 1)
    const id = digits(a.ad_id)
    const e = by.get(id) ?? { title: null, campaign: a.campaign, spend: 0, revenue: 0, orders: 0, clicks: 0, live: false }
    e.spend += a.spend; e.revenue += a.attributed_revenue; e.orders += a.total_orders; e.clicks += a.clicks; e.title = a.title ?? e.title
    if (a.period_end === last && a.spend > 0) { e.live = true; e.campaign = a.campaign }
    by.set(id, e)
  }
  const span = [...days.values()].reduce((t, d) => t + d, 0)
  const paid = Number(input.plan.new_sales_pct ?? 100) / 100
  return [...by].flatMap(([id, e]) => {
    if (!e.live || e.spend <= 0) return []
    const sold = r.byListing.get(id) ?? []
    const orders = new Set(sold.map((l) => l.order_number)).size
    const ticket = e.orders > 0 ? e.revenue / e.orders : orders > 0 ? sold.reduce((t, l) => t + (l.line_amount ?? 0), 0) / orders : null
    const own = margins.listings.get(id)
    // Sem o custo do produto, o repasse é o teto da margem: se nem ele paga o clique, o prejuízo é certo.
    const s = sold.length > 0 ? summarize(sold, input.data.costs) : r.whole
    const rate = own ? (own.breakEven / 100) * paid : s.revenue > 0 ? (s.payout / s.revenue) * margins.kept * paid : null
    if (ticket === null || rate === null) return []
    const best = poissonUpper(e.orders, QUEUE_RULES.loss_z)
    const loss = e.spend - Math.max(0, best * ticket * rate)
    if (loss <= 0) return []
    const spend14 = (e.spend / span) * H
    return [{
      key: `anuncio:${id}`, kind: 'anuncio' as const, title: `Tirar dos Ads: ${short(e.title ?? sold.at(-1)?.title ?? null, listingLabel(id))}`, target: { type: 'anuncio' as const, id }, label: listingLabel(id),
      value: (loss / span) * H, bound: 'pelo_menos' as const, basis: own ? 'margem' as const : 'repasse' as const, value_note: `Perda mínima no ritmo de ${span} dias; a observada é ${brl(((e.spend - e.revenue * Math.max(0, rate)) / span) * H)}.`,
      proof: [`Gastou ${brl(e.spend)} em ${pt(e.clicks)} cliques e vendeu ${some(e.orders, 'pedido', 'pedidos')}. Mesmo com sorte de sobra (${pt(best, 1)} pedidos) não pagaria o clique${own ? '' : ', antes até do custo do produto'}.`],
      how: [`Em ${e.campaign}, pause este anúncio.`, 'Se quiser mantê-lo, corrija antes o que segura a conversão: preço, foto, prazo e avaliações.'], caution: null,
      measured_by: 'Resultado do anúncio nos 14 dias depois contra os 14 antes, somado o gasto que deixou de existir.', screen: 'ads-ready', can_register: true, change: null, at_stake: spend14, saves: spend14, starts_in: 0,
    }]
  })
}

function marginItems(input: QueueInput, r: Rates): Item[] {
  const from = shiftDay(input.asOf, 1 - QUEUE_RULES.loss_days)
  return [...r.bySku].flatMap(([key, all]) => {
    const lines = all.filter((l) => l.order_date >= from)
    const s = summarize(lines, input.data.costs)
    if (s.contribution === null || (s.estimatedPct ?? 0) > 0 || s.units < QUEUE_RULES.loss_min_units || s.contribution >= 0 || s.revenue <= 0) return []
    const loss = -s.contribution
    const keeps = 1 - (s.fees + (s.tax ?? 0)) / s.revenue
    const title = lines.at(-1)?.title ?? null
    return [{
      key: `margem:${key}`, kind: 'margem' as const, title: `Subir o preço ou baixar o custo: ${short(title, key)}`, target: { type: 'sku' as const, id: key }, label: lines[0].sku ?? key,
      value: (loss / QUEUE_RULES.loss_days) * H, bound: 'perto' as const, basis: 'margem' as const, value_note: `Perdeu ${brl(loss)} em 28 dias, antes dos Ads.`,
      proof: [`${some(s.units, 'unidade vendida', 'unidades vendidas')} por ${brl(s.revenue)}: ficaram ${brl(s.payout)} do Mercado Livre, contra ${brl((s.goods ?? 0) + s.extras)} de custo e ${brl(s.tax ?? 0)} de imposto.`],
      how: [keeps > 0 ? `Para empatar, o preço precisa subir ${pt((loss / keeps / s.revenue) * 100, 1)}%, vendendo a mesma quantidade.` : 'Nenhum preço resolve com a tarifa e o imposto atuais: reveja o custo ou encerre o anúncio.', 'Simule tarifa e frete na Calculadora de preço antes de mudar.'],
      caution: 'Confira o custo cadastrado antes: erro de unidade ou de kit gera falso prejuízo.', measured_by: 'Resultado do produto nos 14 dias depois contra os 14 antes.', screen: 'calculator', can_register: true, change: null, at_stake: (s.revenue / 28) * H, saves: 0, starts_in: 0,
    }]
  })
}

function problemItems(input: QueueInput, r: Rates): Item[] {
  const p = input.problems
  const rate = p.totals?.rate_pct ? Number(p.totals.rate_pct) / 100 : null
  if (p.status !== 'ok' || !p.period || rate === null) return []
  const { from, to } = p.period
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  return (p.products ?? []).flatMap((x) => {
    const expected = x.orders * rate
    if (x.matched_orders < 3 || x.matched_orders <= expected || poissonTail(x.matched_orders, expected) >= QUEUE_RULES.problem_chance) return []
    const ids = new Set(x.listing_ids.map(digits))
    const sold = input.data.salesLines.filter((l) => l.listing_id && ids.has(digits(l.listing_id)) && l.order_date >= from && l.order_date <= to)
    const m = r.listing([...ids][0])
    const orders = new Set(sold.map((l) => l.order_number)).size
    if (orders === 0 || !m) return []
    const ticket = sold.reduce((t, l) => t + (l.line_amount ?? 0), 0) / orders
    const cause = p.causes?.find((c) => c.label === x.main_cause)
    const revenue = ((x.matched_orders - expected) / days) * H * ticket
    return [{
      key: `problema:${[...ids].sort()[0]}`, kind: 'problema' as const, title: `Reduzir problemas: ${short(x.title, x.listing_ids[0])}`, target: { type: 'anuncio' as const, id: [...ids].sort()[0] }, label: x.listing_ids[0],
      value: revenue * m.rate, bound: 'ate' as const, basis: m.basis, value_note: `Vendas perdidas acima do normal da conta, a ${brl(ticket)} por pedido, se a taxa voltar à média.`,
      proof: [`${x.matched_orders} de ${x.orders} pedidos com problema (${pt((x.matched_orders / x.orders) * 100)}%), contra ${pt(rate * 100, 1)}% da conta. Motivo mais comum: ${x.main_cause.toLowerCase()}.`],
      how: [cause?.action ?? 'Leia as reclamações do anúncio e procure o motivo que se repete.'], caution: null,
      measured_by: 'Taxa de problemas em Cancelamentos. Leva meses para juntar casos suficientes.', screen: 'sales-cancel', can_register: true, change: null, at_stake: revenue, saves: 0, starts_in: 0,
    }]
  })
}

/** Só a parte provada: anúncio que já vende sem Ads rendeu mais que a média da marca nos dois testes. */
function budgetItems(input: QueueInput, r: Rates, kept: number): Item[] {
  const paid = kept * (Number(input.plan.new_sales_pct ?? 100) / 100)
  const general = r.account ?? r.payout
  return input.allocations.flatMap((a) => {
    const signal = a.evidence?.signals.find((s) => s.id === 'organico' && s.verdict === 'melhor')
    const role = a.roles?.find((x) => x.id === 'escalar')
    const roas = Number(a.brands?.find((b) => b.brand === a.brand)?.roas ?? NaN)
    if (a.status !== 'ok' || !a.brand || !signal || !role || !Number.isFinite(roas) || general === null) return []
    const lows = signal.results.flatMap((x) => (x ? [Number(x.low)] : []))
    const edge = Math.min(...lows) - 1
    const moved = ((Number(role.amount) - Number(role.now)) / 30) * H
    if (lows.length === 0 || edge <= 0 || moved <= 0) return []
    return [{
      key: `verba:${a.brand}`, kind: 'verba' as const, title: `Levar verba para quem já vende sozinho: ${a.brand}`, target: { type: 'marca' as const, id: a.brand }, label: a.brand,
      value: moved * roas * edge * general * paid, bound: 'perto' as const, basis: r.account !== null ? 'media' as const : 'repasse' as const, value_note: `Mover ${brl(moved)} em 14 dias, contando só a vantagem mínima medida: ${pt(edge * 100)}% acima do ROAS da marca.`,
      proof: [`${some(role.listings, 'anúncio vende', 'anúncios vendem')} com frequência sem Ads e ${role.listings === 1 ? 'recebe' : 'recebem'} ${brl(Number(role.now))} por mês. Esse critério antecipou retorno maior nos dois períodos testados.`],
      how: ['Em Verba por marca, abra a lista Escalar e siga a verba sugerida.', 'O dinheiro sai dos anúncios da lista Reduzir: a verba total da marca não muda.'], caution: null,
      measured_by: 'Diário de Verba por marca.', screen: 'ads-brand', can_register: false, change: null, at_stake: moved, saves: 0, starts_in: 0,
    }]
  })
}

// --- Medição do que foi feito ---
/** Antes e depois do mesmo tamanho, descontando o que o resto da conta fez no mesmo intervalo. */
export function measureEntry(e: Pick<Entry, 'kind' | 'target' | 'day' | 'start_on' | 'saves'>, data: Data, asOf: string): { verdict: string; message: string; ready_on: string; gain: number | null } {
  const ready_on = shiftDay(e.start_on, H - 1)
  if (e.kind === 'problema') return { verdict: 'sem_medida', message: 'Acompanhe a taxa de problemas em Cancelamentos: em 14 dias não há casos suficientes.', ready_on, gain: null }
  if (asOf < ready_on) return { verdict: 'aguardando', message: `Será medida quando houver vendas até ${brDay(ready_on)}.`, ready_on, gain: null }
  const mine = (l: SalesLine) => (e.target.type === 'sku' ? !!l.sku && skuKey(l.sku) === e.target.id : !!l.listing_id && digits(l.listing_id) === e.target.id)
  const window = (from: string, to: string) => {
    const lines = data.salesLines.filter((l) => l.order_date >= from && l.order_date <= to && recognized(l))
    return { own: summarize(lines.filter(mine), data.costs), rest: lines.reduce((t, l) => (mine(l) ? t : t + (l.line_amount ?? 0)), 0) }
  }
  const before = window(shiftDay(e.day, -H), shiftDay(e.day, -1))
  const after = window(e.start_on, ready_on)
  const ratio = before.rest > 0 && after.rest > 0 ? after.rest / before.rest : 1
  const units = before.own.units + after.own.units
  if (units < QUEUE_RULES.measure_min_units) return { verdict: 'inconclusivo', message: `Só ${some(units, 'unidade', 'unidades')} nos dois períodos: não dá para separar do acaso.`, ready_on, gain: null }
  const known = before.own.contribution !== null && after.own.contribution !== null
  const result = (s: typeof before.own) => (known ? s.contribution! : s.payout)
  const gain = result(after.own) - result(before.own) * ratio + e.saves
  const expected = before.own.units * ratio
  const noise = before.own.units > 0 && after.own.units > 0 ? 1.28 * Math.sqrt(1 / before.own.units + 1 / after.own.units) : 0
  const moved = `${pt(before.own.units)} unidades antes e ${pt(after.own.units)} depois; no resto da conta a venda mudou ${ratio >= 1 ? '+' : '−'}${pt(Math.abs(ratio - 1) * 100)}%.`
  // Preço muda o resultado sem mudar a quantidade: ali a oscilação de unidades não decide.
  if (e.kind !== 'margem' && noise > 0 && Math.abs(Math.log(after.own.units / expected)) < noise) return { verdict: 'inconclusivo', message: `${moved} Está dentro da oscilação normal.`, ready_on, gain: null }
  return { verdict: gain > 0 ? 'valeu' : 'nao_valeu', message: `${moved} Efeito de ${brl(gain)} ${known ? 'no resultado' : 'no que entra do Mercado Livre, antes do custo do produto'}.`, ready_on, gain }
}

// --- Regras da pessoa ---
const x2 = (n: number) => `${pt(n, 2)}x`
export const RULE_METRICS: Record<RuleMetric, { label: string; unit: 'x' | 'R$' | '%'; show: (n: number) => string; read: (w: Window, budget: number | null) => number | null; hit: (v: number, limit: number) => boolean }> = {
  roas_min: { label: 'ROAS abaixo de', unit: 'x', show: x2, read: (w) => w.roas, hit: (v, l) => v < l },
  order_cost_max: { label: 'Custo por pedido acima de', unit: 'R$', show: brl, read: (w) => (w.orders === null ? null : w.orders > 0 ? w.spend / w.orders : w.spend), hit: (v, l) => v > l },
  budget_use_max: { label: 'Uso do limite diário acima de', unit: '%', show: (n) => `${pt(n)}%`, read: (w, budget) => (budget && w.days > 0 ? (w.spend / (budget * w.days)) * 100 : null), hit: (v, l) => v > l },
  spend_max: { label: 'Gasto em 14 dias acima de', unit: 'R$', show: brl, read: (w) => w.spend, hit: (v, l) => v > l },
}
const activeRules = () => book().rules.filter((r) => !r.canceled_at)

export function saveRule(body: Record<string, unknown>, campaigns: ReadonlySet<string>): { saved: Rule } {
  const metric = body.metric as RuleMetric
  if (typeof metric !== 'string' || !Object.hasOwn(RULE_METRICS, metric)) throw new Error('Escolha o que a regra vigia.')
  const text = String(body.limit ?? '').trim()
  const limit = Number(/,/.test(text) ? text.replace(/\./g, '').replace(',', '.') : text)
  if (!text || !Number.isFinite(limit) || limit <= 0 || limit > 1_000_000) throw new Error('O limite precisa ser um número maior que zero.')
  const campaign = typeof body.campaign === 'string' && body.campaign.trim() ? body.campaign.trim() : null
  if (campaign && !campaigns.has(campaign)) throw new Error('Campanha não encontrada no relatório importado.')
  const rules = activeRules()
  if (rules.some((r) => r.metric === metric && r.campaign === campaign)) throw new Error('Já existe uma regra igual para este alvo: remova a antiga antes de mudar o limite.')
  if (rules.length >= QUEUE_RULES.max_rules) throw new Error(`O máximo é de ${QUEUE_RULES.max_rules} regras.`)
  const saved: Rule = { id: `regra-${crypto.randomUUID()}`, metric, limit, campaign, created_at: now() }
  book().rules.push(saved)
  persist()
  return { saved }
}
export function cancelRule(id: string): boolean {
  const found = book().rules.find((r) => r.id === id && !r.canceled_at)
  if (!found) return false
  found.canceled_at = now()
  persist()
  return true
}

/** Confere cada regra no ciclo atual e conta quantas vezes ela teria disparado nos ciclos passados. */
function checkRules(source: readonly CampaignSummaryRow[], plan: Plan) {
  const rows = dedupe(source)
  const end = plan.data_as_of ?? rows.reduce((m, r) => (r.week_to > m ? r.week_to : m), '')
  const by = new Map<string, CampaignSummaryRow[]>()
  for (const r of rows) by.set(r.campaign, [...(by.get(r.campaign) ?? []), r])
  const first = rows.reduce((m, r) => (r.week_from < m ? r.week_from : m), end)
  const cycles: Array<{ from: string; to: string }> = []
  for (let to = end; to && shiftDay(to, 1 - H) >= first; to = shiftDay(to, -H)) cycles.push({ from: shiftDay(to, 1 - H), to })
  const advice = new Map((plan.campaigns ?? []).map((c) => [c.campaign, c]))
  return activeRules().map((rule) => {
    const M = RULE_METRICS[rule.metric]
    const test = (c: { from: string; to: string }) => [...by].flatMap(([campaign, own]) => {
      if (rule.campaign && campaign !== rule.campaign) return []
      const w = windowOf(own, c.from, c.to)
      if (w.spend <= 0) return []
      const value = M.read(w, own.at(-1)!.daily_budget)
      return value === null ? [] : [{ campaign, value, orders: w.orders, hit: M.hit(value, rule.limit) }]
    })
    const current = cycles[0] ? test(cycles[0]) : []
    const past = cycles.slice(1).flatMap(test)
    return {
      id: rule.id, metric: rule.metric, label: `${M.label} ${M.show(rule.limit)}`, campaign: rule.campaign, limit: m2(rule.limit), checked: current.length,
      fired: current.filter((c) => c.hit).map((c) => ({ campaign: c.campaign, value: M.show(c.value), few_orders: c.orders !== null && c.orders < QUEUE_RULES.rule_few_orders, advice: advice.get(c.campaign)?.title ?? null })),
      history: { cycles: Math.max(0, cycles.length - 1), checks: past.length, fired: past.filter((c) => c.hit).length },
    }
  })
}

// --- A fila ---
const BASIS_NOTE = {
  margem: 'Valores em resultado antes dos custos fixos: venda menos tarifas, frete, imposto e custo do produto. Produto sem custo usa a margem média da conta.',
  repasse: 'Falta custo ou imposto para calcular o resultado. Até lá, o valor é o que entra do Mercado Livre depois de tarifas e frete, sem descontar o produto. A ordem pode mudar quando o custo entrar.',
}

function collect(input: QueueInput) {
  const r = rates(input.data, input.asOf)
  const margins = adsMargins(input.data)
  const stock = stockItems(input, r)
  const all = [...stock, ...stoppedItems(input, r, new Set(stock.map((i) => i.key))), ...campaignItems(input, r, margins.kept), ...adItems(input, r, margins), ...marginItems(input, r), ...problemItems(input, r), ...budgetItems(input, r, margins.kept)]
  const worth = all.filter((i) => i.value === null || i.value >= QUEUE_RULES.min_value)
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || b.at_stake - a.at_stake || a.key.localeCompare(b.key))
  return { r, worth, small: all.filter((i) => i.value !== null && i.value > 0 && i.value < QUEUE_RULES.min_value).length }
}

const live = () => book().entries.filter((e) => !e.canceled_at)
const hides = (e: Entry, asOf: string, today: string) => (e.state === 'dispensada' ? today < shiftDay(e.day, QUEUE_RULES.skip_days) : asOf < shiftDay(e.start_on, H - 1))

export function buildActionQueue(input: QueueInput, opts: { kind?: string; page?: number; pageSize?: number } = {}): Record<string, unknown> {
  const calculated_at = now()
  if (input.data.salesLines.length === 0) return { status: 'unavailable', reason: 'Importe a planilha de Vendas: é dela que sai o valor de cada ação.', calculated_at }
  const { r, worth, small } = collect(input)
  const entries = live()
  const hidden = new Set(entries.filter((e) => hides(e, input.asOf, input.today)).map((e) => e.key))
  const open = worth.filter((i) => !hidden.has(i.key))
  const rules = checkRules(input.data.campaignSummaryRows, input.plan)
  const shown = open.filter((i) => !opts.kind || opts.kind === 'todas' || i.kind === opts.kind)
  const pageSize = Math.min(50, Math.max(1, opts.pageSize ?? 10))
  const page = Math.min(Math.max(1, opts.page ?? 1), Math.max(1, Math.ceil(shown.length / pageSize)))
  const top = open[0]?.value ?? null
  const bySku = stockRows(input.data, { asOf: input.asOf, stock: input.stock, lead: input.lead }).rows
  const sold = bySku.reduce((t, s) => t + s.revenue, 0)
  const counted = sold > 0 ? (bySku.reduce((t, s) => t + (s.now === null ? 0 : s.revenue), 0) / sold) * 100 : 0
  const missing = r.whole.revenue > 0 ? 100 - (r.whole.coveragePct ?? 0) : 0
  const done = entries.filter((e) => e.state === 'feita').map((e) => ({ id: e.id, source: 'fila' as const, title: e.title, day: e.day, note: e.note, expected: m2(e.value), ...measureEntry(e, input.data, input.asOf) }))
  const tuned = (input.plan.adjustments ?? []).filter((a) => a.effective_date > shiftDay(input.asOf, -90)).map((a) => ({
    id: a.id, source: 'plano' as const, title: `${a.kind_label}: ${a.campaign}`, day: a.effective_date, note: null, expected: null, verdict: a.measure?.verdict ?? 'sem_dados', message: a.measure?.message ?? 'Sem dados para medir.', ready_on: a.measure?.ready_on ?? null, gain: null,
  }))
  const BOUND = { ate: 'até', perto: 'cerca de', pelo_menos: 'pelo menos' }
  return {
    status: 'ok', calculated_at, data_as_of: input.asOf, currency_code: 'BRL', rules_used: QUEUE_RULES, basis: r.account !== null ? 'margem' : 'repasse', basis_note: BASIS_NOTE[r.account !== null ? 'margem' : 'repasse'],
    headline: open.length === 0 ? 'Nada pede ação agora.' : top === null ? `${some(open.length, 'ação', 'ações')} para fazer, ainda sem valor estimado.` : `A primeira da fila vale ${BOUND[open[0].bound]} ${brl(top)} em 14 dias.`,
    kinds: (Object.keys(KIND_LABEL) as ActionKind[]).map((k) => ({ id: k, label: KIND_LABEL[k], count: open.filter((i) => i.kind === k).length })).filter((k) => k.count > 0),
    items: shown.slice((page - 1) * pageSize, page * pageSize).map((i) => {
      const last = entries.filter((e) => e.key === i.key).at(-1)
      const past = last?.state === 'feita' ? measureEntry(last, input.data, input.asOf) : null
      return {
        key: i.key, kind: i.kind, kind_label: KIND_LABEL[i.kind], title: i.title, label: i.label, value: m2(i.value), bound: i.bound, basis: i.basis, value_note: i.value_note, proof: i.proof, how: i.how, caution: i.caution, measured_by: i.measured_by,
        screen: i.screen, can_register: i.can_register, change: i.change, bar_pct: i.value === null || !top ? null : Math.max(2, Math.round((i.value / top) * 100)),
        rules: i.kind === 'campanha' ? rules.filter((q) => q.fired.some((f) => f.campaign === i.label)).map((q) => q.label) : [],
        previous: last ? { day: last.day, message: past ? past.message : 'Você dispensou esta ação.' } : null,
      }
    }),
    page, page_size: pageSize, filtered_total: shown.length, total: open.length, has_more: page * pageSize < shown.length, small, dismissed: entries.filter((e) => e.state === 'dispensada' && hides(e, input.asOf, input.today)).map((e) => ({ id: e.id, title: e.title, day: e.day, note: e.note, back_on: shiftDay(e.day, QUEUE_RULES.skip_days) })),
    done: [...done, ...tuned].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 50).map((d) => ({ ...d, gain: m2(d.gain) })),
    measured_gain: done.some((d) => d.gain !== null) ? m2(done.reduce((t, d) => t + (d.gain ?? 0), 0)) : null,
    gaps: [
      ...(missing > 0.5 ? [{ id: 'custo', text: `Falta o custo de produtos que somam ${pt(missing)}% da venda.`, screen: 'costs' }] : []),
      ...(r.whole.tax === null ? [{ id: 'imposto', text: 'Falta a alíquota de imposto: sem ela não há resultado, só repasse.', screen: 'costs' }] : []),
      ...(counted < 99.5 ? [{ id: 'estoque', text: `${counted < 0.5 ? 'Nenhum produto tem estoque informado: a fila não enxerga ruptura.' : `Só ${pt(counted)}% da venda tem estoque informado: a fila não enxerga ruptura no resto.`}`, screen: 'stock' }] : []),
      ...(input.plan.status !== 'ok' ? [{ id: 'campanhas', text: input.plan.reason ?? 'Falta o relatório de Campanhas.', screen: 'import' }] : []),
    ],
    rules, rule_metrics: (Object.keys(RULE_METRICS) as RuleMetric[]).map((k) => ({ id: k, label: RULE_METRICS[k].label, unit: RULE_METRICS[k].unit })), campaigns: (input.plan.campaigns ?? []).map((c) => c.campaign),
  }
}

/** Marca como feita ou dispensada uma ação que está na fila agora. Mudança de campanha vai para o Plano de ajustes, que já a mede. */
export function decideAction(input: QueueInput, body: Record<string, unknown>): Record<string, unknown> {
  const item = collect(input).worth.find((i) => i.key === body.key)
  if (!item) throw new Error('Esta ação não está mais na fila: atualize a tela.')
  const state = body.state
  if (state !== 'feita' && state !== 'dispensada') throw new Error('Diga se a ação foi feita ou dispensada.')
  const day = state === 'dispensada' ? input.today : body.day
  if (!isDay(day)) throw new Error('Informe a data em que você fez.')
  if (day > input.today) throw new Error('A data não pode ser no futuro.')
  if (state === 'feita' && !item.can_register) throw new Error('Esta ação é registrada na tela dela.')
  if (state === 'feita' && item.change) {
    return { saved_in: 'plano', ...saveAdjustment({ campaign: item.target.id, kind: item.change.kind, from: item.change.from, to: body.to ?? item.change.to, effective_date: day, note: body.note, rule: 'fila' }) }
  }
  const saved: Entry = { id: `acao-${crypto.randomUUID()}`, key: item.key, kind: item.kind, state, title: item.title, target: item.target, day, start_on: shiftDay(day, item.starts_in), note: noteOf(body.note), value: item.value, saves: item.saves, created_at: now() }
  book().entries.push(saved)
  persist()
  return { saved_in: 'fila', saved }
}
export function undoAction(id: string): boolean {
  const found = book().entries.find((e) => e.id === id && !e.canceled_at)
  if (!found) return false
  found.canceled_at = now()
  persist()
  return true
}
