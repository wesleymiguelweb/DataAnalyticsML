import { periodMonth } from './adsPeriods'
import type { StoreSnapshot } from './mlAnalytics'

/**
 * Conferência de fontes: mede onde os relatórios do Mercado Livre divergem entre si, sem escolher vencedor.
 * Mesmo contrato de `backend/app/analytics/source_reconciliation.py` (sourceReconciliationSchema).
 */
const ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const TOLERANCE = 1
const labelOf = (m: string) => `${ABBR[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`
const q = (n: number | null | undefined, places = 2): string | null => (n === null || n === undefined ? null : n.toFixed(places))
const isMonth = (m: string) => /^\d{4}-\d{2}$/.test(m)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

const SOURCES = [
  { id: 'campaigns', label: 'Relatório de campanhas', grain: 'campanha × período do relatório', definition: 'Vendas da campanha na janela de atribuição do Mercado Ads, somando vendas diretas e indiretas da própria campanha.', used_in: ['Campanhas', 'Diagnóstico', 'Painel da loja', 'Rotina semanal'] },
  { id: 'ads', label: 'Relatório de anúncios (Product Ads)', grain: 'anúncio × período do relatório', definition: 'Vendas atribuídas ao anúncio patrocinado. É a única fonte com métrica por anúncio.', used_in: ['Anúncios', 'Funil de Ads', 'Mês atual', 'CPC e ROAS objetivo', 'Consulta livre'] },
  { id: 'placements', label: 'Relatório de espaços (placements)', grain: 'campanha × espaço × período', definition: 'Mesma campanha repartida por onde o anúncio apareceu.', used_in: ['CPC e ROAS objetivo', 'Verba por marca', 'Rotina semanal'] },
  { id: 'ads_sales', label: 'Relatório de vendas por publicidade', grain: 'anúncio patrocinado × anúncio vendido', definition: 'Uma linha por item vendido depois do clique. Não traz gasto, cliques nem impressões.', used_in: ['Inteligência comercial', 'Laboratório SQL'] },
] as const
const FIELDS = [
  { id: 'spend', label: 'Investimento', unit: 'money' },
  { id: 'revenue', label: 'Receita de Ads', unit: 'money' },
  { id: 'orders', label: 'Vendas atribuídas', unit: 'count' },
  { id: 'clicks', label: 'Cliques', unit: 'count' },
  { id: 'impressions', label: 'Impressões', unit: 'count' },
] as const

type Tone = 'neutral' | 'positive' | 'negative' | 'warning'

