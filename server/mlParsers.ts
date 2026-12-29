import crypto from 'node:crypto'
import ExcelJS from 'exceljs'

export type ReportKind =
  | 'ml_sales'
  | 'ml_ads'
  | 'ml_ads_sales'
  | 'ml_campaigns'
  | 'ml_campaign_summary'
  | 'ml_traffic'
  | 'ml_listing_performance'
  | 'ml_business_evolution'
  | 'ml_top_sales'
  | 'ml_promo_recommendations'
  | 'ml_sale_problems'

export type Hints = {
  period_start?: string
  period_end?: string
  captured_on?: string
}

export type QuarantineReason = { message: string; rows: number }

export type SalesLine = {
  batch_id: string
  order_number: string
  order_date: string // YYYY-MM-DD
  order_month: string // YYYY-MM
  status_original: string
  status_norm: 'entregue' | 'cancelada' | 'devolvida' | 'outro'
  units: number
  line_amount: number | null
  sale_fee: number | null
  shipping_cost: number | null
  refund_amount: number | null
  bonus_amount: number | null
  ml_total: number | null
  /** Desconto embutido no Total que o relatório não detalha em nenhuma coluna (positivo = saiu do vendedor). */
  undetailed_deduction?: number | null
  ad_sale: boolean | null
  sku: string | null
  listing_id: string | null
  title: string | null
  variation: string | null
  unit_price: number | null
  listing_type: string | null
  listing_tier?: 'classic' | 'premium' | 'unknown'
  logistic_type?: 'full' | 'non_full' | 'unknown'
  logistic_label?: string | null
  allocated_from_pack: boolean
  /** Itens que saíram no mesmo envio (pacote); ausente = 1. */
  shipment_items?: number
  store?: string | null
  /** Estado de entrega. É a única informação de endereço lida, e só entra em totais. */
  uf?: string | null
  buyer_type?: 'empresa' | 'pessoa' | null
  invoice_status?: string | null
  /** Devolução revisada pelo Mercado Livre: `false` = não voltou apta para venda. */
  resellable?: boolean | null
}

export type MlListingTier = 'classic' | 'premium' | 'unknown'
export type MlLogisticType = 'full' | 'non_full' | 'unknown'

export function normalizeListingTier(raw: string | null | undefined): MlListingTier {
  const folded = foldText(raw)
  if (!folded) return 'unknown'
  if (folded.includes('premium') || folded.includes('gold pro') || folded.includes('gold_pro')) return 'premium'
  if (folded.includes('classic') || folded.includes('classico') || folded.includes('gold special') || folded.includes('gold_special')) return 'classic'
  return 'unknown'
}

export function normalizeLogisticType(raw: string | null | undefined): MlLogisticType {
  const folded = foldText(raw)
  if (!folded) return 'unknown'
  if (folded.includes('full') || folded.includes('fulfillment')) return 'full'
  if (
    folded.includes('coleta') ||
    folded.includes('colecta') ||
    folded.includes('agencia') ||
    folded.includes('flex') ||
    folded.includes('correio') ||
    folded.includes('correo') ||
    folded.includes('mercado envios') ||
    folded.includes('places') ||
    folded.includes('me2') ||
    folded.includes('self_service') ||
    folded.includes('drop_off') ||
    folded.includes('cross_docking') ||
    folded.includes('xd_drop_off') ||
    folded.includes('retirar') ||
    folded.includes('a combinar') ||
    folded.includes('acuerdo con')
  ) {
    return 'non_full'
  }
  return 'unknown'
}

export type TrafficRow = {
  batch_id: string
  grain: 'day' | 'month'
  period_date: string // YYYY-MM-DD (first of month for monthly)
  visits_unique: number | null
  visits_total: number | null
  likes: number | null
  intent_visitors: number | null
  intent_units: number | null
  intent_count: number | null
  intent_value: number | null
  sales_count: number | null
  buyers: number | null
  units: number | null
  gross: number | null
  partial: boolean
}

export type ListingPerfRow = {
  batch_id: string
  period_start: string
  period_end: string
  listing_id: string
  title: string | null
  status: string | null
  variation: string | null
  sku: string | null
  quality: string | null
  experience: string | null
  visits_unique: number | null
  sales_count: number | null
  buyers: number | null
  units: number | null
  gross: number | null
  share_pct: number | null
  conversion_sales_pct: number | null
  conversion_buyers_pct: number | null
  /** Visitas do anúncio inteiro. `visits_unique` só vem na 1ª variação para a soma não repetir a visita. */
  listing_visits?: number | null
  opinions_total?: number | null
  opinions_bad?: number | null
  opinions_good?: number | null
}

export type BusinessRow = {
  batch_id: string
  row_kind: 'month' | 'price_band' | 'buyer_type'
  period_start: string
  period_end: string
  label: string // YYYY-MM for month, band text or buyer type label
  visits: number | null
  unique_buyers: number | null
  new_buyers: number | null
  existing_buyers: number | null
  repurchase_pct: number | null
  sales_count: number | null
  units: number | null
  gross: number | null
  conversion_pct: number | null
  avg_ticket: number | null
  canceled_count: number | null
  canceled_value: number | null
  returned_count: number | null
  returned_value: number | null
  buyers_pct: number | null
  sales_share_pct: number | null
}

export type AdsRow = {
  batch_id: string
  period_start: string
  period_end: string
  campaign: string
  ad_id: string
  title: string | null
  status: string | null
  impressions: number
  clicks: number
  spend: number
  attributed_revenue: number
  direct_orders: number | null
  indirect_orders: number | null
  total_orders: number
  direct_revenue: number | null
  indirect_revenue: number | null
  has_activity: boolean
}

/** Anúncio que está em campanha e não teve nenhuma impressão no relatório inteiro. */
export type AdsIdleRow = {
  batch_id: string
  period_start: string
  period_end: string
  campaign: string
  ad_id: string
  title: string | null
  status: string | null
}

export type SaleProblemRow = {
  batch_id: string
  sale_date: string
  order_number: string
  title: string | null
  kind: 'cancelamento' | 'reclamacao' | 'nao_informado'
  problem_type: string | null
  problem_detail: string | null
  claim_number: string | null
  claim_date: string | null
  affects_reputation: boolean | null
  exclusion: string | null
}

export type CampaignSummaryRow = {
  batch_id: string
  campaign: string
  status: string | null
  daily_budget: number | null
  roas_target: number | null
  week_from: string
  week_to: string
  impressions: number
  clicks: number
  spend: number
  revenue: number
  orders: number | null
  direct_orders: number | null
  indirect_orders: number | null
  direct_revenue: number | null
  indirect_revenue: number | null
  units: number | null
  share_won: number | null
  share_lost_budget: number | null
  share_lost_rank: number | null
  share_top_search: number | null
  shares_note: string | null
}

export type AdsSalesRow = {
  batch_id: string
  period_start: string
  period_end: string
  campaign_name: string
  sponsored_id: string
  sponsored_title: string | null
  sponsored_status: string | null
  sold_id: string
  sold_title: string | null
  same_listing: boolean
  orders: number
  revenue: number
}

export type CampaignPlacementRow = {
  batch_id: string
  campaign: string
  status: string | null
  daily_budget: number | null
  roas_target: number | null
  page: string
  placement: string
  week_from: string
  week_to: string
  impressions: number
  clicks: number
  spend: number
  revenue: number
  orders: number
}

export type TopSalesRow = {
  batch_id: string
  captured_on: string // YYYY-MM-DD
  seller: string
  sku: string
  description: string
  stock: number | null
  units: number
  gross: number
}

export type PromoRecRow = {
  batch_id: string
  captured_on: string // YYYY-MM-DD
  item_id: string // e.g. MLB5029030670
  raw_item_id: string
  seller_amount: number | null
}

export type ParsedReport = {
  detected: ReportKind
  label: string
  label_description: string
  file_name: string
  file_hash: string
  sheet: string
  period: { from: string; to: string } | null
  periods: Array<{ from: string; to: string }>
  period_source: 'file' | 'informed' | 'file_name' | 'data'
  needs?: Array<'period'>
  rows_read: number
  rows_valid: number
  rows_quarantined: number
  rows_without_activity?: number
  quarantine_reasons: QuarantineReason[]
  warnings: string[]
  columns?: ReportColumns
  // Domain payloads
  sales_lines?: SalesLine[]
  traffic_rows?: TrafficRow[]
  traffic_grain?: 'day' | 'month'
  listing_perf_rows?: ListingPerfRow[]
  listing_sold_only?: boolean
  business_rows?: BusinessRow[]
  ads_rows?: AdsRow[]
  ads_idle_rows?: AdsIdleRow[]
  sale_problem_rows?: SaleProblemRow[]
  campaign_summary_rows?: CampaignSummaryRow[]
  campaign_placement_rows?: CampaignPlacementRow[]
  ads_sales_rows?: AdsSalesRow[]
  top_sales_rows?: TopSalesRow[]
  promo_rec_rows?: PromoRecRow[]
  // Preview summary metrics
  preview_stats: Record<string, unknown>
}

export type UnrecognizedReport = {
  detected: null
  recognized_as: string | null
  recognized_status: 'nao_precisa' | 'ainda_nao' | null
  message: string
  supported: string[]
}

export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024
export const MAX_ROWS = 500_000
export const MAX_COLUMNS = 256
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
const MAX_ZIP_RATIO = 100

/** Assinatura XLSX/XLSM (ZIP) esperada pelo conteúdo, não só pela extensão. */
export function hasZipSignature(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06))
  )
}

/** Metadados do ZIP sem descompactar: detecta VBA/macros e limites anti zip-bomb. */
export function inspectZipEntries(buffer: Buffer): { entries: string[]; hasMacros: boolean } {
  const entries: string[] = []
  let hasMacros = false
  let totalUncompressed = 0
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  let offset = 0
  while (offset + 30 <= buffer.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break
    const compressedSize = view.getUint32(offset + 18, true)
    const uncompressedSize = view.getUint32(offset + 22, true)
    const nameLen = view.getUint16(offset + 26, true)
    const extraLen = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const nameEnd = nameStart + nameLen
    if (nameEnd > buffer.length) break
    const name = buffer.subarray(nameStart, nameEnd).toString('utf-8')
    entries.push(name)
    if (/vbaProject|macros\/|vbaData/i.test(name)) hasMacros = true
    totalUncompressed += uncompressedSize
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('O arquivo descompactado passa do limite seguro de leitura.')
    }
    if (buffer.length > 0 && totalUncompressed / buffer.length > MAX_ZIP_RATIO && totalUncompressed > 1024 * 1024) {
      throw new Error('O arquivo parece compactado além do limite seguro de leitura.')
    }
    offset = nameEnd + extraLen + compressedSize
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) break
  }
  return { entries, hasMacros }
}

/** Valida o conteúdo antes do parser: extensão não prova formato nem ausência de macros. */
export function assertSafeReportBuffer(buffer: Buffer, fileName: string): void {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.csv')) {
    if (hasZipSignature(buffer)) {
      throw new Error('O conteúdo é uma planilha compactada, não um CSV. Renomeie ou reexporte como CSV.')
    }
    if (buffer.includes(0)) {
      throw new Error('O CSV contém bytes binários e não pode ser lido com segurança.')
    }
    return
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xlsm')) {
    if (!hasZipSignature(buffer)) {
      throw new Error('O conteúdo não é uma planilha XLSX válida, embora o nome termine em .xlsx/.xlsm.')
    }
    const { hasMacros } = inspectZipEntries(buffer)
    if (hasMacros) {
      throw new Error('O arquivo contém macros/VBA e foi recusado. Exporte uma cópia .xlsx sem macros.')
    }
    return
  }
  throw new Error('Formato não suportado. Envie arquivos .xlsx, .xlsm sem macros ou .csv.')
}

const SUPPORTED_LIST = [
  'Vendas BR (Seller Center → Vendas → Exportar)',
  'Product Ads por anúncio (Mercado Ads → Relatórios → Anúncios patrocinados)',
  'Vendas por publicidade (Mercado Ads → Relatórios → Vendas por publicidade)',
  'Relatório de campanha por período (Mercado Ads → Campanhas → Relatório de campanha)',
  'Campanhas por espaço (Mercado Ads → Campanhas → Relatório por espaço de publicidade)',
  'Desempenho dos produtos (Métricas → Desempenho dos produtos → Exportar)',
  'Desempenho das publicações (Métricas → Desempenho das publicações → Exportar)',
  'Evolução do negócio (Métricas → Evolução do negócio → Exportar)',
  'Vendas com problemas (Métricas → Reputação → Exportar)',
  'Top Vendas por SKU / Seller (ERP / Ranking exportado)',
  'Recomendações de promoções por rentabilidade (Central de Promoções → Modelo)',
]

const REPORT_META: Record<ReportKind, { label: string; description: string }> = {
  ml_sales: {
    label: 'Vendas BR',
    description: 'Pedidos, unidades, receita bruta, tarifas, fretes, cancelamentos e bônus. Colunas de comprador (nome, CPF, endereço, rastreio) nunca são lidas.',
  },
  ml_ads: {
    label: 'Product Ads por anúncio',
    description: 'Impressões, cliques, investimento, vendas e receita atribuída por campanha e anúncio no período do relatório.',
  },
  ml_ads_sales: {
    label: 'Vendas por publicidade',
    description: 'Combinação entre anúncio patrocinado e anúncio vendido, separando venda direta do próprio anúncio e venda cruzada.',
  },
  ml_campaigns: {
    label: 'Campanhas por espaço',
    description: 'Investimento e retorno de campanhas quebrado por página e espaço de publicidade.',
  },
  ml_campaign_summary: {
    label: 'Relatório de campanha (participação de impressões)',
    description: 'Totais por campanha e período com participação de impressões ganhas e perdidas por orçamento ou classificação.',
  },
  ml_traffic: {
    label: 'Desempenho dos produtos',
    description: 'Visitas únicas, intenção de compra, compradores únicos, vendas e vendas brutas da conta por dia ou mês.',
  },
  ml_listing_performance: {
    label: 'Desempenho das publicações',
    description: 'Visitas únicas, vendas e receita bruta por anúncio e variação no período exportado.',
  },
  ml_business_evolution: {
    label: 'Evolução do negócio',
    description: 'Visitas, compradores novos × existentes, recompra, vendas, cancelamentos e devoluções por mês, faixa de preço e tipo de comprador.',
  },
  ml_top_sales: {
    label: 'Top Vendas (ERP / Estoque)',
    description: 'Ranking de produtos mais vendidos com fabricante/seller, código SKU, estoque disponível, quantidade e faturamento.',
  },
  ml_promo_recommendations: {
    label: 'Recomendações de promoções',
    description: 'Lista de anúncios elegíveis para promoções com base na rentabilidade (Central de Promoções do Mercado Livre).',
  },
  ml_sale_problems: {
    label: 'Vendas com problemas',
    description: 'Cancelamentos e reclamações por venda, com motivo, data da reclamação e efeito na reputação.',
  },
}

