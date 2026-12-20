export type GrowthLever = 'ads' | 'preco' | 'promocao' | 'estoque' | 'cadastro' | 'cmv' | 'orcamento'
export type GrowthStatus = 'ideia' | 'em_execucao' | 'em_medicao' | 'concluida' | 'descartada'
export type GrowthPriority = 'alta' | 'media' | 'baixa'
export type GrowthMetricUnit = 'currency' | 'percent' | 'multiple' | 'count' | 'days'

export type MetricSnapshot = {
  value: number | null
  sample_size?: number | null
  conversions?: number | null
  period_from?: string | null
  period_to?: string | null
  source?: string | null
  captured_at?: string | null
  note?: string | null
}

export type SnapshotComparison = {
  before_value: number | null
  after_value: number | null
  delta_abs: number | null
  delta_pct: number | null
  direction: 'higher' | 'lower'
  outcome: 'improved' | 'worsened' | 'neutral' | 'inconclusive' | 'insufficient_sample' | 'incomplete'
  significant: boolean | null
  p_value: number | null
  ci95_low: number | null
  ci95_high: number | null
  sample_before: number | null
  sample_after: number | null
  verdict_pt: string
  explanation_pt: string
}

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
  budget_warning?: string | null
  created_at: string
  updated_at: string
}

export type GrowthActionDraft = Partial<{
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
  secondary_metrics: Array<Pick<GrowthSecondaryMetric, 'metric_key' | 'metric_label' | 'metric_unit' | 'direction'>>
  notes: string | null
  learnings: string | null
}>

export type GrowthSummary = {
  total: number
  by_status: Record<GrowthStatus, number>
  active_budget_reserved: number
  total_budget_spent?: number
  over_budget_count?: number
  measured: {
    wins: number
    worsened: number
    inconclusive: number
  }
}

export type GrowthOpportunity = {
  opportunity_id: string
  scenario: string
  scenario_label: string
  priority: GrowthPriority
  lever: GrowthLever
  target_type: 'sku' | 'campanha' | 'conta'
  target_id: string
  target_label: string
  what: string
  why: string
  when: string
  how: string
  estimated_impact: string | null
  impact_value: number
  data_origins: string[]
  action_draft: GrowthActionDraft
}

export type GrowthOpportunitiesResponse = {
  period: { from: string | null; to: string | null; label: string }
  total: number
  by_scenario: Record<string, number>
  items: GrowthOpportunity[]
  calculated_at: string
}

export type GrowthBudgetOverview = {
  available: boolean
  month: string
  days_in_month: number
  days_covered: number
  coverage_complete?: boolean
  coverage_to?: string | null
  monthly_budget: number | null
  spend_actual: number | null
  reserved_in_actions: number
  spent_in_actions?: number
  free_balance: number | null
  daily_pace: number | null
  projected_spend: number | null
  projected_overage: number | null
  pct_used: number | null
  projection_pct: number | null
  attributed_revenue?: number | null
  acos?: number | null
  tacos?: number | null
  status: 'ok' | 'atencao' | 'estourado' | 'sem_orcamento' | 'sem_dados'
  alerts: Array<{ tone: 'positive' | 'warning' | 'critical' | 'info'; title: string; detail: string }>
  campaigns: Array<{
    campaign: string
    budget: string | null
    daily_budget: string | null
    spend: string
    attributed_revenue: string
    acos: string | null
    pct_used: string | null
    status: string
  }>
  growth_summary: GrowthSummary
}

export const LEVER_LABELS: Record<GrowthLever, string> = {
  ads: 'Product Ads',
  preco: 'Preço e margem',
  promocao: 'Promoção',
  estoque: 'Estoque',
  cadastro: 'Anúncio e conversão',
  cmv: 'Custo (CMV)',
  orcamento: 'Verba e escala',
}

export const STATUS_LABELS: Record<GrowthStatus, string> = {
  ideia: 'Ideia',
  em_execucao: 'Em execução',
  em_medicao: 'Em medição',
  concluida: 'Concluída',
  descartada: 'Descartada',
}

export const STATUS_ORDER: GrowthStatus[] = ['ideia', 'em_execucao', 'em_medicao', 'concluida']

export const PRIORITY_LABELS: Record<GrowthPriority, string> = {
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
}

