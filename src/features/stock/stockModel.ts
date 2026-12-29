import type { Tone } from '../../design-system/primitives'

type Value = string | null
export type StockStatus = 'zerado' | 'repor_ja' | 'atencao' | 'folga' | 'poucas_vendas' | 'sem_estoque'
export type StockItem = {
  sku: string; title: Value; listings: number; status: StockStatus; units: number; revenue: Value; pace_per_day: Value; stock_now: number | null; counted: number | null; counted_on: Value
  source: 'manual' | 'cadastro' | 'top_vendas' | null; sold_after: number; days_left: Value; days_min: Value; days_max: Value; runs_out_on: Value; lost_revenue: Value; buy_units: number | null; last_sale: string; bar_pct: number | null
}
export type Stopped = {
  status: 'ok' | 'insufficient_history'; reason?: string; weekly_revenue?: Value
  rows: Array<{ listing_id: string; title: Value; sku: Value; last_sale: string; units_before: number; expected_units: Value; weekly_revenue: Value; stock: number | null; stock_known: boolean; in_ads: boolean }>
  backtest: { alerts: number; stayed_pct: string; others: number; others_stayed_pct: string; from: string; to: string } | null
}
/** Resposta de /management/stock-risk (docs/contracts/stock_risk.md). */
export type StockRisk = { status: 'unavailable'; reason: string } | {
  status: 'ok'; headline: string; data_as_of: string; window: { from: string; to: string; days: number }; lead: { days: number; informed: boolean }; lead_bar_pct: number; rules: { cover_days: number; min_units: number }
  totals: { skus: number; informed: number; informed_revenue_pct: Value; lost_revenue: Value; counts: Record<StockStatus, number> }
  rows: StockItem[]; page: number; page_size: number; filtered_total: number; stopped: Stopped
}
export type PasteResult = { saved: number; rejected: Array<{ line: number; text: string; reason: string }> }

export const STATUS: Record<StockStatus, { label: string; tone: Tone; bar: string }> = {
  zerado: { label: 'Zerado', tone: 'negative', bar: 'bg-negative' }, repor_ja: { label: 'Repor já', tone: 'negative', bar: 'bg-negative' }, atencao: { label: 'Atenção', tone: 'warning', bar: 'bg-warning' },
  folga: { label: 'Com folga', tone: 'positive', bar: 'bg-positive' }, poucas_vendas: { label: 'Poucas vendas', tone: 'neutral', bar: 'bg-muted' }, sem_estoque: { label: 'Falta informar', tone: 'neutral', bar: 'bg-muted' },
}
export const SOURCE = { manual: 'contado por você', cadastro: 'cadastro importado', top_vendas: 'relatório Top vendas' } as const
/** Data de hoje no fuso da pessoa, no formato do campo de data. */
export const today = () => new Date().toLocaleDateString('sv-SE')
