import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { decodeCsv } from './mlParsers'

export const ML_CHANNEL_MAP: Record<string, HistoricalMlChannel> = {
  'MERCADO LIVRE': 'ml_classic',
  'MERCADOLIVRE': 'ml_classic',
  'ML': 'ml_classic',
  'MELI': 'ml_classic',
  'MELI CLASSICO': 'ml_classic',
  'MERCADO LIVRE CLASSICO': 'ml_classic',
  'MELI FULL': 'ml_full',
  'MERCADO LIVRE FULL': 'ml_full',
  'ML FULL': 'ml_full',
  'FULL': 'ml_full',
  'MERCADO LIVRE 02': 'ml_02',
  'MERCADO LIVRE 2': 'ml_02',
  'MELI 02': 'ml_02',
  'ML 02': 'ml_02',
  'ML2': 'ml_02',
}

export type HistoricalMlChannel = 'ml_classic' | 'ml_full' | 'ml_02'

export const HISTORICAL_CHANNEL_LABELS: Record<HistoricalMlChannel, string> = {
  ml_classic: 'Mercado Livre fora do Full',
  ml_full: 'Meli Full',
  ml_02: 'Mercado Livre 02',
}

export type HistoricalColumnKey =
  | 'order_id'
  | 'date'
  | 'month'
  | 'channel'
  | 'ean'
  | 'sku'
  | 'description'
  | 'brand'
  | 'qty'
  | 'unit_price'
  | 'total'

export type HistoricalColumnMapping = Record<HistoricalColumnKey, number | null>

export type SheetSummary = {
  name: string
  index: number
  headerRow: number
  headers: string[]
  sampleRows: string[][]
  suggestedMapping: HistoricalColumnMapping
  mlChannelsDetected: string[]
  otherChannelsDetected: string[]
  isLikelySalesBase: boolean
}

export type HistoricalInspectResult = {
  fileName: string
  fileSizeBytes: number
  fileHash: string
  detectedFormat: 'xlsx' | 'csv'
  extensionMismatch: boolean
  sheets: SheetSummary[]
  recommendedSheet: string
  warnings: string[]
}

export type HistoricalPreviewOptions = {
  sheetName?: string | null
  headerRow?: number | null
  mapping?: Partial<Record<HistoricalColumnKey, number | null>> | null
  includeRawChannels?: string[] | null
  year?: number | null
  decimalSeparator?: ',' | '.'
}

export type HistoricalPreviewResult = {
  fileName: string
  fileHash: string
  detectedFormat: 'xlsx' | 'csv'
  sheetName: string
  year: number
  dateFrom: string | null
  dateTo: string | null
  rowsRead: number
  rowsValidMl: number
  rowsIgnoredOtherChannel: number
  rowsInvalid: number
  rowsMissingSku: number
  rowsMissingEan: number
  rowsMissingCachedFormula: number
  duplicateOrderSkuChannelKeys: number
  uniqueOrders: number
  uniqueSkus: number
  totalUnits: number
  totalGrossRevenueCents: number
  byChannel: Array<{
    channel: HistoricalMlChannel
    label: string
    rows: number
    orders: number
    units: number
    revenueCents: number
    sharePct: number
  }>
  otherChannelsCount: Array<{ rawChannel: string; rows: number; revenueCents: number }>
  sampleMlRows: Array<{
    rowNumber: number
    orderId: string
    date: string
    rawChannel: string
    channel: HistoricalMlChannel
    sku: string
    ean: string
    brand: string
    description: string
    qty: number
    totalCents: number
  }>
  matchSummary: {
    matchedBySku: number
    matchedByEan: number
    unmatched: number
    totalHistoricalSkus: number
    coveragePct: number
    withCogsCount: number
  }
  warnings: string[]
  canCommit: boolean
  mappingUsed: HistoricalColumnMapping
  headers: string[]
}

export type HistoricalDailyFact = {
  date: string // YYYY-MM-DD
  month: string // YYYY-MM
  channel: HistoricalMlChannel
  brand: string
  sku: string
  ean: string
  description: string
  rows: number
  units: number
  revenueCents: number
}

export type HistoricalBatch = {
  batchId: string
  year: number
  fileName: string
  fileHash: string
  detectedFormat: 'xlsx' | 'csv'
  sheetName: string
  rawChannelsIncluded: string[]
  dateFrom: string
  dateTo: string
  rowsRead: number
  rowsValidMl: number
  rowsIgnoredOtherChannel: number
  rowsInvalid: number
  duplicateOrderSkuChannelKeys: number
  uniqueOrders: number
  uniqueSkus: number
  totalUnits: number
  totalGrossRevenueCents: number
  otherChannelsSkipped: number
  dataQualityNotes: string[]
  importedAt: string
  currency: 'BRL'
  sourceKind: 'historical_spreadsheet'
}

