import path from 'node:path'
import { NO_BRAND, NO_BRAND_SETTINGS, brandKey, listingDigits, skuKeyOf, type BrandSettings } from './brands'
import { readJsonState, writeJsonState } from './localFile'

/**
 * O que a pessoa informa sobre campanhas, marcas e limites (docs/contracts/ads_settings.md).
 * Só acrescenta: corrigir ou apagar cria uma versão nova e a anterior fica no arquivo. Nada é enviado ao Mercado Livre.
 */
export const CAMPAIGN_TYPES = { rentabilidade: 'Rentabilidade', crescimento: 'Crescimento', visibilidade: 'Visibilidade' } as const
export type CampaignType = keyof typeof CAMPAIGN_TYPES
export const ACCOUNT_LIMIT = '__conta__'

type Stamp = { created_at: string; author: string }
type LimitEntry = Stamp & { month: string; campaign: string; amount: string | null }
type BrandEntry = Stamp & { key_type: 'listing' | 'sku' | 'campaign'; key: string; brand: string | null; source: 'digitado' | 'planilha' }
type AliasEntry = Stamp & { source_name: string; target_brand: string | null }
type CampaignEntry = Stamp & { campaign: string; field: 'nome' | 'tipo' | 'nome_atual'; value: string | null }

export type CampaignInfo = { names: ReadonlyMap<string, string>; types: ReadonlyMap<string, CampaignType>; current: ReadonlyMap<string, string> }
export type AdsSettingsView = { brands: BrandSettings; campaigns: CampaignInfo; limits: (month: string) => ReadonlyMap<string, LimitEntry> }
export const NO_ADS_SETTINGS: AdsSettingsView = {
  brands: NO_BRAND_SETTINGS, campaigns: { names: new Map(), types: new Map(), current: new Map() }, limits: () => new Map(),
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const text = (value: unknown, label: string, max: number): string | null => {
  const s = typeof value === 'string' ? value.trim() : ''
  if (s.length > max) throw new Error(`${label}: no máximo ${max} caracteres.`)
  return s || null
}
/** Valor em reais com até 2 casas; vazio é "sem valor", nunca zero. */
export function moneyText(raw: unknown, label: string, max = 1_000_000_000): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  const s = String(raw).replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(s) || Number(s) > max) throw new Error(`${label}: use um valor positivo com até 2 casas.`)
  return Number(s).toFixed(2)
}

export class AdsSettingsStore {
  private limitLog: LimitEntry[] = []
  private brandLog: BrandEntry[] = []
  private aliasLog: AliasEntry[] = []
  private campaignLog: CampaignEntry[] = []
  private cached: AdsSettingsView | null = null
  private readonly file: string | null