const MONTHS_PT: Record<string, number> = {
  jan: 1, janeiro: 1, ene: 1, enero: 1,
  fev: 2, fevereiro: 2, feb: 2,
  mar: 3, marco: 3,
  abr: 4, abril: 4, apr: 4,
  mai: 5, maio: 5, may: 5,
  jun: 6, junho: 6,
  jul: 7, julho: 7,
  ago: 8, agosto: 8, aug: 8,
  set: 9, setembro: 9, sep: 9,
  out: 10, outubro: 10, oct: 10,
  nov: 11, novembro: 11,
  dez: 12, dezembro: 12, dec: 12, dic: 12, diciembre: 12,
}

const MONTH_INDEX_LIST = [
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]

// Buyer PII columns that must NEVER be read or persisted from sales spreadsheets (PT-BR e ES).
// Comparação por palavra inteira: "cidade" não pode barrar "Venda por publicidade".
const NEVER_READ_PATTERN = new RegExp(
  `\\b(?:${[
    'comprador', 'cpf', 'cnpj', 'documento', 'endereco', 'cep', 'cidade',
    'inscricao', 'contribuinte', 'rastreamento', 'url de acompanhamento',
    'identificador do envio', 'dados pessoais', 'telefone', 'e ?mail', 'negocio',
    // Seller Center em espanhol
    'dni', 'domicilio', 'direccion', 'ciudad', 'codigo postal', 'contribuyente',
    'seguimiento', 'identificador de envio', 'datos personales', 'telefono', 'estado2',
  ].join('|')})\\b`,
)

export function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function foldText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function normKey(value: unknown): string {
  return foldText(value)
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9#% ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function cellToPrimitive(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null
  if (raw instanceof Date) return raw
  if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'string') return raw
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.richText)) {
      return (obj.richText as Array<{ text?: string }>).map((part) => String(part.text ?? '')).join('')
    }
    if ('result' in obj) {
      return obj.result === undefined ? null : cellToPrimitive(obj.result)
    }
    if ('formula' in obj || 'sharedFormula' in obj) {
      return null
    }
    if ('hyperlink' in obj && 'text' in obj) {
      return cellToPrimitive(obj.text)
    }
    if ('text' in obj && typeof obj.text === 'string') return obj.text
    if ('error' in obj) return null
    return null
  }
  return String(raw)
}

export function parseMlNumber(raw: unknown): number | null {
  const value = cellToPrimitive(raw)
  if (value === null || value === undefined || typeof value === 'boolean') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  let text = String(value)
    .replace(/\u00a0/g, ' ')
    .replace(/US\$|R\$|ARS|BRL|\$/gi, '')
    .trim()
  if (!text || ['-', '–', '—', 'n/a', 'null', 'nan', '#name?', '#value!', '#ref!', '#div/0!'].includes(text.toLowerCase())) {
    return null
  }
  const parenNeg = text.startsWith('(') && text.endsWith(')')
  if (parenNeg) text = text.slice(1, -1).trim()
  text = text.replace(/%/g, '').replace(/\s+/g, '')
  if (text.includes(',') && text.includes('.')) {
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(',', '.')
    } else {
      text = text.replace(/,/g, '')
    }
  } else if (text.includes(',')) {
    text = text.replace(',', '.')
  } else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '')
  }
  const parsed = Number(text)
  if (!Number.isFinite(parsed)) return null
  return parenNeg ? -parsed : parsed
}

export function parsePercentPoints(raw: unknown, isPctCell = false): number | null {
  const value = cellToPrimitive(raw)
  if (value === null || value === undefined || typeof value === 'boolean') return null
  if (typeof value === 'string') {
    const num = parseMlNumber(value)
    if (num === null) return null
    return num
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    return isPctCell ? Math.round(value * 10000) / 100 : value
  }
  return null
}

function toIsoDate(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return dt.toISOString().slice(0, 10)
}

export function parseMlDate(raw: unknown): string | null {
  const value = cellToPrimitive(raw)
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString().slice(0, 10)
  }
  if (typeof value === 'number') {
    // Excel serial date
    if (value < 36526 || value > 73415) return null
    const ms = Math.round((value - 25569) * 86400 * 1000)
    const dt = new Date(ms)
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10)
  }
  const text = foldText(String(value).replace(/^"+|"+$/g, ''))
  if (!text) return null
  // ISO YYYY-MM-DD or YYYY-MM-DDTHH...
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  // DD-mmm-YYYY (e.g. 24-ago-2026)
  const monShort = text.match(/^(\d{1,2})[-/\s]([a-z]{3,})[-/\s](\d{4})/)
  if (monShort) {
    const m = MONTHS_PT[monShort[2]] ?? MONTHS_PT[monShort[2].slice(0, 3)]
    if (m) return toIsoDate(Number(monShort[3]), m, Number(monShort[1]))
  }
  // Extended PT-BR/ES: "3 de dezembro de 2026 13:47 hs."
  const ext = text.match(/(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/)
  if (ext) {
    const m = MONTHS_PT[ext[2]] ?? MONTHS_PT[ext[2].slice(0, 3)]
    if (m) return toIsoDate(Number(ext[3]), m, Number(ext[1]))
  }
  // DD/MM/YYYY or DD/MM/YY
  const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/)
  if (dmy) {
    const yr = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3])
    return toIsoDate(yr, Number(dmy[2]), Number(dmy[1]))
  }
  return null
}

function parsePeriodFromText(text: string): { from: string; to: string } | null {
  const clean = foldText(text)
  const match = clean.match(/de\s+(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})\s+(?:ate|a)\s+(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/)
  if (!match) return null
  const m1 = MONTHS_PT[match[2]] ?? MONTHS_PT[match[2].slice(0, 3)]
  const m2 = MONTHS_PT[match[5]] ?? MONTHS_PT[match[5].slice(0, 3)]
  if (!m1 || !m2) return null
  const from = toIsoDate(Number(match[3]), m1, Number(match[1]))
  const to = toIsoDate(Number(match[6]), m2, Number(match[4]))
  return from && to && from <= to ? { from, to } : null
}

function parsePeriodFromFileName(fileName: string): { from: string; to: string } | null {
  const match = fileName.match(/(\d{4})[_-](\d{2})[_-](\d{2})[-_a-zA-Z]+(\d{4})[_-](\d{2})[_-](\d{2})/)
  if (match) {
    const from = toIsoDate(Number(match[1]), Number(match[2]), Number(match[3]))
    const to = toIsoDate(Number(match[4]), Number(match[5]), Number(match[6]))
    if (from && to && from <= to) return { from, to }
  }
  return null
}

function parseCapturedFromFileName(fileName: string): string | null {
  const dmy = fileName.match(/(\d{2})[_-](\d{2})[_-](\d{4})(?:[_-]\d{2}[_-]\d{2})?/)
  if (dmy) {
    const iso = toIsoDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]))
    if (iso) return iso
  }
  const ymd = fileName.match(/(\d{4})[_-](\d{2})[_-](\d{2})/)
  if (ymd) {
    const iso = toIsoDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]))
    if (iso) return iso
  }
  return null
}

function extractListingCode(raw: unknown): string | null {
  const s = String(cellToPrimitive(raw) ?? '').trim()
  if (!s) return null
  const m = s.match(/(MLB\d+|\d{6,})/i)
  return m ? m[1].toUpperCase() : s
}

function lastDayOfMonth(y: number, m: number): string {
  const dt = new Date(Date.UTC(y, m, 0))
  return dt.toISOString().slice(0, 10)
}

/** O relatório mensal traz só o nome do mês. Mês depois do fim do período pertence ao ano anterior (ex.: fev/26 a jan/27). */
function yearOfMonth(monthIndex: number, period: { from: string; to: string } | null, fallback: number): number {
  if (!period) return fallback
  const endYear = Number(period.to.slice(0, 4))
  const prior = `${endYear - 1}-${String(monthIndex + 1).padStart(2, '0')}`
  return monthIndex + 1 > Number(period.to.slice(5, 7)) && prior >= period.from.slice(0, 7) ? endYear - 1 : endYear
}

/** "27 setembro 2026 - 26 dezembro 2026" no topo dos relatórios de Mercado Ads. */
function parseAdsHeaderPeriod(text: string): { from: string; to: string } | null {
  const m = foldText(text).match(/(\d{1,2}) (?:de )?([a-z]+) (?:de )?(\d{4})\s*-\s*(\d{1,2}) (?:de )?([a-z]+) (?:de )?(\d{4})/)
  if (!m) return null
  const m1 = MONTHS_PT[m[2]] ?? MONTHS_PT[m[2].slice(0, 3)]
  const m2 = MONTHS_PT[m[5]] ?? MONTHS_PT[m[5].slice(0, 3)]
  if (!m1 || !m2) return null
  const from = toIsoDate(Number(m[3]), m1, Number(m[1]))
  const to = toIsoDate(Number(m[6]), m2, Number(m[4]))
  return from && to && from <= to ? { from, to } : null
}

function addQuarantine(map: Map<string, number>, message: string): void {
  map.set(message, (map.get(message) ?? 0) + 1)
}

function quarantineList(map: Map<string, number>): QuarantineReason[] {
  return Array.from(map.entries()).map(([message, rows]) => ({ message, rows }))
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function str2(n: number): string {
  return n.toFixed(2)
}

function str4(n: number): string {
  return n.toFixed(4)
}

function ratioStr(num: number, den: number, places = 2): string | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null
  return (num / den).toFixed(places)
}

type SheetData = { name: string; rows: unknown[][]; pctRows?: boolean[][] }

/** UTF-8 quando válido; senão Windows-1252, a codificação do CSV exportado pelo Seller Center. */
export function decodeCsv(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}

/** O título acima do cabeçalho pode não ter delimitador: vale a linha com mais ocorrências entre as primeiras. */
function detectDelimiter(text: string): string {
  const head = text.slice(0, 64 * 1024).split(/\r?\n/, 15)
  const most = (d: string) => Math.max(0, ...head.map((l) => l.split(d).length - 1))
  return most(';') > most(',') ? ';' : ','
}

function parseCsvRows(raw: string): unknown[][] {
  const text = raw.replace(/^\uFEFF/, '')
  const delim = detectDelimiter(text)
  const out: unknown[][] = []
  let cells: string[] = []
  let cur = ''
  let inQuotes = false
  const endRow = () => {
    cells.push(cur)
    cur = ''
    if (cells.some((c) => c.trim() !== '')) out.push(cells.slice(0, MAX_COLUMNS))
    cells = []
  }
  // Percorre o texto inteiro (e não linha a linha): campo entre aspas pode conter quebra de linha.
  for (let i = 0; i < text.length && out.length < MAX_ROWS; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch !== '"') cur += ch
      else if (text[i + 1] === '"') {
        cur += '"'
        i++
      } else inQuotes = false
    } else if (ch === '"' && cur.trim() === '') {
      cur = ''
      inQuotes = true
    } else if (ch === delim) {
      cells.push(cur)
      cur = ''
    } else if (ch === '\n') endRow()
    else if (ch !== '\r') cur += ch
  }
  if ((cur !== '' || cells.length > 0) && out.length < MAX_ROWS) endRow()
  return out
}

async function loadSheets(buffer: Buffer, fileName: string): Promise<SheetData[]> {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.csv')) {
    return [{ name: 'CSV', rows: parseCsvRows(decodeCsv(buffer)) }]
  }
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.xlsm')) {
    throw new Error('Formato não suportado. Envie arquivos .xlsx, .xlsm ou .csv.')
  }
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0])
  const sheets: SheetData[] = []
  for (const ws of wb.worksheets) {
    const rows: unknown[][] = []
    const pctRows: boolean[][] = []
    const maxR = Math.min(ws.rowCount || 0, MAX_ROWS)
    for (let r = 1; r <= maxR; r++) {
      const row = ws.getRow(r)
      if (!row || row.cellCount === 0) {
        rows.push([])
        pctRows.push([])
        continue
      }
      const vals = Array.isArray(row.values)
        ? row.values.slice(1, 1 + MAX_COLUMNS).map(cellToPrimitive)
        : []
      const pcts: boolean[] = []
      for (let c = 1; c <= vals.length; c++) {
        const fmt = row.getCell(c).numFmt
        pcts.push(typeof fmt === 'string' && fmt.includes('%'))
      }
      rows.push(vals)
      pctRows.push(pcts)
    }
    sheets.push({ name: ws.name, rows, pctRows })
  }
  return sheets
}

function isPctCell(sheet: SheetData, rowIdx: number, colIdx: number): boolean {
  if (colIdx < 0 || !sheet.pctRows) return false
  return Boolean(sheet.pctRows[rowIdx]?.[colIdx])
}

function headerSet(row: unknown[]): Set<string> {
  const s = new Set<string>()
  for (const v of row) {
    const k = normKey(v)
    if (k) s.add(k)
  }
  return s
}

function isPiiColumn(rawHeader: unknown): boolean {
  // normKey descarta o texto entre parênteses: "(pago pelo comprador)" descreve dinheiro, não é dado do comprador.
  return NEVER_READ_PATTERN.test(normKey(rawHeader))
}

/** Colunas do arquivo: as que o leitor usou, as que ignorou e quantas são do comprador (nunca lidas). */
export type ColumnFill = { name: string; used: boolean; filled: number }
export type ReportColumns = { read: string[]; ignored: string[]; personal: number; rows: number; fill: ColumnFill[] }

/** Colunas usadas por linha de cabeçalho durante a leitura (síncrona) de um arquivo. */
let columnTrace = new Map<unknown[], Set<number>>()

