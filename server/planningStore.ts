import { preserveUnreadable, reportSaveFailure } from './localFile'
import { stateChanged } from './stateEvents'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { CostBook, HISTORY_START, PROFILE, RATE_FIELDS, readCostValue, type RateField, readExtraCost, type ExtraCostRule } from './costs'
import { compareMetricSnapshot, type MetricSnapshot, type SnapshotComparison } from './stats'

export type MonthlyAdjustment = {
  month: string // YYYY-MM
  gross_ml: number | null
  cancelled_orders: number | null
  cancelled_amount: number | null
  returned_orders: number | null
  returned_amount: number | null
  note: string | null
  updated_at: string
  updated_by: string
}

export type GeneralCostSegment = {
  amount: string | null
  valid_from: string // YYYY-MM
  valid_to: string | null // YYYY-MM | null
  active: number // 1 | 0
  author: string
  created_at: string
}

export type GeneralCostRecord = {
  cost_id: string
  name: string
  kind: 'fixo' | 'variavel' | 'pontual'
  category: string
  segments: GeneralCostSegment[]
}

export type GeneralCostRowOut = {
  cost_id: string
  name: string
  kind: 'fixo' | 'variavel' | 'pontual'
  kind_label: string
  category: string
  amount_in_month: string | null
  active_in_month: boolean
  valid_from: string
  valid_to: string | null
  segments: GeneralCostSegment[]
}

export type GeneralCostsOverview = {
  month: string
  total: string | null
  by_category: Array<{ category: string; amount: string }>
  rows: GeneralCostRowOut[]
  rule: string
}

export type ManualEntry = {
  entry_id: string
  entity_type: string
  entity_id: string
  field_code: string
  value: string
  unit: string | null
  currency_code: string
  valid_from: string // YYYY-MM-DD
  period_end: string | null // YYYY-MM-DD | null
  justification: string
  entry_kind: 'supplement' | 'correction'
  status: 'pending_review' | 'approved' | 'superseded'
  author: string
  approved_by: string | null
  approved_at: string | null
  created_at: string
  /** Só em `extra_cost`: nome, forma de cobrança e onde se aplica. */
  extra?: ExtraCostRule
}

export type PlanningTarget = {
  target_id: string
  metric_id: string
  grain: string
  period_start: string
  period_end: string
  target_value: string
  status: string
  created_at: string
  history?: Array<{ target_value: string; period_start: string; period_end: string; changed_at: string }>
}

export type PlanningGuardrail = {
  guardrail_id: string
  metric_id: string
  grain: string
  min_value: string
  effective_from: string
  status: string
  created_at: string
  history?: Array<{ min_value: string; effective_from: string; changed_at: string }>
}

export type QuarantineRecord = {
  quarantine_id: string
  batch_id: string
  source_row: number
  reason_code: string
  payload: Record<string, unknown>
  status: 'pending' | 'resolved'
  resolution_note: string | null
  resolved_at: string | null
  created_at: string
}

export type SkuUploadResult = {
  mode: 'preview' | 'commit'
  file: string
  columns: string[]
  valid_from: string
  rows_read: number
  invalid: number
  conflicts: number
  new: number
  same: number
  corrections: number
  matched_sold: number
  not_sold: number
  corrections_sample: Array<{ sku: string; previous: string; cost: string }>
  written?: number
}

export type BrandBudgetRule = {
  brand: string
  /** Ausente nas regras antigas: valor fixo. */
  cap_mode?: 'fixed' | 'goal_pct'
  cap_pct?: string | null
  cap_amount: string | null
  floor_pct: string | null
  floor_base: string | null
  target_revenue: string | null
  floor_amount: string | null
  valid_from: string
  valid_to: string | null
  author: string
  created_at: string
  version: number
  deleted?: boolean
}

export type BrandPlanRecord = {
  plan_id: string
  month: string
  brand: string
  mode: string
  status: string
  note: string | null
  author: string
  created_at: string
  version: number
  budget_amount: string | null
  target_acos_pct: string | null
  max_acos_pct: string | null
  goal_revenue: string | null
  totals: Record<string, unknown>
  days: Record<string, unknown>
  payload: Record<string, unknown>
  deleted?: boolean
}

export type BrandActionRecord = {
  action_id: string
  month: string
  brand: string
  campaign: string | null
  kind: string
  amount: string | null
  note: string | null
  effective_date: string | null
  status: 'planejada' | 'aplicada'
  author: string
  created_at: string
  version: number
  deleted?: boolean
}

export type GrowthLever = 'ads' | 'preco' | 'promocao' | 'estoque' | 'cadastro' | 'cmv' | 'orcamento'
export type GrowthStatus = 'ideia' | 'em_execucao' | 'em_medicao' | 'concluida' | 'descartada'
export type GrowthPriority = 'alta' | 'media' | 'baixa'
export type GrowthMetricUnit = 'currency' | 'percent' | 'multiple' | 'count' | 'days'

export type GrowthSecondaryMetric = {
  id: string
  metric_key: string
  metric_label: string
  metric_unit: GrowthMetricUnit
  direction: 'higher' | 'lower'
  before_snapshot: MetricSnapshot | null
  after_snapshot: MetricSnapshot | null
  comparison: SnapshotComparison
}

export type GrowthActionEventKind =
  | 'created'
  | 'edited'
  | 'status_changed'
  | 'measured'
  | 'budget_updated'
  | 'learning_added'

export type GrowthActionEvent = {
  event_id: string
  at: string
  kind: GrowthActionEventKind
  summary: string
  details: string | null
}

export type GrowthAction = {
  action_id: string
  title: string
  hypothesis: string
  lever: GrowthLever
  target_type: 'sku' | 'campanha' | 'conta'
  target_id: string | null
  target_label: string
  metric_key: string
  metric_label: string
  metric_unit: GrowthMetricUnit
  direction: 'higher' | 'lower'
  target_value: number | null
  status: GrowthStatus
  priority: GrowthPriority
  owner: string
  due_date: string | null
  budget_reserved: number | null
  budget_spent: number | null
  before_snapshot: MetricSnapshot | null
  after_snapshot: MetricSnapshot | null
  comparison: SnapshotComparison
  secondary_metrics: GrowthSecondaryMetric[]
  notes: string | null
  learnings: string | null
  history: GrowthActionEvent[]
  created_at: string
  updated_at: string
}

const VALID_LEVERS = new Set<GrowthLever>(['ads', 'preco', 'promocao', 'estoque', 'cadastro', 'cmv', 'orcamento'])
const VALID_STATUSES = new Set<GrowthStatus>(['ideia', 'em_execucao', 'em_medicao', 'concluida', 'descartada'])
const VALID_PRIORITIES = new Set<GrowthPriority>(['alta', 'media', 'baixa'])
const VALID_UNITS = new Set<GrowthMetricUnit>(['currency', 'percent', 'multiple', 'count', 'days'])
const MAX_SECONDARY_METRICS = 3

const KIND_LABELS: Record<'fixo' | 'variavel' | 'pontual', string> = {
  fixo: 'Fixo mensal',
  variavel: 'Variável mensal',
  pontual: 'Pontual',
}

/** Só campos que mudam algum cálculo: aluguel e outros gastos do mês entram em Custos gerais. */
const MANUAL_FIELDS_CATALOG = [
  {
    field_code: 'sku_unit_cost',
    label_pt: 'Custo unitário do SKU (CMV)',
    unit: 'currency_per_unit',
    entity_types: ['sku', 'ad'],
    required: ['entity_id', 'value', 'valid_from'],
  },
  {
    field_code: 'packaging_cost_per_unit',
    label_pt: 'Embalagem por unidade',
    unit: 'currency_per_unit',
    entity_types: ['sku', 'profile'],
    required: ['entity_id', 'value', 'valid_from'],
  },
  {
    field_code: 'effective_tax_rate_percent',
    label_pt: 'Alíquota efetiva de imposto',
    unit: 'percentage_points',
    entity_types: ['profile'],
    required: ['entity_id', 'value', 'valid_from'],
  },
  {
    field_code: 'default_unit_cost_percent',
    label_pt: 'Custo padrão, em % do preço (estimativa)',
    unit: 'percentage_points',
    entity_types: ['profile'],
    required: ['entity_id', 'value', 'valid_from'],
  },
]

const METRIC_IDS_CATALOG = [
  'net_sales',
  'gross_sales_ml',
  'contribution_margin_before_ads',
  'contribution_margin_after_ads',
  'contribution_margin_percent',
  'acos',
  'tacos',
  'roas',
  'break_even_acos',
  'conversion_rate',
  'order_count',
  'units_sold',
  'net_profit',
]

function nowIso(): string {
  return new Date().toISOString()
}

