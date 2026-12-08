import { saveBlob } from '../../lib/api'
import { formatInteger, formatMoney, formatPercent, formatMultiple } from '../../lib/format'
import { type Analysis } from './types'

export const money = (value: number | string) => formatMoney(String(value), 'BRL')

export const percentPoints = (value: number | string) => formatPercent(String(value))

export const displayCount = (value: unknown) => {
  if (typeof value !== 'number' && typeof value !== 'string') return '—'
  const parsed = Number(value)
  return Number.isFinite(parsed) ? formatInteger(parsed) : 'Indisponível'
}

export const chartLabel = (item: Analysis) => {
  const title = item.ad_title ?? item.title
  return title.length > 20 ? `${title.slice(0, 19)}…` : title
}

export const compactMoney = (value: number | string) =>
  typeof value === 'string'
    ? value
    : value >= 1000
      ? `R$ ${(value / 1000).toFixed(value >= 100000 ? 0 : 1).replace('.', ',')}k`
      : money(value)

export const exactDecimal = (value: string, precision: number) => {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) return '—'
  const [, sign, whole, fraction = ''] = match
  const scale = 10n ** BigInt(precision)
  let scaled = BigInt(whole) * scale + BigInt((fraction + '0'.repeat(precision)).slice(0, precision) || '0')
  if ((fraction[precision] ?? '0') >= '5') scaled += 1n
  const groupedWhole = new Intl.NumberFormat('pt-BR').format(scaled / scale)
  const decimalPart = precision ? `,${String(scaled % scale).padStart(precision, '0')}` : ''
  return `${sign ? '-' : ''}${groupedWhole}${decimalPart}`
}

export const exactMoney = (value: string) => {
  const formatted = exactDecimal(value, 2)
  if (formatted === '—') return formatted
  return formatted.startsWith('-') ? `-R$ ${formatted.slice(1)}` : `R$ ${formatted}`
}

export const analysisExportColumns: Array<[keyof Analysis, string]> = [
  ['id', 'ID da análise'],
  ['title', 'Produto'],
  ['campaign_name', 'Campanha'],
  ['ad_title', 'Anúncio'],
  ['sku', 'SKU'],
  ['listing_type', 'Modalidade'],
  ['sale_price', 'Preço de venda'],
  ['cogs', 'COGS unitário'],
  ['packaging_cost', 'Embalagem'],
  ['platform_fee_percent', 'Tarifa (%)'],
  ['tax_rate_percent', 'Imposto (%)'],
  ['organic_revenue', 'Receita orgânica'],
  ['organic_units', 'Unidades orgânicas'],
  ['organic_clicks', 'Cliques orgânicos'],
  ['current_spend', 'Gasto Ads'],
  ['current_revenue', 'Receita atribuída Ads'],
  ['ads_units', 'Unidades Ads'],
  ['ads_clicks', 'Cliques Ads'],
  ['current_acos_percent', 'ACOS (%)'],
  ['break_even_acos_percent', 'ACOS de equilíbrio (%)'],
  ['current_roas_multiple', 'ROAS (x)'],
  ['tacos_percent', 'TACOS (%)'],
  ['contribution_after_ads', 'Contribuição pós-Ads'],
  ['contribution_margin_percent', 'Margem de contribuição (%)'],
  ['ads_revenue_share_percent', 'Participação Ads na receita (%)'],
  ['lost_impression_share_budget', 'Impressões perdidas por orçamento (%)'],
  ['lost_impression_share_rank', 'Impressões perdidas por rank (%)'],
  ['health_cluster', 'Classificação'],
  ['recommended_action', 'Próximo passo sugerido'],
  ['analyst_notes', 'Notas do analista'],
]

export const recommendedActionLabels: Record<string, string> = {
  scale_budget: 'Avaliar aumento de verba',
  reduce_bid: 'Revisar lance de CPC',
  pause_ad: 'Avaliar pausa do anúncio',
  adjust_price: 'Revisar preço ou promoção',
  maintain: 'Manter e monitorar',
}

export const recommendedActionLabel = (action: string) => recommendedActionLabels[action] ?? action

export const csvCell = (value: unknown) => {
  const text = typeof value === 'number'
    ? value.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 20 })
    : value == null
      ? ''
      : String(value)
  const safeText = typeof value === 'string' && /^[\s\u0000-\u001f]*[=+\-@]/.test(text)
    ? `'${text}`
    : text
  return `"${safeText.replace(/"/g, '""')}"`
}

export const saveDownload = saveBlob

export const exportAnalysesCsv = (analyses: Analysis[], filePrefix: string) => {
  const lines = [
    analysisExportColumns.map(([, label]) => csvCell(label)).join(';'),
    ...analyses.map((analysis) =>
      analysisExportColumns.map(([key]) => csvCell(
        key === 'recommended_action'
          ? recommendedActionLabel(analysis.recommended_action)
          : analysis[key],
      )).join(';'),
    ),
  ]
  const contents = `\ufeff${lines.join('\r\n')}\r\n`
  saveDownload(
    new Blob([contents], { type: 'text/csv;charset=utf-8' }),
    `${filePrefix}-${new Date().toISOString().slice(0, 10)}.csv`,
  )
}

export const multiple = (value: number | string) => formatMultiple(String(value))