function traceColumns<T extends ParsedReport>(sheets: SheetData[], parse: () => T | null): T | null {
  columnTrace = new Map()
  const parsed = parse()
  const main = parsed ? [...columnTrace].sort((a, b) => b[1].size - a[1].size)[0] : undefined
  if (parsed && main) {
    const [header, used] = main
    const rows = sheets.find((sheet) => sheet.rows.includes(header))?.rows ?? []
    const at = rows.indexOf(header)
    const names = header.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim())
    // Nome repetido no arquivo ("Estado" da venda e do comprador) leva o nome do bloco, que vem na linha de cima.
    let section = ''
    const labels = names.map((name, i) => {
      section = String(rows[at - 1]?.[i] ?? '').trim() || section
      return name && names.indexOf(name) !== i && section ? `${name} (${section})` : name
    })
    const body = rows.slice(at + 1).filter((row) => row?.some((cell) => String(cell ?? '').trim() !== ''))
    const personal = (i: number) => isPiiColumn(header[i]) && !used.has(i)
    const fill = labels.flatMap((name, i): ColumnFill[] => (name && !personal(i)
      ? [{ name, used: used.has(i), filled: body.reduce((n, row) => n + (String(row[i] ?? '').trim() !== '' ? 1 : 0), 0) }] : []))
    parsed.columns = {
      read: fill.filter((c) => c.used).map((c) => c.name), ignored: fill.filter((c) => !c.used).map((c) => c.name),
      personal: labels.filter((name, i) => name && personal(i)).length, rows: body.length, fill,
    }
  }
  columnTrace = new Map()
  return parsed
}

function findHeaderCol(row: unknown[], prefixes: string[], skipPii = false): number {
  const index = searchHeaderCol(row, prefixes, skipPii)
  markColumns(row, index)
  return index
}

function markColumns(row: unknown[], ...indexes: number[]): void {
  for (const index of indexes) if (index >= 0) columnTrace.set(row, (columnTrace.get(row) ?? new Set()).add(index))
}

function searchHeaderCol(row: unknown[], prefixes: string[], skipPii: boolean): number {
  for (let i = 0; i < row.length; i++) {
    if (skipPii && isPiiColumn(row[i])) continue
    const k = normKey(row[i])
    if (!k) continue
    if (prefixes.some((p) => k === p || k.startsWith(p))) return i
  }
  return -1
}

function buildPeriodNeeds(parsed: ParsedReport, hints?: Hints): ParsedReport {
  if (parsed.period) return parsed
  if (hints?.period_start && hints?.period_end) {
    const from = parseMlDate(hints.period_start)
    const to = parseMlDate(hints.period_end)
    if (from && to && from <= to) {
      return { ...parsed, period: { from, to }, periods: [{ from, to }], period_source: 'informed' }
    }
  }
  return { ...parsed, needs: ['period'] }
}

// --- 1. Vendas BR (ml_sales) ---

const ORDER_HEADERS = ['n o de venda', 'n de venda', 'no de venda', 'numero de venda', '# de venta']
const SELLER_KEPT_MONEY = /(?:devolvemos|te demos) o dinheiro|te dimos el dinero|liberamos o dinheiro|devolucion rechazada/

/**
 * Situação da venda a partir do texto do Mercado Livre (PT-BR e ES), conferida com o dinheiro da linha.
 *
 * O texto sozinho engana: "Reclamação encerrada. Devolvemos o dinheiro" é dinheiro devolvido ao vendedor
 * (venda válida), e "No entregado" pode ter reembolso integral. Contrato: docs/contracts/ml_sales.md.
 */
export function classifySaleStatus(
  raw: string,
  money: { refund: number | null; total: number | null } = { refund: null, total: null },
): SalesLine['status_norm'] {
  const text = foldText(raw)
  if (text.includes('cancel')) return 'cancelada'
  const refunded = money.refund !== null && money.refund < 0
  if (SELLER_KEPT_MONEY.test(text) && !(refunded && (money.total ?? 0) <= 0)) return 'outro'
  // Reembolso parcial: a venda continua valendo; o valor reembolsado fica em refund_amount.
  if (text.includes('reembolso parcial') && (money.total ?? 0) > 0) return 'outro'
  if (/devol|devuel|reembols/.test(text)) return 'devolvida'
  if (refunded && money.total !== null && money.total <= 0) return 'devolvida'
  if (/\b(?:no|nao|para) entreg/.test(text)) return 'outro'
  if (/entreg|conclu|aprov/.test(text)) return 'entregue'
  return 'outro'
}

function tryParseSales(sheets: SheetData[], fileName: string, fileHash: string): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(12, sheet.rows.length); r++) {
      const row = sheet.rows[r]
      const keys = headerSet(row)
      const hasOrder = ORDER_HEADERS.some((k) => keys.has(k))
      const hasDate = [...keys].some((k) => k.startsWith('data de venda') || k.startsWith('data da venda') || k.startsWith('fecha de venta'))
      const hasRev = [...keys].some((k) => k.startsWith('receita por produtos') || k.startsWith('ingresos por productos'))
      if (!hasOrder || !hasDate || !hasRev) continue

      const col = {
        order_number: findHeaderCol(row, ORDER_HEADERS, true),
        order_date: findHeaderCol(row, ['data de venda', 'data da venda', 'fecha de venta'], true),
        status: findHeaderCol(row, ['estado'], true),
        status_detail: findHeaderCol(row, ['descricao do status', 'descripcion del estado'], true),
        pack: findHeaderCol(row, ['pacote de diversos produtos', 'paquete de varios productos'], true),
        units: findHeaderCol(row, ['unidades'], true),
        product_revenue: findHeaderCol(row, ['receita por produtos', 'ingresos por productos'], true),
        price_increase: findHeaderCol(row, ['receita por acrescimo no preco', 'ingreso por el interes en el precio'], true),
        installment_fee: findHeaderCol(row, ['taxa de parcelamento equivalente', 'cargo por financiacion equivalente'], true),
        sale_fee: findHeaderCol(row, ['tarifa de venda e impostos', 'cargo por venta e impuestos'], true),
        shipping_revenue: findHeaderCol(row, ['receita por envio', 'ingresos por envio'], true),
        shipping_fee: findHeaderCol(row, ['tarifas de envio', 'costos de envio'], true),
        shipping_exchange: findHeaderCol(row, ['custo de envio por troca de produto', 'costo de envio por cambio de producto'], true),
        shipping_declared: findHeaderCol(row, ['custo de envio com base nas medidas', 'costo de envio basado en medidas'], true),
        shipping_diff: findHeaderCol(row, ['custo por diferencas nas medidas', 'cargo por diferencias en medidas'], true),
        discounts_bonus: findHeaderCol(row, ['descontos e bonus', 'descuentos y bonificaciones'], true),
        refunds: findHeaderCol(row, ['cancelamentos e reembolsos', 'anulaciones y reembolsos'], true),
        total: findHeaderCol(row, ['total'], true),
        ad_sale: findHeaderCol(row, ['venda por publicidade', 'venta por publicidad'], true),
        sku: findHeaderCol(row, ['sku'], true),
        listing_id: findHeaderCol(row, ['# de anuncio', 'de anuncio', '# de publicacion'], true),
        title: findHeaderCol(row, ['titulo do anuncio', 'titulo de la publicacion'], true),
        variation: findHeaderCol(row, ['variacao', 'variante'], true),
        unit_price: findHeaderCol(row, ['preco unitario de venda do anuncio', 'precio unitario de venta de la publicacion'], true),
        listing_type: findHeaderCol(row, ['tipo de anuncio', 'tipo de publicacion'], true),
        logistic_type: findHeaderCol(
          row,
          ['forma de entrega', 'tipo de logistica', 'logistica', 'tipo de envio', 'modalidade de envio', 'envio pelo'],
          true,
        ),
        store: findHeaderCol(row, ['loja oficial', 'tienda oficial'], true),
        uf: row.findIndex((cell, i) => normKey(cell) === 'estado' && ['cidade', 'ciudad'].includes(normKey(row[i - 1]))),
        business: findHeaderCol(row, ['negocio']),
        invoice: findHeaderCol(row, ['nf-e em anexo', 'nfe em anexo', 'nf-e adjunta', 'nf e em anexo']),
        return_result: findHeaderCol(row, ['resultado'], true),
      }
      markColumns(row, col.uf)
      const get = (dataRow: unknown[], idx: number) => (idx >= 0 && idx < dataRow.length ? dataRow[idx] : null)
      const q = new Map<string, number>()
      const lines: SalesLine[] = []
      let minDate = ''
      let maxDate = ''
      let packs = 0
      let packHeaders = 0
      let packItems = 0
      let rowsRead = 0
      let linesWithoutMoney = 0

      const textOrNull = (value: unknown) => String(value ?? '').trim() || null

      // Pending pack money to allocate proportionally across subsequent child rows
      let activePack: {
        remaining: number
        line_amount: number | null
        sale_fee: number | null
        shipping_cost: number | null
        refund_amount: number | null
        bonus_amount: number | null
        ml_total: number | null
        undetailed_deduction: number | null
        logistic_label: string | null
        /** Dados do comprador e da nota vêm só na linha-mãe. */
        shared: Pick<SalesLine, 'store' | 'uf' | 'buyer_type' | 'invoice_status'>
        children: SalesLine[]
      } | null = null

      const flushPack = () => {
        if (!activePack) return
        const children = activePack.children
        const weights = children.map((c) => Math.max(0.01, (c.unit_price ?? 1) * Math.max(1, c.units)))
        const wSum = weights.reduce((a, b) => a + b, 0)
        if (wSum > 0 && children.length > 0) {
          const allocateField = (total: number | null, setter: (c: SalesLine, val: number) => void) => {
            if (total === null) return
            let allocated = 0
            children.forEach((c, idx) => {
              if (idx === children.length - 1) {
                setter(c, round2(total - allocated))
              } else {
                const part = round2((total * weights[idx]) / wSum)
                allocated = round2(allocated + part)
                setter(c, part)
              }
            })
          }
          allocateField(activePack.line_amount, (c, v) => { c.line_amount = v })
          allocateField(activePack.sale_fee, (c, v) => { c.sale_fee = v })
          allocateField(activePack.shipping_cost, (c, v) => { c.shipping_cost = v })
          allocateField(activePack.refund_amount, (c, v) => { c.refund_amount = v })
          allocateField(activePack.bonus_amount, (c, v) => { c.bonus_amount = v })
          allocateField(activePack.ml_total, (c, v) => { c.ml_total = v })
          allocateField(activePack.undetailed_deduction, (c, v) => { c.undetailed_deduction = v })
          children.forEach((c) => { c.allocated_from_pack = true; c.shipment_items = children.length })
          packItems += children.length
        }
        activePack = null
      }

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const orderNum = String(get(dr, col.order_number) ?? '').trim()
        if (!orderNum) continue
        rowsRead++

        const orderDate = parseMlDate(get(dr, col.order_date))
        if (!orderDate) {
          addQuarantine(q, 'Data de venda ausente ou ilegível.')
          continue
        }
        if (!minDate || orderDate < minDate) minDate = orderDate
        if (!maxDate || orderDate > maxDate) maxDate = orderDate

        const statusRaw = String(get(dr, col.status) ?? '').trim()
        const statusDetail = foldText(get(dr, col.status_detail))
        const packText = foldText(get(dr, col.pack))
        const packMatch = `${foldText(statusRaw)} ${statusDetail} ${packText}`.match(/(?:pacote|paquete) de\s+(\d+)/)

        const rev = parseMlNumber(get(dr, col.product_revenue))
        const inc = parseMlNumber(get(dr, col.price_increase))
        const inst = parseMlNumber(get(dr, col.installment_fee))
        const fee = parseMlNumber(get(dr, col.sale_fee))
        const shipRev = parseMlNumber(get(dr, col.shipping_revenue))
        const shipFee = parseMlNumber(get(dr, col.shipping_fee))
        const shipExchange = parseMlNumber(get(dr, col.shipping_exchange))
        const shipDecl = parseMlNumber(get(dr, col.shipping_declared))
        const shipDiff = parseMlNumber(get(dr, col.shipping_diff))
        const bonus = parseMlNumber(get(dr, col.discounts_bonus))
        const refunds = parseMlNumber(get(dr, col.refunds))
        const total = parseMlNumber(get(dr, col.total))

        const netCost = (vals: Array<number | null>) => {
          const present = vals.filter((v): v is number => v !== null)
          return present.length ? -present.reduce((a, b) => a + b, 0) : null
        }
        const saleFee = netCost([fee, inst, inc])
        // "Medidas declaradas" + "diferenças" costuma ser o detalhamento da tarifa de envio, não um custo a mais.
        const measured = round2((shipDecl ?? 0) + (shipDiff ?? 0))
        const isBreakdown = shipFee !== null && Math.abs(shipFee - measured) < 0.01
        const shippingCost = netCost([shipFee, shipExchange, shipRev, ...(isBreakdown ? [] : [shipDecl, shipDiff])])
        const refundAmt = refunds === null ? null : -refunds
        const undetailed =
          total === null || rev === null
            ? null
            : round2(rev - (saleFee ?? 0) - (shippingCost ?? 0) - (refundAmt ?? 0) + (bonus ?? 0) - total) + 0 // + 0: evita -0

        // Linha-mãe do pacote: traz o dinheiro, sem anúncio. Pode vir com outro texto ("Venta con solicitud de cambio").
        const hasListing = textOrNull(get(dr, col.listing_id)) !== null
        const hasSku = textOrNull(get(dr, col.sku)) !== null
        const isPackHeader = !hasListing && !hasSku && (packMatch !== null || (rev !== null && !textOrNull(get(dr, col.units))))
        const logisticLabelStr = textOrNull(get(dr, col.logistic_type))
        const business = foldText(get(dr, col.business))
        const shared = {
          store: textOrNull(get(dr, col.store)),
          uf: textOrNull(get(dr, col.uf)),
          buyer_type: business.startsWith('s') ? 'empresa' as const : business.startsWith('n') ? 'pessoa' as const : null,
          invoice_status: textOrNull(get(dr, col.invoice)),
        }
        const returned = foldText(get(dr, col.return_result))

        if (isPackHeader) {
          flushPack()
          packs++
          packHeaders++
          activePack = {
            remaining: packMatch ? Number(packMatch[1]) : 99,
            line_amount: rev,
            sale_fee: saleFee,
            shipping_cost: shippingCost,
            refund_amount: refundAmt,
            bonus_amount: bonus,
            ml_total: total,
            undetailed_deduction: undetailed,
            logistic_label: logisticLabelStr,
            shared,
            children: [],
          }
          continue
        }

        const unitsRaw = parseMlNumber(get(dr, col.units))
        const units = unitsRaw !== null && unitsRaw >= 0 ? unitsRaw : 1
        const adSaleRaw = foldText(get(dr, col.ad_sale))
        const adSale = adSaleRaw === 'sim' || adSaleRaw === 'si' ? true : col.ad_sale >= 0 ? false : null
        const listingTypeStr = textOrNull(get(dr, col.listing_type))
        const packChild = activePack !== null && rev === null && activePack.remaining > 0
        // O envio do pacote vem só na linha-mãe.
        const logisticLabel = logisticLabelStr ?? (packChild ? (activePack?.logistic_label ?? null) : null)

        const line: SalesLine = {
          batch_id: '',
          order_number: orderNum,
          order_date: orderDate,
          order_month: orderDate.slice(0, 7),
          status_original: statusRaw,
          status_norm: classifySaleStatus(statusRaw, { refund: refunds, total }),
          units,
          line_amount: rev,
          sale_fee: saleFee,
          shipping_cost: shippingCost,
          refund_amount: refundAmt,
          bonus_amount: bonus,
          ml_total: total,
          undetailed_deduction: undetailed,
          ad_sale: adSale,
          sku: textOrNull(get(dr, col.sku)),
          listing_id: extractListingCode(get(dr, col.listing_id)),
          title: textOrNull(get(dr, col.title)),
          variation: textOrNull(get(dr, col.variation)),
          unit_price: parseMlNumber(get(dr, col.unit_price)),
          listing_type: listingTypeStr,
          listing_tier: normalizeListingTier(listingTypeStr),
          logistic_type: normalizeLogisticType(logisticLabel),
          logistic_label: logisticLabel,
          allocated_from_pack: false,
          store: shared.store ?? (packChild ? activePack!.shared.store : null),
          uf: shared.uf ?? (packChild ? activePack!.shared.uf : null),
          buyer_type: shared.buyer_type ?? (packChild ? activePack!.shared.buyer_type : null),
          invoice_status: shared.invoice_status ?? (packChild ? activePack!.shared.invoice_status : null),
          resellable: returned.startsWith('nao apto') || returned.startsWith('no apto') ? false : returned.startsWith('apto') ? true : null,
        }

        if (activePack && packChild) {
          activePack.children.push(line)
          activePack.remaining--
          lines.push(line)
          if (activePack.remaining === 0) flushPack()
        } else {
          flushPack()
          if (rev === null) linesWithoutMoney++
          lines.push(line)
        }
      }
      flushPack()

      const undetailedLines = lines.filter((l) => Math.abs(l.undetailed_deduction ?? 0) >= 0.01)
      const undetailedSum = undetailedLines.reduce((s, l) => s + (l.undetailed_deduction ?? 0), 0)
      const orderIds = new Set(lines.map((l) => l.order_number))
      const totalUnits = lines.reduce((s, l) => s + l.units, 0)
      const grossRev = lines.reduce((s, l) => s + (l.line_amount ?? 0), 0)
      const bonusSum = lines.reduce((s, l) => s + (l.bonus_amount ?? 0), 0)
      const cancelled = lines.filter((l) => l.status_norm === 'cancelada' || l.status_norm === 'devolvida').length
      const period = minDate && maxDate ? { from: minDate, to: maxDate } : null

      return {
        detected: 'ml_sales',
        label: REPORT_META.ml_sales.label,
        label_description: REPORT_META.ml_sales.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period,
        periods: period ? [period] : [],
        period_source: 'data',
        rows_read: rowsRead,
        rows_valid: lines.length,
        rows_quarantined: Math.max(0, rowsRead - lines.length - packHeaders),
        quarantine_reasons: quarantineList(q),
        warnings: [
          'Colunas pessoais do comprador (nome, CPF, endereço, rastreio) foram ignoradas automaticamente.',
          ...(packs > 0 ? [`${packs} pacote(s) com ${packItems} item(ns) tiveram valores rateados pelo preço × unidades.`] : []),
          ...(undetailedLines.length > 0
            ? [`Em ${undetailedLines.length} item(ns) o Total do Mercado Livre difere da soma das colunas (R$ ${str2(undetailedSum)}). O relatório não informa o motivo; a diferença fica registrada por item.`]
            : []),
          ...(linesWithoutMoney > 0 ? [`${linesWithoutMoney} item(ns) vieram sem valor e fora de pacote; a receita deles fica indisponível.`] : []),
        ],
        sales_lines: lines,
        preview_stats: {
          orders: orderIds.size,
          units: String(Math.round(totalUnits)),
          gross_revenue: str2(grossRev),
          cancelled_or_returned_lines: cancelled,
          packs,
          pack_items: packItems,
          bonus_amount: str2(bonusSum),
          undetailed_deduction: str2(undetailedSum),
          undetailed_lines: undetailedLines.length,
        },
      }
    }
  }
  return null
}

