import { preserveUnreadable, reportSaveFailure } from './localFile'
import { stateChanged } from './stateEvents'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { HistoricalBatch, HistoricalDailyFact, ParsedHistoricalCommit } from './yoyHistorical'

export type YoYChecklistCategory = 'recuperacao' | 'escala' | 'share_full' | 'estoque' | 'cadastro_cmv'

export type YoYChecklistItem = {
  id: string
  weekKey: string // e.g., 2026-W51
  title: string
  description: string
  category: YoYChecklistCategory
  targetType: 'sku' | 'marca' | 'canal' | 'conta'
  targetId: string | null
  targetLabel: string
  goalMetric: string | null
  done: boolean
  doneAt: string | null
  linkedGrowthActionId: string | null
  createdAt: string
  updatedAt: string
}

type PersistedYoYState = {
  version: number
  batches: Record<string, HistoricalBatch>
  batchData: Record<
    string,
    {
      facts: HistoricalDailyFact[]
      dailyOrdersByChannel: Record<string, Record<string, number>>
      monthlyOrdersByChannel: Record<string, Record<string, number>>
      channelOrdersTotal: Record<string, number>
    }
  >
  checklist: YoYChecklistItem[]
  promotedActionKeys: Record<string, string> // idempotencyKey -> growth action_id
  /** A base do ERP não traz situação do pedido; quem conhece a exportação declara. Padrão: inclui. */
  baseIncludesCancelled: boolean
}

function defaultState(): PersistedYoYState {
  return {
    version: 1,
    batches: {},
    batchData: {},
    checklist: [],
    promotedActionKeys: {},
    baseIncludesCancelled: true,
  }
}

export function currentIsoWeekKey(date = new Date()): string {
  const tmp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const dayNum = tmp.getUTCDay() || 7
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}

export class YoYStore {
  private state: PersistedYoYState = defaultState()
  private readonly persistPath: string | null

  constructor(options?: { persistPath?: string | null }) {
    const envPath = process.env.YOY_STATE_FILE?.trim()
    this.persistPath =
      options?.persistPath === undefined
        ? envPath || path.join(process.cwd(), 'data', 'yoy-store.json')
        : options.persistPath
    this.loadFromDisk()
  }