  constructor(file: string | null) {
    this.file = file
    const raw = file ? readJsonState(file) : null
    const rows = <T>(value: unknown) => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : []) as T[]
    this.limitLog = rows<LimitEntry>(raw?.limits)
    this.brandLog = rows<BrandEntry>(raw?.brands)
    this.aliasLog = rows<AliasEntry>(raw?.aliases)
    this.campaignLog = rows<CampaignEntry>(raw?.campaigns)
  }

  private save(): void {
    this.cached = null
    if (this.file) writeJsonState(this.file, { version: 1, saved_at: new Date().toISOString(), limits: this.limitLog, brands: this.brandLog, aliases: this.aliasLog, campaigns: this.campaignLog })
  }

  private stamp(): Stamp {
    return { created_at: new Date().toISOString(), author: 'Operador' }
  }

  view(): AdsSettingsView {
    if (this.cached) return this.cached
    // A última versão de cada chave vale; versão vazia desfaz.
    const latest = <T>(log: readonly T[], keyOf: (e: T) => string, valueOf: (e: T) => string | null) => {
      const map = new Map<string, string>()
      for (const e of log) {
        const v = valueOf(e)
        if (v === null) map.delete(keyOf(e))
        else map.set(keyOf(e), v)
      }
      return map
    }
    const brandOf = (type: BrandEntry['key_type']) => latest(this.brandLog.filter((e) => e.key_type === type), (e) => e.key, (e) => e.brand)
    const field = (name: CampaignEntry['field']) => latest(this.campaignLog.filter((e) => e.field === name), (e) => e.campaign, (e) => e.value)
    const limitsByMonth = new Map<string, Map<string, LimitEntry>>()
    this.cached = {
      brands: { listing: brandOf('listing'), sku: brandOf('sku'), campaign: brandOf('campaign'), aliases: latest(this.aliasLog, (e) => brandKey(e.source_name), (e) => e.target_brand) },
      campaigns: { names: field('nome'), types: field('tipo') as Map<string, CampaignType>, current: field('nome_atual') },
      limits: (month) => {
        let map = limitsByMonth.get(month)
        if (!map) {
          map = new Map(this.limitLog.filter((e) => e.month === month).map((e) => [e.campaign, e]))
          limitsByMonth.set(month, map)
        }
        return map
      },
    }
    return this.cached
  }

  saveLimits(month: unknown, items: unknown): number {
    if (typeof month !== 'string' || !MONTH.test(month)) throw new Error('Mês inválido: use AAAA-MM.')
    if (!Array.isArray(items) || items.length === 0) throw new Error('Nenhum limite enviado para salvar.')
    const entries = items.map((raw: Record<string, unknown>) => {
      const campaign = text(raw?.campaign, 'Campanha', 200)
      if (!campaign) throw new Error('Informe a campanha.')
      return { month, campaign, amount: moneyText(raw.amount, `Limite de ${campaign === ACCOUNT_LIMIT ? 'toda a conta' : campaign}`), ...this.stamp() }
    })
    this.limitLog.push(...entries)
    this.save()
    return entries.length
  }

  saveBrands(items: unknown, source: BrandEntry['source'] = 'digitado'): number {
    if (!Array.isArray(items) || items.length === 0) throw new Error('Nenhuma marca enviada para salvar.')
    const entries = items.map((raw: Record<string, unknown>): BrandEntry => {
      const type = raw?.key_type
      if (type !== 'listing' && type !== 'sku' && type !== 'campaign') throw new Error('Informe se a marca é do anúncio, do SKU ou da campanha.')
      const typed = text(raw.key, 'Código', 200) ?? ''
      const key = type === 'listing' ? listingDigits(typed) : type === 'sku' ? skuKeyOf(typed) : typed
      if (!key) throw new Error('Informe o anúncio, o SKU ou a campanha.')
      const brand = text(raw.brand, 'Marca', 120)
      if (brand && brandKey(brand) === brandKey(NO_BRAND)) throw new Error('"Sem marca" não é uma marca. Deixe vazio para desfazer.')
      return { key_type: type, key, brand, source, ...this.stamp() }
    })
    this.brandLog.push(...entries)
    this.save()
    return entries.length
  }

  saveAliases(items: unknown): number {
    if (!Array.isArray(items) || items.length === 0) throw new Error('Nenhum agrupamento enviado para salvar.')
    const entries = items.map((raw: Record<string, unknown>): AliasEntry => {
      const source = text(raw?.source, 'Marca de origem', 120)
      if (!source) throw new Error('Informe a marca de origem.')
      const target = text(raw.target_brand, 'Marca de verba', 120)
      if (target && brandKey(target) === brandKey(NO_BRAND)) throw new Error('"Sem marca" não é destino de agrupamento.')
      return { source_name: source, target_brand: target && brandKey(target) !== brandKey(source) ? target : null, ...this.stamp() }
    })
    // Um nível só: agrupar numa marca que já está agrupada em outra esconderia para onde a verba foi.
    const next = new Map(this.view().brands.aliases)
    for (const e of entries) {
      if (e.target_brand === null) next.delete(brandKey(e.source_name))
      else next.set(brandKey(e.source_name), e.target_brand)
    }
    for (const target of next.values()) {
      if (next.has(brandKey(target))) throw new Error(`${target} já conta como ${next.get(brandKey(target))}. Agrupe direto na marca final.`)
    }
    this.aliasLog.push(...entries)
    this.save()
    return entries.length
  }

  /**
   * Grava só os campos enviados; vazio volta ao sugerido. `batchesOf` diz em que relatórios cada nome aparece:
   * dois nomes no mesmo relatório são campanhas diferentes, não uma renomeada.
   */
  saveCampaign(body: Record<string, unknown>, batchesOf: (name: string) => ReadonlySet<string>): { campaign: string; changed: string[] } {
    const campaign = text(body.campaign, 'Campanha', 200)
    if (!campaign) throw new Error('Informe a campanha.')
    const { current } = this.view().campaigns
    if (current.has(campaign)) throw new Error(`"${campaign}" é um nome antigo de "${current.get(campaign)}". Configure pelo nome atual.`)
    const changed: string[] = []
    const add: CampaignEntry[] = []
    if ('display_name' in body) {
      add.push({ campaign, field: 'nome', value: text(body.display_name, 'Nome no app', 120), ...this.stamp() })
      changed.push('nome')
    }
    if ('campaign_type' in body) {
      const type = text(body.campaign_type, 'Tipo', 40)
      if (type !== null && !(type in CAMPAIGN_TYPES)) throw new Error('Tipo de campanha: rentabilidade, crescimento ou visibilidade.')
      add.push({ campaign, field: 'tipo', value: type, ...this.stamp() })
      changed.push('tipo')
    }
    if ('previous_names' in body) {
      const wanted = new Set((Array.isArray(body.previous_names) ? body.previous_names : []).flatMap((n) => text(n, 'Nome antigo', 200) ?? []))
      wanted.delete(campaign)
      const before = [...current].filter(([, to]) => to === campaign).map(([old]) => old)
      const family = new Set([campaign, ...before.filter((n) => wanted.has(n))].flatMap((n) => [...batchesOf(n)]))
      for (const old of wanted) {
        const other = current.get(old)
        if (other && other !== campaign) throw new Error(`"${old}" já é nome antigo de "${other}".`)
        if ([...current.values()].includes(old)) throw new Error(`"${old}" já reúne outros nomes. Desfaça antes de juntar.`)
        if (!before.includes(old) && [...batchesOf(old)].some((b) => family.has(b))) {
          throw new Error(`${old} e ${campaign} aparecem juntas no mesmo relatório: são campanhas diferentes que rodaram ao mesmo tempo, não um nome antigo.`)
        }
      }
      for (const old of wanted) if (!before.includes(old)) add.push({ campaign: old, field: 'nome_atual', value: campaign, ...this.stamp() })
      for (const old of before) if (!wanted.has(old)) add.push({ campaign: old, field: 'nome_atual', value: null, ...this.stamp() })
      changed.push('nomes_anteriores')
    }
    // A marca é validada antes de gravar: ou tudo entra, ou nada.
    if ('brand' in body) {
      const brand = text(body.brand, 'Marca', 120)
      if (brand && brandKey(brand) === brandKey(NO_BRAND)) throw new Error('"Sem marca" não é uma marca. Deixe vazio para desfazer.')
      this.brandLog.push({ key_type: 'campaign', key: campaign, brand, source: 'digitado', ...this.stamp() })
      changed.push('marca')
    }
    this.campaignLog.push(...add)
    if (changed.length > 0) this.save()
    return { campaign, changed }
  }
}

/** O objetivo do Plano de ajustes e o tipo da campanha dizem a mesma coisa; trocar um acerta o outro quando já há tipo informado. */
export function alignType(settings: AdsSettingsStore, campaign: string, goal: unknown): void {
  const type = settings.view().campaigns.types.get(campaign)
  const next: CampaignType | null = goal === 'margem' ? 'rentabilidade' : type === 'rentabilidade' ? 'crescimento' : null
  if (type && next && next !== type) settings.saveCampaign({ campaign, campaign_type: next }, () => new Set())
}

export const adsSettings = new AdsSettingsStore(process.env.ADS_SETTINGS_FILE ?? path.resolve(process.cwd(), 'data/ads-settings.json'))