// --- 2. Vendas por publicidade (ml_ads_sales) ---
function tryParseAdsSales(sheets: SheetData[], fileName: string, fileHash: string): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(8, sheet.rows.length); r++) {
      const row = sheet.rows[r]
      const keys = headerSet(row)
      if (!(
        keys.has('campanha') &&
        keys.has('numero do anuncio patrocinado') &&
        keys.has('numero do anuncio vendido')
      )) continue

      const col = {
        from: findHeaderCol(row, ['desde']),
        to: findHeaderCol(row, ['ate']),
        campaign: findHeaderCol(row, ['campanha']),
        sp_title: findHeaderCol(row, ['titulo do anuncio patrocinado']),
        sp_id: findHeaderCol(row, ['numero do anuncio patrocinado']),
        sp_status: findHeaderCol(row, ['status do anuncio patrocinado']),
        so_title: findHeaderCol(row, ['titulo do anuncio vendido']),
        so_id: findHeaderCol(row, ['numero do anuncio vendido']),
        orders: findHeaderCol(row, ['vendas por publicidade']),
        revenue: findHeaderCol(row, ['receita']),
      }
      const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
      const q = new Map<string, number>()
      const merged = new Map<string, AdsSalesRow>()
      const periodSet = new Set<string>()
      let rowsRead = 0
      let mergedCount = 0

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const from = parseMlDate(get(dr, col.from))
        const to = parseMlDate(get(dr, col.to))
        const campaign = String(get(dr, col.campaign) ?? '').trim()
        if (!from && !to && !campaign) continue
        rowsRead++

        if (!from || !to || from > to) {
          addQuarantine(q, 'Datas Desde/Até ilegíveis ou fim antes do início.')
          continue
        }
        const spId = extractListingCode(get(dr, col.sp_id))
        const soId = extractListingCode(get(dr, col.so_id))
        if (!spId || !soId) {
          addQuarantine(q, 'Sem o número do anúncio patrocinado ou do anúncio vendido.')
          continue
        }
        const orders = parseMlNumber(get(dr, col.orders))
        const revenue = parseMlNumber(get(dr, col.revenue))
        if (orders === null || revenue === null || orders < 0 || revenue < 0) {
          addQuarantine(q, 'Vendas ou receita ausentes, negativas ou que não são número.')
          continue
        }

        periodSet.add(`${from}|${to}`)
        const key = `${from}|${to}|${campaign}|${spId}|${soId}`
        const existing = merged.get(key)
        if (existing) {
          mergedCount++
          existing.orders += Math.round(orders)
          existing.revenue = round2(existing.revenue + revenue)
        } else {
          merged.set(key, {
            batch_id: '',
            period_start: from,
            period_end: to,
            campaign_name: campaign || 'Sem campanha',
            sponsored_id: spId,
            sponsored_title: get(dr, col.sp_title) ? String(get(dr, col.sp_title)).trim() : null,
            sponsored_status: get(dr, col.sp_status) ? String(get(dr, col.sp_status)).trim() : null,
            sold_id: soId,
            sold_title: get(dr, col.so_title) ? String(get(dr, col.so_title)).trim() : null,
            same_listing: spId === soId,
            orders: Math.round(orders),
            revenue: round2(revenue),
          })
        }
      }

      const rows = Array.from(merged.values())
      const periods = Array.from(periodSet).sort().map((p) => {
        const [from, to] = p.split('|')
        return { from, to }
      })
      const period = periods.length
        ? { from: periods[0].from, to: periods.map((p) => p.to).sort().slice(-1)[0] }
        : null
      const totalRev = rows.reduce((s, x) => s + x.revenue, 0)
      const sameRev = rows.filter((x) => x.same_listing).reduce((s, x) => s + x.revenue, 0)

      return {
        detected: 'ml_ads_sales',
        label: REPORT_META.ml_ads_sales.label,
        label_description: REPORT_META.ml_ads_sales.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period,
        periods,
        period_source: 'data',
        rows_read: rowsRead,
        rows_valid: rows.length,
        rows_quarantined: Math.max(0, rowsRead - rows.length - mergedCount),
        quarantine_reasons: quarantineList(q),
        warnings: ['Receita atribuída pelo Mercado Ads (bruta; não equivale a lucro líquido).'],
        ads_sales_rows: rows,
        preview_stats: {
          campaigns: new Set(rows.map((x) => x.campaign_name)).size,
          sponsored_ads: new Set(rows.map((x) => x.sponsored_id)).size,
          sold_ads: new Set(rows.map((x) => x.sold_id)).size,
          orders: rows.reduce((s, x) => s + x.orders, 0),
          attributed_revenue: str2(totalRev),
          same_listing_share_pct: ratioStr(sameRev * 100, totalRev),
        },
      }
    }
  }
  return null
}

// --- 3. Product Ads por anúncio (ml_ads) ---
function tryParseAds(sheets: SheetData[], fileName: string, fileHash: string): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(8, sheet.rows.length); r++) {
      const row = sheet.rows[r]
      const keys = headerSet(row)
      const hasCampaign = keys.has('campanha')
      const hasAdCode = keys.has('codigo do anuncio') || keys.has('id do anuncio')
      const hasSpend = [...keys].some((k) => k.startsWith('investimento'))
      const hasRev = [...keys].some((k) => k.startsWith('receita'))
      if (!hasCampaign || !hasAdCode || !hasSpend || !hasRev) continue

      const col = {
        from: findHeaderCol(row, ['desde']),
        to: findHeaderCol(row, ['ate']),
        campaign: findHeaderCol(row, ['campanha']),
        title: findHeaderCol(row, ['titulo do anuncio patrocinado', 'titulo do anuncio']),
        ad_id: findHeaderCol(row, ['codigo do anuncio', 'id do anuncio']),
        status: findHeaderCol(row, ['status']),
        impressions: findHeaderCol(row, ['impressoes']),
        clicks: findHeaderCol(row, ['cliques']),
        spend: findHeaderCol(row, ['investimento']),
        revenue: findHeaderCol(row, ['receita']),
        direct_orders: findHeaderCol(row, ['vendas diretas']),
        indirect_orders: findHeaderCol(row, ['vendas indiretas']),
        total_orders: findHeaderCol(row, ['vendas por publicidade']),
        direct_revenue: findHeaderCol(row, ['receita por vendas diretas']),
        indirect_revenue: findHeaderCol(row, ['receita por vendas indiretas']),
      }
      const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
      const q = new Map<string, number>()
      const adsRows: AdsRow[] = []
      const periodSet = new Set<string>()
      let rowsRead = 0
      let withoutActivity = 0

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const from = parseMlDate(get(dr, col.from))
        const to = parseMlDate(get(dr, col.to))
        const campaign = String(get(dr, col.campaign) ?? '').trim()
        const adId = extractListingCode(get(dr, col.ad_id))
        if (!from && !to && !campaign && !adId) continue
        rowsRead++

        if (!from || !to || from > to || !adId) {
          addQuarantine(q, 'Período ou código do anúncio inválido.')
          continue
        }
        const impressions = Math.round(parseMlNumber(get(dr, col.impressions)) ?? 0)
        const clicks = Math.round(parseMlNumber(get(dr, col.clicks)) ?? 0)
        const spend = parseMlNumber(get(dr, col.spend)) ?? 0
        const revenue = parseMlNumber(get(dr, col.revenue)) ?? 0
        const directOrders = parseMlNumber(get(dr, col.direct_orders))
        const indirectOrders = parseMlNumber(get(dr, col.indirect_orders))
        const totalOrdersRaw = parseMlNumber(get(dr, col.total_orders))
        const totalOrders = totalOrdersRaw !== null ? Math.round(totalOrdersRaw) : Math.round((directOrders ?? 0) + (indirectOrders ?? 0))
        const directRev = parseMlNumber(get(dr, col.direct_revenue))
        const indirectRev = parseMlNumber(get(dr, col.indirect_revenue))
        const hasActivity = impressions > 0 || clicks > 0 || spend > 0 || revenue > 0 || totalOrders > 0
        if (!hasActivity) withoutActivity++
        periodSet.add(`${from}|${to}`)

        adsRows.push({
          batch_id: '',
          period_start: from,
          period_end: to,
          campaign: campaign || 'Sem campanha',
          ad_id: adId,
          title: get(dr, col.title) ? String(get(dr, col.title)).trim() : null,
          status: get(dr, col.status) ? String(get(dr, col.status)).trim() : null,
          impressions,
          clicks,
          spend: round2(spend),
          attributed_revenue: round2(revenue),
          direct_orders: directOrders !== null ? Math.round(directOrders) : null,
          indirect_orders: indirectOrders !== null ? Math.round(indirectOrders) : null,
          total_orders: totalOrders,
          direct_revenue: directRev !== null ? round2(directRev) : null,
          indirect_revenue: indirectRev !== null ? round2(indirectRev) : null,
          has_activity: hasActivity,
        })
      }

      const active = adsRows.filter((x) => x.has_activity)
      const activeKeys = new Set(active.map((x) => `${x.campaign}|${x.ad_id}`))
      const idle = new Map<string, AdsIdleRow>()
      for (const x of adsRows) {
        const key = `${x.campaign}|${x.ad_id}`
        if (x.has_activity || activeKeys.has(key)) continue
        const seen = idle.get(key)
        idle.set(key, {
          batch_id: '', campaign: x.campaign, ad_id: x.ad_id, title: x.title, status: x.status,
          period_start: seen && seen.period_start < x.period_start ? seen.period_start : x.period_start,
          period_end: seen && seen.period_end > x.period_end ? seen.period_end : x.period_end,
        })
      }
      const periods = Array.from(periodSet).sort().map((p) => {
        const [from, to] = p.split('|')
        return { from, to }
      })
      const period = periods.length
        ? { from: periods[0].from, to: periods.map((p) => p.to).sort().slice(-1)[0] }
        : null
      const spendSum = active.reduce((s, x) => s + x.spend, 0)
      const revSum = active.reduce((s, x) => s + x.attributed_revenue, 0)

      return {
        detected: 'ml_ads',
        label: REPORT_META.ml_ads.label,
        label_description: REPORT_META.ml_ads.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period,
        periods,
        period_source: 'data',
        rows_read: rowsRead,
        rows_valid: active.length,
        rows_without_activity: withoutActivity,
        rows_quarantined: Math.max(0, rowsRead - adsRows.length),
        quarantine_reasons: quarantineList(q),
        warnings: [
          'Gasto e receita atribuída vêm por anúncio e campanha no período do relatório.',
          ...(idle.size > 0 ? [`${idle.size} anúncio(s) estão em campanha e não tiveram nenhuma impressão no período.`] : []),
        ],
        ads_rows: active,
        ads_idle_rows: [...idle.values()],
        preview_stats: {
          campaigns: new Set(active.map((x) => x.campaign)).size,
          ads: new Set(active.map((x) => x.ad_id)).size,
          impressions: active.reduce((s, x) => s + x.impressions, 0),
          clicks: active.reduce((s, x) => s + x.clicks, 0),
          orders: active.reduce((s, x) => s + x.total_orders, 0),
          spend: str2(spendSum),
          attributed_revenue: str2(revSum),
          acos_percent: ratioStr(spendSum * 100, revSum),
          roas: ratioStr(revSum, spendSum),
        },
      }
    }
  }
  return null
}