export const EVENT_KIND_LABELS: Record<GrowthActionEventKind, string> = {
  created: 'Criada',
  edited: 'Editada',
  status_changed: 'Status',
  measured: 'Medição',
  budget_updated: 'Orçamento',
  learning_added: 'Aprendizado',
}

export const METRIC_PRESETS: Array<{
  key: string
  label: string
  unit: GrowthMetricUnit
  direction: 'higher' | 'lower'
}> = [
  { key: 'net_revenue', label: 'Receita líquida (R$)', unit: 'currency', direction: 'higher' },
  { key: 'conversion_rate', label: 'Taxa de conversão (%)', unit: 'percent', direction: 'higher' },
  { key: 'acos', label: 'ACOS (%)', unit: 'percent', direction: 'lower' },
  { key: 'roas', label: 'ROAS (x)', unit: 'multiple', direction: 'higher' },
  { key: 'margin_percent', label: 'Margem de contribuição (%)', unit: 'percent', direction: 'higher' },
  { key: 'units_sold', label: 'Unidades vendidas', unit: 'count', direction: 'higher' },
  { key: 'cancel_rate', label: 'Taxa de cancelamento (%)', unit: 'percent', direction: 'lower' },
  { key: 'stock_days', label: 'Cobertura de estoque (dias)', unit: 'days', direction: 'higher' },
]

export function formatActionMetric(value: number | null | undefined, unit: GrowthMetricUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (unit === 'currency') {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  }
  if (unit === 'percent') {
    return `${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
  }
  if (unit === 'multiple') {
    return `${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`
  }
  if (unit === 'days') {
    return `${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} d`
  }
  return Math.round(value).toLocaleString('pt-BR')
}

export function outcomeTone(outcome: SnapshotComparison['outcome']): 'positive' | 'negative' | 'warning' | 'info' | 'neutral' {
  if (outcome === 'improved') return 'positive'
  if (outcome === 'worsened') return 'negative'
  if (outcome === 'insufficient_sample' || outcome === 'inconclusive') return 'warning'
  if (outcome === 'incomplete') return 'info'
  return 'neutral'
}

/** Prevents CSV/Excel formula injection (AGENTS.md Rule 5.13). */
function safeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  return `"${neutralized.replaceAll('"', '""')}"`
}

export function growthActionsToCsv(actions: GrowthAction[]): string {
  const headers = [
    'ID',
    'Título',
    'Hipótese',
    'Alavanca',
    'Status',
    'Prioridade',
    'Alvo',
    'Identificador',
    'Responsável',
    'Prazo',
    'Orçamento Alocado (R$)',
    'Gasto Realizado (R$)',
    'Métrica Principal',
    'Meta',
    'Antes',
    'Depois',
    'Δ %',
    'Veredito',
    'Métricas de Apoio',
    'Aprendizados',
    'Observações',
    'Atualizado em',
  ]
  const rows = actions.map((a) => {
    const secondarySummary = (a.secondary_metrics ?? [])
      .map((m) => `${m.metric_label}: ${formatActionMetric(m.before_snapshot?.value, m.metric_unit)} -> ${formatActionMetric(m.after_snapshot?.value, m.metric_unit)} (${m.comparison.verdict_pt})`)
      .join(' | ')
    return [
      a.action_id,
      a.title,
      a.hypothesis,
      LEVER_LABELS[a.lever],
      STATUS_LABELS[a.status],
      PRIORITY_LABELS[a.priority],
      a.target_type,
      a.target_id ?? 'CONTA',
      a.owner,
      a.due_date ?? '',
      a.budget_reserved != null ? a.budget_reserved.toFixed(2).replace('.', ',') : '',
      a.budget_spent != null ? a.budget_spent.toFixed(2).replace('.', ',') : '',
      a.metric_label,
      a.target_value != null ? formatActionMetric(a.target_value, a.metric_unit) : '',
      formatActionMetric(a.before_snapshot?.value, a.metric_unit),
      formatActionMetric(a.after_snapshot?.value, a.metric_unit),
      a.comparison.delta_pct != null ? `${a.comparison.delta_pct}%` : '',
      a.comparison.verdict_pt,
      secondarySummary,
      a.learnings ?? '',
      a.notes ?? '',
      a.updated_at,
    ]
      .map(safeCsvCell)
      .join(';')
  })
  return `\uFEFF${[headers.map(safeCsvCell).join(';'), ...rows].join('\r\n')}`
}
