import ExcelJS from 'exceljs'
import { foldText, inspectZipEntries, hasZipSignature, parseMlNumber, MAX_COLUMNS, MAX_ROWS } from './mlParsers'
import { normalizeEan, normalizeInternalSku } from './catalogStore'

export const MAX_ERP_UPLOAD_BYTES = 25 * 1024 * 1024

export type ErpColumnMapping = {
  internalSku: string | null
  ean: string | null
  ncm: string | null
  brand: string | null
  description: string | null
  retailPrice: string | null
  erpStock: string | null
  meliFullStock: string | null
}

export type ParsedErpRow = {
  internalSku: string
  ean: string | null
  ncm: string | null
  brand: string | null
  description: string | null
  retailPriceCents: number | null
  erpStock: number | null
  meliFullStock: number | null
}

export type ErpPreviewResult = {
  fileName: string
  sheetName: string
  detectedFormat: 'xlsx' | 'csv'
  headers: string[]
  headerRow: number
  suggestedMapping: ErpColumnMapping
  ignoredMarketplaceColumns: string[]
  rowsRead: number
  rowsValid: number
  rowsMissingEan: number
  rowsDuplicateEan: number
  rowsSkipped: number
  sampleRows: ParsedErpRow[]
  warnings: string[]
  canCommit: boolean
}

const IGNORED_OTHER_MARKETPLACE_RE = /(amazon|shopee|magalu|magazine|shein|americanas|b2w|via varejo|casas bahia|tiktok|aliexpress)/i

const ALIASES: Record<keyof ErpColumnMapping, string[]> = {
  internalSku: ['codigo', 'cod', 'sku', 'sku interno', 'cod produto', 'codigo produto', 'codigo do produto', 'referencia', 'ref'],
  ean: ['ean', 'gtin', 'codigo de barras', 'cod barras', 'barcode', 'ean13', 'ean 13'],
  ncm: ['ncm', 'classificacao fiscal'],
  brand: ['marca', 'brand', 'fabricante'],
  description: ['descricao', 'produto', 'nome', 'titulo', 'nome do produto', 'descricao do produto'],
  retailPrice: ['preco varejo', 'preco de varejo', 'preco', 'preco venda', 'preco de venda', 'valor venda', 'vlr venda'],
  erpStock: ['estoque', 'estoque erp', 'estoque atual', 'saldo estoque', 'estoque fisico', 'qtd estoque', 'quantidade estoque'],
  meliFullStock: ['meli full', 'ml full', 'estoque full', 'full ml', 'estoque meli full', 'mercado livre full', 'full'],
}

function detectDelimiter(sample: string): string {
  const candidates = [';', ',', '\t']
  const lines = sample.split(/\r?\n/).slice(0, 8).filter((l) => l.trim().length > 0)
  let best = ';'
  let bestScore = -1
  for (const d of candidates) {
    const counts = lines.map((l) => l.split(d).length - 1)
    const total = counts.reduce((a, b) => a + b, 0)
    if (total > bestScore) {
      bestScore = total
      best = d
    }
  }
  return best
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  return out
}

function suggestMapping(headers: string[]): { mapping: ErpColumnMapping; ignoredMarketplaceColumns: string[] } {
  const mapping: ErpColumnMapping = {
    internalSku: null,
    ean: null,
    ncm: null,
    brand: null,
    description: null,
    retailPrice: null,
    erpStock: null,
    meliFullStock: null,
  }
  const ignoredMarketplaceColumns: string[] = []
  const used = new Set<string>()

  const foldedHeaders = headers.map((h) => ({ raw: h, folded: foldText(h) }))
  for (const h of foldedHeaders) {
    if (IGNORED_OTHER_MARKETPLACE_RE.test(h.folded)) {
      ignoredMarketplaceColumns.push(h.raw)
    }
  }

  // Exact match pass first (skipping Amazon/Shopee/Magalu columns completely)
  for (const key of Object.keys(ALIASES) as Array<keyof ErpColumnMapping>) {
    for (const alias of ALIASES[key]) {
      const found = foldedHeaders.find(
        (h) => !used.has(h.raw) && !IGNORED_OTHER_MARKETPLACE_RE.test(h.folded) && h.folded === alias,
      )
      if (found) {
        mapping[key] = found.raw
        used.add(found.raw)
        break
      }
    }
  }

  // Substring pass for remaining fields
  for (const key of Object.keys(ALIASES) as Array<keyof ErpColumnMapping>) {
    if (mapping[key]) continue
    for (const alias of ALIASES[key]) {
      if (alias.length < 3) continue
      const found = foldedHeaders.find(
        (h) =>
          !used.has(h.raw) &&
          !IGNORED_OTHER_MARKETPLACE_RE.test(h.folded) &&
          h.folded.includes(alias),
      )
      if (found) {
        // Avoid mapping "Meli Full" column to generic "erpStock"
        if (key === 'erpStock' && found.folded.includes('full')) continue
        mapping[key] = found.raw
        used.add(found.raw)
        break
      }
    }
  }

  return { mapping, ignoredMarketplaceColumns }
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return ''
  if (typeof val === 'object') {
    if ('result' in (val as Record<string, unknown>)) {
      const res = (val as { result?: unknown }).result
      return res === null || res === undefined ? '' : String(res).trim()
    }
    if ('richText' in (val as Record<string, unknown>)) {
      const rt = (val as { richText?: Array<{ text?: string }> }).richText
      return Array.isArray(rt) ? rt.map((p) => p.text ?? '').join('').trim() : ''
    }
    if ('text' in (val as Record<string, unknown>)) {
      return String((val as { text?: unknown }).text ?? '').trim()
    }
  }
  return String(val).trim()
}