// --- 4. Relatório de campanha por período (ml_campaign_summary) ---
function tryParseCampaignSummary(sheets: SheetData[], fileName: string, fileHash: string): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(8, sheet.rows.length); r++) {
      const row = sheet.rows[r]
      const keys = headerSet(row)
      if (!(
        keys.has('nome') &&
        keys.has('roas objetivo') &&
        keys.has('desde') &&
        keys.has('ate') &&
        [...keys].some((k) => k.startsWith('% de impressoes ganhas')) &&
        !keys.has('espaco de publicidade')
      )) continue

      const col = {
        campaign: findHeaderCol(row, ['nome']),
        status: findHeaderCol(row, ['status']),
        daily_budget: findHeaderCol(row, ['orcamento']),
        roas_target: findHeaderCol(row, ['roas objetivo']),
        from: findHeaderCol(row, ['desde']),
        to: findHeaderCol(row, ['ate']),
        impressions: findHeaderCol(row, ['impressoes']),
        share_won: findHeaderCol(row, ['% de impressoes ganhas']),
        share_lost_budget: findHeaderCol(row, ['% de impressoes perdidas por orcamento']),
        share_lost_rank: findHeaderCol(row, ['% de impressoes perdidas por classificacao']),
        share_top_search: findHeaderCol(row, ['% de impressoes ganhas nos primeiros']),
        clicks: findHeaderCol(row, ['cliques']),
        revenue: -1,
        spend: findHeaderCol(row, ['investimento']),
        orders: findHeaderCol(row, ['vendas atribuidas', 'vendas por publicidade']),
        direct_orders: findHeaderCol(row, ['vendas diretas']),
        indirect_orders: findHeaderCol(row, ['vendas indiretas']),
        units: findHeaderCol(row, ['unidades vendidas']),
      }
      // Distinguish total revenue from direct/indirect revenue
      let indirectRevIdx = -1
      let directRevIdx = -1
      for (let i = 0; i < row.length; i++) {
        const k = normKey(row[i])
        // "indiretas" contém "diretas": a indireta precisa ser testada antes.
        if (k.startsWith('receita por v') && k.includes('indiretas')) indirectRevIdx = i
        else if (k.startsWith('receita por v') && k.includes('diretas')) directRevIdx = i
        else if (k === 'receita' || (k.startsWith('receita') && !k.includes('diretas') && !k.includes('indiretas'))) col.revenue = i
      }
      markColumns(row, col.revenue, directRevIdx, indirectRevIdx)
      const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
      const q = new Map<string, number>()
      const rows: CampaignSummaryRow[] = []
      const seen = new Set<string>()
      const periodSet = new Set<string>()
      let rowsRead = 0

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const campaign = String(get(dr, col.campaign) ?? '').trim()
        const from = parseMlDate(get(dr, col.from))
        const to = parseMlDate(get(dr, col.to))
        if (!campaign && !from) continue
        rowsRead++

        if (!from || !to || from > to) {
          addQuarantine(q, 'Datas Desde/Até ilegíveis ou fim antes do início.')
          continue
        }
        const dupKey = `${campaign}|${from}|${to}`
        if (seen.has(dupKey)) {
          addQuarantine(q, 'Mesma campanha e período duplicados.')
          continue
        }
        const impressions = parseMlNumber(get(dr, col.impressions))
        const clicks = parseMlNumber(get(dr, col.clicks))
        const spend = parseMlNumber(get(dr, col.spend))
        const revenue = parseMlNumber(get(dr, col.revenue))
        if (impressions === null || clicks === null || spend === null || revenue === null) {
          addQuarantine(q, 'Impressões, cliques, investimento ou receita ausentes.')
          continue
        }
        seen.add(dupKey)
        periodSet.add(`${from}|${to}`)

        let sWon = parsePercentPoints(get(dr, col.share_won), isPctCell(sheet, i, col.share_won))
        let sBudget = parsePercentPoints(get(dr, col.share_lost_budget), isPctCell(sheet, i, col.share_lost_budget))
        let sRank = parsePercentPoints(get(dr, col.share_lost_rank), isPctCell(sheet, i, col.share_lost_rank))
        let sTop = parsePercentPoints(get(dr, col.share_top_search), isPctCell(sheet, i, col.share_top_search))
        let sharesNote: string | null = null
        if (impressions <= 0) {
          sWon = sBudget = sRank = sTop = null
          sharesNote = 'Sem impressões.'
        } else if (sWon !== null && sBudget !== null && sRank !== null) {
          const sum = sWon + sBudget + sRank
          if (sum === 0) {
            sWon = sBudget = sRank = sTop = null
            sharesNote = 'Participação ainda não calculada pelo Mercado Livre.'
          } else if (Math.abs(sum - 100) > 4) {
            // Maybe stored as 0..1 fractions in Excel
            if (Math.abs(sum * 100 - 100) <= 4) {
              sWon = round2(sWon * 100)
              sBudget = round2(sBudget * 100)
              sRank = round2(sRank * 100)
              if (sTop !== null) sTop = round2(sTop * 100)
            } else {
              sharesNote = `Soma das participações (${sum.toFixed(0)}%) longe de 100%.`
            }
          }
        }

        rows.push({
          batch_id: '',
          campaign,
          status: get(dr, col.status) ? String(get(dr, col.status)).trim() : null,
          daily_budget: parseMlNumber(get(dr, col.daily_budget)),
          roas_target: parseMlNumber(get(dr, col.roas_target)),
          week_from: from,
          week_to: to,
          impressions: Math.round(impressions),
          clicks: Math.round(clicks),
          spend: round2(spend),
          revenue: round2(revenue),
          orders: parseMlNumber(get(dr, col.orders)),
          direct_orders: parseMlNumber(get(dr, col.direct_orders)),
          indirect_orders: parseMlNumber(get(dr, col.indirect_orders)),
          direct_revenue: parseMlNumber(get(dr, directRevIdx)),
          indirect_revenue: parseMlNumber(get(dr, indirectRevIdx)),
          units: parseMlNumber(get(dr, col.units)),
          share_won: sWon,
          share_lost_budget: sBudget,
          share_lost_rank: sRank,
          share_top_search: sTop,
          shares_note: sharesNote,
        })
      }

      const periods = Array.from(periodSet).sort().map((p) => {
        const [from, to] = p.split('|')
        return { from, to }
      })
      const period = periods.length
        ? { from: periods[0].from, to: periods.map((p) => p.to).sort().slice(-1)[0] }
        : null
      const spendSum = rows.reduce((s, x) => s + x.spend, 0)
      const revSum = rows.reduce((s, x) => s + x.revenue, 0)
      const withShare = rows.filter((x) => x.share_won !== null && x.share_lost_budget !== null && x.share_lost_rank !== null)
      const budgetLtd = withShare.filter((x) => (x.share_lost_budget ?? 0) >= (x.share_lost_rank ?? 0) && (x.share_lost_budget ?? 0) >= 15)
      const rankLtd = withShare.filter((x) => (x.share_lost_rank ?? 0) > (x.share_lost_budget ?? 0) && (x.share_lost_rank ?? 0) >= 15)
      const noBottle = withShare.filter((x) => !budgetLtd.includes(x) && !rankLtd.includes(x))

      return {
        detected: 'ml_campaign_summary',
        label: REPORT_META.ml_campaign_summary.label,
        label_description: REPORT_META.ml_campaign_summary.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period,
        periods,
        period_source: 'data',
        rows_read: rowsRead,
        rows_valid: rows.length,
        rows_quarantined: Math.max(0, rowsRead - rows.length),
        quarantine_reasons: quarantineList(q),
        warnings: [],
        campaign_summary_rows: rows,
        preview_stats: {
          campaigns: new Set(rows.map((x) => x.campaign)).size,
          weeks: periods.length,
          spend: str2(spendSum),
          attributed_revenue: str2(revSum),
          acos_percent: ratioStr(spendSum * 100, revSum),
          roas: ratioStr(revSum, spendSum),
          impression_share: {
            rows_with_share: withShare.length,
            rows_without_share: rows.length - withShare.length,
            classes: [
              { code: 'orcamento', rows: budgetLtd.length, spend_pct: ratioStr(budgetLtd.reduce((s, x) => s + x.spend, 0) * 100, spendSum) },
              { code: 'classificacao', rows: rankLtd.length, spend_pct: ratioStr(rankLtd.reduce((s, x) => s + x.spend, 0) * 100, spendSum) },
              { code: 'sem_gargalo', rows: noBottle.length, spend_pct: ratioStr(noBottle.reduce((s, x) => s + x.spend, 0) * 100, spendSum) },
            ],
            lost_budget_max: withShare.length ? str2(Math.max(...withShare.map((x) => x.share_lost_budget ?? 0))) : null,
            lost_rank_min: withShare.length ? str2(Math.min(...withShare.map((x) => x.share_lost_rank ?? 0))) : null,
          },
        },
      }
    }
  }
  return null
}

// --- 5. Desempenho dos produtos (ml_traffic: day | month) ---
function tryParseTraffic(sheets: SheetData[], fileName: string, fileHash: string, hints?: Hints): ParsedReport | null {
  for (const sheet of sheets) {
    let headerRowIdx = -1
    let grain: 'day' | 'month' | null = null
    for (let r = 0; r < Math.min(10, sheet.rows.length); r++) {
      const keys = headerSet(sheet.rows[r])
      const firstKey = normKey(sheet.rows[r][0])
      if ((firstKey === 'data' || firstKey === 'mes') && keys.has('visitas unicas')) {
        headerRowIdx = r
        grain = firstKey === 'data' ? 'day' : 'month'
        break
      }
    }
    if (headerRowIdx < 0 || !grain) continue

    const topText = sheet.rows.slice(0, headerRowIdx).flat().map((v) => String(v ?? '')).join(' ')
    let period = parsePeriodFromText(topText)
    let periodSource: ParsedReport['period_source'] = 'file'
    if (!period && hints?.period_start && hints?.period_end) {
      const f = parseMlDate(hints.period_start)
      const t = parseMlDate(hints.period_end)
      if (f && t && f <= t) {
        period = { from: f, to: t }
        periodSource = 'informed'
      }
    }
    if (!period) {
      const fromName = parsePeriodFromFileName(fileName)
      if (fromName) {
        period = fromName
        periodSource = 'file_name'
      }
    }

    const hr = sheet.rows[headerRowIdx]
    markColumns(hr, 0)
    const col = {
      visits_unique: findHeaderCol(hr, ['visitas unicas']),
      visits_total: findHeaderCol(hr, ['total de visitas']),
      likes: findHeaderCol(hr, ['curtir']),
      intent_visitors: findHeaderCol(hr, ['visitas unicas com intencao']),
      intent_units: findHeaderCol(hr, ['unidades com intencao']),
      intent_count: findHeaderCol(hr, ['quantidade de intencoes']),
      intent_value: findHeaderCol(hr, ['valor bruto de intencao']),
      sales_count: findHeaderCol(hr, ['quantidade de vendas']),
      buyers: findHeaderCol(hr, ['compradores unicos']),
      units: findHeaderCol(hr, ['unidades vendidas']),
      gross: findHeaderCol(hr, ['vendas brutas']),
    }
    const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
    const rows: TrafficRow[] = []
    const q = new Map<string, number>()
    let rowsRead = 0
    const year = period ? Number(period.to.slice(0, 4)) : new Date().getUTCFullYear()

    for (let i = headerRowIdx + 1; i < sheet.rows.length; i++) {
      const dr = sheet.rows[i]
      if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
      const firstRaw = dr[0]
      const firstFold = foldText(firstRaw)
      if (!firstFold || firstFold.startsWith('valores totais') || firstFold.startsWith('total') || firstFold.startsWith('nota:')) continue

      let periodDate: string | null = null
      if (grain === 'day') {
        periodDate = parseMlDate(firstRaw)
      } else {
        const mIdx = MONTH_INDEX_LIST.indexOf(firstFold)
        if (mIdx >= 0) {
          periodDate = toIsoDate(yearOfMonth(mIdx, period, year), mIdx + 1, 1)
        } else {
          // Skip unknown trailing rows
          continue
        }
      }
      if (!periodDate) {
        rowsRead++
        addQuarantine(q, 'Data ou mês ilegível.')
        continue
      }
      const vUnique = parseMlNumber(get(dr, col.visits_unique))
      const salesCount = parseMlNumber(get(dr, col.sales_count))
      const gross = parseMlNumber(get(dr, col.gross))
      if (vUnique === null && salesCount === null && gross === null) continue
      // Skip future empty/zeroed months outside the declared period
      if (period && periodDate > period.to) continue
      rowsRead++

      rows.push({
        batch_id: '',
        grain,
        period_date: periodDate,
        visits_unique: vUnique,
        visits_total: parseMlNumber(get(dr, col.visits_total)),
        likes: parseMlNumber(get(dr, col.likes)),
        intent_visitors: parseMlNumber(get(dr, col.intent_visitors)),
        intent_units: parseMlNumber(get(dr, col.intent_units)),
        intent_count: parseMlNumber(get(dr, col.intent_count)),
        intent_value: parseMlNumber(get(dr, col.intent_value)),
        sales_count: salesCount,
        buyers: parseMlNumber(get(dr, col.buyers)),
        units: parseMlNumber(get(dr, col.units)),
        gross,
        partial: Boolean(period && (
          grain === 'day'
            ? periodDate === period.to
            : periodDate.slice(0, 7) === period.to.slice(0, 7) && period.to < lastDayOfMonth(Number(period.to.slice(0, 4)), Number(period.to.slice(5, 7)))
        )),
      })
    }

    if (!period && grain === 'day' && rows.length > 0) {
      const sorted = rows.map((x) => x.period_date).sort()
      period = { from: sorted[0], to: sorted[sorted.length - 1] }
      periodSource = 'data'
    }

    const totalVisits = rows.reduce((s, x) => s + (x.visits_unique ?? 0), 0)
    const totalSales = rows.reduce((s, x) => s + (x.sales_count ?? 0), 0)
    const totalGross = rows.reduce((s, x) => s + (x.gross ?? 0), 0)

    const parsed: ParsedReport = {
      detected: 'ml_traffic',
      label: REPORT_META.ml_traffic.label,
      label_description: REPORT_META.ml_traffic.description,
      file_name: fileName,
      file_hash: fileHash,
      sheet: sheet.name,
      period,
      periods: period ? [period] : [],
      period_source: periodSource,
      rows_read: rowsRead,
      rows_valid: rows.length,
      rows_quarantined: Math.max(0, rowsRead - rows.length),
      quarantine_reasons: quarantineList(q),
      warnings: grain === 'month'
        ? ['O último mês pode estar parcial caso a exportação tenha ocorrido antes do fechamento.']
        : ['O último dia exportado pode estar parcial conforme o horário da geração no Mercado Livre.'],
      traffic_rows: rows,
      traffic_grain: grain,
      preview_stats: {
        grain,
        visits_unique: String(Math.round(totalVisits)),
        sales_count: String(Math.round(totalSales)),
        gross: totalGross > 0 ? str2(totalGross) : null,
        conversion_pct: ratioStr(totalSales * 100, totalVisits),
      },
    }
    return grain === 'month' ? buildPeriodNeeds(parsed, hints) : parsed
  }
  return null
}

