import type { AdsRow } from './mlParsers'

/**
 * Marca de anúncio e de campanha, num lugar só. A primeira que existir vale:
 * 1. a informada para o anúncio; 2. a do SKU, se todos os SKUs vendidos no anúncio apontam para a mesma;
 * 3. a informada para a campanha; 4. a escrita no nome da campanha ("Rofer [A]" → Rofer).
 * Duas marcas no mesmo nível são conflito: não decide. Depois disso, o agrupamento troca a marca de origem pela de verba.
 */
export const NO_BRAND = 'Sem marca'

export type BrandSettings = {
  listing: ReadonlyMap<string, string>
  sku: ReadonlyMap<string, string>
  campaign: ReadonlyMap<string, string>
  /** `brandKey` da marca de origem → marca de verba. */
  aliases: ReadonlyMap<string, string>
}
export const NO_BRAND_SETTINGS: BrandSettings = { listing: new Map(), sku: new Map(), campaign: new Map(), aliases: new Map() }

export function brandKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function brandFromCampaign(name: string | null | undefined): string | null {
  if (!name) return null
  const match = /^\s*(.+?)\s*\[/.exec(name)
  return match?.[1]?.trim() || null
}

export const listingDigits = (id: string | null | undefined): string => (id ?? '').replace(/\D/g, '')
export const skuKeyOf = (sku: string | null | undefined): string => (sku ?? '').trim().toUpperCase()

export type BrandOrigin = 'anuncio' | 'sku' | 'campanha' | 'nome_da_campanha' | 'conflito' | 'sem_marca'
export type BrandMatch = { brand: string | null; origin: BrandOrigin; candidates: string[] }
export type BrandData = {
  adsRows: readonly Pick<AdsRow, 'ad_id' | 'campaign'>[]
  adsIdleRows: readonly { ad_id: string; campaign: string | null }[]
  adsSalesRows: readonly { sponsored_id: string | null; sold_id: string | null; campaign_name: string | null }[]
  salesLines?: readonly { listing_id: string | null; sku: string | null }[]
  brands?: BrandSettings
}

export type BrandResolver = {
  listing: (id: string | null | undefined) => BrandMatch
  campaign: (name: string | null | undefined) => string | null
  /** Marcas de verba conhecidas, na grafia exibida. */
  known: () => string[]
  /** Marca de origem de um anúncio informado por planilha, antes do agrupamento. */
  source: (id: string | null | undefined) => string | null
  /** Marcas que têm campanha própria. */
  campaignBrands: () => Map<string, string>
}

export function brandResolver(data: BrandData): BrandResolver {
  const settings = data.brands ?? NO_BRAND_SETTINGS
  // A grafia do nome da campanha vence: "rofer" digitado vira "Rofer".
  const canonical = new Map<string, string>()
  const withCampaign = new Map<string, string>()
  const name = (brand: string): string => {
    const shown = (settings.aliases.get(brandKey(brand)) ?? brand).trim()
    const key = brandKey(shown)
    if (!canonical.has(key)) canonical.set(key, shown)
    return canonical.get(key)!
  }
  const own = new Map<string, Set<string>>()
  const sold = new Map<string, Set<string>>()
  const link = (map: typeof own, id: string | null | undefined, campaign: string | null | undefined) => {
    const key = listingDigits(id)
    if (!key || !campaign) return
    const set = map.get(key)
    if (set) set.add(campaign)
    else map.set(key, new Set([campaign]))
  }
  for (const r of data.adsRows) link(own, r.ad_id, r.campaign)
  for (const r of data.adsIdleRows) link(own, r.ad_id, r.campaign)
  for (const r of data.adsSalesRows) {
    link(own, r.sponsored_id, r.campaign_name)
    link(sold, r.sold_id, r.campaign_name)
  }
  for (const set of [...own.values(), ...sold.values()]) {
    for (const campaign of set) {
      const named = brandFromCampaign(campaign)
      if (named && !canonical.has(brandKey(named))) canonical.set(brandKey(named), named)
    }
  }
  const skus = new Map<string, Set<string>>()
  if (settings.sku.size > 0) {
    for (const l of data.salesLines ?? []) {
      const key = listingDigits(l.listing_id)
      const sku = skuKeyOf(l.sku)
      if (!key || !settings.sku.has(sku)) continue
      const set = skus.get(key)
      if (set) set.add(settings.sku.get(sku)!)
      else skus.set(key, new Set([settings.sku.get(sku)!]))
    }
  }
  const campaign = (value: string | null | undefined): string | null => {
    if (!value) return null
    const brand = settings.campaign.get(value) ?? brandFromCampaign(value)
    return brand ? name(brand) : null
  }
  for (const c of new Set([...own.values(), ...sold.values()].flatMap((s) => [...s]))) {
    const b = campaign(c)
    if (b) withCampaign.set(brandKey(b), b)
  }
  const one = (found: Iterable<string>, origin: BrandOrigin): BrandMatch | null => {
    const names = [...new Set([...found].map(name))]
    if (names.length === 1) return { brand: names[0], origin, candidates: [] }
    return names.length > 1 ? { brand: null, origin: 'conflito', candidates: names.sort() } : null
  }
  const byName = (campaigns: ReadonlySet<string> | undefined): BrandMatch | null => {
    if (!campaigns) return null
    const manual = [...campaigns].flatMap((c) => settings.campaign.get(c) ?? [])
    return one(manual, 'campanha') ?? one([...campaigns].flatMap((c) => brandFromCampaign(c) ?? []), 'nome_da_campanha')
  }
  const resolved = new Map<string, BrandMatch>()
  const listing = (id: string | null | undefined): BrandMatch => {
    const key = listingDigits(id)
    const cached = resolved.get(key)
    if (cached) return cached
    const typed = settings.listing.get(key)
    const match: BrandMatch = !key
      ? { brand: null, origin: 'sem_marca', candidates: [] }
      : typed
        ? { brand: name(typed), origin: 'anuncio', candidates: [] }
        // A campanha em que o próprio anúncio está pesa antes da que só gerou venda indireta dele.
        : one(skus.get(key) ?? [], 'sku') ?? byName(own.get(key)) ?? byName(sold.get(key)) ?? { brand: null, origin: 'sem_marca', candidates: [] }
    resolved.set(key, match)
    return match
  }
  return {
    listing,
    campaign,
    known: () => {
      for (const b of [...settings.listing.values(), ...settings.sku.values(), ...settings.campaign.values()]) name(b)
      return [...new Set([...canonical.values()].map(name))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
    },
    source: (id) => {
      const key = listingDigits(id)
      const typed = settings.listing.get(key)
      if (typed) return typed
      const set = skus.get(key)
      return set?.size === 1 ? [...set][0] : null
    },
    campaignBrands: () => withCampaign,
  }
}

/** Só a marca de cada anúncio, para os cálculos de verba. */
export function listingBrands(data: BrandData): (listingId: string | null | undefined) => string | null {
  const resolver = brandResolver(data)
  return (id) => resolver.listing(id).brand
}