function fold(val: unknown): string {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function parseMoneyNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null
  }
  if (val === null || val === undefined) return null
  let s = String(val).replace(/R\$/gi, '').replace(/\s/g, '').trim()
  if (!s) return null
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+,\d+$/.test(s)) {
    s = s.replace(',', '.')
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '')
  } else {
    s = s.replace(',', '.')
  }
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

function normalizeCostString(raw: unknown): string | null {
  const n = parseMoneyNumber(raw)
  return n !== null ? n.toFixed(2) : null
}

function isValidMonth(ym: string | null | undefined): ym is string {
  return typeof ym === 'string' && /^\d{4}-\d{2}$/.test(ym.trim())
}

function segmentAppliesToMonth(seg: GeneralCostSegment, month: string, kind: 'fixo' | 'variavel' | 'pontual'): boolean {
  if (kind === 'pontual') {
    return seg.valid_from === month
  }
  if (month < seg.valid_from) return false
  if (seg.valid_to && month > seg.valid_to) return false
  return true
}

function resolveSegmentForMonth(
  record: GeneralCostRecord,
  month: string,
): GeneralCostSegment | null {
  // Segments are stored newest-first or evaluated by most recent valid_from <= month
  const candidates = record.segments
    .filter((s) => segmentAppliesToMonth(s, month, record.kind))
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from) || b.created_at.localeCompare(a.created_at))
  return candidates[0] ?? null
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const firstLine = clean.split(/\r?\n/)[0] ?? ''
  const delim = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delim) {
      row.push(field.trim())
      field = ''
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++
      row.push(field.trim())
      rows.push(row)
      row = []
      field = ''
    } else if (ch === '\n') {
      row.push(field.trim())
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim())
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c !== ''))
}

export async function readSpreadsheetRows(buffer: Buffer, fileName: string): Promise<unknown[][]> {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.csv')) {
    return parseCsvRows(buffer.toString('utf-8'))
  }
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as ArrayBuffer)
  const ws = wb.worksheets[0]
  if (!ws) return []
  const rows: unknown[][] = []
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = Array.isArray(row.values) ? row.values.slice(1) : []
    rows.push(vals)
  })
  return rows
}

function normalizeSkuKey(sku: string): string {
  return sku.trim().toUpperCase()
}

const NO_COMPANY: Record<string, unknown> = {}

export class PlanningStore {
  private monthlyAdjustments = new Map<string, MonthlyAdjustment>()
  private generalCosts: GeneralCostRecord[] = []
  private manualEntries: ManualEntry[] = []
  private targets: PlanningTarget[] = []
  private guardrails: PlanningGuardrail[] = []
  private quarantine: QuarantineRecord[] = []
  private brandBudgetRules: BrandBudgetRule[] = []
  private brandPlans: BrandPlanRecord[] = []
  private brandActions: BrandActionRecord[] = []
  private growthActions = new Map<string, GrowthAction>()
  /** Custos indexados por perfil da empresa; qualquer gravação descarta. */
  private books = new Map<Record<string, unknown>, CostBook>()
  private readonly growthActionsFile: string | null
  private readonly stateFile: string | null

  constructor(options?: { growthActionsFile?: string | null; stateFile?: string | null }) {
    this.growthActionsFile = options?.growthActionsFile ?? null
    this.stateFile = options?.stateFile ?? null
    if (this.growthActionsFile) {
      this.loadGrowthActionsFromDisk()
    }
    if (this.stateFile) {
      this.loadPlanningStateFromDisk()
    }
  }

  private loadPlanningStateFromDisk() {
    if (!this.stateFile) return
    try {
      if (!fs.existsSync(this.stateFile)) return
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf-8')) as Record<string, unknown>
      const asRows = (value: unknown): Record<string, unknown>[] =>
        Array.isArray(value)
          ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          : []
      for (const row of asRows(parsed.monthlyAdjustments)) {
        if (typeof row.month === 'string' && row.month.trim()) {
          this.monthlyAdjustments.set(row.month, row as unknown as MonthlyAdjustment)
        }
      }
      this.generalCosts = asRows(parsed.generalCosts) as unknown as GeneralCostRecord[]
      this.manualEntries = asRows(parsed.manualEntries) as unknown as ManualEntry[]
      this.targets = asRows(parsed.targets) as unknown as PlanningTarget[]
      this.guardrails = asRows(parsed.guardrails) as unknown as PlanningGuardrail[]
      this.quarantine = asRows(parsed.quarantine) as unknown as QuarantineRecord[]
      this.brandBudgetRules = asRows(parsed.brandBudgetRules) as unknown as BrandBudgetRule[]
      this.brandPlans = asRows(parsed.brandPlans) as unknown as BrandPlanRecord[]
      this.brandActions = asRows(parsed.brandActions) as unknown as BrandActionRecord[]
    } catch (err) {
      preserveUnreadable(this.stateFile, err)
    }
  }