export function buildSourceReconciliation(snap: StoreSnapshot): Record<string, unknown> {
  const calculatedAt = new Date().toISOString()
  const businessMonths = snap.businessRows.filter((r) => r.row_kind === 'month' && isMonth(r.label))
  const business = new Map(businessMonths.map((r) => [r.label, r]))
  const traffic = new Map(snap.trafficRows.filter((r) => r.grain === 'month').map((r) => [r.period_date.slice(0, 7), r]))

  // 1. Vendas brutas do mês
  const revenueRows = [...new Set([...traffic.keys(), ...business.keys()])].sort().map((month) => {
    const t = traffic.get(month)
    const b = business.get(month)
    const both = t?.gross != null && b?.gross != null
    const diff = both ? b!.gross! - t!.gross! : null
    const side = (row: { gross: number | null; sales_count: number | null } | undefined) =>
      row ? { gross: q(row.gross), sales_count: q(row.sales_count, 0), days_covered: null, days_in_period: null } : null
    return {
      month,
      label: labelOf(month),
      desempenho: side(t),
      negocio: side(b),
      diff: q(diff),
      diff_pct: diff !== null && t!.gross ? q((diff * 100) / t!.gross) : null,
      verdict: diff === null ? 'uma_fonte' : Math.abs(diff) <= TOLERANCE + 1e-9 ? 'igual' : 'divergente',
      only_in: diff !== null ? null : t ? 'desempenho' : 'negocio',
    }
  })
  const divergent = revenueRows.filter((r) => r.verdict === 'divergente')
  const revenue = {
    status: revenueRows.length ? 'ok' : 'unavailable',
    reason: revenueRows.length ? null : 'Nenhum relatório da conta publicado (desempenho dos produtos ou evolução do negócio).',
    tolerance: TOLERANCE.toFixed(2),
    notes: [
      'A evolução do negócio arredonda as vendas brutas ao real; o desempenho dos produtos traz centavos. Até R$ 1,00 de diferença no mês é esse arredondamento.',
      ...(divergent.length ? [`Divergência acima do arredondamento em ${divergent.map((r) => r.label).join(', ')}: confira se os dois relatórios foram exportados com o mesmo intervalo.`] : []),
    ],
    rows: revenueRows,
  }

  // 2. Ads: até quatro exportações do mesmo mês, nunca somadas entre si
  const bySource: Record<string, Map<string, Record<string, number>>> = Object.fromEntries(SOURCES.map((s) => [s.id, new Map()]))
  const add = (source: string, month: string | null, values: Record<string, number | null>) => {
    if (!month || !isMonth(month)) return
    const acc = bySource[source].get(month) ?? {}
    for (const [k, v] of Object.entries(values)) if (v !== null) acc[k] = (acc[k] ?? 0) + v
    bySource[source].set(month, acc)
  }
  for (const r of snap.campaignSummaryRows) add('campaigns', periodMonth(r.week_from, r.week_to), { spend: r.spend, revenue: r.revenue, orders: r.orders, clicks: r.clicks, impressions: r.impressions })
  for (const r of snap.campaignPlacementRows) add('placements', periodMonth(r.week_from, r.week_to), { spend: r.spend, revenue: r.revenue, orders: r.orders, clicks: r.clicks, impressions: r.impressions })
  for (const r of snap.adsRows) add('ads', periodMonth(r.period_start, r.period_end), { spend: r.spend, revenue: r.attributed_revenue, orders: r.total_orders, clicks: r.clicks, impressions: r.impressions })
  for (const r of snap.adsSalesRows) add('ads_sales', periodMonth(r.period_start, r.period_end), { revenue: r.revenue, orders: r.orders })
  const adsMonths = [...new Set(Object.values(bySource).flatMap((m) => [...m.keys()]))].sort()
  const adsRows = FIELDS.flatMap((field) => adsMonths.map((month) => {
    const values: Record<string, string> = {}
    const present: number[] = []
    for (const s of SOURCES) {
      const v = bySource[s.id].get(month)?.[field.id]
      if (v === undefined || v === 0) continue
      values[s.id] = v.toFixed(field.unit === 'count' ? 0 : 2)
      present.push(v)
    }
    const max = Math.max(...present)
    const spread = present.length > 1 && max > 0 ? ((max - Math.min(...present)) * 100) / max : null
    return {
      field: field.id,
      field_label: field.label,
      unit: field.unit,
      month,
      label: labelOf(month),
      partial: false,
      values,
      spread_pct: q(spread, 1),
      verdict: spread === null ? 'fonte_unica' : spread < 1 ? 'igual' : spread < 5 ? 'pequena' : spread < 15 ? 'relevante' : 'grande',
    }
  }))
  const worstRow = adsRows.filter((r) => r.spread_pct !== null).sort((a, b) => Number(b.spread_pct) - Number(a.spread_pct))[0]
  const ads = {
    status: adsRows.length ? 'ok' : 'unavailable',
    reason: adsRows.length ? null : 'Nenhum relatório de Ads publicado.',
    sources: SOURCES,
    fields: FIELDS,
    rows: adsRows,
    worst: worstRow ? { field: worstRow.field_label, label: worstRow.label, spread_pct: worstRow.spread_pct } : null,
    notes: [
      'Cada relatório conta uma venda diferente (campanha, anúncio ou item vendido). Divergir aqui é esperado; somar as fontes, não.',
      'Compare só meses fechados: cada relatório para em um dia diferente.',
    ],
  }

  // 3. Evolução do negócio contra si mesma, só no período mais recente
  const blockRows = snap.businessRows.filter((r) => r.row_kind !== 'month')
  const lastEnd = blockRows.map((r) => r.period_end).sort().at(-1)
  const latest = blockRows.filter((r) => r.period_end === lastEnd)
  const from = latest.map((r) => r.period_start).sort()[0]
  const inPeriod = from && lastEnd ? businessMonths.filter((r) => r.label >= from.slice(0, 7) && r.label <= lastEnd.slice(0, 7)) : businessMonths
  const total = (rows: Array<{ gross: number | null }>): number | null => {
    const known = rows.filter((r) => r.gross !== null)
    return known.length ? known.reduce((s, r) => s + r.gross!, 0) : null
  }
  const reference = total(inPeriod)
  const internalRows = ([
    ['months', 'Soma dos meses', inPeriod],
    ['price_band', 'Soma das faixas de preço', latest.filter((r) => r.row_kind === 'price_band')],
    ['buyer_type', 'Soma dos tipos de comprador', latest.filter((r) => r.row_kind === 'buyer_type')],
  ] as const).map(([block, label, rows]) => {
    const gross = total(rows)
    const diff = block !== 'months' && gross !== null && reference !== null ? gross - reference : null
    return { block, label, parts: rows.length, gross: q(gross), diff: q(diff), diff_pct: diff !== null && reference ? q((diff * 100) / reference) : null }
  })
  const totals = internalRows.filter((r) => r.gross !== null).map((r) => Number(r.gross))
  const internalMax = totals.length ? Math.max(...totals) : 0
  const internalSpread = totals.length > 1 && internalMax > 0 ? ((internalMax - Math.min(...totals)) * 100) / internalMax : null
  const internal = {
    status: totals.length ? 'ok' : 'unavailable',
    reason: totals.length ? null : 'Relatório de evolução do negócio não publicado.',
    spread_pct: q(internalSpread),
    note: 'O mesmo relatório dá até três totais para o mesmo período, porque cada bloco responde a uma pergunta e arredonda por conta própria. Não somar blocos entre si.',
    rows: internalRows,
  }

  // 4. Cancelados e devolvidos: declarado × pedido a pedido
  type Status = { orders: number; cancelled_orders: number; returned_orders: number; cancelled_value: number; returned_value: number }
  const orders = new Map<string, { month: string; cancelled: boolean; returned: boolean; cv: number; rv: number }>()
  for (const l of snap.salesLines) {
    const o = orders.get(l.order_number) ?? { month: l.order_month, cancelled: false, returned: false, cv: 0, rv: 0 }
    if (l.order_month < o.month) o.month = l.order_month
    if (l.status_norm === 'cancelada') { o.cancelled = true; o.cv += l.line_amount ?? 0 }
    if (l.status_norm === 'devolvida') { o.returned = true; o.rv += l.line_amount ?? 0 }
    orders.set(l.order_number, o)
  }
  const sheet = new Map<string, Status>()
  for (const o of orders.values()) {
    const m = sheet.get(o.month) ?? { orders: 0, cancelled_orders: 0, returned_orders: 0, cancelled_value: 0, returned_value: 0 }
    m.orders += 1
    if (o.cancelled) m.cancelled_orders += 1
    else if (o.returned) m.returned_orders += 1
    m.cancelled_value += o.cv
    m.returned_value += o.rv
    sheet.set(o.month, m)
  }
  const cancelRows = [...business.keys()].filter((m) => sheet.has(m)).sort().map((month) => {
    const b = business.get(month)!
    const s = sheet.get(month)!
    const declaredNothing = b.canceled_count === null && b.returned_count === null
    const zero = !b.canceled_count && !b.returned_count && s.cancelled_orders + s.returned_orders > 0
    return {
      month,
      label: labelOf(month),
      negocio: { canceled_count: q(b.canceled_count, 0), returned_count: q(b.returned_count, 0), canceled_value: q(b.canceled_value), returned_value: q(b.returned_value) },
      vendas: { ...s, cancelled_value: s.cancelled_value.toFixed(2), returned_value: s.returned_value.toFixed(2) },
      verdict: declaredNothing ? 'sem_declaracao' : zero ? 'zero_no_relatorio' : 'lado_a_lado',
    }
  })
  const cancellations = {
    status: cancelRows.length ? 'ok' : 'unavailable',
    reason: cancelRows.length ? null : 'Para conferir cancelados e devolvidos, publique a evolução do negócio e a planilha de vendas de um mesmo mês.',
    notes: ['A planilha de vendas conta o pedido no mês da venda, com um status só (cancelado > devolvido > reconhecido).'],
    rows: cancelRows,
  }

  const verdicts: Array<{ id: string; tone: Tone; text: string }> = []
  const comparable = revenueRows.filter((r) => r.verdict !== 'uma_fonte')
  if (comparable.length) {
    verdicts.push(divergent.length
      ? { id: 'revenue', tone: 'negative', text: `Vendas brutas por mês: ${comparable.length} mês(es) com as duas fontes, ${divergent.length} acima do arredondamento.` }
      : { id: 'revenue', tone: 'positive', text: `Vendas brutas por mês: os dois relatórios batem nos ${comparable.length} mês(es) em que ambos existem.` })
  }
  if (worstRow) {
    verdicts.push({ id: 'ads-spread', tone: Number(worstRow.spread_pct) >= 5 ? 'warning' : 'neutral', text: `Ads: o maior desencontro entre as exportações é de ${worstRow.spread_pct!.replace('.', ',')}% em ${worstRow.field_label.toLowerCase()} (${worstRow.label}).` })
  }
  if (internalSpread) {
    verdicts.push({ id: 'internal', tone: 'neutral', text: `A evolução do negócio difere de si mesma em ${q(internalSpread)!.replace('.', ',')}% entre os blocos.` })
  }
  const zeros = cancelRows.filter((r) => r.verdict === 'zero_no_relatorio')
  if (zeros.length) {
    const value = zeros.reduce((s, r) => s + Number(r.vendas.cancelled_value) + Number(r.vendas.returned_value), 0)
    verdicts.push({ id: 'cancellations', tone: 'warning', text: `A evolução do negócio declara zero cancelados e devolvidos em ${zeros.map((r) => r.label).join(', ')}, mas a planilha de vendas tem ${brl(value)} fora da receita reconhecida nesses meses. Use a planilha de vendas.` })
  }

  const blocks = { revenue, ads, internal, cancellations }
  if (Object.values(blocks).every((b) => b.status === 'unavailable')) {
    return {
      status: 'unavailable',
      calculated_at: calculatedAt,
      reason: snap.salesLines.length
        ? 'Só a planilha de vendas foi importada, e a conferência compara um relatório com outro. Importe também Evolução do negócio, Desempenho dos produtos ou os relatórios de Ads.'
        : 'Nenhum relatório do Mercado Livre publicado. Importe em Dados › Importar planilhas.',
      ...blocks,
      verdicts: [],
    }
  }
  return { status: 'ok', currency: 'BRL', calculated_at: calculatedAt, ...blocks, verdicts }
}
