import path from 'node:path'
import { accountAds, periodFits } from './adsPeriods'
import { readJsonState, writeJsonState } from './localFile'
import type { StoreSnapshot } from './mlAnalytics'
import { startTarget } from './roasGoal'
import type { ListingPerfRow, SaleProblemRow, SalesLine } from './mlParsers'

const money = (n: number) => n.toFixed(2)
const pct = (num: number, den: number): string | null => (den > 0 ? ((num / den) * 100).toFixed(2) : null)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pt = (n: number, places = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const lost = (l: SalesLine) => l.status_norm === 'cancelada' || l.status_norm === 'devolvida'
const inRange = (day: string, from?: string | null, to?: string | null) => (!from || day >= from) && (!to || day <= to)

// --- ROAS mínimo por venda (docs/contracts/minimum_roas.md) ---

const LABELS: Record<string, string> = {
  sale_price: 'preço de venda', product_cost: 'custo do produto', commission_percent: 'comissão',
  freight_cost: 'frete', tax_percent: 'imposto', other_costs: 'outros custos',
}
/** Folga, em pontos de margem, abaixo da qual a situação deixa de ser "Lucro" e vira "No limite". */
const LIMIT_POINTS = 5

export function minimumRoas(body: Record<string, unknown>): Record<string, unknown> {
  const read = (key: string, max?: number): number | null => {
    const raw = body[key]
    if (raw === null || raw === undefined || raw === '') return null
    const n = Number(String(raw).replace(',', '.'))
    if (!Number.isFinite(n) || n < 0 || (max !== undefined && n > max)) throw new Error(`Valor inválido em ${LABELS[key] ?? key}.`)
    return n
  }
  const price = read('sale_price')
  const cost = read('product_cost')
  const feePct = read('commission_percent', 100)
  const freight = read('freight_cost')
  const taxPct = read('tax_percent', 100)
  const other = read('other_costs')
  const fixedFee = read('fixed_fee')
  const wanted = read('desired_profit_percent', 100)
  const actualRoas = read('actual_roas')

  const usable = price !== null && price > 0 ? price : null
  const fee = usable !== null && feePct !== null ? (usable * feePct) / 100 : null
  const tax = usable !== null && taxPct !== null ? (usable * taxPct) / 100 : null
  const parts: Array<[string, string, number | null]> = [
    ['product_cost', 'Custo do produto', cost], ['commission_percent', 'Comissão', fee], ['freight_cost', 'Frete', freight],
    ['tax_percent', 'Imposto', tax], ['other_costs', 'Outros custos', other],
  ]
  const missing = [...(usable === null ? ['sale_price'] : []), ...parts.filter(([, , v]) => v === null).map(([id]) => id)]
  const ok = missing.length === 0 && usable !== null
  const costs = ok ? parts.reduce((s, [, , v]) => s + v!, 0) + (fixedFee ?? 0) : null
  const left = ok ? usable - costs! : null
  const margin = left !== null ? (left / usable!) * 100 : null
  const minRoas = left !== null && left > 0 ? usable! / left : null
  const actualAcos = actualRoas !== null && actualRoas > 0 ? 100 / actualRoas : null
  const targetAcos = margin !== null && wanted !== null ? Math.max(margin - wanted, 0) : null
  const situation = margin === null || actualAcos === null ? 'unavailable'
    : actualAcos > margin ? 'loss' : actualAcos > margin - LIMIT_POINTS ? 'limit' : 'profit'
  const verdict = minRoas === null || actualRoas === null ? (left !== null && left <= 0 && actualRoas !== null ? 'below_minimum' : 'unavailable')
    : Math.abs(actualRoas - minRoas) < 0.005 ? 'at_minimum' : actualRoas > minRoas ? 'above_minimum' : 'below_minimum'
  const start = targetAcos === 0 ? null : startTarget(minRoas, targetAcos === null ? null : 100 / targetAcos)
  const s = (v: number | null, places = 2) => (v === null ? null : v.toFixed(places))
  return {
    status: ok ? 'ok' : 'unavailable',
    minimum_roas_status: !ok ? 'unavailable' : left! > 0 ? 'ok' : 'no_space',
    verdict_vs_actual: verdict,
    value_origin: 'scenario_user_declared',
    currency_code: 'BRL',
    calculated_at: new Date().toISOString(),
    inputs: {
      sale_price: s(price), product_cost: s(cost), platform_fee_percent: s(feePct), freight_cost: s(freight),
      tax_rate_percent: s(taxPct), other_costs: s(other), actual_roas: s(actualRoas),
    },
    breakdown: [
      { id: 'sale_price', label: 'Preço de venda', amount: s(usable), direction: 'in', status: usable === null ? 'unavailable' : 'ok' },
      ...parts.map(([id, label, v]) => ({ id, label, amount: s(v), direction: 'out', status: v === null ? 'unavailable' : 'ok' })),
      ...(fixedFee ? [{ id: 'fixed_fee', label: 'Taxa fixa', amount: s(fixedFee), direction: 'out', status: 'ok' }] : []),
    ],
    results: {
      total_costs_before_ads: s(costs), contribution_before_ads: s(left), margin_before_ads_percent: s(margin), minimum_roas: s(minRoas),
      break_even_acos_percent: margin === null ? null : s(Math.max(margin, 0)), max_spend_per_sale: left === null ? null : s(Math.max(left, 0)), actual_roas: s(actualRoas),
    },
    target: {
      desired_profit_percent: s(wanted),
      acos_percent: s(targetAcos),
      roas: targetAcos !== null && targetAcos > 0 ? s(100 / targetAcos) : null,
      // Campanha nova: um pouco acima do equilíbrio, nunca abaixo do lucro desejado.
      start_roas: start && { from: s(start.from), to: s(start.to) },
      status: targetAcos === null ? 'unavailable' : targetAcos > 0 ? 'ok' : 'target_above_margin',
      situation,
      actual_acos_percent: s(actualAcos),
      result_per_sale: margin !== null && actualAcos !== null ? s((usable! * (margin - actualAcos)) / 100) : null,
    },
    unavailable_components: missing,
    missing_labels: missing.map((id) => LABELS[id]),
    warnings: [],
    formula: {
      minimum_roas: 'preço ÷ (preço − custos antes dos Ads)',
      target_roas: '100 ÷ (margem % − lucro desejado %)',
      situation: `ACOS acima da margem = prejuízo; a menos de ${LIMIT_POINTS} pontos dela = no limite`,
    },
  }
}

// --- Cancelamentos e reclamações (docs/contracts/ml_sale_problems.md) ---

type Cause = { id: string; label: string; owner: 'loja' | 'entrega' | 'comprador' | 'indefinido'; test: RegExp; action: string }
const CAUSES: Cause[] = [
  { id: 'arrependimento', label: 'Comprador se arrependeu', owner: 'comprador', test: /arrepende|nao quis/, action: 'Compare título, fotos e medidas com o que chega: arrependimento alto em um produto costuma ser expectativa errada.' },
  { id: 'diferente', label: 'Diferente do pedido', owner: 'loja', test: /diferente|menos unidades/, action: 'Confira separação e variação no anúncio.' },
  { id: 'danificado', label: 'Chegou danificado', owner: 'loja', test: /danificado|pacote chegou vazio/, action: 'Reforce a embalagem do produto.' },
  { id: 'defeito', label: 'Não funcionou ou faltou peça', owner: 'loja', test: /nao funcionou|faltavam partes/, action: 'Teste o lote e cobre o fornecedor.' },
  { id: 'entrega', label: 'Problema na entrega', owner: 'entrega', test: /entrega|enviar/, action: 'Verifique prazo de despacho e modalidade de envio.' },
  { id: 'preparo', label: 'Dificuldade ao preparar a venda', owner: 'loja', test: /preparacao|preparar|nf-e|comunicacao/, action: 'Revise estoque publicado, emissão da nota e resposta ao comprador.' },
]
const fold = (s: string | null) => (s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export function problemCause(row: Pick<SaleProblemRow, 'problem_type' | 'problem_detail'>): Omit<Cause, 'test'> {
  const hit = CAUSES.find((c) => c.test.test(fold(row.problem_detail))) ?? CAUSES.find((c) => c.test.test(fold(row.problem_type)))
  return hit ?? { id: 'sem_motivo', label: 'Sem motivo informado', owner: 'indefinido', action: 'O Mercado Livre não informou o motivo; abra a venda para ver o detalhe.' }
}

/** Mínimo de pedidos do anúncio para a taxa de problema ser comparável. */
const MIN_ORDERS = 20

export function buildSaleProblems(snapshot: StoreSnapshot, from?: string | null, to?: string | null): Record<string, unknown> {
  const all = snapshot.saleProblemRows
  if (all.length === 0) {
    return { status: 'unavailable', reason: 'Importe o relatório "Vendas com problemas" (Reputação › Exportar) para ver por que as vendas são canceladas ou reclamadas.' }
  }
  const rows = all.filter((r) => inRange(r.sale_date, from, to))
  const batchTo = snapshot.activeBatches.filter((b) => b.dataset_type === 'ml_sale_problems')
  const known = {
    from: batchTo.map((b) => b.period_start ?? '').filter(Boolean).sort()[0] ?? null,
    to: batchTo.map((b) => b.period_end ?? '').filter(Boolean).sort().at(-1) ?? null,
  }
  // Só compara com as vendas dos dias que os dois relatórios cobrem.
  const sales = snapshot.salesLines.filter((l) => inRange(l.order_date, from, to) && inRange(l.order_date, known.from, known.to))
  const byOrder = new Map<string, SalesLine[]>()
  for (const l of sales) byOrder.set(l.order_number, [...(byOrder.get(l.order_number) ?? []), l])

  // Uma venda pode ter duas reclamações: vale a mais recente, para o valor entrar uma vez.
  const orders = new Map<string, SaleProblemRow>()
  for (const r of rows) {
    const prev = orders.get(r.order_number)
    if (!prev || (r.claim_date ?? '') > (prev.claim_date ?? '')) orders.set(r.order_number, r)
  }
  const reputation = new Set(rows.filter((r) => r.affects_reputation).map((r) => r.order_number))

  // Compra de carrinho: a planilha de vendas traz o número do pacote e a de problemas, o do pedido. Sem número
  // em comum não há cruzamento (título não é chave), então contagem é completa e valor/anúncio são parciais.
  type Acc = { orders: number; matched: number; value: number; lostValue: number; reputation: number }
  const empty = (): Acc => ({ orders: 0, matched: 0, value: 0, lostValue: 0, reputation: 0 })
  const causes = new Map<string, Acc & { cause: Omit<Cause, 'test'> }>()
  const months = new Map<string, { cancellations: number; claims: number; other: number; comparable: number }>()
  const products = new Map<string, Acc & { causes: Map<string, number>; listings: Set<string> }>()
  const saleDays = new Set(sales.map((l) => l.order_date))
  const lastSale = [...saleDays].sort().at(-1) ?? ''
  const firstSale = [...saleDays].sort()[0] ?? ''
  const total = empty()
  let comparable = 0
  for (const [order, row] of orders) {
    const lines = byOrder.get(order) ?? []
    const sum = (list: SalesLine[]) => list.reduce((s, l) => s + (l.line_amount ?? 0), 0)
    const cause = problemCause(row)
    const c = causes.get(cause.id) ?? { ...empty(), cause }
    const title = row.title ?? 'Sem título no relatório'
    const p = products.get(title) ?? { ...empty(), causes: new Map<string, number>(), listings: new Set<string>() }
    for (const acc of [total, c, p]) {
      acc.orders += 1
      acc.matched += lines.length > 0 ? 1 : 0
      acc.value += sum(lines)
      acc.lostValue += sum(lines.filter(lost))
      acc.reputation += reputation.has(order) ? 1 : 0
    }
    p.causes.set(cause.label, (p.causes.get(cause.label) ?? 0) + 1)
    for (const l of lines) if (l.listing_id) p.listings.add(l.listing_id)
    causes.set(cause.id, c)
    products.set(title, p)
    const within = lastSale !== '' && row.sale_date >= firstSale && row.sale_date <= lastSale
    if (within) comparable += 1
    const month = row.sale_date.slice(0, 7)
    const m = months.get(month) ?? { cancellations: 0, claims: 0, other: 0, comparable: 0 }
    if (row.kind === 'cancelamento') m.cancellations += 1
    else if (row.kind === 'reclamacao') m.claims += 1
    else m.other += 1
    if (within) m.comparable += 1
    months.set(month, m)
  }

  const monthOrders = new Map<string, Set<string>>()
  const listingOrders = new Map<string, Set<string>>()
  for (const l of sales) {
    monthOrders.set(l.order_month, (monthOrders.get(l.order_month) ?? new Set()).add(l.order_number))
    if (l.listing_id) listingOrders.set(l.listing_id, (listingOrders.get(l.listing_id) ?? new Set()).add(l.order_number))
  }
  const accountRate = byOrder.size > 0 ? (comparable / byOrder.size) * 100 : null
  const causeRows = [...causes.values()].sort((a, b) => b.orders - a.orders).map((c) => ({
    id: c.cause.id, label: c.cause.label, owner: c.cause.owner, action: c.cause.action, orders: c.orders,
    share_pct: pct(c.orders, orders.size), matched_orders: c.matched, value: c.matched > 0 ? money(c.value) : null,
    lost_value: c.matched > 0 ? money(c.lostValue) : null, reputation_orders: c.reputation,
  }))
  const own = causeRows.filter((c) => c.owner === 'loja')
  const ownOrders = own.reduce((s, c) => s + c.orders, 0)
  const topReputation = causeRows.filter((c) => c.id !== 'sem_motivo').sort((a, b) => b.reputation_orders - a.reputation_orders)[0]
  const productRows = [...products.entries()].map(([title, p]) => {
    const sold = new Set([...p.listings].flatMap((id) => [...(listingOrders.get(id) ?? [])])).size
    // Só os casos com número em comum entram no numerador: a taxa real é igual ou maior que esta.
    const floor = sold >= MIN_ORDERS ? (p.matched / sold) * 100 : null
    return {
      title, listing_ids: [...p.listings], problem_orders: p.orders, matched_orders: p.matched, orders: sold || null,
      min_rate_pct: floor?.toFixed(2) ?? null, above_account: floor !== null && accountRate !== null && p.matched >= 3 && floor > accountRate,
      reputation_orders: p.reputation, main_cause: [...p.causes].sort((a, b) => b[1] - a[1])[0][0],
    }
  }).sort((a, b) => b.problem_orders - a.problem_orders || a.title.localeCompare(b.title))
  const flagged = productRows.filter((p) => p.above_account)
  const unknown = causeRows.find((c) => c.id === 'sem_motivo')
  const first = causeRows.find((c) => c.id !== 'sem_motivo')
  const why = [
    first ? `O principal motivo informado é "${first.label.toLowerCase()}", com ${pt(Number(first.share_pct))}% dos casos.` : '',
    unknown ? `${pt(Number(unknown.share_pct))}% não têm motivo informado.` : '',
  ].filter(Boolean).join(' ')
  return {
    status: orders.size > 0 ? 'ok' : 'empty',
    period: { from: from ?? known.from, to: to ?? known.to },
    coverage: known,
    data_as_of: known.to,
    calculated_at: new Date().toISOString(),
    currency_code: 'BRL',
    headline: orders.size === 0 ? 'Nenhuma venda com problema no período.'
      : `${orders.size.toLocaleString('pt-BR')} vendas com problema${accountRate !== null ? `, ${pt(accountRate)}% dos pedidos` : ''}. ${why}`,
    findings: orders.size === 0 ? [] : [
      `${ownOrders.toLocaleString('pt-BR')} casos (${pt((ownOrders / orders.size) * 100)}%) têm motivo que depende da loja: produto diferente, danificado, com defeito ou preparo da venda.`,
      reputation.size === 0 ? 'Nenhuma venda do período afetou a reputação.'
        : `${reputation.size} vendas afetaram a reputação${topReputation?.reputation_orders ? `; entre as que têm motivo informado, o mais comum é "${topReputation.label.toLowerCase()}" (${topReputation.reputation_orders})` : ''}.`,
      ...(flagged.length > 0 ? [`${flagged.length} produto(s) têm taxa de problema acima da média da conta, mesmo contando só os casos identificados.`] : []),
    ],
    totals: {
      records: rows.length, orders: orders.size, cancellations: [...orders.values()].filter((r) => r.kind === 'cancelamento').length,
      claims: [...orders.values()].filter((r) => r.kind === 'reclamacao').length, reputation_orders: reputation.size, rate_pct: accountRate?.toFixed(2) ?? null,
    },
    value: {
      status: total.matched === 0 ? 'unavailable' : total.matched < orders.size ? 'partial' : 'ok',
      amount: total.matched > 0 ? money(total.value) : null, lost_amount: total.matched > 0 ? money(total.lostValue) : null,
      matched_orders: total.matched, orders: orders.size, coverage_pct: pct(total.matched, orders.size),
      note: total.matched === orders.size ? null
        : 'Em compras de carrinho o relatório de vendas traz o número do pacote e o de problemas, o do pedido. Sem número em comum, o valor dessas vendas não é identificado.',
    },
    causes: causeRows,
    months: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, m]) => ({
      month, cancellations: m.cancellations, claims: m.claims, other: m.other, rate_pct: pct(m.comparable, monthOrders.get(month)?.size ?? 0),
    })),
    products: productRows.slice(0, 50),
    products_total: productRows.length,
    how_to_read: [
      'O mês é o da venda, não o da reclamação: os meses mais recentes ainda podem receber reclamações.',
      `A taxa por produto é um piso, porque conta só os casos com número em comum, e exige ${MIN_ORDERS} pedidos ou mais.`,
      'Produtos são agrupados pelo título escrito no próprio relatório de problemas.',
    ],
  }
}

