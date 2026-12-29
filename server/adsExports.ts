import { shiftDay } from './costs'
import type { StoreSnapshot } from './mlAnalytics'
import { evidence, RULES as ALLOCATION, type Data } from './brandAllocation'

/**
 * Quais relatórios de publicidade baixar e com quais datas (docs/contracts/ads_exports.md). O Mercado Ads limita cada
 * exportação a 90 dias: o app aponta janelas vizinhas, sem buraco nem sobreposição, e a data em que o próximo dia se perde.
 */
export const LIMIT_DAYS = 90
const HISTORY_DAYS = 365
const MARGIN_DAYS = 7
type Range = { from: string; to: string }

const BASES = [
  { kind: 'ml_campaign_summary', label: 'Relatório de campanhas', where: 'Mercado Ads › Campanhas › Relatório de campanha', split: 'por dia', why: 'Histórico de cada campanha: separa o efeito da data do efeito do ajuste e dá base ao Plano de ajustes.', of: (d: StoreSnapshot) => d.campaignSummaryRows.map((r) => ({ from: r.week_from, to: r.week_to })) },
  { kind: 'ml_ads', label: 'Anúncios patrocinados', where: 'Mercado Ads › Relatórios › Anúncios patrocinados', split: 'por mês', why: 'Cada mês a mais vira um teste às cegas do que antecipa retorno. É a base mais útil para distribuir a verba.', of: (d: StoreSnapshot) => [...d.adsRows, ...d.adsIdleRows].map((r) => ({ from: r.period_start, to: r.period_end })) },
  { kind: 'ml_campaigns', label: 'Campanhas por espaço', where: 'Mercado Ads › Relatórios › Campanhas', split: 'por dia', why: 'Mostra em que espaço o gasto rende e inclui campanhas já encerradas.', of: (d: StoreSnapshot) => d.campaignPlacementRows.map((r) => ({ from: r.week_from, to: r.week_to })) },
  { kind: 'ml_ads_sales', label: 'Vendas por publicidade', where: 'Mercado Ads › Relatórios › Vendas', split: 'no período todo', why: 'Diz qual produto foi vendido em cada clique: separa venda direta de indireta.', of: (d: StoreSnapshot) => d.adsSalesRows.map((r) => ({ from: r.period_start, to: r.period_end })) },
] as const

function daysOf(ranges: readonly Range[]): Set<string> {
  const out = new Set<string>()
  for (const r of new Map(ranges.map((q) => [`${q.from}|${q.to}`, q])).values()) for (let d = r.from; d <= r.to; d = shiftDay(d, 1)) out.add(d)
  return out
}
/** Dias que faltam no intervalo, em janelas de até 90 dias, da mais nova para a mais velha. */
export function windowsFor(have: ReadonlySet<string>, from: string, to: string): Range[] {
  const out: Range[] = []
  let end: string | null = null
  let size = 0
  for (let d = to; d >= from; d = shiftDay(d, -1)) {
    if (!have.has(d)) { end ??= d; size += 1 }
    if (end !== null && (have.has(d) || size === LIMIT_DAYS || d === from)) {
      out.push({ from: have.has(d) ? shiftDay(d, 1) : d, to: end })
      end = null
      size = 0
    }
  }
  return out
}

export function buildAdsExports(data: Data, today: string): Record<string, unknown> {
  const yesterday = shiftDay(today, -1)
  const horizon = shiftDay(yesterday, 1 - HISTORY_DAYS)
  const sales = data.dataRange.vendas
  // Ads de dia sem venda importada não se compara com nada: a busca não passa do início da base de vendas.
  const from = sales && sales.from > horizon ? sales.from : horizon
  const items = BASES.map((b) => {
    const have = daysOf(b.of(data))
    const inside = [...have].filter((d) => d >= from && d <= yesterday).sort()
    const last = [...have].sort().at(-1) ?? null
    // Poucos dias novos esperam a próxima exportação: arquivo de 2 dias não muda leitura nenhuma.
    const until = last && last > shiftDay(yesterday, -14) && last < yesterday ? last : yesterday
    const windows = windowsFor(have, from, until)
    return {
      kind: b.kind, label: b.label, where: b.where, split: b.split, why: b.why, from: inside[0] ?? null, to: last, days: inside.length,
      windows: windows.map((w) => ({ ...w, days: Math.round((Date.parse(w.to) - Date.parse(w.from)) / 86_400_000) + 1, recent: w.to >= shiftDay(yesterday, 1 - LIMIT_DAYS) })),
      // Se o Mercado Ads só mostrar os últimos 90 dias, o primeiro dia não exportado some nesta data.
      export_by: last ? shiftDay(last, LIMIT_DAYS - MARGIN_DAYS) : null,
    }
  })
  const proof = evidence(data)
  const listing = items.find((i) => i.kind === 'ml_ads')!
  return {
    status: 'ok', calculated_at: new Date().toISOString(), today, history: { from, to: yesterday }, limit_days: LIMIT_DAYS, items,
    tests: { now: proof.tests.length, min_days: ALLOCATION.min_period_days, listing_windows: listing.windows.filter((w) => w.days >= 28).length },
  }
}
