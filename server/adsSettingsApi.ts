import type { Express, Request, RequestHandler, Response } from 'express'
import type { AdsSettingsStore } from './adsSettings'
import { brandKey, brandResolver, listingDigits, skuKeyOf } from './brands'
import { recognized } from './costs'
import { saveGoal } from './adsTuning'
import type { StoreSnapshot } from './mlAnalytics'
import { acosValue, saveAcosTargets } from './mlAnalytics'
import type { MlStore } from './mlStore'

type Deps = {
  settings: AdsSettingsStore
  store: MlStore
  upload: RequestHandler
  readSheet: (buffer: Buffer, name: string) => Promise<unknown[][]>
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const money = (n: number) => n.toFixed(2)
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Erro de validação vira 422 com a mensagem; o resto segue para o tratador geral. */
const guarded = (run: (req: Request, res: Response) => unknown) => async (req: Request, res: Response) => {
  try {
    await run(req, res)
  } catch (err) {
    res.status(422).json({ detail: err instanceof Error ? err.message : 'Dados inválidos.' })
  }
}

const monthOf = (req: Request, data: StoreSnapshot): string => {
  const raw = textOf(req.query.month)
  if (raw && !MONTH.test(raw)) throw new Error('Mês inválido: use AAAA-MM.')
  return raw || (data.dataRange.ads.at(-1)?.to ?? data.dataRange.vendas?.to ?? new Date().toISOString()).slice(0, 7)
}

/** Anúncios com venda ou gasto no mês, a marca de cada um e de onde ela veio. */
export function buildListingBrands(data: StoreSnapshot, opts: { month: string; status: string; search: string; page: number; pageSize: number }) {
  const resolver = brandResolver(data)
  type Item = { listing_id: string; title: string | null; skus: Set<string>; campaigns: Set<string>; revenue: number; spend: number }
  const items = new Map<string, Item>()
  const item = (id: string): Item => {
    const key = listingDigits(id)
    const found = items.get(key) ?? { listing_id: /^MLB/i.test(id) ? id.toUpperCase() : `MLB${key}`, title: null, skus: new Set<string>(), campaigns: new Set<string>(), revenue: 0, spend: 0 }
    items.set(key, found)
    return found
  }
  for (const l of data.salesLines) {
    if (!l.listing_id || !l.order_date.startsWith(opts.month) || !recognized(l)) continue
    const it = item(l.listing_id)
    it.revenue += l.line_amount ?? 0
    it.title ??= l.title
    if (l.sku) it.skus.add(l.sku)
  }
  for (const r of data.adsRows) {
    if (r.period_start.slice(0, 7) !== opts.month || r.period_end.slice(0, 7) !== opts.month) continue
    const it = item(r.ad_id)
    it.spend += r.spend
    it.title ??= r.title
  }
  for (const r of data.adsRows) items.get(listingDigits(r.ad_id))?.campaigns.add(r.campaign)
  const needle = opts.search.toLowerCase()
  const rows = [...items.values()].flatMap((it) => {
    const match = resolver.listing(it.listing_id)
    if (opts.status === 'pendentes' && match.brand !== null) return []
    if (needle && !`${it.listing_id} ${it.title ?? ''} ${[...it.skus].join(' ')}`.toLowerCase().includes(needle)) return []
    return [{ ...it, ...match }]
  }).sort((a, b) => b.revenue + b.spend * 10 - (a.revenue + a.spend * 10) || a.listing_id.localeCompare(b.listing_id))
  const start = (opts.page - 1) * opts.pageSize
  return {
    month: opts.month,
    rows: rows.slice(start, start + opts.pageSize).map((r) => ({ ...r, skus: [...r.skus].sort(), campaigns: [...r.campaigns].sort(), revenue: money(r.revenue), spend: money(r.spend) })),
    total: rows.length, page: opts.page, page_size: opts.pageSize, has_more: start + opts.pageSize < rows.length,
    brands: resolver.known(),
    pending_revenue: opts.status === 'pendentes' ? money(rows.reduce((t, r) => t + r.revenue, 0)) : null,
  }
}

/** Marcas que vieram de planilha ou foram digitadas e ainda não são uma marca de verba, com sugestão de agrupamento. */
export function buildBrandGroups(data: StoreSnapshot, month: string) {
  const resolver = brandResolver(data)
  const own = resolver.campaignBrands()
  const named = new Map<string, Set<string>>()
  for (const r of data.adsRows) {
    const b = resolver.campaign(r.campaign)
    if (b) named.set(listingDigits(r.ad_id), (named.get(listingDigits(r.ad_id)) ?? new Set()).add(brandKey(b)))
  }
  type Group = { source: string; revenue: number; advertised: number; overlap: Map<string, number> }
  const groups = new Map<string, Group>()
  for (const l of data.salesLines) {
    if (!l.order_date.startsWith(month) || !recognized(l)) continue
    const source = resolver.source(l.listing_id)
    if (!source) continue
    const g = groups.get(brandKey(source)) ?? { source, revenue: 0, advertised: 0, overlap: new Map<string, number>() }
    const value = l.line_amount ?? 0
    const targets = named.get(listingDigits(l.listing_id))
    g.revenue += value
    if (targets) g.advertised += value
    if (targets?.size === 1) {
      const [t] = targets
      g.overlap.set(t, (g.overlap.get(t) ?? 0) + value)
    }
    groups.set(brandKey(source), g)
  }
  const aliases = data.brands.aliases
  const rows = [...groups].filter(([key]) => !own.has(key) || aliases.has(key)).sort(([, a], [, b]) => b.revenue - a.revenue).map(([key, g]) => {
    const [best, value] = [...g.overlap].sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
    const ofAds = g.advertised > 0 ? (value / g.advertised) * 100 : null
    const ofAll = g.revenue > 0 ? (value / g.revenue) * 100 : null
    const grouped = aliases.get(key) ?? null
    return {
      source: g.source, revenue_month: money(g.revenue), grouped_as: grouped,
      suggested: best && !grouped && (ofAds ?? 0) >= 80 && (ofAll ?? 0) >= 20 ? own.get(best)! : null,
      evidence: best && ofAds !== null && ofAll !== null
        ? `Nos anúncios em campanha, ${Math.trunc(ofAds)}% do faturamento de ${g.source} está nas campanhas ${own.get(best)} (${Math.trunc(ofAll)}% do faturamento total)`
        : null,
    }
  })
  return { month, rows, brands: [...own.values()].sort((a, b) => a.localeCompare(b, 'pt-BR')) }
}

const COLUMNS: Record<'listing' | 'sku' | 'ean', string[]> = {
  listing: ['anuncio', 'mlb', '# de anuncio', 'listing', 'listing_id', 'anuncio (mlb)', 'codigo do anuncio'],
  sku: ['sku'],
  ean: ['ean', 'gtin', 'codigo de barras', 'ean13'],
}

/** Só as colunas de marca e de código são lidas. Código com duas marcas fica de fora e é contado. */
export function readBrandSheet(rows: unknown[][]) {
  const cell = (v: unknown): string => String((v && typeof v === 'object' && 'result' in v ? (v as { result: unknown }).result : v) ?? '').trim()
  const header = rows.slice(0, 10).findIndex((r) => {
    const keys = r.map((v) => brandKey(cell(v)))
    return keys.some((k) => k === 'marca' || k === 'brand') && keys.some((k) => Object.values(COLUMNS).flat().includes(k))
  })
  if (header < 0) throw new Error('A planilha precisa da coluna Marca e de Anúncio (MLB), SKU ou EAN.')
  const keys = Array.from(rows[header], (v) => brandKey(cell(v)))
  const at = (names: string[]) => keys.findIndex((k) => names.includes(k))
  const [brandAt, listingAt, skuAt, eanAt] = [at(['marca', 'brand']), at(COLUMNS.listing), at(COLUMNS.sku), at(COLUMNS.ean)]
  const chosen = new Map<string, { key_type: 'listing' | 'sku'; key: string; brand: string }>()
  const conflicts = new Set<string>()
  for (const row of rows.slice(header + 1)) {
    const get = (i: number) => (i < 0 ? '' : cell(row[i]))
    const brand = get(brandAt)
    const listing = listingDigits(get(listingAt))
    const sku = skuKeyOf((get(skuAt) || get(eanAt)).replace(/\.0$/, ''))
    if (!brand || (!listing && !sku)) continue
    const item = listing ? { key_type: 'listing' as const, key: listing, brand } : { key_type: 'sku' as const, key: sku, brand }
    const id = `${item.key_type}|${item.key}`
    const before = chosen.get(id)
    if (conflicts.has(id)) continue
    if (before && brandKey(before.brand) !== brandKey(brand)) {
      conflicts.add(id)
      chosen.delete(id)
    } else if (!before) chosen.set(id, item)
  }
  const items = [...chosen.values()]
  if (items.length === 0) throw new Error('Nenhuma linha com marca e anúncio, SKU ou EAN preenchidos.')
  return { items, rows_read: rows.length - header - 1, conflicts: conflicts.size, brands: [...new Map(items.map((i) => [brandKey(i.brand), i.brand])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR')) }
}

export function registerAdsSettings(app: Express, { settings, store, upload, readSheet }: Deps): void {
  const base = '/api/v1/management'

  app.put(`${base}/ads-budget`, guarded((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const saved = settings.saveLimits(body.month, body.items)
    res.json({ ...store.getAdsBudget(String(body.month)), saved })
  }))

  app.get(`${base}/campaigns/names`, (_req, res) => {
    const labels = settings.view().campaigns.names
    res.json({ items: store.campaignNames().map(({ name, current, last_seen }) => ({ name, current, last_seen, label: labels.get(current) ?? null })) })
  })
  app.put(`${base}/campaigns/settings`, guarded((req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const seen = new Map(store.campaignNames().map((n) => [n.name, n.batches]))
    const campaign = textOf(body.campaign)
    // Valida tudo antes de gravar qualquer campo.
    if ('acos_max_pct' in body) acosValue(body.acos_max_pct, campaign)
    const result = settings.saveCampaign(body, (name) => seen.get(name) ?? new Set())
    if ('acos_max_pct' in body) {
      saveAcosTargets([{ scope: 'campanha', scope_key: campaign, acos_max_pct: body.acos_max_pct }])
      result.changed.push('ACOS máximo')
    }
    // O tipo define o objetivo do Plano de ajustes: rentabilidade protege margem, os outros dois buscam receita.
    if (body.campaign_type) saveGoal({ campaign, goal: body.campaign_type === 'rentabilidade' ? 'margem' : 'receita' })
    if (result.changed.includes('nomes_anteriores')) store.renameCampaigns()
    res.json(result)
  }))

  app.get(`${base}/brands`, guarded((req, res) => {
    const data = store.getStateSnapshot()
    const status = textOf(req.query.status) || 'pendentes'
    if (status !== 'pendentes' && status !== 'todos') throw new Error('Status deve ser pendentes ou todos.')
    res.json(buildListingBrands(data, {
      month: monthOf(req, data), status, search: textOf(req.query.search),
      page: Math.max(1, Number(req.query.page) || 1), pageSize: Math.min(200, Math.max(1, Number(req.query.page_size) || 50)),
    }))
  }))
  app.put(`${base}/brands`, guarded((req, res) => { res.json({ saved: settings.saveBrands((req.body as Record<string, unknown> | undefined)?.items) }) }))
  app.post(`${base}/brands/upload`, upload, guarded(async (req, res) => {
    if (!req.file) throw new Error('Envie a planilha de marcas.')
    const { items, ...read } = readBrandSheet(await readSheet(req.file.buffer, req.file.originalname))
    res.json({ saved: settings.saveBrands(items, 'planilha'), listings: items.filter((i) => i.key_type === 'listing').length, skus: items.filter((i) => i.key_type === 'sku').length, ...read })
  }))

  app.get(`${base}/brand-aliases`, guarded((req, res) => {
    const data = store.getStateSnapshot()
    res.json(buildBrandGroups(data, monthOf(req, data)))
  }))
  app.put(`${base}/brand-aliases`, guarded((req, res) => { res.json({ saved: settings.saveAliases((req.body as Record<string, unknown> | undefined)?.items) }) }))
}
