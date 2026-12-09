/**
 * Linhas da cascata de resultado (do faturamento bruto à contribuição após Ads), montadas a partir do que o servidor
 * entrega. Nada aqui calcula resultado: só escolhe rótulo, sinal de exibição e o que é "não informado".
 */

export const MASK = '••••••'

/** Cascata de um anúncio (backend/app/analytics/listing_economics.py). Texto decimal ou null quando o dado não existe. */
export type Economics = {
  source: 'vendas'
  lines: number
  allocated_lines: number
  units: string | null
  gross: string
  gross_ads: string
  gross_organic: string
  cancelled: string
  refunds: string | null
  fee: string | null
  shipping: string | null
  bonus: string | null
  other_deductions: string | null
  repasse: string | null
  tax: string | null
  packaging: string | null
  before_cost_before_ads: string | null
  product_cost: string | null
  contribution_before_ads: string | null
  spend: string | null
  ads_revenue: string | null
  after_ads_before_cost: string | null
  contribution_after_ads: string | null
  unit_cost: string | null
  acos: string | null
  tacos: string | null
  tax_rate: string | null
  tax_included: boolean
  packaging_included: boolean
  ads_known: boolean
  missing: string[]
  pct_of_gross: Record<string, string | null>
  masked?: boolean
}

export type WithCost = {
  listings: number
  gross: string
  share_of_gross_pct: string | null
  before_cost_before_ads: string | null
  product_cost: string | null
  contribution_before_ads: string | null
  spend: string | null
  contribution_after_ads: string | null
  pct_of_gross: Record<string, string | null>
}

/** Cascata do período, somada sobre os anúncios com venda no relatório de Vendas. */
/** Conferência do relatório de Vendas contra o de desempenho: Vendas que cobre só parte do período dá cascata menor. */
export type SalesVsReport = {
  report_gross: string
  sales_gross: string
  ratio_pct: string | null
  matches: boolean
  /** "below": Vendas soma menos que o desempenho; "above": soma mais; "ok": confere; null: sem base de comparação. */
  direction: 'ok' | 'below' | 'above' | null
}

export type EconomicsSummary = {
  listings: number
  unmatched_gross: string | null
  sales_vs_report: SalesVsReport
  gross: string
  gross_ads: string
  gross_organic: string
  ads_share_pct: string | null
  cancelled: string
  refunds: string | null
  fee: string | null
  shipping: string | null
  bonus: string | null
  other_deductions: string | null
  repasse: string | null
  tax: string | null
  packaging: string | null
  before_cost_before_ads: string | null
  spend: string | null
  after_ads_before_cost: string | null
  pct_of_gross: Record<string, string | null>
  with_cost: WithCost
  tax_rate: string | null
  tax_included: boolean
  packaging_included: boolean
  ads: { known: boolean; coverage_pct: string; covered_days: number; period_days: number; excluded: { from: string; to: string }[] } | null
  masked?: boolean
}

export type CascadeRow = {
  id: string
  label: string
  /** Valor com o sinal que a tela mostra (saída com "-"); null = não informado. */
  value: string | null
  pct: string | null
  kind: 'total' | 'sub' | 'out' | 'in' | 'result' | 'unknown' | 'heading'
  note?: string
}

/** Mostra uma saída com sinal de menos (o servidor entrega o valor positivo). */
function out(value: string | null): string | null {
  if (value === null || value === MASK) return value
  return value.startsWith('-') ? value.slice(1) : value === '0.00' ? value : `-${value}`
}

function pct(map: Record<string, string | null>, name: string): string | null {
  return map[name] ?? null
}

function costBlock(e: {
  cost: string | null; contribBefore: string | null; contribAfter: string | null
  pct: Record<string, string | null>; scope: string; adsKnown: boolean
}): CascadeRow[] {
  const scoped = e.scope ? ` ${e.scope}` : ''
  const hasCost = e.cost !== null
  return [
    {
      id: 'cost', label: `Custo do produto${scoped}`, value: out(e.cost), pct: pct(e.pct, 'product_cost'),
      kind: hasCost ? 'out' : 'unknown', note: hasCost ? undefined : 'Opcional. Informe na tabela para ver a contribuição.',
    },
    {
      id: 'contribution_before', label: `Contribuição antes do Ads${scoped}`, value: e.contribBefore, pct: pct(e.pct, 'contribution_before_ads'),
      kind: hasCost ? 'result' : 'unknown',
    },
    {
      id: 'contribution_after', label: `Contribuição após Ads${scoped}`, value: e.contribAfter, pct: pct(e.pct, 'contribution_after_ads'),
      kind: hasCost && e.adsKnown ? 'result' : 'unknown',
    },
  ]
}