export type ParsedHistoricalCommit = {
  batch: HistoricalBatch
  facts: HistoricalDailyFact[]
  dailyOrdersByChannel: Record<string, Record<string, number>> // YYYY-MM-DD -> { all, ml_classic, ml_full, ml_02 }
  monthlyOrdersByChannel: Record<string, Record<string, number>> // YYYY-MM -> { all, ml_classic, ml_full, ml_02 }
  channelOrdersTotal: Record<string, number>
}

export type CatalogMatchContext = {
  knownSkus: Set<string>
  knownEans: Map<string, string> // ean -> canonical sku
  skusWithCogs: Set<string>
}

const COLUMN_ALIASES: Record<HistoricalColumnKey, string[]> = {
  order_id: ['pedido', 'order', 'order_id', 'numero do pedido', 'n pedido', 'id pedido', 'venda'],
  date: ['data', 'dados', 'date', 'data venda', 'data do pedido', 'data emissao', 'dt venda'],
  month: ['mes', 'month', 'competencia'],
  channel: ['canal', 'channel', 'marketplace', 'loja', 'origem', 'conta'],
  ean: ['ean', 'gtin', 'codigo de barras', 'barcode'],
  sku: ['produto', 'sku', 'codigo', 'cod', 'cod produto', 'ref', 'referencia'],
  description: ['descricao', 'description', 'nome', 'titulo', 'produto nome', 'nome produto'],
  brand: ['marca', 'brand', 'fabricante', 'fornecedor'],
  qty: ['qtde', 'qtd', 'quantidade', 'qty', 'quantity', 'unidades', 'un'],
  unit_price: ['preco', 'price', 'valor unitario', 'preco unitario', 'unit price'],
  total: ['total', 'valor total', 'faturamento', 'receita', 'subtotal', 'valor', 'vlr total'],
}

export function normalizeTextKey(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function normalizeSkuKey(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase()
}

export function normalizeEanKey(raw: unknown): string {
  return String(raw ?? '').replace(/\D+/g, '').trim()
}

export function detectBinaryFormat(buffer: Buffer): 'xlsx' | 'csv' {
  // ZIP / OpenXML magic bytes: PK\x03\x04 or PK\x05\x06 or PK\x07\x08
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)
  ) {
    return 'xlsx'
  }
  return 'csv'
}

export function mapRawChannelToMl(rawChannel: string): HistoricalMlChannel | null {
  const norm = normalizeTextKey(rawChannel).toUpperCase()
  if (!norm) return null
  return ML_CHANNEL_MAP[norm] ?? null
}

