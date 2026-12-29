/**
 * Resultado líquido (docs/contracts/net_result.md): da venda ao que sobra, com corte por qualquer dimensão da planilha.
 * Usa as mesmas contas de Custos e impacto; aqui só muda o recorte. O gasto de Ads entra apenas onde o relatório o atribui.
 */
import { accountAds } from './adsPeriods'
import { DELIVERY, ORIGIN, adsFor, costFields, deliveryOf, digits, fixedCosts, flexGap, originOf, periodOf, productsOf, recognized, summarize, type CostData, type Economics } from './costs'
import type { SalesLine } from './mlParsers'

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const UNKNOWN = 'nao_informado'
type Dimension = { label: string; key: (l: SalesLine) => string | null; name?: (key: string) => string }
export const NET_DIMENSIONS = {
  origem: { label: 'Origem da venda', key: originOf, name: (k) => ORIGIN[k as keyof typeof ORIGIN] },
  mes: { label: 'Mês', key: (l) => l.order_month, name: (k) => `${MONTHS[Number(k.slice(5)) - 1]}/${k.slice(2, 4)}` },
  entrega: { label: 'Forma de entrega', key: deliveryOf, name: (k) => DELIVERY[k as keyof typeof DELIVERY] },
  uf: { label: 'Estado do comprador', key: (l) => l.uf ?? null },
  loja: { label: 'Loja oficial', key: (l) => l.store ?? null },
  tipo_anuncio: { label: 'Tipo de anúncio', key: (l) => l.listing_type ?? null },
  comprador: { label: 'Tipo de comprador', key: (l) => l.buyer_type ?? null, name: (k) => (k === 'empresa' ? 'Empresa (CNPJ)' : 'Pessoa física') },
  produto: { label: 'Produto', key: (l) => (l.sku?.trim() ? l.sku.trim().toUpperCase() : digits(l.listing_id) || null) },
} satisfies Record<string, Dimension>
export type NetDimension = keyof typeof NET_DIMENSIONS
const isDimension = (v: string): v is NetDimension => Object.hasOwn(NET_DIMENSIONS, v)

export type NetFilter = { dimension: NetDimension; value: string }
/** `f=uf:SP`, repetível. Dimensão fora da lista é erro, não filtro ignorado: ignorar mostraria o total como se fosse o recorte. */
export function readNetFilters(raw: unknown): NetFilter[] {
  return (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((item) => {
    const text = String(item)
    const at = text.indexOf(':')
    const dimension = text.slice(0, at)
    if (at < 1 || !isDimension(dimension)) throw new Error('Filtro não reconhecido.')
    return { dimension, value: text.slice(at + 1) }
  })
}

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const pct = (a: number | null, b: number) => (a !== null && b > 0 ? m2((a / b) * 100) : null)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pt = (n: number, places = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: places, maximumFractionDigits: places })
const MAX_GROUPS = 40