// --- Prontos para Ads (docs/contracts/ads_readiness.md) ---

export const MANUAL_CHECKS = [
  { id: 'preco', label: 'Preço competitivo' }, { id: 'entrega', label: 'Entrega rápida' }, { id: 'titulo', label: 'Título com as palavras de busca' },
  { id: 'fotos', label: 'Fotos' }, { id: 'estoque', label: 'Estoque' },
] as const
const AUTO_CHECKS = [
  { id: 'conversao', label: 'Conversão' }, { id: 'historico', label: 'Histórico de vendas' }, { id: 'qualidade', label: 'Qualidade do anúncio' },
  { id: 'avaliacoes', label: 'Avaliações' }, { id: 'experiencia', label: 'Experiência de compra' },
] as const
const RULES = { min_visits: 100, min_sales: 5, min_opinions: 5, max_bad_pct: 20 }
const PRICE_BANDS = [50, 100, 250, 500, Infinity]
type Answer = 'sim' | 'nao' | 'conferir'

const CHECKLIST_FILE = process.env.ADS_CHECKLIST_FILE ?? path.resolve(process.cwd(), 'data/ads-checklist.json')
let manual: Record<string, Partial<Record<string, Answer>>> | null = null
const manualAnswers = () => (manual ??= (readJsonState(CHECKLIST_FILE)?.answers as typeof manual) ?? {})

