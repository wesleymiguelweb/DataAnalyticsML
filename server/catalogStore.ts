import { preserveUnreadable, reportSaveFailure } from './localFile'
import { stateChanged } from './stateEvents'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type CatalogOrigin = 'erp_import' | 'historical_2025'

export type CatalogMatchStatus = 'matched_sku' | 'matched_ean' | 'unlinked_mlb' | 'unlinked_raw'

export type CatalogProduct = {
  internalSku: string // Canonical internal code (e.g. "26_FT300T")
  ean: string | null // Normalized GTIN digits (8-14 digits, leading zeros preserved)
  aliases: string[] // Additional confirmed EANs linked to this internalSku
  ncm: string | null
  brand: string | null
  description: string | null
  retailPriceCents: number | null // Integer cents, never float drift
  erpStock: number | null // Signed integer (e.g. -1 is preserved!)
  meliFullStock: number | null // Signed/non-negative integer (100% ML only)
  origin: CatalogOrigin
  capturedAt: string // YYYY-MM-DD or ISO date
  updatedAt: string
}

export type CatalogConflict = {
  id: string
  kind: 'duplicate_ean' | 'missing_ean' | 'sku_conflict'
  ean: string | null
  internalSkus: string[]
  source: CatalogOrigin
  detail: string
  createdAt: string
}

export type CatalogBatch = {
  batchId: string
  fileName: string
  origin: CatalogOrigin
  importedAt: string
  capturedAt: string
  rowsRead: number
  rowsCreated: number
  rowsUpdated: number
  rowsSkipped: number
  conflictsCount: number
  ignoredMarketplaceColumns: string[]
}

export type ResolvedProductIdentity = {
  key: string // Canonical bucket key: internalSku or MLB... or raw code
  internalSku: string | null
  ean: string | null
  ncm: string | null
  brand: string | null
  description: string | null
  retailPriceCents: number | null
  erpStock: number | null
  meliFullStock: number | null
  origin: CatalogOrigin | null
  capturedAt: string | null
  matchStatus: CatalogMatchStatus
  matchLabel: string
  isLinked: boolean
}

type PersistedCatalogState = {
  version: number
  products: Record<string, CatalogProduct> // keyed by normalized internalSku
  conflicts: CatalogConflict[]
  batches: CatalogBatch[]
}

function defaultState(): PersistedCatalogState {
  return {
    version: 1,
    products: {},
    conflicts: [],
    batches: [],
  }
}

export function normalizeInternalSku(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
}

export function normalizeEan(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  let text = String(raw).trim()
  if (!text) return null
  // Handle numeric Excel scientific notation safely only if pure digits/exp
  if (/^\d+(\.\d+)?[eE]\+\d+$/.test(text)) {
    const n = Number(text)
    if (Number.isFinite(n) && n > 0 && n < 1e15) {
      text = Math.round(n).toString()
    }
  }
  const digits = text.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 14) return null
  // Reject trivial fake codes like 00000000
  if (/^0+$/.test(digits)) return null
  return digits
}

export function normalizeMlbCode(raw: unknown): string | null {
  const text = String(raw ?? '').trim().toUpperCase()
  if (!text) return null
  const match = text.match(/MLB-?(\d{6,})/i)
  if (match) return `MLB${match[1]}`
  if (/^\d{8,}$/.test(text)) return `MLB${text}`
  return null
}

function matchLabelFor(status: CatalogMatchStatus): string {
  switch (status) {
    case 'matched_sku':
      return 'Vínculo por SKU interno'
    case 'matched_ean':
      return 'Vínculo por EAN'
    case 'unlinked_mlb':
      return 'Sem vínculo interno'
    case 'unlinked_raw':
      return 'Sem vínculo interno'
  }
}

export class CatalogStore {
  private state: PersistedCatalogState = defaultState()
  private readonly persistPath: string | null
  // Derived reverse index: normalized EAN -> internalSku (only unambiguous or ERP-winning)
  private eanIndex = new Map<string, string>()