  private savePlanningStateToDisk() {
    this.books.clear()
    if (!this.stateFile) return
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
      const payload = JSON.stringify({
        version: 2,
        saved_at: nowIso(),
        monthlyAdjustments: [...this.monthlyAdjustments.values()],
        generalCosts: this.generalCosts,
        manualEntries: this.manualEntries,
        targets: this.targets,
        guardrails: this.guardrails,
        quarantine: this.quarantine,
        brandBudgetRules: this.brandBudgetRules,
        brandPlans: this.brandPlans,
        brandActions: this.brandActions,
      })
      const tmp = `${this.stateFile}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
      fs.writeFileSync(tmp, payload, 'utf-8')
      fs.renameSync(tmp, this.stateFile)
    } catch (err) {
      reportSaveFailure(this.stateFile, err)
    }
    stateChanged()
  }

  private loadGrowthActionsFromDisk() {
    if (!this.growthActionsFile) return
    try {
      if (!fs.existsSync(this.growthActionsFile)) return
      const raw = fs.readFileSync(this.growthActionsFile, 'utf-8')
      const parsed = JSON.parse(raw) as unknown
      const rows = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown[] }).items)
          ? (parsed as { items: unknown[] }).items
          : []
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const obj = row as Record<string, unknown>
        if (typeof obj.action_id !== 'string' || !obj.action_id.trim()) continue
        if (typeof obj.title !== 'string' || !obj.title.trim()) continue
        const normalized = this.hydrateStoredAction(obj)
        this.growthActions.set(normalized.action_id, normalized)
      }
    } catch (err) {
      preserveUnreadable(this.growthActionsFile, err)
    }
  }

  private saveGrowthActionsToDisk() {
    if (!this.growthActionsFile) return
    try {
      const dir = path.dirname(this.growthActionsFile)
      fs.mkdirSync(dir, { recursive: true })
      const payload = JSON.stringify(
        { version: 2, saved_at: nowIso(), items: [...this.growthActions.values()] },
        null,
        2,
      )
      const tmp = `${this.growthActionsFile}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
      fs.writeFileSync(tmp, payload, 'utf-8')
      fs.renameSync(tmp, this.growthActionsFile)
    } catch (err) {
      reportSaveFailure(this.growthActionsFile, err)
    }
    stateChanged()
  }

  private hydrateStoredAction(obj: Record<string, unknown>): GrowthAction {
    const unitRaw = typeof obj.metric_unit === 'string' ? obj.metric_unit : 'currency'
    const metricUnit: GrowthMetricUnit = VALID_UNITS.has(unitRaw as GrowthMetricUnit) ? (unitRaw as GrowthMetricUnit) : 'currency'
    const direction: 'higher' | 'lower' = obj.direction === 'lower' ? 'lower' : 'higher'
    const beforeSnapshot = this.normalizeSnapshot(obj.before_snapshot)
    const afterSnapshot = this.normalizeSnapshot(obj.after_snapshot)
    const secondary = this.normalizeSecondaryMetrics(obj.secondary_metrics)
    const history = Array.isArray(obj.history)
      ? obj.history
          .filter((e): e is GrowthActionEvent => Boolean(e && typeof e === 'object' && typeof (e as GrowthActionEvent).summary === 'string'))
          .slice(-100)
      : []
    const now = nowIso()
    return {
      action_id: String(obj.action_id),
      title: String(obj.title),
      hypothesis: typeof obj.hypothesis === 'string' ? obj.hypothesis : '',
      lever: VALID_LEVERS.has(obj.lever as GrowthLever) ? (obj.lever as GrowthLever) : 'ads',
      target_type: obj.target_type === 'sku' || obj.target_type === 'campanha' ? obj.target_type : 'conta',
      target_id: typeof obj.target_id === 'string' ? obj.target_id : null,
      target_label: typeof obj.target_label === 'string' ? obj.target_label : 'Conta inteira',
      metric_key: typeof obj.metric_key === 'string' ? obj.metric_key : 'net_revenue',
      metric_label: typeof obj.metric_label === 'string' ? obj.metric_label : 'Receita líquida (R$)',
      metric_unit: metricUnit,
      direction,
      target_value: typeof obj.target_value === 'number' && Number.isFinite(obj.target_value) ? obj.target_value : null,
      status: VALID_STATUSES.has(obj.status as GrowthStatus) ? (obj.status as GrowthStatus) : 'ideia',
      priority: VALID_PRIORITIES.has(obj.priority as GrowthPriority) ? (obj.priority as GrowthPriority) : 'media',
      owner: typeof obj.owner === 'string' && obj.owner.trim() ? obj.owner.trim() : 'Operador',
      due_date: typeof obj.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.due_date) ? obj.due_date : null,
      budget_reserved: typeof obj.budget_reserved === 'number' && Number.isFinite(obj.budget_reserved) ? obj.budget_reserved : null,
      budget_spent: typeof obj.budget_spent === 'number' && Number.isFinite(obj.budget_spent) ? obj.budget_spent : null,
      before_snapshot: beforeSnapshot,
      after_snapshot: afterSnapshot,
      comparison: compareMetricSnapshot(beforeSnapshot, afterSnapshot, direction, metricUnit),
      secondary_metrics: secondary,
      notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim() : null,
      learnings: typeof obj.learnings === 'string' && obj.learnings.trim() ? obj.learnings.trim() : null,
      history,
      created_at: typeof obj.created_at === 'string' ? obj.created_at : now,
      updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : now,
    }
  }

  private normalizeSecondaryMetrics(input: unknown): GrowthSecondaryMetric[] {
    if (!Array.isArray(input)) return []
    if (input.length > MAX_SECONDARY_METRICS) {
      throw new Error(`Limite de até ${MAX_SECONDARY_METRICS} métricas de apoio por ação.`)
    }
    const seen = new Set<string>()
    const out: GrowthSecondaryMetric[] = []
    for (const raw of input) {
      if (!raw || typeof raw !== 'object') continue
      const obj = raw as Record<string, unknown>
      const metricKey = typeof obj.metric_key === 'string' && obj.metric_key.trim() ? obj.metric_key.trim() : ''
      if (!metricKey || seen.has(metricKey)) continue
      seen.add(metricKey)
      const unitRaw = typeof obj.metric_unit === 'string' ? obj.metric_unit.trim() : 'currency'
      const metricUnit: GrowthMetricUnit = VALID_UNITS.has(unitRaw as GrowthMetricUnit) ? (unitRaw as GrowthMetricUnit) : 'currency'
      const direction: 'higher' | 'lower' = obj.direction === 'lower' ? 'lower' : 'higher'
      const beforeSnapshot = this.normalizeSnapshot(obj.before_snapshot)
      const afterSnapshot = this.normalizeSnapshot(obj.after_snapshot)
      out.push({
        id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `sm-${crypto.randomBytes(3).toString('hex')}`,
        metric_key: metricKey,
        metric_label:
          typeof obj.metric_label === 'string' && obj.metric_label.trim() ? obj.metric_label.trim() : metricKey,
        metric_unit: metricUnit,
        direction,
        before_snapshot: beforeSnapshot,
        after_snapshot: afterSnapshot,
        comparison: compareMetricSnapshot(beforeSnapshot, afterSnapshot, direction, metricUnit),
      })
    }
    return out
  }

  private makeEvent(kind: GrowthActionEventKind, summary: string, details: string | null = null): GrowthActionEvent {
    return {
      event_id: `ev-${crypto.randomBytes(3).toString('hex')}`,
      at: nowIso(),
      kind,
      summary,
      details,
    }
  }

  // --- Catalogs ---

  getCatalogs() {
    return {
      metric_ids: METRIC_IDS_CATALOG,
      manual_fields: MANUAL_FIELDS_CATALOG,
    }
  }

  // --- Monthly ML Adjustments ---

  listMonthlyAdjustments(): MonthlyAdjustment[] {
    return [...this.monthlyAdjustments.values()].sort((a, b) => b.month.localeCompare(a.month))
  }

  getMonthlyAdjustment(month: string): MonthlyAdjustment | null {
    return this.monthlyAdjustments.get(month) ?? null
  }

  upsertMonthlyAdjustment(input: Record<string, unknown>): MonthlyAdjustment {
    const month = typeof input.month === 'string' ? input.month.trim() : ''
    if (!isValidMonth(month)) {
      throw new Error('Mês inválido. Use o formato YYYY-MM.')
    }
    const optNum = (key: string, int = false): number | null => {
      const raw = input[key]
      if (raw === null || raw === undefined || raw === '') return null
      const parsed = parseMoneyNumber(raw)
      if (parsed === null) throw new Error(`Valor inválido para ${key}.`)
      return int ? Math.round(parsed) : Math.round(parsed * 100) / 100
    }
    const existing = this.monthlyAdjustments.get(month)
    const next: MonthlyAdjustment = {
      month,
      gross_ml: input.gross_ml !== undefined ? optNum('gross_ml') : existing?.gross_ml ?? null,
      cancelled_orders:
        input.cancelled_orders !== undefined ? optNum('cancelled_orders', true) : existing?.cancelled_orders ?? null,
      cancelled_amount:
        input.cancelled_amount !== undefined ? optNum('cancelled_amount') : existing?.cancelled_amount ?? null,
      returned_orders:
        input.returned_orders !== undefined ? optNum('returned_orders', true) : existing?.returned_orders ?? null,
      returned_amount:
        input.returned_amount !== undefined ? optNum('returned_amount') : existing?.returned_amount ?? null,
      note:
        input.note !== undefined
          ? input.note === null || String(input.note).trim() === ''
            ? null
            : String(input.note).trim()
          : existing?.note ?? null,
      updated_at: nowIso(),
      updated_by: String(input.updated_by || 'Operador'),
    }
    this.monthlyAdjustments.set(month, next)
    this.savePlanningStateToDisk()
    return next
  }

  removeMonthlyAdjustment(month: string): boolean {
    const removed = this.monthlyAdjustments.delete(month)
    if (removed) this.savePlanningStateToDisk()
    return removed
  }

  // --- General Costs (fixo / variavel / pontual with month validity segments) ---

  getGeneralCostsOverview(month?: string | null): GeneralCostsOverview {
    const targetMonth = isValidMonth(month) ? month : nowIso().slice(0, 7)
    const rows: GeneralCostRowOut[] = []
    const catTotals = new Map<string, number>()
    let total = 0
    let activeCount = 0

    for (const rec of this.generalCosts) {
      const seg = resolveSegmentForMonth(rec, targetMonth)
      const isActive = Boolean(seg && seg.active === 1 && seg.amount !== null)
      const amtNum = isActive && seg?.amount ? Number(seg.amount) : 0
      if (isActive && Number.isFinite(amtNum)) {
        total += amtNum
        activeCount += 1
        catTotals.set(rec.category, (catTotals.get(rec.category) ?? 0) + amtNum)
      }
      const orderedSegs = [...rec.segments].sort(
        (a, b) => b.valid_from.localeCompare(a.valid_from) || b.created_at.localeCompare(a.created_at),
      )
      const baseSeg = orderedSegs[orderedSegs.length - 1]
      rows.push({
        cost_id: rec.cost_id,
        name: rec.name,
        kind: rec.kind,
        kind_label: KIND_LABELS[rec.kind],
        category: rec.category,
        amount_in_month: isActive && seg ? seg.amount : null,
        active_in_month: isActive,
        valid_from: seg?.valid_from ?? baseSeg?.valid_from ?? targetMonth,
        valid_to: seg?.valid_to ?? baseSeg?.valid_to ?? null,
        segments: orderedSegs,
      })
    }

    const byCategory = [...catTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([category, amount]) => ({ category, amount: amount.toFixed(2) }))

    return {
      month: targetMonth,
      total: activeCount > 0 ? total.toFixed(2) : null,
      by_category: byCategory,
      rows,
      rule: 'Custos fixos e variáveis entram no DRE de cada mês dentro da vigência; alterações ou desativações valem apenas a partir do mês informado.',
    }
  }

  getGeneralCostMonthTotal(month: string): number | null {
    const overview = this.getGeneralCostsOverview(month)
    return overview.total !== null ? Number(overview.total) : null
  }

  upsertGeneralCost(body: Record<string, unknown>): GeneralCostsOverview {
    const costId = typeof body.cost_id === 'string' && body.cost_id.trim() ? body.cost_id.trim() : null
    const validFrom = typeof body.valid_from === 'string' ? body.valid_from.trim().slice(0, 7) : ''
    if (!isValidMonth(validFrom)) {
      throw new Error('Mês de início (valid_from) inválido. Use YYYY-MM.')
    }
    const author = String(body.author || 'Operador')

    if (costId) {
      const existing = this.generalCosts.find((c) => c.cost_id === costId)
      if (!existing) {
        throw new Error('Custo geral não encontrado.')
      }
      const isDeactivate = body.active === false || body.active === 0
      if (isDeactivate) {
        // Keep history before validFrom; add inactive segment starting from validFrom
        existing.segments = existing.segments.filter((s) => s.valid_from !== validFrom)
        existing.segments.unshift({
          amount: null,
          valid_from: validFrom,
          valid_to: null,
          active: 0,
          author,
          created_at: nowIso(),
        })
      } else {
        const amt = normalizeCostString(body.amount)
        if (amt === null) {
          throw new Error('Informe um valor numérico válido para o custo.')
        }
        const validTo =
          typeof body.valid_to === 'string' && isValidMonth(body.valid_to.trim().slice(0, 7))
            ? body.valid_to.trim().slice(0, 7)
            : null
        existing.segments = existing.segments.filter((s) => s.valid_from !== validFrom)
        existing.segments.unshift({
          amount: amt,
          valid_from: validFrom,
          valid_to: existing.kind === 'pontual' ? validFrom : validTo,
          active: 1,
          author,
          created_at: nowIso(),
        })
      }
      this.savePlanningStateToDisk()
      return this.getGeneralCostsOverview(validFrom)
    }

    const name = String(body.name ?? '').trim()
    if (!name) throw new Error('Informe o nome do custo.')
    const rawKind = String(body.kind ?? 'fixo').trim()
    const kind: 'fixo' | 'variavel' | 'pontual' =
      rawKind === 'variavel' || rawKind === 'pontual' ? rawKind : 'fixo'
    const category = String(body.category ?? 'Outros').trim() || 'Outros'
    const amt = normalizeCostString(body.amount)
    if (amt === null) throw new Error('Informe um valor numérico válido para o custo.')
    const validTo =
      kind === 'pontual'
        ? validFrom
        : typeof body.valid_to === 'string' && isValidMonth(body.valid_to.trim().slice(0, 7))
          ? body.valid_to.trim().slice(0, 7)
          : null

    const newRecord: GeneralCostRecord = {
      cost_id: `gc-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      name,
      kind,
      category,
      segments: [
        {
          amount: amt,
          valid_from: validFrom,
          valid_to: validTo,
          active: 1,
          author,
          created_at: nowIso(),
        },
      ],
    }
    this.generalCosts.unshift(newRecord)
    this.savePlanningStateToDisk()
    return this.getGeneralCostsOverview(validFrom)
  }

  // --- Manual Entries (SKU unit costs & legacy manual entries) ---

  listManualEntries(): ManualEntry[] {
    return this.manualEntries
  }

  createManualEntry(body: Record<string, unknown>, autoApprove = false, save = true): ManualEntry {
    const fieldCode = String(body.field_code ?? 'sku_unit_cost').trim()
    const entityType = String(body.entity_type ?? 'sku').trim()
    const entityId = String(body.entity_id ?? '').trim()
    if (!entityId) throw new Error('Informe a entidade ou SKU.')
    const valStr = normalizeCostString(body.value)
    if (valStr === null) throw new Error('Informe um valor numérico válido.')
    const validFrom =
      typeof body.valid_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.valid_from.trim())
        ? body.valid_from.trim()
        : nowIso().slice(0, 10)
    const periodEnd =
      typeof body.period_end === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.period_end.trim())
        ? body.period_end.trim()
        : null
    const fieldMeta = MANUAL_FIELDS_CATALOG.find((f) => f.field_code === fieldCode)
    const unit = typeof body.unit === 'string' ? body.unit : fieldMeta?.unit ?? 'currency'
    const entryKind: 'supplement' | 'correction' =
      body.entry_kind === 'correction' ? 'correction' : 'supplement'
    const createdAt = nowIso()

    if (autoApprove) {
      // Mark exact same entity+field+valid_from approved entry as superseded if correcting
      for (const e of this.manualEntries) {
        if (
          e.status === 'approved' &&
          e.field_code === fieldCode &&
          normalizeSkuKey(e.entity_id) === normalizeSkuKey(entityId) &&
          e.valid_from === validFrom
        ) {
          e.status = 'superseded'
        }
      }
    }

    const entry: ManualEntry = {
      entry_id: `me-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      entity_type: entityType,
      entity_id: entityId,
      field_code: fieldCode,
      value: valStr,
      unit,
      currency_code: String(body.currency_code ?? 'BRL'),
      valid_from: validFrom,
      period_end: periodEnd,
      justification: String(body.justification ?? '').trim() || 'Entrada manual',
      entry_kind: entryKind,
      status: autoApprove ? 'approved' : 'pending_review',
      author: String(body.author ?? 'Operador'),
      approved_by: autoApprove ? String(body.author ?? 'Operador') : null,
      approved_at: autoApprove ? createdAt : null,
      created_at: createdAt,
    }
    this.manualEntries.unshift(entry)
    if (save) this.savePlanningStateToDisk()
    return entry
  }

  approveManualEntry(id: string, approver = 'Operador'): ManualEntry | null {
    const found = this.manualEntries.find((e) => e.entry_id === id)
    if (!found) return null
    if (found.status === 'approved') return found
    for (const e of this.manualEntries) {
      if (
        e.entry_id !== found.entry_id &&
        e.status === 'approved' &&
        e.field_code === found.field_code &&
        normalizeSkuKey(e.entity_id) === normalizeSkuKey(found.entity_id) &&
        e.valid_from === found.valid_from
      ) {
        e.status = 'superseded'
      }
    }
    found.status = 'approved'
    found.approved_by = approver
    found.approved_at = nowIso()
    this.savePlanningStateToDisk()
    return found
  }

  costBook(company: Record<string, unknown> = NO_COMPANY): CostBook {
    let book = this.books.get(company)
    if (!book) {
      if (this.books.size > 20) this.books.clear()
      book = new CostBook(this.manualEntries, company, (month) => this.getGeneralCostMonthTotal(month))
      this.books.set(company, book)
    }
    return book
  }

  getSkuUnitCost(skuOrId: string | null | undefined, onDate?: string | null): number | null {
    if (!skuOrId) return null
    const found = this.costBook().entry('sku_unit_cost', skuOrId, onDate)
    return found ? Number(found.value) : null
  }

  /** "Todo o histórico" substitui também as vigências com data; as versões antigas continuam no histórico. */
  private supersede(field: string, entity: string): void {
    for (const e of this.manualEntries) {
      if (e.status === 'approved' && e.field_code === field && normalizeSkuKey(e.entity_id) === normalizeSkuKey(entity)) e.status = 'superseded'
    }
  }

  /** Grava já aprovado: quem digita na tela de custos é quem responde por ele. A versão anterior fica no histórico. */
  saveUnitCost(key: string, value: unknown, validFrom: string): ManualEntry {
    const amount = readCostValue(value, 'Custo do produto', 1_000_000)
    const previous = this.costBook().entry('sku_unit_cost', key, validFrom)
    if (validFrom === HISTORY_START) this.supersede('sku_unit_cost', key)
    return this.createManualEntry({
      entity_type: 'sku', entity_id: key, field_code: 'sku_unit_cost', value: amount, valid_from: validFrom,
      entry_kind: previous ? 'correction' : 'supplement', justification: 'Custos e impacto',
    }, true)
  }

  saveRate(field: RateField, value: unknown, validFrom: string): ManualEntry {
    const meta = RATE_FIELDS[field]
    const amount = readCostValue(value, meta.label, meta.max)
    if (validFrom === HISTORY_START) this.supersede(field, PROFILE)
    return this.createManualEntry({
      entity_type: 'profile', entity_id: PROFILE, field_code: field, value: amount, valid_from: validFrom,
      unit: meta.unit === 'percent' ? 'percentage_points' : 'currency_per_unit', entry_kind: field === 'default_unit_cost_percent' ? 'supplement' : 'correction', justification: 'Custos e impacto',
    }, true)
  }

  /** Taxa ou custo criado pelo usuário. Mudar valor ou alcance cria outra versão; a anterior fica no histórico. */
  saveExtraCost(id: string | null, body: Record<string, unknown>, validFrom: string): ManualEntry {
    const current = id ? this.costBook().extraCosts().find((e) => e.id === id) : null
    if (id && !current) throw new Error('Esta taxa não existe mais.')
    const rule = readExtraCost({ ...current, ...body })
    const amount = readCostValue(body.value ?? current?.value, rule.name, rule.basis === 'percent' ? 100 : 1_000_000)
    const entity = id ?? `extra-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`
    if (validFrom === HISTORY_START) this.supersede('extra_cost', entity)
    const entry = this.createManualEntry({
      entity_type: 'profile', entity_id: entity, field_code: 'extra_cost', value: amount, valid_from: validFrom,
      unit: rule.basis === 'percent' ? 'percentage_points' : 'currency_per_unit', entry_kind: id ? 'correction' : 'supplement', justification: rule.name,
    }, true, false)
    entry.extra = rule
    this.savePlanningStateToDisk()
    return entry
  }

  /** Apaga o valor em uso; o registro continua no histórico. */
  clearCost(field: string, entity: string): void {
    this.supersede(field, entity)
    this.savePlanningStateToDisk()
  }

  getApprovedSkuCostsMap(): Map<string, number> {
    const map = new Map<string, { val: number; valid_from: string; created_at: string }>()
    for (const e of this.manualEntries) {
      if (e.status !== 'approved' || e.field_code !== 'sku_unit_cost') continue
      const key = normalizeSkuKey(e.entity_id)
      const val = Number(e.value)
      if (!Number.isFinite(val)) continue
      const prev = map.get(key)
      if (!prev || e.valid_from > prev.valid_from || (e.valid_from === prev.valid_from && e.created_at > prev.created_at)) {
        map.set(key, { val, valid_from: e.valid_from, created_at: e.created_at })
      }
    }
    const out = new Map<string, number>()
    for (const [k, v] of map) out.set(k, v.val)
    return out
  }

  // --- Batch SKU cost upload (preview / commit) ---

  async processSkuCostUpload(
    buffer: Buffer,
    fileName: string,
    validFrom: string,
    mode: 'preview' | 'commit',
    soldSkus: Set<string>,
  ): Promise<SkuUploadResult> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(validFrom)) {
      throw new Error('Data de início da vigência inválida (use YYYY-MM-DD).')
    }
    const rows = await readSpreadsheetRows(buffer, fileName)
    if (rows.length < 2) {
      throw new Error('Planilha vazia ou sem linhas de dados.')
    }

    // Locate header row within first 6 rows
    let headerIdx = -1
    let skuCol = -1
    let costCol = -1
    let columns: string[] = []
    const skuAliases = ['sku', 'codigo', 'cod', 'ean', 'item_id', 'anuncio']
    const costAliases = ['custo unitario', 'custo', 'cmv', 'preco de custo', 'valor custo', 'cost']

    for (let r = 0; r < Math.min(6, rows.length); r++) {
      const candidate = rows[r]
      let sIdx = -1
      let cIdx = -1
      candidate.forEach((cell, idx) => {
        const f = fold(cell)
        if (sIdx < 0 && skuAliases.some((a) => f === a || f.startsWith(`${a} `) || f.includes(`(${a})`))) {
          sIdx = idx
        }
        if (cIdx < 0 && costAliases.some((a) => f === a || f.includes(a))) {
          cIdx = idx
        }
      })
      if (sIdx >= 0 && cIdx >= 0) {
        headerIdx = r
        skuCol = sIdx
        costCol = cIdx
        columns = [String(candidate[sIdx] ?? 'SKU').trim(), String(candidate[cIdx] ?? 'Custo unitário').trim()]
        break
      }
    }

    if (headerIdx < 0) {
      throw new Error('Não encontrei colunas de código (SKU/Código/EAN) e de custo (Custo unitário/CMV).')
    }

    const parsedBySku = new Map<string, { rawSku: string; cost: string }>()
    const conflictSkus = new Set<string>()
    let rowsRead = 0
    let invalid = 0

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i]
      if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
      const rawSku = String(row[skuCol] ?? '').trim()
      if (!rawSku) continue
      rowsRead++
      const costStr = normalizeCostString(row[costCol])
      if (costStr === null) {
        invalid++
        continue
      }
      const key = normalizeSkuKey(rawSku)
      const prev = parsedBySku.get(key)
      if (prev && prev.cost !== costStr) {
        conflictSkus.add(key)
      } else if (!prev) {
        parsedBySku.set(key, { rawSku, cost: costStr })
      }
    }

    // Remove conflicted SKUs
    for (const k of conflictSkus) parsedBySku.delete(k)

    const existingSameDate = new Map<string, ManualEntry>()
    for (const e of this.manualEntries) {
      if (e.status === 'approved' && e.field_code === 'sku_unit_cost' && e.valid_from === validFrom) {
        existingSameDate.set(normalizeSkuKey(e.entity_id), e)
      }
    }

    let countNew = 0
    let countSame = 0
    let countCorrections = 0
    let matchedSold = 0
    let notSold = 0
    const correctionsSample: Array<{ sku: string; previous: string; cost: string }> = []
    const toWrite: Array<{ sku: string; cost: string; kind: 'supplement' | 'correction' }> = []

    const soldNorm = new Set([...soldSkus].map(normalizeSkuKey))

    for (const [key, item] of parsedBySku) {
      if (soldNorm.has(key)) matchedSold++
      else notSold++

      const existing = existingSameDate.get(key)
      if (existing) {
        if (existing.value === item.cost) {
          countSame++
        } else {
          countCorrections++
          if (correctionsSample.length < 5) {
            correctionsSample.push({ sku: item.rawSku, previous: existing.value, cost: item.cost })
          }
          toWrite.push({ sku: item.rawSku, cost: item.cost, kind: 'correction' })
        }
      } else {
        countNew++
        toWrite.push({ sku: item.rawSku, cost: item.cost, kind: 'supplement' })
      }
    }

    if (mode === 'commit') {
      for (const item of toWrite) {
        this.createManualEntry(
          {
            entity_type: 'sku',
            entity_id: item.sku,
            field_code: 'sku_unit_cost',
            value: item.cost,
            currency_code: 'BRL',
            valid_from: validFrom,
            period_end: null,
            justification: `Planilha ${fileName}${item.kind === 'correction' ? ' (correção)' : ''}`,
            entry_kind: item.kind,
          },
          true,
          false,
        )
      }
      this.savePlanningStateToDisk()
    }

    return {
      mode,
      file: fileName,
      columns,
      valid_from: validFrom,
      rows_read: rowsRead,
      invalid,
      conflicts: conflictSkus.size,
      new: countNew,
      same: countSame,
      corrections: countCorrections,
      matched_sold: matchedSold,
      not_sold: notSold,
      corrections_sample: correctionsSample,
      ...(mode === 'commit' ? { written: toWrite.length } : {}),
    }
  }

  // --- Targets, Guardrails & Quarantine ---

  listTargets(): PlanningTarget[] {
    return this.targets.filter((t) => t.status !== 'archived')
  }

  createTarget(body: Record<string, unknown>): PlanningTarget {
    const metricId = String(body.metric_id ?? '').trim()
    const grain = String(body.grain ?? 'account').trim()
    const periodStart = String(body.period_start ?? '').trim()
    const periodEnd = String(body.period_end ?? '').trim()
    const val = normalizeCostString(body.target_value)
    if (!metricId || !periodStart || !periodEnd || val === null) {
      throw new Error('Preencha métrica, período e valor alvo válido.')
    }
    const item: PlanningTarget = {
      target_id: `tgt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      metric_id: metricId,
      grain,
      period_start: periodStart,
      period_end: periodEnd,
      target_value: val,
      status: 'active',
      created_at: nowIso(),
    }
    this.targets.unshift(item)
    this.savePlanningStateToDisk()
    return item
  }

  /** Corrige uma meta: o valor anterior fica em `history`. */
  updateTarget(id: string, body: Record<string, unknown>): PlanningTarget | null {
    const found = this.targets.find((t) => t.target_id === id && t.status !== 'archived')
    if (!found) return null
    const start = String(body.period_start ?? found.period_start).trim()
    const end = String(body.period_end ?? found.period_end).trim()
    const value = 'target_value' in body ? normalizeCostString(body.target_value) : found.target_value
    if (!start || !end || start > end) throw new Error('Período inválido: o fim vem depois do início.')
    if (value === null) throw new Error('Informe um valor alvo válido.')
    found.history = [...(found.history ?? []), { target_value: found.target_value, period_start: found.period_start, period_end: found.period_end, changed_at: nowIso() }]
    Object.assign(found, { period_start: start, period_end: end, target_value: value })
    this.savePlanningStateToDisk()
    return found
  }

  /** Meta arquivada sai das telas e continua no arquivo. */
  archiveTarget(id: string): boolean {
    const found = this.targets.find((t) => t.target_id === id && t.status !== 'archived')
    if (!found) return false
    found.status = 'archived'
    this.savePlanningStateToDisk()
    return true
  }

  listGuardrails(): PlanningGuardrail[] {
    return this.guardrails.filter((g) => g.status !== 'archived')
  }

  updateGuardrail(id: string, body: Record<string, unknown>): PlanningGuardrail | null {
    const found = this.guardrails.find((g) => g.guardrail_id === id && g.status !== 'archived')
    if (!found) return null
    const from = String(body.effective_from ?? found.effective_from).trim()
    const value = 'min_value' in body ? normalizeCostString(body.min_value) : found.min_value
    if (!from || value === null) throw new Error('Informe a vigência e um valor mínimo válido.')
    found.history = [...(found.history ?? []), { min_value: found.min_value, effective_from: found.effective_from, changed_at: nowIso() }]
    Object.assign(found, { effective_from: from, min_value: value })
    this.savePlanningStateToDisk()
    return found
  }

  archiveGuardrail(id: string): boolean {
    const found = this.guardrails.find((g) => g.guardrail_id === id && g.status !== 'archived')
    if (!found) return false
    found.status = 'archived'
    this.savePlanningStateToDisk()
    return true
  }

  createGuardrail(body: Record<string, unknown>): PlanningGuardrail {
    const metricId = String(body.metric_id ?? '').trim()
    const grain = String(body.grain ?? 'account').trim()
    const effectiveFrom = String(body.effective_from ?? '').trim()
    const val = normalizeCostString(body.min_value)
    if (!metricId || !effectiveFrom || val === null) {
      throw new Error('Preencha métrica, vigência e valor mínimo válido.')
    }
    const item: PlanningGuardrail = {
      guardrail_id: `grd-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      metric_id: metricId,
      grain,
      min_value: val,
      effective_from: effectiveFrom,
      status: 'active',
      created_at: nowIso(),
    }
    this.guardrails.unshift(item)
    this.savePlanningStateToDisk()
    return item
  }

  listQuarantine(): QuarantineRecord[] {
    return this.quarantine
  }

  createQuarantine(body: Record<string, unknown>): QuarantineRecord {
    const batchId = String(body.batch_id ?? '').trim()
    if (!batchId) throw new Error('Informe o arquivo / lote.')
    const item: QuarantineRecord = {
      quarantine_id: `qr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      batch_id: batchId,
      source_row: Math.max(1, Math.round(Number(body.source_row) || 1)),
      reason_code: String(body.reason_code ?? 'missing_cmv').trim() || 'missing_cmv',
      payload: typeof body.payload === 'object' && body.payload !== null ? (body.payload as Record<string, unknown>) : {},
      status: 'pending',
      resolution_note: null,
      resolved_at: null,
      created_at: nowIso(),
    }
    this.quarantine.unshift(item)
    this.savePlanningStateToDisk()
    return item
  }

  // --- Brand budget rules, plans & actions (append-only, local diary) ---

  /** A regra em vigor de cada marca: a salva por último entre as que valem no mês. */
  listBrandBudgetRules(month: string): BrandBudgetRule[] {
    const seen = new Set<string>()
    return this.brandBudgetRules.filter((r) => {
      if (r.deleted || r.valid_from > month || (r.valid_to && month > r.valid_to) || seen.has(r.brand.toLowerCase())) return false
      seen.add(r.brand.toLowerCase())
      return true
    })
  }

  saveBrandBudgetRules(input: {
    month: string
    valid_to: string | null
    items: Array<Record<string, unknown>>
    author?: string
  }): number {
    let saved = 0
    for (const item of input.items) {
      const brand = String(item.brand ?? '').trim()
      if (!brand) continue
      const version =
        Math.max(0, ...this.brandBudgetRules.filter((r) => r.brand.toLowerCase() === brand.toLowerCase()).map((r) => r.version)) + 1
      this.brandBudgetRules.unshift({
        brand,
        cap_mode: item.cap_mode === 'goal_pct' ? 'goal_pct' : 'fixed',
        cap_pct: item.cap_mode === 'goal_pct' ? normalizeCostString(item.cap_pct) : null,
        cap_amount: item.cap_mode === 'goal_pct' ? null : normalizeCostString(item.cap_amount),
        floor_pct: normalizeCostString(item.floor_pct),
        floor_base: typeof item.floor_base === 'string' ? item.floor_base : null,
        target_revenue: normalizeCostString(item.target_revenue),
        floor_amount: normalizeCostString(item.floor_amount),
        valid_from: input.month,
        valid_to: input.valid_to,
        author: input.author ?? 'Operador',
        created_at: nowIso(),
        version,
      })
      saved += 1
    }
    if (saved) this.savePlanningStateToDisk()
    return saved
  }

  listBrandRuleHistory(month: string, brand: string): BrandBudgetRule[] {
    return this.brandBudgetRules
      .filter((r) => r.brand.toLowerCase() === brand.toLowerCase() && r.valid_from <= month && (!r.valid_to || month <= r.valid_to))
      .sort((a, b) => b.version - a.version)
  }

  listBrandPlans(month?: string | null, brand?: string | null): BrandPlanRecord[] {
    const seen = new Set<string>()
    const out: BrandPlanRecord[] = []
    for (const plan of this.brandPlans) {
      if (plan.deleted || seen.has(plan.plan_id)) continue
      if (month && plan.month !== month) continue
      if (brand && plan.brand.toLowerCase() !== brand.toLowerCase()) continue
      seen.add(plan.plan_id)
      out.push(plan)
    }
    return out.sort((a, b) => b.version - a.version || b.created_at.localeCompare(a.created_at))
  }

  getBrandPlan(planId: string): BrandPlanRecord | null {
    return this.brandPlans.find((p) => p.plan_id === planId && !p.deleted) ?? null
  }

  saveBrandPlan(input: {
    plan_id?: string | null
    month: string
    brand: string
    mode: string
    status: string
    note: string | null
    author?: string
    budget_amount: string | null
    target_acos_pct: string | null
    max_acos_pct: string | null
    goal_revenue: string | null
    totals: Record<string, unknown>
    days: Record<string, unknown>
    payload: Record<string, unknown>
  }): { plan_id: string; version: number } {
    const planId = input.plan_id ?? `bp-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`
    const version =
      Math.max(0, ...this.brandPlans.filter((p) => p.plan_id === planId).map((p) => p.version)) + 1
    this.brandPlans.unshift({
      plan_id: planId,
      month: input.month,
      brand: input.brand,
      mode: input.mode,
      status: input.status,
      note: input.note,
      author: input.author ?? 'Operador',
      created_at: nowIso(),
      version,
      budget_amount: input.budget_amount,
      target_acos_pct: input.target_acos_pct,
      max_acos_pct: input.max_acos_pct,
      goal_revenue: input.goal_revenue,
      totals: input.totals,
      days: input.days,
      payload: input.payload,
    })
    this.savePlanningStateToDisk()
    return { plan_id: planId, version }
  }

  deleteBrandPlan(planId: string): boolean {
    let changed = false
    for (const plan of this.brandPlans) {
      if (plan.plan_id === planId && !plan.deleted) {
        plan.deleted = true
        changed = true
      }
    }
    if (changed) this.savePlanningStateToDisk()
    return changed
  }

  listBrandActions(month?: string | null, brand?: string | null): BrandActionRecord[] {
    const seen = new Set<string>()
    const out: BrandActionRecord[] = []
    for (const action of this.brandActions) {
      if (action.deleted || seen.has(action.action_id)) continue
      if (month && action.month !== month) continue
      if (brand && action.brand.toLowerCase() !== brand.toLowerCase()) continue
      seen.add(action.action_id)
      out.push(action)
    }
    return out.sort((a, b) => (b.effective_date ?? b.created_at).localeCompare(a.effective_date ?? a.created_at))
  }

  saveBrandAction(input: {
    action_id?: string | null
    month: string
    brand: string
    campaign: string | null
    kind: string
    amount: string | null
    note: string | null
    effective_date: string | null
    status: 'planejada' | 'aplicada'
    author?: string
  }): { action_id: string; version: number } {
    const actionId = input.action_id ?? `ba-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`
    const version =
      Math.max(0, ...this.brandActions.filter((a) => a.action_id === actionId).map((a) => a.version)) + 1
    this.brandActions.unshift({
      action_id: actionId,
      month: input.month,
      brand: input.brand,
      campaign: input.campaign,
      kind: input.kind,
      amount: input.amount,
      note: input.note,
      effective_date: input.effective_date,
      status: input.status,
      author: input.author ?? 'Operador',
      created_at: nowIso(),
      version,
    })
    this.savePlanningStateToDisk()
    return { action_id: actionId, version }
  }

  deleteBrandAction(actionId: string): boolean {
    let changed = false
    for (const action of this.brandActions) {
      if (action.action_id === actionId && !action.deleted) {
        action.deleted = true
        changed = true
      }
    }
    if (changed) this.savePlanningStateToDisk()
    return changed
  }

  resolveQuarantine(id: string, note: string): QuarantineRecord | null {
    const found = this.quarantine.find((q) => q.quarantine_id === id)
    if (!found) return null
    found.status = 'resolved'
    found.resolution_note = note || 'Corrigido pelo operador'
    found.resolved_at = nowIso()
    this.savePlanningStateToDisk()
    return found
  }

  // --- Growth Actions (Hypothesis, Status, Budget, Before/After Measurement) ---

  private normalizeSnapshot(raw: unknown): MetricSnapshot | null {
    if (!raw || typeof raw !== 'object') return null
    const obj = raw as Record<string, unknown>
    const parseOptNum = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null
      if (typeof v === 'number') return Number.isFinite(v) ? v : null
      const s = String(v).replace(/R\$/gi, '').replace(/\s/g, '').trim()
      if (!s) return null
      const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s
      const n = Number(norm)
      return Number.isFinite(n) ? n : null
    }
    const val = parseOptNum(obj.value)
    return {
      value: val,
      sample_size: parseOptNum(obj.sample_size),
      conversions: parseOptNum(obj.conversions),
      period_from: typeof obj.period_from === 'string' && obj.period_from.trim() ? obj.period_from.trim() : null,
      period_to: typeof obj.period_to === 'string' && obj.period_to.trim() ? obj.period_to.trim() : null,
      source: typeof obj.source === 'string' && obj.source.trim() ? obj.source.trim() : 'manual',
      captured_at: typeof obj.captured_at === 'string' ? obj.captured_at : nowIso(),
      note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : null,
    }
  }

  listGrowthActions(filters?: {
    search?: string | null
    status?: string | null
    lever?: string | null
    priority?: string | null
    outcome?: string | null
    targetId?: string | null
    includeDiscarded?: boolean
  }): GrowthAction[] {
    let list = [...this.growthActions.values()]
    if (filters?.status && filters.status !== 'all') {
      list = list.filter((a) => a.status === filters.status)
    } else if (filters?.includeDiscarded === false) {
      list = list.filter((a) => a.status !== 'descartada')
    }
    if (filters?.lever && filters.lever !== 'all') {
      list = list.filter((a) => a.lever === filters.lever)
    }
    if (filters?.priority && filters.priority !== 'all') {
      list = list.filter((a) => a.priority === filters.priority)
    }
    if (filters?.outcome && filters.outcome !== 'all') {
      list = list.filter((a) => a.comparison.outcome === filters.outcome)
    }
    if (filters?.targetId) {
      const q = filters.targetId.trim().toUpperCase()
      list = list.filter((a) => (a.target_id ?? '').toUpperCase() === q)
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase()
      list = list.filter((a) =>
        [a.title, a.hypothesis, a.target_id ?? '', a.target_label, a.owner, a.metric_label, a.notes ?? '', a.learnings ?? '']
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
    }
    const prioRank: Record<GrowthPriority, number> = { alta: 3, media: 2, baixa: 1 }
    return list.sort((a, b) => prioRank[b.priority] - prioRank[a.priority] || b.updated_at.localeCompare(a.updated_at))
  }

  getGrowthAction(actionId: string): GrowthAction | null {
    return this.growthActions.get(actionId) ?? null
  }

  createGrowthAction(input: Record<string, unknown>): GrowthAction {
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (!title) throw new Error('Informe um título para a ação de growth.')
    const hypothesis = typeof input.hypothesis === 'string' ? input.hypothesis.trim() : ''
    if (!hypothesis) throw new Error('Informe a hipótese que você quer validar.')

    const leverRaw = typeof input.lever === 'string' ? input.lever.trim() : 'ads'
    const lever: GrowthLever = VALID_LEVERS.has(leverRaw as GrowthLever) ? (leverRaw as GrowthLever) : 'ads'
    const statusRaw = typeof input.status === 'string' ? input.status.trim() : 'ideia'
    const status: GrowthStatus = VALID_STATUSES.has(statusRaw as GrowthStatus) ? (statusRaw as GrowthStatus) : 'ideia'
    const prioRaw = typeof input.priority === 'string' ? input.priority.trim() : 'media'
    const priority: GrowthPriority = VALID_PRIORITIES.has(prioRaw as GrowthPriority) ? (prioRaw as GrowthPriority) : 'media'
    const unitRaw = typeof input.metric_unit === 'string' ? input.metric_unit.trim() : 'currency'
    const metricUnit: GrowthMetricUnit = VALID_UNITS.has(unitRaw as GrowthMetricUnit) ? (unitRaw as GrowthMetricUnit) : 'currency'
    const direction: 'higher' | 'lower' = input.direction === 'lower' ? 'lower' : 'higher'
    const targetType: 'sku' | 'campanha' | 'conta' =
      input.target_type === 'sku' || input.target_type === 'campanha' ? input.target_type : 'conta'
    const targetId = typeof input.target_id === 'string' && input.target_id.trim() ? input.target_id.trim() : null

    const optMoney = (raw: unknown, label: string): number | null => {
      if (raw === null || raw === undefined || raw === '') return null
      const parsed = parseMoneyNumber(raw)
      if (parsed === null || parsed < 0) throw new Error(`${label} inválida.`)
      return Math.round(parsed * 100) / 100
    }
    const optNumber = (raw: unknown, label: string): number | null => {
      if (raw === null || raw === undefined || raw === '') return null
      const parsed = parseMoneyNumber(raw)
      if (parsed === null) throw new Error(`${label} inválido.`)
      return Math.round(parsed * 100) / 100
    }

    const budgetReserved = optMoney(input.budget_reserved, 'Verba reservada')
    const budgetSpent = optMoney(input.budget_spent, 'Verba gasta')
    const targetValue = optNumber(input.target_value, 'Valor meta')
    const beforeSnapshot = this.normalizeSnapshot(input.before_snapshot)
    const afterSnapshot = this.normalizeSnapshot(input.after_snapshot)
    const secondaryMetrics = this.normalizeSecondaryMetrics(input.secondary_metrics)
    const now = nowIso()
    const createdEvent = this.makeEvent(
      'created',
      `Ação criada com status "${status}"`,
      budgetReserved !== null ? `Orçamento alocado: R$ ${budgetReserved.toFixed(2).replace('.', ',')}` : null,
    )

    const action: GrowthAction = {
      action_id: `act-${crypto.randomBytes(4).toString('hex')}`,
      title,
      hypothesis,
      lever,
      target_type: targetType,
      target_id: targetId,
      target_label:
        typeof input.target_label === 'string' && input.target_label.trim()
          ? input.target_label.trim()
          : targetId ?? 'Conta inteira',
      metric_key: typeof input.metric_key === 'string' && input.metric_key.trim() ? input.metric_key.trim() : 'net_revenue',
      metric_label:
        typeof input.metric_label === 'string' && input.metric_label.trim()
          ? input.metric_label.trim()
          : 'Receita líquida (R$)',
      metric_unit: metricUnit,
      direction,
      target_value: targetValue,
      status,
      priority,
      owner: typeof input.owner === 'string' && input.owner.trim() ? input.owner.trim() : 'Operador',
      due_date: typeof input.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.due_date.trim()) ? input.due_date.trim() : null,
      budget_reserved: budgetReserved,
      budget_spent: budgetSpent,
      before_snapshot: beforeSnapshot,
      after_snapshot: afterSnapshot,
      comparison: compareMetricSnapshot(beforeSnapshot, afterSnapshot, direction, metricUnit),
      secondary_metrics: secondaryMetrics,
      notes: typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim() : null,
      learnings: typeof input.learnings === 'string' && input.learnings.trim() ? input.learnings.trim() : null,
      history: [createdEvent],
      created_at: now,
      updated_at: now,
    }
    this.growthActions.set(action.action_id, action)
    this.saveGrowthActionsToDisk()
    return action
  }

  updateGrowthAction(actionId: string, patch: Record<string, unknown>): GrowthAction | null {
    const existing = this.growthActions.get(actionId)
    if (!existing) return null

    const status =
      typeof patch.status === 'string' && VALID_STATUSES.has(patch.status as GrowthStatus)
        ? (patch.status as GrowthStatus)
        : existing.status
    const priority =
      typeof patch.priority === 'string' && VALID_PRIORITIES.has(patch.priority as GrowthPriority)
        ? (patch.priority as GrowthPriority)
        : existing.priority
    const lever =
      typeof patch.lever === 'string' && VALID_LEVERS.has(patch.lever as GrowthLever)
        ? (patch.lever as GrowthLever)
        : existing.lever
    const targetType: 'sku' | 'campanha' | 'conta' =
      patch.target_type === 'sku' || patch.target_type === 'campanha' || patch.target_type === 'conta'
        ? patch.target_type
        : existing.target_type
    const targetId =
      patch.target_id === undefined
        ? existing.target_id
        : patch.target_id === null || String(patch.target_id).trim() === ''
          ? null
          : String(patch.target_id).trim()
    const targetLabel =
      patch.target_label === undefined
        ? targetType === 'conta'
          ? 'Conta inteira'
          : targetId ?? existing.target_label
        : typeof patch.target_label === 'string' && patch.target_label.trim()
          ? patch.target_label.trim()
          : targetId ?? 'Conta inteira'
    const metricUnit: GrowthMetricUnit =
      typeof patch.metric_unit === 'string' && VALID_UNITS.has(patch.metric_unit as GrowthMetricUnit)
        ? (patch.metric_unit as GrowthMetricUnit)
        : existing.metric_unit
    const direction: 'higher' | 'lower' =
      patch.direction === 'lower' || patch.direction === 'higher' ? patch.direction : existing.direction

    const optMoneyPatch = (key: string, prev: number | null, label: string): number | null => {
      if (patch[key] === undefined) return prev
      if (patch[key] === null || patch[key] === '') return null
      const parsed = parseMoneyNumber(patch[key])
      if (parsed === null || parsed < 0) throw new Error(`${label} inválida.`)
      return Math.round(parsed * 100) / 100
    }
    const budgetReserved = optMoneyPatch('budget_reserved', existing.budget_reserved, 'Verba reservada')
    const budgetSpent = optMoneyPatch('budget_spent', existing.budget_spent, 'Verba gasta')
    let targetValue = existing.target_value
    if (patch.target_value !== undefined) {
      if (patch.target_value === null || patch.target_value === '') {
        targetValue = null
      } else {
        const parsed = parseMoneyNumber(patch.target_value)
        if (parsed === null) throw new Error('Valor meta inválido.')
        targetValue = Math.round(parsed * 100) / 100
      }
    }

    const beforeSnapshot = patch.before_snapshot !== undefined ? this.normalizeSnapshot(patch.before_snapshot) : existing.before_snapshot
    const afterSnapshot = patch.after_snapshot !== undefined ? this.normalizeSnapshot(patch.after_snapshot) : existing.after_snapshot
    const secondaryMetrics =
      patch.secondary_metrics !== undefined
        ? this.normalizeSecondaryMetrics(patch.secondary_metrics)
        : existing.secondary_metrics
    const nextLearnings =
      patch.learnings === undefined
        ? existing.learnings
        : patch.learnings === null || String(patch.learnings).trim() === ''
          ? null
          : String(patch.learnings).trim()
    const nextTitle = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : existing.title
    const nextHypothesis = typeof patch.hypothesis === 'string' && patch.hypothesis.trim() ? patch.hypothesis.trim() : existing.hypothesis

    const events = [...(existing.history ?? [])]
    if (status !== existing.status) {
      events.push(this.makeEvent('status_changed', `Status alterado: ${existing.status} → ${status}`))
    }
    if (budgetReserved !== existing.budget_reserved || budgetSpent !== existing.budget_spent) {
      const parts: string[] = []
      if (budgetReserved !== existing.budget_reserved) {
        parts.push(`Alocado: ${budgetReserved !== null ? `R$ ${budgetReserved.toFixed(2).replace('.', ',')}` : '—'}`)
      }
      if (budgetSpent !== existing.budget_spent) {
        parts.push(`Gasto: ${budgetSpent !== null ? `R$ ${budgetSpent.toFixed(2).replace('.', ',')}` : '—'}`)
      }
      events.push(this.makeEvent('budget_updated', 'Orçamento atualizado', parts.join(' · ')))
    }
    if (patch.after_snapshot !== undefined && patch.after_snapshot !== null) {
      events.push(
        this.makeEvent(
          'measured',
          `Medição registrada (${existing.metric_label})`,
          afterSnapshot?.value !== null && afterSnapshot?.value !== undefined
            ? `Antes: ${beforeSnapshot?.value ?? '—'} → Depois: ${afterSnapshot.value}`
            : null,
        ),
      )
    } else if (
      nextTitle !== existing.title ||
      nextHypothesis !== existing.hypothesis ||
      targetValue !== existing.target_value ||
      lever !== existing.lever ||
      priority !== existing.priority ||
      patch.secondary_metrics !== undefined
    ) {
      events.push(this.makeEvent('edited', 'Ação editada', nextTitle !== existing.title ? `Novo título: ${nextTitle}` : null))
    }
    if (nextLearnings !== existing.learnings && nextLearnings) {
      events.push(this.makeEvent('learning_added', 'Aprendizado registrado', nextLearnings.slice(0, 140)))
    }

    const next: GrowthAction = {
      ...existing,
      title: nextTitle,
      hypothesis: nextHypothesis,
      lever,
      target_type: targetType,
      target_id: targetId,
      target_label: targetLabel,
      metric_key: typeof patch.metric_key === 'string' && patch.metric_key.trim() ? patch.metric_key.trim() : existing.metric_key,
      metric_label:
        typeof patch.metric_label === 'string' && patch.metric_label.trim() ? patch.metric_label.trim() : existing.metric_label,
      metric_unit: metricUnit,
      direction,
      target_value: targetValue,
      status,
      priority,
      owner: typeof patch.owner === 'string' && patch.owner.trim() ? patch.owner.trim() : existing.owner,
      due_date:
        patch.due_date === null || patch.due_date === ''
          ? null
          : typeof patch.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.due_date.trim())
            ? patch.due_date.trim()
            : existing.due_date,
      budget_reserved: budgetReserved,
      budget_spent: budgetSpent,
      notes:
        patch.notes === undefined
          ? existing.notes
          : patch.notes === null || String(patch.notes).trim() === ''
            ? null
            : String(patch.notes).trim(),
      learnings: nextLearnings,
      before_snapshot: beforeSnapshot,
      after_snapshot: afterSnapshot,
      comparison: compareMetricSnapshot(beforeSnapshot, afterSnapshot, direction, metricUnit),
      secondary_metrics: secondaryMetrics,
      history: events.slice(-100),
      updated_at: nowIso(),
    }
    this.growthActions.set(actionId, next)
    this.saveGrowthActionsToDisk()
    return next
  }

  deleteGrowthAction(actionId: string): boolean {
    const ok = this.growthActions.delete(actionId)
    if (ok) this.saveGrowthActionsToDisk()
    return ok
  }

  getActiveGrowthBudgetReserved(): number {
    let sum = 0
    for (const a of this.growthActions.values()) {
      if ((a.status === 'ideia' || a.status === 'em_execucao' || a.status === 'em_medicao') && a.budget_reserved !== null) {
        sum += a.budget_reserved
      }
    }
    return Math.round(sum * 100) / 100
  }

  getTotalGrowthBudgetSpent(): number {
    let sum = 0
    for (const a of this.growthActions.values()) {
      if (a.budget_spent !== null) {
        sum += a.budget_spent
      }
    }
    return Math.round(sum * 100) / 100
  }

  getGrowthSummary() {
    const all = [...this.growthActions.values()]
    const byStatus: Record<GrowthStatus, number> = {
      ideia: 0,
      em_execucao: 0,
      em_medicao: 0,
      concluida: 0,
      descartada: 0,
    }
    let wins = 0
    let worsened = 0
    let inconclusive = 0
    let overBudgetCount = 0
    for (const a of all) {
      byStatus[a.status] += 1
      if (a.budget_reserved !== null && a.budget_spent !== null && a.budget_spent > a.budget_reserved) {
        overBudgetCount += 1
      }
      if (a.after_snapshot?.value !== null && a.after_snapshot?.value !== undefined) {
        if (a.comparison.outcome === 'improved') wins += 1
        else if (a.comparison.outcome === 'worsened') worsened += 1
        else inconclusive += 1
      }
    }
    return {
      total: all.length,
      by_status: byStatus,
      active_budget_reserved: this.getActiveGrowthBudgetReserved(),
      total_budget_spent: this.getTotalGrowthBudgetSpent(),
      over_budget_count: overBudgetCount,
      measured: {
        wins,
        worsened,
        inconclusive,
      },
    }
  }
}

export const planningStore = new PlanningStore({
  growthActionsFile: process.env.GROWTH_ACTIONS_FILE ?? path.resolve(process.cwd(), 'data/growth-actions.json'),
  stateFile: process.env.PLANNING_STATE_FILE ?? path.resolve(process.cwd(), 'data/planning-state.json'),
})