const TARIFA_NOTE = 'Coluna “Tarifa de venda e impostos” do Vendas, mais parcelamento e acréscimo no preço. Não inclui o imposto da sua empresa.'
const TAX_NOTE = 'Não declarado em Custos e dados › Configurações: a conta fica antes do imposto.'
const ADS_NOTE = 'Sem relatório de Ads que cubra o período: o gasto não entra.'

/** Cascata de um anúncio. */
export function cascadeForListing(e: Economics): CascadeRow[] {
  const p = e.pct_of_gross
  const rows: CascadeRow[] = [
    { id: 'gross', label: 'Vendas brutas', value: e.gross, pct: '100.00', kind: 'total' },
    { id: 'gross_ads', label: 'com Ads (venda por publicidade)', value: e.gross_ads, pct: pct(p, 'gross_ads'), kind: 'sub' },
    { id: 'gross_organic', label: 'sem Ads', value: e.gross_organic, pct: pct(p, 'gross_organic'), kind: 'sub' },
    { id: 'refunds', label: 'Cancelamentos e devoluções', value: out(e.refunds), pct: pct(p, 'refunds'), kind: e.refunds === null ? 'unknown' : 'out' },
    { id: 'fee', label: 'Tarifa do Mercado Livre', value: out(e.fee), pct: pct(p, 'fee'), kind: e.fee === null ? 'unknown' : 'out', note: TARIFA_NOTE },
    { id: 'shipping', label: 'Frete pago por você', value: out(e.shipping), pct: pct(p, 'shipping'), kind: e.shipping === null ? 'unknown' : 'out' },
    { id: 'bonus', label: 'Bônus do Mercado Livre', value: e.bonus, pct: pct(p, 'bonus'), kind: e.bonus === null ? 'unknown' : 'in' },
  ]
  if (e.other_deductions !== null && e.other_deductions !== '0.00') {
    rows.push({ id: 'other', label: 'Outras deduções do Mercado Livre', value: e.other_deductions, pct: pct(p, 'other_deductions'), kind: 'out', note: 'O Total do relatório desconta valores sem coluna própria.' })
  }
  rows.push({ id: 'repasse', label: 'Chega na sua conta', value: e.repasse, pct: pct(p, 'repasse'), kind: 'total' })
  rows.push(e.tax_included
    ? { id: 'tax', label: `Imposto (${e.tax_rate}% da venda reconhecida)`, value: out(e.tax), pct: pct(p, 'tax'), kind: 'out' }
    : { id: 'tax', label: 'Imposto (não informado)', value: null, pct: null, kind: 'unknown', note: TAX_NOTE })
  if (e.packaging_included) rows.push({ id: 'packaging', label: 'Embalagem', value: out(e.packaging), pct: null, kind: 'out' })
  rows.push({ id: 'before', label: 'Sobra antes do custo do produto e do Ads', value: e.before_cost_before_ads, pct: pct(p, 'before_cost_before_ads'), kind: 'result' })
  rows.push(e.ads_known
    ? { id: 'ads', label: 'Gasto com Ads', value: out(e.spend), pct: pct(p, 'spend'), kind: 'out' }
    : { id: 'ads', label: 'Gasto com Ads', value: null, pct: null, kind: 'unknown', note: ADS_NOTE })
  rows.push({ id: 'after_before_cost', label: 'Sobra após Ads, antes do custo do produto', value: e.after_ads_before_cost, pct: pct(p, 'after_ads_before_cost'), kind: e.ads_known ? 'result' : 'unknown' })
  rows.push(...costBlock({
    cost: e.product_cost, contribBefore: e.contribution_before_ads, contribAfter: e.contribution_after_ads,
    pct: p, scope: '', adsKnown: e.ads_known,
  }))
  return rows
}