// --- 6. Desempenho das publicações (ml_listing_performance) ---
function tryParseListingPerformance(sheets: SheetData[], fileName: string, fileHash: string, hints?: Hints): ParsedReport | null {
  for (const sheet of sheets) {
    let headerRowIdx = -1
    for (let r = 0; r < Math.min(10, sheet.rows.length); r++) {
      const keys = headerSet(sheet.rows[r])
      if (keys.has('id do anuncio') && keys.has('visitas unicas') && keys.has('quantidade de vendas') && keys.has('vendas brutas')) {
        headerRowIdx = r
        break
      }
    }
    if (headerRowIdx < 0) continue

    const topText = sheet.rows.slice(0, headerRowIdx).flat().map((v) => String(v ?? '')).join(' ')
    let period = parsePeriodFromText(topText)
    let periodSource: ParsedReport['period_source'] = 'file'
    if (!period && hints?.period_start && hints?.period_end) {
      const f = parseMlDate(hints.period_start)
      const t = parseMlDate(hints.period_end)
      if (f && t && f <= t) {
        period = { from: f, to: t }
        periodSource = 'informed'
      }
    }
    if (!period) {
      const fromName = parsePeriodFromFileName(fileName)
      if (fromName) {
        period = fromName
        periodSource = 'file_name'
      }
    }

    const hr = sheet.rows[headerRowIdx]
    const col = {
      listing_id: findHeaderCol(hr, ['id do anuncio']),
      title: findHeaderCol(hr, ['anuncio', 'publicacao']),
      status: findHeaderCol(hr, ['status atual']),
      variation: findHeaderCol(hr, ['variacao']),
      sku: findHeaderCol(hr, ['sku']),
      quality: findHeaderCol(hr, ['qualidade do anuncio']),
      experience: findHeaderCol(hr, ['experiencia de compra']),
      visits_unique: findHeaderCol(hr, ['visitas unicas']),
      sales_count: findHeaderCol(hr, ['quantidade de vendas']),
      buyers: findHeaderCol(hr, ['compradores unicos']),
      units: findHeaderCol(hr, ['unidades vendidas']),
      gross: findHeaderCol(hr, ['vendas brutas']),
      share_pct: findHeaderCol(hr, ['% de participacao']),
      conv_sales: findHeaderCol(hr, ['conversao de visitas em vendas']),
      conv_buyers: findHeaderCol(hr, ['conversao de visitas em compradores']),
      opinions_total: findHeaderCol(hr, ['total de opinioes']),
      opinions_bad: findHeaderCol(hr, ['opinioes ruins']),
      opinions_good: findHeaderCol(hr, ['opinioes boas']),
    }
    const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
    const dedup = new Map<string, ListingPerfRow>()
    const q = new Map<string, number>()
    let rowsRead = 0
    let duplicateCount = 0

    const visitsCounted = new Set<string>()
    let withoutMetrics = 0
    const sumOf = (a: number | null | undefined, b: number | null) => (a === null || a === undefined ? b : b === null ? a : a + b)

    for (let i = headerRowIdx + 1; i < sheet.rows.length; i++) {
      const dr = sheet.rows[i]
      if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
      const listingId = extractListingCode(get(dr, col.listing_id))
      if (!listingId || foldText(listingId).startsWith('total')) continue
      rowsRead++

      const variation = get(dr, col.variation) ? String(get(dr, col.variation)).trim() : null
      const visits = parseMlNumber(get(dr, col.visits_unique))
      const sales = parseMlNumber(get(dr, col.sales_count))
      const buyers = parseMlNumber(get(dr, col.buyers))
      const units = parseMlNumber(get(dr, col.units))
      const gross = parseMlNumber(get(dr, col.gross))
      const sharePct = parsePercentPoints(get(dr, col.share_pct), isPctCell(sheet, i, col.share_pct))
      const convSales = parsePercentPoints(get(dr, col.conv_sales), isPctCell(sheet, i, col.conv_sales))
      const convBuyers = parsePercentPoints(get(dr, col.conv_buyers), isPctCell(sheet, i, col.conv_buyers))

      const opinionsTotal = parseMlNumber(get(dr, col.opinions_total))
      const opinionsBad = parseMlNumber(get(dr, col.opinions_bad))
      const opinionsGood = parseMlNumber(get(dr, col.opinions_good))
      if (visits === null && sales === null && gross === null) withoutMetrics++

      const key = `${listingId}|${variation ?? ''}`
      const existing = dedup.get(key)
      if (existing) {
        duplicateCount++
        // São variações diferentes que o relatório não nomeou: as vendas somam. A visita é do anúncio e já foi contada.
        existing.sales_count = sumOf(existing.sales_count, sales)
        existing.buyers = sumOf(existing.buyers, buyers)
        existing.units = sumOf(existing.units, units)
        existing.gross = sumOf(existing.gross, gross)
        existing.share_pct = sumOf(existing.share_pct, sharePct)
        existing.opinions_total = sumOf(existing.opinions_total, opinionsTotal)
        existing.opinions_bad = sumOf(existing.opinions_bad, opinionsBad)
        existing.opinions_good = sumOf(existing.opinions_good, opinionsGood)
        const seenVisits = existing.listing_visits ?? 0
        if (seenVisits > 0) {
          existing.conversion_sales_pct = existing.sales_count === null ? null : round2((existing.sales_count / seenVisits) * 100)
          existing.conversion_buyers_pct = existing.buyers === null ? null : round2((existing.buyers / seenVisits) * 100)
        }
      } else {
        dedup.set(key, {
          batch_id: '',
          period_start: period?.from ?? '',
          period_end: period?.to ?? '',
          listing_id: listingId,
          title: get(dr, col.title) ? String(get(dr, col.title)).trim() : null,
          status: get(dr, col.status) ? String(get(dr, col.status)).trim() : null,
          variation,
          sku: get(dr, col.sku) ? String(get(dr, col.sku)).trim() : null,
          quality: get(dr, col.quality) ? String(get(dr, col.quality)).trim() : null,
          experience: get(dr, col.experience) ? String(get(dr, col.experience)).trim() : null,
          visits_unique: visitsCounted.has(listingId) ? null : visits,
          listing_visits: visits,
          opinions_total: opinionsTotal,
          opinions_bad: opinionsBad,
          opinions_good: opinionsGood,
          sales_count: sales,
          buyers,
          units,
          gross,
          share_pct: sharePct,
          conversion_sales_pct: convSales,
          conversion_buyers_pct: convBuyers,
        })
        visitsCounted.add(listingId)
      }
    }

    const rows = Array.from(dedup.values())
    const withSales = rows.filter((x) => (x.sales_count ?? 0) > 0).length
    const soldOnly = rows.length > 0 && withSales === rows.length
    const warnings: string[] = []
    if (duplicateCount > 0) warnings.push(`${duplicateCount} linha(s) repetida(s) por anúncio e variação são variações diferentes sem nome no relatório: vendas somadas, visitas contadas uma vez por anúncio.`)
    if (withoutMetrics > 0) warnings.push(`${withoutMetrics} anúncio(s) vieram só com o código, sem métricas: ficam como não informado, não como zero.`)
    if (soldOnly) warnings.push('Todas as linhas possuem vendas: este export parece omitir anúncios sem venda no período.')
    if (periodSource === 'file_name') warnings.push('Período lido do nome do arquivo. Confira antes de publicar.')

    const parsed: ParsedReport = {
      detected: 'ml_listing_performance',
      label: REPORT_META.ml_listing_performance.label,
      label_description: REPORT_META.ml_listing_performance.description,
      file_name: fileName,
      file_hash: fileHash,
      sheet: sheet.name,
      period,
      periods: period ? [period] : [],
      period_source: periodSource,
      rows_read: rowsRead,
      rows_valid: rows.length,
      rows_quarantined: Math.max(0, rowsRead - rows.length - duplicateCount),
      quarantine_reasons: quarantineList(q),
      warnings,
      listing_perf_rows: rows,
      listing_sold_only: soldOnly,
      preview_stats: {
        listings: new Set(rows.map((x) => x.listing_id)).size,
        listings_with_sales: new Set(rows.filter((x) => (x.sales_count ?? 0) > 0).map((x) => x.listing_id)).size,
        visits_unique: String(Math.round(rows.reduce((s, x) => s + (x.visits_unique ?? 0), 0))),
        sales_count: String(Math.round(rows.reduce((s, x) => s + (x.sales_count ?? 0), 0))),
        gross: str2(rows.reduce((s, x) => s + (x.gross ?? 0), 0)),
        sold_only: soldOnly,
      },
    }
    return buildPeriodNeeds(parsed, hints)
  }
  return null
}