export function saveChecklist(listingId: string, body: Record<string, unknown>): Record<string, unknown> {
  const check = MANUAL_CHECKS.find((c) => c.id === body.check)
  const answer = body.answer
  if (!/^[A-Z]*\d{6,}$/.test(listingId) || !check || (answer !== 'sim' && answer !== 'nao' && answer !== 'conferir')) throw new Error('Informe o anúncio, o item e a resposta (sim, nao ou conferir).')
  const all = manualAnswers()
  all[listingId] = { ...all[listingId], [check.id]: answer }
  writeJsonState(CHECKLIST_FILE, { version: 1, answers: all })
  return { saved: 1 }
}

/** O relatório de publicações usa só os números do código; o de Ads usa "MLB" na frente. */
const digits = (id: string) => id.replace(/\D/g, '')

export function buildAdsReadiness(snapshot: StoreSnapshot, opts: { from?: string | null; to?: string | null; group?: string; search?: string; page?: number; pageSize?: number; all?: boolean } = {}): Record<string, unknown> {
  const spans = [...new Map(snapshot.listingPerfRows.map((r) => [`${r.period_start}|${r.period_end}`, { from: r.period_start, to: r.period_end }])).values()]
    .filter((p) => (!opts.to || p.from <= opts.to) && (!opts.from || p.to >= opts.from))
    // O recorte que fica inteiro no período vem primeiro; senão, o mais recente que o toca.
    .sort((a, b) => Number(periodFits(opts.from, opts.to, b.from, b.to)) - Number(periodFits(opts.from, opts.to, a.from, a.to)) || b.to.localeCompare(a.to) || b.from.localeCompare(a.from))
  const span = spans[0]
  if (!span) return { status: 'unavailable', reason: 'Importe o Desempenho das publicações para avaliar os anúncios antes de investir.' }

  type L = { id: string; title: string | null; status: string | null; quality: string | null; experience: string | null; visits: number | null; sales: number | null; units: number | null; gross: number | null; opinions: number | null; bad: number | null }
  const add = (a: number | null, b: number | null | undefined) => (b === null || b === undefined ? a : (a ?? 0) + b)
  const listings = new Map<string, L>()
  const take = (r: ListingPerfRow) => {
    const id = digits(r.listing_id)
    const l = listings.get(id) ?? { id, title: r.title, status: r.status, quality: r.quality, experience: r.experience, visits: null, sales: null, units: null, gross: null, opinions: null, bad: null }
    l.visits = Math.max(l.visits ?? -1, r.listing_visits ?? r.visits_unique ?? -1)
    if (l.visits < 0) l.visits = null
    l.sales = add(l.sales, r.sales_count)
    l.units = add(l.units, r.units)
    l.gross = add(l.gross, r.gross)
    l.opinions = add(l.opinions, r.opinions_total)
    l.bad = add(l.bad, r.opinions_bad)
    listings.set(id, l)
  }
  for (const r of snapshot.listingPerfRows) if (r.period_start === span.from && r.period_end === span.to) take(r)

  const withBoth = [...listings.values()].filter((l) => l.visits !== null && l.sales !== null)
  const visits = withBoth.reduce((s, l) => s + l.visits!, 0)
  const accountConversion = visits > 0 ? (withBoth.reduce((s, l) => s + l.sales!, 0) / visits) * 100 : null

  // Produto caro converte menos: a régua é a faixa de preço dele. A faixa só mede quem já vendeu (sem venda não há
  // preço no relatório), o que a deixa alta; por isso ela pode baixar a régua da conta, nunca subir.
  const band = (l: L) => (l.gross && l.units ? PRICE_BANDS.findIndex((max) => l.gross! / l.units! < max) : -1)
  const bands = PRICE_BANDS.map((_, i) => {
    const own = withBoth.filter((l) => band(l) === i && l.visits! >= RULES.min_visits)
    const seen = own.reduce((s, l) => s + l.visits!, 0)
    return own.length >= 5 ? (own.reduce((s, l) => s + l.sales!, 0) / seen) * 100 : null
  })
  const reference = (l: L): { value: number; label: string } | null => {
    if (accountConversion === null) return null
    const i = band(l)
    const own = i >= 0 ? bands[i] : null
    if (own === null || own >= accountConversion) return { value: accountConversion, label: 'da conta' }
    const low = i > 0 ? PRICE_BANDS[i - 1] : 0
    return { value: own, label: Number.isFinite(PRICE_BANDS[i]) ? `na faixa de R$ ${low} a ${PRICE_BANDS[i]}` : `na faixa acima de R$ ${low}` }
  }

  const ads = new Map<string, { spend: number; revenue: number; clicks: number }>()
  const adsRows = snapshot.adsRows.filter((r) => periodFits(opts.from, opts.to, r.period_start, r.period_end))
  for (const r of adsRows) {
    const e = ads.get(digits(r.ad_id)) ?? { spend: 0, revenue: 0, clicks: 0 }
    e.spend += r.spend
    e.revenue += r.attributed_revenue
    e.clicks += r.clicks
    ads.set(digits(r.ad_id), e)
  }
  const idle = new Set(snapshot.adsIdleRows.map((r) => digits(r.ad_id)))
  const saved = manualAnswers()

  const evaluate = (l: L) => {
    const known = (v: string | null) => v !== null && v !== '' && fold(v) !== 'sem calcular'
    const conv = l.visits !== null && l.sales !== null && l.visits > 0 ? (l.sales / l.visits) * 100 : null
    const ref = reference(l)
    const badPct = l.opinions !== null && l.bad !== null && l.opinions > 0 ? (l.bad / l.opinions) * 100 : null
    const auto: Record<string, [Answer, string]> = {
      conversao: conv === null || l.visits! < RULES.min_visits || ref === null
        ? ['conferir', `${l.visits ?? 0} visitas; são precisas ${RULES.min_visits}`]
        : [conv >= ref.value ? 'sim' : 'nao', `${pt(conv, 2)}% contra ${pt(ref.value, 2)}% ${ref.label}`],
      historico: l.sales === null ? ['conferir', 'sem dado de vendas'] : [l.sales >= RULES.min_sales ? 'sim' : 'nao', `${l.sales} venda(s); mínimo ${RULES.min_sales}`],
      qualidade: !known(l.quality) ? ['conferir', 'não calculada pelo Mercado Livre'] : [fold(l.quality) === 'basica' ? 'nao' : 'sim', l.quality!],
      avaliacoes: badPct === null || l.opinions! < RULES.min_opinions
        ? ['conferir', `${l.opinions ?? 0} opinião(ões); são precisas ${RULES.min_opinions}`]
        : [badPct <= RULES.max_bad_pct ? 'sim' : 'nao', `${pt(badPct)}% abaixo de 4 estrelas em ${l.opinions}`],
      experiencia: !known(l.experience) ? ['conferir', 'não calculada pelo Mercado Livre'] : [fold(l.experience) === 'boa' ? 'sim' : 'nao', l.experience!],
    }
    const checks = [
      ...AUTO_CHECKS.map((c) => ({ ...c, answer: auto[c.id][0], evidence: auto[c.id][1], automatic: true })),
      ...MANUAL_CHECKS.map((c) => ({ ...c, answer: saved[l.id]?.[c.id] ?? ('conferir' as Answer), evidence: null, automatic: false })),
    ]
    const no = checks.filter((c) => c.answer === 'nao')
    const open = checks.filter((c) => c.answer === 'conferir')
    // Qualidade "Básica" reprova no checklist, mas se é igual em quase toda a conta não separa anúncio bom de ruim.
    const serious = no.filter((c) => c.id !== 'qualidade')
    const group = serious.some((c) => c.id !== 'historico') ? 'arrumar' : serious.length > 0 ? 'pouco_historico' : auto.conversao[0] === 'sim' && auto.historico[0] === 'sim' ? 'candidato' : 'sem_base'
    return {
      listing_id: l.id, title: l.title, status: l.status, checks, group,
      verdict: no.length + open.length === 0 ? 'Pronto para Ads' : [no.length > 0 && `${no.length} a arrumar`, open.length > 0 && `${open.length} a conferir`].filter(Boolean).join(', '),
      no: no.length, open: open.length, sales: l.sales, visits: l.visits, spend: ads.get(l.id)?.spend ?? null, revenue: ads.get(l.id)?.revenue ?? null,
      in_ads: ads.has(l.id) ? 'com_impressao' : idle.has(l.id) ? 'sem_impressao' : 'fora',
    }
  }
  const active = [...listings.values()].filter((l) => fold(l.status) === 'ativa')
  const items = active.map(evaluate)
  const GROUPS = [
    { id: 'candidato', label: 'Vendem e convertem', help: 'Conversão igual ou acima da referência, com histórico, e nenhum ponto crítico reprovado.' },
    { id: 'arrumar', label: 'Arrumar antes', help: 'Conversão abaixo da referência com visitas suficientes, avaliações ou experiência ruins, ou um item que você reprovou.' },
    { id: 'pouco_historico', label: 'Pouco histórico', help: `Menos de ${RULES.min_sales} vendas no período e nenhum defeito medido: investir aqui é teste, não escala.` },
    { id: 'sem_base', label: 'Sem base para decidir', help: `Já vende, mas teve menos de ${RULES.min_visits} visitas: a conversão ainda não é confiável.` },
  ]
  const listingSpend = adsRows.reduce((t, r) => t + r.spend, 0)
  const totalSpend = items.reduce((s, i) => s + (i.spend ?? 0), 0)
  const groups = GROUPS.map((g) => {
    const own = items.filter((i) => i.group === g.id)
    const spend = own.reduce((s, i) => s + (i.spend ?? 0), 0)
    const revenue = own.reduce((s, i) => s + (i.revenue ?? 0), 0)
    return {
      ...g, listings: own.length, with_ads: own.filter((i) => i.in_ads === 'com_impressao').length, without_ads: own.filter((i) => i.in_ads !== 'com_impressao').length,
      spend: adsRows.length ? money(spend) : null, spend_pct: adsRows.length ? pct(spend, listingSpend) : null,
      attributed_revenue: adsRows.length ? money(revenue) : null, acos_percent: pct(spend, revenue), roas: spend > 0 ? (revenue / spend).toFixed(2) : null,
    }
  })
  const [good, fix, few] = groups
  const outside = listingSpend - totalSpend
  const basic = items.filter((i) => i.checks.find((c) => c.id === 'qualidade')!.answer === 'nao').length
  const rated = items.filter((i) => i.checks.find((c) => c.id === 'qualidade')!.answer !== 'conferir').length
  const needle = fold(opts.search ?? '').trim()
  const filtered = items
    .filter((i) => (!opts.group || i.group === opts.group) && (!needle || fold(i.title).includes(needle) || i.listing_id.includes(digits(needle) || needle)))
    .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0) || (b.sales ?? 0) - (a.sales ?? 0) || a.listing_id.localeCompare(b.listing_id))
  // `all` é uso interno do plano de ajustes; a rota sempre pagina.
  const pageSize = opts.all ? Math.max(1, filtered.length) : Math.max(1, Math.min(100, opts.pageSize ?? 25))
  const page = Math.max(1, opts.page ?? 1)
  const account = accountAds(snapshot, opts.from, opts.to)
  return {
    status: 'ok',
    period: span,
    period_matches: periodFits(opts.from, opts.to, span.from, span.to),
    ads_period: adsRows.length ? { from: adsRows.map((r) => r.period_start).sort()[0], to: adsRows.map((r) => r.period_end).sort().at(-1) } : null,
    data_as_of: span.to,
    calculated_at: new Date().toISOString(),
    currency_code: 'BRL',
    account_conversion_pct: accountConversion?.toFixed(2) ?? null,
    rules: RULES,
    headline: adsRows.length === 0
      ? `${good.listings.toLocaleString('pt-BR')} anúncios ativos vendem e convertem. Falta o relatório de anúncios patrocinados neste período para saber onde está o gasto.`
      : `${pt(Number(good.spend_pct ?? 0))}% do gasto detalhado por anúncio está em anúncios que vendem e convertem; ${pt(Number(fix.spend_pct ?? 0))}% (${brl(Number(fix.spend))}) está em anúncios com algo a arrumar.`,
    findings: [
      ...(good.acos_percent && fix.acos_percent
        ? [Number(good.acos_percent) < Number(fix.acos_percent)
            ? `O critério acompanha o resultado: os que vendem e convertem têm ACOS de ${pt(Number(good.acos_percent), 2)}%, contra ${pt(Number(fix.acos_percent), 2)}% dos que têm algo a arrumar.`
            : `Atenção: neste período os anúncios reprovados não gastaram pior (ACOS ${pt(Number(fix.acos_percent), 2)}% contra ${pt(Number(good.acos_percent), 2)}%). Use a lista para revisar, não para pausar.`]
        : []),
      ...(adsRows.length > 0 && good.without_ads > 0 ? [`${good.without_ads.toLocaleString('pt-BR')} anúncios que vendem e convertem não tiveram impressão em Ads: são os primeiros a testar.`] : []),
      ...(adsRows.length > 0 && Number(few.spend) > 0 ? [`${pt(Number(few.spend_pct ?? 0))}% do gasto (${brl(Number(few.spend))}) está em anúncios com menos de ${RULES.min_sales} vendas no período. Trate como teste, com verba separada.`] : []),
      ...(outside > 1 ? [`${brl(outside)} foram gastos em anúncios que hoje estão inativos ou não aparecem no Desempenho das publicações; não entram nos grupos.`] : []),
      ...(rated > 0 && basic / rated > 0.9 ? [`${pt((basic / rated) * 100)}% dos anúncios avaliados têm qualidade "Básica". Como quase todos reprovam, a qualidade não define o grupo; é uma melhoria da conta inteira.`] : []),
    ],
    groups,
    ads_total: adsRows.length ? { listing_spend: money(listingSpend), outside_groups: money(Math.max(0, outside)), account_spend: account.facts.length ? money(account.spend) : null } : null,
    how_to_read: [
      'A referência de conversão é a média da conta ou, se for menor, a da faixa de preço do anúncio: produto caro converte menos.',
      'Conversão e vendas incluem as que vieram de Ads: ter ACOS menor em quem converte mais é esperado, não prova que o critério causa resultado.',
      '"Arrumar antes" não é ordem de pausar: compare o ACOS com a margem do anúncio, que depende do custo.',
      'Preço, entrega, título, fotos e estoque não vêm em relatório; você responde e a resposta fica salva neste computador.',
      ...(span.to && !periodFits(opts.from, opts.to, span.from, span.to) ? ['O Desempenho das publicações importado cobre um período diferente do escolhido; veja as datas abaixo.'] : []),
    ],
    checks: [...AUTO_CHECKS.map((c) => ({ ...c, automatic: true })), ...MANUAL_CHECKS.map((c) => ({ ...c, automatic: false }))].map((c) => {
      const of = (a: Answer) => items.filter((i) => i.checks.find((x) => x.id === c.id)!.answer === a).length
      return { ...c, yes: of('sim'), no: of('nao'), open: of('conferir') }
    }),
    items: filtered.slice((page - 1) * pageSize, page * pageSize).map((i) => ({
      ...i, sales: i.sales === null ? null : String(i.sales), visits: i.visits === null ? null : String(i.visits),
      spend: i.spend === null ? null : money(i.spend), acos_percent: i.revenue ? pct(i.spend!, i.revenue) : null, revenue: i.revenue === null ? null : money(i.revenue),
    })),
    total: items.length,
    filtered_total: filtered.length,
    page,
    page_size: pageSize,
    total_pages: Math.max(1, Math.ceil(filtered.length / pageSize)),
    has_more: page * pageSize < filtered.length,
    sort: 'spend desc',
    tie_breaker: 'listing_id asc',
  }
}
