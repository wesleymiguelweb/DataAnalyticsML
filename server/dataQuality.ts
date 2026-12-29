/**
 * Qualidade dos dados (docs/contracts/data_quality.md): o que cada arquivo trouxe, o que o app fez com ele e se as bases
 * fecham entre si. Só mede; nada aqui corrige ou preenche dado.
 */
import { accountAds } from './adsPeriods'
import { digits, recognized, shiftDay } from './costs'
import type { StoreSnapshot } from './mlAnalytics'
import type { ReportKind } from './mlParsers'

type Range = { from: string; to: string }
const ABBR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))
const ratio = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null)
const int = (n: number) => n.toLocaleString('pt-BR')
const pt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const isDay = (d: string | null | undefined): d is string => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')
const monthEnd = (day: string) => shiftDay(`${shiftDay(`${day.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1)

export const BASES: ReadonlyArray<{ kind: ReportKind; label: string; adds: string }> = [
  { kind: 'ml_sales', label: 'Vendas', adds: 'Venda, tarifa, frete, repasse, origem e entrega de cada pedido.' },
  { kind: 'ml_campaign_summary', label: 'Campanhas', adds: 'Gasto, orçamento, ROAS objetivo e impressões perdidas por campanha.' },
  { kind: 'ml_ads', label: 'Anúncios patrocinados', adds: 'Gasto, cliques e venda atribuída de cada anúncio.' },
  { kind: 'ml_campaigns', label: 'Campanhas por espaço', adds: 'Gasto por posição e as campanhas já encerradas.' },
  { kind: 'ml_ads_sales', label: 'Vendas por publicidade', adds: 'Qual produto foi vendido em cada clique: separa venda direta de indireta.' },
  { kind: 'ml_traffic', label: 'Desempenho da conta', adds: 'Visitas e conversão da loja.' },
  { kind: 'ml_listing_performance', label: 'Desempenho das publicações', adds: 'Visitas, conversão, qualidade e opiniões de cada anúncio.' },
  { kind: 'ml_business_evolution', label: 'Evolução do negócio', adds: 'Compradores novos, recompra e faixas de preço.' },
  { kind: 'ml_sale_problems', label: 'Vendas com problemas', adds: 'Motivo dos cancelamentos e reclamações.' },
  { kind: 'ml_top_sales', label: 'Top vendas (ERP)', adds: 'Estoque por SKU no dia da captura.' },
  { kind: 'ml_promo_recommendations', label: 'Recomendações de promoção', adds: 'Preço sugerido por anúncio.' },
]

function rangesOf(snap: StoreSnapshot, kind: ReportKind): Range[] {
  const single = (days: Iterable<string>) => [...new Set(days)].filter(isDay).map((d) => ({ from: d, to: d }))
  const span = <T>(rows: readonly T[], from: (r: T) => string, to: (r: T) => string) =>
    [...new Map(rows.map((r) => [`${from(r)}|${to(r)}`, { from: from(r), to: to(r) }])).values()].filter((r) => isDay(r.from) && isDay(r.to))
  switch (kind) {
    case 'ml_sales': return single(snap.salesLines.map((l) => l.order_date))
    case 'ml_ads': return span(snap.adsRows, (r) => r.period_start, (r) => r.period_end)
    case 'ml_ads_sales': return span(snap.adsSalesRows, (r) => r.period_start, (r) => r.period_end)
    case 'ml_campaigns': return span(snap.campaignPlacementRows, (r) => r.week_from, (r) => r.week_to)
    case 'ml_campaign_summary': return span(snap.campaignSummaryRows, (r) => r.week_from, (r) => r.week_to)
    case 'ml_listing_performance': return span(snap.listingPerfRows, (r) => r.period_start, (r) => r.period_end)
    case 'ml_business_evolution': return span(snap.businessRows, (r) => r.period_start, (r) => r.period_end)
    // Linha mensal de um mês aberto só vale até o último dia do arquivo.
    case 'ml_traffic': return snap.trafficRows.map((r) => {
      const end = snap.batches.find((b) => b.batch_id === r.batch_id)?.period_end
      const last = monthEnd(r.period_date)
      return r.grain === 'day' ? { from: r.period_date, to: r.period_date } : { from: r.period_date, to: isDay(end) && end < last ? end : last }
    }).filter((r) => r.from <= r.to)
    case 'ml_sale_problems': return single(snap.saleProblemRows.map((r) => r.sale_date))
    case 'ml_top_sales': return single(snap.topSalesRows.map((r) => r.captured_on))
    case 'ml_promo_recommendations': return single(snap.promoRecRows.map((r) => r.captured_on))
  }
}
/** Bases em que cada dia deveria ter linha: só nelas um buraco é sinal de arquivo faltando. */
const DAILY = new Set<ReportKind>(['ml_sales', 'ml_ads', 'ml_ads_sales', 'ml_campaigns', 'ml_campaign_summary', 'ml_traffic'])

function daysOf(ranges: Range[]): Set<string> {
  const days = new Set<string>()
  for (const r of ranges) for (let d = r.from; d <= r.to; d = shiftDay(d, 1)) days.add(d)
  return days
}
function gapsOf(days: string[]): Range[] {
  const out: Range[] = []
  for (let i = 1; i < days.length; i++) {
    const next = shiftDay(days[i - 1], 1)
    if (next < days[i]) out.push({ from: next, to: shiftDay(days[i], -1) })
  }
  return out
}

type Check = { id: string; title: string; status: 'ok' | 'warning' | 'problem' | 'unavailable'; result: string; meaning: string; view: string }

export function buildDataQuality(snap: StoreSnapshot): Record<string, unknown> {
  const active = snap.activeBatches
  if (active.length === 0) return { status: 'unavailable', reason: 'Nenhuma planilha importada ainda.' }
  const covered = new Map(BASES.map((b) => [b.kind, daysOf(rangesOf(snap, b.kind))]))
  const latest = [...covered.values()].flatMap((d) => [...d]).sort().at(-1) ?? null
  const bases = BASES.map(({ kind, label, adds }) => {
    const files = active.filter((b) => b.dataset_type === kind)
    const days = [...covered.get(kind)!].sort()
    const read = files.reduce((s, b) => s + b.rows_read, 0)
    const quarantined = files.reduce((s, b) => s + b.rows_quarantined, 0)
    const fill = new Map<string, { used: boolean; filled: number; rows: number }>()
    for (const b of files) for (const c of b.columns?.fill ?? []) {
      const acc = fill.get(c.name) ?? { used: c.used, filled: 0, rows: 0 }
      fill.set(c.name, { used: acc.used || c.used, filled: acc.filled + c.filled, rows: acc.rows + b.columns!.rows })
    }
    const to = days.at(-1) ?? null
    return {
      kind, label, adds, imported: files.length > 0, files: files.length, rows_read: read, rows_valid: files.reduce((s, b) => s + b.rows_valid, 0), rows_quarantined: quarantined, quarantined_pct: m2(ratio(quarantined, read)),
      from: days[0] ?? null, to, days: days.length, gaps: DAILY.has(kind) ? gapsOf(days) : [], behind_days: to && latest ? Math.round((Date.parse(latest) - Date.parse(to)) / 86_400_000) : null,
      last_import: files.map((b) => b.created_at).sort().at(-1) ?? null, personal_columns: Math.max(0, ...files.map((b) => b.columns?.personal ?? 0)),
      columns: [...fill].map(([name, c]) => ({ name, used: c.used, filled_pct: m2(ratio(c.filled, c.rows)) })),
    }
  })

  const months = [...new Set([...covered.values()].flatMap((d) => [...d].map((x) => x.slice(0, 7))))].sort().slice(-13)
  const coverage = {
    months: months.map((m) => ({ month: m, label: `${ABBR[Number(m.slice(5)) - 1]}/${m.slice(2, 4)}` })),
    rows: BASES.filter((b) => DAILY.has(b.kind) && covered.get(b.kind)!.size > 0).map((b) => ({
      kind: b.kind, label: b.label,
      cells: months.map((m) => {
        const last = monthEnd(`${m}-01`)
        // O mês em curso é medido até o último dia que alguma base alcança.
        const total = Number((latest && latest < last ? latest : last).slice(8))
        return Math.round((ratio([...covered.get(b.kind)!].filter((d) => d.startsWith(m)).length, total) ?? 0))
      }),
    })),
  }

  // --- As bases fecham entre si? ---
  const sales = snap.salesLines
  const valid = sales.filter(recognized)
  const value = (list: typeof sales) => list.reduce((s, l) => s + (l.line_amount ?? 0), 0)
  const revenue = value(valid)
  const checks: Check[] = []
  const check = (c: Check) => checks.push(c)
  if (sales.length > 0) {
    const noValue = valid.filter((l) => l.line_amount === null).length
    check({ id: 'valor', title: 'Vendas com valor', status: noValue === 0 ? 'ok' : 'warning', result: noValue === 0 ? 'Todas as vendas válidas têm valor.' : `${int(noValue)} vendas válidas vieram sem valor.`, meaning: 'Sem valor, a venda conta no número de pedidos, mas não na receita.', view: 'dre' })
    const seen = new Map<string, number>()
    for (const l of sales) { const k = [l.order_number, l.listing_id, l.sku, l.variation, l.units, l.line_amount].join('|'); seen.set(k, (seen.get(k) ?? 0) + 1) }
    const repeated = [...seen.values()].filter((n) => n > 1).reduce((s, n) => s + n - 1, 0)
    check({ id: 'repetidas', title: 'Vendas repetidas', status: repeated === 0 ? 'ok' : 'warning', result: repeated === 0 ? 'Nenhum item repetido.' : `${int(repeated)} itens iguais no mesmo pedido.`, meaning: 'Item repetido infla receita e unidades.', view: 'dre' })
    const noSku = value(valid.filter((l) => !l.sku?.trim()))
    const skuPct = ratio(noSku, revenue) ?? 0
    check({ id: 'sku', title: 'Vendas com SKU', status: skuPct < 1 ? 'ok' : skuPct < 10 ? 'warning' : 'problem', result: `${pt(100 - skuPct)}% da receita tem SKU.`, meaning: 'Venda sem SKU recebe custo pelo número do anúncio.', view: 'costs' })
    // O leitor joga em "não detalhado" o que falta para fechar com a coluna Total: o tamanho dele diz quanto a planilha não explica.
    const closed = valid.filter((l) => l.ml_total !== null)
    const loose = closed.filter((l) => Math.abs(l.undetailed_deduction ?? 0) > 0.05)
    const looseSum = loose.reduce((s, l) => s + (l.undetailed_deduction ?? 0), 0)
    const loosePct = ratio(Math.abs(looseSum), value(closed)) ?? 0
    check({ id: 'repasse', title: 'Total de cada venda explicado pelas colunas', status: closed.length === 0 ? 'unavailable' : loosePct < 0.5 ? 'ok' : loosePct < 3 ? 'warning' : 'problem', result: closed.length === 0 ? 'A planilha não traz a coluna Total.' : loose.length === 0 ? `Tarifa, frete e ajustes explicam o total das ${int(closed.length)} vendas.` : `${int(loose.length)} de ${int(closed.length)} vendas têm desconto que a planilha não detalha: ${brl(looseSum)}, ${pt(loosePct)}% da receita.`, meaning: 'O desconto sem nome já está abatido no líquido; só não dá para dizer se é tarifa ou frete.', view: 'net-result' })
    const flagged = valid.filter((l) => l.ad_sale !== null).length
    check({ id: 'origem', title: 'Origem da venda informada', status: flagged === valid.length ? 'ok' : flagged > 0 ? 'warning' : 'problem', result: `${pt(ratio(flagged, valid.length) ?? 0)}% das vendas dizem se vieram de publicidade.`, meaning: 'É o que separa venda orgânica de venda por Ads.', view: 'sales-origin' })
  }
  const account = accountAds(snap, snap.dataRange.vendas?.from, snap.dataRange.vendas?.to)
  if (sales.length > 0 && account.revenue > 0) {
    const marked = value(sales.filter((l) => l.ad_sale === true && account.days.has(l.order_date)))
    const gap = ratio(account.revenue - marked, marked)
    if (gap !== null) check({ id: 'ads_vendas', title: 'Receita dos Ads × vendas marcadas', status: Math.abs(gap) < 3 ? 'ok' : Math.abs(gap) < 10 ? 'warning' : 'problem', result: `Ads declaram ${brl(account.revenue)}; a planilha marca ${brl(marked)} (${pt(gap)}%).`, meaning: 'As duas contam a venda antes de cancelamentos, então devem ficar próximas.', view: 'sales-origin' })
  }
  if (sales.length > 0 && snap.adsRows.length > 0) {
    const sold = new Set(sales.map((l) => digits(l.listing_id)))
    const withSale = snap.adsRows.filter((r) => r.attributed_revenue > 0)
    const linked = ratio(withSale.filter((r) => sold.has(digits(r.ad_id))).reduce((s, r) => s + r.attributed_revenue, 0), withSale.reduce((s, r) => s + r.attributed_revenue, 0)) ?? 0
    check({ id: 'anuncio_vendas', title: 'Anúncios de Ads encontrados nas vendas', status: linked >= 95 ? 'ok' : linked >= 80 ? 'warning' : 'problem', result: `${pt(linked)}% da receita atribuída está em anúncios que aparecem nas vendas.`, meaning: 'A ligação é pelo número do anúncio, nunca pelo título. O resto costuma ser venda indireta.', view: 'ads-listings' })
  }
  const spends = [
    { label: 'campanhas', rows: snap.campaignSummaryRows.map((r) => ({ from: r.week_from, to: r.week_to, v: r.spend })) },
    { label: 'anúncios', rows: snap.adsRows.map((r) => ({ from: r.period_start, to: r.period_end, v: r.spend })) },
    { label: 'espaços', rows: snap.campaignPlacementRows.map((r) => ({ from: r.week_from, to: r.week_to, v: r.spend })) },
  ].filter((s) => s.rows.length > 0)
  if (spends.length > 1) {
    const shared = spends.map((s) => daysOf(s.rows)).reduce((a, b) => new Set([...a].filter((d) => b.has(d))))
    const totals = spends.map((s) => ({ label: s.label, total: s.rows.filter((r) => shared.has(r.from) && shared.has(r.to)).reduce((x, r) => x + r.v, 0) }))
    const max = Math.max(...totals.map((t) => t.total))
    const spread = ratio(max - Math.min(...totals.map((t) => t.total)), max) ?? 0
    check({ id: 'gasto', title: 'Gasto de Ads entre relatórios', status: spread < 2 ? 'ok' : spread < 10 ? 'warning' : 'problem', result: `${totals.map((t) => `${t.label} ${brl(t.total)}`).join(', ')}: diferença de ${pt(spread)}%.`, meaning: 'Cada relatório deixa algo de fora (campanha encerrada, anúncio sem impressão). Para a conta, o app usa o mais completo em cada semana.', view: 'source-check' })
  }
  const trafficDays = covered.get('ml_traffic')!
  const trafficGross = snap.trafficRows.filter((r) => r.gross !== null)
  if (sales.length > 0 && trafficGross.length > 0) {
    const salesDays = covered.get('ml_sales')!
    const pick = snap.trafficRows.some((r) => r.grain === 'month') ? 'month' : 'day'
    const rows = trafficGross.filter((r) => r.grain === pick && (pick === 'day' ? salesDays.has(r.period_date) : salesDays.has(monthEnd(r.period_date)) || r.period_date.slice(0, 7) === snap.dataRange.vendas?.to.slice(0, 7)))
    const keys = new Set(rows.map((r) => (pick === 'day' ? r.period_date : r.period_date.slice(0, 7))))
    const report = rows.reduce((s, r) => s + r.gross!, 0)
    const own = value(sales.filter((l) => keys.has(pick === 'day' ? l.order_date : l.order_month) && trafficDays.has(l.order_date)))
    const gap = ratio(report - own, own)
    if (gap !== null) check({ id: 'trafego_vendas', title: 'Vendas brutas × desempenho da conta', status: Math.abs(gap) < 3 ? 'ok' : Math.abs(gap) < 10 ? 'warning' : 'problem', result: `Planilha ${brl(own)}; relatório da conta ${brl(report)} (${pt(gap)}%).`, meaning: 'Diferença grande costuma ser arquivo de vendas exportado antes do fim do período.', view: 'account-trend' })
  }

  const sum = (pick: (b: (typeof bases)[number]) => number) => bases.reduce((s, b) => s + pick(b), 0)
  const columns = bases.flatMap((b) => b.columns)
  const canceled = sales.length - valid.length
  const pipeline = [
    { id: 'arquivos', title: 'Arquivos recebidos', value: int(active.length), detail: `${bases.filter((b) => b.imported).length} de ${bases.length} tipos de base. O arquivo original não é alterado.` },
    { id: 'colunas', title: 'Colunas mapeadas', value: columns.length > 0 ? `${int(columns.filter((c) => c.used).length)} de ${int(columns.length)}` : null, detail: columns.length > 0 ? 'As demais não mudam nenhum indicador e estão listadas em cada base. Dados pessoais nunca são lidos.' : 'Arquivos importados antes desta versão não guardaram a lista de colunas. Importe de novo para ver.' },
    { id: 'linhas', title: 'Linhas aproveitadas', value: `${pt(ratio(sum((b) => b.rows_valid), sum((b) => b.rows_valid) + sum((b) => b.rows_quarantined)) ?? 100)}%`, detail: `${int(sum((b) => b.rows_read))} lidas; ${int(sum((b) => b.rows_quarantined))} separadas por erro.` },
    { id: 'regras', title: 'Regras de negócio', value: sales.length > 0 ? int(valid.length) : null, detail: sales.length > 0 ? `itens válidos; ${int(canceled)} cancelados ou devolvidos ficam fora da receita, mas contam nas taxas de perda.` : 'Sem planilha de vendas.' },
    { id: 'cruzamentos', title: 'Cruzamentos conferidos', value: `${checks.filter((c) => c.status === 'ok').length} de ${checks.length}`, detail: checks.some((c) => c.status !== 'ok') ? 'fecham sem ressalva; os outros estão explicados abaixo.' : 'fecham sem ressalva.' },
  ]
  const attention = [
    ...checks.filter((c) => c.status === 'problem').map((c) => `${c.title}: ${c.result}`),
    ...bases.filter((b) => b.gaps.length > 0).map((b) => { const n = b.gaps.reduce((s, g) => s + Math.round((Date.parse(g.to) - Date.parse(g.from)) / 86_400_000) + 1, 0); return `${b.label}: ${int(n)} ${n === 1 ? 'dia' : 'dias'} sem dado no meio do período.` }),
    ...bases.filter((b) => b.imported && DAILY.has(b.kind) && (b.behind_days ?? 0) > 3).map((b) => `${b.label} está ${int(b.behind_days!)} dias atrás da base mais recente.`),
  ]
  const saleDays = covered.get('ml_sales')!.size
  const adsDays = [...covered.get('ml_sales')!].filter((d) => account.days.has(d)).sort()
  if (saleDays > 0 && adsDays.length > 0 && adsDays.length < saleDays) attention.push(`Os Ads cobrem ${int(adsDays.length)} dos ${int(saleDays)} dias com venda, desde ${adsDays[0].split('-').reverse().join('/')}. Fora deles não há ACOS, TACOS nem lucro depois dos Ads.`)
  const warnings = checks.filter((c) => c.status === 'warning').length
  const problems = checks.filter((c) => c.status === 'problem').length
  return {
    status: 'ok', calculated_at: new Date().toISOString(), data_as_of: latest,
    headline: problems > 0 ? `${problems === 1 ? 'Um cruzamento não fecha' : `${problems} cruzamentos não fecham`}: confira antes de decidir.` : warnings > 0 ? `As bases fecham entre si, com ${warnings === 1 ? 'uma ressalva' : `${warnings} ressalvas`}.` : 'As bases fecham entre si.',
    attention, pipeline, bases, coverage, checks: checks.sort((a, b) => ['problem', 'warning', 'ok', 'unavailable'].indexOf(a.status) - ['problem', 'warning', 'ok', 'unavailable'].indexOf(b.status)),
  }
}