// --- 7. Evolução do negócio (ml_business_evolution) ---
function tryParseBusinessEvolution(sheets: SheetData[], fileName: string, fileHash: string, hints?: Hints): ParsedReport | null {
  const mainSheet = sheets.find((s) => foldText(s.name).includes('negocio'))
  if (!mainSheet) return null
  let headerRowIdx = -1
  for (let r = 0; r < Math.min(10, mainSheet.rows.length); r++) {
    const keys = headerSet(mainSheet.rows[r])
    if (normKey(mainSheet.rows[r][0]) === 'mes' && keys.has('compradores unicos') && keys.has('novos compradores')) {
      headerRowIdx = r
      break
    }
  }
  if (headerRowIdx < 0) return null

  const topText = mainSheet.rows.slice(0, headerRowIdx).flat().map((v) => String(v ?? '')).join(' ')
  let period = parsePeriodFromText(topText)
  let periodSource: ParsedReport['period_source'] = 'file'
  if (!period && hints?.period_start && hints?.period_end) {
    const f = parseMlDate(hints.period_start)
    const t = parseMlDate(hints.period_end)
    if (f && t && f <= t) {
      period = { from: f, to: t }
      periodSource = 'informed'
    }
  }
  if (!period) {
    const fromName = parsePeriodFromFileName(fileName)
    if (fromName) {
      period = fromName
      periodSource = 'file_name'
    }
  }

  const hr = mainSheet.rows[headerRowIdx]
  markColumns(hr, 0)
  const col = {
    visits: findHeaderCol(hr, ['visitas']),
    unique_buyers: findHeaderCol(hr, ['compradores unicos']),
    new_buyers: findHeaderCol(hr, ['novos compradores']),
    existing_buyers: findHeaderCol(hr, ['compradores existentes']),
    sales_count: findHeaderCol(hr, ['quantidade de vendas']),
    units: findHeaderCol(hr, ['unidades vendidas']),
    gross: findHeaderCol(hr, ['vendas brutas']),
    conversion_pct: findHeaderCol(hr, ['conversao']),
    avg_ticket: findHeaderCol(hr, ['valor medio por venda']),
    canceled_count: findHeaderCol(hr, ['quantidade de vendas canceladas']),
    canceled_value: findHeaderCol(hr, ['valor de vendas canceladas']),
    returned_count: findHeaderCol(hr, ['quantidade de vendas devolvidas']),
    returned_value: findHeaderCol(hr, ['valor de vendas devolvidas']),
  }
  const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
  const year = period ? Number(period.to.slice(0, 4)) : new Date().getUTCFullYear()
  const rows: BusinessRow[] = []
  let rowsRead = 0
  let months = 0
  let lastMonthLabel: string | null = null
  let lastUniqueBuyers: number | null = null
  let lastRepurchase: number | null = null

  for (let i = headerRowIdx + 1; i < mainSheet.rows.length; i++) {
    const dr = mainSheet.rows[i]
    if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
    const mName = foldText(dr[0])
    const mIdx = MONTH_INDEX_LIST.indexOf(mName)
    if (mIdx < 0) continue
    const monthYear = yearOfMonth(mIdx, period, year)
    const monthStr = `${monthYear}-${String(mIdx + 1).padStart(2, '0')}`
    if (period && monthStr > period.to.slice(0, 7)) continue
    rowsRead++

    const visits = parseMlNumber(get(dr, col.visits))
    const uniqueBuyers = parseMlNumber(get(dr, col.unique_buyers))
    const existingBuyers = parseMlNumber(get(dr, col.existing_buyers))
    const salesCount = parseMlNumber(get(dr, col.sales_count))
    const gross = parseMlNumber(get(dr, col.gross))
    if (visits === null && uniqueBuyers === null && gross === null) continue
    if ((gross ?? 0) === 0 && (salesCount ?? 0) === 0 && (visits ?? 0) === 0) continue
    const repurchase = existingBuyers !== null && uniqueBuyers !== null && uniqueBuyers > 0
      ? round2((existingBuyers / uniqueBuyers) * 100)
      : null

    rows.push({
      batch_id: '',
      row_kind: 'month',
      period_start: period?.from ?? `${monthStr}-01`,
      period_end: period?.to ?? lastDayOfMonth(monthYear, mIdx + 1),
      label: monthStr,
      visits,
      unique_buyers: uniqueBuyers,
      new_buyers: parseMlNumber(get(dr, col.new_buyers)),
      existing_buyers: existingBuyers,
      repurchase_pct: repurchase,
      sales_count: salesCount,
      units: parseMlNumber(get(dr, col.units)),
      gross,
      conversion_pct: parsePercentPoints(get(dr, col.conversion_pct), isPctCell(mainSheet, i, col.conversion_pct)),
      avg_ticket: parseMlNumber(get(dr, col.avg_ticket)),
      canceled_count: parseMlNumber(get(dr, col.canceled_count)),
      canceled_value: parseMlNumber(get(dr, col.canceled_value)),
      returned_count: parseMlNumber(get(dr, col.returned_count)),
      returned_value: parseMlNumber(get(dr, col.returned_value)),
      buyers_pct: null,
      sales_share_pct: null,
    })
    months++
    if (!period || period.to >= lastDayOfMonth(monthYear, mIdx + 1)) lastMonthLabel = monthStr
    lastUniqueBuyers = uniqueBuyers
    lastRepurchase = repurchase
  }

  // Detect silent zeroing on cancellation/return columns per month (and sheet-wide):
  // a month with sales/gross > 0 where all 4 cancel/return fields are 0 or null
  // is treated as omitted ("não informado") so the user can adjust it manually.
  const monthRows = rows.filter((r) => r.row_kind === 'month')
  const omittedMonths: string[] = []
  for (const r of monthRows) {
    const hasActivity = (r.gross ?? 0) > 0 || (r.sales_count ?? 0) > 0
    const allZeroOrNull =
      (r.canceled_count ?? 0) === 0 &&
      (r.canceled_value ?? 0) === 0 &&
      (r.returned_count ?? 0) === 0 &&
      (r.returned_value ?? 0) === 0
    if (hasActivity && allZeroOrNull) {
      r.canceled_count = null
      r.canceled_value = null
      r.returned_count = null
      r.returned_value = null
      omittedMonths.push(r.label)
    }
  }

  // Optional sheet: Vendas por faixa de preço
  let priceBands = 0
  const bandSheet = sheets.find((s) => foldText(s.name).includes('faixa de preco'))
  if (bandSheet) {
    for (let r = 0; r < Math.min(8, bandSheet.rows.length); r++) {
      const hr2 = bandSheet.rows[r]
      const k2 = headerSet(hr2)
      if (!k2.has('compradores') || !k2.has('vendas brutas')) continue
      const bc = {
        buyers: findHeaderCol(hr2, ['compradores']),
        buyers_pct: findHeaderCol(hr2, ['% de compradores']),
        gross: findHeaderCol(hr2, ['vendas brutas']),
        conv: findHeaderCol(hr2, ['conversao']),
      }
      for (let i = r + 1; i < bandSheet.rows.length; i++) {
        const dr = bandSheet.rows[i]
        const rawLabel = cellToPrimitive(dr[0])
        const label = rawLabel === null || rawLabel === undefined ? '' : String(rawLabel).trim()
        const labelFold = foldText(label)
        if (!label || label === '0' || labelFold.startsWith('total') || labelFold.startsWith('subtotal') || labelFold.startsWith('valores totais')) continue
        rows.push({
          batch_id: '',
          row_kind: 'price_band',
          period_start: period?.from ?? '',
          period_end: period?.to ?? '',
          label,
          visits: null,
          unique_buyers: parseMlNumber(get(dr, bc.buyers)),
          new_buyers: null,
          existing_buyers: null,
          repurchase_pct: null,
          sales_count: null,
          units: null,
          gross: parseMlNumber(get(dr, bc.gross)),
          conversion_pct: parsePercentPoints(get(dr, bc.conv), isPctCell(bandSheet, i, bc.conv)),
          avg_ticket: null,
          canceled_count: null,
          canceled_value: null,
          returned_count: null,
          returned_value: null,
          buyers_pct: parsePercentPoints(get(dr, bc.buyers_pct), isPctCell(bandSheet, i, bc.buyers_pct)),
          sales_share_pct: null,
        })
        priceBands++
      }
      break
    }
  }

  // Optional sheet: Vendas por tipo de comprador
  let buyerTypes = 0
  const typeSheet = sheets.find((s) => foldText(s.name).includes('tipo de comprador'))
  if (typeSheet) {
    for (let r = 0; r < Math.min(8, typeSheet.rows.length); r++) {
      const hr2 = typeSheet.rows[r]
      const k2 = headerSet(hr2)
      if (!k2.has('quantidade de compradores') || !k2.has('vendas brutas')) continue
      const tc = {
        buyers: findHeaderCol(hr2, ['quantidade de compradores']),
        buyers_pct: findHeaderCol(hr2, ['% de compradores']),
        gross: findHeaderCol(hr2, ['vendas brutas']),
        share: findHeaderCol(hr2, ['% de participacao nas vendas']),
        conv: findHeaderCol(hr2, ['conversao']),
      }
      for (let i = r + 1; i < typeSheet.rows.length; i++) {
        const dr = typeSheet.rows[i]
        const rawLabel = cellToPrimitive(dr[0])
        const label = rawLabel === null || rawLabel === undefined ? '' : String(rawLabel).trim()
        const labelFold = foldText(label)
        if (!label || label === '0' || labelFold.startsWith('total') || labelFold.startsWith('subtotal') || labelFold.startsWith('valores totais')) continue
        rows.push({
          batch_id: '',
          row_kind: 'buyer_type',
          period_start: period?.from ?? '',
          period_end: period?.to ?? '',
          label,
          visits: null,
          unique_buyers: parseMlNumber(get(dr, tc.buyers)),
          new_buyers: null,
          existing_buyers: null,
          repurchase_pct: null,
          sales_count: null,
          units: null,
          gross: parseMlNumber(get(dr, tc.gross)),
          conversion_pct: parsePercentPoints(get(dr, tc.conv), isPctCell(typeSheet, i, tc.conv)),
          avg_ticket: null,
          canceled_count: null,
          canceled_value: null,
          returned_count: null,
          returned_value: null,
          buyers_pct: parsePercentPoints(get(dr, tc.buyers_pct), isPctCell(typeSheet, i, tc.buyers_pct)),
          sales_share_pct: parsePercentPoints(get(dr, tc.share), isPctCell(typeSheet, i, tc.share)),
        })
        buyerTypes++
      }
      break
    }
  }

  const warnings = ['Taxa de recompra recalculada de compradores existentes ÷ compradores únicos.']
  if (omittedMonths.length > 0 && omittedMonths.length === monthRows.length) {
    warnings.push(
      'Mercado Livre exportou 0 em todas as linhas de cancelamentos e devoluções; os campos foram marcados como Não informado para não inflar o líquido.',
    )
  } else if (omittedMonths.length > 0) {
    warnings.push(
      `Cancelamentos e devoluções vieram zerados em ${omittedMonths.join(', ')}; esses meses foram marcados como Não informado para permitir ajuste manual.`,
    )
  }

  const parsed: ParsedReport = {
    detected: 'ml_business_evolution',
    label: REPORT_META.ml_business_evolution.label,
    label_description: REPORT_META.ml_business_evolution.description,
    file_name: fileName,
    file_hash: fileHash,
    sheet: mainSheet.name,
    period,
    periods: period ? [period] : [],
    period_source: periodSource,
    rows_read: rowsRead,
    rows_valid: rows.length,
    rows_quarantined: 0,
    quarantine_reasons: [],
    warnings,
    business_rows: rows,
    preview_stats: {
      months,
      price_bands: priceBands,
      buyer_types: buyerTypes,
      cancel_return_omitted: omittedMonths.length > 0,
      cancel_return_omitted_months: omittedMonths,
      unique_buyers_last_month: lastUniqueBuyers !== null ? String(Math.round(lastUniqueBuyers)) : null,
      repurchase_pct_last_month: lastRepurchase !== null ? str2(lastRepurchase) : null,
      last_complete_month: lastMonthLabel,
    },
  }
  return buildPeriodNeeds(parsed, hints)
}

// --- 4b. Campanhas por espaço (ml_campaigns) ---
function tryParseCampaignPlacements(sheets: SheetData[], fileName: string, fileHash: string): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(8, sheet.rows.length); r++) {
      const row = sheet.rows[r]
      const keys = headerSet(row)
      if (!(
        keys.has('nome') &&
        keys.has('espaco de publicidade') &&
        keys.has('desde') &&
        keys.has('ate')
      )) continue

      const col = {
        campaign: findHeaderCol(row, ['nome']),
        status: findHeaderCol(row, ['status']),
        daily_budget: findHeaderCol(row, ['orcamento']),
        roas_target: findHeaderCol(row, ['roas objetivo']),
        page: findHeaderCol(row, ['pagina do espaco de publicidade', 'pagina']),
        placement: findHeaderCol(row, ['espaco de publicidade']),
        from: findHeaderCol(row, ['desde']),
        to: findHeaderCol(row, ['ate']),
        impressions: findHeaderCol(row, ['impressoes']),
        clicks: findHeaderCol(row, ['cliques']),
        orders: findHeaderCol(row, ['vendas por publicidade', 'vendas atribuidas']),
        spend: findHeaderCol(row, ['investimento']),
        revenue: findHeaderCol(row, ['receita']),
      }
      const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)
      const q = new Map<string, number>()
      const merged = new Map<string, CampaignPlacementRow>()
      const periodSet = new Set<string>()
      let rowsRead = 0
      let mergedCount = 0
      // Agrupado por semana ou mês, o relatório escreve a janela cheia (01 a 31/12) mesmo quando só mediu até 26/12.
      const measured = parseAdsHeaderPeriod(sheet.rows.slice(0, r).flat().map((v) => String(v ?? '')).join(' '))

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const campaign = String(get(dr, col.campaign) ?? '').trim()
        let from = parseMlDate(get(dr, col.from))
        let to = parseMlDate(get(dr, col.to))
        if (measured && from && to && from <= measured.to && to >= measured.from) {
          if (from < measured.from) from = measured.from
          if (to > measured.to) to = measured.to
        }
        if (!campaign && !from) continue
        rowsRead++

        if (!from || !to || from > to) {
          addQuarantine(q, 'Datas Desde/Até ilegíveis ou fim antes do início.')
          continue
        }
        const page = String(get(dr, col.page) ?? 'Não informado').trim() || 'Não informado'
        const placement = String(get(dr, col.placement) ?? 'Não informado').trim() || 'Não informado'
        const impressions = Math.max(0, Math.round(parseMlNumber(get(dr, col.impressions)) ?? 0))
        const clicks = Math.max(0, Math.round(parseMlNumber(get(dr, col.clicks)) ?? 0))
        const orders = Math.max(0, Math.round(parseMlNumber(get(dr, col.orders)) ?? 0))
        const spend = Math.max(0, parseMlNumber(get(dr, col.spend)) ?? 0)
        const revenue = Math.max(0, parseMlNumber(get(dr, col.revenue)) ?? 0)
        periodSet.add(`${from}|${to}`)

        const key = `${foldText(campaign)}|${from}|${to}|${foldText(page)}|${foldText(placement)}`
        const existing = merged.get(key)
        if (existing) {
          mergedCount++
          existing.impressions += impressions
          existing.clicks += clicks
          existing.orders += orders
          existing.spend = round2(existing.spend + spend)
          existing.revenue = round2(existing.revenue + revenue)
        } else {
          merged.set(key, {
            batch_id: '',
            campaign,
            status: get(dr, col.status) ? String(get(dr, col.status)).trim() : null,
            daily_budget: parseMlNumber(get(dr, col.daily_budget)),
            roas_target: parseMlNumber(get(dr, col.roas_target)),
            page,
            placement,
            week_from: from,
            week_to: to,
            impressions,
            clicks,
            spend: round2(spend),
            revenue: round2(revenue),
            orders,
          })
        }
      }

      const rows = Array.from(merged.values())
      const periods = Array.from(periodSet).sort().map((p) => {
        const [from, to] = p.split('|')
        return { from, to }
      })
      const period = periods.length
        ? { from: periods[0].from, to: periods.map((p) => p.to).sort().slice(-1)[0] }
        : null
      const spendSum = rows.reduce((s, x) => s + x.spend, 0)
      const revSum = rows.reduce((s, x) => s + x.revenue, 0)

      return {
        detected: 'ml_campaigns',
        label: REPORT_META.ml_campaigns.label,
        label_description: REPORT_META.ml_campaigns.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period,
        periods,
        period_source: 'data',
        rows_read: rowsRead,
        rows_valid: rows.length,
        rows_quarantined: Math.max(0, rowsRead - rows.length - mergedCount),
        quarantine_reasons: quarantineList(q),
        warnings: [
          'Orçamento diário e ROAS objetivo refletem a configuração do dia da exportação do relatório.',
        ],
        campaign_placement_rows: rows,
        preview_stats: {
          campaigns: new Set(rows.map((x) => x.campaign)).size,
          placements: new Set(rows.map((x) => `${x.page} · ${x.placement}`)).size,
          periods: periods.length,
          impressions: rows.reduce((s, x) => s + x.impressions, 0),
          clicks: rows.reduce((s, x) => s + x.clicks, 0),
          orders: rows.reduce((s, x) => s + x.orders, 0),
          spend: str2(spendSum),
          attributed_revenue: str2(revSum),
          acos_percent: ratioStr(spendSum * 100, revSum),
          roas: ratioStr(revSum, spendSum),
        },
      }
    }
  }
  return null
}