export function buildNetResult(data: CostData, opts: { from?: string | null; to?: string | null; by?: string; filters?: NetFilter[] }): Record<string, unknown> {
  const by = opts.by ?? 'origem'
  if (!isDimension(by)) throw new Error('Corte não reconhecido.')
  const period = periodOf(data, opts)
  if (!period) return { status: 'unavailable', reason: 'Importe a planilha de vendas: é dela que saem venda, tarifa, frete e repasse.' }
  const filters = opts.filters ?? []
  const keyOf = (dimension: NetDimension, l: SalesLine) => (NET_DIMENSIONS[dimension] as Dimension).key(l) ?? UNKNOWN
  const nameOf = (dimension: NetDimension, key: string) => (key === UNKNOWN ? 'Não informado na planilha' : (NET_DIMENSIONS[dimension] as Dimension).name?.(key) ?? key)
  const valid = data.salesLines.filter((l) => recognized(l) && l.order_date >= period.from && l.order_date <= period.to)
  const lines = valid.filter((l) => filters.every((f) => keyOf(f.dimension, l) === f.value))
  if (lines.length === 0) return { status: 'unavailable', reason: filters.length > 0 ? 'Nenhuma venda válida com estes filtros.' : 'Nenhuma venda válida neste período.', filters, period }

  const listingSpend = new Map<string, number>()
  const inPeriod = (a: string, b: string, from: string, to: string) => a >= from && b <= to
  for (const r of data.adsRows) if (inPeriod(r.period_start, r.period_end, period.from, period.to)) listingSpend.set(digits(r.ad_id), (listingSpend.get(digits(r.ad_id)) ?? 0) + r.spend)
  const owners = new Map<string, Set<string>>()
  for (const l of valid) if (l.listing_id) owners.set(digits(l.listing_id), (owners.get(digits(l.listing_id)) ?? new Set()).add(keyOf('produto', l)))
  const account = accountAds(data, period.from, period.to)

  /** Gasto de Ads do recorte; nulo com motivo quando nenhum relatório diz quanto cabe a ele. */
  const adsOf = (scope: NetFilter[], own: readonly SalesLine[]): { spend: number | null; reason: string | null } => {
    if (scope.some((f) => f.dimension === 'origem' && f.value === 'organica')) return { spend: 0, reason: null }
    const other = scope.filter((f) => f.dimension !== 'origem' && f.dimension !== 'mes' && f.dimension !== 'produto')
    if (other.length > 0) return { spend: null, reason: `Nenhum relatório divide o gasto de Ads por ${(NET_DIMENSIONS[other[0].dimension].label).toLowerCase()}.` }
    const month = scope.find((f) => f.dimension === 'mes')?.value
    const from = month && `${month}-01` > period.from ? `${month}-01` : period.from
    const to = month && `${month}-31` < period.to ? `${month}-31` : period.to
    const acc = month ? accountAds(data, from, to) : account
    // Todas as vendas do período, não só as do recorte: dia sem relatório é gasto desconhecido.
    const total = adsFor(acc, own)
    if (total === null) return { spend: null, reason: acc.facts.length === 0 ? 'Sem relatório de Ads neste período.' : 'O relatório de Ads não cobre todos os dias com venda.' }
    const product = scope.find((f) => f.dimension === 'produto')?.value
    if (!product) return { spend: total, reason: null }
    const ids = [...new Set(own.map((l) => digits(l.listing_id)).filter(Boolean))]
    if (month || data.adsRows.length === 0) return { spend: null, reason: 'Sem relatório de anúncios que feche com este recorte.' }
    if (ids.some((id) => (owners.get(id)?.size ?? 0) > 1 && listingSpend.has(id))) return { spend: null, reason: 'O anúncio vende mais de um SKU e o gasto não se divide entre eles.' }
    return { spend: ids.reduce((s, id) => s + (listingSpend.get(id) ?? 0), 0), reason: null }
  }

  const sum = summarize(lines, data.costs)
  const partial = sum.status === 'partial'
  const base: Economics = partial ? sum.covered : sum
  const ads = adsOf(filters, lines)
  const whole = sum.contribution !== null
  const after = whole && ads.spend !== null ? sum.contribution! - ads.spend : null
  const general = fixedCosts(period.from, period.to, data.costs)
  const fixed = filters.length === 0 ? general.amount : null
  const final = after !== null && fixed !== null ? after - fixed : null
  const hasGoods = base.goods !== null && base.units > 0 && sum.covered.units > 0
  const extraRates = data.costs.extraCosts(period.to).some((x) => x.basis === 'percent')
  const step = (id: string, label: string, amount: number | null, kind: 'total' | 'out', reason: string | null = null) => ({ id, label, amount: m2(amount), kind, pct: pct(amount, base.revenue), reason: amount === null ? reason : null })
  const steps = [
    step('venda', partial ? 'Vendas dos produtos com custo' : 'Vendas válidas', base.revenue, 'total'),
    step('tarifa', 'Tarifa de venda', -base.fees, 'out'),
    step('frete', 'Frete pago por você', -base.shipping, 'out'),
    ...(Math.abs(base.adjustments) >= 0.005 ? [step('ajustes', 'Bônus, reembolsos parciais e descontos', base.adjustments, 'out')] : []),
    step('repasse', 'Líquido do Mercado Livre', base.payout, 'total'),
    step('imposto', extraRates ? 'Imposto e taxas informadas' : 'Imposto', base.tax !== null ? -base.tax : null, 'out', 'Falta informar.'),
    step('custo', data.costs.packaging(period.to) === null ? 'Custo do produto' : 'Custo do produto e embalagem', hasGoods ? -base.goods! : null, 'out', 'Falta informar.'),
    ...(base.extras !== 0 ? [step('outros', 'Outros custos por venda', -base.extras, 'out')] : []),
    step('antes_ads', 'Lucro antes dos Ads', hasGoods ? base.contribution : null, 'total', 'Depende do que falta acima.'),
    step('ads', 'Ads', partial ? null : ads.spend !== null ? -ads.spend : null, 'out', partial ? 'O gasto não se divide entre produtos com e sem custo.' : ads.reason),
    step('depois_ads', 'Lucro depois dos Ads', after, 'total', 'Depende do que falta acima.'),
    ...(filters.length === 0 ? [
      step('fixos', 'Custos gerais', partial || fixed === null ? null : -fixed, 'out', general.typical === null ? 'Falta informar.' : `Faltam os de ${general.missing.map((m) => nameOf('mes', m)).join(', ')}.`),
      step('lucro', 'Lucro da operação', final, 'total', 'Depende do que falta acima.'),
    ] : []),
  ]

  const products = by === 'produto' ? new Map(productsOf(lines).map((p) => [p.key.toUpperCase(), p.title])) : null
  const grouped = new Map<string, SalesLine[]>()
  for (const l of lines) {
    const key = keyOf(by, l)
    const list = grouped.get(key)
    if (list) list.push(l)
    else grouped.set(key, [l])
  }
  const all = [...grouped].map(([key, own]) => {
    const s = summarize(own, data.costs)
    const media = adsOf([...filters, { dimension: by, value: key }], own)
    const result = s.contribution !== null && media.spend !== null ? s.contribution - media.spend : null
    return {
      key, label: products?.get(key) ?? nameOf(by, key), detail: products ? key : null, orders: new Set(own.map((l) => l.order_number)).size, units: Math.round(s.units), value: s.revenue,
      revenue: m2(s.revenue), share_pct: pct(s.revenue, sum.revenue), fees: m2(s.fees), shipping: m2(s.shipping), fees_pct: pct(s.fees, s.revenue), shipping_pct: pct(s.shipping, s.revenue),
      payout: m2(s.payout), payout_pct: pct(s.payout, s.revenue), contribution: m2(s.contribution),
      margin_pct: s.covered.units > 0 ? pct(s.covered.contribution, s.covered.revenue) : null, coverage_pct: m2(s.coveragePct),
      ads_spend: m2(media.spend), ads_reason: media.reason, after_ads: m2(result), after_ads_pct: pct(result, s.revenue), status: s.status,
    }
  }).sort((a, b) => (by === 'mes' ? a.key.localeCompare(b.key) : b.value - a.value))
  const groups = all.slice(0, by === 'mes' ? undefined : MAX_GROUPS).map(({ value: _value, ...g }) => g)

  // Só compara grupos com peso: um estado com três vendas não é "o pior estado".
  const heavy = all.filter((g) => g.key !== UNKNOWN && g.value >= sum.revenue * 0.02 && g.orders >= 10)
  const metric = heavy.every((g) => g.after_ads_pct !== null) ? 'after_ads_pct' : heavy.every((g) => g.margin_pct !== null) ? 'margin_pct' : 'payout_pct'
  const ranked = [...heavy].sort((a, b) => Number(b[metric]) - Number(a[metric]))
  const what = metric === 'after_ads_pct' ? 'sobram depois dos Ads' : metric === 'margin_pct' ? 'sobram antes dos Ads' : 'chegam do Mercado Livre'
  const [best, worst] = [ranked[0], ranked.at(-1)]
  const unknown = all.find((g) => g.key === UNKNOWN)
  const findings = [
    ...(best && worst && best !== worst && Number(best[metric]) - Number(worst[metric]) >= 0.5
      ? [`De cada R$ 100 vendidos, ${what}: ${best.label}, R$ ${pt(Number(best[metric]), 1)}; ${worst.label}, R$ ${pt(Number(worst[metric]), 1)}.`] : []),
    ...(worst && best !== worst && metric === 'payout_pct' && Number(worst.shipping_pct) - Number(best.shipping_pct) >= 1
      ? [`O frete explica parte disso: ${worst.label}, ${pt(Number(worst.shipping_pct), 1)}% da venda; ${best.label}, ${Number(best.shipping_pct) <= 0 ? 'nada' : `${pt(Number(best.shipping_pct), 1)}%`}.`] : []),
    ...(by === 'entrega' && flexGap(lines, data.costs) ? ['O Flex aparece melhor do que é: o entregador, pago por você, ainda não está descontado.'] : []),
    ...(unknown ? [`${pt(Number(unknown.share_pct), 1)}% das vendas não trazem ${NET_DIMENSIONS[by].label.toLowerCase()} na planilha e ficam em uma linha separada.`] : []),
  ]

  const flex = flexGap(lines, data.costs)
  const pending = [
    ...(sum.tax === null ? [{ id: 'imposto', label: 'Imposto sobre a venda', why: 'Sem ele não há lucro nenhum. Se você não paga sobre a venda, informe 0.', where: 'here' }] : []),
    ...(sum.goods === null ? [{ id: 'custo', label: sum.covered.units > 0 ? `Custo dos produtos que somam ${pt(100 - (sum.coveragePct ?? 0), 1)}% das vendas` : 'Custo dos produtos', why: 'Informe por produto em Custos e impacto, ou use um custo padrão em % como estimativa.', where: 'costs' }] : []),
    ...(data.costs.packaging(period.to) === null ? [{ id: 'embalagem', label: 'Embalagem por unidade', why: `Cada R$ 1,00 por unidade tira ${brl(sum.units)} deste resultado.`, where: 'here' }] : []),
    ...(flex ? [{ id: 'flex', label: `Entrega de ${pt(flex.sales)} ${flex.sales === 1 ? 'venda' : 'vendas'} pelo Flex`, why: 'O entregador é pago por você, fora do Mercado Livre. Sem esse custo o Flex parece mais lucrativo do que é.', where: 'here' }] : []),
    ...(ads.spend === null && filters.length === 0 ? [{ id: 'ads', label: 'Relatório de Ads do período', why: ads.reason ?? '', where: 'import' }] : []),
    ...(filters.length === 0 && general.amount === null ? [{ id: 'fixos', label: 'Custos gerais do mês', why: 'Aluguel, equipe, contador e sistemas.', where: 'costs' }] : []),
  ]
  const estimate = sum.status === 'estimated' ? 'Estimativa: ' : ''
  const value = final ?? after ?? (whole ? sum.contribution : null)
  const stage = final !== null ? 'de lucro da operação' : after !== null ? 'depois dos Ads' : 'antes dos Ads'
  const headline = value !== null
    ? `${estimate}${value >= 0 ? 'sobram' : 'faltam'} ${brl(Math.abs(value))} ${stage}, ${pt((value / sum.revenue) * 100, 1)}% das vendas.`
    : `${brl(sum.revenue)} em vendas viram ${brl(sum.payout)} de líquido do Mercado Livre, ${pt((sum.payout / sum.revenue) * 100, 1)}%. ${sum.covered.units > 0 && sum.tax !== null ? 'Falta o custo de parte dos produtos para o lucro total.' : 'O lucro depende do que falta informar abaixo.'}`
  return {
    status: value !== null ? (pending.some((p) => p.id === 'flex' || p.id === 'embalagem') || sum.status === 'estimated' ? 'estimated' : 'complete') : partial ? 'partial' : 'unavailable_profit',
    currency_code: 'BRL', period, data_as_of: data.dataRange.vendas?.to ?? null, calculated_at: new Date().toISOString(), headline: headline[0].toUpperCase() + headline.slice(1), findings,
    totals: { revenue: m2(sum.revenue), payout: m2(sum.payout), payout_pct: pct(sum.payout, sum.revenue), contribution: m2(sum.contribution), after_ads: m2(after), profit: m2(final), coverage_pct: m2(sum.coveragePct), orders: new Set(lines.map((l) => l.order_number)).size },
    steps, partial, pending, by, metric: { id: metric, label: metric === 'after_ads_pct' ? 'Lucro depois dos Ads' : metric === 'margin_pct' ? 'Lucro antes dos Ads' : 'Líquido do Mercado Livre' }, dimensions: Object.entries(NET_DIMENSIONS).map(([id, d]) => ({ id, label: d.label })),
    filters: filters.map((f) => ({ ...f, label: `${NET_DIMENSIONS[f.dimension].label}: ${nameOf(f.dimension, f.value)}` })), groups, groups_total: all.length, ...costFields(data.costs, period.to),
  }
}