export function sanitizeCsvCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`
  }
  return value
}

export function sha256Buffer(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

export function suggestColumnMapping(headers: string[]): HistoricalColumnMapping {
  const mapping: HistoricalColumnMapping = {
    order_id: null,
    date: null,
    month: null,
    channel: null,
    ean: null,
    sku: null,
    description: null,
    brand: null,
    qty: null,
    unit_price: null,
    total: null,
  }
  const used = new Set<number>()
  const normHeaders = headers.map((h) => normalizeTextKey(h))

  const orderedKeys: HistoricalColumnKey[] = [
    'order_id',
    'date',
    'month',
    'channel',
    'ean',
    'sku',
    'description',
    'brand',
    'qty',
    'unit_price',
    'total',
  ]

  // Exact alias match first
  for (const key of orderedKeys) {
    const aliases = COLUMN_ALIASES[key]
    for (let i = 0; i < normHeaders.length; i++) {
      if (used.has(i)) continue
      if (aliases.includes(normHeaders[i])) {
        mapping[key] = i
        used.add(i)
        break
      }
    }
  }

  // Fallback substring match for still-unmapped keys
  for (const key of orderedKeys) {
    if (mapping[key] !== null) continue
    const aliases = COLUMN_ALIASES[key]
    for (let i = 0; i < normHeaders.length; i++) {
      if (used.has(i)) continue
      const h = normHeaders[i]
      if (!h) continue
      if (aliases.some((a) => h.includes(a) || (a.length >= 4 && a.includes(h)))) {
        mapping[key] = i
        used.add(i)
        break
      }
    }
  }

  return mapping
}

function extractCellValue(cell: unknown): { value: unknown; missingFormulaCache: boolean } {
  if (cell === null || cell === undefined) return { value: '', missingFormulaCache: false }
  if (typeof cell === 'object') {
    if (cell instanceof Date) return { value: cell, missingFormulaCache: false }
    const obj = cell as Record<string, unknown>
    // ExcelJS formula object: { formula, result }
    if ('formula' in obj || 'sharedFormula' in obj) {
      if ('result' in obj && obj.result !== undefined && obj.result !== null) {
        return extractCellValue(obj.result)
      }
      return { value: '', missingFormulaCache: true }
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      const text = obj.richText.map((part) => String((part as { text?: unknown })?.text ?? '')).join('')
      return { value: text, missingFormulaCache: false }
    }
    if ('text' in obj && obj.text !== undefined) {
      return { value: String(obj.text), missingFormulaCache: false }
    }
    if ('error' in obj) {
      return { value: '', missingFormulaCache: false }
    }
  }
  return { value: cell, missingFormulaCache: false }
}

function formatCellAsDisplay(raw: unknown): string {
  const { value } = extractCellValue(raw)
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10)
  }
  return String(value ?? '').trim()
}

export function parseHistoricalDate(raw: unknown): string | null {
  const { value } = extractCellValue(raw)
  if (value === null || value === undefined || value === '') return null

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getUTCFullYear()
    const m = String(value.getUTCMonth() + 1).padStart(2, '0')
    const d = String(value.getUTCDate()).padStart(2, '0')
    if (y >= 2000 && y <= 2100) return `${y}-${m}-${d}`
    return null
  }

  // Excel serial date number (e.g., 45658 = 2025-01-01)
  if (typeof value === 'number' && Number.isFinite(value) && value >= 36526 && value <= 73415) {
    const epochMs = Date.UTC(1899, 11, 30)
    const dt = new Date(epochMs + Math.round(value) * 86400000)
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10)
    }
  }

  const s = String(value).trim()
  if (!s) return null

  // Numeric string Excel serial
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const num = Number(s)
    if (num >= 36526 && num <= 73415) {
      const epochMs = Date.UTC(1899, 11, 30)
      return new Date(epochMs + Math.round(num) * 86400000).toISOString().slice(0, 10)
    }
  }

  // ISO YYYY-MM-DD
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) {
    const y = Number(iso[1])
    const m = Number(iso[2])
    const d = Number(iso[3])
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    }
  }

  // BR DD/MM/YYYY or DD-MM-YYYY
  const br = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/)
  if (br) {
    const d = Number(br[1])
    const m = Number(br[2])
    let y = Number(br[3])
    if (y < 100) y += 2000
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    }
  }

  return null
}

/**
 * Converte valores monetários/numéricos em inteiro de centavos (sem float acumular erro).
 */
export function parseMoneyToCents(raw: unknown, decimalSeparator: ',' | '.' = ','): number | null {
  const { value } = extractCellValue(raw)
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    return Math.round(value * 100)
  }

  let s = String(value).replace(/R\$/gi, '').replace(/\s+/g, '').trim()
  if (!s) return null
  const negative = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'))
  s = s.replace(/[()+-]/g, '')

  if (s.includes(',') && s.includes('.')) {
    const lastComma = s.lastIndexOf(',')
    const lastDot = s.lastIndexOf('.')
    if (lastComma > lastDot) {
      s = s.replace(/\./g, '').replace(',', '.')
    } else {
      s = s.replace(/,/g, '')
    }
  } else if (s.includes(',')) {
    const parts = s.split(',')
    if (decimalSeparator === ',' || (parts.length === 2 && parts[1].length <= 2)) {
      s = s.replace(',', '.')
    } else {
      s = s.replace(/,/g, '')
    }
  } else if (s.includes('.') && decimalSeparator === ',') {
    const parts = s.split('.')
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      s = s.replace(/\./g, '')
    }
  }

  const parsed = Number(s)
  if (!Number.isFinite(parsed)) return null
  const cents = Math.round(parsed * 100)
  return negative ? -cents : cents
}

export function parseQty(raw: unknown, decimalSeparator: ',' | '.' = ','): number | null {
  const cents = parseMoneyToCents(raw, decimalSeparator)
  if (cents === null) return null
  return Math.round(cents / 100)
}

function detectCsvDelimiter(firstLine: string): string {
  const candidates = [';', ',', '\t']
  let best = ';'
  let bestCount = -1
  for (const delim of candidates) {
    const count = firstLine.split(delim).length - 1
    if (count > bestCount) {
      bestCount = count
      best = delim
    }
  }
  return best
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

async function withTempFile<T>(buffer: Buffer, ext: string, fn: (tmpPath: string) => Promise<T>): Promise<T> {
  const tmpName = `dash-yoy-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`
  const tmpPath = path.join(os.tmpdir(), tmpName)
  await fs.promises.writeFile(tmpPath, buffer)
  try {
    return await fn(tmpPath)
  } finally {
    await fs.promises.unlink(tmpPath).catch(() => {})
  }
}

function rowValuesToZeroBased(row: ExcelJS.Row): unknown[] {
  const raw = row.values
  if (!Array.isArray(raw)) return []
  // ExcelJS row.values is 1-indexed (index 0 is empty)
  const out: unknown[] = []
  for (let i = 1; i < raw.length; i++) {
    out.push(raw[i] ?? '')
  }
  return out
}

function scoreHeaderRow(cells: string[]): number {
  const mapping = suggestColumnMapping(cells)
  let score = 0
  if (mapping.channel !== null) score += 3
  if (mapping.date !== null) score += 3
  if (mapping.total !== null) score += 3
  if (mapping.sku !== null) score += 2
  if (mapping.order_id !== null) score += 2
  if (mapping.qty !== null) score += 1
  if (mapping.brand !== null) score += 1
  return score
}

async function iterateRows(
  buffer: Buffer,
  detectedFormat: 'xlsx' | 'csv',
  sheetName: string | null,
  onRow: (rowNumber: number, cells: unknown[]) => boolean | void,
): Promise<string> {
  if (detectedFormat === 'csv') {
    const text = decodeCsv(buffer).replace(/^\uFEFF/, '')
    const lines = text.split(/\r?\n/)
    const firstNonEmpty = lines.find((l) => l.trim().length > 0) ?? ''
    const delimiter = detectCsvDelimiter(firstNonEmpty)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.trim()) continue
      const keepGoing = onRow(i + 1, splitCsvLine(line, delimiter))
      if (keepGoing === false) break
    }
    return 'CSV'
  }

  return withTempFile(buffer, 'xlsx', async (tmpPath) => {
    const workbookReader = new ExcelJS.stream.xlsx.WorkbookReader(tmpPath, {
      sharedStrings: 'cache',
      hyperlinks: 'ignore',
      styles: 'ignore',
      worksheets: 'emit',
    })
    let matchedName = sheetName ?? ''
    for await (const worksheetReader of workbookReader) {
      const currentName = String((worksheetReader as unknown as { name?: string }).name ?? 'Planilha')
      if (sheetName && currentName !== sheetName) {
        // Drain/skip unselected sheets quickly without buffering rows
        continue
      }
      if (!matchedName) matchedName = currentName
      for await (const row of worksheetReader) {
        const keepGoing = onRow(row.number, rowValuesToZeroBased(row))
        if (keepGoing === false) break
      }
      break
    }
    return matchedName || 'Planilha'
  })
}

export async function inspectHistoricalFile(buffer: Buffer, fileName: string): Promise<HistoricalInspectResult> {
  const detectedFormat = detectBinaryFormat(buffer)
  const ext = path.extname(fileName).toLowerCase()
  const extensionMismatch = detectedFormat === 'xlsx' && ext === '.csv'
  const fileHash = sha256Buffer(buffer)
  const warnings: string[] = []

  if (extensionMismatch) {
    warnings.push(
      'Este arquivo está salvo com extensão .csv, mas possui estrutura Excel (.xlsx). Ele será lido com segurança como pasta de trabalho Excel.',
    )
  }

  const sheets: SheetSummary[] = []

  if (detectedFormat === 'csv') {
    const sampleRaw: Array<{ rowNumber: number; cells: string[] }> = []
    await iterateRows(buffer, 'csv', null, (rowNumber, cells) => {
      if (sampleRaw.length < 25) {
        sampleRaw.push({ rowNumber, cells: cells.map((c) => formatCellAsDisplay(c)) })
        return true
      }
      return false
    })
    const best = pickHeaderFromSample(sampleRaw)
    const mlFound = new Set<string>()
    const otherFound = new Set<string>()
    if (best.mapping.channel !== null) {
      for (const sr of best.sampleRows) {
        const ch = sr[best.mapping.channel]?.trim()
        if (!ch) continue
        if (mapRawChannelToMl(ch)) mlFound.add(ch)
        else otherFound.add(ch)
      }
    }
    sheets.push({
      name: 'CSV',
      index: 0,
      headerRow: best.headerRow,
      headers: best.headers,
      sampleRows: best.sampleRows.slice(0, 6),
      suggestedMapping: best.mapping,
      mlChannelsDetected: [...mlFound],
      otherChannelsDetected: [...otherFound].slice(0, 8),
      isLikelySalesBase: best.score >= 8,
    })
  } else {
    await withTempFile(buffer, 'xlsx', async (tmpPath) => {
      const workbookReader = new ExcelJS.stream.xlsx.WorkbookReader(tmpPath, {
        sharedStrings: 'cache',
        hyperlinks: 'ignore',
        styles: 'ignore',
        worksheets: 'emit',
      })
      let idx = 0
      for await (const worksheetReader of workbookReader) {
        const name = String((worksheetReader as unknown as { name?: string }).name ?? `Aba ${idx + 1}`)
        const sampleRaw: Array<{ rowNumber: number; cells: string[] }> = []
        for await (const row of worksheetReader) {
          if (sampleRaw.length < 40) {
            const cells = rowValuesToZeroBased(row).map((c) => formatCellAsDisplay(c))
            if (cells.some((c) => c.length > 0)) {
              sampleRaw.push({ rowNumber: row.number, cells })
            }
          } else {
            break
          }
        }
        const best = pickHeaderFromSample(sampleRaw)
        const mlFound = new Set<string>()
        const otherFound = new Set<string>()
        if (best.mapping.channel !== null) {
          for (const sr of best.sampleRows) {
            const ch = sr[best.mapping.channel]?.trim()
            if (!ch) continue
            if (mapRawChannelToMl(ch)) mlFound.add(ch)
            else otherFound.add(ch)
          }
        }
        sheets.push({
          name,
          index: idx++,
          headerRow: best.headerRow,
          headers: best.headers,
          sampleRows: best.sampleRows.slice(0, 6),
          suggestedMapping: best.mapping,
          mlChannelsDetected: [...mlFound],
          otherChannelsDetected: [...otherFound].slice(0, 8),
          isLikelySalesBase: best.score >= 8,
        })
      }
    })
    if (sheets.length > 1) {
      warnings.push(
        `A pasta de trabalho possui ${sheets.length} abas. Apenas a aba selecionada será processada; links externos, macros e tabelas dinâmicas são ignorados.`,
      )
    }
  }

  const recommended =
    sheets.find((s) => normalizeTextKey(s.name).includes('base') && s.isLikelySalesBase)?.name ??
    sheets.find((s) => s.isLikelySalesBase)?.name ??
    sheets[0]?.name ??
    'CSV'

  return {
    fileName,
    fileSizeBytes: buffer.length,
    fileHash,
    detectedFormat,
    extensionMismatch,
    sheets,
    recommendedSheet: recommended,
    warnings,
  }
}

function pickHeaderFromSample(sampleRaw: Array<{ rowNumber: number; cells: string[] }>) {
  let bestScore = -1
  let bestIdx = 0
  let bestMapping = suggestColumnMapping([])
  for (let i = 0; i < Math.min(10, sampleRaw.length); i++) {
    const score = scoreHeaderRow(sampleRaw[i].cells)
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
      bestMapping = suggestColumnMapping(sampleRaw[i].cells)
    }
  }
  const headerEntry = sampleRaw[bestIdx]
  const headers = headerEntry ? headerEntry.cells : []
  const sampleRows = sampleRaw.slice(bestIdx + 1)
  return {
    headerRow: headerEntry?.rowNumber ?? 1,
    headers,
    sampleRows: sampleRows.map((r) => r.cells),
    mapping: bestMapping,
    score: bestScore,
  }
}

function mergeMapping(
  suggested: HistoricalColumnMapping,
  override?: Partial<Record<HistoricalColumnKey, number | null>> | null,
): HistoricalColumnMapping {
  if (!override) return suggested
  const out = { ...suggested }
  for (const key of Object.keys(out) as HistoricalColumnKey[]) {
    if (key in override) {
      const val = override[key]
      out[key] = typeof val === 'number' && val >= 0 ? val : null
    }
  }
  return out
}

export async function processHistoricalFile(
  buffer: Buffer,
  fileName: string,
  options: HistoricalPreviewOptions,
  catalog: CatalogMatchContext,
  mode: 'preview' | 'commit',
): Promise<{ preview: HistoricalPreviewResult; commitData?: ParsedHistoricalCommit }> {
  const detectedFormat = detectBinaryFormat(buffer)
  const fileHash = sha256Buffer(buffer)
  const decimalSep: ',' | '.' = options.decimalSeparator === '.' ? '.' : ','
  const warnings: string[] = []
  const targetSheet = options.sheetName?.trim() || (detectedFormat === 'csv' ? 'CSV' : null)

  let headerRow = options.headerRow && options.headerRow >= 1 ? options.headerRow : 1
  let headers: string[] = []
  let mapping: HistoricalColumnMapping = suggestColumnMapping([])

  const includeSet =
    options.includeRawChannels && options.includeRawChannels.length > 0
      ? new Set(options.includeRawChannels.map((c) => normalizeTextKey(c).toUpperCase()))
      : null

  let rowsRead = 0
  let rowsValidMl = 0
  let rowsIgnoredOtherChannel = 0
  let rowsInvalid = 0
  let rowsMissingSku = 0
  let rowsMissingEan = 0
  let rowsMissingCachedFormula = 0
  let totalUnits = 0
  let totalGrossRevenueCents = 0
  let dateFrom: string | null = null
  let dateTo: string | null = null

  const yearHistogram = new Map<number, number>()
  const rawChannelsUsed = new Set<string>()
  const otherChannelsMap = new Map<string, { rawChannel: string; rows: number; revenueCents: number }>()

  const channelAgg: Record<HistoricalMlChannel, { rows: number; orders: Set<string>; units: number; revenueCents: number }> = {
    ml_classic: { rows: 0, orders: new Set(), units: 0, revenueCents: 0 },
    ml_full: { rows: 0, orders: new Set(), units: 0, revenueCents: 0 },
    ml_02: { rows: 0, orders: new Set(), units: 0, revenueCents: 0 },
  }

  const uniqueOrders = new Set<string>()
  const duplicateKeyCounts = new Map<string, number>()
  const skuInfoMap = new Map<string, { ean: string; brand: string }>()
  const sampleMlRows: HistoricalPreviewResult['sampleMlRows'] = []

  // Commit aggregation maps
  const factsMap = mode === 'commit' ? new Map<string, HistoricalDailyFact>() : null
  const dailyOrdersSets = mode === 'commit' ? new Map<string, { all: Set<string>; ml_classic: Set<string>; ml_full: Set<string>; ml_02: Set<string> }>() : null
  const monthlyOrdersSets = mode === 'commit' ? new Map<string, { all: Set<string>; ml_classic: Set<string>; ml_full: Set<string>; ml_02: Set<string> }>() : null

  // For auto-detecting header row when headerRow not explicitly set
  const preHeaderSamples: Array<{ rowNumber: number; cells: string[] }> = []
  let headerLocked = Boolean(options.headerRow && options.headerRow >= 1)

  const lockHeader = (rowNum: number, cells: unknown[]) => {
    headerRow = rowNum
    headers = cells.map((c) => formatCellAsDisplay(c))
    mapping = mergeMapping(suggestColumnMapping(headers), options.mapping)
    headerLocked = true
  }

  const processDataRow = (rowNumber: number, cells: unknown[]) => {
    if (!cells.some((c) => c !== null && c !== undefined && String(extractCellValue(c).value).trim() !== '')) {
      return
    }
    rowsRead++

    const getRaw = (idx: number | null) => (idx !== null && idx < cells.length ? cells[idx] : '')
    const rawChannelInfo = extractCellValue(getRaw(mapping.channel))
    const rawChannel = String(rawChannelInfo.value ?? '').trim()
    const mlChannel = mapRawChannelToMl(rawChannel)

    const totalInfo = extractCellValue(getRaw(mapping.total))
    const priceInfo = extractCellValue(getRaw(mapping.unit_price))
    const qtyInfo = extractCellValue(getRaw(mapping.qty))

    if (totalInfo.missingFormulaCache || priceInfo.missingFormulaCache || qtyInfo.missingFormulaCache) {
      rowsMissingCachedFormula++
    }

    const totalCents = parseMoneyToCents(totalInfo.value, decimalSep)
    const qtyVal = mapping.qty !== null ? parseQty(qtyInfo.value, decimalSep) : 1
    const unitPriceCents = mapping.unit_price !== null ? parseMoneyToCents(priceInfo.value, decimalSep) : null
    const computedCents = totalCents ?? (unitPriceCents !== null && qtyVal !== null ? unitPriceCents * qtyVal : null)

    if (!mlChannel || (includeSet && !includeSet.has(normalizeTextKey(rawChannel).toUpperCase()))) {
      rowsIgnoredOtherChannel++
      if (rawChannel) {
        const key = rawChannel.toUpperCase()
        const entry = otherChannelsMap.get(key) ?? { rawChannel, rows: 0, revenueCents: 0 }
        entry.rows++
        entry.revenueCents += computedCents ?? 0
        otherChannelsMap.set(key, entry)
      }
      return
    }

    const dateStr = parseHistoricalDate(getRaw(mapping.date))
    if (!dateStr || computedCents === null || qtyVal === null) {
      rowsInvalid++
      return
    }

    const yearNum = Number(dateStr.slice(0, 4))
    yearHistogram.set(yearNum, (yearHistogram.get(yearNum) ?? 0) + 1)
    if (options.year && yearNum !== options.year) {
      rowsIgnoredOtherChannel++
      return
    }

    const orderId = String(extractCellValue(getRaw(mapping.order_id)).value ?? '').trim() || `ROW-${rowNumber}`
    const sku = String(extractCellValue(getRaw(mapping.sku)).value ?? '').trim()
    const ean = normalizeEanKey(extractCellValue(getRaw(mapping.ean)).value)
    const brand = String(extractCellValue(getRaw(mapping.brand)).value ?? '').trim() || 'Sem marca'
    // O ERP exporta a descrição com entidades HTML ("Preto &amp; Branco").
    const description = String(extractCellValue(getRaw(mapping.description)).value ?? '')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .trim()

    if (!sku) rowsMissingSku++
    if (!ean) rowsMissingEan++

    const skuNorm = normalizeSkuKey(sku) || `EAN-${ean || rowNumber}`
    rowsValidMl++
    rawChannelsUsed.add(rawChannel)
    totalUnits += qtyVal
    totalGrossRevenueCents += computedCents

    if (!dateFrom || dateStr < dateFrom) dateFrom = dateStr
    if (!dateTo || dateStr > dateTo) dateTo = dateStr

    uniqueOrders.add(`${mlChannel}|${orderId}`)
    channelAgg[mlChannel].rows++
    channelAgg[mlChannel].orders.add(orderId)
    channelAgg[mlChannel].units += qtyVal
    channelAgg[mlChannel].revenueCents += computedCents

    const dupKey = `${orderId}|${skuNorm}|${mlChannel}`
    duplicateKeyCounts.set(dupKey, (duplicateKeyCounts.get(dupKey) ?? 0) + 1)

    if (!skuInfoMap.has(skuNorm)) {
      skuInfoMap.set(skuNorm, { ean, brand })
    }

    if (sampleMlRows.length < 10) {
      sampleMlRows.push({
        rowNumber,
        orderId,
        date: dateStr,
        rawChannel,
        channel: mlChannel,
        sku: skuNorm,
        ean,
        brand,
        description,
        qty: qtyVal,
        totalCents: computedCents,
      })
    }

    if (factsMap && dailyOrdersSets && monthlyOrdersSets) {
      const monthStr = dateStr.slice(0, 7)
      const factKey = `${dateStr}|${mlChannel}|${brand}|${skuNorm}`
      const existing = factsMap.get(factKey)
      if (existing) {
        existing.rows++
        existing.units += qtyVal
        existing.revenueCents += computedCents
        if (!existing.ean && ean) existing.ean = ean
        if (!existing.description && description) existing.description = description
      } else {
        factsMap.set(factKey, {
          date: dateStr,
          month: monthStr,
          channel: mlChannel,
          brand,
          sku: skuNorm,
          ean,
          description,
          rows: 1,
          units: qtyVal,
          revenueCents: computedCents,
        })
      }

      let dSet = dailyOrdersSets.get(dateStr)
      if (!dSet) {
        dSet = { all: new Set(), ml_classic: new Set(), ml_full: new Set(), ml_02: new Set() }
        dailyOrdersSets.set(dateStr, dSet)
      }
      dSet.all.add(`${mlChannel}|${orderId}`)
      dSet[mlChannel].add(orderId)

      let mSet = monthlyOrdersSets.get(monthStr)
      if (!mSet) {
        mSet = { all: new Set(), ml_classic: new Set(), ml_full: new Set(), ml_02: new Set() }
        monthlyOrdersSets.set(monthStr, mSet)
      }
      mSet.all.add(`${mlChannel}|${orderId}`)
      mSet[mlChannel].add(orderId)
    }
  }

  const sheetUsed = await iterateRows(buffer, detectedFormat, targetSheet, (rowNumber, cells) => {
    if (!headerLocked) {
      if (rowNumber <= 12) {
        preHeaderSamples.push({ rowNumber, cells: cells.map((c) => formatCellAsDisplay(c)) })
        const score = scoreHeaderRow(cells.map((c) => formatCellAsDisplay(c)))
        if (score >= 9) {
          lockHeader(rowNumber, cells)
          return true
        }
        return true
      }
      // Lock best seen in first 12 rows
      const best = pickHeaderFromSample(preHeaderSamples)
      headerRow = best.headerRow
      headers = best.headers
      mapping = mergeMapping(best.mapping, options.mapping)
      headerLocked = true
    }

    if (rowNumber < headerRow) return true
    if (rowNumber === headerRow) {
      lockHeader(rowNumber, cells)
      return true
    }

    processDataRow(rowNumber, cells)
    return true
  })

  // Count repeated (Pedido, SKU, Canal) keys
  let duplicateOrderSkuChannelKeys = 0
  for (const count of duplicateKeyCounts.values()) {
    if (count > 1) duplicateOrderSkuChannelKeys++
  }

  // Match SKUs/EANs against current catalog
  let matchedBySku = 0
  let matchedByEan = 0
  let withCogsCount = 0
  for (const [skuNorm, info] of skuInfoMap.entries()) {
    if (catalog.knownSkus.has(skuNorm)) {
      matchedBySku++
      if (catalog.skusWithCogs.has(skuNorm)) withCogsCount++
    } else if (info.ean && catalog.knownEans.has(info.ean)) {
      matchedByEan++
      const mappedSku = catalog.knownEans.get(info.ean)
      if (mappedSku && catalog.skusWithCogs.has(mappedSku)) withCogsCount++
    }
  }
  const totalHistoricalSkus = skuInfoMap.size
  const unmatched = Math.max(0, totalHistoricalSkus - matchedBySku - matchedByEan)
  const coveragePct = totalHistoricalSkus > 0 ? Math.round(((matchedBySku + matchedByEan) / totalHistoricalSkus) * 1000) / 10 : 0

  // Resolve dominant year
  let dominantYear = options.year ?? 0
  if (!dominantYear) {
    let bestCount = -1
    for (const [yr, cnt] of yearHistogram.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt
        dominantYear = yr
      }
    }
    if (!dominantYear) dominantYear = new Date().getFullYear() - 1
  }

  if (duplicateOrderSkuChannelKeys > 0) {
    warnings.push(
      `Foram encontradas ${duplicateOrderSkuChannelKeys.toLocaleString('pt-BR')} chaves (Pedido, SKU, Canal) repetidas. As linhas foram preservadas integralmente sem deduplicação silenciosa.`,
    )
  }
  if (rowsMissingCachedFormula > 0) {
    warnings.push(
      `${rowsMissingCachedFormula.toLocaleString('pt-BR')} células tinham fórmula sem valor em cache e foram ignoradas/sinalizadas.`,
    )
  }
  if (mapping.channel === null || mapping.date === null || (mapping.total === null && mapping.unit_price === null)) {
    warnings.push('Mapeie obrigatoriamente as colunas Canal, Data e Total (ou Preço + Qtde) para concluir a importação.')
  }
  warnings.push(
    'A planilha histórica contém apenas receita comercial bruta (sem CMV, tarifas, frete ou Ads). Indicadores de margem e ACOS de 2025 serão exibidos como indisponíveis.',
  )

  const byChannel = (['ml_classic', 'ml_full', 'ml_02'] as HistoricalMlChannel[])
    .map((ch) => ({
      channel: ch,
      label: HISTORICAL_CHANNEL_LABELS[ch],
      rows: channelAgg[ch].rows,
      orders: channelAgg[ch].orders.size,
      units: channelAgg[ch].units,
      revenueCents: channelAgg[ch].revenueCents,
      sharePct: totalGrossRevenueCents > 0 ? Math.round((channelAgg[ch].revenueCents / totalGrossRevenueCents) * 1000) / 10 : 0,
    }))
    .filter((c) => c.rows > 0)

  const otherChannelsCount = [...otherChannelsMap.values()]
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 12)

  const canCommit =
    rowsValidMl > 0 &&
    mapping.channel !== null &&
    mapping.date !== null &&
    (mapping.total !== null || mapping.unit_price !== null) &&
    Boolean(dateFrom && dateTo)

  const preview: HistoricalPreviewResult = {
    fileName,
    fileHash,
    detectedFormat,
    sheetName: sheetUsed,
    year: dominantYear,
    dateFrom,
    dateTo,
    rowsRead,
    rowsValidMl,
    rowsIgnoredOtherChannel,
    rowsInvalid,
    rowsMissingSku,
    rowsMissingEan,
    rowsMissingCachedFormula,
    duplicateOrderSkuChannelKeys,
    uniqueOrders: uniqueOrders.size,
    uniqueSkus: totalHistoricalSkus,
    totalUnits,
    totalGrossRevenueCents,
    byChannel,
    otherChannelsCount,
    sampleMlRows,
    matchSummary: {
      matchedBySku,
      matchedByEan,
      unmatched,
      totalHistoricalSkus,
      coveragePct,
      withCogsCount,
    },
    warnings,
    canCommit,
    mappingUsed: mapping,
    headers,
  }

  if (mode === 'commit' && canCommit && factsMap && dailyOrdersSets && monthlyOrdersSets && dateFrom && dateTo) {
    const dailyOrdersByChannel: Record<string, Record<string, number>> = {}
    for (const [d, s] of dailyOrdersSets.entries()) {
      dailyOrdersByChannel[d] = {
        all: s.all.size,
        ml_classic: s.ml_classic.size,
        ml_full: s.ml_full.size,
        ml_02: s.ml_02.size,
      }
    }
    const monthlyOrdersByChannel: Record<string, Record<string, number>> = {}
    for (const [m, s] of monthlyOrdersSets.entries()) {
      monthlyOrdersByChannel[m] = {
        all: s.all.size,
        ml_classic: s.ml_classic.size,
        ml_full: s.ml_full.size,
        ml_02: s.ml_02.size,
      }
    }
    const batch: HistoricalBatch = {
      batchId: `yoy-${dominantYear}-${crypto.randomBytes(4).toString('hex')}`,
      year: dominantYear,
      fileName,
      fileHash,
      detectedFormat,
      sheetName: sheetUsed,
      rawChannelsIncluded: [...rawChannelsUsed].sort(),
      dateFrom,
      dateTo,
      rowsRead,
      rowsValidMl,
      rowsIgnoredOtherChannel,
      rowsInvalid,
      duplicateOrderSkuChannelKeys,
      uniqueOrders: uniqueOrders.size,
      uniqueSkus: totalHistoricalSkus,
      totalUnits,
      totalGrossRevenueCents,
      otherChannelsSkipped: rowsIgnoredOtherChannel,
      dataQualityNotes: warnings,
      importedAt: new Date().toISOString(),
      currency: 'BRL',
      sourceKind: 'historical_spreadsheet',
    }
    return {
      preview,
      commitData: {
        batch,
        facts: [...factsMap.values()],
        dailyOrdersByChannel,
        monthlyOrdersByChannel,
        channelOrdersTotal: {
          ml_classic: channelAgg.ml_classic.orders.size,
          ml_full: channelAgg.ml_full.orders.size,
          ml_02: channelAgg.ml_02.orders.size,
        },
      },
    }
  }

  return { preview }
}