// --- 8. Top Vendas (ml_top_sales) ---
function tryParseTopSales(sheets: SheetData[], fileName: string, fileHash: string, hints?: Hints): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(8, sheet.rows.length); r++) {
      const hr = sheet.rows[r]
      const keys = headerSet(hr)
      if (!(keys.has('seller') && keys.has('codigo') && keys.has('estoque') && keys.has('qtde') && keys.has('total'))) {
        continue
      }

      const col = {
        seller: findHeaderCol(hr, ['seller']),
        sku: findHeaderCol(hr, ['codigo']),
        description: findHeaderCol(hr, ['descricao', 'produto', 'titulo']),
        stock: findHeaderCol(hr, ['estoque']),
        units: findHeaderCol(hr, ['qtde', 'quantidade']),
        gross: findHeaderCol(hr, ['total']),
      }
      const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)

      let capturedOn = parseCapturedFromFileName(fileName)
      let periodSource: ParsedReport['period_source'] = capturedOn ? 'file_name' : 'informed'
      if (!capturedOn && hints?.captured_on) {
        capturedOn = parseMlDate(hints.captured_on)
        periodSource = 'informed'
      }
      if (!capturedOn && hints?.period_end) {
        capturedOn = parseMlDate(hints.period_end)
        periodSource = 'informed'
      }
      const period = capturedOn ? { from: capturedOn, to: capturedOn } : null

      const merged = new Map<string, TopSalesRow>()
      const q = new Map<string, number>()
      let rowsRead = 0
      let quarantinedCount = 0

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const rawSku = String(get(dr, col.sku) ?? '').trim()
        const desc = String(get(dr, col.description) ?? '').trim()
        if (!rawSku && !desc) continue
        if (foldText(rawSku).startsWith('total') || foldText(desc).startsWith('total')) continue
        rowsRead++

        if (!rawSku) {
          quarantinedCount++
          addQuarantine(q, 'Linha sem código SKU.')
          continue
        }
        const units = parseMlNumber(get(dr, col.units)) ?? 0
        const gross = parseMlNumber(get(dr, col.gross)) ?? 0
        const stockRaw = parseMlNumber(get(dr, col.stock))
        const stock = stockRaw !== null ? Math.round(stockRaw) : null
        const seller = String(get(dr, col.seller) ?? '').trim() || 'Não informado'

        const key = rawSku.toUpperCase()
        const existing = merged.get(key)
        if (existing) {
          existing.units += Math.round(units)
          existing.gross = round2(existing.gross + gross)
          if (existing.stock === null && stock !== null) existing.stock = stock
        } else {
          merged.set(key, {
            batch_id: '',
            captured_on: capturedOn ?? new Date().toISOString().slice(0, 10),
            seller,
            sku: rawSku,
            description: desc || rawSku,
            stock,
            units: Math.round(units),
            gross: round2(gross),
          })
        }
      }

      const rows = Array.from(merged.values())
      const totalUnits = rows.reduce((s, x) => s + x.units, 0)
      const totalGross = round2(rows.reduce((s, x) => s + x.gross, 0))
      const negativeOrZeroStock = rows.filter((x) => x.stock !== null && x.stock <= 0).length
      const sellers = new Set(rows.map((x) => x.seller)).size

      const parsed: ParsedReport = {
        detected: 'ml_top_sales',
        label: REPORT_META.ml_top_sales.label,
        label_description: REPORT_META.ml_top_sales.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period,
        periods: period ? [period] : [],
        period_source: periodSource,
        rows_read: rowsRead,
        rows_valid: rows.length,
        rows_quarantined: quarantinedCount,
        quarantine_reasons: quarantineList(q),
        warnings:
          negativeOrZeroStock > 0
            ? [`${negativeOrZeroStock} SKU(s) no ranking estão com estoque zerado ou negativo no snapshot.`]
            : [],
        top_sales_rows: rows,
        preview_stats: {
          skus: rows.length,
          sellers,
          units: String(totalUnits),
          gross: str2(totalGross),
          zero_or_negative_stock: negativeOrZeroStock,
          captured_at: capturedOn,
        },
      }
      return buildPeriodNeeds(parsed, hints)
    }
  }
  return null
}

// --- 9. Recomendações de Promoções (ml_promo_recommendations) ---
function tryParsePromoRecommendations(
  sheets: SheetData[],
  fileName: string,
  fileHash: string,
  hints?: Hints,
): ParsedReport | null {
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(8, sheet.rows.length); r++) {
      const hr = sheet.rows[r]
      const keys = headerSet(hr)
      if (!keys.has('item id') && !keys.has('item_id')) continue
      if (!keys.has('seller amount') && !keys.has('seller_amount') && !foldText(sheet.name).includes('promoc')) {
        continue
      }

      const colItem = findHeaderCol(hr, ['item id', 'item_id'])
      const colAmount = findHeaderCol(hr, ['seller amount', 'seller_amount'])
      const get = (dr: unknown[], i: number) => (i >= 0 && i < dr.length ? dr[i] : null)

      const capturedOn =
        parseCapturedFromFileName(fileName) ??
        (hints?.captured_on ? parseMlDate(hints.captured_on) : null) ??
        (hints?.period_end ? parseMlDate(hints.period_end) : null) ??
        new Date().toISOString().slice(0, 10)
      const periodSource: ParsedReport['period_source'] = parseCapturedFromFileName(fileName)
        ? 'file_name'
        : hints?.captured_on || hints?.period_end
          ? 'informed'
          : 'data'

      const dedup = new Map<string, PromoRecRow>()
      let rowsRead = 0
      let withSellerAmount = 0

      for (let i = r + 1; i < sheet.rows.length; i++) {
        const dr = sheet.rows[i]
        if (!dr || dr.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
        const rawVal = String(get(dr, colItem) ?? '').trim()
        if (!rawVal) continue
        // Skip Mercado Livre template instruction rows (rows 2-4)
        const digitsOnly = rawVal.replace(/^MLB/i, '').trim()
        if (!/^\d{6,15}$/.test(digitsOnly)) continue
        rowsRead++

        const itemId = `MLB${digitsOnly}`
        const amt = parseMlNumber(get(dr, colAmount))
        if (amt !== null) withSellerAmount++

        if (!dedup.has(itemId)) {
          dedup.set(itemId, {
            batch_id: '',
            captured_on: capturedOn,
            item_id: itemId,
            raw_item_id: rawVal,
            seller_amount: amt !== null ? round2(amt) : null,
          })
        }
      }

      const rows = Array.from(dedup.values())
      return {
        detected: 'ml_promo_recommendations',
        label: REPORT_META.ml_promo_recommendations.label,
        label_description: REPORT_META.ml_promo_recommendations.description,
        file_name: fileName,
        file_hash: fileHash,
        sheet: sheet.name,
        period: { from: capturedOn, to: capturedOn },
        periods: [{ from: capturedOn, to: capturedOn }],
        period_source: periodSource,
        rows_read: rowsRead,
        rows_valid: rows.length,
        rows_quarantined: 0,
        quarantine_reasons: [],
        warnings:
          withSellerAmount === 0
            ? ['A coluna SELLER_AMOUNT veio em branco; o simulador sugere preços cruzando custo de SKU e desempenho publicado.']
            : [],
        promo_rec_rows: rows,
        preview_stats: {
          listings: rows.length,
          with_seller_amount: withSellerAmount,
          captured_at: capturedOn,
        },
      }
    }
  }
  return null
}

// --- 10. Vendas com problemas (ml_sale_problems) ---
function tryParseSaleProblems(sheets: SheetData[], fileName: string, fileHash: string): ParsedReport | null {
  for (const sheet of sheets) {
    const headerRowIdx = sheet.rows.slice(0, 10).findIndex((row) => {
      const cells = row.map((v) => foldText(v))
      return cells.includes('data da venda') && cells.includes('tipo de problema') && cells.includes('reputacao')
    })
    if (headerRowIdx < 0) continue
    const header = sheet.rows[headerRowIdx].map((v) => foldText(v))
    const at = (...names: string[]) => header.findIndex((h) => names.includes(h))
    const col = {
      date: at('data da venda'),
      order: header.findIndex((h) => /da venda$/.test(h) && h !== 'data da venda'),
      title: at('titulo do anuncio'),
      kind: at('variavel'),
      type: at('tipo de problema'),
      detail: at('detalhe do problema'),
      claim: at('numero da reclamacao'),
      claimDate: at('data da reclamacao'),
      reputation: at('reputacao'),
      exclusion: at('exclusao'),
    }
    markColumns(sheet.rows[headerRowIdx], ...Object.values(col))
    const text = (row: unknown[], i: number): string | null => {
      const v = i >= 0 ? String(cellToPrimitive(row[i]) ?? '').trim() : ''
      return !v || v.toUpperCase() === 'N/A' ? null : v
    }
    // "Sexta-feira 25 dez 2026 - 18:06 hs"
    const longDate = (v: string | null) => {
      const m = v ? foldText(v).match(/(\d{1,2}) ([a-z]{3,}) (\d{4})/) : null
      return m ? parseMlDate(`${m[1]}-${m[2]}-${m[3]}`) : parseMlDate(v)
    }
    const q = new Map<string, number>()
    const rows: SaleProblemRow[] = []
    let rowsRead = 0
    for (const row of sheet.rows.slice(headerRowIdx + 1)) {
      if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
      rowsRead++
      const saleDate = longDate(text(row, col.date))
      const order = (text(row, col.order) ?? '').replace(/\D/g, '')
      if (!saleDate || !order) {
        addQuarantine(q, 'Data ou número da venda ilegível.')
        continue
      }
      const kind = foldText(text(row, col.kind) ?? '')
      const reputation = foldText(text(row, col.reputation) ?? '')
      rows.push({
        batch_id: '',
        sale_date: saleDate,
        order_number: order,
        title: text(row, col.title),
        kind: kind.startsWith('cancel') ? 'cancelamento' : kind.startsWith('reclam') ? 'reclamacao' : 'nao_informado',
        problem_type: text(row, col.type),
        problem_detail: text(row, col.detail),
        claim_number: text(row, col.claim),
        claim_date: longDate(text(row, col.claimDate)),
        affects_reputation: reputation.startsWith('nao') ? false : reputation.startsWith('afetada') ? true : null,
        exclusion: text(row, col.exclusion),
      })
    }
    const dates = rows.map((r) => r.sale_date).sort()
    const named = parsePeriodFromFileName(fileName)
    const covers = named && dates.length > 0 && named.from <= dates[0] && named.to >= dates[dates.length - 1]
    const period = covers ? named : dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null
    const orders = new Set(rows.map((r) => r.order_number)).size
    return {
      detected: 'ml_sale_problems',
      label: REPORT_META.ml_sale_problems.label,
      label_description: REPORT_META.ml_sale_problems.description,
      file_name: fileName,
      file_hash: fileHash,
      sheet: sheet.name,
      period,
      periods: period ? [period] : [],
      period_source: covers ? 'file_name' : 'data',
      rows_read: rowsRead,
      rows_valid: rows.length,
      rows_quarantined: rowsRead - rows.length,
      quarantine_reasons: quarantineList(q),
      warnings: rows.length > orders ? [`${rows.length} registros em ${orders} vendas: uma venda pode ter mais de uma reclamação, e conta uma vez no valor afetado.`] : [],
      sale_problem_rows: rows,
      preview_stats: {
        orders,
        cancellations: rows.filter((r) => r.kind === 'cancelamento').length,
        claims: rows.filter((r) => r.kind === 'reclamacao').length,
        affects_reputation: rows.filter((r) => r.affects_reputation).length,
      },
    }
  }
  return null
}

export async function parseMlReport(
  buffer: Buffer,
  fileName: string,
  hints?: Hints,
): Promise<ParsedReport | UnrecognizedReport> {
  if (!buffer || buffer.length === 0) {
    throw new Error('Arquivo vazio.')
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`O arquivo passa do limite de ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`)
  }
  assertSafeReportBuffer(buffer, fileName)
  const fileHash = sha256(buffer)
  const sheets = await loadSheets(buffer, fileName)

  const problems = traceColumns(sheets, () => tryParseSaleProblems(sheets, fileName, fileHash))
  if (problems) return problems

  const sales = traceColumns(sheets, () => tryParseSales(sheets, fileName, fileHash))
  if (sales) return sales

  const adsSales = traceColumns(sheets, () => tryParseAdsSales(sheets, fileName, fileHash))
  if (adsSales) return adsSales

  const ads = traceColumns(sheets, () => tryParseAds(sheets, fileName, fileHash))
  if (ads) return ads

  const campPlacements = traceColumns(sheets, () => tryParseCampaignPlacements(sheets, fileName, fileHash))
  if (campPlacements) return campPlacements

  const campSummary = traceColumns(sheets, () => tryParseCampaignSummary(sheets, fileName, fileHash))
  if (campSummary) return campSummary

  const traffic = traceColumns(sheets, () => tryParseTraffic(sheets, fileName, fileHash, hints))
  if (traffic) return traffic

  const listingPerf = traceColumns(sheets, () => tryParseListingPerformance(sheets, fileName, fileHash, hints))
  if (listingPerf) return listingPerf

  const biz = traceColumns(sheets, () => tryParseBusinessEvolution(sheets, fileName, fileHash, hints))
  if (biz) return biz

  const topSales = traceColumns(sheets, () => tryParseTopSales(sheets, fileName, fileHash, hints))
  if (topSales) return topSales

  const promoRecs = traceColumns(sheets, () => tryParsePromoRecommendations(sheets, fileName, fileHash, hints))
  if (promoRecs) return promoRecs

  return {
    detected: null,
    recognized_as: null,
    recognized_status: null,
    message: 'Arquivo não reconhecido como um dos relatórios do Mercado Livre suportados.',
    supported: SUPPORTED_LIST,
  }
}

export { ratioStr, round2, str2, str4 }