  private loadFromDisk() {
    if (!this.persistPath) return
    try {
      if (!fs.existsSync(this.persistPath)) return
      const raw = fs.readFileSync(this.persistPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedYoYState>
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: 1,
          batches: parsed.batches && typeof parsed.batches === 'object' ? parsed.batches : {},
          batchData: parsed.batchData && typeof parsed.batchData === 'object' ? parsed.batchData : {},
          checklist: Array.isArray(parsed.checklist) ? parsed.checklist : [],
          promotedActionKeys:
            parsed.promotedActionKeys && typeof parsed.promotedActionKeys === 'object' ? parsed.promotedActionKeys : {},
          baseIncludesCancelled: parsed.baseIncludesCancelled !== false,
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
      const dir = path.dirname(this.persistPath)
      fs.mkdirSync(dir, { recursive: true })
      const tmp = `${this.persistPath}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.state), 'utf8')
      fs.renameSync(tmp, this.persistPath)
    } catch (err) {
      reportSaveFailure(this.persistPath, err)
    }
    stateChanged()
  }

  commitBatch(commitData: ParsedHistoricalCommit, replaceYear = true): HistoricalBatch {
    const year = commitData.batch.year
    if (replaceYear) {
      for (const [id, b] of Object.entries(this.state.batches)) {
        if (b.year === year) {
          delete this.state.batches[id]
          delete this.state.batchData[id]
        }
      }
    }
    this.state.batches[commitData.batch.batchId] = commitData.batch
    this.state.batchData[commitData.batch.batchId] = {
      facts: commitData.facts,
      dailyOrdersByChannel: commitData.dailyOrdersByChannel,
      monthlyOrdersByChannel: commitData.monthlyOrdersByChannel,
      channelOrdersTotal: commitData.channelOrdersTotal,
    }
    this.saveToDisk()
    return commitData.batch
  }

  getBaseIncludesCancelled(): boolean {
    return this.state.baseIncludesCancelled
  }

  setBaseIncludesCancelled(value: boolean) {
    this.state.baseIncludesCancelled = value
    this.saveToDisk()
  }

  listBatches(): HistoricalBatch[] {
    return Object.values(this.state.batches).sort((a, b) => b.year - a.year || b.importedAt.localeCompare(a.importedAt))
  }

  deleteBatch(batchId: string): boolean {
    if (!this.state.batches[batchId]) return false
    delete this.state.batches[batchId]
    delete this.state.batchData[batchId]
    this.saveToDisk()
    return true
  }

  getLatestYear(): number | null {
    const batches = this.listBatches()
    return batches.length > 0 ? batches[0].year : null
  }

  getCombinedForYear(year: number): {
    batches: HistoricalBatch[]
    facts: HistoricalDailyFact[]
    dailyOrdersByChannel: Record<string, Record<string, number>>
    monthlyOrdersByChannel: Record<string, Record<string, number>>
  } {
    const batches = this.listBatches().filter((b) => b.year === year)
    const facts: HistoricalDailyFact[] = []
    const dailyOrdersByChannel: Record<string, Record<string, number>> = {}
    const monthlyOrdersByChannel: Record<string, Record<string, number>> = {}

    for (const batch of batches) {
      const data = this.state.batchData[batch.batchId]
      if (!data) continue
      facts.push(...data.facts)
      for (const [d, chMap] of Object.entries(data.dailyOrdersByChannel)) {
        const dest = dailyOrdersByChannel[d] ?? { all: 0, ml_classic: 0, ml_full: 0, ml_02: 0 }
        for (const [ch, cnt] of Object.entries(chMap)) dest[ch] = (dest[ch] ?? 0) + cnt
        dailyOrdersByChannel[d] = dest
      }
      for (const [m, chMap] of Object.entries(data.monthlyOrdersByChannel)) {
        const dest = monthlyOrdersByChannel[m] ?? { all: 0, ml_classic: 0, ml_full: 0, ml_02: 0 }
        for (const [ch, cnt] of Object.entries(chMap)) dest[ch] = (dest[ch] ?? 0) + cnt
        monthlyOrdersByChannel[m] = dest
      }
    }

    return { batches, facts, dailyOrdersByChannel, monthlyOrdersByChannel }
  }

  listChecklist(weekKey?: string | null): YoYChecklistItem[] {
    const list = weekKey ? this.state.checklist.filter((i) => i.weekKey === weekKey) : this.state.checklist
    return [...list].sort((a, b) => Number(a.done) - Number(b.done) || b.updatedAt.localeCompare(a.updatedAt))
  }

  createChecklistItem(input: {
    weekKey?: string | null
    title: string
    description?: string | null
    category?: YoYChecklistCategory
    targetType?: 'sku' | 'marca' | 'canal' | 'conta'
    targetId?: string | null
    targetLabel?: string | null
    goalMetric?: string | null
    linkedGrowthActionId?: string | null
  }): YoYChecklistItem {
    const title = input.title.trim()
    if (!title) throw new Error('Informe o título da tarefa semanal.')
    const now = new Date().toISOString()
    const item: YoYChecklistItem = {
      id: `chk-${crypto.randomBytes(4).toString('hex')}`,
      weekKey: input.weekKey?.trim() || currentIsoWeekKey(),
      title,
      description: input.description?.trim() ?? '',
      category: input.category ?? 'recuperacao',
      targetType: input.targetType ?? 'conta',
      targetId: input.targetId?.trim() || null,
      targetLabel: input.targetLabel?.trim() || input.targetId?.trim() || 'Mercado Livre',
      goalMetric: input.goalMetric?.trim() || null,
      done: false,
      doneAt: null,
      linkedGrowthActionId: input.linkedGrowthActionId ?? null,
      createdAt: now,
      updatedAt: now,
    }
    this.state.checklist.unshift(item)
    this.saveToDisk()
    return item
  }

  updateChecklistItem(
    id: string,
    patch: Partial<Pick<YoYChecklistItem, 'title' | 'description' | 'done' | 'goalMetric' | 'linkedGrowthActionId'>>,
  ): YoYChecklistItem | null {
    const found = this.state.checklist.find((i) => i.id === id)
    if (!found) return null
    const now = new Date().toISOString()
    if (typeof patch.title === 'string' && patch.title.trim()) found.title = patch.title.trim()
    if (typeof patch.description === 'string') found.description = patch.description.trim()
    if (patch.goalMetric !== undefined) found.goalMetric = patch.goalMetric
    if (patch.linkedGrowthActionId !== undefined) found.linkedGrowthActionId = patch.linkedGrowthActionId
    if (typeof patch.done === 'boolean') {
      found.done = patch.done
      found.doneAt = patch.done ? now : null
    }
    found.updatedAt = now
    this.saveToDisk()
    return found
  }

  deleteChecklistItem(id: string): boolean {
    const before = this.state.checklist.length
    this.state.checklist = this.state.checklist.filter((i) => i.id !== id)
    if (this.state.checklist.length === before) return false
    this.saveToDisk()
    return true
  }

  getPromotedActionId(key: string): string | null {
    return this.state.promotedActionKeys[key] ?? null
  }

  recordPromotedAction(key: string, actionId: string) {
    this.state.promotedActionKeys[key] = actionId
    this.saveToDisk()
  }

  getPromotedKeysMap(): Record<string, string> {
    return { ...this.state.promotedActionKeys }
  }
}

export const yoyStore = new YoYStore()