function parseSignedInt(raw: unknown): number | null {
  const n = parseMlNumber(raw)
  if (n === null || !Number.isFinite(n)) return null
  return Math.round(n)
}

function parseMoneyCents(raw: unknown): number | null {
  const n = parseMlNumber(raw)
  if (n === null || !Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

async function readRowsFromBuffer(buffer: Buffer): Promise<{
  detectedFormat: 'xlsx' | 'csv'
  sheetName: string
  rows: string[][]
}> {
  if (buffer.length === 0) throw new Error('O arquivo enviado está vazio.')
  if (buffer.length > MAX_ERP_UPLOAD_BYTES) {
    throw new Error(`O arquivo excede o limite de ${(MAX_ERP_UPLOAD_BYTES / (1024 * 1024)).toFixed(0)} MB para o Catálogo ERP.`)
  }

  if (hasZipSignature(buffer)) {
    const { hasMacros } = inspectZipEntries(buffer)
    if (hasMacros) {
      throw new Error('Arquivo XLSX com macros/VBA não é permitido. Salve como XLSX ou CSV sem macros.')
    }
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const ws = wb.worksheets[0]
    if (!ws) throw new Error('Nenhuma aba encontrada na planilha ERP.')
    const rows: string[][] = []
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= MAX_ROWS) return
      const vals = row.values as unknown[]
      const arr: string[] = []
      const limit = Math.min(vals.length - 1, MAX_COLUMNS)
      for (let c = 1; c <= limit; c++) {
        arr.push(cellToString(vals[c]))
      }
      if (arr.some((s) => s.length > 0)) rows.push(arr)
    })
    return { detectedFormat: 'xlsx', sheetName: ws.name, rows }
  }

  // Plain CSV/TSV
  const sample = buffer.subarray(0, 4096)
  if (sample.includes(0)) {
    throw new Error('Formato binário não suportado. Envie uma planilha CSV (UTF-8) ou XLSX válida.')
  }
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '')
  const delimiter = detectDelimiter(text)
  const rawLines = text.split(/\r?\n/)
  const rows: string[][] = []
  for (const line of rawLines) {
    if (!line.trim()) continue
    if (rows.length >= MAX_ROWS) break
    const parsed = parseCsvLine(line, delimiter).slice(0, MAX_COLUMNS)
    rows.push(parsed)
  }
  return { detectedFormat: 'csv', sheetName: 'CSV', rows }
}

