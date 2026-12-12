import { z } from 'zod'
import { formatDate, formatDecimal, formatInteger } from '../../lib/format'

export type LabColumn = { name: string; type: string; kind: 'number' | 'date' | 'text' | 'bool' }
export type CellValue = string | number | boolean | null

const kindSchema = z.enum(['number', 'date', 'text', 'bool'])
const columnSchema = z.object({ name: z.string(), type: z.string(), kind: kindSchema })
const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])

// Papel da coluna numa agregação (vem do servidor): chave, data, atributo, soma ou não somar (razão, média, configuração,
// contagem distinta). A tela só marca o que muda a forma de escrever a consulta.
const aggregationSchema = z.enum(['chave', 'data', 'atributo', 'soma', 'nao_somar'])
export type Aggregation = z.infer<typeof aggregationSchema>
export const AGGREGATION_TAGS: Partial<Record<Aggregation, { label: string; hint: string }>> = {
  chave: { label: 'chave', hint: 'Identifica a linha e liga as tabelas (JOIN … USING).' },
  soma: { label: 'soma', hint: 'Medida aditiva: pode somar entre linhas do mesmo grão.' },
  nao_somar: { label: 'não somar', hint: 'Razão, média, configuração ou contagem distinta: recalcule a partir das somas.' },
}

export const catalogSchema = z.object({
  tables: z.array(z.object({
    name: z.string(), label: z.string(), grain: z.string(), source: z.string(), description: z.string(), rows: z.number(),
    role: z.enum(['fato', 'dimensao']).optional(),
    date_column: z.string().nullable(), date_from: z.string().nullable(), date_to: z.string().nullable(),
    columns: z.array(columnSchema.extend({ description: z.string(), aggregation: aggregationSchema.optional() })),
  })),
  templates: z.array(z.object({
    id: z.string(), group: z.string(), grain: z.string(), title: z.string(), question: z.string(), note: z.string(), sql: z.string(),
  })),
  limits: z.object({
    default_rows: z.number(), max_rows: z.number(), max_chars: z.number(), timeout_seconds: z.number(), profile_rows: z.number(),
  }),
  data_as_of: z.string().nullable(),
  data_version: z.string(),
})
export type LabCatalog = z.infer<typeof catalogSchema>

export const queryResultSchema = z.object({
  columns: z.array(columnSchema),
  rows: z.array(z.array(cellSchema)),
  row_count: z.number(),
  total_rows: z.number().nullable(),
  truncated: z.boolean(),
  cells_truncated: z.number().default(0),
  limit: z.number(),
  fingerprint: z.string(),
  data_version: z.string(),
  calculated_at: z.string(),
  run_id: z.string(),
})
export type LabResult = z.infer<typeof queryResultSchema>

const stat = z.number().nullable().optional()
export const profileSchema = z.object({
  status: z.string(),
  rows: z.number(),
  fingerprint: z.string(),
  calculated_at: z.string(),
  columns: z.array(z.object({
    name: z.string(), kind: kindSchema, type: z.string().optional(), n: z.number(), missing: z.number(), missing_pct: z.number(), distinct: z.number(),
    min: z.union([z.number(), z.string()]).nullable().optional(), max: z.union([z.number(), z.string()]).nullable().optional(),
    mean: stat, median: stat, std: stat, p25: stat, p75: stat, zeros: z.number().optional(), negatives: z.number().optional(),
    outliers_iqr: z.object({ low: z.number(), high: z.number() }).optional(),
    histogram: z.object({ edges: z.array(z.number()), counts: z.array(z.number()) }).optional(),
    top: z.array(z.object({ value: z.string(), count: z.number(), pct: z.number() })).optional(),
    looks_like_id: z.boolean().optional(),
    span_days: z.number().optional(), granularity: z.string().nullable().optional(), missing_periods: z.number().nullable().optional(),
    true: z.number().optional(), false: z.number().optional(),
  })),
  correlations: z.object({
    pairs: z.array(z.object({
      a: z.string(), b: z.string(), n: z.number(), spearman: z.number(), pearson: z.number(), strength: z.string(), low_sample: z.boolean(),
    })),
    min_reliable_rows: z.number(),
  }),
  quality: z.object({
    duplicate_rows: z.number(), constant_columns: z.array(z.string()), empty_columns: z.array(z.string()),
    high_missing_columns: z.array(z.string()),
  }),
  warnings: z.array(z.string()),
  notes: z.array(z.string()),
})
export type LabProfile = z.infer<typeof profileSchema>

/** Texto da célula. Decimais (DECIMAL) chegam como texto e mantêm as casas; nada passa por float para dinheiro. */
export function formatCell(value: CellValue, column: LabColumn): string {
  if (value === null || value === undefined) return '—'
  if (column.kind === 'bool') return value ? 'sim' : 'não'
  if (column.kind === 'date') return typeof value === 'string' ? formatDate(value, value) : String(value)
  if (column.kind === 'number') {
    if (typeof value === 'string') {
      const places = /^-?\d+\.(\d+)$/.exec(value)?.[1].length ?? 0
      return formatDecimal(value, places) ?? value
    }
    if (typeof value === 'number') {
      if (Number.isInteger(value)) return formatInteger(value)
      const digits = Math.abs(value) >= 1 ? 2 : 4
      return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: Math.min(2, digits) }).format(value)
    }
  }
  return String(value)
}

export type ChartPlan = { kind: 'line' | 'bar'; x: number; y: number[] }

const MAX_BARS = 40
const MAX_POINTS = 1000

/** Gráfico só quando a forma do resultado pede: eixo X em data (linha) ou categoria (barras) e ao menos um número. */
export function chartPlan(columns: LabColumn[], rows: CellValue[][]): ChartPlan | null {
  if (columns.length < 2 || rows.length < 2 || rows.length > MAX_POINTS) return null
  const first = columns[0]
  if (first.kind !== 'date' && first.kind !== 'text') return null
  if (first.kind === 'text' && rows.length > MAX_BARS) return null
  const y = columns.map((column, index) => (index > 0 && column.kind === 'number' ? index : -1)).filter((index) => index > 0)
  return y.length ? { kind: first.kind === 'date' ? 'line' : 'bar', x: 0, y } : null
}

const RECENT_KEY = 'lab:recent'
const SAVED_KEY = 'lab:saved'
const MAX_RECENT = 15
const MAX_SAVED = 30

function readList(key: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeList(key: string, value: unknown[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Armazenamento bloqueado ou cheio: o histórico é conveniência, a consulta já rodou.
  }
}

export function loadRecent(): string[] {
  return readList(RECENT_KEY).filter((item): item is string => typeof item === 'string')
}

export function addRecent(sql: string): void {
  const text = sql.trim()
  if (!text) return
  writeList(RECENT_KEY, [text, ...loadRecent().filter((item) => item !== text)].slice(0, MAX_RECENT))
}

export type SavedQuery = { name: string; sql: string }

export function loadSaved(): SavedQuery[] {
  return readList(SAVED_KEY).filter((item): item is SavedQuery =>
    typeof item === 'object' && item !== null && typeof (item as SavedQuery).name === 'string' && typeof (item as SavedQuery).sql === 'string')
}

export function saveQuery(name: string, sql: string): void {
  const clean = name.trim().slice(0, 60)
  if (!clean || !sql.trim()) return
  writeList(SAVED_KEY, [{ name: clean, sql }, ...loadSaved().filter((item) => item.name !== clean)].slice(0, MAX_SAVED))
}

export function removeSaved(name: string): void {
  writeList(SAVED_KEY, loadSaved().filter((item) => item.name !== name))
}