  constructor(options?: { persistPath?: string | null }) {
    const envPath = process.env.CATALOG_STATE_FILE?.trim()
    this.persistPath =
      options?.persistPath === undefined
        ? envPath || path.join(process.cwd(), 'data', 'catalog-store.json')
        : options.persistPath
    this.loadFromDisk()
    this.rebuildIndexes()
  }

  private loadFromDisk() {
    if (!this.persistPath) return
    try {
      if (!fs.existsSync(this.persistPath)) return
      const parsed = JSON.parse(fs.readFileSync(this.persistPath, 'utf8')) as Partial<PersistedCatalogState>
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: 1,
          products: parsed.products && typeof parsed.products === 'object' ? parsed.products : {},
          conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
          batches: Array.isArray(parsed.batches) ? parsed.batches : [],
        }
      }
    } catch (err) {
      preserveUnreadable(this.persistPath, err)
      this.state = defaultState()
    }
  }

  private saveToDisk() {
    if (!this.persistPath) return
    try {
      const resolved = path.resolve(this.persistPath)
      const dir = path.dirname(resolved)
      fs.mkdirSync(dir, { recursive: true })
      const tmp = `${resolved}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.state), 'utf8')
      fs.renameSync(tmp, resolved)
    } catch (err) {
      reportSaveFailure(this.persistPath, err)
    }
    stateChanged()
  }

  private rebuildIndexes() {
    this.eanIndex.clear()
    const erpEntries: CatalogProduct[] = []
    const histEntries: CatalogProduct[] = []
    for (const p of Object.values(this.state.products)) {
      if (p.origin === 'erp_import') erpEntries.push(p)
      else histEntries.push(p)
    }
    const register = (p: CatalogProduct) => {
      const allEans = [p.ean, ...(p.aliases ?? [])]
      for (const raw of allEans) {
        const ean = normalizeEan(raw)
        if (!ean) continue
        if (!this.eanIndex.has(ean)) this.eanIndex.set(ean, p.internalSku)
        // Also index stripped-leading-zero variant for 13/14-digit GTIN edge cases (e.g. 0750668011176 vs 750668011176)
        const trimmed = ean.replace(/^0+/, '')
        if (trimmed.length >= 8 && !this.eanIndex.has(trimmed)) {
          this.eanIndex.set(trimmed, p.internalSku)
        }
      }
    }
    // ERP takes precedence over historical_2025
    for (const p of erpEntries) register(p)
    for (const p of histEntries) register(p)
  }

  getProduct(internalSku: string): CatalogProduct | null {
    const norm = normalizeInternalSku(internalSku)
    if (!norm) return null
    return this.state.products[norm] ?? null
  }

  lookupSkuByEan(rawEan: unknown): string | null {
    const ean = normalizeEan(rawEan)
    if (!ean) return null
    const direct = this.eanIndex.get(ean)
    if (direct) return direct
    const trimmed = ean.replace(/^0+/, '')
    if (trimmed.length >= 8) return this.eanIndex.get(trimmed) ?? null
    return null
  }

  /**
   * Resolves a marketplace/report identifier using strict precedence:
   * 1) Direct internal SKU match in CatalogStore
   * 2) Normalized EAN match in CatalogStore (checking both ean and sku fields, since ML stores EAN in SKU)
   * 3) Extra historical EAN->SKU fallback map (optional, when 2025 base is loaded before manual sync)
   * 4) Fallback to MLB code with explicit "Sem vínculo interno" status
   */
  resolveIdentifier(
    input: { sku?: unknown; ean?: unknown; listingId?: unknown },
    extraEanToSku?: Map<string, string>,
  ): ResolvedProductIdentity {
    const skuNorm = normalizeInternalSku(input.sku)
    const mlbCode = normalizeMlbCode(input.listingId)
    const explicitEan = normalizeEan(input.ean)
    const skuAsEan = normalizeEan(input.sku)

    // 1) Exact internal SKU match in catalog
    if (skuNorm && this.state.products[skuNorm]) {
      const p = this.state.products[skuNorm]
      return {
        key: p.internalSku,
        internalSku: p.internalSku,
        ean: p.ean,
        ncm: p.ncm,
        brand: p.brand,
        description: p.description,
        retailPriceCents: p.retailPriceCents,
        erpStock: p.erpStock,
        meliFullStock: p.meliFullStock,
        origin: p.origin,
        capturedAt: p.capturedAt,
        matchStatus: 'matched_sku',
        matchLabel: matchLabelFor('matched_sku'),
        isLinked: true,
      }
    }

    // 2) Match via EAN in CatalogStore (explicit EAN field first, then marketplace SKU carrying EAN)
    const eanCandidates = [explicitEan, skuAsEan].filter((v): v is string => Boolean(v))
    for (const candidate of eanCandidates) {
      const foundSku = this.lookupSkuByEan(candidate)
      if (foundSku && this.state.products[foundSku]) {
        const p = this.state.products[foundSku]
        return {
          key: p.internalSku,
          internalSku: p.internalSku,
          ean: p.ean ?? candidate,
          ncm: p.ncm,
          brand: p.brand,
          description: p.description,
          retailPriceCents: p.retailPriceCents,
          erpStock: p.erpStock,
          meliFullStock: p.meliFullStock,
          origin: p.origin,
          capturedAt: p.capturedAt,
          matchStatus: 'matched_ean',
          matchLabel: matchLabelFor('matched_ean'),
          isLinked: true,
        }
      }
      if (extraEanToSku) {
        const direct = extraEanToSku.get(candidate) ?? extraEanToSku.get(candidate.replace(/^0+/, ''))
        if (direct) {
          const p = this.state.products[normalizeInternalSku(direct)] ?? null
          return {
            key: p ? p.internalSku : normalizeInternalSku(direct),
            internalSku: p ? p.internalSku : normalizeInternalSku(direct),
            ean: p?.ean ?? candidate,
            ncm: p?.ncm ?? null,
            brand: p?.brand ?? null,
            description: p?.description ?? null,
            retailPriceCents: p?.retailPriceCents ?? null,
            erpStock: p?.erpStock ?? null,
            meliFullStock: p?.meliFullStock ?? null,
            origin: p?.origin ?? 'historical_2025',
            capturedAt: p?.capturedAt ?? null,
            matchStatus: 'matched_ean',
            matchLabel: matchLabelFor('matched_ean'),
            isLinked: true,
          }
        }
      }
    }

    // 3) Unlinked: NEVER fuzzy match by title!
    //    - If the source row has NO sku (empty/missing), fall back to MLB code cleanly.
    //    - If the source row carries an explicit non-empty SKU code not yet registered in CatalogStore,
    //      preserve that SKU as bucket key so multi-report joins (Sales/Ads/Top Sales/Listings) still unify,
    //      while keeping isLinked=false and matchLabel="Sem vínculo interno".
    if (!skuNorm && mlbCode) {
      return {
        key: mlbCode,
        internalSku: null,
        ean: explicitEan ?? null,
        ncm: null,
        brand: null,
        description: null,
        retailPriceCents: null,
        erpStock: null,
        meliFullStock: null,
        origin: null,
        capturedAt: null,
        matchStatus: 'unlinked_mlb',
        matchLabel: matchLabelFor('unlinked_mlb'),
        isLinked: false,
      }
    }

    // 4) Unlinked raw SKU/EAN key (still marked explicitly as unlinked!)
    const fallbackKey = skuNorm || explicitEan || mlbCode || 'SEM-ID'
    return {
      key: fallbackKey,
      internalSku: null,
      ean: explicitEan ?? skuAsEan ?? null,
      ncm: null,
      brand: null,
      description: null,
      retailPriceCents: null,
      erpStock: null,
      meliFullStock: null,
      origin: null,
      capturedAt: null,
      matchStatus: !skuNorm && mlbCode ? 'unlinked_mlb' : 'unlinked_raw',
      matchLabel: matchLabelFor(!skuNorm && mlbCode ? 'unlinked_mlb' : 'unlinked_raw'),
      isLinked: false,
    }
  }

  getAllProducts(): CatalogProduct[] {
    return Object.values(this.state.products).sort((a, b) => a.internalSku.localeCompare(b.internalSku, 'pt-BR'))
  }

  getEanToSkuMap(): Map<string, string> {
    return new Map(this.eanIndex)
  }

  getStatus() {
    const products = Object.values(this.state.products)
    const fromErp = products.filter((p) => p.origin === 'erp_import').length
    const fromHist = products.filter((p) => p.origin === 'historical_2025').length
    const withEan = products.filter((p) => Boolean(p.ean)).length
    const withErpStock = products.filter((p) => p.erpStock !== null).length
    const withFullStock = products.filter((p) => p.meliFullStock !== null).length
    const erpRupture = products.filter((p) => p.erpStock !== null && p.erpStock <= 0).length
    const fullRupture = products.filter((p) => p.meliFullStock !== null && p.meliFullStock <= 0).length
    const brands = [...new Set(products.map((p) => p.brand).filter((b): b is string => Boolean(b)))].sort((a, b) =>
      a.localeCompare(b, 'pt-BR'),
    )

    return {
      totalProducts: products.length,
      fromErp,
      fromHistorical2025: fromHist,
      withEan,
      withoutEan: products.length - withEan,
      withErpStock,
      withFullStock,
      erpRuptureCount: erpRupture,
      fullRuptureCount: fullRupture,
      conflictsCount: this.state.conflicts.length,
      brands,
      batches: [...this.state.batches].sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, 20),
    }
  }

  listProducts(params?: {
    search?: string
    brand?: string
    origin?: 'all' | CatalogOrigin
    stockFilter?: 'all' | 'erp_rupture' | 'full_rupture' | 'missing_ean'
    page?: number
    pageSize?: number
  }) {
    const search = (params?.search ?? '').trim().toLowerCase()
    const brand = (params?.brand ?? '').trim()
    const origin = params?.origin ?? 'all'
    const stockFilter = params?.stockFilter ?? 'all'
    const page = Math.max(1, params?.page ?? 1)
    const pageSize = Math.max(1, Math.min(200, params?.pageSize ?? 50))

    const filtered = this.getAllProducts().filter((p) => {
      if (origin !== 'all' && p.origin !== origin) return false
      if (brand && brand !== 'all' && (p.brand ?? '') !== brand) return false
      if (stockFilter === 'erp_rupture' && !(p.erpStock !== null && p.erpStock <= 0)) return false
      if (stockFilter === 'full_rupture' && !(p.meliFullStock !== null && p.meliFullStock <= 0)) return false
      if (stockFilter === 'missing_ean' && p.ean) return false
      if (search) {
        const hay = `${p.internalSku} ${p.ean ?? ''} ${p.ncm ?? ''} ${p.brand ?? ''} ${p.description ?? ''}`.toLowerCase()
        if (!hay.includes(search)) return false
      }
      return true
    })

    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const safePage = Math.min(page, totalPages)
    return {
      items: filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
      count: filtered.length,
      page: safePage,
      pageSize,
      totalPages,
    }
  }

  listConflicts(): CatalogConflict[] {
    return [...this.state.conflicts].slice(0, 300)
  }

  upsertErpProducts(input: {
    fileName: string
    capturedAt: string
    rows: Array<{
      internalSku: string
      ean: string | null
      ncm: string | null
      brand: string | null
      description: string | null
      retailPriceCents: number | null
      erpStock: number | null
      meliFullStock: number | null
    }>
    ignoredMarketplaceColumns: string[]
  }): CatalogBatch {
    const now = new Date().toISOString()
    const capturedAt = /^\d{4}-\d{2}-\d{2}$/.test(input.capturedAt) ? input.capturedAt : now.slice(0, 10)
    let created = 0
    let updated = 0
    let skipped = 0
    const conflicts: CatalogConflict[] = []
    const eanOwners = new Map<string, Set<string>>()

    for (const row of input.rows) {
      const sku = normalizeInternalSku(row.internalSku)
      if (!sku) {
        skipped++
        continue
      }
      const ean = normalizeEan(row.ean)
      if (ean) {
        const set = eanOwners.get(ean) ?? new Set<string>()
        set.add(sku)
        eanOwners.set(ean, set)
      } else {
        conflicts.push({
          id: `cnf-${crypto.randomBytes(4).toString('hex')}`,
          kind: 'missing_ean',
          ean: null,
          internalSkus: [sku],
          source: 'erp_import',
          detail: `Código interno ${sku} importado sem EAN válido — anúncios do ML não poderão casar automaticamente por EAN.`,
          createdAt: now,
        })
      }

      const existing = this.state.products[sku]
      if (!existing) {
        this.state.products[sku] = {
          internalSku: sku,
          ean,
          aliases: [],
          ncm: row.ncm?.trim() || null,
          brand: row.brand?.trim() || null,
          description: row.description?.trim() || null,
          retailPriceCents: row.retailPriceCents,
          erpStock: row.erpStock,
          meliFullStock: row.meliFullStock,
          origin: 'erp_import',
          capturedAt,
          updatedAt: now,
        }
        created++
      } else {
        const aliases = new Set(existing.aliases ?? [])
        if (existing.ean && ean && existing.ean !== ean) aliases.add(existing.ean)
        this.state.products[sku] = {
          internalSku: sku,
          ean: ean ?? existing.ean,
          aliases: [...aliases].filter((a) => a !== (ean ?? existing.ean)),
          ncm: row.ncm?.trim() || existing.ncm,
          brand: row.brand?.trim() || existing.brand,
          description: row.description?.trim() || existing.description,
          retailPriceCents: row.retailPriceCents !== null ? row.retailPriceCents : existing.retailPriceCents,
          erpStock: row.erpStock !== null ? row.erpStock : existing.erpStock,
          meliFullStock: row.meliFullStock !== null ? row.meliFullStock : existing.meliFullStock,
          origin: 'erp_import',
          capturedAt,
          updatedAt: now,
        }
        updated++
      }
    }

    for (const [ean, skus] of eanOwners.entries()) {
      if (skus.size > 1) {
        conflicts.push({
          id: `cnf-${crypto.randomBytes(4).toString('hex')}`,
          kind: 'duplicate_ean',
          ean,
          internalSkus: [...skus].sort(),
          source: 'erp_import',
          detail: `EAN ${ean} vinculado a múltiplos códigos internos (${[...skus].sort().join(', ')}). Revise para evitar atribuição incorreta.`,
          createdAt: now,
        })
      }
    }

    // Keep ERP conflicts fresh while preserving historical non-duplicate context only as replaced
    this.state.conflicts = conflicts.slice(0, 500)

    const batch: CatalogBatch = {
      batchId: `cat-${crypto.randomBytes(4).toString('hex')}`,
      fileName: input.fileName,
      origin: 'erp_import',
      importedAt: now,
      capturedAt,
      rowsRead: input.rows.length,
      rowsCreated: created,
      rowsUpdated: updated,
      rowsSkipped: skipped,
      conflictsCount: conflicts.length,
      ignoredMarketplaceColumns: input.ignoredMarketplaceColumns,
    }
    this.state.batches.unshift(batch)
    this.rebuildIndexes()
    this.saveToDisk()
    return batch
  }

  /**
   * Populates De-Para pairs from the imported 2025 historical base WITHOUT ever overwriting ERP records.
   */
  syncFromHistorical2025(
    facts: Array<{ sku: string; ean: string; brand: string; description: string; date: string }>,
  ): CatalogBatch {
    const now = new Date().toISOString()
    let created = 0
    let updated = 0
    let skipped = 0
    let maxDate = ''
    const bySku = new Map<string, { sku: string; ean: string | null; brand: string | null; description: string | null; date: string }>()

    for (const f of facts) {
      const sku = normalizeInternalSku(f.sku)
      if (!sku) continue
      const ean = normalizeEan(f.ean)
      if (f.date > maxDate) maxDate = f.date
      const prev = bySku.get(sku)
      if (!prev) {
        bySku.set(sku, {
          sku,
          ean,
          brand: f.brand?.trim() || null,
          description: f.description?.trim() || null,
          date: f.date,
        })
      } else {
        if (!prev.ean && ean) prev.ean = ean
        if (!prev.brand && f.brand?.trim()) prev.brand = f.brand.trim()
        if (!prev.description && f.description?.trim()) prev.description = f.description.trim()
        if (f.date > prev.date) prev.date = f.date
      }
    }

    const eanOwners = new Map<string, Set<string>>()
    for (const entry of bySku.values()) {
      if (entry.ean) {
        const set = eanOwners.get(entry.ean) ?? new Set<string>()
        set.add(entry.sku)
        eanOwners.set(entry.ean, set)
      }
      const existing = this.state.products[entry.sku]
      if (existing && existing.origin === 'erp_import') {
        // Never overwrite ERP record — only fill blank description/brand/ean if missing
        const changed = (!existing.ean && entry.ean) || (!existing.brand && entry.brand) || (!existing.description && entry.description)
        if (changed) {
          this.state.products[entry.sku] = {
            ...existing,
            ean: existing.ean ?? entry.ean,
            brand: existing.brand ?? entry.brand,
            description: existing.description ?? entry.description,
            updatedAt: now,
          }
          updated++
        } else {
          skipped++
        }
        continue
      }
      if (!existing) {
        this.state.products[entry.sku] = {
          internalSku: entry.sku,
          ean: entry.ean,
          aliases: [],
          ncm: null,
          brand: entry.brand,
          description: entry.description,
          retailPriceCents: null,
          erpStock: null,
          meliFullStock: null,
          origin: 'historical_2025',
          capturedAt: entry.date || now.slice(0, 10),
          updatedAt: now,
        }
        created++
      } else {
        this.state.products[entry.sku] = {
          ...existing,
          ean: existing.ean ?? entry.ean,
          brand: existing.brand ?? entry.brand,
          description: existing.description ?? entry.description,
          capturedAt: entry.date > existing.capturedAt ? entry.date : existing.capturedAt,
          updatedAt: now,
        }
        updated++
      }
    }

    const newConflicts: CatalogConflict[] = []
    for (const [ean, skus] of eanOwners.entries()) {
      if (skus.size > 1) {
        newConflicts.push({
          id: `cnf-${crypto.randomBytes(4).toString('hex')}`,
          kind: 'duplicate_ean',
          ean,
          internalSkus: [...skus].sort(),
          source: 'historical_2025',
          detail: `Na base histórica de 2025, o EAN ${ean} apareceu em ${[...skus].sort().join(', ')}. Confirme o código principal pelo ERP.`,
          createdAt: now,
        })
      }
    }

    // Merge conflicts keeping ERP conflicts first
    const keptErp = this.state.conflicts.filter((c) => c.source === 'erp_import')
    this.state.conflicts = [...keptErp, ...newConflicts].slice(0, 500)

    const batch: CatalogBatch = {
      batchId: `cat-hist-${crypto.randomBytes(4).toString('hex')}`,
      fileName: 'Base histórica 2025 (sincronização De-Para)',
      origin: 'historical_2025',
      importedAt: now,
      capturedAt: maxDate || now.slice(0, 10),
      rowsRead: bySku.size,
      rowsCreated: created,
      rowsUpdated: updated,
      rowsSkipped: skipped,
      conflictsCount: newConflicts.length,
      ignoredMarketplaceColumns: [],
    }
    this.state.batches.unshift(batch)
    this.rebuildIndexes()
    this.saveToDisk()
    return batch
  }

  deleteProduct(internalSku: string): boolean {
    const norm = normalizeInternalSku(internalSku)
    if (!this.state.products[norm]) return false
    delete this.state.products[norm]
    this.rebuildIndexes()
    this.saveToDisk()
    return true
  }
}

export const catalogStore = new CatalogStore()