function detectHeaderRow(rows: string[][]): number {
  let bestIdx = 0
  let bestScore = -1
  const limit = Math.min(rows.length, 15)
  for (let i = 0; i < limit; i++) {
    const row = rows[i]
    const folded = row.map((c) => foldText(c))
    let score = 0
    for (const key of Object.keys(ALIASES) as Array<keyof ErpColumnMapping>) {
      if (ALIASES[key].some((alias) => folded.some((f) => f === alias || (alias.length >= 4 && f.includes(alias))))) {
        score += 2
      }
    }
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

export async function parseErpCatalogFile(
  buffer: Buffer,
  fileName: string,
  customMapping?: Partial<ErpColumnMapping> | null,
): Promise<{ preview: ErpPreviewResult; rows: ParsedErpRow[] }> {
  const { detectedFormat, sheetName, rows: rawRows } = await readRowsFromBuffer(buffer)
  if (rawRows.length < 2) {
    throw new Error('A planilha ERP precisa ter cabeçalho e ao menos uma linha de produto.')
  }

  const headerIdx = detectHeaderRow(rawRows)
  const headers = rawRows[headerIdx].map((h, i) => h || `Coluna ${i + 1}`)
  const { mapping: suggested, ignoredMarketplaceColumns } = suggestMapping(headers)
  const mapping: ErpColumnMapping = {
    internalSku: customMapping?.internalSku !== undefined ? customMapping.internalSku : suggested.internalSku,
    ean: customMapping?.ean !== undefined ? customMapping.ean : suggested.ean,
    ncm: customMapping?.ncm !== undefined ? customMapping.ncm : suggested.ncm,
    brand: customMapping?.brand !== undefined ? customMapping.brand : suggested.brand,
    description: customMapping?.description !== undefined ? customMapping.description : suggested.description,
    retailPrice: customMapping?.retailPrice !== undefined ? customMapping.retailPrice : suggested.retailPrice,
    erpStock: customMapping?.erpStock !== undefined ? customMapping.erpStock : suggested.erpStock,
    meliFullStock: customMapping?.meliFullStock !== undefined ? customMapping.meliFullStock : suggested.meliFullStock,
  }

  const colIdx = (name: string | null) => (name ? headers.indexOf(name) : -1)
  const iSku = colIdx(mapping.internalSku)
  const iEan = colIdx(mapping.ean)
  const iNcm = colIdx(mapping.ncm)
  const iBrand = colIdx(mapping.brand)
  const iDesc = colIdx(mapping.description)
  const iPrice = colIdx(mapping.retailPrice)
  const iErpStock = colIdx(mapping.erpStock)
  const iFullStock = colIdx(mapping.meliFullStock)

  const warnings: string[] = []
  if (iSku < 0) {
    warnings.push('Mapeie a coluna de Código interno (SKU do ERP) antes de confirmar a importação.')
  }
  if (iEan < 0) {
    warnings.push('Nenhuma coluna de EAN/GTIN foi encontrada — sem EAN o cruzamento automático com o Mercado Livre fica limitado.')
  }
  if (ignoredMarketplaceColumns.length > 0) {
    warnings.push(
      `Colunas de outros marketplaces ignoradas automaticamente (foco 100% Mercado Livre): ${ignoredMarketplaceColumns.join(', ')}.`,
    )
  }

  const parsedRows: ParsedErpRow[] = []
  let rowsSkipped = 0
  let rowsMissingEan = 0
  const eanCounts = new Map<string, Set<string>>()

  const dataRows = rawRows.slice(headerIdx + 1)
  if (iSku >= 0) {
    for (const r of dataRows) {
      const sku = normalizeInternalSku(r[iSku] ?? '')
      if (!sku) {
        rowsSkipped++
        continue
      }
      const ean = iEan >= 0 ? normalizeEan(r[iEan]) : null
      if (!ean) rowsMissingEan++
      else {
        const s = eanCounts.get(ean) ?? new Set<string>()
        s.add(sku)
        eanCounts.set(ean, s)
      }
      parsedRows.push({
        internalSku: sku,
        ean,
        ncm: iNcm >= 0 ? (r[iNcm] || '').trim() || null : null,
        brand: iBrand >= 0 ? (r[iBrand] || '').trim() || null : null,
        description: iDesc >= 0 ? (r[iDesc] || '').trim() || null : null,
        retailPriceCents: iPrice >= 0 ? parseMoneyCents(r[iPrice]) : null,
        erpStock: iErpStock >= 0 ? parseSignedInt(r[iErpStock]) : null,
        meliFullStock: iFullStock >= 0 ? parseSignedInt(r[iFullStock]) : null,
      })
    }
  }

  let rowsDuplicateEan = 0
  for (const skus of eanCounts.values()) {
    if (skus.size > 1) rowsDuplicateEan++
  }
  if (rowsDuplicateEan > 0) {
    warnings.push(`${rowsDuplicateEan} EAN(s) aparecem em mais de um código interno e serão registrados na aba de Conflitos.`)
  }
  if (rowsMissingEan > 0) {
    warnings.push(`${rowsMissingEan} produto(s) sem EAN válido — serão cadastrados, mas não cruzarão anúncios por código de barras.`)
  }

  return {
    preview: {
      fileName,
      sheetName,
      detectedFormat,
      headers,
      headerRow: headerIdx + 1,
      suggestedMapping: mapping,
      ignoredMarketplaceColumns,
      rowsRead: dataRows.length,
      rowsValid: parsedRows.length,
      rowsMissingEan,
      rowsDuplicateEan,
      rowsSkipped,
      sampleRows: parsedRows.slice(0, 12),
      warnings,
      canCommit: iSku >= 0 && parsedRows.length > 0,
    },
    rows: parsedRows,
  }
}