/** Cascata do período (todos os anúncios com venda no relatório de Vendas). */
export function cascadeForSummary(s: EconomicsSummary): CascadeRow[] {
  const p = s.pct_of_gross
  const rows: CascadeRow[] = [
    { id: 'gross', label: 'Vendas brutas', value: s.gross, pct: '100.00', kind: 'total' },
    { id: 'gross_ads', label: 'com Ads (venda por publicidade)', value: s.gross_ads, pct: pct(p, 'gross_ads'), kind: 'sub' },
    { id: 'gross_organic', label: 'sem Ads', value: s.gross_organic, pct: pct(p, 'gross_organic'), kind: 'sub' },
    { id: 'refunds', label: 'Cancelamentos e devoluções', value: out(s.refunds), pct: pct(p, 'refunds'), kind: s.refunds === null ? 'unknown' : 'out' },
    { id: 'fee', label: 'Tarifa do Mercado Livre', value: out(s.fee), pct: pct(p, 'fee'), kind: s.fee === null ? 'unknown' : 'out', note: TARIFA_NOTE },
    { id: 'shipping', label: 'Frete pago por você', value: out(s.shipping), pct: pct(p, 'shipping'), kind: s.shipping === null ? 'unknown' : 'out' },
    { id: 'bonus', label: 'Bônus do Mercado Livre', value: s.bonus, pct: pct(p, 'bonus'), kind: s.bonus === null ? 'unknown' : 'in' },
  ]
  if (s.other_deductions !== null && s.other_deductions !== '0.00') {
    rows.push({ id: 'other', label: 'Outras deduções do Mercado Livre', value: s.other_deductions, pct: null, kind: 'out', note: 'O Total do relatório desconta valores sem coluna própria.' })
  }
  rows.push({ id: 'repasse', label: 'Chega na sua conta', value: s.repasse, pct: pct(p, 'repasse'), kind: 'total' })
  rows.push(s.tax_included
    ? { id: 'tax', label: `Imposto (${s.tax_rate}% da venda reconhecida)`, value: out(s.tax), pct: null, kind: 'out' }
    : { id: 'tax', label: 'Imposto (não informado)', value: null, pct: null, kind: 'unknown', note: TAX_NOTE })
  if (s.packaging_included) rows.push({ id: 'packaging', label: 'Embalagem', value: out(s.packaging), pct: null, kind: 'out' })
  rows.push({ id: 'before', label: 'Sobra antes do custo do produto e do Ads', value: s.before_cost_before_ads, pct: pct(p, 'before_cost_before_ads'), kind: 'result' })
  const adsKnown = s.ads?.known === true
  rows.push(adsKnown
    ? { id: 'ads', label: 'Gasto com Ads', value: out(s.spend), pct: pct(p, 'spend'), kind: 'out' }
    : { id: 'ads', label: 'Gasto com Ads', value: null, pct: null, kind: 'unknown', note: s.ads ? `O relatório de Ads cobre ${s.ads.covered_days} de ${s.ads.period_days} dias do período.` : ADS_NOTE })
  rows.push({ id: 'after_before_cost', label: 'Sobra após Ads, antes do custo do produto', value: s.after_ads_before_cost, pct: pct(p, 'after_ads_before_cost'), kind: adsKnown ? 'result' : 'unknown' })
  const w = s.with_cost
  if (w.listings > 0) {
    rows.push({
      id: 'with_cost', kind: 'heading', value: null, pct: null,
      label: `Com o custo do produto — só dos ${w.listings} anúncios que têm custo (${w.share_of_gross_pct ?? '—'}% das vendas brutas). Percentuais sobre as vendas deles.`,
    })
    rows.push({ id: 'wc_before', label: 'Sobra antes do custo do produto e do Ads (desses anúncios)', value: w.before_cost_before_ads, pct: pct(w.pct_of_gross, 'before_cost_before_ads'), kind: 'sub' })
  }
  rows.push(...costBlock({
    cost: w.listings > 0 ? w.product_cost : null, contribBefore: w.listings > 0 ? w.contribution_before_ads : null,
    contribAfter: w.listings > 0 ? w.contribution_after_ads : null, pct: w.pct_of_gross,
    scope: w.listings > 0 ? '(desses anúncios)' : '', adsKnown,
  }))
  return rows
}
